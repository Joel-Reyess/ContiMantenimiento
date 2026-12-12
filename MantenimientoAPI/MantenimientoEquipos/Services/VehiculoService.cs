using MantenimientoEquipos.Utils;
using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Repositories;

namespace MantenimientoEquipos.Services;

public class VehiculoService
{
    private readonly MantenimientoDbContext _db;
    private readonly ITipoVehiculoRepository _tipoVehiculoRepository;
    private readonly VehiculoPrefijoConfigService _prefijoConfigService;
    private readonly VehiculoDocumentoService _documentoService;
    private readonly EliminacionService _eliminacion;

    public VehiculoService(
        MantenimientoDbContext db,
        ITipoVehiculoRepository tipoVehiculoRepository,
        VehiculoPrefijoConfigService prefijoConfigService,
        VehiculoDocumentoService documentoService,
        EliminacionService eliminacion)
    {
        _db = db;
        _tipoVehiculoRepository = tipoVehiculoRepository;
        _prefijoConfigService = prefijoConfigService;
        _documentoService = documentoService;
        _eliminacion = eliminacion;
    }

    public async Task<PaginatedResponse<VehiculoListDto>> GetAllAsync(
        TipoVehiculoEnum? tipo = null, 
        EstadoVehiculoEnum? estado = null, 
        int? areaId = null, 
        UbicacionVehiculoEnum? ubicacion = null,
        List<TipoVehiculoEnum>? tiposPermitidos = null,
        string? busqueda = null,
        int page = 1,
        int pageSize = 10,
        TipoVehiculoEnum? excluirTipo = null,
        string? prefijo = null,
        int? areaLiderElectricos = null,
        string? flujo = null)
    {
        // Los filtros viven en VehiculoFiltros: la exportación a Excel de "lo que estoy viendo" usa los mismos
        var query = VehiculoFiltros.Aplicar(_db,
            _db.Vehiculos.Include(v => v.Area).Include(v => v.Reportes),
            new FiltroVehiculos
            {
                Tipo = tipo,
                Estado = estado,
                AreaId = areaId,
                Ubicacion = ubicacion,
                TiposPermitidos = tiposPermitidos,
                Busqueda = busqueda,
                ExcluirTipo = excluirTipo,
                Prefijo = prefijo,
                AreaLiderElectricos = areaLiderElectricos,
                Flujo = flujo
            });

        var totalItems = await query.CountAsync();
        var totalPages = (int)Math.Ceiling(totalItems / (double)pageSize);

        var vehiculos = await query
            .OrderBy(v => v.Codigo)
            .Skip((page - 1) * pageSize)
            .Take(pageSize)
            .ToListAsync();

        var tiposList = await _tipoVehiculoRepository.GetAllAsync();
        var tiposMap = tiposList.ToDictionary(t => (TipoVehiculoEnum)t.Id, t => t.Nombre);
        var tiposImagenMap = tiposList.ToDictionary(t => (TipoVehiculoEnum)t.Id, t => t.ImagenUrl);

        // Primera foto de cada vehículo de la página (la tarjeta la prefiere sobre la imagen del tipo)
        var idsPagina = vehiculos.Select(v => v.Id).ToList();
        var fotosPagina = await _db.VehiculoDocumentos
            .Where(d => idsPagina.Contains(d.VehiculoId) && d.Tipo == VehiculoDocumentoService.TipoFoto)
            .Select(d => new { d.VehiculoId, d.UrlArchivo, d.CreatedAt, d.Id })
            .ToListAsync();
        var fotoPrincipal = fotosPagina
            .GroupBy(f => f.VehiculoId)
            .ToDictionary(g => g.Key, g => g.OrderBy(f => f.CreatedAt).ThenBy(f => f.Id).First().UrlArchivo);

        var items = vehiculos.Select(v => new VehiculoListDto
        {
            Id = v.Id,
            Codigo = v.Codigo,
            Tipo = v.Tipo,
            TipoNombre = tiposMap.GetValueOrDefault(v.Tipo, v.Tipo.ToString()),
            TipoImagenUrl = tiposImagenMap.GetValueOrDefault(v.Tipo),
            Marca = v.Marca,
            Modelo = v.Modelo,
            Estado = v.Estado,
            EstadoNombre = v.Estado.ToString(),
            Ubicacion = v.Ubicacion,
            UbicacionNombre = v.Ubicacion.ToString(),
            AreaNombre = v.Area != null ? v.Area.Nombre : null,
            UltimoMantenimiento = v.UltimoMantenimiento,
            TotalReportes = v.Reportes.Count,
            FotoUrl = fotoPrincipal.GetValueOrDefault(v.Id),
            NumeroEconomico = v.NumeroEconomico,
            EsElectrico = tiposList.Any(t => t.Id == (int)v.Tipo && t.FlujoMantenimiento == EquiposElectricosService.Electrico)
        }).ToList();

        return new PaginatedResponse<VehiculoListDto>
        {
            Items = items,
            TotalItems = totalItems,
            Page = page,
            PageSize = pageSize,
            TotalPages = totalPages
        };
    }

