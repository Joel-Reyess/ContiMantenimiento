using System.Globalization;
using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;
using MantenimientoEquipos.Utils;

namespace MantenimientoEquipos.Services;

/// <summary>Línea vigente de la póliza preventiva de un área y su cuota</summary>
public record CuotaArea(int PolizaId, int PolizaAreaId, int AreaId, string Area, decimal MontoAnual, decimal CuotaMensual, decimal CuotaEquipo, int EquiposActivos, decimal Saldo);

/// <summary>
/// Póliza y saldo del flujo eléctrico (versión 2, 04-dic, EQE-30). Aplica solo a los preventivos:
///  * Póliza preventiva: una por empresa y año, con una línea por área (monto anual y equipos cubiertos), vigencia
///    y un documento anexo. Cuota mensual del área = monto anual ÷ 12; cuota por equipo = cuota mensual ÷ equipos
///    eléctricos activos del área (igual para montacargas, tugger y traspaleta).
///  * Saldo por área en su propio libro (MovimientosPoliza, 4 decimales, sin punto flotante): asignación al cargar la
///    póliza, ajustes con motivo, descuento al aprobar el Administrador el preventivo (etapa «Orden de pago») y
///    reversión si esa orden de pago se elimina o se cancela. Saldo de la empresa = suma de los saldos de sus áreas.
///  * Un preventivo solo inicia si el saldo del área es mayor o igual a la cuota por equipo (sin excepciones).
///  * Póliza de correctivos: solo el archivo con su vigencia (sin saldo). Ambas avisan a 60, 30 y 15 días del vencimiento.
///  * Los montos solo los ven el Administrador y el Encargado del taller.
/// </summary>
public class PolizasService
{
    private static readonly string[] ExtensionesDocumento = { ".pdf", ".jpg", ".jpeg", ".png", ".xlsx", ".xls", ".docx" };
    private const long MaxBytesDocumento = 20 * 1024 * 1024;
    private static readonly int[] DiasAvisoVencimiento = { 60, 30, 15 };

    private readonly MantenimientoDbContext _db;
    private readonly ElectricoAvisos _avisos;
    private readonly IWebHostEnvironment _env;

    public PolizasService(MantenimientoDbContext db, ElectricoAvisos avisos, IWebHostEnvironment env)
    {
        _db = db;
        _avisos = avisos;
        _env = env;
    }

    public static decimal R4(decimal x) => Math.Round(x, 4, MidpointRounding.AwayFromZero);
    public static string Moneda(decimal monto) => monto.ToString("C2", CultureInfo.GetCultureInfo("es-MX"));
    private static string? Limpio(string? t) => string.IsNullOrWhiteSpace(t) ? null : t.Trim();
    private static string? Recortar(string? t, int max) => t == null || t.Length <= max ? t : t[..max];

    public Task<Empresa?> ProveedorAsync() =>
        _db.Empresas.Where(e => e.ProveedorElectrico).OrderByDescending(e => e.Activo).ThenBy(e => e.Id).FirstOrDefaultAsync();

    /// <summary>Técnico marcado como Encargado del taller de alguna empresa</summary>
    public async Task<bool> EsEncargadoAsync(UsuarioFlujo u) =>
        u.Es("Tecnico") && await _db.Empresas.AnyAsync(e => e.EncargadoTallerId == u.Id);

    /// <summary>Montos (pólizas, cuotas, saldos y órdenes de pago): solo el Administrador y el Encargado del taller</summary>
    public async Task<bool> VerMontosAsync(UsuarioFlujo u) => u.EsAdmin || await EsEncargadoAsync(u);

    private Task<List<int>> TiposElectricosAsync() =>
        _db.TiposVehiculo.Where(t => t.FlujoMantenimiento == EquiposElectricosService.Electrico).Select(t => t.Id).ToListAsync();

