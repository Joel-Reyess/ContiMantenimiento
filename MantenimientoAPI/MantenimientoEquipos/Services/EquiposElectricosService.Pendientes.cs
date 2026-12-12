using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;
using MantenimientoEquipos.Utils;

namespace MantenimientoEquipos.Services;

// Versión 2 (04-dic): preventivo anticipado / adicional (EQE-28), pendientes por rol (EQE-31), módulo Vehículos
// Eléctricos con selección múltiple (EQE-22) y recordatorios.
public partial class EquiposElectricosService
{
    public const string ClaveUltimoResumenRefacciones = "Electrico.UltimoResumenRefacciones";

    // ===================== Solicitudes de preventivo =====================

    private static SolicitudPreventivoDto Dto(SolicitudPreventivo s, string? equipo, string? area, string? folio) => new()
    {
        Id = s.Id, VehiculoId = s.VehiculoId, Equipo = equipo, Area = area, Tipo = s.Tipo, Motivo = s.Motivo, Horometro = s.Horometro, Estado = s.Estado,
        SolicitadoPor = s.SolicitadoPorNombre, FechaSolicitud = s.FechaSolicitud, ResueltaPor = s.ResueltaPorNombre, FechaResolucion = s.FechaResolucion,
        MotivoRechazo = s.MotivoRechazo, OrdenId = s.OrdenTrabajoId, OrdenFolio = folio
    };

