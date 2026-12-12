using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Services;
using MantenimientoEquipos.Middlewares;
using MantenimientoEquipos.Utils;
using System.Security.Claims;

namespace MantenimientoEquipos.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class VehiculosController : ControllerBase
{
    private readonly VehiculoService _vehiculoService;
    private readonly LiderTipoVehiculoAsignacionService _asignacionService;
    private readonly EquiposElectricosService _electricos;

    public VehiculosController(VehiculoService vehiculoService, LiderTipoVehiculoAsignacionService asignacionService, EquiposElectricosService electricos)
    {
        _electricos = electricos;
        _vehiculoService = vehiculoService;
        _asignacionService = asignacionService;
    }

    /// <summary>
    /// Obtiene la lista de vehículos con filtros opcionales
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetAll(
        [FromQuery] int? tipo = null,
        [FromQuery] EstadoVehiculoEnum? estado = null,
        [FromQuery] int? areaId = null,
        [FromQuery] UbicacionVehiculoEnum? ubicacion = null,
        [FromQuery] string? busqueda = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        [FromQuery] int? excluirTipo = null,
        [FromQuery] string? prefijo = null,
        [FromQuery] string? flujo = null)
    {
        // int y no TipoVehiculoEnum: el enlace de modelo rechaza valores fuera del enum ("The value '21' is invalid")
        // y los tipos creados en Tipos de vehículo tienen Id mayor a 15 (PRE-03)
        List<TipoVehiculoEnum>? tiposPermitidos = null;
        
        if (User.IsInRole("Lider") || User.IsInRole("Supervisor"))
        {
            var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
            var asignaciones = await _asignacionService.GetByUsuarioIdAsync(userId);
            if (asignaciones.Any())
            {
                tiposPermitidos = asignaciones.Select(a => a.TipoVehiculo).ToList();
            }
        }

        // Equipos eléctricos: el Líder con área ve los de su área aunque no tenga el tipo asignado, y solo esos
        tiposPermitidos = await _electricos.TiposVisiblesLiderAsync(User.UsuarioFlujo(), tiposPermitidos);
        var areaLider = await _electricos.AreaLiderAsync(User.UsuarioFlujo());
        // Versión 2 (EQE-22): Flota de Contenedores (flujo=Contenedor) y Vehículos Eléctricos (flujo=Electrico) separados
        var f = (flujo ?? "").Trim().ToLowerInvariant() switch
        {
            "electrico" or "eléctrico" => EquiposElectricosService.Electrico,
            "contenedor" or "contenedores" => EquiposElectricosService.Contenedor,
            _ => null
        };
        var vehiculos = await _vehiculoService.GetAllAsync((TipoVehiculoEnum?)tipo, estado, areaId, ubicacion, tiposPermitidos, busqueda, page, pageSize, (TipoVehiculoEnum?)excluirTipo, prefijo, areaLider, f);
        return Ok(ApiResponse<PaginatedResponse<VehiculoListDto>>.Ok(vehiculos));
    }

    /// <summary>
    /// Obtiene un vehículo por su ID
    /// </summary>
    [HttpGet("{id}")]
    public async Task<IActionResult> GetById(int id)
    {
        var vehiculo = await _vehiculoService.GetByIdAsync(id);
        if (vehiculo == null)
            return NotFound(ApiResponse<string>.Error("Vehículo no encontrado"));

        return Ok(ApiResponse<VehiculoDto>.Ok(vehiculo));
    }

    /// <summary>
    /// Busca un vehículo por su código (para escaneo QR)
    /// </summary>
    [HttpGet("codigo/{codigo}")]
    public async Task<IActionResult> GetByCodigo(string codigo)
    {
        var vehiculo = await _vehiculoService.GetByCodigoAsync(codigo);
        if (vehiculo == null)
            return NotFound(ApiResponse<string>.Error("Vehículo no encontrado"));

        return Ok(ApiResponse<VehiculoDto>.Ok(vehiculo));
    }

    /// <summary>
    /// Valida un código antes del alta: si ya está registrado y qué tipo le asigna su prefijo
    /// </summary>
    [HttpGet("validar-codigo")]
    public async Task<IActionResult> ValidarCodigo([FromQuery] string codigo)
    {
        var resultado = await _vehiculoService.ValidarCodigoAsync(codigo);
        return Ok(ApiResponse<ValidarCodigoVehiculoDto>.Ok(resultado));
    }