    public async Task<VehiculoDto?> GetByIdAsync(int id)
    {
        var vehiculo = await _db.Vehiculos
            .Include(v => v.Area)
            .Where(v => v.Id == id)
            .FirstOrDefaultAsync();

        if (vehiculo == null) return null;

        var tipos = (await _tipoVehiculoRepository.GetAllAsync()).ToDictionary(t => (TipoVehiculoEnum)t.Id, t => t.Nombre);

        return new VehiculoDto
        {
            Id = vehiculo.Id,
            Codigo = vehiculo.Codigo,
            Tipo = vehiculo.Tipo,
            TipoNombre = tipos.GetValueOrDefault(vehiculo.Tipo, vehiculo.Tipo.ToString()),
            Marca = vehiculo.Marca,
            Modelo = vehiculo.Modelo,
            NumeroSerie = vehiculo.NumeroSerie,
            Anio = vehiculo.Anio,
            NumeroEconomico = vehiculo.NumeroEconomico,
            Horometro = vehiculo.Horometro,
            FlujoMantenimiento = await _db.TiposVehiculo.Where(t => t.Id == (int)vehiculo.Tipo).Select(t => t.FlujoMantenimiento).FirstOrDefaultAsync(),
            Estado = vehiculo.Estado,
            EstadoNombre = vehiculo.Estado.ToString(),
            Ubicacion = vehiculo.Ubicacion,
            UbicacionNombre = vehiculo.Ubicacion.ToString(),
            AreaId = vehiculo.AreaId,
            AreaNombre = vehiculo.Area != null ? vehiculo.Area.Nombre : null,
            FechaAdquisicion = vehiculo.FechaAdquisicion,
            UltimoMantenimiento = vehiculo.UltimoMantenimiento,
            ProximoMantenimiento = vehiculo.ProximoMantenimiento,
            CapacidadCarga = vehiculo.CapacidadCarga,
            HorasOperacion = vehiculo.HorasOperacion,
            Kilometraje = vehiculo.Kilometraje,
            ImagenUrl = vehiculo.ImagenUrl,
            Notas = vehiculo.Notas,
            DocumentacionDibujos = vehiculo.DocumentacionDibujos,
            DocumentacionEspecificaciones = vehiculo.DocumentacionEspecificaciones,
            ListaMateriales = vehiculo.ListaMateriales,
            RegistroModificaciones = vehiculo.RegistroModificaciones,
            Activo = vehiculo.Activo,
            CreatedAt = DateTime.SpecifyKind(vehiculo.CreatedAt, DateTimeKind.Utc),
            Fotos = await _documentoService.GetFotosAsync(vehiculo.Id)
        };
    }

