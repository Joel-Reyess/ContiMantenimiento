using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Models;
using System.Security.Claims;
using MantenimientoEquipos.Services;
using MantenimientoEquipos.Utils;

namespace MantenimientoEquipos.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]
public class ConsumiblesController : ControllerBase
{
    private readonly MantenimientoDbContext _db;

    private readonly EliminacionService _eliminacion;
    private readonly FlujoAvisos _avisos;

    public ConsumiblesController(MantenimientoDbContext db, EliminacionService eliminacion, FlujoAvisos avisos)
    {
        _db = db;
        _eliminacion = eliminacion;
        _avisos = avisos;
    }

    /// <summary>Si con este movimiento el artículo llegó a su stock mínimo, avisa al Gerente de Mantenimiento</summary>
    private Task AvisarSiLlegoAlMinimo(Consumible c, decimal stockAntes) =>
        stockAntes > c.StockMinimo && c.StockActual <= c.StockMinimo
            ? _avisos.StockMinimoAsync(new[] { (c.Id, c.Nombre) }, GetUserId())
            : Task.CompletedTask;

    private int? GetUserId() => int.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var id) ? id : null;

    private static string? NormalizarDestino(string? destino) => (destino ?? "").Trim().ToLowerInvariant() switch
    {
        "electrico" or "eléctrico" => EquiposElectricosService.Electrico,
        "contenedor" or "contenedores" => EquiposElectricosService.Contenedor,
        _ => null
    };

    [HttpGet]
    [Authorize(Roles = "SuperUsuario,Administrador,Supervisor,Tecnico")] // El Técnico consulta el inventario
    public async Task<IActionResult> GetAll([FromQuery] bool? activo = null, [FromQuery] bool? bajoStock = null, [FromQuery] string? q = null, [FromQuery] string? destino = null)
    {
        var query = _db.Consumibles.AsQueryable();

        if (activo.HasValue)
            query = query.Where(c => c.Activo == activo.Value);

        if (bajoStock == true)
            query = query.Where(c => c.StockActual <= c.StockMinimo);

        // Versión 2 (EQE-25): destino del inventario (Contenedor / Electrico / General)
        if (!string.IsNullOrWhiteSpace(destino))
            query = destino.Equals("General", StringComparison.OrdinalIgnoreCase) ? query.Where(c => c.Destino == null) : query.Where(c => c.Destino == destino);

        if (!string.IsNullOrWhiteSpace(q))
        {
            var term = q.ToLower();
            query = query.Where(c => c.Nombre.ToLower().Contains(term) || c.Codigo.ToLower().Contains(term) || (c.Categoria ?? "").ToLower().Contains(term));
        }

        var items = await query
            .OrderBy(c => c.Nombre)
            .Select(c => new ConsumibleDto
            {
                Id = c.Id,
                Codigo = c.Codigo,
                Nombre = c.Nombre,
                Categoria = c.Categoria,
                Unidad = c.Unidad,
                StockActual = c.StockActual,
                StockMinimo = c.StockMinimo,
                StockMaximo = c.StockMaximo,
                CostoUnitario = c.CostoUnitario,
                AlertaActiva = c.AlertaActiva,
                Activo = c.Activo,
                PropietarioEmpresaId = c.PropietarioEmpresaId,
                Propietario = c.PropietarioEmpresaId == null ? "Continental" : _db.Empresas.Where(e => e.Id == c.PropietarioEmpresaId).Select(e => e.Nombre).FirstOrDefault(),
                Destino = c.Destino
            })
            .ToListAsync();

        return Ok(ApiResponse<IEnumerable<ConsumibleDto>>.Ok(items));
    }

    [HttpGet("disponibles")]
    [Authorize(Roles = "SuperUsuario,Administrador,Supervisor,Tecnico")]
    public async Task<IActionResult> GetDisponibles()
    {
        var items = await _db.Consumibles
            .Where(c => c.Activo && c.StockActual > 0)
            .OrderBy(c => c.Nombre)
            .Select(c => new ConsumibleDto
            {
                Id = c.Id,
                Codigo = c.Codigo,
                Nombre = c.Nombre,
                Categoria = c.Categoria,
                Unidad = c.Unidad,
                StockActual = c.StockActual,
                StockMinimo = c.StockMinimo,
                StockMaximo = c.StockMaximo,
                CostoUnitario = c.CostoUnitario,
                AlertaActiva = c.AlertaActiva,
                Activo = c.Activo,
                PropietarioEmpresaId = c.PropietarioEmpresaId,
                Propietario = c.PropietarioEmpresaId == null ? "Continental" : _db.Empresas.Where(e => e.Id == c.PropietarioEmpresaId).Select(e => e.Nombre).FirstOrDefault(),
                Destino = c.Destino
            })
            .ToListAsync();

        return Ok(ApiResponse<IEnumerable<ConsumibleDto>>.Ok(items));
    }

    [HttpPost]
    [Authorize(Roles = "SuperUsuario,Administrador,Supervisor")] // El Gerente registra refacciones y consumibles nuevos
    public async Task<IActionResult> Create([FromBody] ConsumibleCreateRequest request)
    {
        if (await _db.Consumibles.AnyAsync(c => c.Codigo == request.Codigo))
        {
            return BadRequest(ApiResponse<string>.Error("Ya existe un consumible con ese código."));
        }

        var entity = new Consumible
        {
            Codigo = request.Codigo,
            Nombre = request.Nombre,
            Categoria = request.Categoria,
            Unidad = request.Unidad,
            StockActual = request.StockActual,
            StockMinimo = request.StockMinimo,
            StockMaximo = request.StockMaximo,
            CostoUnitario = request.CostoUnitario ?? 0,
            Activo = request.Activo,
            AlertaActiva = request.StockActual <= request.StockMinimo,
            PropietarioEmpresaId = request.PropietarioEmpresaId is > 0 ? request.PropietarioEmpresaId : null,
            Destino = NormalizarDestino(request.Destino)
        };

        _db.Consumibles.Add(entity);
        await _db.SaveChangesAsync();

        return Ok(ApiResponse<object>.Ok(new { entity.Id }));
    }

    [HttpPut("{id:int}")]
    [Authorize(Roles = "SuperUsuario,Administrador,Supervisor")]
    public async Task<IActionResult> Update(int id, [FromBody] ConsumibleUpdateRequest request)
    {
        var entity = await _db.Consumibles.FindAsync(id);
        if (entity == null) return NotFound(ApiResponse<string>.Error("Consumible no encontrado"));

        if (request.Nombre != null) entity.Nombre = request.Nombre;
        if (request.Categoria != null) entity.Categoria = request.Categoria;
        if (request.Unidad != null) entity.Unidad = request.Unidad;
        if (request.StockActual.HasValue) entity.StockActual = request.StockActual.Value;
        if (request.StockMinimo.HasValue) entity.StockMinimo = request.StockMinimo.Value;
        if (request.StockMaximo.HasValue) entity.StockMaximo = request.StockMaximo;
        if (request.CostoUnitario.HasValue) entity.CostoUnitario = request.CostoUnitario.Value;
        if (request.Activo.HasValue) entity.Activo = request.Activo.Value;
        if (request.PropietarioEmpresaId.HasValue) entity.PropietarioEmpresaId = request.PropietarioEmpresaId > 0 ? request.PropietarioEmpresaId : null;
        if (request.Destino != null) entity.Destino = NormalizarDestino(request.Destino);

        entity.AlertaActiva = entity.StockActual <= entity.StockMinimo;
        entity.UpdatedAt = DateTime.UtcNow;

        await _db.SaveChangesAsync();
        return Ok(ApiResponse<bool>.Ok(true));
    }

    /// <summary>Elimina un artículo del inventario junto con su historial de movimientos</summary>
    [HttpDelete("{id:int}")]
    [Authorize(Roles = "SuperUsuario,Administrador")]
    public async Task<IActionResult> Delete(int id)
    {
        var entity = await _db.Consumibles.FindAsync(id);
        if (entity == null) return NotFound(ApiResponse<string>.Error("Consumible no encontrado"));
        // Lo ya usado en reparaciones es parte del costo de esas órdenes (y de sus órdenes de pago): no se borra
        var ordenesQueLoUsaron = await _db.MaterialesOrdenTrabajo.Where(m => m.ConsumibleId == id && m.Descontado)
            .Select(m => m.OrdenTrabajo.Folio).Distinct().ToListAsync();
        if (ordenesQueLoUsaron.Count > 0)
            return Conflict(ApiResponse<string>.Error(
                $"No se puede eliminar {entity.Codigo}: ya se usó en {ordenesQueLoUsaron.Count} orden(es) de trabajo ({string.Join(", ", ordenesQueLoUsaron.Take(5))}). Puedes desactivarlo para que ya no aparezca."));

        using var tx = await _db.Database.BeginTransactionAsync();
        var movimientos = await _db.ConsumosConsumibles.Where(m => m.ConsumibleId == id).ExecuteDeleteAsync();
        await _db.MaterialesOrdenTrabajo.Where(m => m.ConsumibleId == id).ExecuteDeleteAsync();
        _db.Consumibles.Remove(entity);
        _eliminacion.Registrar(User.UsuarioId(), User.NombreUsuario(), "Consumible", id,
            $"Artículo {entity.Codigo} - {entity.Nombre} (stock {entity.StockActual}, {movimientos} movimiento(s))");
        await _db.SaveChangesAsync();
        await tx.CommitAsync();

        return Ok(ApiResponse<string>.Ok(entity.Codigo, $"Artículo {entity.Codigo} eliminado"));
    }

    [HttpPost("{id:int}/ajuste")]
    [Authorize(Roles = "SuperUsuario,Administrador,Supervisor")] // Ajustes extraordinarios autorizados por el Gerente
    public async Task<IActionResult> AjustarStock(int id, [FromBody] AjusteStockRequest request)
    {
        var antes = await _db.Consumibles.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id);
        if (antes == null) return NotFound(ApiResponse<string>.Error("Consumible no encontrado"));

        // En la base, en una sola instrucción: no pisa un descuento que otra orden haga al mismo tiempo
        var delta = request.Tipo == "ajuste-" ? -request.Cantidad : request.Cantidad;
        var ahora = DateTime.UtcNow;
        await _db.Consumibles.Where(c => c.Id == id).ExecuteUpdateAsync(s => s
            .SetProperty(c => c.StockActual, c => c.StockActual + delta < 0 ? 0 : c.StockActual + delta)
            .SetProperty(c => c.AlertaActiva, c => (c.StockActual + delta < 0 ? 0 : c.StockActual + delta) <= c.StockMinimo)
            .SetProperty(c => c.UpdatedAt, ahora));
        var entity = await _db.Consumibles.AsNoTracking().FirstAsync(c => c.Id == id);
        var stockAntes = request.Tipo == "ajuste-" ? entity.StockActual + request.Cantidad : entity.StockActual - request.Cantidad;

        _db.ConsumosConsumibles.Add(new ConsumoConsumible
        {
            ConsumibleId = id,
            UsuarioId = GetUserId(),
            TipoMovimiento = request.Tipo,
            Cantidad = request.Cantidad,
            Comentario = request.Comentario
        });

        await _db.SaveChangesAsync();
        await AvisarSiLlegoAlMinimo(entity, stockAntes);
        return Ok(ApiResponse<bool>.Ok(true));
    }

    [HttpPost("{id:int}/consumo")]
    [Authorize(Roles = "SuperUsuario,Administrador,Supervisor,Tecnico")]
    public async Task<IActionResult> RegistrarConsumo(int id, [FromBody] ConsumoRequest request)
    {
        if (!await _db.Consumibles.AnyAsync(c => c.Id == id)) return NotFound(ApiResponse<string>.Error("Consumible no encontrado"));
        if (request.Cantidad <= 0) return BadRequest(ApiResponse<string>.Error("Cantidad inválida"));

        // Descuento condicionado en la base: nunca queda en negativo aunque otra orden descuente al mismo tiempo
        var cantidad = request.Cantidad;
        var ahora = DateTime.UtcNow;
        var descontados = await _db.Consumibles.Where(c => c.Id == id && c.StockActual >= cantidad).ExecuteUpdateAsync(s => s
            .SetProperty(c => c.StockActual, c => c.StockActual - cantidad)
            .SetProperty(c => c.AlertaActiva, c => c.StockActual - cantidad <= c.StockMinimo)
            .SetProperty(c => c.UpdatedAt, ahora));
        if (descontados == 0) return BadRequest(ApiResponse<string>.Error("Stock insuficiente"));
        var entity = await _db.Consumibles.AsNoTracking().FirstAsync(c => c.Id == id);
        var stockAntes = entity.StockActual + cantidad;

        _db.ConsumosConsumibles.Add(new ConsumoConsumible
        {
            ConsumibleId = id,
            OrdenTrabajoId = request.OrdenTrabajoId,
            ReporteId = request.ReporteId,
            UsuarioId = GetUserId(),
            TipoMovimiento = "consumo",
            Cantidad = request.Cantidad,
            Comentario = request.Comentario
        });

        await _db.SaveChangesAsync();
        await AvisarSiLlegoAlMinimo(entity, stockAntes);
        return Ok(ApiResponse<bool>.Ok(true));
    }

    [HttpGet("alertas")]
    [Authorize(Roles = "SuperUsuario,Administrador,Supervisor,Tecnico")]
    public async Task<IActionResult> Alertas()
    {
        var items = await _db.Consumibles
            .Where(c => c.AlertaActiva || c.StockActual <= c.StockMinimo)
            .OrderBy(c => c.Nombre)
            .Select(c => new ConsumibleDto
            {
                Id = c.Id,
                Codigo = c.Codigo,
                Nombre = c.Nombre,
                Categoria = c.Categoria,
                Unidad = c.Unidad,
                StockActual = c.StockActual,
                StockMinimo = c.StockMinimo,
                StockMaximo = c.StockMaximo,
                AlertaActiva = c.AlertaActiva,
                Activo = c.Activo,
                PropietarioEmpresaId = c.PropietarioEmpresaId,
                Propietario = c.PropietarioEmpresaId == null ? "Continental" : _db.Empresas.Where(e => e.Id == c.PropietarioEmpresaId).Select(e => e.Nombre).FirstOrDefault(),
                Destino = c.Destino
            })
            .ToListAsync();

        return Ok(ApiResponse<IEnumerable<ConsumibleDto>>.Ok(items));
    }
}
