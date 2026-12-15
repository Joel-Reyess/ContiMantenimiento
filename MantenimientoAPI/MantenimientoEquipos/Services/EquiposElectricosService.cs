using System.Data;
using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;
using MantenimientoEquipos.Utils;

namespace MantenimientoEquipos.Services;

/// <summary>
/// Flujo de mantenimiento para equipos eléctricos (montacargas, tuggers y traspaletas). VERSIÓN FINAL del cliente
/// (22-nov-2026, EQE-01 a EQE-16). Coexiste con el flujo de contenedores sin modificarlo:
///  * El flujo lo define el tipo de vehículo (TiposVehiculo.FlujoMantenimiento) y el prefijo detecta el tipo.
///  * Proveedor único (Empresas.ProveedorElectrico): sin Zona de Transición ni selección de empresa; tope de órdenes
///    activas por empresa con avisos a 8 y 10 de 10; sin saldo (> $0) no se reporta ni se inicia un preventivo.
///  * Correctivo (8 etapas): REPORTE (Líder de su área o Técnico; tipo de reporte y descripción; la orden nace sola)
///    › ACEPTACIÓN y traslado al taller › INSPECCIÓN PREVIA (diagnóstico estructurado con el catálogo de fallas y
///    horómetro) › REPARACIÓN (cada falla resuelta o explicada; refacciones) › PRUEBAS (si fallan, regresa a
///    reparación) › TRASLADO al área y firma física del Líder › LIBERACIÓN (el técnico registra la firma; equipo
///    Operativo) › DOCUMENTO firmado (cierra la orden: Disponible, orden de pago en $0 sin descuento de saldo).
///  * Preventivo: cada N días o N horas (lo que ocurra primero), ventana de 7 días; solo un Técnico lo inicia;
///    checklist jerárquico (Buen estado / Mal estado) › traslado › liberación › documento › COMPLETADO. Si el checklist
///    revela una falla, el técnico reclasifica la misma orden a correctiva.
///  * VERSIÓN 2 (04-dic-2026, EQE-21 a EQE-32): la firma y el documento físico se sustituyen por la aprobación de la
///    entrega del Líder desde su cuenta (o del Administrador en su lugar, con motivo); los correctivos ya no generan
///    orden de pago ni dependen de saldo; el preventivo paga la cuota por equipo de la póliza de su área al aprobarlo
///    el Administrador (validación por ítem); refacciones con cotización, orden de compra, factura y entrada a
///    inventario (En espera de refacción); fotos del antes y del después; preventivo anticipado (5000 h) o adicional
///    con autorización; garantía; Encargado del taller. Ver los archivos EquiposElectricosService.*.cs.
/// Estado del equipo: Operativo / Fuera de servicio (Pendiente de ingreso, En reparación, En espera de refacción, En mantenimiento).
/// </summary>
public partial class EquiposElectricosService
{
    public const string Electrico = "Electrico";
    public const string Contenedor = "Contenedor";
    public const string ClaveHorasAvisoDocumento = "Electrico.HorasAvisoDocumento";
    private const int VentanaDias = 7;
    private const int PeriodicidadPorDefecto = 30;
    private static readonly string[] Listas = { ListaCatalogo.TipoReporte, ListaCatalogo.Categoria, ListaCatalogo.Componente, ListaCatalogo.TipoFalla };

    private static readonly EstadoOrdenTrabajoEnum[] Cerradas =
        { EstadoOrdenTrabajoEnum.Validada, EstadoOrdenTrabajoEnum.Entregado, EstadoOrdenTrabajoEnum.Cancelada };

    private readonly MantenimientoDbContext _db;
    private readonly OrdenTrabajoService _ordenes;
    private readonly MaterialesOrdenService _materiales;
    private readonly OrdenPagoService _pagos;
    private readonly PresupuestoService _presupuesto;
    private readonly SeleccionService _seleccion;
    private readonly ElectricoAvisos _avisos;
    private readonly IWebHostEnvironment _env;
    private readonly PolizasService _polizas;

    public EquiposElectricosService(MantenimientoDbContext db, OrdenTrabajoService ordenes, MaterialesOrdenService materiales,
        OrdenPagoService pagos, PresupuestoService presupuesto, SeleccionService seleccion, ElectricoAvisos avisos, IWebHostEnvironment env,
        PolizasService polizas)
    {
        _db = db;
        _polizas = polizas;
        _ordenes = ordenes;
        _materiales = materiales;
        _pagos = pagos;
        _presupuesto = presupuesto;
        _seleccion = seleccion;
        _avisos = avisos;
        _env = env;
    }

    public static bool EsElectrico(OrdenTrabajo o) => o.Flujo == Electrico;

    public Task<List<int>> TiposElectricosAsync() =>
        _db.TiposVehiculo.Where(t => t.FlujoMantenimiento == Electrico).Select(t => t.Id).ToListAsync();

    public Task<bool> TipoEsElectricoAsync(int tipoId) =>
        _db.TiposVehiculo.AnyAsync(t => t.Id == tipoId && t.FlujoMantenimiento == Electrico);

    public Task<Empresa?> ProveedorAsync() =>
        _db.Empresas.Where(e => e.ProveedorElectrico).OrderByDescending(e => e.Activo).ThenBy(e => e.Id).FirstOrDefaultAsync();

    private void Registrar(int? reporteId, int ordenId, string etapa, string accion, UsuarioFlujo? u, string? detalle, object? datos = null) =>
        FlujoHistorial.Agregar(_db, reporteId, ordenId, etapa, accion, u?.Id, u?.Nombre ?? "Sistema",
            u == null ? "Sistema" : FlujoHistorial.NombreRol(FlujoHistorial.RolPrincipal(u.Roles)), detalle, datos);

    private static string? Limpio(string? t) => string.IsNullOrWhiteSpace(t) ? null : t.Trim();
    private static string? Recortar(string? t, int max) => t == null || t.Length <= max ? t : t[..max];
    private static string Nombre(string? tipo, string? numeroEconomico, string codigo) =>
        $"{tipo ?? "equipo"} {(string.IsNullOrWhiteSpace(numeroEconomico) ? codigo : numeroEconomico)}".Trim();

    /// <summary>
    /// Área del Líder u Operador (Users.AreaId): solo ve (y el Líder reporta y recibe) los equipos de su área. null = no
    /// es Líder ni Operador, o no tiene área registrada (ve todos los equipos eléctricos, como antes de la versión final).
    /// </summary>
    public async Task<int?> AreaLiderAsync(UsuarioFlujo u) =>
        u.Es("Lider", "Operador") && !u.EsAdmin && !u.Es("Tecnico")
            ? await _db.Users.Where(x => x.Id == u.Id).Select(x => x.AreaId).FirstOrDefaultAsync()
            : null;

    /// <summary>
    /// Equipos eléctricos que un Líder con área NO ve (los de otras áreas), para filtrar las listas generales de
    /// órdenes y reportes. Vacío si el usuario no es un Líder con área.
    /// </summary>
    public async Task<HashSet<string>> VehiculosFueraDeAreaAsync(UsuarioFlujo u)
    {
        var area = await AreaLiderAsync(u);
        if (area == null) return new HashSet<string>();
        var tipos = await TiposElectricosAsync();
        return (await _db.Vehiculos.Where(v => tipos.Contains((int)v.Tipo) && (v.AreaId == null || v.AreaId != area)).Select(v => v.Codigo).ToListAsync())
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Tipos que ve un Líder en las listas generales: los que tiene asignados (Asignación de líderes) y, si tiene área,
    /// también los eléctricos (de esos solo ve los de su área; ese filtro va aparte). null = sin restricción por tipo.
    /// </summary>
    public async Task<List<TipoVehiculoEnum>?> TiposVisiblesLiderAsync(UsuarioFlujo u, List<TipoVehiculoEnum>? asignados)
    {
        if (asignados == null || await AreaLiderAsync(u) == null) return asignados;
        var electricos = (await TiposElectricosAsync()).Select(t => (TipoVehiculoEnum)t);
        return asignados.Union(electricos).ToList();
    }

    /// <summary>Líderes activos del área (los que pueden firmar el documento de entrega)</summary>
    private async Task<List<OpcionDto>> LideresAreaAsync(int? areaId) => areaId == null
        ? new List<OpcionDto>()
        : await _db.Users.Where(x => x.AreaId == areaId && x.Status == UserStatusEnum.Activo && x.Roles.Any(r => r.Nombre == "Lider"))
            .OrderBy(x => x.NombreCompleto).Select(x => new OpcionDto { Id = x.Id, Nombre = x.NombreCompleto }).ToListAsync();

    /// <summary>
    /// Versión 2: el preventivo solo inicia si el saldo del área (póliza preventiva vigente) cubre la cuota por equipo.
    /// Los preventivos del área ya iniciados y aún sin aprobar cuentan como comprometidos, para que el saldo no quede
    /// negativo al aprobarlos. Sin excepciones; los correctivos nunca dependen del saldo. El aviso de saldo insuficiente
    /// lo manda quien llama, después de deshacer su transacción (si no, el aviso se pierde con el rollback).
    /// </summary>
    private async Task<CuotaArea> ExigirSaldoAreaAsync(Empresa proveedor, Vehiculo v, string? tipoNombre, UsuarioFlujo u)
    {
        var equipo = Nombre(tipoNombre, v.NumeroEconomico, v.Codigo);
        if (v.AreaId == null)
            throw new FlujoException($"El equipo {equipo} no tiene área asignada: el Administrador debe asignarla para cobrar la cuota de la póliza.", 409, "SinArea");
        var cuota = await _polizas.CuotaVigenteAsync(proveedor.Id, v.AreaId.Value);
        var area = cuota?.Area ?? await _db.Areas.Where(a => a.Id == v.AreaId).Select(a => a.Nombre).FirstOrDefaultAsync() ?? "del equipo";
        if (cuota == null)
            throw new FlujoException($"No se pudo iniciar el preventivo del equipo {equipo}: el área {area} no tiene póliza preventiva vigente.", 409, "SinPoliza");
        var comprometidas = await _db.OrdenesTrabajo
            .Where(o => o.Flujo == Electrico && o.TipoMantenimiento == "Preventivo" && !Cerradas.Contains(o.Estado) && o.VehiculoId != v.Id
                        && o.Vehiculo.AreaId == v.AreaId && !_db.RegistrosPago.Any(p => p.OrdenTrabajoId == o.Id))
            .CountAsync();
        var disponible = cuota.Saldo - comprometidas * cuota.CuotaEquipo;
        if (disponible >= cuota.CuotaEquipo) return cuota;
        throw new FlujoException($"No se pudo iniciar el preventivo del equipo {equipo}: el área {area} no cubre la cuota por equipo.", 409, "SaldoInsuficiente");
    }

    /// <summary>
    /// Orden que tiene al equipo fuera de servicio (bloquea otro reporte o preventivo): abierta y sin entrega aprobada.
    /// Las órdenes Disponibles / En validación ya tienen el equipo Operativo.
    /// </summary>
    private IQueryable<OrdenTrabajo> Bloqueantes(int vehiculoId) =>
        _db.OrdenesTrabajo.Where(o => o.VehiculoId == vehiculoId && !Cerradas.Contains(o.Estado) && o.FechaAprobacionEntrega == null);

    // ===================== Estado del equipo, de la orden y del preventivo =====================

    /// <summary>Operativo desde que se aprueba la entrega (Disponible, En validación); si no, Fuera de servicio con su subestado</summary>
    public static (string Estado, string? Subestado) EstadoEquipo(OrdenTrabajo? abierta)
    {
        if (abierta == null || abierta.FechaAprobacionEntrega != null) return ("Operativo", null);
        if (abierta.FechaIngresoTaller == null) return ("Fuera de servicio", "Pendiente de ingreso");
        if (abierta.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones) return ("Fuera de servicio", "En espera de refacción");
        return ("Fuera de servicio", abierta.TipoMantenimiento == "Preventivo" ? "En mantenimiento" : "En reparación");
    }

    /// <summary>Estado de la orden según la tabla "Estados de la orden de trabajo" del documento (versión 2)</summary>
    public static string EstadoOrden(OrdenTrabajo o)
    {
        var preventivo = o.TipoMantenimiento == "Preventivo";
        if (o.FechaRechazoDefinitivo != null) return "Rechazado";
        if (o.Estado == EstadoOrdenTrabajoEnum.Cancelada) return "Cancelada";
        if (o.Estado is EstadoOrdenTrabajoEnum.Validada or EstadoOrdenTrabajoEnum.Entregado)
            return preventivo ? "Completado" : "Cerrada";
        if (o.FechaEnValidacion != null) return "En validación";
        if (o.FechaAprobacionEntrega != null) return "Disponible";
        if (o.FechaTrasladoArea != null) return "Por aprobar entrega";
        if (o.FechaAceptacion == null) return "Pendiente de aceptación";
        if (o.FechaIngresoTaller == null) return "Aceptada, por ingresar";
        if (preventivo) return "En proceso";
        if (o.FechaInspeccionPrevia == null) return "Inspección previa";
        if (o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones) return "En espera de refacción";
        if (o.FechaFinReparacion != null || o.Estado == EstadoOrdenTrabajoEnum.Completada) return "En pruebas";
        return "En reparación";
    }

    /// <summary>
    /// Programado, Pendiente (ventana de 7 días), En proceso o Vencido. Versión 2: el horómetro es informativo y no
    /// habilita solo el preventivo; por horas se usa «Solicitar preventivo anticipado» (lo autoriza el Administrador).
    /// </summary>
    public static (string Estado, int? Dias) EstadoPreventivo(Vehiculo v, int? horasTipo, bool preventivoAbierto, DateTime hoy)
    {
        if (preventivoAbierto) return ("En proceso", null);
        int? dias = v.ProximoMantenimiento.HasValue ? (v.ProximoMantenimiento.Value.Date - hoy.Date).Days : null;
        if (dias < 0) return ("Vencido", dias);
        if (dias <= VentanaDias) return ("Pendiente", dias);
        return ("Programado", dias);
    }

    // ===================== Reporte correctivo =====================

    /// <summary>
    /// Antes de crear el reporte: si el vehículo es eléctrico valida quién reporta (Líder de su área o Técnico del
    /// proveedor; el Operador y el Administrador no), el tipo de reporte y la descripción, y que el equipo esté
    /// Operativo y sin orden abierta. Versión 2: el reporte nunca depende del saldo. Devuelve el tipo de reporte del catálogo, o null
    /// si el vehículo es de contenedores (sigue su flujo).
    /// </summary>
    public async Task<string?> ValidarReporteAsync(string? codigoVehiculo, string? tipoReporte, string? descripcion, UsuarioFlujo u)
    {
        var codigo = (codigoVehiculo ?? "").Trim();
        var v = await _db.Vehiculos.AsNoTracking().FirstOrDefaultAsync(x => x.Codigo == codigo);
        if (v == null) return null;
        var tipo = await _db.TiposVehiculo.AsNoTracking().FirstOrDefaultAsync(t => t.Id == (int)v.Tipo);
        if (tipo == null || tipo.FlujoMantenimiento != Electrico) return null;
        if (!u.Es("Lider", "Tecnico"))
            throw new FlujoException(u.EsAdmin
                ? "En los equipos eléctricos el reporte lo crea el Líder del área o un técnico del proveedor; el Administrador lo consulta."
                : "En los equipos eléctricos el Operador no crea reportes: avisa al Líder de tu área para que lo reporte.", 403, "OperadorElectrico");
        var area = await AreaLiderAsync(u);
        if (area != null && v.AreaId != area)
            throw new FlujoException("Solo puedes reportar los equipos eléctricos de tu área.", 403, "FueraDeArea");
        var proveedor = await ProveedorAsync()
            ?? throw new FlujoException("No hay un proveedor de equipos eléctricos configurado (Empresas Proveedoras): no se puede crear la orden.", 409, "SinProveedor");
        if (u.Es("Tecnico") && !u.Es("Lider"))
        {
            var empresaUsuario = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.EmpresaId).FirstOrDefaultAsync();
            if (empresaUsuario != proveedor.Id)
                throw new FlujoException($"Los equipos eléctricos los reportan el Líder del área o los técnicos de {proveedor.Nombre}.", 403, "TecnicoOtraEmpresa");
        }

        var tr = Limpio(tipoReporte) ?? throw new FlujoException("Elige el tipo de reporte (síntoma).", 400, "TipoReporteObligatorio");
        var opcion = await _db.CatalogoFallas.AsNoTracking()
            .Where(c => c.Lista == ListaCatalogo.TipoReporte && c.Activo && c.Nombre == tr).Select(c => c.Nombre).FirstOrDefaultAsync()
            ?? throw new FlujoException("El tipo de reporte no está en el catálogo.", 400, "TipoReporteObligatorio");
        if (Limpio(descripcion) == null) throw new FlujoException("Escribe la descripción de la falla.", 400, "DescripcionObligatoria");

        var abierta = await Bloqueantes(v.Id).Select(o => o.Folio).FirstOrDefaultAsync();
        if (abierta != null)
            throw new FlujoException($"El equipo ya tiene la orden {abierta} abierta: no puede recibir otro reporte hasta que se entregue.", 409, "EquipoFueraDeServicio");
        return opcion;
    }