    /// <summary>
    /// Antes de dar de alta: indica si el código ya existe (con tipo, área y fecha de registro
    /// como referencia) y qué tipo de vehículo le corresponde según los prefijos configurados.
    /// </summary>
    public async Task<ValidarCodigoVehiculoDto> ValidarCodigoAsync(string codigo)
    {
        codigo = (codigo ?? string.Empty).Trim();
        var resultado = new ValidarCodigoVehiculoDto { Codigo = codigo };
        if (codigo.Length == 0) return resultado;

        var tipos = (await _tipoVehiculoRepository.GetAllAsync()).ToDictionary(t => (TipoVehiculoEnum)t.Id, t => t.Nombre);

        var existente = await _db.Vehiculos
            .Include(v => v.Area)
            .FirstOrDefaultAsync(v => v.Codigo == codigo);
        if (existente != null)
        {
            resultado.Existe = true;
            resultado.VehiculoId = existente.Id;
            resultado.TipoNombre = tipos.GetValueOrDefault(existente.Tipo, existente.Tipo.ToString());
            resultado.AreaNombre = existente.Area?.Nombre;
            resultado.FechaRegistro = DateTime.SpecifyKind(existente.CreatedAt, DateTimeKind.Utc);
        }

        var tipoId = await _prefijoConfigService.GetTipoVehiculoIdByCodigoAsync(codigo);
        // PRE-03: cualquier tipo registrado en Tipos de vehículo (también los creados después del catálogo original,
        // con Id mayor a los del enum). Antes se descartaban y los tipos nuevos nunca se autodetectaban.
        if (tipoId.HasValue && tipos.ContainsKey((TipoVehiculoEnum)tipoId.Value))
        {
            resultado.TipoDetectado = (TipoVehiculoEnum)tipoId.Value;
            resultado.TipoDetectadoNombre = tipos.GetValueOrDefault(resultado.TipoDetectado.Value, resultado.TipoDetectado.Value.ToString());
        }

        return resultado;
    }

    public async Task<VehiculoDto?> GetByCodigoAsync(string codigo)
    {
        var vehiculo = await _db.Vehiculos
            .Include(v => v.Area)
            .Where(v => v.Codigo == codigo && v.Activo)
            .FirstOrDefaultAsync();

        if (vehiculo == null) return null;

        var tipos = (await _tipoVehiculoRepository.GetAllAsync()).ToDictionary(t => (TipoVehiculoEnum)t.Id, t => t.Nombre);

        return new VehiculoDto
        {
            Id = vehiculo.Id,
            Codigo = vehiculo.Codigo,
            Tipo = vehiculo.Tipo,
            TipoNombre = tipos.GetValueOrDefault(vehiculo.Tipo, vehiculo.Tipo.ToString()),
            Marca = vehiculo.Marca,
            Modelo = vehiculo.Modelo,
            Estado = vehiculo.Estado,
            EstadoNombre = vehiculo.Estado.ToString(),
            Ubicacion = vehiculo.Ubicacion,
            UbicacionNombre = vehiculo.Ubicacion.ToString(),
            AreaId = vehiculo.AreaId,
            AreaNombre = vehiculo.Area != null ? vehiculo.Area.Nombre : null,
            UltimoMantenimiento = vehiculo.UltimoMantenimiento,
            Activo = vehiculo.Activo
        };
    }

    public async Task<Vehiculo> CreateAsync(VehiculoCreateRequest request, int userId)
    {
        var vehiculo = new Vehiculo
        {
            Codigo = request.Codigo,
            Tipo = request.Tipo ?? throw new ArgumentException("El tipo de vehículo es requerido"),
            Marca = Limpio(request.Marca),
            Modelo = Limpio(request.Modelo),
            NumeroSerie = Limpio(request.NumeroSerie),
            Anio = request.Anio > 0 ? request.Anio : null,
            NumeroEconomico = Limpio(request.NumeroEconomico)?.ToUpperInvariant(),
            Estado = EstadoVehiculoEnum.Operativo,
            AreaId = request.AreaId,
            FechaAdquisicion = request.FechaAdquisicion,
            CapacidadCarga = request.CapacidadCarga,
            Notas = request.Notas,
            DocumentacionDibujos = request.DocumentacionDibujos,
            DocumentacionEspecificaciones = request.DocumentacionEspecificaciones,
            ListaMateriales = request.ListaMateriales,
            RegistroModificaciones = request.RegistroModificaciones,
            CreatedBy = userId,
            CreatedAt = DateTime.UtcNow
        };

        // Equipos eléctricos (EQE-09): primer preventivo = fecha de alta + periodicidad del tipo (el Administrador la ajusta)
        vehiculo.ProximoMantenimiento ??= await PrimerPreventivoAsync((int)vehiculo.Tipo);
        _db.Vehiculos.Add(vehiculo);
        await _db.SaveChangesAsync();
        return vehiculo;
    }

