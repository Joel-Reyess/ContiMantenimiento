using System.ComponentModel.DataAnnotations;

namespace MantenimientoEquipos.Models;

// Flujo de equipos eléctricos, versión 2 del cliente (04-dic-2026, EQE-21 a EQE-32).

/// <summary>Estados de una solicitud de refacción de un correctivo eléctrico (EQE-25)</summary>
public static class EstadoRefaccion
{
    /// <summary>El técnico solicitó la pieza; falta subir la cotización</summary>
    public const string EnEspera = "EnEspera";
    public const string CotizacionEnviada = "CotizacionEnviada";
    /// <summary>El Administrador la rechazó (con motivo): el técnico sube otra o cancela la solicitud</summary>
    public const string CotizacionRechazada = "CotizacionRechazada";
    public const string OrdenCompraEmitida = "OrdenCompraEmitida";
    /// <summary>El técnico marcó la pieza como recibida y subió la factura</summary>
    public const string PiezaRecibida = "PiezaRecibida";
    /// <summary>La cantidad entró al inventario y quedó reservada para la orden</summary>
    public const string EnInventario = "EnInventario";
    public const string Cancelada = "Cancelada";

    public static string Texto(string estado) => estado switch
    {
        EnEspera => "En espera de cotización",
        CotizacionEnviada => "Cotización enviada",
        CotizacionRechazada => "Cotización rechazada",
        OrdenCompraEmitida => "Orden de compra emitida",
        PiezaRecibida => "Pieza recibida",
        EnInventario => "Disponible en inventario",
        Cancelada => "Cancelada",
        _ => estado
    };
}

/// <summary>
/// Pieza solicitada durante la reparación de un correctivo eléctrico: cotización › orden de compra › pieza recibida
/// con factura › entrada a inventario (propietario: la empresa; destino: eléctrico), reservada para la orden. No se
/// relaciona con la póliza, el saldo ni la orden de pago.
/// </summary>
public class RefaccionOrden
{
    [Key]
    public int Id { get; set; }
    public int OrdenTrabajoId { get; set; }
    [Required, MaxLength(200)]
    public required string Pieza { get; set; }
    [MaxLength(100)]
    public string? NumeroParte { get; set; }
    public decimal Cantidad { get; set; }
    [MaxLength(500)]
    public string? Motivo { get; set; }
    [Required, MaxLength(30)]
    public string Estado { get; set; } = EstadoRefaccion.EnEspera;
    /// <summary>Fecha estimada de llegada (opcional)</summary>
    public DateTime? FechaEstimadaLlegada { get; set; }
    /// <summary>Motivo del último rechazo de la cotización o de la cancelación</summary>
    [MaxLength(500)]
    public string? MotivoRechazo { get; set; }
    /// <summary>Artículo del inventario al que entró la pieza (lo elige el Administrador al aceptar la factura)</summary>
    public int? ConsumibleId { get; set; }
    /// <summary>Cantidad que ya entró al inventario (si llegó menos, la orden sigue en espera del faltante)</summary>
    public decimal CantidadRecibida { get; set; }
    public int? SolicitadoPorId { get; set; }
    [MaxLength(150)]
    public string? SolicitadoPorNombre { get; set; }
    public DateTime FechaSolicitud { get; set; } = DateTime.UtcNow;
    public DateTime? FechaCotizacion { get; set; }
    public DateTime? FechaOrdenCompra { get; set; }
    public DateTime? FechaPiezaRecibida { get; set; }
    public DateTime? FechaEntradaInventario { get; set; }
    public DateTime? FechaCancelacion { get; set; }
    /// <summary>Último recordatorio al Administrador de una factura sin aceptar (a las 24 h)</summary>
    public DateTime? UltimoRecordatorio { get; set; }
}

/// <summary>Tipos de documento de la orden (sección «Documentos de la OT»)</summary>
public static class TipoDocumentoOrden
{
    public const string Cotizacion = "Cotizacion";
    public const string OrdenCompra = "OrdenCompra";
    public const string Factura = "Factura";
}

