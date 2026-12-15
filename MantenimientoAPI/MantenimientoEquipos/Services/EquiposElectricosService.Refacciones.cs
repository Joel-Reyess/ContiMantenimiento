using Microsoft.EntityFrameworkCore;
using MantenimientoEquipos.DTOs;
using MantenimientoEquipos.Models;
using MantenimientoEquipos.Models.Enums;

namespace MantenimientoEquipos.Services;

// Versión 2 (04-dic, EQE-25, EQE-26): refacciones en correctivos (cotización › orden de compra › pieza recibida con
// factura › entrada a inventario reservada para la orden) y evidencia fotográfica del antes / después.
public partial class EquiposElectricosService
{
    public const string MomentoAntes = "Antes";
    public const string MomentoDespues = "Despues";
    private const int MaxFotosPorMomento = 3;
    private static readonly string[] ExtensionesFoto = { ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif" };
    private const long MaxBytesFoto = 15 * 1024 * 1024;
    private static readonly string[] ExtensionesDocOrden = { ".pdf", ".jpg", ".jpeg", ".png", ".webp", ".xlsx", ".xls", ".docx", ".doc", ".xml" };
    private const long MaxBytesDocOrden = 15 * 1024 * 1024;

    private string CarpetaUploads(params string[] partes) =>
        Path.Combine(new[] { _env.WebRootPath ?? Path.Combine(_env.ContentRootPath, "wwwroot"), "uploads" }.Concat(partes).ToArray());

    // ===================== Evidencia fotográfica =====================

    /// <summary>
    /// Sube una foto del antes o del después (cámara o galería). Hasta 3 por momento de cada falla o actividad. Se ligan:
    /// a una falla del diagnóstico, a una actividad del checklist, o (fotos del antes de la inspección previa) quedan
    /// sueltas y se ligan al guardar la falla. No se modifican ni se borran; registran usuario, fecha y hora.
    /// </summary>
    public async Task<FotoEvidenciaDto> SubirEvidenciaAsync(int ordenId, IFormFile? foto, string? momento, int? fallaId, int? resultadoId, UsuarioFlujo u)
    {
        if (foto == null || foto.Length == 0) throw new FlujoException("Elige o toma la foto.", 400, "FotoObligatoria");
        var ext = Path.GetExtension(foto.FileName).ToLowerInvariant();
        if (!ExtensionesFoto.Contains(ext) && !(foto.ContentType?.StartsWith("image/") ?? false))
            throw new FlujoException("La evidencia debe ser una foto (JPG, PNG, WEBP o HEIC).", 400);
        if (foto.Length > MaxBytesFoto) throw new FlujoException("La foto pasa de 15 MB.", 400);
        var m = (Limpio(momento) ?? "").ToLowerInvariant() switch
        {
            "antes" => MomentoAntes,
            "despues" or "después" => MomentoDespues,
            _ => throw new FlujoException("Indica si la foto es del antes o del después.", 400)
        };
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.FechaIngresoTaller == null || o.FechaAprobacionEntrega != null)
            throw new FlujoException("Las fotos se suben mientras el equipo está en el taller.");
        if (fallaId.HasValue && resultadoId.HasValue) throw new FlujoException("La foto va con una falla o con una actividad, no con las dos.", 400);

        if (fallaId.HasValue)
        {
            if (!await _db.DiagnosticoFallas.AnyAsync(x => x.Id == fallaId && x.OrdenTrabajoId == o.Id)) throw new FlujoException("Falla no encontrada en esta orden.", 404);
            if (m == MomentoDespues && !EnReparacion(o))
                throw new FlujoException(o.Estado == EstadoOrdenTrabajoEnum.EsperandoRefacciones ? MensajeNoReparacion(o) : "La foto del después se sube durante la reparación.");
        }
        else if (resultadoId.HasValue)
        {
            if (o.TipoMantenimiento != "Preventivo" && o.FechaReclasificacion == null) throw new FlujoException("Esta orden no tiene checklist preventivo.", 400);
            if (!await _db.PreventivoResultados.AnyAsync(x => x.Id == resultadoId && x.OrdenTrabajoId == o.Id)) throw new FlujoException("Actividad no encontrada en esta orden.", 404);
            if (o.Estado != EstadoOrdenTrabajoEnum.EnProceso || o.TipoMantenimiento != "Preventivo")
                throw new FlujoException("Las fotos del checklist se suben mientras el preventivo está en proceso.");
        }
        else
        {
            // Foto del antes para una falla que aún no se guarda (inspección previa o falla nueva en reparación)
            if (m != MomentoAntes) throw new FlujoException("La foto del después va con la falla resuelta.", 400);
            if (o.TipoMantenimiento == "Preventivo" || !(o.FechaInspeccionPrevia == null || EnReparacion(o)))
                throw new FlujoException("Las fotos del antes se toman en la inspección previa o al registrar una falla en reparación.");
            if (await _db.EvidenciasFotograficas.CountAsync(x => x.OrdenTrabajoId == o.Id && x.Momento != null && x.DiagnosticoFallaId == null && x.PreventivoResultadoId == null) >= 30)
                throw new FlujoException("Hay demasiadas fotos sin asignar en esta orden: guarda las fallas antes de subir más.", 409);
        }
        if (fallaId.HasValue || resultadoId.HasValue)
        {
            var ya = await _db.EvidenciasFotograficas.CountAsync(x => x.OrdenTrabajoId == o.Id && x.Momento == m
                && (fallaId.HasValue ? x.DiagnosticoFallaId == fallaId : x.PreventivoResultadoId == resultadoId));
            if (ya >= MaxFotosPorMomento) throw new FlujoException($"Ya hay {MaxFotosPorMomento} fotos del {(m == MomentoAntes ? "antes" : "después")}: es el máximo.", 409, "MaximoFotos");
        }

        var carpeta = CarpetaUploads("evidencias", $"ot-{o.Id}");
        Directory.CreateDirectory(carpeta);
        var nombre = $"{Guid.NewGuid():N}{(ExtensionesFoto.Contains(ext) ? ext : ".jpg")}";
        await using (var fs = File.Create(Path.Combine(carpeta, nombre)))
            await foto.CopyToAsync(fs);
        var ev = new EvidenciaFotografica
        {
            OrdenTrabajoId = o.Id, UrlImagen = $"/uploads/evidencias/ot-{o.Id}/{nombre}", NombreArchivo = Recortar(Path.GetFileName(foto.FileName), 200),
            TipoEvidencia = m == MomentoAntes ? "antes" : "despues", Momento = m, DiagnosticoFallaId = fallaId, PreventivoResultadoId = resultadoId,
            FechaCaptura = DateTime.UtcNow, SubidoPorId = u.Id, SubidoPorNombre = Recortar(u.Nombre, 150)
        };
        _db.EvidenciasFotograficas.Add(ev);
        await _db.SaveChangesAsync();
        return new FotoEvidenciaDto
        {
            Id = ev.Id, Url = ev.UrlImagen, Momento = m, DiagnosticoFallaId = fallaId, PreventivoResultadoId = resultadoId, SubidoPor = ev.SubidoPorNombre, Fecha = ev.FechaCaptura
        };
    }