    private static string? Limpio(string? texto) => string.IsNullOrWhiteSpace(texto) ? null : texto.Trim();

    /// <summary>Fecha del primer preventivo de un equipo eléctrico nuevo (hoy + periodicidad del tipo); null si no es eléctrico</summary>
    public async Task<DateTime?> PrimerPreventivoAsync(int tipoId)
    {
        var tipo = await _db.TiposVehiculo.AsNoTracking().Where(t => t.Id == tipoId && t.FlujoMantenimiento == EquiposElectricosService.Electrico)
            .Select(t => new { t.FrecuenciaMantenimientoDias }).FirstOrDefaultAsync();
        if (tipo == null) return null;
        return DateTime.SpecifyKind(Utils.HoraLocal.Ahora.Date.AddDays(tipo.FrecuenciaMantenimientoDias is > 0 ? tipo.FrecuenciaMantenimientoDias.Value : 30), DateTimeKind.Unspecified);
    }

    /// <summary>
    /// EQE-04 (versión final 22-nov): un equipo eléctrico lleva modelo, número de serie, número económico y área
    /// (obligatorios; marca y año son opcionales); número de serie y número económico no se repiten. Recibe los valores finales (lo que quedará guardado).
    /// Null si todo está bien o si el tipo no es eléctrico.
    /// </summary>
    /// <param name="antes">
    /// Al editar: el equipo como está. Uno que ya era eléctrico y se registró antes del flujo eléctrico (sin sus datos
    /// completos) no se bloquea: solo no se puede borrar lo que ya tiene. Altas y cambios a un tipo eléctrico exigen todo.
    /// </param>
    public async Task<string?> ValidarEquipoElectricoAsync(int tipoId, string? marca, string? modelo, string? serie, int? anio,
        string? numeroEconomico, int? areaId, int? excluirId, VehiculoDto? antes = null)
    {
        var electricos = await _db.TiposVehiculo.Where(t => t.FlujoMantenimiento == EquiposElectricosService.Electrico).Select(t => t.Id).ToListAsync();
        if (!electricos.Contains(tipoId)) return null;
        var legado = antes != null && electricos.Contains((int)antes.Tipo) && !DatosElectricosCompletos(antes.Marca, antes.Modelo,
            antes.NumeroSerie, antes.Anio, antes.NumeroEconomico, antes.AreaId);
        var faltan = new List<string>();
        void Revisar(bool falta, bool teniaValor, string nombre) { if (falta && (!legado || teniaValor)) faltan.Add(nombre); }
        Revisar(Limpio(modelo) == null, Limpio(antes?.Modelo) != null, "modelo");
        Revisar(Limpio(serie) == null, Limpio(antes?.NumeroSerie) != null, "número de serie");
        Revisar(Limpio(numeroEconomico) == null, Limpio(antes?.NumeroEconomico) != null, "número económico");
        Revisar(areaId is null or <= 0, antes?.AreaId is > 0, "área");
        if (faltan.Count > 0) return $"Para un equipo eléctrico captura: {string.Join(", ", faltan)}.";
        if (Limpio(numeroEconomico) is { } ecoTexto)
        {
            if (ecoTexto.Length > 30) return "El número económico admite máximo 30 caracteres";
            var eco = ecoTexto.ToUpperInvariant();
            var dupEco = await _db.Vehiculos.Where(v => v.NumeroEconomico == eco && v.Id != (excluirId ?? 0)).Select(v => v.Codigo).FirstOrDefaultAsync();
            if (dupEco != null) return $"El número económico {eco} ya lo tiene el equipo {dupEco}.";
        }
        if (Limpio(serie) is { } s)
        {
            var dupSerie = await _db.Vehiculos.Where(v => v.NumeroSerie == s && v.Id != (excluirId ?? 0)).Select(v => v.Codigo).FirstOrDefaultAsync();
            if (dupSerie != null) return $"El número de serie {s} ya lo tiene el equipo {dupSerie}.";
        }
        return null;
    }

