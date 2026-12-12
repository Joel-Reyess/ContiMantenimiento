using System.ComponentModel.DataAnnotations;

namespace MantenimientoEquipos.Models;

/// <summary>Categoría numerada del checklist preventivo de un tipo de vehículo eléctrico (EQE-10): "1. DAÑOS"</summary>
public class ChecklistPreventivoCategoria
{
    [Key]
    public int Id { get; set; }
    public int TipoVehiculoId { get; set; }
    public int Numero { get; set; }
    [Required, MaxLength(150)]
    public required string Nombre { get; set; }
    public bool Activo { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public virtual ICollection<ChecklistPreventivoActividad> Actividades { get; set; } = new List<ChecklistPreventivoActividad>();
}

/// <summary>Actividad de una categoría: "1.1 Inspeccionar tirón y maneral de arrastre."</summary>
public class ChecklistPreventivoActividad
{
    [Key]
    public int Id { get; set; }
    public int CategoriaId { get; set; }
    public virtual ChecklistPreventivoCategoria Categoria { get; set; } = null!;
    [Required, MaxLength(10)]
    public required string Numero { get; set; }
    [Required, MaxLength(300)]
    public required string Descripcion { get; set; }
    public int Orden { get; set; }
    public bool Activo { get; set; } = true;
}

/// <summary>
/// Resultado de una actividad en una orden preventiva: Buen estado / Mal estado (con observación). Es una copia del
/// checklist al iniciar el preventivo, para que cambiar el checklist después no altere lo que ya se revisó.
/// </summary>
public class PreventivoResultado
{
    [Key]
    public int Id { get; set; }
    public int OrdenTrabajoId { get; set; }
    public int? ActividadId { get; set; }
    public int CategoriaNumero { get; set; }
    [Required, MaxLength(150)]
    public required string Categoria { get; set; }
    [Required, MaxLength(10)]
    public required string Numero { get; set; }
    [Required, MaxLength(300)]
    public required string Descripcion { get; set; }
    public int Orden { get; set; }
    /// <summary>"Bueno", "Malo" o null (sin revisar)</summary>
    [MaxLength(10)]
    public string? Resultado { get; set; }
    [MaxLength(500)]
    public string? Observacion { get; set; }
    /// <summary>Mal estado: «ReparacionMenor» (se repara en el preventivo) o «RequiereReparacion» (reclasificar a correctivo)</summary>
    [MaxLength(20)]
    public string? Salida { get; set; }
    /// <summary>Validación del Administrador de los ítems intervenidos: Pendiente, Aprobado u Observado</summary>
    [MaxLength(20)]
    public string? EstadoValidacion { get; set; }
    [MaxLength(500)]
    public string? ObservacionValidacion { get; set; }
    public DateTime? FechaValidacion { get; set; }
    /// <summary>Respuesta del taller a la observación del Administrador</summary>
    [MaxLength(500)]
    public string? RespuestaTaller { get; set; }
    public DateTime? FechaRespuesta { get; set; }
}

/// <summary>Documento de entrega firmado (JPG, PNG o PDF; hasta 3 por orden, 10 MB cada uno). Una vez cargado no se modifica.</summary>
public class DocumentoEntrega
{
    [Key]
    public int Id { get; set; }
    public int OrdenTrabajoId { get; set; }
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
/// Catálogo de fallas del flujo eléctrico (versión final, 22-nov): opciones administrables por lista. Lista =
/// "TipoReporte" (síntoma al reportar), "Categoria" (Eléctricas, Mecánicas…), "Componente" (por tipo de equipo y
/// categoría) o "TipoFalla" (Falso contacto, Corto, Daño, Desgaste). No se borran: se desactivan, para conservar el historial.
/// </summary>
public static class ListaCatalogo
{
    public const string TipoReporte = "TipoReporte";
    public const string Categoria = "Categoria";
    public const string Componente = "Componente";
    public const string TipoFalla = "TipoFalla";
}

public class CatalogoFalla
{
    [Key]
    public int Id { get; set; }
    [Required, MaxLength(20)]
    public required string Lista { get; set; }
    /// <summary>Solo componentes: tipo de equipo al que pertenece</summary>
    public int? TipoVehiculoId { get; set; }
    /// <summary>Solo componentes: categoría (nombre) a la que pertenece</summary>
    [MaxLength(60)]
    public string? Categoria { get; set; }
    [Required, MaxLength(150)]
    public required string Nombre { get; set; }
    public int Orden { get; set; }
    public bool Activo { get; set; } = true;
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? UpdatedAt { get; set; }
}

/// <summary>
/// Línea del diagnóstico estructurado de una orden correctiva (inspección previa): categoría, componente, tipo de
/// falla y observación. En reparación se marca resuelta (o se explica por qué no). «Otro» = componente fuera del
/// catálogo con descripción obligatoria; el Administrador lo revisa y puede agregarlo al catálogo.
/// </summary>
public class DiagnosticoFalla
{
    [Key]
    public int Id { get; set; }
    public int OrdenTrabajoId { get; set; }
    [Required, MaxLength(60)]
    public required string Categoria { get; set; }
    public int? ComponenteId { get; set; }
    [Required, MaxLength(150)]
    public required string Componente { get; set; }
    [Required, MaxLength(60)]
    public required string TipoFalla { get; set; }
    public bool EsOtro { get; set; }
    [MaxLength(500)]
    public string? Observacion { get; set; }
    public bool Resuelta { get; set; }
    public DateTime? FechaResuelta { get; set; }
    /// <summary>Por qué no se resolvió (alternativa a marcarla resuelta para pasar a pruebas)</summary>
    [MaxLength(500)]
    public string? ObservacionResolucion { get; set; }
    /// <summary>«Otro» ya revisado por el Administrador (agregado al catálogo o descartado)</summary>
    public bool OtroRevisado { get; set; }
    public int? RegistradaPorId { get; set; }
    [MaxLength(150)]
    public string? RegistradaPorNombre { get; set; }
    public DateTime Fecha { get; set; } = DateTime.UtcNow;
}