    /// <summary>Fotos del antes (de 1 a 3) ya subidas para una falla nueva: de esta orden y sin asignar</summary>
    private async Task<List<EvidenciaFotografica>> FotosAntesSueltasAsync(OrdenTrabajo o, List<int>? ids, string etiqueta)
    {
        var lista = (ids ?? new List<int>()).Distinct().ToList();
        if (lista.Count == 0) throw new FlujoException($"Sube al menos una foto del antes de {etiqueta}.", 400, "FotoAntesObligatoria");
        if (lista.Count > MaxFotosPorMomento) throw new FlujoException($"Máximo {MaxFotosPorMomento} fotos del antes por falla.", 400);
        var fotos = await _db.EvidenciasFotograficas
            .Where(x => lista.Contains(x.Id) && x.OrdenTrabajoId == o.Id && x.Momento == MomentoAntes && x.DiagnosticoFallaId == null && x.PreventivoResultadoId == null)
            .ToListAsync();
        if (fotos.Count != lista.Count) throw new FlujoException("Una de las fotos del antes no es de esta orden o ya está asignada a otra falla.", 400);
        return fotos;
    }

    // ===================== Refacciones =====================

    private async Task<(OrdenTrabajo O, RefaccionOrden R)> CargarRefaccionAsync(int ordenId, int refaccionId)
    {
        var o = await CargarAsync(ordenId);
        var r = await _db.RefaccionesOrden.FirstOrDefaultAsync(x => x.Id == refaccionId && x.OrdenTrabajoId == o.Id)
                ?? throw new FlujoException("Refacción no encontrada en esta orden.", 404);
        return (o, r);
    }

