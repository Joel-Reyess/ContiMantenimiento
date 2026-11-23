using MantenimientoEquipos.Utils;
using System.Text.RegularExpressions;
using ClosedXML.Excel;
using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;

namespace MantenimientoEquipos.Services;

/// <summary>
/// Exportación a Excel (requerimiento 12.2): una hoja por módulo, o todas juntas en un solo libro.
/// Las fechas se exportan tal como están guardadas, igual que las muestra la aplicación.
/// </summary>
public class ExcelExportService
{
    public const string ContentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    /// <summary>Clave de URL → nombre de la hoja, en el orden del libro "exportar todo"</summary>
    public static readonly IReadOnlyDictionary<string, string> Hojas = new Dictionary<string, string>
    {
        ["vehiculos"] = "Vehículos",
        ["equipos-electricos"] = "Equipos eléctricos",
        ["inventario"] = "Inventario",
        ["movimientos-inventario"] = "Movimientos inventario",
        ["reportes"] = "Reportes de falla",
        ["ordenes"] = "Órdenes de trabajo",
        ["pagos"] = "Pagos",
        ["ordenes-compra"] = "Órdenes de compra",
        ["areas"] = "Áreas",
        ["tipos-vehiculo"] = "Tipos de vehículo",
        ["prefijos"] = "Prefijos",
        ["usuarios"] = "Usuarios"
    };

    private readonly MantenimientoDbContext _db;
    private readonly ILogger<ExcelExportService> _logger;

    public ExcelExportService(MantenimientoDbContext db, ILogger<ExcelExportService> logger)
    {
        _db = db;
        _logger = logger;
    }

    public async Task<byte[]> ExportarAsync(string entidad, List<TipoVehiculoEnum>? tiposPermitidos = null)
    {
        using var wb = new XLWorkbook();
        await AgregarHojaAsync(wb, entidad, tiposPermitidos);
        return Guardar(wb);
    }

    /// <summary>
    /// Libro con todas las hojas y un resumen al inicio. Si una hoja falla (p. ej. una tabla
    /// que no existe en esa base) se anota en el resumen y se siguen exportando las demás.
    /// </summary>
    public async Task<byte[]> ExportarTodoAsync(string? generadoPor)
    {
        using var wb = new XLWorkbook();
        var resumen = wb.Worksheets.Add("Resumen");
        var estado = new List<(string Hoja, string Resultado)>();

        foreach (var (clave, hoja) in Hojas)
        {
            try
            {
                var filas = await AgregarHojaAsync(wb, clave, null);
                estado.Add((hoja, $"{filas} registro(s)"));
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "No se pudo exportar la hoja {Hoja}", hoja);
                estado.Add((hoja, $"No se pudo exportar: {ex.Message}"));
            }
        }