    public async Task<Dictionary<int, int>> EquiposActivosPorAreaAsync()
    {
        var tipos = await TiposElectricosAsync();
        return await _db.Vehiculos.Where(v => v.Activo && v.AreaId != null && tipos.Contains((int)v.Tipo))
            .GroupBy(v => v.AreaId!.Value).Select(g => new { g.Key, N = g.Count() })
            .ToDictionaryAsync(x => x.Key, x => x.N);
    }

    public Task<decimal> SaldoLineaAsync(int polizaAreaId) =>
        _db.MovimientosPoliza.Where(m => m.PolizaAreaId == polizaAreaId).SumAsync(m => (decimal?)m.Monto).ContinueWith(t => t.Result ?? 0m);

    private async Task<Dictionary<int, (decimal Saldo, decimal Descontado)>> SaldosLineasAsync(IReadOnlyCollection<int> ids)
    {
        var filas = await _db.MovimientosPoliza.Where(m => ids.Contains(m.PolizaAreaId))
            .GroupBy(m => m.PolizaAreaId)
            .Select(g => new
            {
                g.Key,
                Saldo = g.Sum(m => m.Monto),
                Descuentos = g.Where(m => m.Tipo == MovimientoPoliza.Descuento).Sum(m => (decimal?)m.Monto) ?? 0,
                Reversiones = g.Where(m => m.Tipo == MovimientoPoliza.Reversion).Sum(m => (decimal?)m.Monto) ?? 0
            })
            .ToListAsync();
        return filas.ToDictionary(x => x.Key, x => (x.Saldo, -(x.Descuentos + x.Reversiones)));
    }

    public static decimal CuotaMensual(decimal montoAnual) => R4(montoAnual / 12m);
    public static decimal CuotaEquipo(decimal montoAnual, int equipos) => equipos <= 0 ? CuotaMensual(montoAnual) : R4(montoAnual / 12m / equipos);

    /// <summary>Línea de la póliza preventiva vigente del área (la de inicio más reciente si hay varias), con su cuota y saldo</summary>
    public async Task<CuotaArea?> CuotaVigenteAsync(int empresaId, int areaId, DateTime? dia = null)
    {
        var hoy = (dia ?? HoraLocal.Ahora).Date;
        var linea = await _db.PolizaAreas.AsNoTracking()
            .Where(a => a.AreaId == areaId && a.Poliza.EmpresaId == empresaId && a.Poliza.Activa && a.Poliza.Tipo == Poliza.Preventivo
                        && a.Poliza.FechaInicio <= hoy && a.Poliza.FechaFin >= hoy)
            .OrderByDescending(a => a.Poliza.FechaInicio).ThenByDescending(a => a.PolizaId)
            .Select(a => new { a.Id, a.PolizaId, a.AreaId, a.MontoAnual, Area = _db.Areas.Where(x => x.Id == a.AreaId).Select(x => x.Nombre).FirstOrDefault() })
            .FirstOrDefaultAsync();
        if (linea == null) return null;
        var equipos = (await EquiposActivosPorAreaAsync()).GetValueOrDefault(areaId);
        var saldo = await SaldoLineaAsync(linea.Id);
        return new CuotaArea(linea.PolizaId, linea.Id, linea.AreaId, linea.Area ?? $"Área {areaId}", linea.MontoAnual,
            CuotaMensual(linea.MontoAnual), CuotaEquipo(linea.MontoAnual, equipos), equipos, saldo);
    }

    // ===================== Consulta =====================

    private static string Vigencia(Poliza p, DateTime hoy) =>
        !p.Activa ? "Inactiva" : p.FechaInicio.Date > hoy ? "Futura" : p.FechaFin.Date < hoy ? "Vencida" : "Vigente";