/// <summary>Documento de la orden (cotización, orden de compra o factura): tipo, quién lo subió y fecha; no se modifica</summary>
public class DocumentoOrden
{
    [Key]
    public int Id { get; set; }
    public int OrdenTrabajoId { get; set; }
    public int? RefaccionOrdenId { get; set; }
    [Required, MaxLength(30)]
    public required string Tipo { get; set; }
    [Required, MaxLength(500)]
    public required string Url { get; set; }
    [Required, MaxLength(200)]
    public required string NombreArchivo { get; set; }
    [MaxLength(100)]
    public string? TipoContenido { get; set; }
    public long Tamano { get; set; }
    public int? SubidoPorId { get; set; }
    [MaxLength(150)]
    public string? SubidoPorNombre { get; set; }
    public DateTime Fecha { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Póliza del proveedor eléctrico (EQE-30). Preventivo: una por empresa y año, con una línea por área (monto anual y
/// equipos cubiertos), vigencia y un documento anexo; de su saldo por área se descuenta la cuota de cada preventivo.
/// Correctivo: solo el archivo con su vigencia (sin saldo) y avisos de vencimiento.
/// </summary>
public class Poliza
{
    public const string Preventivo = "Preventivo";
    public const string Correctivo = "Correctivo";

    [Key]
    public int Id { get; set; }
    public int EmpresaId { get; set; }
    [Required, MaxLength(20)]
    public string Tipo { get; set; } = Preventivo;
    public int Anio { get; set; }
    public DateTime FechaInicio { get; set; }
    public DateTime FechaFin { get; set; }
    [MaxLength(500)]
    public string? DocumentoUrl { get; set; }
    [MaxLength(200)]
    public string? DocumentoNombre { get; set; }
    [MaxLength(500)]
    public string? Notas { get; set; }
    public bool Activa { get; set; } = true;
    /// <summary>Último aviso de vencimiento enviado (60, 30 o 15 días antes)</summary>
    public int? UltimoAvisoVencimiento { get; set; }
    public int? CreadoPorId { get; set; }
    [MaxLength(150)]
    public string? CreadoPorNombre { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; set; }
    public virtual ICollection<PolizaArea> Areas { get; set; } = new List<PolizaArea>();
}

/// <summary>Línea de la póliza preventiva para un área: monto anual y equipos cubiertos</summary>
public class PolizaArea
{
    [Key]
    public int Id { get; set; }
    public int PolizaId { get; set; }
    public virtual Poliza Poliza { get; set; } = null!;
    public int AreaId { get; set; }
    public decimal MontoAnual { get; set; }
    public int EquiposCubiertos { get; set; }
    /// <summary>Último aviso de saldo enviado ("Bajo" o "Insuficiente"), para no repetirlo</summary>
    [MaxLength(20)]
    public string? UltimoAvisoSaldo { get; set; }
}

/// <summary>
/// Libro de movimientos del saldo de cada área de la póliza (4 decimales). El monto lleva signo: asignación (+),
/// ajuste (±, con motivo), descuento de un preventivo aprobado (−) y reversión (+). Saldo = suma de los montos.
/// </summary>
public class MovimientoPoliza
{
    public const string Asignacion = "Asignacion";
    public const string Ajuste = "Ajuste";
    public const string Descuento = "Descuento";
    public const string Reversion = "Reversion";

    [Key]
    public int Id { get; set; }
    public int PolizaAreaId { get; set; }
    public int PolizaId { get; set; }
    public int EmpresaId { get; set; }
    public int AreaId { get; set; }
    [Required, MaxLength(20)]
    public required string Tipo { get; set; }
    public decimal Monto { get; set; }
    public decimal SaldoResultante { get; set; }
    public int? RegistroPagoId { get; set; }
    [MaxLength(30)]
    public string? FolioPago { get; set; }
    public int? OrdenTrabajoId { get; set; }
    [MaxLength(30)]
    public string? FolioOrden { get; set; }
    public int? VehiculoId { get; set; }
    [MaxLength(60)]
    public string? VehiculoCodigo { get; set; }
    [MaxLength(500)]
    public string? Motivo { get; set; }
    public int? UsuarioId { get; set; }
    [MaxLength(150)]
    public string? NombreUsuario { get; set; }
    public DateTime Fecha { get; set; } = DateTime.UtcNow;
}

/// <summary>
/// Solicitud del taller para un preventivo fuera de lo normal (EQE-28): «Anticipado» (por 5,000 h, antes de la
/// ventana) o «Adicional» (segundo preventivo del mes). La autoriza el Administrador; el técnico la usa al iniciar.
/// </summary>
public class SolicitudPreventivo
{
    public const string Anticipado = "Anticipado";
    public const string Adicional = "Adicional";
    public const string Pendiente = "Pendiente";
    public const string Autorizada = "Autorizada";
    public const string Rechazada = "Rechazada";
    public const string Usada = "Usada";

    [Key]
    public int Id { get; set; }
    public int VehiculoId { get; set; }
    public virtual Vehiculo Vehiculo { get; set; } = null!;
    [Required, MaxLength(20)]
    public required string Tipo { get; set; }
    [Required, MaxLength(500)]
    public required string Motivo { get; set; }
    /// <summary>Lectura del horómetro que reporta el técnico (informativa)</summary>
    public decimal? Horometro { get; set; }
    [Required, MaxLength(20)]
    public string Estado { get; set; } = Pendiente;
    public int? SolicitadoPorId { get; set; }
    [MaxLength(150)]
    public string? SolicitadoPorNombre { get; set; }
    public DateTime FechaSolicitud { get; set; } = DateTime.UtcNow;
    public int? ResueltaPorId { get; set; }
    [MaxLength(150)]
    public string? ResueltaPorNombre { get; set; }
    public DateTime? FechaResolucion { get; set; }
    [MaxLength(500)]
    public string? MotivoRechazo { get; set; }
    /// <summary>Orden preventiva que se inició con esta autorización</summary>
    public int? OrdenTrabajoId { get; set; }
}