    private async Task<DocumentoOrden> GuardarDocumentoOrdenAsync(OrdenTrabajo o, RefaccionOrden r, string tipo, IFormFile? archivo, UsuarioFlujo u, string nombreDoc)
    {
        if (archivo == null || archivo.Length == 0) throw new FlujoException($"Adjunta {nombreDoc}.", 400, "DocumentoObligatorio");
        var ext = Path.GetExtension(archivo.FileName).ToLowerInvariant();
        if (!ExtensionesDocOrden.Contains(ext)) throw new FlujoException($"{archivo.FileName}: se aceptan PDF, imagen, Excel, Word o XML.", 400);
        if (archivo.Length > MaxBytesDocOrden) throw new FlujoException($"{archivo.FileName} pasa de 15 MB.", 400);
        var carpeta = CarpetaUploads("ordenes", o.Id.ToString(), "documentos");
        Directory.CreateDirectory(carpeta);
        var nombre = $"{Guid.NewGuid():N}{ext}";
        await using (var fs = File.Create(Path.Combine(carpeta, nombre)))
            await archivo.CopyToAsync(fs);
        var d = new DocumentoOrden
        {
            OrdenTrabajoId = o.Id, RefaccionOrdenId = r.Id, Tipo = tipo, Url = $"/uploads/ordenes/{o.Id}/documentos/{nombre}",
            NombreArchivo = Recortar(Path.GetFileName(archivo.FileName), 200)!, TipoContenido = Recortar(archivo.ContentType, 100), Tamano = archivo.Length,
            SubidoPorId = u.Id, SubidoPorNombre = Recortar(u.Nombre, 150), Fecha = DateTime.UtcNow
        };
        _db.DocumentosOrden.Add(d);
        return d;
    }

    /// <summary>Sale de En espera de refacción cuando todas las piezas solicitadas entraron a inventario (o se cancelaron)</summary>
    private async Task<bool> ReanudarSiCorrespondeAsync(OrdenTrabajo o, UsuarioFlujo u)
    {
        if (o.Estado != EstadoOrdenTrabajoEnum.EsperandoRefacciones) return false;
        await _db.SaveChangesAsync(); // el cambio de la refacción actual tiene que verse en la consulta
        var pendientes = await _db.RefaccionesOrden.AnyAsync(x => x.OrdenTrabajoId == o.Id && x.Estado != EstadoRefaccion.EnInventario && x.Estado != EstadoRefaccion.Cancelada);
        if (pendientes) return false;
        o.Estado = EstadoOrdenTrabajoEnum.EnProceso;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REPARACION", "Reanudada", u, "Las piezas solicitadas ya están en inventario: la reparación continúa");
        return true;
    }