    public static bool DatosElectricosCompletos(string? marca, string? modelo, string? serie, int? anio, string? numeroEconomico, int? areaId) =>
        Limpio(modelo) != null && Limpio(serie) != null && Limpio(numeroEconomico) != null && areaId is > 0;

    /// <summary>Marca, Modelo, Número de serie y Año (datos del equipo de Tuggers y Montacargas). Null si todo está bien.</summary>
    public static string? ValidarDatosEquipo(string? marca, string? modelo, string? numeroSerie, int? anio)
    {
        if ((marca?.Trim().Length ?? 0) > 100) return "La marca admite máximo 100 caracteres";
        if ((modelo?.Trim().Length ?? 0) > 100) return "El modelo admite máximo 100 caracteres";
        if ((numeroSerie?.Trim().Length ?? 0) > 50) return "El número de serie admite máximo 50 caracteres";
        var maximo = DateTime.Now.Year + 1;
        if (anio is > 0 && (anio < 1950 || anio > maximo)) return $"El año debe estar entre 1950 y {maximo}";
        return null;
    }

    public async Task<bool> UpdateAsync(int id, VehiculoUpdateRequest request, int userId)
    {
        var vehiculo = await _db.Vehiculos.FindAsync(id);
        if (vehiculo == null) return false;

        // null = no cambia; "" (o año 0) = lo borra
        if (request.Marca != null) vehiculo.Marca = Limpio(request.Marca);
        if (request.Modelo != null) vehiculo.Modelo = Limpio(request.Modelo);
        if (request.NumeroSerie != null) vehiculo.NumeroSerie = Limpio(request.NumeroSerie);
        if (request.Anio.HasValue) vehiculo.Anio = request.Anio.Value > 0 ? request.Anio.Value : null;
        if (request.NumeroEconomico != null) vehiculo.NumeroEconomico = Limpio(request.NumeroEconomico)?.ToUpperInvariant();
        if (request.Estado.HasValue) vehiculo.Estado = request.Estado.Value;
        // AreaId = 0 quita el área asignada
        if (request.AreaId.HasValue) vehiculo.AreaId = request.AreaId.Value > 0 ? request.AreaId.Value : null;
        if (request.ProximoMantenimiento.HasValue) vehiculo.ProximoMantenimiento = request.ProximoMantenimiento.Value;
        if (request.CapacidadCarga.HasValue) vehiculo.CapacidadCarga = request.CapacidadCarga.Value;
        if (request.HorasOperacion.HasValue) vehiculo.HorasOperacion = request.HorasOperacion.Value;
        if (request.Kilometraje.HasValue) vehiculo.Kilometraje = request.Kilometraje.Value;
        if (request.ImagenUrl != null) vehiculo.ImagenUrl = request.ImagenUrl;
        if (request.Notas != null) vehiculo.Notas = request.Notas;
        if (request.DocumentacionDibujos != null) vehiculo.DocumentacionDibujos = request.DocumentacionDibujos;
        if (request.DocumentacionEspecificaciones != null) vehiculo.DocumentacionEspecificaciones = request.DocumentacionEspecificaciones;
        if (request.ListaMateriales != null) vehiculo.ListaMateriales = request.ListaMateriales;
        if (request.RegistroModificaciones != null) vehiculo.RegistroModificaciones = request.RegistroModificaciones;
        if (request.Activo.HasValue) vehiculo.Activo = request.Activo.Value;
        if (request.Tipo.HasValue) vehiculo.Tipo = request.Tipo.Value;
        if (request.Ubicacion.HasValue) vehiculo.Ubicacion = request.Ubicacion.Value;

        vehiculo.UpdatedAt = DateTime.UtcNow;
        vehiculo.UpdatedBy = userId;

        await _db.SaveChangesAsync();
        return true;
    }