    public async Task<PolizasDto> ListarAsync(UsuarioFlujo u)
    {
        if (!await VerMontosAsync(u)) throw new FlujoException("Las pólizas y saldos solo los ven el Administrador y el Encargado del taller.", 403);
        var proveedor = await ProveedorAsync();
        var hoy = HoraLocal.Ahora.Date;
        var q = _db.Polizas.AsNoTracking().Include(p => p.Areas).AsQueryable();
        // El Encargado del taller solo ve las de su empresa
        if (!u.EsAdmin)
        {
            var empresas = await _db.Empresas.Where(e => e.EncargadoTallerId == u.Id).Select(e => e.Id).ToListAsync();
            q = q.Where(p => empresas.Contains(p.EmpresaId));
        }
        var polizas = await q.OrderByDescending(p => p.FechaInicio).ThenByDescending(p => p.Id).ToListAsync();
        var areas = await _db.Areas.AsNoTracking().ToDictionaryAsync(a => a.Id, a => a.Nombre);
        var empresasNombre = await _db.Empresas.AsNoTracking().ToDictionaryAsync(e => e.Id, e => e.Nombre);
        var equipos = await EquiposActivosPorAreaAsync();
        var saldos = await SaldosLineasAsync(polizas.SelectMany(p => p.Areas).Select(a => a.Id).ToList());
        var umbral = await UmbralAsync();

        var dto = new PolizasDto { Proveedor = proveedor?.Nombre, ProveedorId = proveedor?.Id, PuedeEditar = u.EsAdmin };
        foreach (var p in polizas)
        {
            var item = new PolizaDto
            {
                Id = p.Id, EmpresaId = p.EmpresaId, Empresa = empresasNombre.GetValueOrDefault(p.EmpresaId), Tipo = p.Tipo, Anio = p.Anio,
                FechaInicio = p.FechaInicio, FechaFin = p.FechaFin, DocumentoUrl = p.DocumentoUrl, DocumentoNombre = p.DocumentoNombre,
                Notas = p.Notas, Activa = p.Activa, Vigencia = Vigencia(p, hoy), DiasParaVencer = (p.FechaFin.Date - hoy).Days,
                CreadoPor = p.CreadoPorNombre, CreatedAt = p.CreatedAt
            };
            foreach (var a in p.Areas.OrderBy(a => areas.GetValueOrDefault(a.AreaId)))
            {
                var n = equipos.GetValueOrDefault(a.AreaId);
                var (saldo, descontado) = saldos.GetValueOrDefault(a.Id);
                var cuota = CuotaEquipo(a.MontoAnual, n);
                item.Areas.Add(new PolizaAreaDto
                {
                    Id = a.Id, AreaId = a.AreaId, Area = areas.GetValueOrDefault(a.AreaId) ?? $"Área {a.AreaId}", MontoAnual = a.MontoAnual,
                    EquiposCubiertos = a.EquiposCubiertos, EquiposActivos = n, CuotaMensual = CuotaMensual(a.MontoAnual), CuotaEquipo = cuota,
                    Saldo = saldo, Descontado = descontado, EstadoSaldo = EstadoSaldo(saldo, cuota, a.MontoAnual, umbral)
                });
            }
            item.MontoTotal = item.Areas.Sum(a => a.MontoAnual);
            item.SaldoTotal = item.Areas.Sum(a => a.Saldo);
            dto.Polizas.Add(item);
        }
        dto.SaldoEmpresa = dto.Polizas.Where(p => p.Tipo == Poliza.Preventivo && p.Vigencia == "Vigente" && p.EmpresaId == proveedor?.Id).Sum(p => p.SaldoTotal);
        return dto;
    }

    private static string EstadoSaldo(decimal saldo, decimal cuota, decimal montoAnual, int umbral) =>
        saldo < cuota || saldo <= 0 ? "Insuficiente" : montoAnual > 0 && saldo <= montoAnual * umbral / 100m ? "Bajo" : "Normal";

    private async Task<int> UmbralAsync()
    {
        var valor = await _db.ConfiguracionSistema.Where(c => c.Clave == PresupuestoService.ClaveUmbral).Select(c => c.Valor).FirstOrDefaultAsync();
        return int.TryParse(valor, out var u) && u is > 0 and < 100 ? u : PresupuestoService.UmbralPorDefecto;
    }