    /// <summary>
    /// El técnico del proveedor pide un preventivo fuera de lo normal: «Anticipado» (el equipo llegó a las 5000 h antes
    /// de su fecha) o «Adicional» (segundo preventivo del mes). El Administrador lo autoriza.
    /// </summary>
    public async Task<SolicitudPreventivoDto> SolicitarPreventivoAsync(SolicitudPreventivoRequest req, UsuarioFlujo u)
    {
        if (!u.Es("Tecnico")) throw new FlujoException("El preventivo anticipado lo solicita un técnico del proveedor.", 403);
        var proveedor = await ProveedorAsync() ?? throw new FlujoException("No hay un proveedor de equipos eléctricos configurado (Empresas Proveedoras).");
        var empresaUsuario = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.EmpresaId).FirstOrDefaultAsync();
        if (empresaUsuario != proveedor.Id) throw new FlujoException($"Solo los técnicos de {proveedor.Nombre} solicitan preventivos.", 403);
        var v = await _db.Vehiculos.AsNoTracking().Include(x => x.Area).FirstOrDefaultAsync(x => x.Id == req.VehiculoId && x.Activo) ?? throw new FlujoException("Equipo no encontrado.", 404);
        var tipo = await _db.TiposVehiculo.AsNoTracking().FirstOrDefaultAsync(t => t.Id == (int)v.Tipo);
        if (tipo == null || tipo.FlujoMantenimiento != Electrico) throw new FlujoException("El preventivo programado es para equipos eléctricos.", 400);
        var clase = Limpio(req.Tipo) switch
        {
            SolicitudPreventivo.Anticipado => SolicitudPreventivo.Anticipado,
            SolicitudPreventivo.Adicional => SolicitudPreventivo.Adicional,
            _ => throw new FlujoException("La solicitud es de preventivo Anticipado o Adicional.", 400)
        };
        var motivo = Recortar(Limpio(req.Motivo), 500) ?? throw new FlujoException("Escribe el motivo de la solicitud.", 400, "MotivoObligatorio");
        if (req.Horometro is < 0) throw new FlujoException("El horómetro no es válido.", 400);
        if (await _db.SolicitudesPreventivo.AnyAsync(x => x.VehiculoId == v.Id && (x.Estado == SolicitudPreventivo.Pendiente || x.Estado == SolicitudPreventivo.Autorizada)))
            throw new FlujoException("El equipo ya tiene una solicitud pendiente o autorizada.", 409);
        if (await _db.OrdenesTrabajo.AnyAsync(o => o.VehiculoId == v.Id && !Cerradas.Contains(o.Estado) && (o.FechaAprobacionEntrega == null || o.TipoMantenimiento == "Preventivo")))
            throw new FlujoException("El equipo tiene una orden abierta: solicita el preventivo cuando se cierre.", 409);
        var hoy = HoraLocal.Ahora.Date;
        var (estado, _) = EstadoPreventivo(v, tipo.HorasPreventivo, false, hoy);
        var desde = HoraLocal.AUtc(new DateTime(hoy.Year, hoy.Month, 1));
        var delMes = await _db.OrdenesTrabajo.AnyAsync(o => o.VehiculoId == v.Id && o.Flujo == Electrico && o.TipoMantenimiento == "Preventivo"
                                                            && o.Estado != EstadoOrdenTrabajoEnum.Cancelada && o.FechaCreacion >= desde);
        if (clase == SolicitudPreventivo.Anticipado && delMes)
            throw new FlujoException("El equipo ya tuvo un preventivo este mes: solicita un preventivo adicional.", 409);
        if (clase == SolicitudPreventivo.Anticipado && estado != "Programado")
            throw new FlujoException("El preventivo de este equipo ya está habilitado: inícialo sin solicitud.", 409);
        if (clase == SolicitudPreventivo.Adicional && !delMes)
            throw new FlujoException(estado == "Programado"
                ? "El equipo no ha tenido preventivo este mes: si ya alcanzó las horas, solicita un preventivo anticipado."
                : "El equipo no ha tenido preventivo este mes: no hace falta autorización.", 409);
        var s = new SolicitudPreventivo
        {
            VehiculoId = v.Id, Tipo = clase, Motivo = motivo, Horometro = req.Horometro, Estado = SolicitudPreventivo.Pendiente,
            SolicitadoPorId = u.Id, SolicitadoPorNombre = Recortar(u.Nombre, 150), FechaSolicitud = DateTime.UtcNow
        };
        _db.SolicitudesPreventivo.Add(s);
        _db.LogAcciones.Add(new LogAccion
        {
            UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = "SolicitarPreventivo", Entidad = "Vehiculo", EntidadId = v.Id,
            Descripcion = Recortar($"Preventivo {(clase == SolicitudPreventivo.Anticipado ? "anticipado" : "adicional")} de {v.Codigo}: {motivo}", 500), Fecha = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
        await _avisos.PreventivoSolicitadoAsync(v.Id, clase, motivo, u.Id);
        return Dto(s, Nombre(tipo.Nombre, v.NumeroEconomico, v.Codigo), v.Area?.Nombre, null);
    }

    public async Task<List<SolicitudPreventivoDto>> SolicitudesAsync(bool soloPendientes, UsuarioFlujo u)
    {
        if (!u.EsAdmin && !u.Es("Tecnico")) throw new FlujoException("Las solicitudes las ven el Administrador y el taller.", 403);
        var q = _db.SolicitudesPreventivo.AsNoTracking().AsQueryable();
        if (soloPendientes) q = q.Where(x => x.Estado == SolicitudPreventivo.Pendiente);
        var lista = await q.OrderByDescending(x => x.Id).Take(300).ToListAsync();
        var vIds = lista.Select(x => x.VehiculoId).Distinct().ToList();
        var vehiculos = await _db.Vehiculos.AsNoTracking().Where(v => vIds.Contains(v.Id))
            .Select(v => new { v.Id, v.Codigo, v.NumeroEconomico, v.Tipo, Area = v.Area != null ? v.Area.Nombre : null }).ToDictionaryAsync(v => v.Id);
        var tipos = await _db.TiposVehiculo.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Nombre);
        var oIds = lista.Where(x => x.OrdenTrabajoId != null).Select(x => x.OrdenTrabajoId!.Value).ToList();
        var folios = await _db.OrdenesTrabajo.AsNoTracking().Where(o => oIds.Contains(o.Id)).ToDictionaryAsync(o => o.Id, o => o.Folio);
        return lista.Select(s =>
        {
            var v = vehiculos.GetValueOrDefault(s.VehiculoId);
            return Dto(s, v == null ? null : Nombre(tipos.GetValueOrDefault((int)v.Tipo), v.NumeroEconomico, v.Codigo), v?.Area,
                s.OrdenTrabajoId.HasValue ? folios.GetValueOrDefault(s.OrdenTrabajoId.Value) : null);
        }).ToList();
    }