        resumen.Cell(1, 1).Value = "Exportación completa - Sistema de Mantenimiento Continental";
        resumen.Cell(1, 1).Style.Font.SetBold().Font.SetFontSize(14);
        resumen.Cell(2, 1).Value = $"Generado: {HoraLocal.Ahora:dd/MM/yyyy HH:mm}" + (generadoPor != null ? $" por {generadoPor}" : "");
        resumen.Cell(4, 1).Value = "Hoja";
        resumen.Cell(4, 2).Value = "Contenido";
        EstiloEncabezado(resumen.Range(4, 1, 4, 2));
        for (var i = 0; i < estado.Count; i++)
        {
            resumen.Cell(5 + i, 1).Value = estado[i].Hoja;
            resumen.Cell(5 + i, 2).Value = estado[i].Resultado;
        }
        AjustarAnchos(resumen.Columns());
        return Guardar(wb);
    }

    private async Task<int> AgregarHojaAsync(XLWorkbook wb, string entidad, List<TipoVehiculoEnum>? tiposPermitidos)
    {
        if (!Hojas.TryGetValue(entidad, out var hoja))
            throw new ArgumentException($"No existe la exportación '{entidad}'");

        switch (entidad)
        {
            case "equipos-electricos":
                return await EscribirEquiposElectricosAsync(wb, hoja);
            case "vehiculos":
            {
                var query = _db.Vehiculos.AsNoTracking();
                if (tiposPermitidos != null && tiposPermitidos.Count > 0)
                    query = query.Where(v => tiposPermitidos.Contains(v.Tipo));
                return await EscribirVehiculosAsync(wb, hoja, query);
            }
            case "inventario":
            {
                var filas = await _db.Consumibles.AsNoTracking()
                    .OrderBy(c => c.Codigo)
                    .Select(c => new
                    {
                        c.Codigo, c.Nombre, c.Categoria, c.Unidad, c.StockActual, c.StockMinimo, c.StockMaximo,
                        c.CostoUnitario, c.Activo, c.CreatedAt, c.UpdatedAt
                    })
                    .ToListAsync();
                // Los primeros 8 encabezados coinciden con la plantilla de importación
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Código", "Nombre", "Categoría", "Unidad", "Stock actual", "Stock mínimo", "Stock máximo", "Costo unitario",
                            "Valor en inventario", "Bajo mínimo", "Activo", "Fecha de registro", "Última actualización" },
                    c => new object?[] { c.Codigo, c.Nombre, c.Categoria, c.Unidad, c.StockActual, c.StockMinimo, c.StockMaximo,
                            c.CostoUnitario, c.StockActual * c.CostoUnitario, c.StockActual <= c.StockMinimo, c.Activo,
                            c.CreatedAt, c.UpdatedAt });
            }
            case "movimientos-inventario":
            {
                var filas = await _db.ConsumosConsumibles.AsNoTracking()
                    .OrderByDescending(m => m.Fecha)
                    .Select(m => new
                    {
                        m.Fecha, m.Consumible.Codigo, m.Consumible.Nombre, m.TipoMovimiento, m.Cantidad,
                        Orden = m.OrdenTrabajo != null ? m.OrdenTrabajo.Folio : null,
                        Reporte = m.Reporte != null ? m.Reporte.Folio : null,
                        Usuario = m.Usuario != null ? m.Usuario.NombreCompleto : null,
                        m.Comentario
                    })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Fecha", "Código", "Consumible", "Movimiento", "Cantidad", "Orden de trabajo", "Reporte", "Usuario", "Comentario" },
                    m => new object?[] { m.Fecha, m.Codigo, m.Nombre, m.TipoMovimiento, m.Cantidad, m.Orden, m.Reporte, m.Usuario, m.Comentario });
            }
            case "reportes":
            {
                var filas = await _db.ReportesFalla.AsNoTracking()
                    .OrderByDescending(r => r.FechaReporte)
                    .Select(r => new
                    {
                        r.Folio, r.FechaReporte, Vehiculo = r.Vehiculo.Codigo,
                        Categoria = r.CategoriaFalla != null ? r.CategoriaFalla.Nombre : null,
                        r.Prioridad, r.TipoMantenimiento, r.Descripcion, r.Ubicacion, r.PuedeOperar, r.TieneOrdenTrabajo,
                        ReportadoPor = r.ReportadoPor.NombreCompleto
                    })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Folio", "Fecha", "Vehículo", "Categoría", "Prioridad", "Tipo de mantenimiento", "Descripción",
                            "Ubicación", "Puede operar", "Tiene orden de trabajo", "Reportado por" },
                    r => new object?[] { r.Folio, r.FechaReporte, r.Vehiculo, r.Categoria, Humanizar(r.Prioridad), r.TipoMantenimiento,
                            r.Descripcion, r.Ubicacion, r.PuedeOperar, r.TieneOrdenTrabajo, r.ReportadoPor });
            }
            case "ordenes":
            {
                var filas = await _db.OrdenesTrabajo.AsNoTracking()
                    .OrderByDescending(o => o.FechaCreacion)
                    .Select(o => new
                    {
                        o.Folio, Vehiculo = o.Vehiculo.Codigo, Reporte = o.ReporteFalla != null ? o.ReporteFalla.Folio : null,
                        o.TipoMantenimiento, o.Estado, o.Prioridad,
                        Tecnico = o.TecnicoAsignado != null ? o.TecnicoAsignado.NombreCompleto : null,
                        CreadoPor = o.CreadoPor.NombreCompleto,
                        o.FechaCreacion, o.FechaInicio, o.FechaFinalizacion, o.FechaValidacion,
                        o.HorasTrabajadas, o.CostoTotal, o.Descripcion, o.Diagnostico, o.TrabajoRealizado
                    })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Folio", "Vehículo", "Reporte", "Tipo de mantenimiento", "Estado", "Prioridad", "Técnico", "Creada por",
                            "Fecha de creación", "Fecha de inicio", "Fecha de finalización", "Fecha de validación",
                            "Horas trabajadas", "Costo total", "Descripción", "Diagnóstico", "Trabajo realizado" },
                    o => new object?[] { o.Folio, o.Vehiculo, o.Reporte, o.TipoMantenimiento, Humanizar(o.Estado), Humanizar(o.Prioridad),
                            o.Tecnico, o.CreadoPor, o.FechaCreacion, o.FechaInicio, o.FechaFinalizacion, o.FechaValidacion,
                            o.HorasTrabajadas, o.CostoTotal, o.Descripcion, o.Diagnostico, o.TrabajoRealizado });
            }
            case "pagos":
            {
                var filas = await _db.RegistrosPago.AsNoTracking()
                    .OrderByDescending(p => p.FechaRegistro)
                    .Select(p => new
                    {
                        Orden = p.OrdenTrabajo.Folio, Tecnico = p.Tecnico.NombreCompleto, Empresa = p.Empresa != null ? p.Empresa.Nombre : null,
                        p.HorasTrabajadas, p.TarifaHora,
                        p.CostoManoObra, p.CostoRefacciones, p.OtrosCostos, p.MontoTotal, p.Estado, p.NumeroFactura,
                        OrdenCompra = p.OrdenCompra != null ? p.OrdenCompra.Folio : null,
                        p.FechaRegistro, p.FechaAprobacion, p.FechaPago, p.Notas
                    })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Orden de trabajo", "Técnico", "Empresa", "Horas", "Tarifa por hora", "Mano de obra", "Refacciones", "Otros costos",
                            "Total", "Estado", "Factura", "Orden de compra", "Fecha de registro", "Fecha de aprobación", "Fecha de pago", "Notas" },
                    p => new object?[] { p.Orden, p.Tecnico, p.Empresa, p.HorasTrabajadas, p.TarifaHora, p.CostoManoObra, p.CostoRefacciones,
                            p.OtrosCostos, p.MontoTotal, Humanizar(p.Estado), p.NumeroFactura, p.OrdenCompra, p.FechaRegistro,
                            p.FechaAprobacion, p.FechaPago, p.Notas });
            }
            case "ordenes-compra":
            {
                var filas = await _db.OrdenesCompra.AsNoTracking()
                    .OrderByDescending(o => o.FechaRegistro)
                    .Select(o => new { o.Folio, Proveedor = o.Proveedor.NombreCompleto, o.FechaRegistro, o.Estado, o.Total, o.NumeroExterno, Pagos = o.Pagos.Count })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Folio", "Proveedor", "Fecha de registro", "Estado", "Total", "Número externo", "Pagos asociados" },
                    o => new object?[] { o.Folio, o.Proveedor, o.FechaRegistro, o.Estado, o.Total, o.NumeroExterno, o.Pagos });
            }
            case "areas":
            {
                // Solo las áreas en uso y sin columna Activa ("Desactivar" solo existe para usuarios)
                var filas = await _db.Areas.AsNoTracking()
                    .Where(a => a.Activa)
                    .OrderBy(a => a.Nombre)
                    .Select(a => new
                    {
                        a.Nombre, a.Codigo, a.Descripcion, Supervisor = a.Supervisor != null ? a.Supervisor.NombreCompleto : null,
                        Vehiculos = a.Vehiculos.Count
                    })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Nombre", "Código", "Descripción", "Supervisor", "Vehículos" },
                    a => new object?[] { a.Nombre, a.Codigo, a.Descripcion, a.Supervisor, a.Vehiculos });
            }
            case "tipos-vehiculo":
            {
                var conteo = await _db.Vehiculos.AsNoTracking()
                    .GroupBy(v => v.Tipo).Select(g => new { Tipo = g.Key, Total = g.Count() })
                    .ToDictionaryAsync(g => (int)g.Tipo, g => g.Total);
                var filas = await _db.TiposVehiculo.AsNoTracking()
                    .OrderBy(t => t.Id)
                    .Select(t => new
                    {
                        t.Id, t.Nombre, t.Descripcion, t.FrecuenciaPreventivoMeses, t.FrecuenciaMantenimientoDias,
                        t.MaxInWorkshop, t.ProgramadosPorSemana, t.Activo
                    })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Nombre", "Descripción", "Frecuencia preventivo (meses)", "Frecuencia mantenimiento (días)",
                            "Máximo en taller", "Programados por semana", "Activo", "Vehículos" },
                    t => new object?[] { t.Nombre, t.Descripcion, t.FrecuenciaPreventivoMeses, t.FrecuenciaMantenimientoDias,
                            t.MaxInWorkshop, t.ProgramadosPorSemana, t.Activo, conteo.GetValueOrDefault(t.Id) });
            }
            case "prefijos":
            {
                var tipos = await NombresTiposAsync();
                // Solo los prefijos en uso, como en la pantalla (14.2: sin Activo/Inactivo)
                var filas = await _db.VehiculoPrefijoConfigs.AsNoTracking()
                    .Where(p => p.Activo)
                    .OrderBy(p => p.PrefijoCodigo)
                    .Select(p => new { p.PrefijoCodigo, p.TipoVehiculoId, p.Descripcion })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Prefijo", "Tipo de vehículo", "Descripción" },
                    p => new object?[] { p.PrefijoCodigo, tipos.GetValueOrDefault(p.TipoVehiculoId, p.TipoVehiculoId.ToString()), p.Descripcion });
            }
            case "usuarios":
            {
                // Nunca se exportan contraseñas ni sus hashes
                var filas = await _db.Users.AsNoTracking()
                    .OrderBy(u => u.NombreCompleto)
                    .Select(u => new
                    {
                        u.Username, u.NombreCompleto, u.NumeroEmpleado, u.Email, u.Telefono,
                        Roles = u.Roles.Select(r => r.Nombre).ToList(),
                        Area = u.Area != null ? u.Area.Nombre : null,
                        u.Status, u.TipoTecnico, EmpresaExterna = u.Empresa != null ? u.Empresa.Nombre : u.EmpresaExterna, u.UltimoInicioSesion, u.CreatedAt
                    })
                    .ToListAsync();
                return EscribirHoja(wb, hoja, filas,
                    new[] { "Usuario", "Nombre", "Número de empleado", "Correo", "Teléfono", "Roles", "Área", "Estado",
                            "Tipo de técnico", "Empresa externa", "Último inicio de sesión", "Fecha de registro" },
                    u => new object?[] { u.Username, u.NombreCompleto, u.NumeroEmpleado, u.Email, u.Telefono, string.Join(", ", u.Roles),
                            u.Area, Humanizar(u.Status), u.TipoTecnico.HasValue ? Humanizar(u.TipoTecnico.Value) : null,
                            u.EmpresaExterna, u.UltimoInicioSesion, u.CreatedAt });
            }
            default:
                throw new ArgumentException($"No existe la exportación '{entidad}'");
        }
    }

    /// <summary>Hoja de vehículos a partir de cualquier consulta (toda la flota o la filtrada)</summary>
    private async Task<int> EscribirVehiculosAsync(XLWorkbook wb, string hoja, IQueryable<Vehiculo> query)
    {
        var tipos = await NombresTiposAsync();
        var filas = await query
            .OrderBy(v => v.Codigo)
            .Select(v => new
            {
                v.Codigo, v.Tipo, Area = v.Area != null ? v.Area.Nombre : null, v.Estado, v.Ubicacion,
                v.Marca, v.Modelo, v.NumeroSerie, v.Anio, v.NumeroEconomico, v.UltimoMantenimiento, v.ProximoMantenimiento,
                Reportes = v.Reportes.Count,
                Fotos = _db.VehiculoDocumentos.Count(d => d.VehiculoId == v.Id && d.Tipo == VehiculoDocumentoService.TipoFoto),
                v.Notas, v.CreatedAt, v.Activo
            })
            .ToListAsync();
        // Los encabezados Código/Tipo/Área/Marca/Modelo/Notas coinciden con la plantilla de importación
        return EscribirHoja(wb, hoja, filas,
            new[] { "Código", "Tipo", "Área", "Estado", "Ubicación", "Marca", "Modelo", "Número de serie", "Año", "Número económico",
                    "Último mantenimiento", "Próximo mantenimiento", "Reportes", "Fotos", "Notas", "Fecha de registro", "Activo" },
            v => new object?[] { v.Codigo, tipos.GetValueOrDefault((int)v.Tipo, v.Tipo.ToString()), v.Area, Humanizar(v.Estado),
                    Humanizar(v.Ubicacion), v.Marca, v.Modelo, v.NumeroSerie, v.Anio, v.NumeroEconomico, v.UltimoMantenimiento,
                    v.ProximoMantenimiento, v.Reportes, v.Fotos, v.Notas, v.CreatedAt, v.Activo });
    }

    /// <summary>
    /// Plantilla propia de los equipos eléctricos (versión final 22-nov): mismas columnas que su plantilla de
    /// importación, con la fecha del último preventivo y el horómetro (informativo), para poder volver a importarla.
    /// </summary>
    private async Task<int> EscribirEquiposElectricosAsync(XLWorkbook wb, string hoja)
    {
        var tipos = await NombresTiposAsync();
        var electricos = await _db.TiposVehiculo.AsNoTracking().Where(t => t.FlujoMantenimiento == EquiposElectricosService.Electrico).Select(t => t.Id).ToListAsync();
        var filas = await _db.Vehiculos.AsNoTracking()
            .Where(v => electricos.Contains((int)v.Tipo))
            .OrderBy(v => v.Codigo)
            .Select(v => new
            {
                v.Codigo, v.Tipo, v.NumeroEconomico, v.Modelo, v.NumeroSerie, Area = v.Area != null ? v.Area.Nombre : null, v.Marca, v.Anio,
                UltimoPorOrden = _db.OrdenesTrabajo.Where(o => o.VehiculoId == v.Id && o.Flujo == EquiposElectricosService.Electrico
                        && o.TipoMantenimiento == "Preventivo" && o.FechaValidacion != null).Max(o => o.FechaValidacion),
                v.FechaUltimoPreventivo, v.Horometro, v.ProximoMantenimiento, v.Notas
            })
            .ToListAsync();
        return EscribirHoja(wb, hoja, filas,
            new[] { "Código", "Tipo", "Número económico", "Modelo", "Número de serie", "Área", "Marca", "Año",
                    "Fecha del último preventivo", "Horómetro", "Próximo preventivo", "Notas" },
            v => new object?[] { v.Codigo, tipos.GetValueOrDefault((int)v.Tipo, v.Tipo.ToString()), v.NumeroEconomico, v.Modelo, v.NumeroSerie,
                    v.Area, v.Marca, v.Anio,
                    v.UltimoPorOrden.HasValue && (v.FechaUltimoPreventivo == null || HoraLocal.DeUtc(v.UltimoPorOrden.Value).Date > v.FechaUltimoPreventivo)
                        ? HoraLocal.DeUtc(v.UltimoPorOrden.Value).Date : v.FechaUltimoPreventivo,
                    v.Horometro, v.ProximoMantenimiento, v.Notas });
    }

    /// <summary>
    /// La flota con los mismos filtros de la pantalla ("lo que estoy viendo"). La hoja "Vehículos" es igual
    /// a la de la exportación normal (se puede volver a importar) y la hoja "Filtros" dice qué se aplicó.
    /// </summary>
    public async Task<(byte[] Archivo, int Vehiculos)> ExportarFlotaFiltradaAsync(FiltroVehiculos filtro, string? generadoPor)
    {
        using var wb = new XLWorkbook();
        var query = VehiculoFiltros.Aplicar(_db, _db.Vehiculos.AsNoTracking(), filtro);
        var total = await EscribirVehiculosAsync(wb, Hojas["vehiculos"], query);

        var tipos = await NombresTiposAsync();
        string NombreTipo(TipoVehiculoEnum t) => tipos.GetValueOrDefault((int)t, t.ToString());
        var area = filtro.AreaId.HasValue
            ? await _db.Areas.AsNoTracking().Where(a => a.Id == filtro.AreaId.Value).Select(a => a.Nombre).FirstOrDefaultAsync()
            : null;

        var tipoTexto = filtro.Tipo.HasValue
            ? NombreTipo(filtro.Tipo.Value)
            : filtro.ExcluirTipo.HasValue ? $"Todos excepto {NombreTipo(filtro.ExcluirTipo.Value)}" : "Todos";
        var filtros = new List<(string Filtro, string Valor)>
        {
            ("Búsqueda", string.IsNullOrWhiteSpace(filtro.Busqueda) ? "(sin búsqueda)" : filtro.Busqueda.Trim()),
            ("Tipo", tipoTexto),
            ("Área", filtro.AreaId.HasValue ? area ?? $"#{filtro.AreaId}" : "Todas"),
            ("Prefijo", string.IsNullOrWhiteSpace(filtro.Prefijo) ? "Todos" : filtro.Prefijo.Trim()),
            ("Vehículos", filtro.SoloActivos ? "Solo activos (como en la pantalla)" : "Activos e inactivos")
        };
        if (filtro.TiposPermitidos is { Count: > 0 })
            filtros.Add(("Tipos asignados al usuario", string.Join(", ", filtro.TiposPermitidos.Select(NombreTipo))));
        filtros.Add(("Vehículos exportados", total.ToString()));

        var ws = wb.Worksheets.Add("Filtros");
        ws.Cell(1, 1).Value = "Flota filtrada - Sistema de Mantenimiento Continental";
        ws.Cell(1, 1).Style.Font.SetBold().Font.SetFontSize(14);
        ws.Cell(2, 1).Value = $"Generado: {HoraLocal.Ahora:dd/MM/yyyy HH:mm}" + (generadoPor != null ? $" por {generadoPor}" : "");
        ws.Cell(4, 1).Value = "Filtro";
        ws.Cell(4, 2).Value = "Valor";
        EstiloEncabezado(ws.Range(4, 1, 4, 2));
        for (var r = 0; r < filtros.Count; r++)
        {
            ws.Cell(5 + r, 1).Value = filtros[r].Filtro;
            ws.Cell(5 + r, 2).Value = filtros[r].Valor;
        }
        AjustarAnchos(ws.Columns());

        return (Guardar(wb), total);
    }

    private async Task<Dictionary<int, string>> NombresTiposAsync() =>
        await _db.TiposVehiculo.AsNoTracking().Select(t => new { t.Id, t.Nombre }).ToDictionaryAsync(t => t.Id, t => t.Nombre);

    /// <summary>Escribe encabezados + filas, con formato de fecha/moneda, filtros y encabezado fijo.</summary>
    private static int EscribirHoja<T>(XLWorkbook wb, string nombre, IReadOnlyList<T> filas, string[] titulos, Func<T, object?[]> valores)
    {
        var ws = wb.Worksheets.Add(nombre);
        for (var c = 0; c < titulos.Length; c++) ws.Cell(1, c + 1).Value = titulos[c];

        for (var r = 0; r < filas.Count; r++)
        {
            var fila = valores(filas[r]);
            for (var c = 0; c < fila.Length; c++)
            {
                var cell = ws.Cell(r + 2, c + 1);
                switch (fila[c])
                {
                    case null:
                        break;
                    case bool b:
                        cell.Value = b ? "Sí" : "No";
                        break;
                    case DateTime d:
                        // GEN-07: la base guarda UTC; el archivo va en la hora de la operación
                        d = HoraLocal.DeUtc(d);
                        cell.Value = d;
                        cell.Style.DateFormat.Format = d.TimeOfDay == TimeSpan.Zero ? "dd/mm/yyyy" : "dd/mm/yyyy hh:mm";
                        break;
                    case decimal m:
                        cell.Value = m;
                        cell.Style.NumberFormat.Format = "#,##0.00";
                        break;
                    case string s:
                        // Como texto, para que códigos numéricos largos no se vuelvan notación científica.
                        // Sin caracteres de control (el archivo quedaba corrupto o no se generaba)
                        cell.Value = TextoExcel(s);
                        break;
                    case var otro:
                        cell.Value = XLCellValue.FromObject(otro);
                        break;
                }
            }
        }

        EstiloEncabezado(ws.Range(1, 1, 1, titulos.Length));
        ws.SheetView.FreezeRows(1);
        ws.Range(1, 1, Math.Max(1, filas.Count + 1), titulos.Length).SetAutoFilter();
        AjustarAnchos(ws.Columns(1, titulos.Length), 1, Math.Min(filas.Count + 1, 500));
        foreach (var col in ws.Columns(1, titulos.Length))
            if (col.Width > 60) col.Width = 60;
        return filas.Count;
    }

    /// <summary>
    /// Texto que Excel acepta: sin caracteres de control (salvo tabulador y saltos de línea), sin mitades de
    /// emoji sueltas y con el máximo de 32,767 caracteres por celda. Datos capturados desde el celular o pegados de
    /// otros sistemas los traían y la descarga fallaba.
    /// </summary>
    internal static string TextoExcel(string s)
    {
        if (s.Length == 0) return s;
        var sb = new System.Text.StringBuilder(s.Length);
        for (var i = 0; i < s.Length; i++)
        {
            var ch = s[i];
            if (char.IsHighSurrogate(ch))
            {
                if (i + 1 < s.Length && char.IsLowSurrogate(s[i + 1])) { sb.Append(ch).Append(s[i + 1]); i++; }
                continue;
            }
            if (char.IsLowSurrogate(ch)) continue;
            if (ch < 0x20 && ch != '\t' && ch != '\n' && ch != '\r') continue;
            if (ch == '\uFFFE' || ch == '\uFFFF') continue;
            sb.Append(ch);
        }
        return sb.Length > 32767 ? sb.ToString(0, 32767) : sb.ToString();
    }

    /// <summary>
    /// Ancho de columnas según el contenido. Si el servidor no puede medir el texto (sin fuentes instaladas para el
    /// usuario del sitio en IIS), se usa un ancho fijo en lugar de que falle toda la descarga.
    /// </summary>
    internal static void AjustarAnchos(IXLColumns columnas, int? desdeFila = null, int? hastaFila = null)
    {
        try
        {
            if (desdeFila.HasValue && hastaFila.HasValue) columnas.AdjustToContents(desdeFila.Value, hastaFila.Value);
            else columnas.AdjustToContents();
        }
        catch (Exception)
        {
            foreach (var col in columnas) col.Width = 22;
        }
    }

    internal static void EstiloEncabezado(IXLRange rango)
    {
        rango.Style.Font.SetBold();
        rango.Style.Font.SetFontColor(XLColor.White);
        rango.Style.Fill.SetBackgroundColor(XLColor.FromHtml("#E97300"));
    }

    private static byte[] Guardar(XLWorkbook wb)
    {
        using var ms = new MemoryStream();
        wb.SaveAs(ms);
        return ms.ToArray();
    }

    /// <summary>"EnReparacion" → "En Reparacion"</summary>
    internal static string Humanizar(Enum valor) => Regex.Replace(valor.ToString(), "(?<=[a-z])(?=[A-Z])", " ");
}