    public async Task<List<MovimientoPolizaDto>> MovimientosAsync(int? polizaId, int? polizaAreaId, UsuarioFlujo u)
    {
        if (!await VerMontosAsync(u)) throw new FlujoException("Los movimientos de la póliza solo los ven el Administrador y el Encargado del taller.", 403);
        var q = _db.MovimientosPoliza.AsNoTracking().AsQueryable();
        if (polizaAreaId.HasValue) q = q.Where(m => m.PolizaAreaId == polizaAreaId);
        if (polizaId.HasValue) q = q.Where(m => m.PolizaId == polizaId);
        if (!u.EsAdmin)
        {
            var empresas = await _db.Empresas.Where(e => e.EncargadoTallerId == u.Id).Select(e => e.Id).ToListAsync();
            q = q.Where(m => empresas.Contains(m.EmpresaId));
        }
        var areas = await _db.Areas.AsNoTracking().ToDictionaryAsync(a => a.Id, a => a.Nombre);
        return (await q.OrderByDescending(m => m.Fecha).ThenByDescending(m => m.Id).Take(500).ToListAsync())
            .Select(m => new MovimientoPolizaDto
            {
                Id = m.Id, PolizaAreaId = m.PolizaAreaId, Area = areas.GetValueOrDefault(m.AreaId), Tipo = m.Tipo, Monto = m.Monto,
                SaldoResultante = m.SaldoResultante, FolioPago = m.FolioPago, FolioOrden = m.FolioOrden, VehiculoCodigo = m.VehiculoCodigo,
                Motivo = m.Motivo, Usuario = m.NombreUsuario, Fecha = m.Fecha
            }).ToList();
    }

    // ===================== Alta, edición y ajustes =====================

    private void Movimiento(PolizaArea linea, Poliza p, string tipo, decimal monto, decimal saldoAntes, string? motivo, UsuarioFlujo? u,
        int? pagoId = null, string? folioPago = null, int? ordenId = null, string? folioOrden = null, int? vehiculoId = null, string? vehiculo = null) =>
        _db.MovimientosPoliza.Add(new MovimientoPoliza
        {
            PolizaAreaId = linea.Id, PolizaId = p.Id, EmpresaId = p.EmpresaId, AreaId = linea.AreaId, Tipo = tipo, Monto = R4(monto),
            SaldoResultante = R4(saldoAntes + monto), Motivo = Recortar(Limpio(motivo), 500), UsuarioId = u?.Id, NombreUsuario = Recortar(u?.Nombre ?? "Sistema", 150),
            RegistroPagoId = pagoId, FolioPago = folioPago, OrdenTrabajoId = ordenId, FolioOrden = folioOrden, VehiculoId = vehiculoId,
            VehiculoCodigo = Recortar(vehiculo, 60), Fecha = DateTime.UtcNow
        });

    private static DateTime Dia(DateTime f) => DateTime.SpecifyKind(HoraLocal.EsSoloFecha(f) ? f.Date : HoraLocal.DeUtc(f).Date, DateTimeKind.Unspecified);