    public async Task<SolicitudPreventivoDto> ResolverSolicitudAsync(int id, bool autorizar, string? motivo, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La solicitud la resuelve el Administrador.", 403);
        var s = await _db.SolicitudesPreventivo.FirstOrDefaultAsync(x => x.Id == id) ?? throw new FlujoException("Solicitud no encontrada.", 404);
        if (s.Estado != SolicitudPreventivo.Pendiente) throw new FlujoException("La solicitud ya se resolvió.");
        var m = Recortar(Limpio(motivo), 500);
        if (!autorizar && m == null) throw new FlujoException("Escribe el motivo por el que no se autoriza.", 400, "MotivoObligatorio");
        s.Estado = autorizar ? SolicitudPreventivo.Autorizada : SolicitudPreventivo.Rechazada;
        s.ResueltaPorId = u.Id;
        s.ResueltaPorNombre = Recortar(u.Nombre, 150);
        s.FechaResolucion = DateTime.UtcNow;
        s.MotivoRechazo = autorizar ? null : m;
        var codigo = await _db.Vehiculos.Where(v => v.Id == s.VehiculoId).Select(v => v.Codigo).FirstOrDefaultAsync();
        _db.LogAcciones.Add(new LogAccion
        {
            UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = autorizar ? "AutorizarPreventivo" : "RechazarPreventivo", Entidad = "Vehiculo", EntidadId = s.VehiculoId,
            Descripcion = Recortar($"Preventivo {(s.Tipo == SolicitudPreventivo.Anticipado ? "anticipado" : "adicional")} de {codigo} {(autorizar ? "autorizado" : $"no autorizado: {m}")}", 500),
            Fecha = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
        await _avisos.SolicitudResueltaAsync(s.VehiculoId, s.SolicitadoPorId, s.Tipo, autorizar, m, u.Id);
        return (await SolicitudesAsync(false, u)).First(x => x.Id == s.Id);
    }

    // ===================== Vehículos Eléctricos: selección múltiple =====================

    private async Task<List<Vehiculo>> EquiposSeleccionAsync(EquiposSeleccionRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("Los cambios a los equipos los hace el Administrador.", 403);
        var ids = req.Ids.Distinct().ToList();
        if (ids.Count == 0) throw new FlujoException("Selecciona al menos un equipo.", 400);
        var tipos = await TiposElectricosAsync();
        return await _db.Vehiculos.Where(v => ids.Contains(v.Id) && v.Activo && tipos.Contains((int)v.Tipo)).ToListAsync();
    }

    public async Task<SeleccionResultadoDto> CambiarAreaAsync(EquiposSeleccionRequest req, UsuarioFlujo u)
    {
        var equipos = await EquiposSeleccionAsync(req, u);
        if (req.AreaId == null || !await _db.Areas.AnyAsync(a => a.Id == req.AreaId)) throw new FlujoException("Elige el área.", 400);
        var area = await _db.Areas.Where(a => a.Id == req.AreaId).Select(a => a.Nombre).FirstAsync();
        foreach (var v in equipos.Where(v => v.AreaId != req.AreaId))
        {
            _db.LogAcciones.Add(new LogAccion
            {
                UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = "CambiarArea", Entidad = "Vehiculo", EntidadId = v.Id,
                Descripcion = $"{v.Codigo}: área → {area}", Fecha = DateTime.UtcNow
            });
            v.AreaId = req.AreaId;
            v.UpdatedAt = DateTime.UtcNow;
            v.UpdatedBy = u.Id;
        }
        await _db.SaveChangesAsync();
        return new SeleccionResultadoDto { Procesados = equipos.Count };
    }

    public async Task<SeleccionResultadoDto> AjustarFechasAsync(EquiposSeleccionRequest req, UsuarioFlujo u)
    {
        var equipos = await EquiposSeleccionAsync(req, u);
        if (req.Fecha == null) throw new FlujoException("Elige la fecha del próximo preventivo.", 400);
        var r = new SeleccionResultadoDto();
        foreach (var v in equipos)
        {
            await AjustarProximoAsync(v.Id, req.Fecha.Value, u);
            r.Procesados++;
        }
        return r;
    }

    /// <summary>
    /// Equipos eléctricos que se pueden eliminar (sin orden abierta). Los que tienen historial (órdenes o reportes) no se
    /// borran de la base: se dan de baja (Activo = false) para conservar su nombre y folio en las órdenes de trabajo,
    /// las órdenes de pago y sus fotos. Los que no tienen historial se devuelven para borrarlos del todo.
    /// </summary>
    public async Task<(List<int> SinHistorial, SeleccionResultadoDto Resultado)> BajaEquiposAsync(EquiposSeleccionRequest req, UsuarioFlujo u)
    {
        var equipos = await EquiposSeleccionAsync(req, u);
        var resultado = new SeleccionResultadoDto();
        var sinHistorial = new List<int>();
        foreach (var v in equipos)
        {
            var abierta = await _db.OrdenesTrabajo.Where(o => o.VehiculoId == v.Id && !Cerradas.Contains(o.Estado)).Select(o => o.Folio).FirstOrDefaultAsync();
            if (abierta != null) { resultado.Omitidos.Add($"{v.Codigo}: tiene la orden {abierta} abierta"); continue; }
            var historial = await _db.OrdenesTrabajo.AnyAsync(o => o.VehiculoId == v.Id) || await _db.ReportesFalla.AnyAsync(r => r.VehiculoId == v.Id);
            if (!historial) { sinHistorial.Add(v.Id); continue; }
            v.Activo = false;
            v.UpdatedAt = DateTime.UtcNow;
            v.UpdatedBy = u.Id;
            await _db.SolicitudesPreventivo.Where(s => s.VehiculoId == v.Id && (s.Estado == SolicitudPreventivo.Pendiente || s.Estado == SolicitudPreventivo.Autorizada))
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.Estado, SolicitudPreventivo.Rechazada).SetProperty(x => x.MotivoRechazo, "Equipo eliminado"));
            _db.LogAcciones.Add(new LogAccion
            {
                UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = "Eliminar", Entidad = "Vehiculo", EntidadId = v.Id,
                Descripcion = $"Equipo eléctrico {v.Codigo} eliminado; se conserva en el historial de sus órdenes", Fecha = DateTime.UtcNow
            });
            resultado.Procesados++;
        }
        await _db.SaveChangesAsync();
        return (sinHistorial, resultado);
    }

