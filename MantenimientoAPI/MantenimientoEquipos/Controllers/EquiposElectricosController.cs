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

    public EquiposElectricosController(EquiposElectricosService servicio)
    {
        _servicio = servicio;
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

    /// <summary>El técnico registra la firma física del Líder y libera el equipo (queda Operativo)</summary>
    [HttpPost("ordenes/{id:int}/liberar")]
    [RolesAllowed("Tecnico")]
    public Task<IActionResult> Liberar(int id, [FromBody] LiberarEquipoRequest req) =>
        Accion(() => _servicio.LiberarAsync(id, req, User.UsuarioFlujo()));

    /// <summary>Versión final (22-nov): el Líder ya no aprueba la entrega en el sistema; solo firma el documento físico</summary>
    [HttpPost("ordenes/{id:int}/aprobar-entrega")]
    public IActionResult AprobarEntrega(int id) => StatusCode(410, ApiResponse<string>.Error(
        "El Líder ya no aprueba la entrega en el sistema: firma el documento físico y el técnico registra la firma y libera el equipo.", "Retirado"));

    /// <summary>Documento de entrega firmado (campo "archivos": JPG/PNG/PDF, hasta 3 de 10 MB); cierra la orden</summary>
    [HttpPost("ordenes/{id:int}/documento")]
    [RolesAllowed("Tecnico")]
    [RequestSizeLimit(35 * 1024 * 1024)]
    public Task<IActionResult> Documento(int id, [FromForm] List<IFormFile> archivos) =>
        Accion(() => _servicio.SubirDocumentoAsync(id, archivos, User.UsuarioFlujo()));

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
