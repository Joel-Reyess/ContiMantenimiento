using System.ComponentModel.DataAnnotations;
using MantenimientoEquipos.Models.Enums;

namespace MantenimientoEquipos.Models;

/// <summary>
/// Registro de pago para técnicos externos
/// </summary>
public class RegistroPago
{
    [Key]
    public int Id { get; set; }

    [Required]
    public int OrdenTrabajoId { get; set; }
    public virtual OrdenTrabajo OrdenTrabajo { get; set; } = null!;

    /// <summary>
    /// Técnico externo que realizó el trabajo
    /// </summary>
    [Required]
    public int TecnicoId { get; set; }
    public virtual User Tecnico { get; set; } = null!;

    /// <summary>
    /// Horas trabajadas
    /// </summary>
    [Required]
    public decimal HorasTrabajadas { get; set; }

    /// <summary>
    /// Tarifa por hora aplicada
    /// </summary>
    [Required]
    public decimal TarifaHora { get; set; }

    /// <summary>
    /// Costo de mano de obra (horas * tarifa)
    /// </summary>
    public decimal CostoManoObra { get; set; }

    /// <summary>
    /// Costo de refacciones utilizadas
    /// </summary>
    public decimal CostoRefacciones { get; set; }

    /// <summary>
    /// Otros costos adicionales
    /// </summary>
    public decimal OtrosCostos { get; set; }

    /// <summary>
    /// Monto total a pagar
    /// </summary>
    public decimal MontoTotal { get; set; }

    [Required]
    public EstadoPagoEnum Estado { get; set; } = EstadoPagoEnum.Pendiente;

    /// <summary>
    /// Número de factura del proveedor
    /// </summary>
    [MaxLength(50)]
    public string? NumeroFactura { get; set; }

    /// <summary>
    /// URL del archivo de factura
    /// </summary>
    [MaxLength(500)]
    public string? FacturaUrl { get; set; }

    public DateTime FechaRegistro { get; set; } = DateTime.UtcNow;
    public DateTime? FechaAprobacion { get; set; }
    public DateTime? FechaPago { get; set; }

    public int? AprobadoPorId { get; set; }
    public virtual User? AprobadoPor { get; set; }

    [MaxLength(300)]
    public string? Notas { get; set; }

    public int? OrdenCompraId { get; set; }
    public virtual OrdenCompra? OrdenCompra { get; set; }

    /// <summary>
    /// Empresa del técnico al generarse la orden de pago (PDF 06-nov, PAG-03): sus tarifas fijaron los importes.
    /// Se guarda aquí para que cambiar al técnico de empresa no mueva los pagos ya generados.
    /// </summary>
    public int? EmpresaId { get; set; }
    public virtual Empresa? Empresa { get; set; }

    /// <summary>Flujo de la orden ("Contenedor" o "Electrico") para filtrar Control de Pagos</summary>
    [MaxLength(20)]
    public string? Flujo { get; set; }
    /// <summary>Eléctrico: área cuya póliza pagó la cuota del preventivo</summary>
    public int? AreaId { get; set; }
    public virtual Area? Area { get; set; }
    public int? PolizaAreaId { get; set; }

    /// <summary>Actividades con sus importes tal como se cobraron (las órdenes de pago anteriores no las tienen)</summary>
    public virtual ICollection<RegistroPagoActividad> Actividades { get; set; } = new List<RegistroPagoActividad>();
}

/// <summary>
/// Renglón de actividad de la orden de pago, fijo desde que se generó: aunque después cambien las tarifas, el detalle
/// y la impresión siguen cuadrando con el total guardado.
/// </summary>
public class RegistroPagoActividad
{
    [Key]
    public int Id { get; set; }

    public int RegistroPagoId { get; set; }
    public virtual RegistroPago RegistroPago { get; set; } = null!;

    /// <summary>Actividad del checklist de la que salió (sin llave foránea: es una copia)</summary>
    public int? ChecklistItemId { get; set; }

    public int Orden { get; set; }

    [Required]
    [MaxLength(200)]
    public required string Descripcion { get; set; }

    public decimal Cantidad { get; set; }
    public decimal CostoUnitario { get; set; }
    public decimal Subtotal { get; set; }
}
