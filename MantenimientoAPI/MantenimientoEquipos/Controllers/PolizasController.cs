using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Middlewares;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Services;
using MantenimientoEquipos.Utils;

namespace MantenimientoEquipos.Controllers;

/// <summary>
/// Pólizas del proveedor de equipos eléctricos (versión 2, 04-dic, EQE-30): póliza preventiva por empresa y año con
/// una línea por área (monto anual, equipos cubiertos) y su saldo; póliza de correctivos (archivo y vigencia). Las
/// carga y ajusta el Administrador; el Encargado del taller solo consulta. Los montos no los ve nadie más.
/// </summary>
[ApiController]
[Route("api/polizas")]
[Authorize]
public class PolizasController : ControllerBase
{
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };
    private readonly PolizasService _polizas;

    public PolizasController(PolizasService polizas)
    {
        _polizas = polizas;
    }

    private async Task<IActionResult> Ejecutar<T>(Func<Task<T>> accion, string? mensaje = null)
    {
        try
        {
            return Ok(ApiResponse<T>.Ok(await accion(), mensaje));
        }
        catch (FlujoException ex)
        {
            return StatusCode(ex.Status, ex.Codigo == null ? ApiResponse<string>.Error(ex.Message) : ApiResponse<string>.Error(ex.Message, ex.Codigo));
        }
    }

    [HttpGet]
    [RolesAllowed("SuperUsuario", "Administrador", "Tecnico")]
    public Task<IActionResult> Listar() => Ejecutar(() => _polizas.ListarAsync(User.UsuarioFlujo()));

    [HttpGet("movimientos")]
    [RolesAllowed("SuperUsuario", "Administrador", "Tecnico")]
    public Task<IActionResult> Movimientos([FromQuery] int? polizaId = null, [FromQuery] int? polizaAreaId = null) =>
        Ejecutar(() => _polizas.MovimientosAsync(polizaId, polizaAreaId, User.UsuarioFlujo()));

    /// <summary>Alta de póliza: campo "datos" (JSON de PolizaRequest) y opcional "documento" (PDF, imagen, Excel o Word)</summary>
    [HttpPost]
    [RolesAllowed("SuperUsuario", "Administrador")]
    [RequestSizeLimit(21 * 1024 * 1024)]
    public Task<IActionResult> Crear([FromForm] string datos, IFormFile? documento) =>
        Ejecutar(() => _polizas.GuardarAsync(null, Leer(datos), documento, User.UsuarioFlujo()), "Póliza guardada");

    [HttpPut("{id:int}")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    [RequestSizeLimit(21 * 1024 * 1024)]
    public Task<IActionResult> Editar(int id, [FromForm] string datos, IFormFile? documento) =>
        Ejecutar(() => _polizas.GuardarAsync(id, Leer(datos), documento, User.UsuarioFlujo()), "Póliza guardada");

    /// <summary>Ajuste del saldo de un área (con motivo; queda en el historial de movimientos)</summary>
    [HttpPost("ajustes")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public Task<IActionResult> Ajustar([FromBody] AjustePolizaRequest req) =>
        Ejecutar(() => _polizas.AjustarAsync(req, User.UsuarioFlujo()), "Ajuste registrado");

    private static PolizaRequest Leer(string datos)
    {
        try
        {
            return JsonSerializer.Deserialize<PolizaRequest>(datos, Json) ?? throw new FlujoException("Faltan los datos de la póliza.", 400);
        }
        catch (JsonException)
        {
            throw new FlujoException("Los datos de la póliza no son válidos.", 400);
        }
    }
}