    // ===================== Pendientes por rol (EQE-31) =====================

    /// <summary>
    /// Lo que el usuario tiene que atender: contador por rol, ventana emergente al entrar (lo urgente) y «Mis pendientes».
    /// El Encargado del taller ve también lo de los técnicos de su empresa; el Operador no tiene pendientes.
    /// </summary>
    public async Task<PendientesDto> PendientesAsync(UsuarioFlujo u)
    {
        var items = new List<PendienteDto>();
        var perfil = await PerfilAsync(u);
        if (!u.EsAdmin && !u.Es("Lider") && !perfil.EsTecnicoElectrico && !perfil.EsEncargado) return new PendientesDto();
        var proveedor = await ProveedorAsync();
        var tipos = await _db.TiposVehiculo.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Nombre);
        var abiertas = await _db.OrdenesTrabajo.AsNoTracking().Where(o => o.Flujo == Electrico && !Cerradas.Contains(o.Estado))
            .Select(o => new
            {
                o.Id, o.Folio, o.Estado, o.TipoMantenimiento, o.TecnicoAsignadoId, o.EmpresaId, o.FechaAceptacion, o.FechaIngresoTaller, o.FechaInspeccionPrevia,
                o.FechaFinReparacion, o.FechaTrasladoArea, o.FechaAprobacionEntrega, o.FechaEnValidacion, o.FechaCreacion, o.UpdatedAt,
                o.VehiculoId, o.Vehiculo.Codigo, o.Vehiculo.NumeroEconomico, o.Vehiculo.Tipo, o.Vehiculo.AreaId
            }).ToListAsync();
        string Equipo(int tipo, string? numero, string codigo) => Nombre(tipos.GetValueOrDefault(tipo), numero, codigo);
        var ordenIds = abiertas.Select(o => o.Id).ToList();
        var refacciones = await _db.RefaccionesOrden.AsNoTracking().Where(r => ordenIds.Contains(r.OrdenTrabajoId) && r.Estado != EstadoRefaccion.Cancelada && r.Estado != EstadoRefaccion.EnInventario).ToListAsync();
        var observados = await _db.PreventivoResultados.AsNoTracking()
            .Where(r => ordenIds.Contains(r.OrdenTrabajoId) && r.EstadoValidacion == ValidacionObservado && r.RespuestaTaller == null)
            .GroupBy(r => r.OrdenTrabajoId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(x => x.Key, x => x.N);

        // ----- Taller: técnico (sus órdenes) y Encargado (las de su empresa) -----
        if (perfil.EsTecnicoElectrico || perfil.EsEncargado)
        {
            var empresa = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.EmpresaId).FirstOrDefaultAsync();
            foreach (var o in abiertas.Where(o => o.TecnicoAsignadoId == u.Id || (perfil.EsEncargado && o.EmpresaId == empresa)))
            {
                var eq = Equipo((int)o.Tipo, o.NumeroEconomico, o.Codigo);
                var mia = o.TecnicoAsignadoId == u.Id ? "" : " (copia del Encargado)";
                if (observados.TryGetValue(o.Id, out var n))
                    items.Add(new PendienteDto { Clave = $"observado-{o.Id}", Tipo = "ItemsObservados", Titulo = "Ítems observados",
                        Mensaje = $"El Administrador observó {n} ítem(s) del equipo {eq}; el taller debe responder.{mia}", Url = $"/ordenes/{o.Id}", Urgente = true, OrdenId = o.Id, Fecha = o.UpdatedAt });
                foreach (var r in refacciones.Where(r => r.OrdenTrabajoId == o.Id))
                {
                    var (tit, msg) = r.Estado switch
                    {
                        EstadoRefaccion.EnEspera => ("Cotización por subir", $"Sube la cotización de {r.Pieza} del equipo {eq}."),
                        EstadoRefaccion.CotizacionRechazada => ("Cotización rechazada", $"La cotización de {r.Pieza} del equipo {eq} fue rechazada: {r.MotivoRechazo}. Sube otra o cancela."),
                        EstadoRefaccion.OrdenCompraEmitida => ("Pieza por recibir", $"Orden de compra emitida para {r.Pieza} del equipo {eq}: márcala como recibida con su factura cuando llegue."),
                        _ => (null, null)
                    };
                    if (tit != null) items.Add(new PendienteDto { Clave = $"refaccion-{r.Id}-{r.Estado}", Tipo = "Refaccion", Titulo = tit, Mensaje = msg! + mia, Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = r.FechaSolicitud });
                }
                if (o.TecnicoAsignadoId != u.Id) continue;
                string? paso = null;
                if (o.FechaIngresoTaller == null) paso = $"Recoge el equipo {eq} y confirma que está en el taller.";
                else if (o.TipoMantenimiento != "Preventivo" && o.FechaInspeccionPrevia == null) paso = $"Registra la inspección previa del equipo {eq}.";
                else if (o.Estado == EstadoOrdenTrabajoEnum.EnProceso && o.FechaFinReparacion == null && o.TipoMantenimiento != "Preventivo") paso = $"Continúa la reparación del equipo {eq}.";
                else if (o.Estado == EstadoOrdenTrabajoEnum.EnProceso && o.TipoMantenimiento != "Preventivo") paso = $"Registra las pruebas del equipo {eq}.";
                else if (o.Estado == EstadoOrdenTrabajoEnum.EnProceso) paso = $"Llena el checklist del preventivo del equipo {eq}.";
                else if (o.Estado == EstadoOrdenTrabajoEnum.Completada && o.FechaTrasladoArea == null) paso = $"Lleva el equipo {eq} a su área y confirma el traslado.";
                if (paso != null) items.Add(new PendienteDto { Clave = $"orden-{o.Id}", Tipo = "Orden", Titulo = $"Orden {o.Folio}", Mensaje = paso, Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = o.UpdatedAt ?? o.FechaCreacion });
            }
            if (perfil.EsTecnicoElectrico && proveedor != null && empresa == proveedor.Id)
            {
                foreach (var o in abiertas.Where(o => o.FechaAceptacion == null && o.EmpresaId == proveedor.Id))
                    items.Add(new PendienteDto { Clave = $"aceptar-{o.Id}", Tipo = "PorAceptar", Titulo = "Orden por aceptar",
                        Mensaje = $"El equipo {Equipo((int)o.Tipo, o.NumeroEconomico, o.Codigo)} fue reportado con falla y requiere atención.", Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = o.FechaCreacion });
                var autorizadas = await _db.SolicitudesPreventivo.AsNoTracking().Where(s => s.Estado == SolicitudPreventivo.Autorizada)
                    .Select(s => new { s.Id, s.VehiculoId, s.Tipo, s.Vehiculo.Codigo, s.Vehiculo.NumeroEconomico, VTipo = s.Vehiculo.Tipo }).ToListAsync();
                foreach (var s in autorizadas)
                    items.Add(new PendienteDto { Clave = $"solicitud-{s.Id}", Tipo = "PreventivoAutorizado", Titulo = "Preventivo autorizado",
                        Mensaje = $"El {(s.Tipo == SolicitudPreventivo.Anticipado ? "preventivo anticipado" : "segundo preventivo")} del equipo {Equipo((int)s.VTipo, s.NumeroEconomico, s.Codigo)} está autorizado: ya puede iniciarlo.",
                        Url = "/equipos-electricos", VehiculoId = s.VehiculoId });
            }
        }