    /// <summary>
    /// Reporte de un equipo eléctrico recién creado: sin inspección de planta, la orden de trabajo nace sola y queda
    /// asociada al proveedor eléctrico, en espera de que un técnico la acepte. El equipo queda Fuera de servicio,
    /// Pendiente de ingreso. El horómetro ya no se captura aquí: lo registra el técnico en la inspección previa.
    /// </summary>
    public async Task<OrdenTrabajo> ActivarCorrectivoAsync(int reporteId, string tipoReporte, UsuarioFlujo u)
    {
        var r = await _db.ReportesFalla.Include(x => x.Vehiculo).FirstAsync(x => x.Id == reporteId);
        r.EstadoInspeccion = EstadoInspeccionEnum.Validado;
        r.InspeccionadoPorId = u.Id;
        r.FechaInspeccion = DateTime.UtcNow;
        r.TipoMantenimiento = "Correctivo";
        r.TipoReporte = tipoReporte;
        r.PuedeOperar = false;
        r.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        var creada = await _ordenes.CreateAsync(new OrdenTrabajoCreateRequest
        {
            ReporteFallaId = r.Id, VehiculoId = r.VehiculoId, Prioridad = r.Prioridad, TipoMantenimiento = "Correctivo", Descripcion = r.Descripcion
        }, u.Id);
        var proveedor = await ProveedorAsync();
        var o = await _db.OrdenesTrabajo.Include(x => x.Vehiculo).FirstAsync(x => x.Id == creada.Id);
        o.Flujo = Electrico;
        o.EmpresaId = proveedor?.Id;
        o.FechaSeleccion = proveedor != null ? DateTime.UtcNow : null;
        o.TecnicoAsignadoId = null;
        o.Estado = EstadoOrdenTrabajoEnum.Pendiente;
        o.UpdatedAt = DateTime.UtcNow;
        o.Vehiculo.Estado = EstadoVehiculoEnum.FueraDeServicio;
        o.Vehiculo.Ubicacion = UbicacionVehiculoEnum.Piso;
        o.Vehiculo.UpdatedAt = DateTime.UtcNow;
        Registrar(r.Id, o.Id, "REPORTE", "Creado", u, $"Reporte {r.Folio}: {tipoReporte}. Orden {o.Folio} asociada a {proveedor?.Nombre ?? "(sin proveedor eléctrico configurado)"}.");
        await _db.SaveChangesAsync();
        await _avisos.ReporteCreadoAsync(o.Id, u.Id);
        return o;
    }

    // ===================== Acciones de la orden =====================

    private async Task<OrdenTrabajo> CargarAsync(int ordenId)
    {
        var o = await _db.OrdenesTrabajo.Include(x => x.Vehiculo).Include(x => x.TecnicoAsignado)
                    .FirstOrDefaultAsync(x => x.Id == ordenId)
                ?? throw new FlujoException("Orden de trabajo no encontrada", 404);
        if (!EsElectrico(o)) throw new FlujoException("Esta orden no es del flujo de equipos eléctricos.", 400);
        if (o.Estado == EstadoOrdenTrabajoEnum.Cancelada) throw new FlujoException("La orden está cancelada.");
        if (o.Estado is EstadoOrdenTrabajoEnum.Validada or EstadoOrdenTrabajoEnum.Entregado) throw new FlujoException("La orden ya está cerrada.");
        return o;
    }

    /// <summary>Solo el técnico responsable ejecuta la orden; los demás técnicos y el Administrador la ven en solo lectura</summary>
    private static void ExigirTecnico(OrdenTrabajo o, UsuarioFlujo u)
    {
        if (u.Es("Tecnico") && o.TecnicoAsignadoId == u.Id) return;
        throw new FlujoException("Solo el técnico responsable de la orden puede hacer esto.", 403);
    }

    private static ResultadoFlujoDto Resultado(OrdenTrabajo o, string mensaje) => new() { Mensaje = mensaje, OrdenId = o.Id, OrdenFolio = o.Folio };