    /// <summary>
    /// Crea un nuevo vehículo. Si no se indica el tipo, se detecta por el prefijo del código.
    /// </summary>
    [HttpPost]
    [RolesAllowed("SuperUsuario", "Administrador", "Supervisor")]
    public async Task<IActionResult> Create([FromBody] VehiculoCreateRequest request)
    {
        request.Codigo = request.Codigo.Trim();
        var errorDatos = VehiculoService.ValidarDatosEquipo(request.Marca, request.Modelo, request.NumeroSerie, request.Anio);
        if (errorDatos != null) return BadRequest(ApiResponse<string>.Error(errorDatos));
        var validacion = await _vehiculoService.ValidarCodigoAsync(request.Codigo);

        if (validacion.Existe)
        {
            var fecha = validacion.FechaRegistro?.ToLocalTime().ToString("dd/MM/yyyy") ?? "N/D";
            return BadRequest(ApiResponse<string>.Error(
                $"El vehículo {request.Codigo} de tipo {validacion.TipoNombre} ya se encuentra registrado en el sistema " +
                $"(Área: {validacion.AreaNombre ?? "Sin área"}, registrado el {fecha}). Verifique la información antes de continuar."));
        }

        request.Tipo ??= validacion.TipoDetectado;
        if (request.Tipo == null)
            return BadRequest(ApiResponse<string>.Error(
                $"No hay un prefijo configurado para el código {request.Codigo}. Selecciona el tipo de vehículo manualmente."));
        // EQE-03: datos obligatorios y sin duplicados en equipos eléctricos
        var errorElectrico = await _vehiculoService.ValidarEquipoElectricoAsync((int)request.Tipo.Value, request.Marca, request.Modelo,
            request.NumeroSerie, request.Anio, request.NumeroEconomico, request.AreaId, null);
        if (errorElectrico != null) return BadRequest(ApiResponse<string>.Error(errorElectrico));

        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
        var vehiculo = await _vehiculoService.CreateAsync(request, userId);

        var tipoNombre = (await _vehiculoService.GetByIdAsync(vehiculo.Id))?.TipoNombre ?? vehiculo.Tipo.ToString();
        return CreatedAtAction(nameof(GetById), new { id = vehiculo.Id },
            ApiResponse<object>.Ok(new { vehiculo.Id, vehiculo.Codigo },
                $"El vehículo {vehiculo.Codigo} de tipo {tipoNombre} ha sido registrado correctamente y se encuentra disponible para operación."));
    }

    /// <summary>
    /// Actualiza un vehículo existente
    /// </summary>
    [HttpPut("{id}")]
    [RolesAllowed("SuperUsuario", "Administrador", "Supervisor")]
    public async Task<IActionResult> Update(int id, [FromBody] VehiculoUpdateRequest request)
    {
        var errorDatos = VehiculoService.ValidarDatosEquipo(request.Marca, request.Modelo, request.NumeroSerie, request.Anio);
        if (errorDatos != null) return BadRequest(ApiResponse<string>.Error(errorDatos));
        // EQE-03: con los valores como quedarían, si el equipo es (o pasa a ser) eléctrico
        var actual = await _vehiculoService.GetByIdAsync(id);
        if (actual != null)
        {
            string? Final(string? nuevo, string? antes) => nuevo == null ? antes : nuevo;
            var errorElectrico = await _vehiculoService.ValidarEquipoElectricoAsync((int)(request.Tipo ?? actual.Tipo),
                Final(request.Marca, actual.Marca), Final(request.Modelo, actual.Modelo), Final(request.NumeroSerie, actual.NumeroSerie),
                request.Anio ?? actual.Anio, Final(request.NumeroEconomico, actual.NumeroEconomico),
                request.AreaId ?? actual.AreaId, id, actual);
            if (errorElectrico != null) return BadRequest(ApiResponse<string>.Error(errorElectrico));
        }
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
        var result = await _vehiculoService.UpdateAsync(id, request, userId);

        if (!result)
            return NotFound(ApiResponse<string>.Error("Vehículo no encontrado"));

        return Ok(ApiResponse<string>.Ok("Vehículo actualizado correctamente"));
    }

