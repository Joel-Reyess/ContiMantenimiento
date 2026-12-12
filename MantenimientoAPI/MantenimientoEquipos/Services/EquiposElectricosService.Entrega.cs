using System.Data;
using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;
using MantenimientoEquipos.Utils;

namespace MantenimientoEquipos.Services;

// Versión 2 (04-dic, EQE-24, EQE-29, EQE-32): aprobación de la entrega por el Líder desde su cuenta, validación del
// Administrador (preventivo: ítems intervenidos › orden de pago y descuento de la cuota; correctivo con pieza:
// aprobación final) y garantía.
public partial class EquiposElectricosService
{
    public const string SalidaReparacionMenor = "ReparacionMenor";
    public const string SalidaRequiereReparacion = "RequiereReparacion";
    public const string ValidacionPendiente = "Pendiente";
    public const string ValidacionAprobado = "Aprobado";
    public const string ValidacionObservado = "Observado";
    public const string ClaveDiasGarantia = "Electrico.DiasGarantia";
    private const int DiasGarantiaPorDefecto = 30;

    /// <summary>
    /// Puede aprobar la entrega como Líder: Líder del área vigente del equipo (basta uno). Si el equipo no tiene área o
    /// su área no tiene Líderes, un Líder sin área asignada. El Administrador aprueba aparte, con motivo.
    /// </summary>
    public async Task<bool> PuedeAprobarComoLiderAsync(UsuarioFlujo u, int? areaId)
    {
        if (!u.Es("Lider") || u.EsAdmin) return false;
        var miArea = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.AreaId).FirstOrDefaultAsync();
        if (areaId != null && miArea == areaId) return true;
        if (miArea != null) return false;
        return areaId == null || !await _db.Users.AnyAsync(x => x.AreaId == areaId && x.Status == UserStatusEnum.Activo && x.Roles.Any(r => r.Nombre == "Lider"));
    }

    private Task<bool> PidioPiezaAsync(int ordenId) =>
        _db.RefaccionesOrden.AnyAsync(x => x.OrdenTrabajoId == ordenId && x.Estado != EstadoRefaccion.Cancelada);

    /// <summary>
    /// Aprobar la entrega (formal, no se deshace): el equipo queda Operativo y la orden en Disponible (se libera su lugar
    /// del tope). Correctivo sin pieza: se cierra sin orden de pago. Correctivo con pieza: En validación (aprobación
    /// final del Administrador). Preventivo: En validación (el Administrador revisa los ítems intervenidos).
    /// El Administrador puede aprobar en lugar del Líder con motivo: queda «Aprobada por el Administrador en lugar del Líder».
    /// </summary>
    public async Task<ResultadoFlujoDto> AprobarEntregaAsync(int ordenId, AprobarEntregaRequest req, UsuarioFlujo u)
    {
        await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        var o = await CargarAsync(ordenId);
        if (o.FechaTrasladoArea == null) throw new FlujoException("El equipo aún no está en su área: el técnico confirma el traslado primero.");
        if (o.FechaAprobacionEntrega != null) throw new FlujoException("La entrega ya se aprobó.");
        var comoLider = await PuedeAprobarComoLiderAsync(u, o.Vehiculo.AreaId);
        string? motivoAdmin = null;
        if (!comoLider)
        {
            if (!u.EsAdmin) throw new FlujoException("La entrega la aprueba un Líder del área del equipo.", 403, "LiderFueraDeArea");
            motivoAdmin = Recortar(Limpio(req.Motivo), 500)
                ?? throw new FlujoException("Escribe el motivo por el que apruebas la entrega en lugar del Líder.", 400, "MotivoObligatorio");
        }
        var nombre = await _db.Users.Where(x => x.Id == u.Id).Select(x => x.NombreCompleto).FirstOrDefaultAsync() ?? u.Nombre;
        var ahora = DateTime.UtcNow;
        var preventivo = o.TipoMantenimiento == "Preventivo";
        var pidioPieza = !preventivo && await PidioPiezaAsync(o.Id);
        o.FechaAprobacionEntrega = ahora;
        o.AprobacionEntregaPorId = u.Id;
        o.LiderFirmaId = comoLider ? u.Id : null;
        o.NombreLiderFirma = comoLider ? Recortar(nombre, 150) : null;
        o.AprobadaPorAdmin = !comoLider;
        o.MotivoAprobacionAdmin = motivoAdmin;
        o.UltimoAvisoEntrega = ahora;
        o.UpdatedAt = ahora;
        var v = o.Vehiculo;
        v.Estado = EstadoVehiculoEnum.Operativo;
        v.Ubicacion = UbicacionVehiculoEnum.Piso;
        v.UpdatedAt = ahora;
        Registrar(o.ReporteFallaId, o.Id, "APROBACION_ENTREGA", comoLider ? "Aprobada" : "AprobadaPorAdmin", u,
            comoLider ? $"Entrega aprobada por {nombre}; el equipo queda operativo"
                      : $"Aprobada por el Administrador en lugar del Líder: {motivoAdmin}");
        var cerrar = !preventivo && !pidioPieza;
        if (cerrar)
        {
            o.Estado = EstadoOrdenTrabajoEnum.Validada;
            o.FechaValidacion = ahora;
            o.ValidadoPorId = u.Id;
            v.UltimoMantenimiento = ahora;
            Registrar(o.ReporteFallaId, o.Id, "DISPONIBLE", "Cerrada", u, "Correctivo terminado: orden cerrada (sin orden de pago)");
        }
        else
        {
            o.FechaEnValidacion = ahora;
            if (preventivo)
                // Ítems en Mal estado sin marcar (checklist terminado antes de la versión 2): también se validan
                await _db.PreventivoResultados.Where(x => x.OrdenTrabajoId == o.Id && x.Resultado == "Malo" && x.EstadoValidacion == null)
                    .ExecuteUpdateAsync(s => s.SetProperty(x => x.EstadoValidacion, ValidacionPendiente)
                                              .SetProperty(x => x.Salida, x => x.Salida ?? SalidaReparacionMenor));
            Registrar(o.ReporteFallaId, o.Id, preventivo ? "VALIDACION" : "APROBACION_FINAL", "EnValidacion", null,
                preventivo ? "Preventivo en validación del Administrador" : "Se pidió pieza: espera la aprobación final del Administrador");
        }
        await _db.SaveChangesAsync();
        await tx.CommitAsync();

        await _avisos.EquipoLiberadoAsync(o.Id, u.Id);
        if (cerrar) await _avisos.OrdenCerradaAsync(o.Id, false, null, u.Id);
        else if (preventivo) await _avisos.EnValidacionAsync(o.Id, u.Id);
        else await _avisos.AprobacionFinalPendienteAsync(o.Id, u.Id);
        await _seleccion.CapacidadLiberadaAsync(o.EmpresaId, u.Id);
        return Resultado(o, cerrar
            ? $"Entrega aprobada: el equipo {v.Codigo} queda operativo y la orden {o.Folio} se cerró."
            : preventivo
                ? $"Entrega aprobada: el equipo {v.Codigo} queda operativo. El preventivo pasa a validación del Administrador."
                : $"Entrega aprobada: el equipo {v.Codigo} queda operativo. Como se pidió pieza, la orden espera la aprobación final del Administrador.");
    }

    /// <summary>El Líder rechaza la entrega con motivo: la orden regresa a Pruebas (el preventivo, a su checklist) y el equipo al taller</summary>
    public async Task<ResultadoFlujoDto> RechazarEntregaAsync(int ordenId, string? motivo, UsuarioFlujo u)
    {
        var m = Recortar(Limpio(motivo), 500) ?? throw new FlujoException("Escribe el motivo del rechazo.", 400, "MotivoObligatorio");
        await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        var o = await CargarAsync(ordenId);
        if (o.FechaTrasladoArea == null || o.FechaAprobacionEntrega != null) throw new FlujoException("La entrega no está por aprobar.");
        if (!await PuedeAprobarComoLiderAsync(u, o.Vehiculo.AreaId)) throw new FlujoException("La entrega la rechaza un Líder del área del equipo.", 403, "LiderFueraDeArea");
        var preventivo = o.TipoMantenimiento == "Preventivo";
        var ahora = DateTime.UtcNow;
        o.Estado = EstadoOrdenTrabajoEnum.EnProceso;
        o.FechaTrasladoArea = null;
        o.FechaFinalizacion = null;
        o.UltimoAvisoEntrega = null;
        if (!preventivo) o.FechaPruebas = null; // queda En pruebas (la reparación ya estaba terminada)
        else
            await _db.PreventivoResultados.Where(x => x.OrdenTrabajoId == o.Id)
                .ExecuteUpdateAsync(s => s.SetProperty(x => x.EstadoValidacion, (string?)null));
        o.UpdatedAt = ahora;
        o.Vehiculo.Ubicacion = UbicacionVehiculoEnum.Taller;
        o.Vehiculo.Estado = EstadoVehiculoEnum.FueraDeServicio;
        o.Vehiculo.UpdatedAt = ahora;
        Registrar(o.ReporteFallaId, o.Id, "APROBACION_ENTREGA", "Rechazada", u, m);
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        await _avisos.EntregaRechazadaAsync(o.Id, m, u.Id);
        return Resultado(o, preventivo
            ? "Entrega rechazada: el preventivo regresa a su checklist y el equipo al taller."
            : "Entrega rechazada: la orden regresa a Pruebas y el equipo al taller.");
    }

    // ===================== Validación del Administrador (preventivo) =====================

    private async Task<OrdenTrabajo> EnValidacionAsync(int ordenId, bool preventivo)
    {
        var o = await CargarAsync(ordenId);
        if ((o.TipoMantenimiento == "Preventivo") != preventivo)
            throw new FlujoException(preventivo ? "Esta orden no es un preventivo." : "Esta orden es un preventivo: se valida por ítem.");
        if (o.FechaEnValidacion == null) throw new FlujoException("La orden aún no está en validación (falta aprobar la entrega).");
        return o;
    }

    /// <summary>El Administrador revisa los ítems intervenidos (Pendiente, Aprobado u Observado con observación)</summary>
    public async Task<ResultadoFlujoDto> GuardarValidacionAsync(int ordenId, ValidacionRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La validación la hace el Administrador.", 403);
        var o = await EnValidacionAsync(ordenId, true);
        var filas = await _db.PreventivoResultados.Where(x => x.OrdenTrabajoId == o.Id && x.EstadoValidacion != null).ToListAsync();
        var nuevosObservados = 0;
        foreach (var it in req.Items)
        {
            var f = filas.FirstOrDefault(x => x.Id == it.Id) ?? throw new FlujoException("Solo se validan los ítems intervenidos (Mal estado) de esta orden.", 400);
            var estado = Limpio(it.Estado) switch
            {
                ValidacionPendiente => ValidacionPendiente,
                ValidacionAprobado => ValidacionAprobado,
                ValidacionObservado => ValidacionObservado,
                _ => throw new FlujoException("El estado de cada ítem es Pendiente, Aprobado u Observado.", 400)
            };
            var obs = Recortar(Limpio(it.Observacion), 500);
            if (estado == ValidacionObservado && obs == null)
                throw new FlujoException($"Escribe la observación del ítem {f.Numero}.", 400, "ObservacionObligatoria");
            if (estado == ValidacionObservado && (f.EstadoValidacion != ValidacionObservado || obs != f.ObservacionValidacion))
            {
                nuevosObservados++;
                // Observación nueva: el taller vuelve a responder (la respuesta anterior queda en el historial)
                f.RespuestaTaller = null;
                f.FechaRespuesta = null;
            }
            f.EstadoValidacion = estado;
            f.ObservacionValidacion = estado == ValidacionObservado ? obs : f.ObservacionValidacion;
            f.FechaValidacion = DateTime.UtcNow;
        }
        o.UpdatedAt = DateTime.UtcNow;
        if (nuevosObservados > 0) o.UltimoAvisoValidacion = DateTime.UtcNow;
        var observados = filas.Where(x => x.EstadoValidacion == ValidacionObservado).ToList();
        Registrar(o.ReporteFallaId, o.Id, "VALIDACION", nuevosObservados > 0 ? "Observada" : "Revisada", u,
            $"{filas.Count(x => x.EstadoValidacion == ValidacionAprobado)} aprobado(s), {observados.Count} observado(s), {filas.Count(x => x.EstadoValidacion == ValidacionPendiente)} pendiente(s)"
            + (nuevosObservados > 0 ? ": " + string.Join("; ", observados.Select(x => $"{x.Numero} {x.ObservacionValidacion}")) : ""));
        await _db.SaveChangesAsync();
        if (nuevosObservados > 0) await _avisos.ItemsObservadosAsync(o.Id, observados.Count, false, u.Id);
        return Resultado(o, nuevosObservados > 0 ? $"Validación guardada: {observados.Count} ítem(s) observado(s); se avisó al taller." : "Validación guardada.");
    }

    /// <summary>El taller (técnico responsable o Encargado) responde la observación del Administrador de un ítem</summary>
    public async Task<ResultadoFlujoDto> ResponderObservacionAsync(int ordenId, int itemId, RespuestaObservacionRequest req, UsuarioFlujo u)
    {
        var o = await EnValidacionAsync(ordenId, true);
        await ExigirTallerAsync(o, u);
        var respuesta = Recortar(Limpio(req.Respuesta), 500) ?? throw new FlujoException("Escribe la respuesta del taller.", 400, "RespuestaObligatoria");
        var f = await _db.PreventivoResultados.FirstOrDefaultAsync(x => x.Id == itemId && x.OrdenTrabajoId == o.Id)
                ?? throw new FlujoException("Ítem no encontrado en esta orden.", 404);
        if (f.EstadoValidacion != ValidacionObservado) throw new FlujoException("Ese ítem no está observado.");
        f.RespuestaTaller = respuesta;
        f.FechaRespuesta = DateTime.UtcNow;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "VALIDACION", "Respuesta", u, $"{f.Numero}: {respuesta}");
        await _db.SaveChangesAsync();
        var sinResponder = await _db.PreventivoResultados.CountAsync(x => x.OrdenTrabajoId == o.Id && x.EstadoValidacion == ValidacionObservado && x.RespuestaTaller == null);
        if (sinResponder == 0) await _avisos.RespuestaObservacionAsync(o.Id, u.Id);
        return Resultado(o, sinResponder == 0 ? "Respuesta guardada; se avisó al Administrador." : $"Respuesta guardada; faltan {sinResponder} observación(es) por responder.");
    }

    /// <summary>
    /// El Administrador aprueba el preventivo (etapa «Orden de pago»): todos los ítems intervenidos aprobados (o «Aprobar
    /// todos»), se genera la orden de pago por la cuota por equipo del área, se descuenta del saldo del área y se calcula
    /// la siguiente fecha (fecha del preventivo completado + periodicidad).
    /// </summary>
    public async Task<ResultadoFlujoDto> AprobarPreventivoAsync(int ordenId, AprobarPreventivoRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("El preventivo lo aprueba el Administrador.", 403);
        await using var tx = await _db.Database.BeginTransactionAsync(IsolationLevel.Serializable);
        var o = await EnValidacionAsync(ordenId, true);
        var filas = await _db.PreventivoResultados.Where(x => x.OrdenTrabajoId == o.Id && x.EstadoValidacion != null).ToListAsync();
        var ahora = DateTime.UtcNow;
        if (req.AprobarTodos)
            foreach (var f in filas.Where(x => x.EstadoValidacion != ValidacionAprobado))
            {
                f.EstadoValidacion = ValidacionAprobado;
                f.FechaValidacion = ahora;
            }
        var faltan = filas.Where(x => x.EstadoValidacion != ValidacionAprobado).Select(x => x.Numero).ToList();
        if (faltan.Count > 0)
            throw new FlujoException($"Faltan {faltan.Count} ítem(s) por aprobar ({string.Join(", ", faltan)}): apruébalos o usa «Aprobar todos».", 409, "ItemsSinAprobar");
        var v = o.Vehiculo;
        if (o.EmpresaId == null || v.AreaId == null) throw new FlujoException("La orden no tiene empresa o el equipo no tiene área: no se puede cobrar la cuota.");
        var cuota = await _polizas.CuotaVigenteAsync(o.EmpresaId.Value, v.AreaId.Value)
                    ?? await _polizas.CuotaVigenteAsync(o.EmpresaId.Value, v.AreaId.Value, HoraLocal.DeUtc(o.FechaCreacion))
                    ?? throw new FlujoException("El área del equipo no tiene póliza preventiva vigente: carga o renueva la póliza antes de aprobar.", 409, "SinPoliza");
        var tipo = await _db.TiposVehiculo.Where(t => t.Id == (int)v.Tipo).Select(t => new { t.Nombre, t.FrecuenciaMantenimientoDias }).FirstOrDefaultAsync();
        var equipo = Nombre(tipo?.Nombre, v.NumeroEconomico, v.Codigo);
        var pago = await _pagos.GenerarPreventivoElectricoAsync(o, cuota, equipo, u.Nombre);
        if (pago != null) await _polizas.DescontarPreventivoAsync(o, v, pago, u, cuota);

        o.Estado = EstadoOrdenTrabajoEnum.Validada;
        o.FechaValidacion = ahora;
        o.ValidadoPorId = u.Id;
        o.UpdatedAt = ahora;
        var dias = tipo?.FrecuenciaMantenimientoDias ?? PeriodicidadPorDefecto;
        var completado = HoraLocal.DeUtc(o.FechaAprobacionEntrega ?? ahora).Date;
        var proximo = completado.AddDays(dias);
        v.ProximoMantenimiento = DateTime.SpecifyKind(proximo, DateTimeKind.Unspecified);
        v.FechaUltimoPreventivo = DateTime.SpecifyKind(completado, DateTimeKind.Unspecified);
        v.HorometroUltimoPreventivo = o.Horometro ?? v.Horometro;
        v.UltimoMantenimiento = o.FechaAprobacionEntrega ?? ahora;
        v.UltimoAvisoPreventivo = null;
        v.UltimoAvisoPreventivoTipo = null;
        v.UpdatedAt = ahora;
        Registrar(o.ReporteFallaId, o.Id, "ORDEN_PAGO", "Completado", u,
            $"Preventivo aprobado ({filas.Count} ítem(s) intervenido(s)); orden de pago {(pago != null ? OrdenPagoService.Folio(pago.Id) : "(ya existía)")} " +
            $"con cargo a la póliza del área {cuota.Area}; próximo: {proximo:dd/MM/yyyy}");
        await _db.SaveChangesAsync();
        await tx.CommitAsync();

        await _polizas.AvisarSaldoAsync(cuota.PolizaAreaId, u.Id);
        await _avisos.OrdenCerradaAsync(o.Id, true, proximo, u.Id);
        if (pago != null) await _avisos.OrdenPagoAsync(o.Id, pago.Id, u.Id);
        return Resultado(o, $"Preventivo aprobado. Se generó la orden de pago {(pago != null ? OrdenPagoService.Folio(pago.Id) : "")} por {PolizasService.Moneda(cuota.CuotaEquipo)} " +
                            $"(área {cuota.Area}); próximo preventivo: {proximo:dd/MM/yyyy}.");
    }

    /// <summary>Rechazo definitivo del preventivo: se cierra sin orden de pago ni descuento; se rehace en una orden nueva (no cuenta como segundo del mes)</summary>
    public async Task<ResultadoFlujoDto> RechazoDefinitivoAsync(int ordenId, string? motivo, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("El rechazo definitivo lo hace el Administrador.", 403);
        var m = Recortar(Limpio(motivo), 500) ?? throw new FlujoException("Escribe el motivo del rechazo definitivo.", 400, "MotivoObligatorio");
        var o = await EnValidacionAsync(ordenId, true);
        var ahora = DateTime.UtcNow;
        o.Estado = EstadoOrdenTrabajoEnum.Cancelada;
        o.FechaRechazoDefinitivo = ahora;
        o.MotivoRechazoDefinitivo = m;
        o.UpdatedAt = ahora;
        Registrar(o.ReporteFallaId, o.Id, "VALIDACION", "RechazoDefinitivo", u, $"{m}. Sin orden de pago ni descuento; el preventivo se rehace en una orden nueva");
        await _db.SaveChangesAsync();
        await _avisos.RechazoDefinitivoAsync(o.Id, m, u.Id);
        return Resultado(o, $"Preventivo {o.Folio} rechazado definitivamente: sin orden de pago. El equipo sigue con su preventivo pendiente.");
    }

    /// <summary>Correctivo que pidió pieza: el Administrador da la aprobación final y la orden se cierra (sin orden de pago)</summary>
    public async Task<ResultadoFlujoDto> AprobacionFinalAsync(int ordenId, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La aprobación final la da el Administrador.", 403);
        var o = await EnValidacionAsync(ordenId, false);
        var ahora = DateTime.UtcNow;
        o.Estado = EstadoOrdenTrabajoEnum.Validada;
        o.FechaValidacion = ahora;
        o.ValidadoPorId = u.Id;
        o.FechaAprobacionFinal = ahora;
        o.AprobacionFinalPorId = u.Id;
        o.UpdatedAt = ahora;
        o.Vehiculo.UltimoMantenimiento = o.FechaAprobacionEntrega ?? ahora;
        o.Vehiculo.UpdatedAt = ahora;
        Registrar(o.ReporteFallaId, o.Id, "APROBACION_FINAL", "Aprobada", u, "Aprobación final del correctivo con pieza: orden cerrada (sin orden de pago)");
        await _db.SaveChangesAsync();
        await _avisos.OrdenCerradaAsync(o.Id, false, null, u.Id);
        return Resultado(o, $"Orden {o.Folio} cerrada.");
    }

    // ===================== Garantía (EQE-32) =====================

    public async Task<int> DiasGarantiaAsync() =>
        int.TryParse(await _db.ConfiguracionSistema.Where(c => c.Clave == ClaveDiasGarantia).Select(c => c.Valor).FirstOrDefaultAsync(), out var d) && d >= 0
            ? d : DiasGarantiaPorDefecto;

    public async Task<ConfigElectricoDto> ConfigAsync() => new() { DiasGarantia = await DiasGarantiaAsync() };

    public async Task<ConfigElectricoDto> GuardarConfigAsync(ConfigElectricoDto req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La configuración la cambia el Administrador.", 403);
        if (req.DiasGarantia is < 0 or > 3650) throw new FlujoException("Los días de garantía van de 0 a 3650.", 400);
        var c = await _db.ConfiguracionSistema.FirstOrDefaultAsync(x => x.Clave == ClaveDiasGarantia);
        if (c == null)
        {
            c = new ConfiguracionSistema { Clave = ClaveDiasGarantia, Descripcion = "Equipos eléctricos: días de garantía de una reparación", TipoDato = "int" };
            _db.ConfiguracionSistema.Add(c);
        }
        var antes = c.Valor;
        c.Valor = req.DiasGarantia.ToString();
        c.UpdatedAt = DateTime.UtcNow;
        c.UpdatedBy = u.Id;
        _db.LogAcciones.Add(new LogAccion
        {
            UsuarioId = u.Id, NombreUsuario = u.Nombre, Accion = "Editar", Entidad = "Configuracion", EntidadId = c.Id,
            Descripcion = $"Días de garantía de equipos eléctricos: {antes ?? "—"} → {req.DiasGarantia}", Fecha = DateTime.UtcNow
        });
        await _db.SaveChangesAsync();
        return await ConfigAsync();
    }

    /// <summary>Si el equipo vuelve a fallar dentro de los días de garantía de una reparación (correctivo cerrado), se ofrece marcar la cobertura</summary>
    private async Task<GarantiaDto> GarantiaAsync(OrdenTrabajo o, Func<int?, string?> nombre)
    {
        var dias = await DiasGarantiaAsync();
        var desde = o.FechaCreacion.AddDays(-dias);
        var anterior = dias == 0 ? null : await _db.OrdenesTrabajo.AsNoTracking()
            .Where(x => x.VehiculoId == o.VehiculoId && x.Id != o.Id && x.Flujo == Electrico && x.TipoMantenimiento != "Preventivo"
                        && x.Estado == EstadoOrdenTrabajoEnum.Validada && x.FechaCreacion < o.FechaCreacion
                        && (x.FechaAprobacionEntrega ?? x.FechaValidacion) >= desde)
            .OrderByDescending(x => x.FechaAprobacionEntrega ?? x.FechaValidacion)
            .Select(x => new { x.Id, x.Folio, Fecha = x.FechaAprobacionEntrega ?? x.FechaValidacion })
            .FirstOrDefaultAsync();
        return new GarantiaDto
        {
            DiasGarantia = dias, Posible = anterior != null || o.FechaGarantia != null, OrdenAnteriorId = anterior?.Id, OrdenAnteriorFolio = anterior?.Folio,
            FechaReparacionAnterior = anterior?.Fecha, Marcada = o.FechaGarantia != null, Fecha = o.FechaGarantia, Nota = o.NotaGarantia,
            MarcadaPor = nombre(o.GarantiaPorId)
        };
    }

    /// <summary>El Administrador marca la cobertura de garantía: el correctivo queda con la observación «reparado o cubierto por la empresa»</summary>
    public async Task<ResultadoFlujoDto> MarcarGarantiaAsync(int ordenId, GarantiaRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La garantía la marca el Administrador.", 403);
        var o = await _db.OrdenesTrabajo.Include(x => x.Vehiculo).FirstOrDefaultAsync(x => x.Id == ordenId) ?? throw new FlujoException("Orden de trabajo no encontrada", 404);
        if (!EsElectrico(o) || o.TipoMantenimiento == "Preventivo") throw new FlujoException("La garantía aplica a correctivos de equipos eléctricos.", 400);
        if (o.Estado == EstadoOrdenTrabajoEnum.Cancelada) throw new FlujoException("La orden está cancelada.");
        if (o.FechaGarantia != null) throw new FlujoException("La garantía ya se marcó.");
        var g = await GarantiaAsync(o, _ => null);
        if (!g.Posible) throw new FlujoException($"El equipo no tuvo una reparación en los últimos {g.DiasGarantia} días: no aplica garantía.", 409);
        var nota = Recortar(Limpio(req.Nota), 300);
        o.FechaGarantia = DateTime.UtcNow;
        o.GarantiaPorId = u.Id;
        o.NotaGarantia = nota;
        o.AplicaGarantia = true;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "GARANTIA", "Marcada", u,
            $"Reparado o cubierto por la empresa (garantía de la orden {g.OrdenAnteriorFolio}, {g.DiasGarantia} días)" + (nota != null ? $": {nota}" : ""));
        await _db.SaveChangesAsync();
        await _avisos.GarantiaMarcadaAsync(o.Id, u.Id);
        return Resultado(o, "Garantía marcada: reparado o cubierto por la empresa.");
    }

    // ===================== Taller (técnico responsable o Encargado) =====================

    /// <summary>Técnico responsable de la orden o Encargado del taller de su empresa</summary>
    private async Task ExigirTallerAsync(OrdenTrabajo o, UsuarioFlujo u)
    {
        if (u.Es("Tecnico") && o.TecnicoAsignadoId == u.Id) return;
        if (u.Es("Tecnico") && o.EmpresaId != null && await _db.Empresas.AnyAsync(e => e.Id == o.EmpresaId && e.EncargadoTallerId == u.Id)) return;
        throw new FlujoException("Solo el técnico responsable de la orden o el Encargado del taller puede hacer esto.", 403);
    }

    public async Task<PerfilElectricoDto> PerfilAsync(UsuarioFlujo u)
    {
        var usuario = await _db.Users.AsNoTracking().Where(x => x.Id == u.Id)
            .Select(x => new { x.EmpresaId, x.AreaId, Area = x.Area != null ? x.Area.Nombre : null }).FirstOrDefaultAsync();
        var proveedores = await _db.Empresas.AsNoTracking().Where(e => e.ProveedorElectrico).Select(e => new { e.Id, e.EncargadoTallerId }).ToListAsync();
        var esTecnicoElectrico = u.Es("Tecnico") && usuario?.EmpresaId != null && proveedores.Any(p => p.Id == usuario.EmpresaId);
        var esEncargado = u.Es("Tecnico") && await _db.Empresas.AnyAsync(e => e.EncargadoTallerId == u.Id);
        return new PerfilElectricoDto
        {
            EsTecnicoElectrico = esTecnicoElectrico, EsEncargado = esEncargado, VerMontos = u.EsAdmin || esEncargado,
            AreaId = u.Es("Lider", "Operador") && !u.EsAdmin ? usuario?.AreaId : null,
            Area = u.Es("Lider", "Operador") && !u.EsAdmin ? usuario?.Area : null
        };
    }
}