    public async Task<PolizaDto> GuardarAsync(int? id, PolizaRequest req, IFormFile? documento, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("Las pólizas las carga y ajusta el Administrador.", 403);
        var tipo = string.Equals(Limpio(req.Tipo), Poliza.Correctivo, StringComparison.OrdinalIgnoreCase) ? Poliza.Correctivo : Poliza.Preventivo;
        var inicio = Dia(req.FechaInicio);
        var fin = Dia(req.FechaFin);
        if (req.FechaInicio == default || req.FechaFin == default) throw new FlujoException("Captura las fechas de vigencia (inicio y fin).", 400);
        if (fin <= inicio) throw new FlujoException("La fecha de fin de la vigencia debe ser posterior a la de inicio.", 400);
        var anio = req.Anio is >= 2000 and <= 2100 ? req.Anio : inicio.Year;
        if (documento != null)
        {
            var ext = Path.GetExtension(documento.FileName).ToLowerInvariant();
            if (!ExtensionesDocumento.Contains(ext)) throw new FlujoException("El documento de la póliza debe ser PDF, imagen, Excel o Word.", 400);
            if (documento.Length > MaxBytesDocumento) throw new FlujoException("El documento pasa de 20 MB.", 400);
        }
        var lineas = tipo == Poliza.Correctivo ? new List<PolizaAreaRequest>() : req.Areas.Where(a => a.AreaId > 0).ToList();
        if (tipo == Poliza.Preventivo)
        {
            if (lineas.Count == 0) throw new FlujoException("Agrega al menos un área con su monto anual.", 400);
            if (lineas.GroupBy(a => a.AreaId).Any(g => g.Count() > 1)) throw new FlujoException("Cada área va una sola vez en la póliza.", 400);
            if (lineas.Any(a => a.MontoAnual <= 0)) throw new FlujoException("El monto anual de cada área debe ser mayor a $0.", 400);
            if (lineas.Any(a => a.MontoAnual > 100_000_000_000m)) throw new FlujoException("El monto anual no es válido.", 400);
            if (lineas.Any(a => a.EquiposCubiertos < 0)) throw new FlujoException("Los equipos cubiertos no pueden ser negativos.", 400);
            var ids = lineas.Select(a => a.AreaId).ToList();
            var existen = await _db.Areas.CountAsync(a => ids.Contains(a.Id));
            if (existen != ids.Count) throw new FlujoException("Una de las áreas no existe.", 400);
        }

        var proveedor = await ProveedorAsync() ?? throw new FlujoException("No hay un proveedor de equipos eléctricos configurado (Empresas Proveedoras).");
        await using var tx = await _db.Database.BeginTransactionAsync();
        Poliza p;
        if (id.HasValue)
        {
            p = await _db.Polizas.Include(x => x.Areas).FirstOrDefaultAsync(x => x.Id == id) ?? throw new FlujoException("Póliza no encontrada.", 404);
            if (p.Tipo != tipo) throw new FlujoException("El tipo de la póliza no se cambia: carga una nueva.", 400);
        }
        else
        {
            p = new Poliza { EmpresaId = proveedor.Id, Tipo = tipo, CreadoPorId = u.Id, CreadoPorNombre = Recortar(u.Nombre, 150), CreatedAt = DateTime.UtcNow };
            _db.Polizas.Add(p);
        }
        if (await _db.Polizas.AnyAsync(x => x.Id != p.Id && x.EmpresaId == p.EmpresaId && x.Tipo == tipo && x.Anio == anio && x.Activa) && req.Activa)
            throw new FlujoException($"Ya hay una póliza {(tipo == Poliza.Preventivo ? "preventiva" : "de correctivos")} activa de {anio} para esta empresa: edítala o desactívala.", 409);
        var cambioVigencia = p.FechaFin != fin;
        p.Anio = anio;
        p.FechaInicio = inicio;
        p.FechaFin = fin;
        p.Notas = Recortar(Limpio(req.Notas), 500);
        p.Activa = req.Activa;
        p.UpdatedAt = id.HasValue ? DateTime.UtcNow : null;
        if (cambioVigencia) p.UltimoAvisoVencimiento = null;
        await _db.SaveChangesAsync();

        if (documento != null)
        {
            var carpeta = Path.Combine(_env.WebRootPath ?? Path.Combine(_env.ContentRootPath, "wwwroot"), "uploads", "polizas", p.Id.ToString());
            Directory.CreateDirectory(carpeta);
            var nombre = $"{Guid.NewGuid():N}{Path.GetExtension(documento.FileName).ToLowerInvariant()}";
            await using (var fs = File.Create(Path.Combine(carpeta, nombre)))
                await documento.CopyToAsync(fs);
            p.DocumentoUrl = $"/uploads/polizas/{p.Id}/{nombre}";
            p.DocumentoNombre = Recortar(Path.GetFileName(documento.FileName), 200);
        }

        // Líneas por área: alta = asignación del monto anual; cambio de monto = ajuste por la diferencia
        foreach (var l in lineas)
        {
            var linea = p.Areas.FirstOrDefault(a => a.AreaId == l.AreaId);
            if (linea == null)
            {
                linea = new PolizaArea { PolizaId = p.Id, AreaId = l.AreaId, MontoAnual = R4(l.MontoAnual), EquiposCubiertos = l.EquiposCubiertos };
                _db.PolizaAreas.Add(linea);
                await _db.SaveChangesAsync();
                Movimiento(linea, p, MovimientoPoliza.Asignacion, linea.MontoAnual, 0, $"Póliza {p.Anio}: monto anual del área", u);
            }
            else
            {
                linea.EquiposCubiertos = l.EquiposCubiertos;
                var nuevo = R4(l.MontoAnual);
                if (nuevo != linea.MontoAnual)
                {
                    var saldo = await SaldoLineaAsync(linea.Id);
                    Movimiento(linea, p, MovimientoPoliza.Ajuste, nuevo - linea.MontoAnual, saldo,
                        $"Cambio del monto anual: {Moneda(linea.MontoAnual)} → {Moneda(nuevo)}", u);
                    linea.MontoAnual = nuevo;
                    linea.UltimoAvisoSaldo = null;
                }
            }
        }
        // Áreas que se quitan: solo si no han tenido descuentos (si no, se conserva el historial)
        foreach (var quitar in p.Areas.Where(a => a.Id > 0 && lineas.All(l => l.AreaId != a.AreaId)).ToList())
        {
            if (await _db.MovimientosPoliza.AnyAsync(m => m.PolizaAreaId == quitar.Id && m.Tipo == MovimientoPoliza.Descuento))
                throw new FlujoException("No se puede quitar un área que ya tiene preventivos descontados de su saldo; ajusta su monto.", 409);
            await _db.MovimientosPoliza.Where(m => m.PolizaAreaId == quitar.Id).ExecuteDeleteAsync();
            _db.PolizaAreas.Remove(quitar);
        }
        _db.LogAcciones.Add(new LogAccion
        {
            UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = id.HasValue ? "Editar" : "Crear", Entidad = "Poliza", EntidadId = p.Id,
            Descripcion = $"Póliza {(tipo == Poliza.Preventivo ? "preventiva" : "de correctivos")} {p.Anio} ({inicio:dd/MM/yyyy} – {fin:dd/MM/yyyy})"
                          + (tipo == Poliza.Preventivo ? $": {lineas.Count} área(s), {Moneda(lineas.Sum(a => a.MontoAnual))} anual" : ""),
            Fecha = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        return (await ListarAsync(u)).Polizas.First(x => x.Id == p.Id);
    }

    public async Task<MovimientoPolizaDto> AjustarAsync(AjustePolizaRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("Los ajustes de saldo los hace el Administrador.", 403);
        var motivo = Recortar(Limpio(req.Motivo), 500) ?? throw new FlujoException("Escribe el motivo del ajuste.", 400, "MotivoObligatorio");
        if (req.Monto == 0) throw new FlujoException("El ajuste debe ser distinto de $0.", 400);
        var linea = await _db.PolizaAreas.Include(a => a.Poliza).FirstOrDefaultAsync(a => a.Id == req.PolizaAreaId)
                    ?? throw new FlujoException("Área de la póliza no encontrada.", 404);
        var antes = await SaldoLineaAsync(linea.Id);
        if (antes + req.Monto < 0) throw new FlujoException($"El ajuste dejaría el saldo del área en negativo (saldo actual {Moneda(antes)}).", 400);
        Movimiento(linea, linea.Poliza, MovimientoPoliza.Ajuste, req.Monto, antes, motivo, u);
        await _db.SaveChangesAsync();
        await AvisarSaldoAsync(linea.Id, u.Id);
        var m = await _db.MovimientosPoliza.AsNoTracking().Where(x => x.PolizaAreaId == linea.Id).OrderByDescending(x => x.Id).FirstAsync();
        var area = await _db.Areas.Where(a => a.Id == m.AreaId).Select(a => a.Nombre).FirstOrDefaultAsync();
        return new MovimientoPolizaDto
        {
            Id = m.Id, PolizaAreaId = m.PolizaAreaId, Area = area, Tipo = m.Tipo, Monto = m.Monto, SaldoResultante = m.SaldoResultante,
            Motivo = m.Motivo, Usuario = m.NombreUsuario, Fecha = m.Fecha
        };
    }

    // ===================== Descuento y reversión =====================

    /// <summary>
    /// Preventivo aprobado por el Administrador (etapa «Orden de pago»): descuenta la cuota por equipo del saldo del
    /// área en ese momento. La orden de pago ya debe estar guardada (necesita su Id). No guarda: va en la transacción.
    /// </summary>
    public async Task<CuotaArea> DescontarPreventivoAsync(OrdenTrabajo o, Vehiculo v, RegistroPago pago, UsuarioFlujo u, CuotaArea cuota)
    {
        var linea = await _db.PolizaAreas.Include(a => a.Poliza).FirstAsync(a => a.Id == cuota.PolizaAreaId);
        var saldo = await SaldoLineaAsync(linea.Id);
        Movimiento(linea, linea.Poliza, MovimientoPoliza.Descuento, -cuota.CuotaEquipo, saldo, $"Cuota del preventivo {o.Folio}", u,
            pago.Id, OrdenPagoService.Folio(pago.Id), o.Id, o.Folio, v.Id, v.NumeroEconomico ?? v.Codigo);
        return cuota;
    }

    /// <summary>
    /// Deja el libro de la póliza como debe estar para esas órdenes de pago: eliminada o cancelada = el importe
    /// regresa al área; cancelada que se vuelve a aprobar = se descuenta otra vez. Guarda los movimientos.
    /// </summary>
    public async Task SincronizarPagosAsync(IReadOnlyCollection<int> pagoIds, bool eliminadas, ContextoPresupuesto ctx)
    {
        var ids = pagoIds.Distinct().ToList();
        if (ids.Count == 0) return;
        var movimientos = await _db.MovimientosPoliza.AsNoTracking()
            .Where(m => m.RegistroPagoId != null && ids.Contains(m.RegistroPagoId.Value)
                        && (m.Tipo == MovimientoPoliza.Descuento || m.Tipo == MovimientoPoliza.Reversion))
            .OrderBy(m => m.Id).ToListAsync();
        if (movimientos.Count == 0) return;
        var estados = await _db.RegistrosPago.AsNoTracking().Where(p => ids.Contains(p.Id)).ToDictionaryAsync(p => p.Id, p => p.Estado);
        var lineas = new HashSet<int>();
        foreach (var g in movimientos.GroupBy(m => m.RegistroPagoId!.Value))
        {
            var original = g.First(m => m.Tipo == MovimientoPoliza.Descuento);
            var neto = g.Sum(m => m.Monto); // descuento (−) + reversiones (+)
            var debeConsumir = !eliminadas && estados.TryGetValue(g.Key, out var estado) && estado != EstadoPagoEnum.Rechazado;
            var objetivo = debeConsumir ? original.Monto : 0m;
            var diferencia = objetivo - neto;
            if (diferencia == 0) continue;
            var linea = await _db.PolizaAreas.Include(a => a.Poliza).FirstOrDefaultAsync(a => a.Id == original.PolizaAreaId);
            if (linea == null) continue;
            var saldo = await SaldoLineaAsync(linea.Id);
            var tipo = diferencia > 0 ? MovimientoPoliza.Reversion : MovimientoPoliza.Descuento;
            var motivo = Limpio(ctx.Motivo) ?? (tipo == MovimientoPoliza.Descuento
                ? $"La orden de pago {original.FolioPago} se reactivó"
                : eliminadas ? $"Se eliminó la orden de pago {original.FolioPago}" : $"Se canceló la orden de pago {original.FolioPago}");
            _db.MovimientosPoliza.Add(new MovimientoPoliza
            {
                PolizaAreaId = linea.Id, PolizaId = linea.PolizaId, EmpresaId = linea.Poliza.EmpresaId, AreaId = linea.AreaId, Tipo = tipo,
                Monto = R4(diferencia), SaldoResultante = R4(saldo + diferencia), RegistroPagoId = g.Key, FolioPago = original.FolioPago,
                OrdenTrabajoId = original.OrdenTrabajoId, FolioOrden = original.FolioOrden, VehiculoId = original.VehiculoId, VehiculoCodigo = original.VehiculoCodigo,
                Motivo = Recortar(motivo, 500), UsuarioId = ctx.UsuarioId, NombreUsuario = Recortar(ctx.NombreUsuario ?? "Sistema", 150), Fecha = DateTime.UtcNow
            });
            await _db.SaveChangesAsync();
            lineas.Add(linea.Id);
        }
        foreach (var l in lineas) await AvisarSaldoAsync(l, ctx.UsuarioId);
    }

    // ===================== Avisos =====================

    /// <summary>Saldo bajo (cruzó el umbral) o insuficiente (menor a la cuota por equipo): Administrador y Encargado del taller, una vez por cambio</summary>
    public async Task AvisarSaldoAsync(int polizaAreaId, int? actor)
    {
        var linea = await _db.PolizaAreas.Include(a => a.Poliza).FirstOrDefaultAsync(a => a.Id == polizaAreaId);
        if (linea == null || !linea.Poliza.Activa) return;
        var saldo = await SaldoLineaAsync(linea.Id);
        var equipos = (await EquiposActivosPorAreaAsync()).GetValueOrDefault(linea.AreaId);
        var estado = EstadoSaldo(saldo, CuotaEquipo(linea.MontoAnual, equipos), linea.MontoAnual, await UmbralAsync());
        var previo = linea.UltimoAvisoSaldo ?? "Normal";
        if (estado == previo) return;
        linea.UltimoAvisoSaldo = estado == "Normal" ? null : estado;
        await _db.SaveChangesAsync();
        if (estado == "Normal" || (previo == "Insuficiente" && estado == "Bajo")) return;
        var area = await _db.Areas.Where(a => a.Id == linea.AreaId).Select(a => a.Nombre).FirstOrDefaultAsync() ?? "del área";
        var empresa = await _db.Empresas.Where(e => e.Id == linea.Poliza.EmpresaId).Select(e => e.Nombre).FirstOrDefaultAsync() ?? "la empresa";
        await _avisos.SaldoAreaAsync(linea.Poliza.EmpresaId, empresa, area, estado == "Insuficiente", actor);
    }

    /// <summary>Pólizas (preventivas y de correctivos) a 60, 30 y 15 días de vencer: un aviso por umbral</summary>
    public async Task<int> AvisarVencimientosAsync()
    {
        var hoy = HoraLocal.Ahora.Date;
        var limite = hoy.AddDays(DiasAvisoVencimiento.Max());
        var polizas = await _db.Polizas.Where(p => p.Activa && p.FechaFin >= hoy && p.FechaFin <= limite).ToListAsync();
        var enviados = 0;
        foreach (var p in polizas)
        {
            var dias = (p.FechaFin.Date - hoy).Days;
            var umbral = DiasAvisoVencimiento.Where(d => dias <= d).Min();
            if (p.UltimoAvisoVencimiento.HasValue && p.UltimoAvisoVencimiento <= umbral) continue;
            p.UltimoAvisoVencimiento = umbral;
            await _db.SaveChangesAsync();
            var empresa = await _db.Empresas.Where(e => e.Id == p.EmpresaId).Select(e => e.Nombre).FirstOrDefaultAsync() ?? "la empresa";
            await _avisos.PolizaPorVencerAsync(p.EmpresaId, empresa, p.Tipo, dias, p.FechaFin);
            enviados++;
        }
        return enviados;
    }
}
