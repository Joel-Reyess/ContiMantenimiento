using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Middlewares;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Services;
using MantenimientoEquipos.Utils;

namespace MantenimientoEquipos.Controllers;

/// <summary>
/// Flujo de mantenimiento para equipos eléctricos (montacargas, tuggers y traspaletas; versión final del 22-nov-2026).
/// Equipos con su estado y preventivo, acciones de la orden (correctiva y preventiva), checklist jerárquico por tipo,
/// catálogo de fallas e indicadores. Solo el técnico responsable ejecuta la orden; el Administrador cancela y reasigna. El seguimiento de una orden sale por GET /api/flujo/orden/{id} como el de
/// contenedores (con Flujo = "Electrico").
/// </summary>
[ApiController]
[Route("api/equipos-electricos")]
[Authorize]
public class EquiposElectricosController : ControllerBase
{
    private readonly EquiposElectricosService _servicio;
    private readonly VehiculoService _vehiculos;

    public EquiposElectricosController(EquiposElectricosService servicio, VehiculoService vehiculos)
    {
        _servicio = servicio;
        _vehiculos = vehiculos;
    }

    private async Task<IActionResult> Ejecutar<T>(Func<Task<T>> accion, Func<T, string?>? mensaje = null)
    {
        try
        {
            var r = await accion();
            return Ok(ApiResponse<T>.Ok(r, mensaje?.Invoke(r)));
        }
        catch (FlujoException ex)
        {
            return StatusCode(ex.Status, ex.Codigo == null ? ApiResponse<string>.Error(ex.Message) : ApiResponse<string>.Error(ex.Message, ex.Codigo));
        }
        catch (InvalidOperationException ex)
        {
            // p. ej. no alcanza la existencia de una refacción al descontar el inventario
            return Conflict(ApiResponse<string>.Error(ex.Message));
        }
        catch (Exception ex) when (ex is DbUpdateException || ex is SqlException || ex.InnerException is SqlException)
        {
            return Conflict(ApiResponse<string>.Error("Otro usuario hizo un cambio en este momento. Actualiza la pantalla e inténtalo de nuevo."));
        }
    }

    private Task<IActionResult> Accion(Func<Task<ResultadoFlujoDto>> accion) => Ejecutar(accion, r => r.Mensaje);

    /// <summary>Equipos eléctricos con su estado operativo y su preventivo (el Operador solo consulta)</summary>
    [HttpGet]
    public Task<IActionResult> Listar() => Ejecutar(() => _servicio.ListarAsync(User.UsuarioFlujo()));