    public async Task<bool> CambiarEstadoAsync(int id, EstadoVehiculoEnum nuevoEstado, int userId)
    {
        var vehiculo = await _db.Vehiculos.FindAsync(id);
        if (vehiculo == null) return false;

        vehiculo.Estado = nuevoEstado;
        vehiculo.UpdatedAt = DateTime.UtcNow;
        vehiculo.UpdatedBy = userId;

        await _db.SaveChangesAsync();
        return true;
    }

    /// <summary>
    /// Elimina definitivamente los vehículos indicados junto con todo su historial
    /// (reportes, órdenes, evidencias, checklist, refacciones, pagos, documentos).
    /// Reportes y órdenes se borran con EliminacionService (mismo criterio que Reportes y Órdenes).
    /// </summary>
    public async Task<EliminarVehiculosResultDto> DeleteManyAsync(List<int> ids, int? usuarioId = null, string? nombreUsuario = null)
    {
        ids = ids.Distinct().ToList();

        var vehiculos = await _db.Vehiculos
            .Where(v => ids.Contains(v.Id))
            .Select(v => new { v.Id, v.Codigo })
            .ToListAsync();
        var vehiculoIds = vehiculos.Select(v => v.Id).ToList();

        if (!vehiculoIds.Any())
            return new EliminarVehiculosResultDto();

        var reportes = await _db.ReportesFalla
            .Where(r => vehiculoIds.Contains(r.VehiculoId))
            .Select(r => new { r.Id, r.Folio, r.VehiculoId })
            .ToListAsync();
        var reporteIds = reportes.Select(r => r.Id).ToList();

        var ordenes = await _db.OrdenesTrabajo
            .Where(o => vehiculoIds.Contains(o.VehiculoId) || (o.ReporteFallaId.HasValue && reporteIds.Contains(o.ReporteFallaId.Value)))
            .Select(o => new { o.Id, o.Folio, o.VehiculoId })
            .ToListAsync();
        var ordenIds = ordenes.Select(o => o.Id).ToList();

        var urlsFotos = await _db.VehiculoDocumentos
            .Where(d => vehiculoIds.Contains(d.VehiculoId) && d.Tipo == VehiculoDocumentoService.TipoFoto)
            .Select(d => d.UrlArchivo)
            .ToListAsync();

        using var tx = await _db.Database.BeginTransactionAsync();

        // Órdenes (incluidas las que vienen de un reporte) y reportes, con todo lo que depende de ellos
        var ordenesEliminadas = await _eliminacion.EliminarOrdenesAsync(ordenIds,
            new ContextoPresupuesto(usuarioId, nombreUsuario, "Se eliminó el vehículo con sus órdenes de trabajo"));
        var (reportesEliminados, _) = await _eliminacion.EliminarReportesAsync(reporteIds);

        await _db.HistorialMantenimiento.Where(h => vehiculoIds.Contains(h.VehiculoId)).ExecuteDeleteAsync();

        // Dependientes directos del vehículo
        await _db.VehiculoDocumentos.Where(d => vehiculoIds.Contains(d.VehiculoId)).ExecuteDeleteAsync();
        await _db.VehiculoChecklistAsignaciones.Where(a => vehiculoIds.Contains(a.VehiculoId)).ExecuteDeleteAsync();
        await _db.SolicitudesCambio.Where(s => vehiculoIds.Contains(s.VehiculoId)).ExecuteDeleteAsync();

        var vehiculosEliminados = await _db.Vehiculos.Where(v => vehiculoIds.Contains(v.Id)).ExecuteDeleteAsync();

        // Bitácora: también deja los folios de reportes y órdenes que se fueron con cada vehículo
        foreach (var v in vehiculos)
        {
            var folios = reportes.Where(r => r.VehiculoId == v.Id).Select(r => r.Folio)
                .Concat(ordenes.Where(o => o.VehiculoId == v.Id).Select(o => o.Folio))
                .ToList();
            _eliminacion.Registrar(usuarioId, nombreUsuario, "Vehiculo", v.Id,
                $"Vehículo {v.Codigo}" + (folios.Count > 0 ? $" con su historial: {string.Join(", ", folios)}" : ""));
        }
        await _db.SaveChangesAsync();

        await tx.CommitAsync();
        await _eliminacion.AvisarReversionesAsync(usuarioId);

        foreach (var url in urlsFotos) _documentoService.EliminarArchivo(url);

        return new EliminarVehiculosResultDto
        {
            VehiculosEliminados = vehiculosEliminados,
            ReportesEliminados = reportesEliminados,
            OrdenesEliminadas = ordenesEliminadas
        };
    }