    /// <summary>
    /// Elimina un vehículo y todo su historial
    /// </summary>
    [HttpDelete("{id}")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public async Task<IActionResult> Delete(int id)
    {
        var result = await _vehiculoService.DeleteManyAsync(new List<int> { id }, User.UsuarioId(), User.NombreUsuario());
        if (result.VehiculosEliminados == 0)
            return NotFound(ApiResponse<string>.Error("Vehículo no encontrado"));

        return Ok(ApiResponse<EliminarVehiculosResultDto>.Ok(result, "Vehículo eliminado correctamente"));
    }

    /// <summary>
    /// Elimina varios vehículos a la vez (selección múltiple) junto con su historial
    /// </summary>
    [HttpPost("eliminar")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public async Task<IActionResult> DeleteMany([FromBody] EliminarVehiculosRequest request)
    {
        var result = await _vehiculoService.DeleteManyAsync(request.Ids, User.UsuarioId(), User.NombreUsuario());
        if (result.VehiculosEliminados == 0)
            return NotFound(ApiResponse<string>.Error("No se encontraron los vehículos seleccionados"));

        return Ok(ApiResponse<EliminarVehiculosResultDto>.Ok(result, $"{result.VehiculosEliminados} vehículo(s) eliminado(s) correctamente"));
    }

    /// <summary>
    /// Eliminación por filtro (área, tipo, prefijo; PDF 29-oct). Con soloContar=true regresa cuántos y
    /// cuáles se eliminarían. Para eliminar hay que mandar ese total en totalConfirmado: si mientras tanto
    /// cambió la flota (otro usuario dio de alta o eliminó), no se borra nada y se pide confirmar de nuevo.
    /// </summary>
    [HttpPost("eliminar-filtro")]
    [RolesAllowed("SuperUsuario", "Administrador")]
    public async Task<IActionResult> DeleteByFilter([FromBody] EliminarVehiculosPorFiltroRequest request)
    {
        if (request.Tipo == null && request.AreaId == null && string.IsNullOrWhiteSpace(request.Prefijo))
            return BadRequest(ApiResponse<string>.Error(
                "Para eliminar por filtro aplica al menos un tipo, un área o un prefijo."));

        var filtro = new FiltroVehiculos
        {
            Busqueda = request.Busqueda,
            Tipo = request.Tipo,
            AreaId = request.AreaId,
            Prefijo = request.Prefijo,
            ExcluirTipo = request.ExcluirTipo
        };
        var vista = await _vehiculoService.VistaPreviaPorFiltroAsync(filtro);
        if (request.SoloContar)
            return Ok(ApiResponse<VistaPreviaEliminacionVehiculosDto>.Ok(vista));

        if (vista.Total == 0)
            return NotFound(ApiResponse<string>.Error("No hay vehículos con esos filtros."));
        if (request.TotalConfirmado != vista.Total)
            return Conflict(ApiResponse<string>.Error(
                $"Los vehículos con esos filtros cambiaron: ahora son {vista.Total}. Revisa la lista y vuelve a confirmar."));

        var ids = await _vehiculoService.IdsPorFiltroAsync(filtro);
        var result = await _vehiculoService.DeleteManyAsync(ids, User.UsuarioId(), User.NombreUsuario());
        return Ok(ApiResponse<EliminarVehiculosResultDto>.Ok(result, $"{result.VehiculosEliminados} vehículo(s) eliminado(s) correctamente"));
    }

    /// <summary>
    /// Cambia el estado de un vehículo
    /// </summary>
    [HttpPatch("{id}/estado")]
    [RolesAllowed("SuperUsuario", "Administrador", "Supervisor", "Tecnico")]
    public async Task<IActionResult> CambiarEstado(int id, [FromBody] EstadoVehiculoEnum nuevoEstado)
    {
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
        var result = await _vehiculoService.CambiarEstadoAsync(id, nuevoEstado, userId);

        if (!result)
            return NotFound(ApiResponse<string>.Error("Vehículo no encontrado"));

        return Ok(ApiResponse<string>.Ok("Estado actualizado correctamente"));
    }

    /// <summary>
    /// Cambia la ubicación física de un vehículo (Piso, Taller, Transición)
    /// </summary>
    [HttpPatch("{id}/ubicacion")]
    [RolesAllowed("SuperUsuario", "Administrador", "Supervisor", "Tecnico")]
    public async Task<IActionResult> CambiarUbicacion(int id, [FromBody] CambiarUbicacionRequest request)
    {
        var userId = int.Parse(User.FindFirst(ClaimTypes.NameIdentifier)!.Value);
        var result = await _vehiculoService.CambiarUbicacionAsync(id, request.Ubicacion, userId);

        if (!result)
            return NotFound(ApiResponse<string>.Error("Vehículo no encontrado"));

        return Ok(ApiResponse<string>.Ok("Ubicación actualizada correctamente"));
    }

    /// <summary>
    /// Obtiene el historial de mantenimiento de un vehículo
    /// </summary>
    [HttpGet("{id}/historial")]
    public async Task<IActionResult> GetHistorial(int id)
    {
        var historial = await _vehiculoService.GetHistorialAsync(id);
        return Ok(ApiResponse<List<HistorialMantenimientoDto>>.Ok(historial));
    }
}