    [HttpPost("preventivos/iniciar")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> IniciarPreventivo([FromBody] IniciarPreventivoRequest req) =>
        Accion(() => _servicio.IniciarPreventivoAsync(req, User.UsuarioFlujo()));

    [HttpPut("{vehiculoId:int}/proximo-preventivo")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> AjustarProximo(int vehiculoId, [FromBody] AjustarPreventivoRequest req) =>
        Ejecutar(() => _servicio.AjustarProximoAsync(vehiculoId, req.Fecha, User.UsuarioFlujo()), _ => "Fecha del próximo preventivo actualizada");

    // ----- Acciones de la orden -----

    [HttpPost("ordenes/{id:int}/aceptar")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> Aceptar(int id) => Accion(() => _servicio.AceptarAsync(id, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/ingreso-taller")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> IngresoTaller(int id) => Accion(() => _servicio.ConfirmarIngresoTallerAsync(id, User.UsuarioFlujo()));

    /// <summary>Diagnóstico estructurado (una o más fallas del catálogo), horómetro actual y trabajo a realizar</summary>
    [HttpPost("ordenes/{id:int}/inspeccion-previa")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> InspeccionPrevia(int id, [FromBody] InspeccionPreviaRequest req) =>
        Accion(() => _servicio.InspeccionPreviaAsync(id, req, User.UsuarioFlujo()));

    /// <summary>En reparación: agrega otra falla al diagnóstico</summary>
    [HttpPost("ordenes/{id:int}/fallas")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> AgregarFalla(int id, [FromBody] FallaRequest req) =>
        Accion(() => _servicio.AgregarFallaAsync(id, req, User.UsuarioFlujo()));

    /// <summary>En reparación: falla resuelta, o por qué no se resolvió</summary>
    [HttpPut("ordenes/{id:int}/fallas/{fallaId:int}")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> ResolverFalla(int id, int fallaId, [FromBody] ResolverFallaRequest req) =>
        Accion(() => _servicio.ResolverFallaAsync(id, fallaId, req, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/terminar-reparacion")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> TerminarReparacion(int id) => Accion(() => _servicio.TerminarReparacionAsync(id, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/pruebas")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> Pruebas(int id, [FromBody] PruebasRequest req) =>
        Accion(() => _servicio.RegistrarPruebasAsync(id, req, User.UsuarioFlujo()));

    /// <summary>Guarda el checklist del preventivo; con terminar=true exige todas las actividades y cierra la parte técnica</summary>
    [HttpPut("ordenes/{id:int}/checklist")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> Checklist(int id, [FromBody] ChecklistPreventivoRequest req, [FromQuery] bool terminar = false) =>
        Accion(() => _servicio.GuardarChecklistAsync(id, req, terminar, User.UsuarioFlujo()));

    /// <summary>Preventivo en proceso que reveló una falla: la misma orden pasa a correctiva (motivo obligatorio)</summary>
    [HttpPost("ordenes/{id:int}/reclasificar")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> Reclasificar(int id, [FromBody] MotivoRequest req) =>
        Accion(() => _servicio.ReclasificarAsync(id, req.Motivo, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/traslado-area")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> TrasladoArea(int id) => Accion(() => _servicio.ConfirmarTrasladoAreaAsync(id, User.UsuarioFlujo()));

    /// <summary>Versión 2 (04-dic): la firma física ya no se registra (410)</summary>
    [HttpPost("ordenes/{id:int}/liberar")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> Liberar(int id, [FromBody] LiberarEquipoRequest req) =>
        Accion(() => _servicio.LiberarAsync(id, req, User.UsuarioFlujo()));

    /// <summary>
    /// Versión 2 (04-dic, EQE-24): el Líder del área aprueba la entrega desde su cuenta; el Administrador puede aprobar
    /// en su lugar con motivo («Aprobada por el Administrador en lugar del Líder»)
    /// </summary>
    [HttpPost("ordenes/{id:int}/aprobar-entrega")]
    [RolesAllowed("Lider", "SuperUsuario", "Administrador")]
    public Task<IActionResult> AprobarEntrega(int id, [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] AprobarEntregaRequest? req) =>
        Accion(() => _servicio.AprobarEntregaAsync(id, req ?? new AprobarEntregaRequest(), User.UsuarioFlujo()));

    /// <summary>El Líder rechaza la entrega (motivo obligatorio): la orden regresa a Pruebas</summary>
    [HttpPost("ordenes/{id:int}/rechazar-entrega")]
    [RolesAllowed("Lider")]
    public Task<IActionResult> RechazarEntrega(int id, [FromBody] MotivoRequest req) =>
        Accion(() => _servicio.RechazarEntregaAsync(id, req.Motivo, User.UsuarioFlujo()));

    /// <summary>Versión 2 (04-dic): el documento firmado ya no se sube (410)</summary>
    [HttpPost("ordenes/{id:int}/documento")]
    [RolesAllowed("Tecnico")]
    [RequestSizeLimit(35 * 1024 * 1024)]
    public Task<IActionResult> Documento(int id, [FromForm] List<IFormFile> archivos) =>
        Accion(() => _servicio.SubirDocumentoAsync(id, archivos, User.UsuarioFlujo()));

    // ----- Validación del Administrador, aprobación final y garantía (EQE-29, EQE-32) -----

    /// <summary>Revisión de los ítems intervenidos del preventivo: Pendiente, Aprobado u Observado (con observación)</summary>
    [HttpPut("ordenes/{id:int}/validacion")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Validacion(int id, [FromBody] ValidacionRequest req) =>
        Accion(() => _servicio.GuardarValidacionAsync(id, req, User.UsuarioFlujo()));

    /// <summary>El taller responde la observación de un ítem</summary>
    [HttpPost("ordenes/{id:int}/validacion/{itemId:int}/respuesta")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> Respuesta(int id, int itemId, [FromBody] RespuestaObservacionRequest req) =>
        Accion(() => _servicio.ResponderObservacionAsync(id, itemId, req, User.UsuarioFlujo()));

    /// <summary>Aprueba el preventivo: orden de pago por la cuota del área y descuento del saldo</summary>
    [HttpPost("ordenes/{id:int}/aprobar-preventivo")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> AprobarPreventivo(int id, [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] AprobarPreventivoRequest? req) =>
        Accion(() => _servicio.AprobarPreventivoAsync(id, req ?? new AprobarPreventivoRequest(), User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/rechazo-definitivo")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> RechazoDefinitivo(int id, [FromBody] MotivoRequest req) =>
        Accion(() => _servicio.RechazoDefinitivoAsync(id, req.Motivo, User.UsuarioFlujo()));

    /// <summary>Correctivo que pidió pieza: aprobación final del Administrador (cierra la orden)</summary>
    [HttpPost("ordenes/{id:int}/aprobacion-final")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> AprobacionFinal(int id) => Accion(() => _servicio.AprobacionFinalAsync(id, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/garantia")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Garantia(int id, [FromBody(EmptyBodyBehavior = Microsoft.AspNetCore.Mvc.ModelBinding.EmptyBodyBehavior.Allow)] GarantiaRequest? req) =>
        Accion(() => _servicio.MarcarGarantiaAsync(id, req ?? new GarantiaRequest(), User.UsuarioFlujo()));

    // ----- Evidencia fotográfica (EQE-26) -----

    /// <summary>Foto del antes o del después (campo "foto"; momento = Antes/Despues; fallaId o resultadoId, o suelta para la inspección previa)</summary>
    [HttpPost("ordenes/{id:int}/evidencias")]
    [RolesAllowed("Tecnico")]
    [RequestSizeLimit(16 * 1024 * 1024)]
    public Task<IActionResult> Evidencia(int id, IFormFile? foto, [FromForm] string? momento, [FromForm] int? fallaId, [FromForm] int? resultadoId) =>
        Ejecutar(() => _servicio.SubirEvidenciaAsync(id, foto, momento, fallaId, resultadoId, User.UsuarioFlujo()), _ => "Foto guardada");

    // ----- Refacciones (EQE-25) -----

    [HttpPost("ordenes/{id:int}/refacciones")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> SolicitarRefaccion(int id, [FromBody] SolicitarRefaccionRequest req) =>
        Accion(() => _servicio.SolicitarRefaccionAsync(id, req, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/refacciones/{refaccionId:int}/cotizacion")]
    [RolesAllowed("Tecnico")]
    [RequestSizeLimit(16 * 1024 * 1024)]
    public Task<IActionResult> Cotizacion(int id, int refaccionId, IFormFile? archivo) =>
        Accion(() => _servicio.SubirCotizacionAsync(id, refaccionId, archivo, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/refacciones/{refaccionId:int}/aceptar-cotizacion")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    [RequestSizeLimit(16 * 1024 * 1024)]
    public Task<IActionResult> AceptarCotizacion(int id, int refaccionId, IFormFile? archivo) =>
        Accion(() => _servicio.AceptarCotizacionAsync(id, refaccionId, archivo, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/refacciones/{refaccionId:int}/rechazar-cotizacion")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> RechazarCotizacion(int id, int refaccionId, [FromBody] MotivoRequest req) =>
        Accion(() => _servicio.RechazarCotizacionAsync(id, refaccionId, req.Motivo, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/refacciones/{refaccionId:int}/cancelar")]
    [RolesAllowed("SuperUsuario", "Administrador", "Tecnico")]
    public Task<IActionResult> CancelarRefaccion(int id, int refaccionId, [FromBody] MotivoRequest req) =>
        Accion(() => _servicio.CancelarRefaccionAsync(id, refaccionId, req.Motivo, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/refacciones/{refaccionId:int}/pieza-recibida")]
    [RolesAllowed("Tecnico")]
    [RequestSizeLimit(16 * 1024 * 1024)]
    public Task<IActionResult> PiezaRecibida(int id, int refaccionId, IFormFile? archivo) =>
        Accion(() => _servicio.PiezaRecibidaAsync(id, refaccionId, archivo, User.UsuarioFlujo()));

    [HttpPost("ordenes/{id:int}/refacciones/{refaccionId:int}/aceptar-factura")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> AceptarFactura(int id, int refaccionId, [FromBody] AceptarFacturaRequest req) =>
        Accion(() => _servicio.AceptarFacturaAsync(id, refaccionId, req, User.UsuarioFlujo()));

    [HttpPut("ordenes/{id:int}/refacciones/{refaccionId:int}/fecha-estimada")]
    [RolesAllowed("SuperUsuario", "Administrador", "Tecnico")]
    public Task<IActionResult> FechaEstimada(int id, int refaccionId, [FromBody] FechaEstimadaRequest req) =>
        Accion(() => _servicio.FechaEstimadaAsync(id, refaccionId, req.Fecha, User.UsuarioFlujo()));

    /// <summary>Artículos del inventario para relacionar la pieza recibida</summary>
    [HttpGet("inventario")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Inventario([FromQuery] string? buscar = null) => Ejecutar(() => _servicio.ArticulosInventarioAsync(buscar));

    // ----- Preventivo anticipado / adicional (EQE-28) -----

    [HttpPost("preventivos/solicitudes")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> SolicitarPreventivo([FromBody] SolicitudPreventivoRequest req) =>
        Ejecutar(() => _servicio.SolicitarPreventivoAsync(req, User.UsuarioFlujo()), _ => "Solicitud enviada al Administrador");

    [HttpGet("preventivos/solicitudes")]
    [RolesAllowed("SuperUsuario", "Administrador", "Tecnico")]
    public Task<IActionResult> Solicitudes([FromQuery] bool pendientes = false) =>
        Ejecutar(() => _servicio.SolicitudesAsync(pendientes, User.UsuarioFlujo()));

    [HttpPost("preventivos/solicitudes/{id:int}/autorizar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> AutorizarSolicitud(int id) =>
        Ejecutar(() => _servicio.ResolverSolicitudAsync(id, true, null, User.UsuarioFlujo()), _ => "Preventivo autorizado");

    [HttpPost("preventivos/solicitudes/{id:int}/rechazar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> RechazarSolicitud(int id, [FromBody] MotivoRequest req) =>
        Ejecutar(() => _servicio.ResolverSolicitudAsync(id, false, req.Motivo, User.UsuarioFlujo()), _ => "Solicitud no autorizada");

    // ----- Vehículos Eléctricos: selección múltiple (EQE-22) -----

    [HttpPost("equipos/area")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> CambiarArea([FromBody] EquiposSeleccionRequest req) =>
        Ejecutar(() => _servicio.CambiarAreaAsync(req, User.UsuarioFlujo()), r => $"Área actualizada en {r.Procesados} equipo(s)");

    [HttpPost("equipos/fecha-preventivo")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> AjustarFechas([FromBody] EquiposSeleccionRequest req) =>
        Ejecutar(() => _servicio.AjustarFechasAsync(req, User.UsuarioFlujo()), r => $"Fecha del preventivo ajustada en {r.Procesados} equipo(s)");

    /// <summary>Elimina equipos sin orden abierta: los que tienen historial se dan de baja (se conservan en sus órdenes); los demás se borran</summary>
    [HttpPost("equipos/eliminar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Eliminar([FromBody] EquiposSeleccionRequest req) => Ejecutar(async () =>
    {
        var u = User.UsuarioFlujo();
        var (sinHistorial, r) = await _servicio.BajaEquiposAsync(req, u);
        if (sinHistorial.Count > 0) r.Procesados += (await _vehiculos.DeleteManyAsync(sinHistorial, u.Id, u.Nombre)).VehiculosEliminados;
        return r;
    }, r => r.Omitidos.Count == 0 ? $"{r.Procesados} equipo(s) eliminado(s)" : $"{r.Procesados} eliminado(s); {r.Omitidos.Count} no: {string.Join("; ", r.Omitidos)}");

    // ----- Perfil, pendientes y configuración (EQE-23, EQE-31, EQE-32) -----

    [HttpGet("perfil")]
    public Task<IActionResult> Perfil() => Ejecutar(() => _servicio.PerfilAsync(User.UsuarioFlujo()));

    /// <summary>Pendientes del usuario (contador, ventana emergente al entrar y «Mis pendientes»)</summary>
    [HttpGet("pendientes")]
    public Task<IActionResult> Pendientes() => Ejecutar(() => _servicio.PendientesAsync(User.UsuarioFlujo()));

    [HttpGet("config")]
    public Task<IActionResult> Config() => Ejecutar(() => _servicio.ConfigAsync());

    [HttpPut("config")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> GuardarConfig([FromBody] ConfigElectricoDto req) =>
        Ejecutar(() => _servicio.GuardarConfigAsync(req, User.UsuarioFlujo()), _ => "Configuración guardada");

    [HttpPost("ordenes/{id:int}/cancelar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Cancelar(int id, [FromBody] CancelarElectricoRequest req) =>
        Accion(() => _servicio.CancelarAsync(id, req.Motivo, User.UsuarioFlujo()));

    /// <summary>El Administrador reasigna la orden a otro técnico de la empresa (motivo obligatorio)</summary>
    [HttpPost("ordenes/{id:int}/reasignar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Reasignar(int id, [FromBody] ReasignarElectricoRequest req) =>
        Accion(() => _servicio.ReasignarAsync(id, req, User.UsuarioFlujo()));

    // ----- Catálogo de fallas -----

    /// <summary>Opciones activas para elegir (tipos de reporte, categorías, componentes del tipo, tipos de falla); todas=true para administrarlo</summary>
    [HttpGet("catalogo")]
    public Task<IActionResult> Catalogo([FromQuery] int? tipoVehiculoId = null, [FromQuery] bool todas = false) =>
        Ejecutar(() => _servicio.CatalogoAsync(todas && User.UsuarioFlujo().EsAdmin, tipoVehiculoId));

    [HttpPost("catalogo")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> CrearOpcion([FromBody] OpcionCatalogoRequest req) =>
        Ejecutar(() => _servicio.GuardarOpcionAsync(null, req, User.UsuarioFlujo()), _ => "Opción agregada al catálogo");

    [HttpPut("catalogo/{id:int}")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> EditarOpcion(int id, [FromBody] OpcionCatalogoRequest req) =>
        Ejecutar(() => _servicio.GuardarOpcionAsync(id, req, User.UsuarioFlujo()), o => o.Activo ? "Opción guardada" : "Opción desactivada");

    /// <summary>Fallas registradas como «Otro» pendientes de revisar</summary>
    [HttpGet("catalogo/otros")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Otros() => Ejecutar(() => _servicio.OtrosPendientesAsync());

    [HttpPost("catalogo/otros/{fallaId:int}/agregar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> AgregarOtro(int fallaId, [FromBody] AgregarOtroRequest req) =>
        Ejecutar(() => _servicio.AgregarOtroAsync(fallaId, req.Nombre, User.UsuarioFlujo()), o => $"«{o.Nombre}» agregado al catálogo");

    [HttpPost("catalogo/otros/{fallaId:int}/descartar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> DescartarOtro(int fallaId) =>
        Ejecutar(() => _servicio.DescartarOtroAsync(fallaId, User.UsuarioFlujo()), _ => "Falla revisada");

    // ----- Checklist preventivo por tipo (Administrador) -----

    [HttpGet("checklist/{tipoId:int}")]
    public Task<IActionResult> GetChecklist(int tipoId) => Ejecutar(() => _servicio.ChecklistTipoAsync(tipoId));

    [HttpPut("checklist/{tipoId:int}")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> GuardarChecklist(int tipoId, [FromBody] ChecklistPreventivoTipoDto req) =>
        Ejecutar(() => _servicio.GuardarChecklistTipoAsync(tipoId, req, User.UsuarioFlujo()), _ => "Checklist preventivo guardado");

    // ----- Indicadores y recordatorios -----

    /// <summary>Indicadores (el Líder ve los de su área)</summary>
    [HttpGet("indicadores")]
    [RolesAllowed("SuperUsuario", "Administrador", "Lider", "Tecnico")]
    public Task<IActionResult> Indicadores() => Ejecutar(() => _servicio.IndicadoresAsync(User.UsuarioFlujo()));

    /// <summary>Corre ahora los recordatorios (normalmente corren solos cada 10 minutos)</summary>
    [HttpPost("avisos/ejecutar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> EjecutarAvisos() => Ejecutar(() => _servicio.EjecutarAvisosAsync(), n => $"{n} recordatorio(s) enviado(s)");
}