    /// <summary>Cuántos vehículos cumplen los filtros (y cuáles), antes de eliminarlos por filtro</summary>
    public async Task<VistaPreviaEliminacionVehiculosDto> VistaPreviaPorFiltroAsync(FiltroVehiculos filtro)
    {
        var query = VehiculoFiltros.Aplicar(_db, _db.Vehiculos.AsNoTracking(), filtro);
        return new VistaPreviaEliminacionVehiculosDto
        {
            Total = await query.CountAsync(),
            ConHistorial = await query.CountAsync(v => v.Reportes.Any() || v.OrdenesTrabajo.Any()),
            Codigos = await query.OrderBy(v => v.Codigo).Select(v => v.Codigo).Take(50).ToListAsync()
        };
    }

    public async Task<List<int>> IdsPorFiltroAsync(FiltroVehiculos filtro) =>
        await VehiculoFiltros.Aplicar(_db, _db.Vehiculos.AsNoTracking(), filtro).Select(v => v.Id).ToListAsync();

    public async Task<bool> ExisteCodigoAsync(string codigo, int? excludeId = null)
    {
        var query = _db.Vehiculos.Where(v => v.Codigo == codigo);
        if (excludeId.HasValue)
            query = query.Where(v => v.Id != excludeId.Value);
        return await query.AnyAsync();
    }

    public async Task<bool> CambiarUbicacionAsync(int id, UbicacionVehiculoEnum nuevaUbicacion, int userId)
    {
        var vehiculo = await _db.Vehiculos.FindAsync(id);
        if (vehiculo == null) return false;

        vehiculo.Ubicacion = nuevaUbicacion;
        vehiculo.UpdatedAt = DateTime.UtcNow;
        vehiculo.UpdatedBy = userId;

        await _db.SaveChangesAsync();
        return true;
    }

    public async Task<List<HistorialMantenimientoDto>> GetHistorialAsync(int vehiculoId)
    {
        var ordenes = await _db.OrdenesTrabajo
            .Include(o => o.TecnicoAsignado)
            .Include(o => o.ReporteFalla)
            .Where(o => o.VehiculoId == vehiculoId)
            .Where(o => o.Estado == EstadoOrdenTrabajoEnum.Completada || o.Estado == EstadoOrdenTrabajoEnum.Validada)
            .OrderByDescending(o => o.FechaFinalizacion)
            .Select(o => new HistorialMantenimientoDto
            {
                Id = o.Id,
                OrdenTrabajoId = o.Id,
                FolioOrden = o.Folio,
                TipoMantenimiento = o.TipoMantenimiento,
                Descripcion = o.Descripcion,
                TecnicoNombre = o.TecnicoAsignado != null ? o.TecnicoAsignado.NombreCompleto : "Sin asignar",
                FechaFinalizacion = o.FechaFinalizacion ?? o.UpdatedAt ?? DateTime.MinValue,
                CostoTotal = o.CostoTotal ?? 0,
                Estado = o.Estado.ToString(),
                // Timeline
                FechaReporteFalla = o.ReporteFalla != null ? o.ReporteFalla.FechaReporte : null,
                FechaRecepcion = o.FechaCreacion, // Usualmente coincide con la creación si es correctivo
                FechaChecklistCompletado = o.FechaFinalizacion, // Aproximación
                FechaFirmaAsignacion = o.FechaFirmaAsignacion,
                FechaInicioTrabajo = o.FechaInicio,
                FechaFirmaLider = o.FirmaLiderFecha
            })
            .ToListAsync();

        return ordenes;
    }
}