    /// <summary>Un técnico del proveedor acepta la orden (tope de órdenes activas): queda como responsable</summary>
    public async Task<ResultadoFlujoDto> AceptarAsync(int ordenId, UsuarioFlujo u)
    {
        await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        var o = await CargarAsync(ordenId);
        if (o.FechaAceptacion != null) throw new FlujoException($"La orden ya la aceptó {o.TecnicoAsignado?.NombreCompleto ?? "otro técnico"}.");
        if (!u.Es("Tecnico")) throw new FlujoException("La orden la acepta un técnico del proveedor de equipos eléctricos.", 403);
        if (o.EmpresaId == null)
        {
            var proveedor = await ProveedorAsync()
                ?? throw new FlujoException("No hay un proveedor de equipos eléctricos configurado (Empresas Proveedoras).");
            o.EmpresaId = proveedor.Id;
        }
        var empresaUsuario = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.EmpresaId).FirstOrDefaultAsync();
        if (empresaUsuario != o.EmpresaId)
        {
            var nombre = await _db.Empresas.Where(e => e.Id == o.EmpresaId).Select(e => e.Nombre).FirstOrDefaultAsync();
            throw new FlujoException($"La orden es del proveedor {nombre}; solo sus técnicos pueden aceptarla.", 403);
        }
        var (activas, capacidad) = await _seleccion.CapacidadAsync(o.EmpresaId.Value);
        if (activas >= capacidad)
        {
            var nombre = await _db.Empresas.Where(e => e.Id == o.EmpresaId).Select(e => e.Nombre).FirstOrDefaultAsync();
            await tx.RollbackAsync();
            _db.ChangeTracker.Clear();
            await _seleccion.AceptacionBloqueadaAsync(ordenId, activas, capacidad, u.Id);
            throw new FlujoException($"{nombre} tiene {activas} de {capacidad} órdenes activas (tope): no se pueden aceptar nuevas hasta liberar capacidad.", 409, "CapacidadEmpresa");
        }
        o.TecnicoAsignadoId = u.Id;
        o.FechaAceptacion = DateTime.UtcNow;
        o.FechaAsignacion ??= DateTime.UtcNow;
        o.FechaAceptacionBloqueada = null;
        o.Estado = EstadoOrdenTrabajoEnum.Asignada;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "ACEPTACION", "Aceptada", u, "Orden aceptada; el técnico recoge el equipo en el área");
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        await _seleccion.AvisarCapacidadAsync(o.EmpresaId.Value, u.Id);
        var nombreTecnico = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.NombreCompleto).FirstOrDefaultAsync() ?? u.Nombre;
        await _avisos.OrdenAceptadaAsync(o.Id, nombreTecnico, u.Id);
        return Resultado(o, $"Orden {o.Folio} aceptada. Recoge el equipo y confirma cuando ya esté en el taller.");
    }

    /// <summary>"Equipo en taller": el equipo pasa a Fuera de servicio, En reparación / En mantenimiento</summary>
    public async Task<ResultadoFlujoDto> ConfirmarIngresoTallerAsync(int ordenId, UsuarioFlujo u)
    {
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.FechaAceptacion == null) throw new FlujoException("Primero acepta la orden.");
        if (o.FechaIngresoTaller != null) throw new FlujoException("Ya se confirmó que el equipo está en el taller.");
        var preventivo = o.TipoMantenimiento == "Preventivo";
        o.FechaIngresoTaller = DateTime.UtcNow;
        if (preventivo)
        {
            o.Estado = EstadoOrdenTrabajoEnum.EnProceso;
            o.FechaInicio ??= DateTime.UtcNow;
        }
        o.UpdatedAt = DateTime.UtcNow;
        o.Vehiculo.Ubicacion = UbicacionVehiculoEnum.Taller;
        o.Vehiculo.Estado = EstadoVehiculoEnum.FueraDeServicio;
        o.Vehiculo.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, preventivo ? "TRASLADO_TALLER" : "ACEPTACION", "IngresoTaller", u, "El equipo está en el taller");
        await _db.SaveChangesAsync();
        await _avisos.IngresoTallerAsync(o.Id, preventivo, u.Id);
        return Resultado(o, preventivo
            ? $"Equipo {o.Vehiculo.Codigo} en el taller: en mantenimiento. Llena el checklist del preventivo."
            : $"Equipo {o.Vehiculo.Codigo} en el taller: en reparación. Registra la inspección previa (diagnóstico y horómetro).");
    }

    /// <summary>Arma una falla del diagnóstico validándola contra el catálogo (categoría, componente del tipo y tipo de falla)</summary>
    private async Task<DiagnosticoFalla> ArmarFallaAsync(OrdenTrabajo o, FallaRequest f, UsuarioFlujo u)
    {
        var categoria = Limpio(f.Categoria) ?? throw new FlujoException("Elige la categoría de cada falla.", 400, "FallaIncompleta");
        var cat = await _db.CatalogoFallas.AsNoTracking()
            .Where(c => c.Lista == ListaCatalogo.Categoria && c.Activo && c.Nombre == categoria).Select(c => c.Nombre).FirstOrDefaultAsync()
            ?? throw new FlujoException($"La categoría {categoria} no está en el catálogo.", 400, "FallaIncompleta");
        var tipoFalla = Limpio(f.TipoFalla) ?? throw new FlujoException("Elige el tipo de falla de cada falla.", 400, "FallaIncompleta");
        var tf = await _db.CatalogoFallas.AsNoTracking()
            .Where(c => c.Lista == ListaCatalogo.TipoFalla && c.Activo && c.Nombre == tipoFalla).Select(c => c.Nombre).FirstOrDefaultAsync()
            ?? throw new FlujoException($"El tipo de falla {tipoFalla} no está en el catálogo.", 400, "FallaIncompleta");
        string componente;
        int? componenteId = null;
        if (f.EsOtro)
        {
            componente = Recortar(Limpio(f.Otro), 150)
                ?? throw new FlujoException("Escribe la descripción de la falla «Otro» (no está en el catálogo).", 400, "OtroSinTexto");
        }
        else
        {
            if (f.ComponenteId == null) throw new FlujoException("Elige el componente de cada falla (o «Otro» si no está en la lista).", 400, "FallaIncompleta");
            var tipoId = (int)o.Vehiculo.Tipo;
            var c = await _db.CatalogoFallas.AsNoTracking()
                .FirstOrDefaultAsync(x => x.Id == f.ComponenteId && x.Lista == ListaCatalogo.Componente && x.Activo)
                ?? throw new FlujoException("El componente no está en el catálogo.", 400, "FallaIncompleta");
            if (c.TipoVehiculoId != tipoId || c.Categoria != cat)
                throw new FlujoException($"El componente {c.Nombre} no es de la categoría {cat} de este tipo de equipo.", 400, "FallaIncompleta");
            componente = c.Nombre;
            componenteId = c.Id;
        }
        return new DiagnosticoFalla
        {
            OrdenTrabajoId = o.Id, Categoria = cat, ComponenteId = componenteId, Componente = componente, TipoFalla = tf, EsOtro = f.EsOtro,
            Observacion = Recortar(Limpio(f.Observacion), 500), RegistradaPorId = u.Id, RegistradaPorNombre = Recortar(u.Nombre, 150), Fecha = DateTime.UtcNow
        };
    }

    private static string Resumen(DiagnosticoFalla f) => $"{f.Categoria} · {(f.EsOtro ? "Otro: " : "")}{f.Componente} · {f.TipoFalla}";

    /// <summary>
    /// Correctivo: diagnóstico estructurado (una o más fallas del catálogo), horómetro actual y trabajo a realizar.
    /// Después ya no se cancela. Las fallas «Otro» se avisan al Administrador.
    /// </summary>
    public async Task<ResultadoFlujoDto> InspeccionPreviaAsync(int ordenId, InspeccionPreviaRequest req, UsuarioFlujo u)
    {
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.TipoMantenimiento == "Preventivo") throw new FlujoException("El preventivo no lleva inspección previa: se llena su checklist.");
        if (o.FechaIngresoTaller == null) throw new FlujoException("Primero confirma que el equipo ya está en el taller.");
        if (o.FechaInspeccionPrevia != null) throw new FlujoException("La inspección previa ya se registró.");
        var h = req.Horometro;
        if (h is null or <= 0) throw new FlujoException("Captura el horómetro actual del equipo.", 400, "HorometroObligatorio");
        if (o.Vehiculo.Horometro.HasValue && h < o.Vehiculo.Horometro)
            throw new FlujoException($"El horómetro no puede ser menor al último registrado ({o.Vehiculo.Horometro:0.#} h).", 400, "HorometroMenor");
        if (req.Fallas.Count == 0)
            throw new FlujoException("Registra al menos una falla (categoría, componente y tipo de falla) para pasar a reparación.", 400, "FallaObligatoria");
        var fallas = new List<DiagnosticoFalla>();
        var fotos = new List<List<EvidenciaFotografica>>();
        foreach (var f in req.Fallas)
        {
            fallas.Add(await ArmarFallaAsync(o, f, u));
            fotos.Add(await FotosAntesSueltasAsync(o, f.FotosAntes, req.Fallas.Count > 1 ? $"la falla {fallas.Count}" : "la falla"));
        }
        if (fotos.SelectMany(x => x).GroupBy(x => x.Id).Any(g => g.Count() > 1))
            throw new FlujoException("Cada foto del antes va con una sola falla.", 400, "FotoRepetida");
        _db.DiagnosticoFallas.AddRange(fallas);
        await _db.SaveChangesAsync();
        for (var i = 0; i < fallas.Count; i++)
            foreach (var foto in fotos[i]) foto.DiagnosticoFallaId = fallas[i].Id;

        o.Horometro = h;
        o.Vehiculo.Horometro = h;
        o.Vehiculo.UpdatedAt = DateTime.UtcNow;
        o.Diagnostico = Recortar(Limpio(req.Diagnostico) ?? string.Join("; ", fallas.Select(Resumen)), 1000);
        o.FechaInspeccionPrevia = DateTime.UtcNow;
        o.Estado = EstadoOrdenTrabajoEnum.EnProceso;
        o.FechaInicio ??= DateTime.UtcNow;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "INSPECCION_PREVIA", "Diagnostico", u,
            $"{fallas.Count} falla(s): {string.Join("; ", fallas.Select(Resumen))}. Horómetro {h:0.#} h."
            + (Limpio(req.Diagnostico) is { } t ? $" Trabajo a realizar: {t}" : ""));
        await _db.SaveChangesAsync();
        foreach (var f in fallas.Where(x => x.EsOtro)) await _avisos.FallaOtroAsync(o.Id, f.Componente, u.Id);
        return Resultado(o, "Inspección previa registrada. La orden pasa a reparación: marca cada falla como resuelta.");
    }

    /// <summary>En reparación (versión 2: En espera de refacción detiene la reparación hasta que la pieza entra a inventario)</summary>
    private static bool EnReparacion(OrdenTrabajo o) =>
        o.TipoMantenimiento != "Preventivo" && o.FechaInspeccionPrevia != null && o.FechaFinReparacion == null
        && o.Estado == EstadoOrdenTrabajoEnum.EnProceso;

    private static string MensajeNoReparacion(OrdenTrabajo o) => o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones
        ? "La orden está en espera de refacción: la reparación continúa cuando la pieza entra a inventario."
        : "La orden no está en reparación.";

    /// <summary>En reparación: otra falla encontrada (o el diagnóstico de un preventivo reclasificado)</summary>
    public async Task<ResultadoFlujoDto> AgregarFallaAsync(int ordenId, FallaRequest req, UsuarioFlujo u)
    {
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (!EnReparacion(o)) throw new FlujoException(o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones ? MensajeNoReparacion(o) : "Las fallas se agregan mientras la orden está en reparación.");
        var f = await ArmarFallaAsync(o, req, u);
        var fotos = await FotosAntesSueltasAsync(o, req.FotosAntes, "la falla");
        _db.DiagnosticoFallas.Add(f);
        await _db.SaveChangesAsync();
        foreach (var foto in fotos) foto.DiagnosticoFallaId = f.Id;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REPARACION", "FallaAgregada", u, Resumen(f));
        await _db.SaveChangesAsync();
        if (f.EsOtro) await _avisos.FallaOtroAsync(o.Id, f.Componente, u.Id);
        return Resultado(o, "Falla agregada al diagnóstico.");
    }

    /// <summary>En reparación: la falla quedó resuelta, o por qué no (observación)</summary>
    public async Task<ResultadoFlujoDto> ResolverFallaAsync(int ordenId, int fallaId, ResolverFallaRequest req, UsuarioFlujo u)
    {
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (!EnReparacion(o)) throw new FlujoException(o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones ? MensajeNoReparacion(o) : "Las fallas se marcan mientras la orden está en reparación.");
        var f = await _db.DiagnosticoFallas.FirstOrDefaultAsync(x => x.Id == fallaId && x.OrdenTrabajoId == o.Id)
                ?? throw new FlujoException("Falla no encontrada en esta orden.", 404);
        // Versión 2 (EQE-26): resuelta lleva foto del después; si no se resolvió, la observación explica por qué
        if (req.Resuelta && !await _db.EvidenciasFotograficas.AnyAsync(x => x.DiagnosticoFallaId == f.Id && x.Momento == MomentoDespues))
            throw new FlujoException("Sube la foto del después de la falla para marcarla como resuelta.", 400, "FotoDespuesObligatoria");
        if (!req.Resuelta && Limpio(req.Observacion) == null)
            throw new FlujoException("Escribe por qué la falla no se resolvió.", 400, "ObservacionObligatoria");
        f.Resuelta = req.Resuelta;
        f.FechaResuelta = req.Resuelta ? DateTime.UtcNow : null;
        f.ObservacionResolucion = Recortar(Limpio(req.Observacion), 500);
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REPARACION", req.Resuelta ? "FallaResuelta" : "FallaNoResuelta", u,
            $"{Resumen(f)}" + (f.ObservacionResolucion != null ? $": {f.ObservacionResolucion}" : ""));
        await _db.SaveChangesAsync();
        return Resultado(o, req.Resuelta ? "Falla marcada como resuelta." : f.ObservacionResolucion != null ? "Observación guardada." : "Falla marcada como pendiente.");
    }

    /// <summary>Reparación terminada: pasa a pruebas. Cada falla debe estar resuelta o tener una observación que explique por qué no</summary>
    public async Task<ResultadoFlujoDto> TerminarReparacionAsync(int ordenId, UsuarioFlujo u)
    {
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (!EnReparacion(o)) throw new FlujoException(o.FechaFinReparacion != null ? "La reparación ya se terminó: registra las pruebas." : MensajeNoReparacion(o));
        var fallas = await _db.DiagnosticoFallas.Where(x => x.OrdenTrabajoId == o.Id).ToListAsync();
        if (fallas.Count == 0)
            throw new FlujoException("Registra el diagnóstico (al menos una falla) antes de pasar a pruebas.", 400, "FallaObligatoria");
        var pendientes = fallas.Where(x => !x.Resuelta && x.ObservacionResolucion == null).ToList();
        if (pendientes.Count > 0)
            throw new FlujoException($"Marca como resuelta cada falla o explica por qué no: {string.Join("; ", pendientes.Select(Resumen))}.", 400, "FallasPendientes");
        o.FechaFinReparacion = DateTime.UtcNow;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REPARACION", "Terminada", u,
            $"{fallas.Count(x => x.Resuelta)} de {fallas.Count} falla(s) resuelta(s)");
        await _db.SaveChangesAsync();
        return Resultado(o, "Reparación terminada. Registra el resultado de las pruebas operativas.");
    }

    /// <summary>Correctivo: pruebas operativas. Aprobadas: reparación terminada (se descuenta el inventario); si no, regresa a reparación</summary>
    public async Task<ResultadoFlujoDto> RegistrarPruebasAsync(int ordenId, PruebasRequest req, UsuarioFlujo u)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.TipoMantenimiento == "Preventivo") throw new FlujoException("El preventivo se cierra al terminar su checklist.");
        if (o.FechaInspeccionPrevia == null) throw new FlujoException("Primero registra la inspección previa.");
        if (o.Estado == EstadoOrdenTrabajoEnum.Completada) throw new FlujoException("Las pruebas ya se aprobaron: lleva el equipo a su área.");
        if (o.FechaFinReparacion == null) throw new FlujoException("Primero termina la reparación (cada falla resuelta o explicada).", 409, "ReparacionEnCurso");
        var obs = Recortar(Limpio(req.Observaciones), 1000);
        if (!req.Aprobadas)
        {
            if (obs == null) throw new FlujoException("Escribe qué falló en las pruebas.", 400, "ObservacionObligatoria");
            o.ResultadoPruebas = obs;
            o.FechaFinReparacion = null;
            o.UpdatedAt = DateTime.UtcNow;
            Registrar(o.ReporteFallaId, o.Id, "PRUEBAS", "NoAprobadas", u, obs);
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
            return Resultado(o, "Pruebas no aprobadas: la orden regresa a reparación.");
        }
        o.ResultadoPruebas = obs;
        o.FechaPruebas = DateTime.UtcNow;
        o.Estado = EstadoOrdenTrabajoEnum.Completada;
        o.FechaFinalizacion = DateTime.UtcNow;
        o.TrabajoRealizado ??= o.Diagnostico;
        o.UpdatedAt = DateTime.UtcNow;
        var minimos = await _materiales.DescontarAsync(o, u.Id);
        Registrar(o.ReporteFallaId, o.Id, "PRUEBAS", "Aprobadas", u, obs ?? "Pruebas operativas aprobadas");
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        if (minimos.Count > 0) await _materiales.AvisarStockMinimoAsync(minimos, u.Id);
        await _avisos.ListoParaEntregaAsync(o.Id, u.Id);
        return Resultado(o, "Pruebas aprobadas. Lleva el equipo a su área para la entrega.");
    }

    /// <summary>Preventivo: guarda los resultados del checklist; con terminar=true exige todo y cierra la parte técnica</summary>
    public async Task<ResultadoFlujoDto> GuardarChecklistAsync(int ordenId, ChecklistPreventivoRequest req, bool terminar, UsuarioFlujo u)
    {
        await using var tx = await _db.Database.BeginTransactionAsync();
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.TipoMantenimiento != "Preventivo") throw new FlujoException("Esta orden no es un preventivo.");
        if (o.FechaIngresoTaller == null) throw new FlujoException("Primero confirma que el equipo ya está en el taller.");
        if (o.Estado != EstadoOrdenTrabajoEnum.EnProceso) throw new FlujoException("El checklist ya se terminó.");

        var filas = await _db.PreventivoResultados.Where(x => x.OrdenTrabajoId == o.Id).ToListAsync();
        foreach (var r in req.Resultados)
        {
            var f = filas.FirstOrDefault(x => x.Id == r.Id);
            if (f == null) continue;
            var res = Limpio(r.Resultado);
            if (res != null && res != "Bueno" && res != "Malo")
                throw new FlujoException("El resultado de cada actividad es Buen estado o Mal estado.", 400);
            var salida = Limpio(r.Salida);
            if (salida != null && salida != SalidaReparacionMenor && salida != SalidaRequiereReparacion)
                throw new FlujoException("La salida del Mal estado es «Reparación menor» o «Requiere reparación».", 400);
            f.Resultado = res;
            f.Observacion = Recortar(Limpio(r.Observacion), 500);
            f.Salida = res == "Malo" ? salida : null;
        }
        if (Limpio(req.TipoRevision) is { } tipoRev) o.TipoRevision = Recortar(tipoRev, 20);
        o.CodigoFallaEncontrado = req.CodigoFallaEncontrado;
        o.CodigoFalla = req.CodigoFallaEncontrado == true ? Recortar(Limpio(req.CodigoFalla), 60) : null;
        o.CodigoFallaResuelto = req.CodigoFallaEncontrado == true ? req.CodigoFallaResuelto : null;
        o.TrabajoRealizado = Recortar(Limpio(req.Notas), 1000);
        o.UpdatedAt = DateTime.UtcNow;

        if (!terminar)
        {
            await _db.SaveChangesAsync();
            await tx.CommitAsync();
            var hechas = filas.Count(x => x.Resultado != null);
            return Resultado(o, $"Checklist guardado ({hechas} de {filas.Count} actividades).");
        }

        await ValidarChecklistCompletoAsync(filas);
        var requieren = filas.Where(x => x.Resultado == "Malo" && x.Salida == SalidaRequiereReparacion).Select(x => x.Numero).ToList();
        if (requieren.Count > 0)
            throw new FlujoException($"Hay {requieren.Count} actividad(es) que requieren reparación ({string.Join(", ", requieren)}): reclasifica la orden a correctivo.", 409, "RequiereReparacion");
        var sinDespues = new List<string?>();
        foreach (var x in filas.Where(x => x.Resultado == "Malo" && x.Salida == SalidaReparacionMenor))
            if (!await _db.EvidenciasFotograficas.AnyAsync(e => e.PreventivoResultadoId == x.Id && e.Momento == MomentoDespues)) sinDespues.Add(x.Numero);
        if (sinDespues.Count > 0)
            throw new FlujoException($"Sube la foto del después de las reparaciones menores ({string.Join(", ", sinDespues)}).", 400, "FotoDespuesObligatoria");
        if (o.CodigoFallaEncontrado == null) throw new FlujoException("Indica si se encontró código de falla.", 400, "CodigoFalla");
        if (o.CodigoFallaEncontrado == true && (o.CodigoFalla == null || o.CodigoFallaResuelto == null))
            throw new FlujoException("Escribe el código de falla e indica si quedó resuelto.", 400, "CodigoFalla");

        o.Estado = EstadoOrdenTrabajoEnum.Completada;
        o.FechaFinalizacion = DateTime.UtcNow;
        // Validación del Administrador (EQE-29): los ítems intervenidos quedan pendientes de revisar
        foreach (var x in filas) x.EstadoValidacion = x.Resultado == "Malo" ? ValidacionPendiente : null;
        var minimos = await _materiales.DescontarAsync(o, u.Id);
        var malos = filas.Count(x => x.Resultado == "Malo");
        Registrar(o.ReporteFallaId, o.Id, "CHECKLIST", "Terminado", u,
            malos == 0 ? "Checklist completo: todo en buen estado" : $"Checklist completo con {malos} actividad(es) en mal estado",
            new { motivos = filas.Where(x => x.Resultado == "Malo").Select(x => $"{x.Numero} {x.Descripcion}").ToList() });
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        if (minimos.Count > 0) await _materiales.AvisarStockMinimoAsync(minimos, u.Id);
        await _avisos.ListoParaEntregaAsync(o.Id, u.Id);
        if (malos > 0) await _avisos.MalEstadoAsync(o.Id, malos, u.Id);
        return Resultado(o, malos == 0
            ? "Checklist terminado. Lleva el equipo a su área para la entrega."
            : $"Checklist terminado con {malos} actividad(es) en mal estado. Lleva el equipo a su área para la entrega.");
    }

    /// <summary>Todas las actividades con resultado; cada Mal estado con observación, foto del antes y salida</summary>
    private async Task ValidarChecklistCompletoAsync(List<PreventivoResultado> filas)
    {
        var faltan = filas.Count(x => x.Resultado == null);
        if (faltan > 0) throw new FlujoException($"Faltan {faltan} actividad(es) por revisar: la orden no se puede finalizar hasta que todas tengan resultado.", 400, "ChecklistIncompleto");
        var malos = filas.Where(x => x.Resultado == "Malo").ToList();
        var sinObs = malos.Where(x => x.Observacion == null).Select(x => x.Numero).ToList();
        if (sinObs.Count > 0) throw new FlujoException($"Escribe la observación de las actividades en mal estado ({string.Join(", ", sinObs)}).", 400, "ObservacionObligatoria");
        var ids = malos.Select(x => x.Id).ToList();
        var conFoto = await _db.EvidenciasFotograficas.Where(e => e.PreventivoResultadoId != null && ids.Contains(e.PreventivoResultadoId.Value) && e.Momento == MomentoAntes)
            .Select(e => e.PreventivoResultadoId!.Value).Distinct().ToListAsync();
        var sinFoto = malos.Where(x => !conFoto.Contains(x.Id)).Select(x => x.Numero).ToList();
        if (sinFoto.Count > 0) throw new FlujoException($"Sube la foto del antes de las actividades en mal estado ({string.Join(", ", sinFoto)}).", 400, "FotoAntesObligatoria");
        var sinSalida = malos.Where(x => x.Salida == null).Select(x => x.Numero).ToList();
        if (sinSalida.Count > 0)
            throw new FlujoException($"Indica la salida de cada actividad en mal estado, «Reparación menor» o «Requiere reparación» ({string.Join(", ", sinSalida)}).", 400, "SalidaObligatoria");
    }

    /// <summary>
    /// Falla durante un preventivo: el técnico reclasifica la misma orden a correctiva (motivo obligatorio). El equipo
    /// sigue en el taller, la orden conserva el horómetro y el checklist, y continúa desde Reparación; el técnico
    /// registra el diagnóstico estructurado. El preventivo no se da por completado (queda en el historial).
    /// </summary>
    public async Task<ResultadoFlujoDto> ReclasificarAsync(int ordenId, string? motivo, UsuarioFlujo u)
    {
        var m = Recortar(Limpio(motivo), 500) ?? throw new FlujoException("Escribe el motivo de la reclasificación.", 400, "MotivoObligatorio");
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.TipoMantenimiento != "Preventivo") throw new FlujoException("Solo un preventivo se reclasifica a correctivo.");
        if (o.FechaIngresoTaller == null || o.Estado != EstadoOrdenTrabajoEnum.EnProceso)
            throw new FlujoException("El preventivo se reclasifica mientras está en proceso (con el equipo en el taller y el checklist abierto).");
        // Versión 2: el checklist se completa antes de reclasificar (cada Mal estado con observación y foto del antes)
        await ValidarChecklistCompletoAsync(await _db.PreventivoResultados.Where(x => x.OrdenTrabajoId == o.Id).ToListAsync());
        var ahora = DateTime.UtcNow;
        o.TipoMantenimiento = "Correctivo";
        o.FechaReclasificacion = ahora;
        o.MotivoReclasificacion = m;
        o.FechaInspeccionPrevia = ahora;
        o.FechaInicio ??= ahora;
        o.Descripcion = Recortar($"{o.Descripcion} — reclasificado a correctivo: {m}", 2000);
        o.UpdatedAt = ahora;
        Registrar(o.ReporteFallaId, o.Id, "RECLASIFICACION", "ACorrectivo", u, m);
        await _db.SaveChangesAsync();
        await _avisos.ReclasificadaAsync(o.Id, m, u.Id);
        return Resultado(o, "Orden reclasificada a correctiva: registra el diagnóstico (fallas) y continúa con la reparación.");
    }

    public async Task<ResultadoFlujoDto> ConfirmarTrasladoAreaAsync(int ordenId, UsuarioFlujo u)
    {
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.Estado != EstadoOrdenTrabajoEnum.Completada)
            throw new FlujoException(o.TipoMantenimiento == "Preventivo" ? "Primero termina el checklist." : "Primero aprueba las pruebas operativas.");
        if (o.FechaTrasladoArea != null) throw new FlujoException("Ya se confirmó que el equipo está en su área.");
        o.FechaTrasladoArea = DateTime.UtcNow;
        o.UltimoAvisoEntrega = DateTime.UtcNow;
        o.UpdatedAt = DateTime.UtcNow;
        o.Vehiculo.Ubicacion = UbicacionVehiculoEnum.Piso;
        o.Vehiculo.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "TRASLADO_AREA", "Confirmado", u, "Equipo en su área; por aprobar la entrega (Líder del área)");
        await _db.SaveChangesAsync();
        await _avisos.EnAreaAsync(o.Id, u.Id);
        return Resultado(o, "Equipo en su área: queda Por aprobar entrega. El Líder del área la aprueba desde su cuenta.");
    }

    /// <summary>
    /// Versión 2 (04-dic, EQE-24): la firma y el documento físico se sustituyen por la aprobación del Líder desde su
    /// cuenta (AprobarEntregaAsync). Los endpoints viejos responden 410 para que una pantalla vieja no cierre órdenes.
    /// </summary>
    public Task<ResultadoFlujoDto> LiberarAsync(int ordenId, LiberarEquipoRequest req, UsuarioFlujo u) =>
        throw new FlujoException("La firma física ya no se registra: el Líder del área aprueba la entrega desde su cuenta.", 410, "FlujoV2");

    public Task<ResultadoFlujoDto> SubirDocumentoAsync(int ordenId, IReadOnlyList<IFormFile> archivos, UsuarioFlujo u) =>
        throw new FlujoException("El documento firmado ya no se sube: la entrega la aprueba el Líder del área desde su cuenta.", 410, "FlujoV2");

    /// <summary>Correctivo: solo el Administrador la cancela y solo antes de la inspección previa (motivo obligatorio)</summary>
    public async Task<ResultadoFlujoDto> CancelarAsync(int ordenId, string? motivo, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La orden la cancela el Administrador.", 403);
        var m = Limpio(motivo) ?? throw new FlujoException("Escribe el motivo de la cancelación.", 400, "MotivoObligatorio");
        var o = await CargarAsync(ordenId);
        if (o.TipoMantenimiento == "Preventivo") throw new FlujoException("Un preventivo iniciado no se cancela: termina su checklist.");
        if (o.FechaInspeccionPrevia != null) throw new FlujoException("La orden ya pasó la inspección previa: ya no se puede cancelar.");
        var aceptada = o.FechaAceptacion != null;
        o.Estado = EstadoOrdenTrabajoEnum.Cancelada;
        o.Notas = string.IsNullOrWhiteSpace(o.Notas) ? $"Cancelada: {m}" : $"{o.Notas}\nCancelada: {m}";
        o.UpdatedAt = DateTime.UtcNow;
        o.Vehiculo.Estado = EstadoVehiculoEnum.Operativo;
        o.Vehiculo.Ubicacion = UbicacionVehiculoEnum.Piso;
        o.Vehiculo.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "ORDEN", "Cancelada", u, m);
        await _db.SaveChangesAsync();
        await _db.MaterialesOrdenTrabajo.Where(x => x.OrdenTrabajoId == o.Id && !x.Descontado).ExecuteDeleteAsync();
        if (aceptada) await _seleccion.CapacidadLiberadaAsync(o.EmpresaId, u.Id);
        await _avisos.OrdenCanceladaAsync(o.Id, m, u.Id);
        return Resultado(o, $"Orden {o.Folio} cancelada. El equipo regresa a Operativo.");
    }

    /// <summary>El técnico no puede continuar: el Administrador reasigna la orden a otro técnico de la empresa (motivo obligatorio)</summary>
    public async Task<ResultadoFlujoDto> ReasignarAsync(int ordenId, ReasignarElectricoRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La orden la reasigna el Administrador.", 403);
        var m = Recortar(Limpio(req.Motivo), 500) ?? throw new FlujoException("Escribe el motivo de la reasignación.", 400, "MotivoObligatorio");
        var o = await CargarAsync(ordenId);
        if (o.FechaAceptacion == null || o.TecnicoAsignadoId == null)
            throw new FlujoException("La orden aún no tiene técnico responsable: la acepta un técnico del proveedor.");
        var t = await _db.Users
            .Where(x => x.Id == req.TecnicoId && x.Status == UserStatusEnum.Activo && x.Roles.Any(r => r.Nombre == "Tecnico"))
            .Select(x => new { x.Id, x.NombreCompleto, x.EmpresaId }).FirstOrDefaultAsync()
            ?? throw new FlujoException("Técnico no encontrado o inactivo.", 404);
        if (t.EmpresaId != o.EmpresaId) throw new FlujoException("El técnico debe ser de la misma empresa proveedora.", 400);
        if (t.Id == o.TecnicoAsignadoId) throw new FlujoException("La orden ya es de ese técnico.");
        var anteriorId = o.TecnicoAsignadoId;
        var anterior = o.TecnicoAsignado?.NombreCompleto;
        o.TecnicoAsignadoId = t.Id;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "ORDEN", "Reasignada", u, $"De {anterior} a {t.NombreCompleto}: {m}",
            new { tecnicoAnteriorId = anteriorId, tecnicoAnterior = anterior, tecnicoId = t.Id, tecnico = t.NombreCompleto });
        await _db.SaveChangesAsync();
        await _avisos.ReasignadaAsync(o.Id, anteriorId, t.Id, t.NombreCompleto, m, u.Id);
        return Resultado(o, $"Orden {o.Folio} reasignada a {t.NombreCompleto}.");
    }

    // ===================== Preventivo programado =====================

    /// <summary>
    /// Solo un Técnico del proveedor inicia el preventivo (y lo acepta). Versión 2 (EQE-28/30): dentro de la ventana de
    /// 7 días o vencido, o antes con un preventivo anticipado (5000 h) autorizado por el Administrador; uno por equipo
    /// al mes (el segundo requiere autorización; el anticipado cuenta como el del mes o, si ya se hizo, como el del
    /// siguiente); sin otra orden abierta ni un preventivo en validación; tope de órdenes; y saldo del área de la póliza
    /// mayor o igual a la cuota por equipo.
    /// </summary>
    public async Task<ResultadoFlujoDto> IniciarPreventivoAsync(IniciarPreventivoRequest req, UsuarioFlujo u)
    {
        if (!u.Es("Tecnico")) throw new FlujoException("El preventivo solo lo inicia un técnico del proveedor de equipos eléctricos.", 403);
        await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        var v = await _db.Vehiculos.FirstOrDefaultAsync(x => x.Id == req.VehiculoId && x.Activo) ?? throw new FlujoException("Equipo no encontrado.", 404);
        var tipo = await _db.TiposVehiculo.FirstOrDefaultAsync(t => t.Id == (int)v.Tipo);
        if (tipo == null || tipo.FlujoMantenimiento != Electrico) throw new FlujoException("El preventivo programado es para equipos eléctricos.", 400);
        var proveedor = await ProveedorAsync() ?? throw new FlujoException("No hay un proveedor de equipos eléctricos configurado (Empresas Proveedoras).");
        var empresaUsuario = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.EmpresaId).FirstOrDefaultAsync();
        if (empresaUsuario != proveedor.Id) throw new FlujoException($"Solo los técnicos de {proveedor.Nombre} inician preventivos.", 403);

        var abierta = await Bloqueantes(v.Id).Select(o => o.Folio).FirstOrDefaultAsync();
        if (abierta != null) throw new FlujoException($"El equipo tiene la orden {abierta} abierta: el preventivo se inicia cuando se entregue.");
        var enValidacion = await _db.OrdenesTrabajo
            .Where(o => o.VehiculoId == v.Id && o.TipoMantenimiento == "Preventivo" && !Cerradas.Contains(o.Estado)).Select(o => o.Folio).FirstOrDefaultAsync();
        if (enValidacion != null)
            throw new FlujoException($"El preventivo anterior ({enValidacion}) está en validación del Administrador: el siguiente se inicia cuando se apruebe o se rechace.", 409, "PreventivoEnValidacion");
        var h = req.Horometro;
        if (h is null or <= 0) throw new FlujoException("Captura el horómetro actual del equipo.", 400, "HorometroObligatorio");
        if (v.Horometro.HasValue && h < v.Horometro) throw new FlujoException($"El horómetro no puede ser menor al último registrado ({v.Horometro:0.#} h).", 400, "HorometroMenor");

        var hoy = HoraLocal.Ahora.Date;
        var (estado, _) = EstadoPreventivo(v, tipo.HorasPreventivo, false, hoy);
        var autorizadas = await _db.SolicitudesPreventivo.Where(x => x.VehiculoId == v.Id && x.Estado == SolicitudPreventivo.Autorizada).OrderBy(x => x.Id).ToListAsync();
        SolicitudPreventivo? usada = null;
        // Un preventivo por equipo al mes: el segundo requiere autorización (adicional), esté o no programado
        var desdeMes = HoraLocal.AUtc(new DateTime(hoy.Year, hoy.Month, 1));
        var delMes = await _db.OrdenesTrabajo
            .Where(o => o.VehiculoId == v.Id && o.Flujo == Electrico && o.TipoMantenimiento == "Preventivo" && o.Estado != EstadoOrdenTrabajoEnum.Cancelada && o.FechaCreacion >= desdeMes)
            .Select(o => o.Folio).FirstOrDefaultAsync();
        if (delMes != null)
            usada = autorizadas.FirstOrDefault(x => x.Tipo == SolicitudPreventivo.Adicional)
                ?? throw new FlujoException($"El equipo ya tuvo un preventivo este mes ({delMes}): un segundo requiere autorización del Administrador («Solicitar preventivo adicional» con el motivo).", 409, "PreventivoDelMes");
        else if (estado == "Programado")
            usada = autorizadas.FirstOrDefault(x => x.Tipo == SolicitudPreventivo.Anticipado)
                ?? throw new FlujoException(
                    $"El preventivo de este equipo está programado para el {v.ProximoMantenimiento:dd/MM/yyyy}: se habilita {VentanaDias} días antes." +
                    (tipo.HorasPreventivo is > 0 ? $" Si ya alcanzó las {tipo.HorasPreventivo:N0} horas, usa «Solicitar preventivo anticipado» (lo autoriza el Administrador)." : ""),
                    409, "PreventivoProgramado");

        var (activas, capacidad) = await _seleccion.CapacidadAsync(proveedor.Id);
        if (activas >= capacidad)
            throw new FlujoException($"{proveedor.Nombre} tiene {activas} de {capacidad} órdenes activas (tope): no se pueden iniciar nuevas hasta liberar capacidad.", 409, "CapacidadEmpresa");
        CuotaArea cuota;
        try
        {
            cuota = await ExigirSaldoAreaAsync(proveedor, v, tipo.Nombre, u);
        }
        catch (FlujoException ex) when (ex.Codigo is "SaldoInsuficiente" or "SinPoliza")
        {
            await tx.RollbackAsync();
            var area = await _db.Areas.Where(a => a.Id == v.AreaId).Select(a => a.Nombre).FirstOrDefaultAsync() ?? "del equipo";
            await _avisos.SaldoInsuficienteAsync(v.Id, area, u.Id);
            throw;
        }

        var plantilla = await _db.ChecklistPreventivoCategorias.AsNoTracking()
            .Where(c => c.TipoVehiculoId == tipo.Id && c.Activo)
            .OrderBy(c => c.Numero)
            .Select(c => new { c.Numero, c.Nombre, Actividades = c.Actividades.Where(a => a.Activo).OrderBy(a => a.Orden).Select(a => new { a.Id, a.Numero, a.Descripcion }).ToList() })
            .ToListAsync();
        if (plantilla.Sum(c => c.Actividades.Count) == 0)
            throw new FlujoException($"El tipo {tipo.Nombre} no tiene checklist preventivo configurado (Configuración → Checklist preventivo).");

        var ahora = DateTime.UtcNow;
        var revision = usada?.Tipo == SolicitudPreventivo.Anticipado ? $"{tipo.HorasPreventivo ?? 5000} horas"
            : usada?.Tipo == SolicitudPreventivo.Adicional ? "Adicional" : "Mensual";
        var o = new OrdenTrabajo
        {
            Folio = await FolioGenerator.SiguienteAsync(_db.OrdenesTrabajo.Select(x => x.Folio), "OT"),
            VehiculoId = v.Id, CreadoPorId = u.Id, TecnicoAsignadoId = u.Id, EmpresaId = proveedor.Id,
            Estado = EstadoOrdenTrabajoEnum.Asignada, Prioridad = PrioridadEnum.Media, TipoMantenimiento = "Preventivo",
            Descripcion = $"Mantenimiento preventivo ({revision}) - {tipo.Nombre}",
            Flujo = Electrico, Horometro = h, TipoRevision = revision, SolicitudPreventivoId = usada?.Id,
            FechaCreacion = ahora, FechaAsignacion = ahora, FechaAceptacion = ahora, FechaSeleccion = ahora, CreatedAt = ahora
        };
        _db.OrdenesTrabajo.Add(o);
        await _db.SaveChangesAsync();
        var orden = 0;
        foreach (var c in plantilla)
            foreach (var a in c.Actividades)
                _db.PreventivoResultados.Add(new PreventivoResultado
                {
                    OrdenTrabajoId = o.Id, ActividadId = a.Id, CategoriaNumero = c.Numero, Categoria = c.Nombre, Numero = a.Numero,
                    Descripcion = a.Descripcion, Orden = ++orden
                });
        // Las autorizaciones del equipo se consumen con este preventivo
        foreach (var x in autorizadas)
        {
            x.Estado = SolicitudPreventivo.Usada;
            x.OrdenTrabajoId = o.Id;
        }
        v.Horometro = h;
        v.Estado = EstadoVehiculoEnum.FueraDeServicio;
        v.UpdatedAt = ahora;
        Registrar(null, o.Id, "INICIO", "Iniciado", u, $"Preventivo {revision} iniciado y aceptado; horómetro {h:0.#} h"
            + (estado == "Vencido" ? " (estaba vencido)" : "")
            + (usada != null ? $". Autorizado por el Administrador ({(usada.Tipo == SolicitudPreventivo.Anticipado ? "anticipado" : "segundo del mes")}): {usada.Motivo}" : "")
            + $". Área {cuota.Area}");
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        await _seleccion.AvisarCapacidadAsync(proveedor.Id, u.Id);
        return new ResultadoFlujoDto { Mensaje = $"Preventivo {o.Folio} iniciado. Recoge el equipo y confirma cuando ya esté en el taller.", OrdenId = o.Id, OrdenFolio = o.Folio };
    }

    /// <summary>El Administrador ajusta la fecha del próximo preventivo</summary>
    public async Task<EquipoElectricoDto> AjustarProximoAsync(int vehiculoId, DateTime fecha, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("Solo el Administrador ajusta las fechas de los preventivos.", 403);
        var v = await _db.Vehiculos.FirstOrDefaultAsync(x => x.Id == vehiculoId) ?? throw new FlujoException("Equipo no encontrado.", 404);
        if (!await TipoEsElectricoAsync((int)v.Tipo)) throw new FlujoException("El preventivo programado es para equipos eléctricos.", 400);
        var dia = HoraLocal.EsSoloFecha(fecha) ? fecha.Date : HoraLocal.DeUtc(fecha).Date;
        if (dia < HoraLocal.Ahora.Date.AddYears(-1) || dia > HoraLocal.Ahora.Date.AddYears(3)) throw new FlujoException("La fecha no es válida.", 400);
        var antes = v.ProximoMantenimiento;
        v.ProximoMantenimiento = DateTime.SpecifyKind(dia, DateTimeKind.Unspecified);
        v.UltimoAvisoPreventivo = null;
        v.UltimoAvisoPreventivoTipo = null;
        v.UpdatedAt = DateTime.UtcNow;
        _db.LogAcciones.Add(new LogAccion
        {
            UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = "AjustarPreventivo", Entidad = "Vehiculo", EntidadId = v.Id,
            Descripcion = $"Próximo preventivo de {v.Codigo}: {antes:dd/MM/yyyy} → {dia:dd/MM/yyyy}", Fecha = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
        if (antes?.Date != dia) await _avisos.PreventivoReprogramadoAsync(v.Id, antes, dia, u.Id);
        return (await ListarAsync(u, v.Id)).Equipos.First();
    }

    // ===================== Consultas =====================

    public async Task<EquiposElectricosDto> ListarAsync(UsuarioFlujo u, int? soloVehiculoId = null)
    {
        var tipos = await _db.TiposVehiculo.AsNoTracking().Where(t => t.FlujoMantenimiento == Electrico)
            .ToDictionaryAsync(t => t.Id, t => new { t.Nombre, t.FrecuenciaMantenimientoDias, t.HorasPreventivo });
        var tipoIds = tipos.Keys.ToList();
        var q = _db.Vehiculos.AsNoTracking().Include(v => v.Area).Where(v => v.Activo && tipoIds.Contains((int)v.Tipo));
        var area = await AreaLiderAsync(u);
        if (area != null) q = q.Where(v => v.AreaId == area);
        if (soloVehiculoId.HasValue) q = q.Where(v => v.Id == soloVehiculoId);
        var vehiculos = await q.OrderBy(v => v.Codigo).ToListAsync();
        var ids = vehiculos.Select(v => v.Id).ToList();
        var abiertas = await _db.OrdenesTrabajo.AsNoTracking()
            .Where(o => ids.Contains(o.VehiculoId) && !Cerradas.Contains(o.Estado))
            .ToListAsync();
        var ultimos = await _db.OrdenesTrabajo.AsNoTracking()
            .Where(o => ids.Contains(o.VehiculoId) && o.Flujo == Electrico && o.TipoMantenimiento == "Preventivo" && o.Estado == EstadoOrdenTrabajoEnum.Validada)
            .GroupBy(o => o.VehiculoId).Select(g => new { g.Key, Fecha = g.Max(o => o.FechaValidacion) })
            .ToDictionaryAsync(x => x.Key, x => x.Fecha);
        var hoy = HoraLocal.Ahora.Date;
        var desdeMes = HoraLocal.AUtc(new DateTime(hoy.Year, hoy.Month, 1));
        var conPreventivoMes = (await _db.OrdenesTrabajo.AsNoTracking()
            .Where(o => ids.Contains(o.VehiculoId) && o.Flujo == Electrico && o.TipoMantenimiento == "Preventivo" && o.Estado != EstadoOrdenTrabajoEnum.Cancelada && o.FechaCreacion >= desdeMes)
            .Select(o => o.VehiculoId).Distinct().ToListAsync()).ToHashSet();
        var solicitudes = (await _db.SolicitudesPreventivo.AsNoTracking()
                .Where(x => ids.Contains(x.VehiculoId) && (x.Estado == SolicitudPreventivo.Pendiente || x.Estado == SolicitudPreventivo.Autorizada))
                .OrderByDescending(x => x.Id).ToListAsync())
            .GroupBy(x => x.VehiculoId).ToDictionary(g => g.Key, g => g.First());
        var proveedor = await ProveedorAsync();
        var (activas, capacidad) = proveedor != null ? await _seleccion.CapacidadAsync(proveedor.Id) : (0, (await _presupuesto.LeerConfigAsync()).CapacidadMaxima);
        var empresaUsuario = u.Es("Tecnico") ? await _db.Users.Where(x => x.Id == u.Id).Select(x => x.EmpresaId).FirstOrDefaultAsync() : null;
        var tecnicoProveedor = u.Es("Tecnico") && proveedor != null && empresaUsuario == proveedor.Id;
        var verHorometro = u.EsAdmin || u.Es("Tecnico");
        var verMontos = await _polizas.VerMontosAsync(u);
        // Cuota y saldo por área (solo Administrador y Encargado del taller)
        var cuotas = new Dictionary<int, CuotaArea?>();
        if (verMontos && proveedor != null)
            foreach (var areaId in vehiculos.Where(v => v.AreaId != null).Select(v => v.AreaId!.Value).Distinct())
                cuotas[areaId] = await _polizas.CuotaVigenteAsync(proveedor.Id, areaId);

        var dto = new EquiposElectricosDto
        {
            Proveedor = proveedor?.Nombre, ProveedorId = proveedor?.Id, Activas = activas, Capacidad = capacidad, VerMontos = verMontos,
            SolicitudesPendientes = u.EsAdmin ? await _db.SolicitudesPreventivo.CountAsync(x => x.Estado == SolicitudPreventivo.Pendiente) : 0
        };
        var nombres = await _db.Users.Where(x => solicitudes.Values.Select(s => s.SolicitadoPorId).Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.NombreCompleto);
        foreach (var v in vehiculos)
        {
            var t = tipos[(int)v.Tipo];
            // La orden que tiene al equipo fuera de servicio va primero; si no, la que está en validación
            var abierta = abiertas.Where(o => o.VehiculoId == v.Id).OrderBy(o => o.FechaAprobacionEntrega != null).ThenByDescending(o => o.Id).FirstOrDefault();
            var bloquea = abierta != null && abierta.FechaAprobacionEntrega == null;
            var preventivoAbierto = abiertas.Any(o => o.VehiculoId == v.Id && o.TipoMantenimiento == "Preventivo");
            var (estado, sub) = EstadoEquipo(abierta);
            var (estadoPrev, dias) = EstadoPreventivo(v, t.HorasPreventivo, preventivoAbierto, hoy);
            var porOrden = ultimos.GetValueOrDefault(v.Id);
            var solicitud = solicitudes.GetValueOrDefault(v.Id);
            var cuota = v.AreaId != null ? cuotas.GetValueOrDefault(v.AreaId.Value) : null;
            var item = new EquipoElectricoDto
            {
                VehiculoId = v.Id, Codigo = v.Codigo, NumeroEconomico = v.NumeroEconomico, TipoId = (int)v.Tipo, Tipo = t.Nombre,
                Area = v.Area?.Nombre, AreaId = v.AreaId, Activo = v.Activo, Marca = v.Marca, Modelo = v.Modelo, NumeroSerie = v.NumeroSerie,
                EstadoEquipo = estado, SubestadoEquipo = sub, EstadoOrden = abierta == null ? null : EstadoOrden(abierta),
                OrdenId = abierta?.Id, OrdenFolio = abierta?.Folio, OrdenTipo = abierta?.TipoMantenimiento,
                UltimoPreventivo = porOrden.HasValue && (v.FechaUltimoPreventivo == null || porOrden > v.FechaUltimoPreventivo) ? porOrden : v.FechaUltimoPreventivo,
                ProximoPreventivo = v.ProximoMantenimiento, EstadoPreventivo = estadoPrev, DiasParaVencer = dias,
                Horometro = verHorometro ? v.Horometro : null,
                HorasDesdePreventivo = verHorometro && v.Horometro.HasValue && v.HorometroUltimoPreventivo.HasValue ? v.Horometro - v.HorometroUltimoPreventivo : null,
                HorometroUltimoPreventivo = verHorometro ? v.HorometroUltimoPreventivo : null,
                ProximoServicioHoras = verHorometro && v.HorometroUltimoPreventivo.HasValue && t.HorasPreventivo is > 0 ? v.HorometroUltimoPreventivo + t.HorasPreventivo : null,
                HorasPreventivo = t.HorasPreventivo, PeriodicidadDias = t.FrecuenciaMantenimientoDias ?? PeriodicidadPorDefecto,
                PreventivoEnElMes = conPreventivoMes.Contains(v.Id),
                CuotaEquipo = cuota?.CuotaEquipo, SaldoArea = cuota?.Saldo,
                Solicitud = solicitud == null || !(u.EsAdmin || tecnicoProveedor) ? null : new SolicitudPreventivoDto
                {
                    Id = solicitud.Id, VehiculoId = v.Id, Tipo = solicitud.Tipo, Motivo = solicitud.Motivo, Horometro = solicitud.Horometro, Estado = solicitud.Estado,
                    SolicitadoPor = solicitud.SolicitadoPorId.HasValue ? nombres.GetValueOrDefault(solicitud.SolicitadoPorId.Value) ?? solicitud.SolicitadoPorNombre : solicitud.SolicitadoPorNombre,
                    FechaSolicitud = solicitud.FechaSolicitud, ResueltaPor = solicitud.ResueltaPorNombre, FechaResolucion = solicitud.FechaResolucion
                }
            };
            if (!bloquea && (u.Es("Lider") || tecnicoProveedor)) item.Acciones.Add("reportar");
            if (!bloquea && !preventivoAbierto && tecnicoProveedor)
            {
                var autorizada = solicitud?.Estado == SolicitudPreventivo.Autorizada;
                var enVentana = estadoPrev is "Pendiente" or "Vencido";
                if ((enVentana && (!item.PreventivoEnElMes || (autorizada && solicitud!.Tipo == SolicitudPreventivo.Adicional)))
                    || (autorizada && solicitud!.Tipo == SolicitudPreventivo.Anticipado))
                    item.Acciones.Add("iniciarPreventivo");
                if (solicitud == null) item.Acciones.Add("solicitarPreventivo");
            }
            if (u.EsAdmin)
            {
                item.Acciones.Add("ajustarFecha");
                if (solicitud?.Estado == SolicitudPreventivo.Pendiente) item.Acciones.Add("resolverSolicitud");
            }
            dto.Equipos.Add(item);
        }
        return dto;
    }

    // ===================== Seguimiento de la orden (etapas y acciones) =====================

    public async Task<FlujoDto> ConstruirFlujoAsync(OrdenTrabajo o, ReporteFalla? r, UsuarioFlujo u)
    {
        var vehiculo = o.Vehiculo ?? await _db.Vehiculos.AsNoTracking().FirstAsync(x => x.Id == o.VehiculoId);
        var area = await AreaLiderAsync(u);
        if (area != null && vehiculo.AreaId != area) throw new FlujoException("Esta orden es de un equipo eléctrico de otra área.", 403);

        var preventivo = o.TipoMantenimiento == "Preventivo";
        var reclasificada = o.FechaReclasificacion != null;
        var ids = new[] { r?.ReportadoPorId, o.CreadoPorId, o.TecnicoAsignadoId, o.AprobacionEntregaPorId, o.DocumentoEntregaPorId, o.AprobacionFinalPorId, o.GarantiaPorId, o.ValidadoPorId }
            .Where(x => x.HasValue).Select(x => x!.Value).Distinct().ToList();
        var usuarios = await _db.Users.Where(x => ids.Contains(x.Id)).ToDictionaryAsync(x => x.Id, x => x.NombreCompleto);
        string? Nombre(int? id) => id.HasValue && usuarios.TryGetValue(id.Value, out var n) ? n : null;
        string? Corto(string? n) => n == null ? null : string.Join(' ', n.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2));

        var tipoNombre = await _db.TiposVehiculo.Where(t => t.Id == (int)vehiculo.Tipo).Select(t => t.Nombre).FirstOrDefaultAsync();
        var empresa = o.EmpresaId == null ? null : await _db.Empresas.Where(e => e.Id == o.EmpresaId).Select(e => e.Nombre).FirstOrDefaultAsync();
        var historial = await _db.HistorialFlujo.AsNoTracking()
            .Where(h => h.OrdenTrabajoId == o.Id || (r != null && h.ReporteFallaId == r.Id))
            .OrderBy(h => h.Fecha).ThenBy(h => h.Id).ToListAsync();
        var (activas, capacidad) = o.EmpresaId.HasValue ? await _seleccion.CapacidadAsync(o.EmpresaId.Value) : (0, 0);
        var llena = o.FechaAceptacion == null && o.EmpresaId.HasValue && activas >= capacidad;
        var cancelada = o.Estado == EstadoOrdenTrabajoEnum.Cancelada;
        var cerrada = o.Estado == EstadoOrdenTrabajoEnum.Validada || o.Estado == EstadoOrdenTrabajoEnum.Entregado;
        var tecnico = Nombre(o.TecnicoAsignadoId);
        var pruebasFallidas = historial.LastOrDefault(h => h.Etapa == "PRUEBAS");
        var ultimoRechazo = historial.LastOrDefault(h => h.Etapa == "APROBACION_ENTREGA" && h.Accion == "Rechazada");
        var (estadoEq, subEq) = EstadoEquipo(cerrada || cancelada ? null : o);
        var verHorometro = u.EsAdmin || u.Es("Tecnico");
        var fallas = await _db.DiagnosticoFallas.AsNoTracking().Where(x => x.OrdenTrabajoId == o.Id).OrderBy(x => x.Id).ToListAsync();

        var dto = new FlujoDto
        {
            Flujo = Electrico,
            ReporteId = r?.Id, ReporteFolio = r?.Folio, OrdenId = o.Id, OrdenFolio = o.Folio,
            VehiculoId = vehiculo.Id, VehiculoCodigo = vehiculo.Codigo, VehiculoTipo = tipoNombre,
            Cancelada = cancelada, ReportadoPorNombre = Nombre(r?.ReportadoPorId),
            ReporteDescripcion = r?.Descripcion, ReportePrioridad = r?.Prioridad, ReporteTipoMantenimiento = o.TipoMantenimiento,
            Historial = historial.Where(h => h.Accion != "Liberada" || h.Etapa == "LIBERACION").Select(h => new HistorialFlujoDto
            {
                Fecha = h.Fecha, Etapa = h.Etapa, Accion = h.Accion, Usuario = h.NombreUsuario, Rol = h.RolUsuario,
                // El horómetro solo lo ve el técnico (y el Administrador)
                Detalle = verHorometro || h.Detalle == null ? h.Detalle : System.Text.RegularExpressions.Regex.Replace(h.Detalle, @"\s*[Hh]orómetro [\d.,]+ h\.?;?", "").Trim()
            }).ToList()
        };
        var e = dto.Etapas;
        void Etapa(string clave, string nombre, string estado, string? etiqueta, string? responsable = null, string? mensaje = null, DateTime? fecha = null) =>
            e.Add(new EtapaFlujoDto { Clave = clave, Nombre = nombre, Estado = estado, Etiqueta = etiqueta, Responsable = responsable, Mensaje = mensaje, Fecha = fecha });

        if (!preventivo)
        {
            if (reclasificada)
                Etapa("REPORTE", "REPORTE", "completada", "Preventivo", tecnico, $"Preventivo reclasificado a correctivo: {o.MotivoReclasificacion}", o.FechaReclasificacion);
            else
                Etapa("REPORTE", "REPORTE", "completada", Corto(Nombre(r?.ReportadoPorId ?? o.CreadoPorId)), Nombre(r?.ReportadoPorId ?? o.CreadoPorId),
                    $"Reporte {r?.Folio}" + (r?.TipoReporte != null ? $": {r.TipoReporte}." : "."), r?.FechaReporte ?? o.FechaCreacion);
            if (o.FechaAceptacion == null)
                Etapa("ACEPTACION", "ACEPTACIÓN", llena ? "bloqueada" : "pendiente", llena ? "Tope lleno" : "En espera", $"Técnico de {empresa ?? "el proveedor"}",
                    llena ? $"{empresa} tiene {activas} de {capacidad} órdenes activas: la orden queda en espera hasta liberar capacidad."
                          : "Pendiente de que un técnico del proveedor la acepte y recoja el equipo.");
            else if (o.FechaIngresoTaller == null)
                Etapa("ACEPTACION", "ACEPTACIÓN", "pendiente", "Por ingresar", tecnico, $"Aceptada por {tecnico}; falta confirmar que el equipo ya está en el taller.", o.FechaAceptacion);
            else Etapa("ACEPTACION", "ACEPTACIÓN", "completada", Corto(tecnico), tecnico, "Equipo en el taller.", o.FechaIngresoTaller);

            if (o.FechaIngresoTaller == null) Etapa("INSPECCION_PREVIA", "INSPECCIÓN", "inactiva", "Técnico");
            else if (o.FechaInspeccionPrevia == null) Etapa("INSPECCION_PREVIA", "INSPECCIÓN", "pendiente", "Diagnóstico", tecnico, "Diagnóstico estructurado (catálogo de fallas) y horómetro actual.");
            else Etapa("INSPECCION_PREVIA", "INSPECCIÓN", "completada", reclasificada ? "Reclasificada" : $"{fallas.Count} falla(s)", tecnico,
                reclasificada && fallas.Count == 0 ? "Registra el diagnóstico de la falla encontrada en el preventivo." : o.Diagnostico, o.FechaInspeccionPrevia);

            var reparando = o.FechaInspeccionPrevia != null && o.FechaFinReparacion == null && o.Estado != EstadoOrdenTrabajoEnum.Completada && !cerrada;
            var resueltas = fallas.Count(x => x.Resuelta);
            if (o.FechaInspeccionPrevia == null) Etapa("REPARACION", "REPARACIÓN", "inactiva", "Técnico");
            else if (reparando && o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones)
                Etapa("REPARACION", "REPARACIÓN", "bloqueada", "Espera refacción", tecnico,
                    "En espera de refacción: la reparación continúa cuando todas las piezas solicitadas entren a inventario.");
            else if (reparando) Etapa("REPARACION", "REPARACIÓN", "pendiente", $"{resueltas} de {fallas.Count}", tecnico,
                pruebasFallidas?.Accion == "NoAprobadas" ? $"Las pruebas no se aprobaron: {pruebasFallidas.Detalle}"
                : ultimoRechazo != null && ultimoRechazo.Fecha > (o.FechaPruebas ?? DateTime.MinValue) ? $"El Líder rechazó la entrega: {ultimoRechazo.Detalle}"
                : "Marca cada falla como resuelta (con foto del después) o explica por qué no; si necesitas una pieza, solicita la refacción.");
            else Etapa("REPARACION", "REPARACIÓN", "completada", "Terminada", tecnico, $"{resueltas} de {fallas.Count} falla(s) resuelta(s).", o.FechaFinReparacion ?? o.FechaPruebas);

            if (o.FechaPruebas != null) Etapa("PRUEBAS", "PRUEBAS", "completada", "Aprobadas", tecnico, o.ResultadoPruebas, o.FechaPruebas);
            else if (o.FechaFinReparacion != null) Etapa("PRUEBAS", "PRUEBAS", "pendiente", "En pruebas", tecnico,
                ultimoRechazo != null && ultimoRechazo.Fecha > o.FechaFinReparacion ? $"El Líder rechazó la entrega: {ultimoRechazo.Detalle}" : "Verifica que la falla quedó corregida (calibración y parámetros).", o.FechaFinReparacion);
            else if (pruebasFallidas?.Accion == "NoAprobadas") Etapa("PRUEBAS", "PRUEBAS", "rechazada", "No aprobadas", tecnico, pruebasFallidas.Detalle, pruebasFallidas.Fecha);
            else Etapa("PRUEBAS", "PRUEBAS", "inactiva", "Técnico");
        }
        else
        {
            Etapa("INICIO", "INICIO", "completada", Corto(tecnico), tecnico,
                $"Preventivo {o.TipoRevision} iniciado" + (verHorometro ? $"; horómetro {o.Horometro:0.#} h." : "."), o.FechaCreacion);
            if (o.FechaIngresoTaller == null) Etapa("TRASLADO_TALLER", "TALLER", "pendiente", "Por ingresar", tecnico, "Falta confirmar que el equipo ya está en el taller.");
            else Etapa("TRASLADO_TALLER", "TALLER", "completada", "En taller", tecnico, null, o.FechaIngresoTaller);
            var filas = await _db.PreventivoResultados.CountAsync(x => x.OrdenTrabajoId == o.Id);
            var hechas = await _db.PreventivoResultados.CountAsync(x => x.OrdenTrabajoId == o.Id && x.Resultado != null);
            if (o.FechaIngresoTaller == null) Etapa("CHECKLIST", "CHECKLIST", "inactiva", "Técnico");
            else if (o.Estado == EstadoOrdenTrabajoEnum.EnProceso) Etapa("CHECKLIST", "CHECKLIST", "pendiente", $"{hechas} de {filas}", tecnico,
                ultimoRechazo != null && ultimoRechazo.Fecha > (o.FechaFinalizacion ?? DateTime.MinValue) && o.FechaFinalizacion == null && historial.Any(x => x.Etapa == "CHECKLIST")
                    ? $"El Líder rechazó la entrega: {ultimoRechazo.Detalle}"
                    : "Revisa cada actividad: Buen estado o Mal estado (con observación, foto del antes y su salida).");
            else Etapa("CHECKLIST", "CHECKLIST", "completada", $"{filas} de {filas}", tecnico, null, o.FechaFinalizacion);
        }

        // Versión 2: traslado al área › aprobación de la entrega (Líder desde su cuenta) › Disponible › validación /
        // aprobación final del Administrador › orden de pago (preventivo) o cierre (correctivo)
        var refacciones = await _db.RefaccionesOrden.AsNoTracking().Where(x => x.OrdenTrabajoId == o.Id).OrderBy(x => x.Id).ToListAsync();
        var pidioPieza = refacciones.Any(x => x.Estado != EstadoRefaccion.Cancelada);
        var rechazada = o.FechaRechazoDefinitivo != null;
        var v1 = o.FechaDocumentoEntrega != null; // cerrada con el documento firmado (versión anterior)
        if (o.Estado != EstadoOrdenTrabajoEnum.Completada && o.FechaTrasladoArea == null && !cerrada)
            Etapa("TRASLADO_AREA", "TRASLADO", "inactiva", "Técnico");
        else if (o.FechaTrasladoArea == null && !cerrada)
            Etapa("TRASLADO_AREA", "TRASLADO", "pendiente", "Llevar al área", tecnico, "Lleva el equipo a su área de origen y confirma cuando esté ahí.");
        else Etapa("TRASLADO_AREA", "TRASLADO", "completada", "En el área", tecnico, null, o.FechaTrasladoArea);

        var quienAprobo = Nombre(o.AprobacionEntregaPorId) ?? o.NombreLiderFirma;
        if (o.FechaAprobacionEntrega != null || (cerrada && !rechazada))
            Etapa("APROBACION_ENTREGA", "APROBACIÓN DE ENTREGA", "completada", o.AprobadaPorAdmin ? "Administrador" : v1 ? "Firmado" : "Aprobada", quienAprobo,
                o.AprobadaPorAdmin ? $"Aprobada por el Administrador en lugar del Líder: {o.MotivoAprobacionAdmin}"
                : v1 ? (o.NombreLiderFirma != null ? $"Firmó {o.NombreLiderFirma} (documento físico)." : "Documento físico firmado.")
                : $"Aprobó {quienAprobo}.", o.FechaAprobacionEntrega);
        else if (o.FechaTrasladoArea != null)
            Etapa("APROBACION_ENTREGA", "APROBACIÓN DE ENTREGA", "pendiente", "Por aprobar", "Líder del área",
                "El equipo está en su área: un Líder del área aprueba la entrega desde su cuenta (o la rechaza con motivo).", o.FechaTrasladoArea);
        else Etapa("APROBACION_ENTREGA", "APROBACIÓN DE ENTREGA", "inactiva", "Líder del área");

        if (preventivo)
        {
            var validados = await _db.PreventivoResultados.AsNoTracking().Where(x => x.OrdenTrabajoId == o.Id && x.EstadoValidacion != null)
                .Select(x => x.EstadoValidacion).ToListAsync();
            var observados = validados.Count(x => x == ValidacionObservado);
            if (rechazada) Etapa("VALIDACION", "VALIDACIÓN", "rechazada", "Rechazado", "Administrador", $"Rechazado definitivamente: {o.MotivoRechazoDefinitivo}", o.FechaRechazoDefinitivo);
            else if (cerrada) Etapa("VALIDACION", "VALIDACIÓN", "completada", v1 ? "—" : "Aprobado", Nombre(o.ValidadoPorId), v1 ? "Cerrado con el documento firmado (versión anterior)." : $"{validados.Count} ítem(s) intervenido(s) aprobado(s).", o.FechaValidacion);
            else if (o.FechaEnValidacion != null)
                Etapa("VALIDACION", "VALIDACIÓN", observados > 0 ? "rechazada" : "pendiente", observados > 0 ? $"{observados} observado(s)" : $"{validados.Count} ítem(s)", "Administrador",
                    observados > 0 ? $"El Administrador observó {observados} ítem(s); el taller debe responder." : "El Administrador revisa los ítems intervenidos (Mal estado) con sus fotos.", o.FechaEnValidacion);
            else Etapa("VALIDACION", "VALIDACIÓN", "inactiva", "Administrador");

            if (rechazada) Etapa("ORDEN_PAGO", "ORDEN DE PAGO", "inactiva", "Sin orden de pago", null, "Rechazado: sin orden de pago ni descuento de saldo.");
            else if (cerrada) Etapa("ORDEN_PAGO", "ORDEN DE PAGO", "completada", "Completado", Nombre(o.ValidadoPorId), v1 ? "Orden cerrada (versión anterior)." : "Se generó la orden de pago y se descontó la cuota del saldo del área.", o.FechaValidacion);
            else Etapa("ORDEN_PAGO", "ORDEN DE PAGO", "inactiva", "Administrador");
        }
        else
        {
            if (cerrada && (!pidioPieza || o.FechaAprobacionFinal != null || v1))
                Etapa("DISPONIBLE", "DISPONIBLE", "completada", "Cerrada", quienAprobo, pidioPieza ? "Equipo operativo." : "Equipo operativo; orden cerrada (sin orden de pago).", o.FechaAprobacionEntrega ?? o.FechaValidacion);
            else if (o.FechaAprobacionEntrega != null) Etapa("DISPONIBLE", "DISPONIBLE", "completada", "Operativo", quienAprobo, "Equipo operativo.", o.FechaAprobacionEntrega);
            else Etapa("DISPONIBLE", "DISPONIBLE", "inactiva", "Operativo");
            if (pidioPieza)
            {
                if (o.FechaAprobacionFinal != null) Etapa("APROBACION_FINAL", "APROBACIÓN FINAL", "completada", "Cerrada", Nombre(o.AprobacionFinalPorId), "Correctivo con pieza aprobado por el Administrador.", o.FechaAprobacionFinal);
                else if (o.FechaEnValidacion != null) Etapa("APROBACION_FINAL", "APROBACIÓN FINAL", "pendiente", "En validación", "Administrador", "Se pidió pieza: el Administrador da la aprobación final para cerrar la orden.", o.FechaEnValidacion);
                else Etapa("APROBACION_FINAL", "APROBACIÓN FINAL", "inactiva", "Administrador");
            }
        }
        if (cancelada && !rechazada)
            foreach (var x in e.Where(x => x.Estado != "completada")) { x.Estado = "inactiva"; x.Mensaje = "Orden cancelada."; }

        // Datos propios del flujo
        var docs = await _db.DocumentosEntrega.AsNoTracking().Where(d => d.OrdenTrabajoId == o.Id).OrderBy(d => d.Id)
            .Select(d => new DocumentoEntregaDto { Id = d.Id, Url = d.Url, NombreArchivo = d.NombreArchivo, TipoContenido = d.TipoContenido, Tamano = d.Tamano, SubidoPor = d.SubidoPorNombre, Fecha = d.Fecha })
            .ToListAsync();
        var fotos = await _db.EvidenciasFotograficas.AsNoTracking().Where(x => x.OrdenTrabajoId == o.Id && x.Momento != null).OrderBy(x => x.Id)
            .Select(x => new FotoEvidenciaDto { Id = x.Id, Url = x.UrlImagen, Momento = x.Momento, DiagnosticoFallaId = x.DiagnosticoFallaId, PreventivoResultadoId = x.PreventivoResultadoId, SubidoPor = x.SubidoPorNombre, Fecha = x.FechaCaptura })
            .ToListAsync();
        var verMontos = await _polizas.VerMontosAsync(u);
        var empresaInfo = o.EmpresaId == null ? null : await _db.Empresas.AsNoTracking().Where(x => x.Id == o.EmpresaId)
            .Select(x => new { x.EncargadoTallerId, Encargado = _db.Users.Where(y => y.Id == x.EncargadoTallerId).Select(y => new { y.NombreCompleto, y.Telefono }).FirstOrDefault() })
            .FirstOrDefaultAsync();
        var pago = await _db.RegistrosPago.AsNoTracking().Where(x => x.OrdenTrabajoId == o.Id).Select(x => new { x.Id, x.MontoTotal }).FirstOrDefaultAsync();
        var info = new ElectricoInfoDto
        {
            EsPreventivo = preventivo, EstadoEquipo = estadoEq, SubestadoEquipo = subEq, NumeroEconomico = vehiculo.NumeroEconomico,
            Horometro = verHorometro ? o.Horometro : null, VerHorometro = verHorometro, Empresa = empresa, Tecnico = tecnico,
            Diagnostico = o.Diagnostico, ResultadoPruebas = o.ResultadoPruebas,
            TrabajoRealizado = o.TrabajoRealizado, TipoRevision = o.TipoRevision, CodigoFallaEncontrado = o.CodigoFallaEncontrado,
            CodigoFalla = o.CodigoFalla, CodigoFallaResuelto = o.CodigoFallaResuelto, FechaAprobacionEntrega = o.FechaAprobacionEntrega,
            AproboEntrega = quienAprobo, LiderFirma = o.NombreLiderFirma, FechaDocumentoEntrega = o.FechaDocumentoEntrega, Documentos = docs,
            Activas = activas, Capacidad = capacidad, EstadoOrden = EstadoOrden(o), TipoReporte = r?.TipoReporte,
            FechaFinReparacion = o.FechaFinReparacion, FechaReclasificacion = o.FechaReclasificacion, MotivoReclasificacion = o.MotivoReclasificacion,
            Fallas = fallas.Select(f => new DiagnosticoFallaDto
            {
                Id = f.Id, Categoria = f.Categoria, ComponenteId = f.ComponenteId, Componente = f.Componente, TipoFalla = f.TipoFalla, EsOtro = f.EsOtro,
                Observacion = f.Observacion, Resuelta = f.Resuelta, FechaResuelta = f.FechaResuelta, ObservacionResolucion = f.ObservacionResolucion,
                RegistradaPor = f.RegistradaPorNombre, Fecha = f.Fecha, Fotos = fotos.Where(x => x.DiagnosticoFallaId == f.Id).ToList()
            }).ToList(),
            AprobadaPorAdmin = o.AprobadaPorAdmin, MotivoAprobacionAdmin = o.MotivoAprobacionAdmin, FechaEnValidacion = o.FechaEnValidacion,
            RequiereAprobacionFinal = !preventivo && pidioPieza, FechaAprobacionFinal = o.FechaAprobacionFinal, AproboFinal = Nombre(o.AprobacionFinalPorId),
            FechaRechazoDefinitivo = o.FechaRechazoDefinitivo, MotivoRechazoDefinitivo = o.MotivoRechazoDefinitivo,
            Encargado = empresaInfo?.Encargado?.NombreCompleto, TelefonoEncargado = empresaInfo?.Encargado?.Telefono,
            VerMontos = verMontos, MontoOrdenPago = verMontos ? pago?.MontoTotal : null, FolioOrdenPago = pago == null ? null : OrdenPagoService.Folio(pago.Id),
            FolioReporte = r?.Folio, Area = await _db.Areas.Where(x => x.Id == vehiculo.AreaId).Select(x => x.Nombre).FirstOrDefaultAsync(),
            // Formato de OT del proveedor (VES-FMT-12)
            Marca = vehiculo.Marca, Modelo = vehiculo.Modelo, NumeroSerie = vehiculo.NumeroSerie, FechaOrden = o.FechaCreacion,
            FechaInicioTrabajo = o.FechaIngresoTaller ?? o.FechaAceptacion,
            FechaTerminoTrabajo = preventivo ? o.FechaFinalizacion : o.FechaPruebas,
            RefaccionesInstaladas = await RefaccionesInstaladasAsync(o.Id, refacciones),
            DiasEnEspera = o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones && refacciones.Count > 0
                ? (int)(DateTime.UtcNow - refacciones.Where(x => x.Estado != EstadoRefaccion.Cancelada && x.Estado != EstadoRefaccion.EnInventario).Select(x => x.FechaSolicitud).DefaultIfEmpty(DateTime.UtcNow).Min()).TotalDays
                : null,
            Refacciones = await RefaccionesDtoAsync(o, refacciones, u),
            DocumentosOrden = await DocumentosOrdenDtoAsync(o.Id, refacciones)
        };
        if (verMontos && preventivo && o.EmpresaId != null && vehiculo.AreaId != null && !cerrada)
        {
            var cuota = await _polizas.CuotaVigenteAsync(o.EmpresaId.Value, vehiculo.AreaId.Value);
            info.CuotaPreventivo = cuota?.CuotaEquipo;
            info.AreaPoliza = cuota?.Area;
        }
        if (!preventivo) info.Garantia = await GarantiaAsync(o, Nombre);
        // Seguimiento 27-nov: el checklist del preventivo se muestra hasta que el técnico confirma que el equipo está en el taller
        var filasChecklist = o.FechaIngresoTaller == null
            ? new List<PreventivoResultado>()
            : await _db.PreventivoResultados.AsNoTracking().Where(x => x.OrdenTrabajoId == o.Id).OrderBy(x => x.Orden).ToListAsync();
        info.Checklist = filasChecklist.GroupBy(x => new { x.CategoriaNumero, x.Categoria }).OrderBy(g => g.Key.CategoriaNumero)
            .Select(g => new CategoriaResultadoDto
            {
                Numero = g.Key.CategoriaNumero, Nombre = g.Key.Categoria,
                Actividades = g.Select(x => new ActividadResultadoDto
                {
                    Id = x.Id, Numero = x.Numero, Descripcion = x.Descripcion, Resultado = x.Resultado, Observacion = x.Observacion, Salida = x.Salida,
                    EstadoValidacion = x.EstadoValidacion, ObservacionValidacion = x.ObservacionValidacion, RespuestaTaller = x.RespuestaTaller,
                    FechaRespuesta = x.FechaRespuesta, Fotos = fotos.Where(f => f.PreventivoResultadoId == x.Id).ToList()
                }).ToList()
            }).ToList();
        info.ItemsIntervenidos = filasChecklist.Count(x => x.EstadoValidacion != null);
        info.ItemsAprobados = filasChecklist.Count(x => x.EstadoValidacion == ValidacionAprobado);
        info.ItemsObservados = filasChecklist.Count(x => x.EstadoValidacion == ValidacionObservado);
        dto.Electrico = info;

        // Trabajos del reporte (si el reporte trae actividades del checklist)
        dto.Items.AddRange(await _db.OrdenesTrabajoChecklistItems.AsNoTracking().Where(i => i.OrdenTrabajoId == o.Id).OrderBy(i => i.Id)
            .Select(i => new ItemFlujoDto { Tipo = "checklist", Id = i.Id, ChecklistItemId = i.ChecklistItemId, Nombre = i.ChecklistItem.Pregunta, Cantidad = i.Cantidad, Notas = i.Notas, ReportadoPorTaller = i.ReportadoPorTaller })
            .ToListAsync());

        // Acciones: el técnico responsable ejecuta; el Líder del área aprueba o rechaza la entrega; el Administrador
        // cancela (antes de la inspección), reasigna, aprueba en lugar del Líder, valida y da la aprobación final
        var a = dto.Acciones;
        var trabaja = u.Es("Tecnico") && o.TecnicoAsignadoId == u.Id;
        var esEncargado = u.Es("Tecnico") && empresaInfo?.EncargadoTallerId == u.Id;
        if (!cancelada && !cerrada)
        {
            if (o.FechaAceptacion == null && u.Es("Tecnico"))
            {
                var empresaUsuario = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.EmpresaId).FirstOrDefaultAsync();
                if (empresaUsuario != null && empresaUsuario == o.EmpresaId)
                {
                    if (llena) dto.Bloqueo = e.First(x => x.Clave == "ACEPTACION").Mensaje;
                    else a.Add("aceptarElectrico");
                }
            }
            if (!preventivo && o.FechaInspeccionPrevia == null && u.EsAdmin) a.Add("cancelarElectrico");
            if (u.EsAdmin && o.FechaAceptacion != null && o.TecnicoAsignadoId != null && o.FechaAprobacionEntrega == null)
            {
                a.Add("reasignarElectrico");
                info.Tecnicos = await _db.Users
                    .Where(x => x.EmpresaId == o.EmpresaId && x.Status == UserStatusEnum.Activo && x.Roles.Any(rr => rr.Nombre == "Tecnico") && x.Id != o.TecnicoAsignadoId)
                    .OrderBy(x => x.NombreCompleto).Select(x => new OpcionDto { Id = x.Id, Nombre = x.NombreCompleto }).ToListAsync();
            }
            if (trabaja && o.FechaAceptacion != null && o.FechaIngresoTaller == null) a.Add("confirmarIngresoTaller");
            if (trabaja && !preventivo && o.FechaIngresoTaller != null && o.FechaInspeccionPrevia == null) a.Add("inspeccionPrevia");
            if (trabaja && EnReparacion(o)) { a.Add("fallasReparacion"); a.Add("terminarReparacion"); }
            if (trabaja && !preventivo && o.FechaInspeccionPrevia != null && o.FechaFinReparacion == null
                && (o.Estado == EstadoOrdenTrabajoEnum.EnProceso || o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones)) a.Add("solicitarRefaccion");
            if (trabaja && !preventivo && o.FechaFinReparacion != null && o.Estado != EstadoOrdenTrabajoEnum.Completada) a.Add("registrarPruebas");
            if (trabaja && preventivo && o.FechaIngresoTaller != null && o.Estado == EstadoOrdenTrabajoEnum.EnProceso) { a.Add("checklistPreventivo"); a.Add("reclasificarCorrectivo"); }
            if (trabaja && o.FechaIngresoTaller != null && o.FechaAprobacionEntrega == null) a.Add("subirEvidencia");
            if (trabaja && o.Estado == EstadoOrdenTrabajoEnum.Completada && o.FechaTrasladoArea == null) a.Add("confirmarTrasladoArea");
            if (o.FechaTrasladoArea != null && o.FechaAprobacionEntrega == null)
            {
                if (await PuedeAprobarComoLiderAsync(u, vehiculo.AreaId)) { a.Add("aprobarEntrega"); a.Add("rechazarEntrega"); }
                else if (u.EsAdmin) a.Add("aprobarEntregaAdmin");
            }
            if (u.EsAdmin && preventivo && o.FechaEnValidacion != null) { a.Add("validarPreventivo"); a.Add("rechazoDefinitivo"); }
            if ((trabaja || esEncargado) && preventivo && o.FechaEnValidacion != null && info.ItemsObservados > 0) a.Add("responderObservacion");
            if (u.EsAdmin && !preventivo && o.FechaEnValidacion != null && pidioPieza) a.Add("aprobacionFinal");
            if (u.EsAdmin && info.Garantia is { Posible: true, Marcada: false }) a.Add("marcarGarantia");
            if (o.FechaTrasladoArea != null && (u.EsAdmin || u.Es("Lider", "Tecnico"))) a.Add("imprimirFormatoEntrega");
        }
        if (cerrada && (u.EsAdmin || u.Es("Lider", "Tecnico")) && (o.FechaTrasladoArea != null || v1)) a.Add("imprimirFormatoEntrega");
        if (cerrada && u.EsAdmin && info.Garantia is { Posible: true, Marcada: false }) a.Add("marcarGarantia");
        return dto;
    }

    // ===================== Checklist preventivo (configuración) =====================

    public async Task<ChecklistPreventivoTipoDto> ChecklistTipoAsync(int tipoId)
    {
        var tipo = await _db.TiposVehiculo.AsNoTracking().FirstOrDefaultAsync(t => t.Id == tipoId) ?? throw new FlujoException("Tipo de vehículo no encontrado.", 404);
        var cats = await _db.ChecklistPreventivoCategorias.AsNoTracking().Where(c => c.TipoVehiculoId == tipoId && c.Activo).OrderBy(c => c.Numero)
            .Select(c => new CategoriaChecklistDto
            {
                Id = c.Id, Numero = c.Numero, Nombre = c.Nombre,
                Actividades = c.Actividades.Where(a => a.Activo).OrderBy(a => a.Orden).Select(a => new ActividadChecklistDto { Id = a.Id, Numero = a.Numero, Descripcion = a.Descripcion }).ToList()
            }).ToListAsync();
        return new ChecklistPreventivoTipoDto { TipoVehiculoId = tipo.Id, Tipo = tipo.Nombre, Categorias = cats };
    }

    /// <summary>Reemplaza el checklist del tipo (las órdenes ya iniciadas conservan su copia). Numera categorías y actividades.</summary>
    public async Task<ChecklistPreventivoTipoDto> GuardarChecklistTipoAsync(int tipoId, ChecklistPreventivoTipoDto req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("El checklist lo configura el Administrador.", 403);
        if (!await _db.TiposVehiculo.AnyAsync(t => t.Id == tipoId)) throw new FlujoException("Tipo de vehículo no encontrado.", 404);
        var categorias = req.Categorias.Where(c => !string.IsNullOrWhiteSpace(c.Nombre)).ToList();
        foreach (var c in categorias)
        {
            if (c.Nombre.Trim().Length > 150) throw new FlujoException($"El nombre de la categoría \"{c.Nombre[..40]}…\" pasa de 150 caracteres.", 400);
            if (c.Actividades.Count(a => !string.IsNullOrWhiteSpace(a.Descripcion)) == 0)
                throw new FlujoException($"La categoría {c.Nombre.Trim()} no tiene actividades.", 400);
            foreach (var a in c.Actividades.Where(a => a.Descripcion?.Trim().Length > 300))
                throw new FlujoException($"Una actividad de {c.Nombre.Trim()} pasa de 300 caracteres.", 400);
        }
        // Para avisar a los técnicos solo si el checklist de verdad cambió
        var previo = await _db.ChecklistPreventivoCategorias.AsNoTracking().Where(c => c.TipoVehiculoId == tipoId && c.Activo).OrderBy(c => c.Numero)
            .Select(c => new { c.Nombre, Actividades = c.Actividades.Where(a => a.Activo).OrderBy(a => a.Orden).Select(a => a.Descripcion).ToList() }).ToListAsync();
        var firmaPrevia = string.Join("\n", previo.Select(c => c.Nombre + "|" + string.Join("|", c.Actividades)));
        var firmaNueva = string.Join("\n", categorias.Select(c => c.Nombre.Trim().ToUpperInvariant() + "|"
            + string.Join("|", c.Actividades.Where(a => !string.IsNullOrWhiteSpace(a.Descripcion)).Select(a => a.Descripcion.Trim()))));
        await using var tx = await _db.Database.BeginTransactionAsync();
        await _db.ChecklistPreventivoCategorias.Where(c => c.TipoVehiculoId == tipoId).ExecuteDeleteAsync();
        var n = 0;
        foreach (var c in categorias)
        {
            n++;
            var cat = new ChecklistPreventivoCategoria { TipoVehiculoId = tipoId, Numero = n, Nombre = c.Nombre.Trim().ToUpperInvariant() };
            var m = 0;
            foreach (var a in c.Actividades.Where(a => !string.IsNullOrWhiteSpace(a.Descripcion)))
                cat.Actividades.Add(new ChecklistPreventivoActividad { Numero = $"{n}.{++m}", Descripcion = a.Descripcion.Trim(), Orden = m });
            _db.ChecklistPreventivoCategorias.Add(cat);
        }
        _db.LogAcciones.Add(new LogAccion
        {
            UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = "Editar", Entidad = "ChecklistPreventivo", EntidadId = tipoId,
            Descripcion = $"Checklist preventivo del tipo {tipoId}: {categorias.Count} categorías, {categorias.Sum(c => c.Actividades.Count(a => !string.IsNullOrWhiteSpace(a.Descripcion)))} actividades",
            Fecha = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        if (firmaPrevia != firmaNueva && await TipoEsElectricoAsync(tipoId)) await _avisos.ChecklistActualizadoAsync(tipoId, u.Id);
        return await ChecklistTipoAsync(tipoId);
    }

    // ===================== Catálogo de fallas =====================

    private static OpcionCatalogoDto Dto(CatalogoFalla c) => new()
    {
        Id = c.Id, Lista = c.Lista, TipoVehiculoId = c.TipoVehiculoId, Categoria = c.Categoria, Nombre = c.Nombre, Orden = c.Orden, Activo = c.Activo
    };

    /// <summary>Opciones del catálogo: las activas para elegir, o todas (con inactivas) para administrarlo</summary>
    public async Task<CatalogoFallasDto> CatalogoAsync(bool todas, int? tipoVehiculoId)
    {
        var q = _db.CatalogoFallas.AsNoTracking().AsQueryable();
        if (!todas) q = q.Where(c => c.Activo);
        if (tipoVehiculoId.HasValue) q = q.Where(c => c.Lista != ListaCatalogo.Componente || c.TipoVehiculoId == tipoVehiculoId);
        var filas = await q.OrderBy(c => c.Lista).ThenBy(c => c.TipoVehiculoId).ThenBy(c => c.Categoria).ThenBy(c => c.Orden).ThenBy(c => c.Nombre).ToListAsync();
        return new CatalogoFallasDto
        {
            TiposReporte = filas.Where(c => c.Lista == ListaCatalogo.TipoReporte).Select(Dto).ToList(),
            Categorias = filas.Where(c => c.Lista == ListaCatalogo.Categoria).Select(Dto).ToList(),
            TiposFalla = filas.Where(c => c.Lista == ListaCatalogo.TipoFalla).Select(Dto).ToList(),
            Componentes = filas.Where(c => c.Lista == ListaCatalogo.Componente).Select(Dto).ToList()
        };
    }

    /// <summary>El Administrador agrega, edita y desactiva opciones (no se borran, para conservar el historial)</summary>
    public async Task<OpcionCatalogoDto> GuardarOpcionAsync(int? id, OpcionCatalogoRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("El catálogo de fallas lo administra el Administrador.", 403);
        var nombre = Recortar(Limpio(req.Nombre), 150) ?? throw new FlujoException("Escribe el nombre de la opción.", 400);
        CatalogoFalla c;
        if (id.HasValue)
        {
            c = await _db.CatalogoFallas.FirstOrDefaultAsync(x => x.Id == id) ?? throw new FlujoException("Opción no encontrada.", 404);
        }
        else
        {
            var lista = Listas.FirstOrDefault(l => l.Equals(Limpio(req.Lista), StringComparison.OrdinalIgnoreCase))
                        ?? throw new FlujoException("Lista no válida (TipoReporte, Categoria, Componente o TipoFalla).", 400);
            c = new CatalogoFalla { Lista = lista, Nombre = nombre };
            if (lista == ListaCatalogo.Componente)
            {
                if (req.TipoVehiculoId == null || !await TipoEsElectricoAsync(req.TipoVehiculoId.Value))
                    throw new FlujoException("Elige el tipo de equipo eléctrico del componente.", 400);
                var cat = Limpio(req.Categoria) ?? throw new FlujoException("Elige la categoría del componente.", 400);
                if (!await _db.CatalogoFallas.AnyAsync(x => x.Lista == ListaCatalogo.Categoria && x.Nombre == cat))
                    throw new FlujoException($"La categoría {cat} no está en el catálogo.", 400);
                c.TipoVehiculoId = req.TipoVehiculoId;
                c.Categoria = cat;
            }
            c.Orden = (await _db.CatalogoFallas.Where(x => x.Lista == c.Lista && x.TipoVehiculoId == c.TipoVehiculoId && x.Categoria == c.Categoria)
                .MaxAsync(x => (int?)x.Orden) ?? 0) + 1;
            _db.CatalogoFallas.Add(c);
        }
        if (await _db.CatalogoFallas.AnyAsync(x => x.Id != c.Id && x.Lista == c.Lista && x.TipoVehiculoId == c.TipoVehiculoId && x.Categoria == c.Categoria && x.Nombre == nombre))
            throw new FlujoException($"Ya existe la opción {nombre} en esa lista.", 409);
        var anterior = c.Nombre;
        c.Nombre = nombre;
        c.Activo = req.Activo;
        c.UpdatedAt = DateTime.UtcNow;
        // Renombrar una categoría arrastra a sus componentes
        if (id.HasValue && c.Lista == ListaCatalogo.Categoria && anterior != nombre)
            await _db.CatalogoFallas.Where(x => x.Lista == ListaCatalogo.Componente && x.Categoria == anterior)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.Categoria, nombre));
        _db.LogAcciones.Add(new LogAccion
        {
            UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = id.HasValue ? "Editar" : "Crear", Entidad = "CatalogoFallas", EntidadId = c.Id,
            Descripcion = $"{c.Lista}: {(id.HasValue && anterior != nombre ? $"{anterior} → " : "")}{nombre}{(c.Activo ? "" : " (inactiva)")}", Fecha = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
        return Dto(c);
    }

    /// <summary>Fallas registradas como «Otro» que el Administrador aún no revisa</summary>
    public async Task<List<FallaOtroDto>> OtrosPendientesAsync()
    {
        var filas = await _db.DiagnosticoFallas.AsNoTracking().Where(f => f.EsOtro && !f.OtroRevisado)
            .Join(_db.OrdenesTrabajo, f => f.OrdenTrabajoId, o => o.Id, (f, o) => new { f, o.Folio, o.VehiculoId, o.Vehiculo.Codigo, o.Vehiculo.NumeroEconomico, o.Vehiculo.Tipo })
            .OrderByDescending(x => x.f.Fecha).ToListAsync();
        var tipos = await _db.TiposVehiculo.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Nombre);
        return filas.Select(x => new FallaOtroDto
        {
            Id = x.f.Id, OrdenId = x.f.OrdenTrabajoId, OrdenFolio = x.Folio, Equipo = x.NumeroEconomico ?? x.Codigo, TipoVehiculoId = (int)x.Tipo,
            Tipo = tipos.GetValueOrDefault((int)x.Tipo), Categoria = x.f.Categoria, Descripcion = x.f.Componente, TipoFalla = x.f.TipoFalla,
            RegistradaPor = x.f.RegistradaPorNombre, Fecha = x.f.Fecha
        }).ToList();
    }

    /// <summary>Convierte una falla «Otro» en opción nueva del catálogo (componente de su tipo y categoría)</summary>
    public async Task<OpcionCatalogoDto> AgregarOtroAsync(int fallaId, string? nombre, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("El catálogo de fallas lo administra el Administrador.", 403);
        var f = await _db.DiagnosticoFallas.FirstOrDefaultAsync(x => x.Id == fallaId && x.EsOtro) ?? throw new FlujoException("Falla «Otro» no encontrada.", 404);
        var tipoId = await _db.OrdenesTrabajo.Where(o => o.Id == f.OrdenTrabajoId).Select(o => (int)o.Vehiculo.Tipo).FirstAsync();
        var texto = Recortar(Limpio(nombre), 150) ?? f.Componente;
        var existente = await _db.CatalogoFallas.FirstOrDefaultAsync(x => x.Lista == ListaCatalogo.Componente && x.TipoVehiculoId == tipoId && x.Categoria == f.Categoria && x.Nombre == texto);
        OpcionCatalogoDto opcion;
        if (existente != null)
        {
            existente.Activo = true;
            existente.UpdatedAt = DateTime.UtcNow;
            opcion = Dto(existente);
        }
        else opcion = await GuardarOpcionAsync(null, new OpcionCatalogoRequest { Lista = ListaCatalogo.Componente, TipoVehiculoId = tipoId, Categoria = f.Categoria, Nombre = texto }, u);
        f.OtroRevisado = true;
        await _db.SaveChangesAsync();
        return opcion;
    }

    /// <summary>El Administrador revisó la falla «Otro» y no la agrega al catálogo</summary>
    public async Task<bool> DescartarOtroAsync(int fallaId, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("El catálogo de fallas lo administra el Administrador.", 403);
        var f = await _db.DiagnosticoFallas.FirstOrDefaultAsync(x => x.Id == fallaId && x.EsOtro) ?? throw new FlujoException("Falla «Otro» no encontrada.", 404);
        f.OtroRevisado = true;
        await _db.SaveChangesAsync();
        return true;
    }

    // ===================== Dashboard =====================

    public async Task<IndicadoresElectricosDto> IndicadoresAsync(UsuarioFlujo? u = null)
    {
        var tipos = await _db.TiposVehiculo.AsNoTracking().Where(t => t.FlujoMantenimiento == Electrico).ToDictionaryAsync(t => t.Id, t => new { t.Nombre, t.HorasPreventivo });
        var ids = tipos.Keys.ToList();
        var qv = _db.Vehiculos.AsNoTracking().Where(v => v.Activo && ids.Contains((int)v.Tipo));
        var area = u == null ? null : await AreaLiderAsync(u);
        if (area != null) qv = qv.Where(v => v.AreaId == area);
        var vehiculos = await qv.ToListAsync();
        var vIds = vehiculos.Select(v => v.Id).ToList();
        var abiertas = await _db.OrdenesTrabajo.AsNoTracking().Where(o => vIds.Contains(o.VehiculoId) && !Cerradas.Contains(o.Estado)).ToListAsync();
        var hoy = HoraLocal.Ahora.Date;
        var dto = new IndicadoresElectricosDto { TotalEquipos = vehiculos.Count };
        foreach (var v in vehiculos)
        {
            // Versión 2: manda la orden que tiene al equipo fuera de servicio (sin entrega aprobada)
            var abierta = abiertas.FirstOrDefault(o => o.VehiculoId == v.Id && o.FechaAprobacionEntrega == null) ?? abiertas.FirstOrDefault(o => o.VehiculoId == v.Id);
            var preventivoAbierto = abiertas.Any(o => o.VehiculoId == v.Id && o.TipoMantenimiento == "Preventivo");
            var (estadoPrev, dias) = EstadoPreventivo(v, tipos[(int)v.Tipo].HorasPreventivo, preventivoAbierto, hoy);
            var (estadoEq, _) = EstadoEquipo(abierta);
            if (estadoEq == "Operativo") dto.Operativos++;
            else
            {
                dto.FueraDeServicio++;
                var tipo = tipos[(int)v.Tipo].Nombre;
                var fila = dto.FueraPorTipo.FirstOrDefault(x => x.Tipo == tipo);
                if (fila == null) dto.FueraPorTipo.Add(fila = new FueraServicioTipoDto { Tipo = tipo });
                if (abierta!.TipoMantenimiento == "Preventivo") fila.Preventivo++; else fila.Correctivo++;
            }
            if (estadoPrev == "Vencido") dto.PreventivosVencidos++;
            else
            {
                dto.PreventivosAlDia++;
                if (dias is >= 0 and <= VentanaDias) dto.PreventivosProximos++;
            }
        }
        dto.CumplimientoPreventivos = vehiculos.Count == 0 ? 100 : Math.Round(dto.PreventivosAlDia * 100.0 / vehiculos.Count, 1);
        // Tiempo fuera de servicio: del reporte (o inicio del preventivo) a la liberación del equipo
        var desde = DateTime.UtcNow.AddDays(-90);
        var cerradas = await _db.OrdenesTrabajo.AsNoTracking()
            .Where(o => vIds.Contains(o.VehiculoId) && o.Flujo == Electrico && o.Estado == EstadoOrdenTrabajoEnum.Validada && o.FechaValidacion >= desde)
            .Select(o => new { o.FechaCreacion, Fin = o.FechaAprobacionEntrega ?? o.FechaValidacion }).ToListAsync();
        dto.HorasPromedioFueraServicio = cerradas.Count == 0 ? null : Math.Round(cerradas.Average(x => (x.Fin!.Value - x.FechaCreacion).TotalHours), 1);
        var proveedor = await ProveedorAsync();
        if (proveedor != null)
        {
            (dto.Activas, dto.Capacidad) = await _seleccion.CapacidadAsync(proveedor.Id);
            dto.Proveedor = proveedor.Nombre;
        }
        else dto.Capacidad = (await _presupuesto.LeerConfigAsync()).CapacidadMaxima;
        var desde180 = DateTime.UtcNow.AddDays(-180);
        dto.FallasRecurrentes = (await _db.OrdenesTrabajo.AsNoTracking()
                .Where(o => vIds.Contains(o.VehiculoId) && o.Flujo == Electrico && o.TipoMantenimiento != "Preventivo" && o.Estado != EstadoOrdenTrabajoEnum.Cancelada && o.FechaCreacion >= desde180)
                .GroupBy(o => o.VehiculoId).Select(g => new { g.Key, N = g.Count() }).OrderByDescending(x => x.N).Take(10).ToListAsync())
            .Select(x =>
            {
                var v = vehiculos.FirstOrDefault(y => y.Id == x.Key);
                return new FallasEquipoDto
                {
                    VehiculoId = x.Key, Equipo = v == null ? $"#{x.Key}" : (v.NumeroEconomico ?? v.Codigo),
                    Tipo = v == null ? null : tipos.GetValueOrDefault((int)v.Tipo)?.Nombre, Correctivos = x.N
                };
            }).ToList();
        // Fallas más frecuentes del diagnóstico (catálogo)
        var diag = await _db.DiagnosticoFallas.AsNoTracking()
            .Where(f => f.Fecha >= desde180 && _db.OrdenesTrabajo.Any(o => o.Id == f.OrdenTrabajoId && vIds.Contains(o.VehiculoId) && o.Estado != EstadoOrdenTrabajoEnum.Cancelada))
            .Select(f => new { f.Categoria, f.Componente, f.TipoFalla }).ToListAsync();
        dto.FallasPorComponente = diag.GroupBy(f => new { f.Componente, f.Categoria }).Select(g => new ConteoFallaDto { Nombre = g.Key.Componente, Detalle = g.Key.Categoria, Total = g.Count() })
            .OrderByDescending(x => x.Total).ThenBy(x => x.Nombre).Take(10).ToList();
        dto.FallasPorCategoria = diag.GroupBy(f => f.Categoria).Select(g => new ConteoFallaDto { Nombre = g.Key, Total = g.Count() }).OrderByDescending(x => x.Total).ToList();
        dto.FallasPorTipoFalla = diag.GroupBy(f => f.TipoFalla).Select(g => new ConteoFallaDto { Nombre = g.Key, Total = g.Count() }).OrderByDescending(x => x.Total).ToList();
        return dto;
    }

    // ===================== Recordatorios (proceso en segundo plano) =====================

    /// <summary>Recordatorios de preventivo (7, 3 y 1 día; vencidos cada 3 días), entregas sin aprobar (cada 2 h), observaciones, facturas, refacciones y pólizas</summary>
    public async Task<int> EjecutarAvisosAsync()
    {
        var enviados = 0;
        var ahora = DateTime.UtcNow;
        var hoy = HoraLocal.Ahora.Date;
        var tipos = await TiposElectricosAsync();
        var vehiculos = await _db.Vehiculos.Where(v => v.Activo && tipos.Contains((int)v.Tipo) && v.ProximoMantenimiento != null).ToListAsync();
        // Sin recordatorio: equipo fuera de servicio (orden sin entrega aprobada) o con un preventivo abierto (aunque esté en validación)
        var conOrden = await _db.OrdenesTrabajo.Where(o => !Cerradas.Contains(o.Estado) && (o.FechaAprobacionEntrega == null || o.TipoMantenimiento == "Preventivo"))
            .Select(o => o.VehiculoId).Distinct().ToListAsync();
        foreach (var v in vehiculos.Where(v => !conOrden.Contains(v.Id)))
        {
            var dias = (v.ProximoMantenimiento!.Value.Date - hoy).Days;
            string? tipo = dias < 0 ? "Vencido" : dias == 0 ? "Hoy" : dias == 1 ? "1Dia" : dias <= 3 ? "3Dias" : dias <= VentanaDias ? "Ventana" : null;
            if (tipo == null) continue;
            var repetir = tipo == "Vencido" && v.UltimoAvisoPreventivoTipo == "Vencido" && v.UltimoAvisoPreventivo <= ahora.AddDays(-3);
            if (v.UltimoAvisoPreventivoTipo == tipo && !repetir) continue;
            v.UltimoAvisoPreventivo = ahora;
            v.UltimoAvisoPreventivoTipo = tipo;
            await _db.SaveChangesAsync();
            await _avisos.RecordatorioPreventivoAsync(v.Id, tipo);
            enviados++;
        }

        // Versión 2: equipo en el área sin aprobar la entrega, cada 2 horas al Líder y al Administrador
        var porAprobar = await _db.OrdenesTrabajo
            .Where(o => o.Flujo == Electrico && !Cerradas.Contains(o.Estado) && o.FechaTrasladoArea != null && o.FechaAprobacionEntrega == null)
            .ToListAsync();
        foreach (var o in porAprobar)
        {
            var desde = o.UltimoAvisoEntrega ?? o.FechaTrasladoArea!.Value;
            if (desde > ahora.AddHours(-2)) continue;
            o.UltimoAvisoEntrega = ahora;
            await _db.SaveChangesAsync();
            await _avisos.EntregaSinFirmaAsync(o.Id);
            enviados++;
        }
        enviados += await AvisosV2Async();
        return enviados;
    }
}

/// <summary>Corre los recordatorios del flujo eléctrico cada 10 minutos</summary>
public class AvisosElectricosHostedService : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly ILogger<AvisosElectricosHostedService> _logger;

    public AvisosElectricosHostedService(IServiceScopeFactory scopes, ILogger<AvisosElectricosHostedService> logger)
    {
        _scopes = scopes;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var scope = _scopes.CreateScope();
                var servicio = scope.ServiceProvider.GetRequiredService<EquiposElectricosService>();
                await servicio.EjecutarAvisosAsync();
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                _logger.LogWarning(ex, "No se pudieron revisar los recordatorios del flujo eléctrico");
            }
            await Task.Delay(TimeSpan.FromMinutes(10), stoppingToken);
        }
    }
}