    /// <summary>En reparación, el técnico solicita una pieza (pieza, cantidad y motivo): la orden pasa a En espera de refacción</summary>
    public async Task<ResultadoFlujoDto> SolicitarRefaccionAsync(int ordenId, SolicitarRefaccionRequest req, UsuarioFlujo u)
    {
        var o = await CargarAsync(ordenId);
        ExigirTecnico(o, u);
        if (o.TipoMantenimiento == "Preventivo" || o.FechaInspeccionPrevia == null || o.FechaFinReparacion != null
            || (o.Estado != EstadoOrdenTrabajoEnum.EnProceso && o.Estado != EstadoOrdenTrabajoEnum.EsperandoRefacciones))
            throw new FlujoException("La refacción se solicita durante la reparación de un correctivo.");
        var pieza = Recortar(Limpio(req.Pieza), 200) ?? throw new FlujoException("Escribe la pieza que se necesita.", 400, "PiezaObligatoria");
        if (req.Cantidad <= 0 || req.Cantidad > 100000) throw new FlujoException("La cantidad debe ser mayor a 0.", 400, "CantidadObligatoria");
        var motivo = Recortar(Limpio(req.Motivo), 500) ?? throw new FlujoException("Escribe el motivo de la solicitud.", 400, "MotivoObligatorio");
        var r = new RefaccionOrden
        {
            OrdenTrabajoId = o.Id, Pieza = pieza, NumeroParte = Recortar(Limpio(req.NumeroParte), 100), Cantidad = Math.Round(req.Cantidad, 2),
            Motivo = motivo, Estado = EstadoRefaccion.EnEspera, FechaEstimadaLlegada = req.FechaEstimadaLlegada?.Date,
            SolicitadoPorId = u.Id, SolicitadoPorNombre = Recortar(u.Nombre, 150), FechaSolicitud = DateTime.UtcNow
        };
        _db.RefaccionesOrden.Add(r);
        var antes = o.Estado;
        o.Estado = EstadoOrdenTrabajoEnum.EsperandoRefacciones;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "Solicitada", u, $"{pieza}{(r.NumeroParte != null ? $" ({r.NumeroParte})" : "")} × {r.Cantidad:0.##}: {motivo}");
        await _db.SaveChangesAsync();
        await _avisos.RefaccionSolicitadaAsync(o.Id, pieza, u.Id);
        // En espera de refacción no cuenta para el tope: se libera su lugar
        if (antes != EstadoOrdenTrabajoEnum.EsperandoRefacciones) await _seleccion.CapacidadLiberadaAsync(o.EmpresaId, u.Id);
        return Resultado(o, "Refacción solicitada: la orden queda en espera de refacción. Sube la cotización de la pieza.");
    }

    public async Task<ResultadoFlujoDto> SubirCotizacionAsync(int ordenId, int refaccionId, IFormFile? archivo, UsuarioFlujo u)
    {
        var (o, r) = await CargarRefaccionAsync(ordenId, refaccionId);
        await ExigirTallerAsync(o, u);
        if (r.Estado != EstadoRefaccion.EnEspera && r.Estado != EstadoRefaccion.CotizacionRechazada)
            throw new FlujoException("La cotización se sube cuando la refacción espera cotización o la anterior se rechazó.");
        await GuardarDocumentoOrdenAsync(o, r, TipoDocumentoOrden.Cotizacion, archivo, u, "la cotización");
        r.Estado = EstadoRefaccion.CotizacionEnviada;
        r.FechaCotizacion = DateTime.UtcNow;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "Cotizacion", u, $"Cotización de {r.Pieza} enviada al Administrador");
        await _db.SaveChangesAsync();
        await _avisos.CotizacionEnviadaAsync(o.Id, r.Pieza, u.Id);
        return Resultado(o, "Cotización enviada: el Administrador la revisa.");
    }

    /// <summary>El Administrador acepta la cotización y sube la orden de compra</summary>
    public async Task<ResultadoFlujoDto> AceptarCotizacionAsync(int ordenId, int refaccionId, IFormFile? ordenCompra, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La cotización la acepta el Administrador.", 403);
        var (o, r) = await CargarRefaccionAsync(ordenId, refaccionId);
        if (r.Estado != EstadoRefaccion.CotizacionEnviada) throw new FlujoException("La refacción no tiene una cotización por revisar.");
        await GuardarDocumentoOrdenAsync(o, r, TipoDocumentoOrden.OrdenCompra, ordenCompra, u, "la orden de compra");
        r.Estado = EstadoRefaccion.OrdenCompraEmitida;
        r.FechaOrdenCompra = DateTime.UtcNow;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "OrdenCompra", u, $"Cotización de {r.Pieza} aceptada: orden de compra emitida");
        await _db.SaveChangesAsync();
        await _avisos.CotizacionResueltaAsync(o.Id, r.Pieza, "OrdenCompra", null, u.Id);
        return Resultado(o, "Cotización aceptada y orden de compra emitida.");
    }

    public async Task<ResultadoFlujoDto> RechazarCotizacionAsync(int ordenId, int refaccionId, string? motivo, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La cotización la rechaza el Administrador.", 403);
        var m = Recortar(Limpio(motivo), 500) ?? throw new FlujoException("Escribe el motivo del rechazo.", 400, "MotivoObligatorio");
        var (o, r) = await CargarRefaccionAsync(ordenId, refaccionId);
        if (r.Estado != EstadoRefaccion.CotizacionEnviada) throw new FlujoException("La refacción no tiene una cotización por revisar.");
        r.Estado = EstadoRefaccion.CotizacionRechazada;
        r.MotivoRechazo = m;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "CotizacionRechazada", u, $"{r.Pieza}: {m}");
        await _db.SaveChangesAsync();
        await _avisos.CotizacionResueltaAsync(o.Id, r.Pieza, "Rechazada", m, u.Id);
        return Resultado(o, "Cotización rechazada: el taller sube otra o cancela la solicitud.");
    }

    /// <summary>
    /// Cancela la solicitud (motivo obligatorio): el Administrador mientras la pieza no haya entrado completa; el taller
    /// solo mientras espera cotización o después de un rechazo. Si ya no queda pieza pendiente, la reparación continúa.
    /// </summary>
    public async Task<ResultadoFlujoDto> CancelarRefaccionAsync(int ordenId, int refaccionId, string? motivo, UsuarioFlujo u)
    {
        var m = Recortar(Limpio(motivo), 500) ?? throw new FlujoException("Escribe el motivo de la cancelación.", 400, "MotivoObligatorio");
        var (o, r) = await CargarRefaccionAsync(ordenId, refaccionId);
        if (r.Estado is EstadoRefaccion.EnInventario or EstadoRefaccion.Cancelada) throw new FlujoException("La refacción ya no se puede cancelar.");
        if (!u.EsAdmin)
        {
            await ExigirTallerAsync(o, u);
            if (r.Estado != EstadoRefaccion.EnEspera && r.Estado != EstadoRefaccion.CotizacionRechazada)
                throw new FlujoException("Con la cotización enviada o la orden de compra emitida, la cancela el Administrador.", 403);
        }
        r.Estado = EstadoRefaccion.Cancelada;
        r.FechaCancelacion = DateTime.UtcNow;
        r.MotivoRechazo = m;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "Cancelada", u, $"{r.Pieza}: {m}" + (r.CantidadRecibida > 0 ? $" (ya habían entrado {r.CantidadRecibida:0.##})" : ""));
        var reanuda = await ReanudarSiCorrespondeAsync(o, u);
        await _db.SaveChangesAsync();
        if (u.EsAdmin) await _avisos.CotizacionResueltaAsync(o.Id, r.Pieza, "Cancelada", m, u.Id);
        return Resultado(o, reanuda ? "Solicitud cancelada: la reparación continúa." : "Solicitud cancelada.");
    }

    /// <summary>El taller marca la pieza como recibida y sube la factura</summary>
    public async Task<ResultadoFlujoDto> PiezaRecibidaAsync(int ordenId, int refaccionId, IFormFile? factura, UsuarioFlujo u)
    {
        var (o, r) = await CargarRefaccionAsync(ordenId, refaccionId);
        await ExigirTallerAsync(o, u);
        if (r.Estado != EstadoRefaccion.OrdenCompraEmitida) throw new FlujoException("La pieza se marca como recibida después de emitida la orden de compra.");
        await GuardarDocumentoOrdenAsync(o, r, TipoDocumentoOrden.Factura, factura, u, "la factura");
        r.Estado = EstadoRefaccion.PiezaRecibida;
        r.FechaPiezaRecibida = DateTime.UtcNow;
        r.UltimoRecordatorio = null;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "PiezaRecibida", u, $"{r.Pieza}: pieza recibida con factura");
        await _db.SaveChangesAsync();
        await _avisos.PiezaRecibidaAsync(o.Id, r.Pieza, false, u.Id);
        return Resultado(o, "Pieza recibida: el Administrador acepta la factura y le da entrada a inventario.");
    }

    /// <summary>
    /// El Administrador acepta la factura: elige el artículo del inventario (o lo da de alta: propietario la empresa,
    /// destino eléctrico) y la cantidad que entra (precargada; si llegó menos, la orden sigue en espera del faltante).
    /// La cantidad entra al inventario y queda reservada para la orden (se descuenta al aprobar las pruebas).
    /// </summary>
    public async Task<ResultadoFlujoDto> AceptarFacturaAsync(int ordenId, int refaccionId, AceptarFacturaRequest req, UsuarioFlujo u)
    {
        if (!u.EsAdmin) throw new FlujoException("La factura la acepta el Administrador.", 403);
        if (req.Cantidad <= 0 || req.Cantidad > 100000) throw new FlujoException("La cantidad que entra a inventario debe ser mayor a 0.", 400, "CantidadObligatoria");
        await using var tx = await _db.Database.BeginTransactionAsync();
        var (o, r) = await CargarRefaccionAsync(ordenId, refaccionId);
        if (r.Estado != EstadoRefaccion.PiezaRecibida) throw new FlujoException("La refacción no tiene una factura por aceptar.");
        Consumible c;
        if (req.ConsumibleId.HasValue)
            c = await _db.Consumibles.FirstOrDefaultAsync(x => x.Id == req.ConsumibleId && x.Activo) ?? throw new FlujoException("El artículo del inventario no existe o está inactivo.", 400);
        else
        {
            var nombre = Recortar(Limpio(req.NuevoNombre), 150) ?? throw new FlujoException("Elige el artículo del inventario o escribe el nombre del nuevo.", 400, "ArticuloObligatorio");
            var codigo = Recortar(Limpio(req.NuevoCodigo), 50) ?? $"REF-{o.Folio}-{r.Id}";
            if (await _db.Consumibles.AnyAsync(x => x.Codigo == codigo)) throw new FlujoException($"Ya existe un artículo con el código {codigo}.", 409);
            c = new Consumible
            {
                Codigo = codigo, Nombre = nombre, Unidad = Recortar(Limpio(req.NuevaUnidad), 20) ?? "pieza", Categoria = "Refacción eléctrica",
                StockActual = 0, StockMinimo = 0, CostoUnitario = 0, PropietarioEmpresaId = o.EmpresaId, Destino = Electrico, Activo = true, CreatedAt = DateTime.UtcNow
            };
            _db.Consumibles.Add(c);
            await _db.SaveChangesAsync();
        }
        var cantidad = Math.Round(req.Cantidad, 2);
        var faltaba = Math.Max(r.Cantidad - r.CantidadRecibida, 0);
        var reservar = Math.Min(cantidad, faltaba > 0 ? faltaba : cantidad);
        c.StockActual += cantidad;
        c.AlertaActiva = c.StockActual <= c.StockMinimo;
        c.UpdatedAt = DateTime.UtcNow;
        _db.ConsumosConsumibles.Add(new ConsumoConsumible
        {
            ConsumibleId = c.Id, OrdenTrabajoId = o.Id, ReporteId = o.ReporteFallaId, UsuarioId = u.Id, TipoMovimiento = "ajuste+", Cantidad = cantidad,
            Comentario = Recortar($"{o.Folio}: entrada por factura de {r.Pieza} (reservada para la orden)", 500), Fecha = DateTime.UtcNow
        });
        // Reservada para la orden: queda en sus materiales y se descuenta al aprobar las pruebas
        _db.MaterialesOrdenTrabajo.Add(new MaterialOrdenTrabajo
        {
            OrdenTrabajoId = o.Id, ConsumibleId = c.Id, Cantidad = reservar, CostoUnitario = c.CostoUnitario, RegistradoPorId = u.Id, FechaRegistro = DateTime.UtcNow
        });
        r.CantidadRecibida += cantidad;
        r.ConsumibleId = c.Id;
        var completa = r.CantidadRecibida >= r.Cantidad;
        if (completa)
        {
            r.Estado = EstadoRefaccion.EnInventario;
            r.FechaEntradaInventario = DateTime.UtcNow;
        }
        else r.Estado = EstadoRefaccion.OrdenCompraEmitida; // espera el faltante: el taller marca la pieza recibida otra vez con su factura
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "EntradaInventario", u,
            $"{r.Pieza}: entran {cantidad:0.##} a inventario ({c.Codigo} {c.Nombre}), reservadas para la orden"
            + (completa ? "" : $"; faltan {r.Cantidad - r.CantidadRecibida:0.##}"));
        var reanuda = await ReanudarSiCorrespondeAsync(o, u);
        await _db.SaveChangesAsync();
        await tx.CommitAsync();
        await _avisos.PiezaEnInventarioAsync(o.Id, r.Pieza, completa, u.Id);
        return Resultado(o, completa
            ? reanuda ? "Factura aceptada: la pieza entró a inventario y la reparación continúa." : "Factura aceptada: la pieza entró a inventario."
            : $"Entrada parcial: faltan {r.Cantidad - r.CantidadRecibida:0.##}; la orden sigue en espera del faltante.");
    }

    public async Task<ResultadoFlujoDto> FechaEstimadaAsync(int ordenId, int refaccionId, DateTime? fecha, UsuarioFlujo u)
    {
        var (o, r) = await CargarRefaccionAsync(ordenId, refaccionId);
        if (!u.EsAdmin) await ExigirTallerAsync(o, u);
        if (r.Estado is EstadoRefaccion.EnInventario or EstadoRefaccion.Cancelada) throw new FlujoException("La refacción ya no está en espera.");
        r.FechaEstimadaLlegada = fecha?.Date;
        o.UpdatedAt = DateTime.UtcNow;
        Registrar(o.ReporteFallaId, o.Id, "REFACCIONES", "FechaEstimada", u, $"{r.Pieza}: llegada estimada {(fecha.HasValue ? fecha.Value.ToString("dd/MM/yyyy") : "sin fecha")}");
        await _db.SaveChangesAsync();
        return Resultado(o, "Fecha estimada guardada.");
    }

    /// <summary>Artículos del inventario para relacionar la pieza (primero los de destino eléctrico)</summary>
    public async Task<List<ArticuloInventarioDto>> ArticulosInventarioAsync(string? buscar)
    {
        var q = _db.Consumibles.AsNoTracking().Where(c => c.Activo);
        if (Limpio(buscar) is { } b) q = q.Where(c => c.Nombre.Contains(b) || c.Codigo.Contains(b));
        var empresas = await _db.Empresas.AsNoTracking().ToDictionaryAsync(e => e.Id, e => e.Nombre);
        return (await q.OrderBy(c => c.Destino == Electrico ? 0 : 1).ThenBy(c => c.Nombre).Take(200).ToListAsync())
            .Select(c => new ArticuloInventarioDto
            {
                Id = c.Id, Codigo = c.Codigo, Nombre = c.Nombre, Unidad = c.Unidad, StockActual = c.StockActual, Destino = c.Destino,
                PropietarioEmpresaId = c.PropietarioEmpresaId, Propietario = c.PropietarioEmpresaId.HasValue ? empresas.GetValueOrDefault(c.PropietarioEmpresaId.Value) : "Continental"
            }).ToList();
    }

    /// <summary>
    /// «Refacciones instaladas» del formato de OT del proveedor (VES-FMT-12): los materiales de la orden, sumados por
    /// artículo. Las piezas solicitadas entran aquí al registrar su factura; el número de parte es el que capturó el
    /// técnico en la solicitud o, si no hay, el código del artículo en el inventario.
    /// </summary>
    private async Task<List<RefaccionInstaladaDto>> RefaccionesInstaladasAsync(int ordenId, List<RefaccionOrden> refacciones)
    {
        var materiales = await _db.MaterialesOrdenTrabajo.AsNoTracking().Where(m => m.OrdenTrabajoId == ordenId)
            .GroupBy(m => new { m.ConsumibleId, m.Consumible.Codigo, m.Consumible.Nombre })
            .Select(g => new { g.Key.ConsumibleId, g.Key.Codigo, g.Key.Nombre, Cantidad = g.Sum(m => m.Cantidad), Primero = g.Min(m => m.Id) })
            .OrderBy(x => x.Primero).ToListAsync();
        return materiales.Select(m => new RefaccionInstaladaDto
        {
            Cantidad = m.Cantidad,
            NumeroParte = refacciones.Where(x => x.ConsumibleId == m.ConsumibleId && !string.IsNullOrWhiteSpace(x.NumeroParte)).Select(x => x.NumeroParte).FirstOrDefault() ?? m.Codigo,
            Descripcion = m.Nombre
        }).ToList();
    }

    private async Task<List<RefaccionOrdenDto>> RefaccionesDtoAsync(OrdenTrabajo o, List<RefaccionOrden> refacciones, UsuarioFlujo u)
    {
        if (refacciones.Count == 0) return new List<RefaccionOrdenDto>();
        var abierta = !Cerradas.Contains(o.Estado);
        var taller = abierta && u.Es("Tecnico") && (o.TecnicoAsignadoId == u.Id
                     || (o.EmpresaId != null && await _db.Empresas.AnyAsync(e => e.Id == o.EmpresaId && e.EncargadoTallerId == u.Id)));
        var admin = abierta && u.EsAdmin;
        var ids = refacciones.Where(x => x.ConsumibleId != null).Select(x => x.ConsumibleId!.Value).Distinct().ToList();
        var articulos = await _db.Consumibles.AsNoTracking().Where(c => ids.Contains(c.Id)).ToDictionaryAsync(c => c.Id, c => $"{c.Codigo} {c.Nombre}");
        return refacciones.Select(r =>
        {
            var fin = r.FechaEntradaInventario ?? r.FechaCancelacion ?? DateTime.UtcNow;
            var dto = new RefaccionOrdenDto
            {
                Id = r.Id, Pieza = r.Pieza, NumeroParte = r.NumeroParte, Cantidad = r.Cantidad, CantidadRecibida = r.CantidadRecibida, Motivo = r.Motivo,
                Estado = r.Estado, EstadoTexto = EstadoRefaccion.Texto(r.Estado), FechaEstimadaLlegada = r.FechaEstimadaLlegada, MotivoRechazo = r.MotivoRechazo,
                ConsumibleId = r.ConsumibleId, Consumible = r.ConsumibleId.HasValue ? articulos.GetValueOrDefault(r.ConsumibleId.Value) : null,
                SolicitadoPor = r.SolicitadoPorNombre, FechaSolicitud = r.FechaSolicitud, FechaCotizacion = r.FechaCotizacion, FechaOrdenCompra = r.FechaOrdenCompra,
                FechaPiezaRecibida = r.FechaPiezaRecibida, FechaEntradaInventario = r.FechaEntradaInventario,
                DiasEnEspera = Math.Max(0, (int)(fin - r.FechaSolicitud).TotalDays)
            };
            var final = r.Estado is EstadoRefaccion.EnInventario or EstadoRefaccion.Cancelada;
            if (taller && r.Estado is EstadoRefaccion.EnEspera or EstadoRefaccion.CotizacionRechazada) { dto.Acciones.Add("subirCotizacion"); dto.Acciones.Add("cancelar"); }
            if (taller && r.Estado == EstadoRefaccion.OrdenCompraEmitida) dto.Acciones.Add("piezaRecibida");
            if (admin && r.Estado == EstadoRefaccion.CotizacionEnviada) { dto.Acciones.Add("aceptarCotizacion"); dto.Acciones.Add("rechazarCotizacion"); }
            if (admin && r.Estado == EstadoRefaccion.PiezaRecibida) dto.Acciones.Add("aceptarFactura");
            if (admin && !final && !dto.Acciones.Contains("cancelar")) dto.Acciones.Add("cancelar");
            if ((taller || admin) && !final) dto.Acciones.Add("fechaEstimada");
            return dto;
        }).ToList();
    }

    private async Task<List<DocumentoOrdenDto>> DocumentosOrdenDtoAsync(int ordenId, List<RefaccionOrden> refacciones)
    {
        var docs = await _db.DocumentosOrden.AsNoTracking().Where(d => d.OrdenTrabajoId == ordenId).OrderBy(d => d.Id).ToListAsync();
        return docs.Select(d => new DocumentoOrdenDto
        {
            Id = d.Id, Tipo = d.Tipo, TipoTexto = d.Tipo switch { TipoDocumentoOrden.Cotizacion => "Cotización", TipoDocumentoOrden.OrdenCompra => "Orden de compra", TipoDocumentoOrden.Factura => "Factura", _ => d.Tipo },
            Url = d.Url, NombreArchivo = d.NombreArchivo, TipoContenido = d.TipoContenido, Tamano = d.Tamano, RefaccionOrdenId = d.RefaccionOrdenId,
            Pieza = refacciones.FirstOrDefault(r => r.Id == d.RefaccionOrdenId)?.Pieza, SubidoPor = d.SubidoPorNombre, Fecha = d.Fecha
        }).ToList();
    }
}