        // ----- Líder: entregas por aprobar de su área -----
        if (u.Es("Lider") && !u.EsAdmin)
            foreach (var o in abiertas.Where(o => o.FechaTrasladoArea != null && o.FechaAprobacionEntrega == null))
                if (await PuedeAprobarComoLiderAsync(u, o.AreaId))
                    items.Add(new PendienteDto { Clave = $"entrega-{o.Id}", Tipo = "EntregaPorAprobar", Titulo = "Entrega por aprobar",
                        Mensaje = $"El equipo {Equipo((int)o.Tipo, o.NumeroEconomico, o.Codigo)} está en su área; apruebe la entrega desde su cuenta.", Url = $"/ordenes/{o.Id}", Urgente = true, OrdenId = o.Id, Fecha = o.UpdatedAt });

        // ----- Administrador -----
        if (u.EsAdmin)
        {
            var hace2h = DateTime.UtcNow.AddHours(-2);
            foreach (var o in abiertas)
            {
                var eq = Equipo((int)o.Tipo, o.NumeroEconomico, o.Codigo);
                if (o.FechaTrasladoArea != null && o.FechaAprobacionEntrega == null && o.FechaTrasladoArea < hace2h)
                    items.Add(new PendienteDto { Clave = $"entrega-{o.Id}", Tipo = "EntregaSinAprobar", Titulo = "Entrega sin aprobar",
                        Mensaje = $"La entrega del equipo {eq} sigue pendiente de aprobación; si ningún Líder puede, apruébela en su lugar con motivo.", Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = o.FechaTrasladoArea });
                if (o.FechaEnValidacion != null)
                    items.Add(o.TipoMantenimiento == "Preventivo"
                        ? new PendienteDto { Clave = $"validacion-{o.Id}", Tipo = "Validacion", Titulo = "Preventivo por validar",
                            Mensaje = $"El preventivo del equipo {eq} espera su validación.", Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = o.FechaEnValidacion }
                        : new PendienteDto { Clave = $"final-{o.Id}", Tipo = "AprobacionFinal", Titulo = "Aprobación final pendiente",
                            Mensaje = $"La orden {o.Folio} del equipo {eq} espera su aprobación final.", Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = o.FechaEnValidacion });
                foreach (var r in refacciones.Where(r => r.OrdenTrabajoId == o.Id))
                {
                    if (r.Estado == EstadoRefaccion.CotizacionEnviada)
                        items.Add(new PendienteDto { Clave = $"refaccion-{r.Id}-{r.Estado}", Tipo = "Cotizacion", Titulo = "Cotización por revisar",
                            Mensaje = $"El Técnico subió la cotización de {r.Pieza} del equipo {eq}; requiere su revisión.", Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = r.FechaCotizacion });
                    if (r.Estado == EstadoRefaccion.PiezaRecibida)
                        items.Add(new PendienteDto { Clave = $"refaccion-{r.Id}-{r.Estado}", Tipo = "Factura", Titulo = "Factura por aceptar",
                            Mensaje = $"La pieza {r.Pieza} del equipo {eq} ya llegó; falta aceptar la factura y dar entrada a inventario.", Url = $"/ordenes/{o.Id}", OrdenId = o.Id, Fecha = r.FechaPiezaRecibida,
                            Urgente = r.FechaPiezaRecibida < DateTime.UtcNow.AddHours(-24) });
                }
            }
            var solicitudes = await _db.SolicitudesPreventivo.AsNoTracking().Where(s => s.Estado == SolicitudPreventivo.Pendiente)
                .Select(s => new { s.Id, s.VehiculoId, s.Tipo, s.Motivo, s.FechaSolicitud, s.Vehiculo.Codigo, s.Vehiculo.NumeroEconomico, VTipo = s.Vehiculo.Tipo }).ToListAsync();
            foreach (var s in solicitudes)
                items.Add(new PendienteDto { Clave = $"solicitud-{s.Id}", Tipo = "SolicitudPreventivo", Titulo = s.Tipo == SolicitudPreventivo.Anticipado ? "Preventivo anticipado solicitado" : "Segundo preventivo solicitado",
                    Mensaje = $"El Técnico solicita un preventivo {(s.Tipo == SolicitudPreventivo.Anticipado ? "anticipado" : "adicional")} del equipo {Equipo((int)s.VTipo, s.NumeroEconomico, s.Codigo)}: {s.Motivo}.",
                    Url = "/equipos-electricos", VehiculoId = s.VehiculoId, Fecha = s.FechaSolicitud });
            var otros = await _db.DiagnosticoFallas.CountAsync(f => f.EsOtro && !f.OtroRevisado);
            if (otros > 0)
                items.Add(new PendienteDto { Clave = "fallas-otro", Tipo = "FallasOtro", Titulo = "Fallas fuera del catálogo",
                    Mensaje = $"Hay {otros} falla(s) registradas como «Otro» por revisar para agregarlas al catálogo.", Url = "/configuracion" });
        }

        var ordenados = items.GroupBy(i => i.Clave).Select(g => g.First())
            .OrderByDescending(i => i.Urgente).ThenBy(i => i.Fecha ?? DateTime.MaxValue).ToList();
        return new PendientesDto { Total = ordenados.Count, Urgentes = ordenados.Count(i => i.Urgente), Items = ordenados };
    }

    // ===================== Recordatorios de la versión 2 =====================

    /// <summary>Ítems observados sin respuesta (cada 3 días al Administrador), facturas sin aceptar (24 h), resumen semanal de refacciones y pólizas por vencer</summary>
    private async Task<int> AvisosV2Async()
    {
        var enviados = 0;
        var ahora = DateTime.UtcNow;
        // Observados: recordatorio al Administrador cada 3 días
        var observadas = await _db.OrdenesTrabajo
            .Where(o => o.Flujo == Electrico && !Cerradas.Contains(o.Estado) && o.FechaEnValidacion != null
                        && _db.PreventivoResultados.Any(r => r.OrdenTrabajoId == o.Id && r.EstadoValidacion == ValidacionObservado))
            .ToListAsync();
        foreach (var o in observadas)
        {
            if ((o.UltimoAvisoValidacion ?? o.FechaEnValidacion!.Value) > ahora.AddDays(-3)) continue;
            o.UltimoAvisoValidacion = ahora;
            await _db.SaveChangesAsync();
            var n = await _db.PreventivoResultados.CountAsync(r => r.OrdenTrabajoId == o.Id && r.EstadoValidacion == ValidacionObservado);
            await _avisos.ItemsObservadosAsync(o.Id, n, true, null);
            enviados++;
        }
        // Pieza recibida con factura sin aceptar: recordatorio a las 24 h (y cada 24 h)
        var facturas = await _db.RefaccionesOrden.Where(r => r.Estado == EstadoRefaccion.PiezaRecibida).ToListAsync();
        foreach (var r in facturas)
        {
            if ((r.UltimoRecordatorio ?? r.FechaPiezaRecibida ?? ahora) > ahora.AddHours(-24)) continue;
            r.UltimoRecordatorio = ahora;
            await _db.SaveChangesAsync();
            await _avisos.PiezaRecibidaAsync(r.OrdenTrabajoId, r.Pieza, true, null);
            enviados++;
        }
        // Resumen semanal de órdenes en espera de refacción (lunes, una vez por semana)
        var hoy = HoraLocal.Ahora;
        if (hoy.DayOfWeek == DayOfWeek.Monday && hoy.Hour >= 8)
        {
            var c = await _db.ConfiguracionSistema.FirstOrDefaultAsync(x => x.Clave == ClaveUltimoResumenRefacciones);
            var dia = hoy.Date.ToString("yyyy-MM-dd");
            if (c?.Valor != dia)
            {
                if (c == null)
                {
                    c = new ConfiguracionSistema { Clave = ClaveUltimoResumenRefacciones, Descripcion = "Equipos eléctricos: último resumen semanal de refacciones", TipoDato = "string" };
                    _db.ConfiguracionSistema.Add(c);
                }
                c.Valor = dia;
                c.UpdatedAt = ahora;
                await _db.SaveChangesAsync();
                var espera = await _db.OrdenesTrabajo.AsNoTracking()
                    .Where(o => o.Flujo == Electrico && o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones)
                    .Select(o => new
                    {
                        o.Folio, o.Vehiculo.Codigo, o.Vehiculo.NumeroEconomico, o.Vehiculo.Tipo,
                        Desde = _db.RefaccionesOrden.Where(r => r.OrdenTrabajoId == o.Id && r.Estado != EstadoRefaccion.Cancelada && r.Estado != EstadoRefaccion.EnInventario).Min(r => (DateTime?)r.FechaSolicitud)
                    }).ToListAsync();
                if (espera.Count > 0)
                {
                    var tipos = await _db.TiposVehiculo.AsNoTracking().ToDictionaryAsync(t => t.Id, t => t.Nombre);
                    await _avisos.ResumenRefaccionesAsync(espera.Select(x => (x.Folio, Nombre(tipos.GetValueOrDefault((int)x.Tipo), x.NumeroEconomico, x.Codigo),
                        (int)(ahora - (x.Desde ?? ahora)).TotalDays)).ToList());
                    enviados++;
                }
            }
        }
        enviados += await _polizas.AvisarVencimientosAsync();
        return enviados;
    }
}
