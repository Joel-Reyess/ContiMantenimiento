namespace MantenimientoEquipos.DTOs;

// ===== Flujo de mantenimiento para equipos eléctricos (EQE-01 a EQE-12) =====

/// <summary>Datos propios del flujo eléctrico en el seguimiento de una orden</summary>
public class ElectricoInfoDto
{
    public bool EsPreventivo { get; set; }
    /// <summary>Operativo o Fuera de servicio</summary>
    public required string EstadoEquipo { get; set; }
    /// <summary>Pendiente de ingreso, En reparación o En mantenimiento (solo fuera de servicio)</summary>
    public string? SubestadoEquipo { get; set; }
    public string? NumeroEconomico { get; set; }
    public decimal? Horometro { get; set; }
    public string? Empresa { get; set; }
    public string? Tecnico { get; set; }
    public string? Diagnostico { get; set; }
    public string? ResultadoPruebas { get; set; }
    public string? TrabajoRealizado { get; set; }
    public string? TipoRevision { get; set; }
    public bool? CodigoFallaEncontrado { get; set; }
    public string? CodigoFalla { get; set; }
    public bool? CodigoFallaResuelto { get; set; }
    /// <summary>Firma del Líder registrada y equipo liberado (por el técnico)</summary>
    public DateTime? FechaAprobacionEntrega { get; set; }
    /// <summary>Técnico que registró la firma y liberó el equipo</summary>
    public string? AproboEntrega { get; set; }
    /// <summary>Líder que firmó el documento físico</summary>
    public string? LiderFirma { get; set; }
    public DateTime? FechaDocumentoEntrega { get; set; }
    /// <summary>Estado de la orden: Pendiente de aceptación, Aceptada por ingresar, Inspección previa, En reparación, En pruebas, Por firmar, Liberada pendiente de documento, Disponible, Cancelada</summary>
    public string? EstadoOrden { get; set; }
    public string? TipoReporte { get; set; }
    public DateTime? FechaFinReparacion { get; set; }
    public DateTime? FechaReclasificacion { get; set; }
    public string? MotivoReclasificacion { get; set; }
    /// <summary>El horómetro solo lo ve y lo registra el técnico (y el Administrador)</summary>
    public bool VerHorometro { get; set; }
    public List<DiagnosticoFallaDto> Fallas { get; set; } = new();
    /// <summary>Líderes del área del equipo (para registrar quién firmó)</summary>
    public List<OpcionDto> LideresArea { get; set; } = new();
    /// <summary>Técnicos de la empresa (para que el Administrador reasigne)</summary>
    public List<OpcionDto> Tecnicos { get; set; } = new();
    public List<DocumentoEntregaDto> Documentos { get; set; } = new();
    public List<CategoriaResultadoDto> Checklist { get; set; } = new();
    public int Activas { get; set; }
    public int Capacidad { get; set; }
}

public class DocumentoEntregaDto
{
    public int Id { get; set; }
    public required string Url { get; set; }
    public required string NombreArchivo { get; set; }
    public string? TipoContenido { get; set; }
    public long Tamano { get; set; }
    public string? SubidoPor { get; set; }
    public DateTime Fecha { get; set; }
}

public class CategoriaResultadoDto
{
    public int Numero { get; set; }
    public required string Nombre { get; set; }
    public List<ActividadResultadoDto> Actividades { get; set; } = new();
}

public class ActividadResultadoDto
{
    public int Id { get; set; }
    public required string Numero { get; set; }
    public required string Descripcion { get; set; }
    /// <summary>Bueno, Malo o null</summary>
    public string? Resultado { get; set; }
    public string? Observacion { get; set; }
}

public class OpcionDto
{
    public int Id { get; set; }
    public required string Nombre { get; set; }
}

/// <summary>Falla del diagnóstico estructurado (inspección previa)</summary>
public class DiagnosticoFallaDto
{
    public int Id { get; set; }
    public required string Categoria { get; set; }
    public int? ComponenteId { get; set; }
    public required string Componente { get; set; }
    public required string TipoFalla { get; set; }
    public bool EsOtro { get; set; }
    public string? Observacion { get; set; }
    public bool Resuelta { get; set; }
    public DateTime? FechaResuelta { get; set; }
    public string? ObservacionResolucion { get; set; }
    public string? RegistradaPor { get; set; }
    public DateTime Fecha { get; set; }
}

public class FallaRequest
{
    public string? Categoria { get; set; }
    /// <summary>Componente del catálogo; null con EsOtro = true y la descripción en Otro</summary>
    public int? ComponenteId { get; set; }
    public bool EsOtro { get; set; }
    public string? Otro { get; set; }
    public string? TipoFalla { get; set; }
    public string? Observacion { get; set; }
}

public class InspeccionPreviaRequest
{
    /// <summary>Trabajo a realizar (opcional)</summary>
    public string? Diagnostico { get; set; }
    /// <summary>Horómetro actual (informativo, obligatorio)</summary>
    public decimal? Horometro { get; set; }
    public List<FallaRequest> Fallas { get; set; } = new();
}

/// <summary>En reparación: resuelta, o por qué no se resolvió</summary>
public class ResolverFallaRequest
{
    public bool Resuelta { get; set; }
    public string? Observacion { get; set; }
}

public class LiberarEquipoRequest
{
    /// <summary>Líder del área que firmó el documento físico</summary>
    public int? LiderId { get; set; }
    /// <summary>Nombre del Líder si no está en la lista (el área no tiene Líderes registrados)</summary>
    public string? NombreLider { get; set; }
}

public class MotivoRequest
{
    public string? Motivo { get; set; }
}

public class ReasignarElectricoRequest
{
    public int TecnicoId { get; set; }
    public string? Motivo { get; set; }
}

/// <summary>Catálogo de fallas para elegir (lo activo) o para administrarlo (todo)</summary>
public class CatalogoFallasDto
{
    public List<OpcionCatalogoDto> TiposReporte { get; set; } = new();
    public List<OpcionCatalogoDto> Categorias { get; set; } = new();
    public List<OpcionCatalogoDto> TiposFalla { get; set; } = new();
    public List<OpcionCatalogoDto> Componentes { get; set; } = new();
}

public class OpcionCatalogoDto
{
    public int Id { get; set; }
    public required string Lista { get; set; }
    public int? TipoVehiculoId { get; set; }
    public string? Categoria { get; set; }
    public required string Nombre { get; set; }
    public int Orden { get; set; }
    public bool Activo { get; set; }
}

public class OpcionCatalogoRequest
{
    public string? Lista { get; set; }
    public int? TipoVehiculoId { get; set; }
    public string? Categoria { get; set; }
    public string? Nombre { get; set; }
    public bool Activo { get; set; } = true;
}

/// <summary>Falla registrada como «Otro», pendiente de que el Administrador la revise</summary>
public class FallaOtroDto
{
    public int Id { get; set; }
    public int OrdenId { get; set; }
    public string? OrdenFolio { get; set; }
    public string? Equipo { get; set; }
    public int? TipoVehiculoId { get; set; }
    public string? Tipo { get; set; }
    public required string Categoria { get; set; }
    public required string Descripcion { get; set; }
    public string? TipoFalla { get; set; }
    public string? RegistradaPor { get; set; }
    public DateTime Fecha { get; set; }
}

public class AgregarOtroRequest
{
    /// <summary>Nombre con el que entra al catálogo (si no, el texto que escribió el técnico)</summary>
    public string? Nombre { get; set; }
}

public class PruebasRequest
{
    public bool Aprobadas { get; set; }
    /// <summary>Calibración, parámetros u observaciones (obligatorio si no se aprueban)</summary>
    public string? Observaciones { get; set; }
}

public class ChecklistPreventivoRequest
{
    public List<ResultadoActividadRequest> Resultados { get; set; } = new();
    public string? TipoRevision { get; set; }
    public bool? CodigoFallaEncontrado { get; set; }
    public string? CodigoFalla { get; set; }
    public bool? CodigoFallaResuelto { get; set; }
    public string? Notas { get; set; }
}

public class ResultadoActividadRequest
{
    public int Id { get; set; }
    public string? Resultado { get; set; }
    public string? Observacion { get; set; }
}

public class IniciarPreventivoRequest
{
    public int VehiculoId { get; set; }
    public decimal? Horometro { get; set; }
    /// <summary>El taller detectó que se alcanzaron las horas antes del plazo (el sistema no lee ni predice las horas)</summary>
    public bool PorHoras { get; set; }
}

public class AjustarPreventivoRequest
{
    public DateTime Fecha { get; set; }
}

public class CancelarElectricoRequest
{
    public string? Motivo { get; set; }
}

/// <summary>Equipo eléctrico en la lista (estado operativo y preventivo)</summary>
public class EquipoElectricoDto
{
    public int VehiculoId { get; set; }
    public required string Codigo { get; set; }
    public string? NumeroEconomico { get; set; }
    public int TipoId { get; set; }
    public string? Tipo { get; set; }
    public string? Area { get; set; }
    public string? Marca { get; set; }
    public string? Modelo { get; set; }
    public string? NumeroSerie { get; set; }
    public required string EstadoEquipo { get; set; }
    public string? SubestadoEquipo { get; set; }
    /// <summary>Estado de la orden abierta (Pendiente de aceptación, En reparación, Por firmar…)</summary>
    public string? EstadoOrden { get; set; }
    public int? OrdenId { get; set; }
    public string? OrdenFolio { get; set; }
    public string? OrdenTipo { get; set; }
    public DateTime? UltimoPreventivo { get; set; }
    public DateTime? ProximoPreventivo { get; set; }
    /// <summary>Programado, Pendiente, En proceso, Vencido</summary>
    public required string EstadoPreventivo { get; set; }
    public int? DiasParaVencer { get; set; }
    public decimal? Horometro { get; set; }
    public decimal? HorasDesdePreventivo { get; set; }
    public int? HorasPreventivo { get; set; }
    public int PeriodicidadDias { get; set; }
    public List<string> Acciones { get; set; } = new();
}

public class EquiposElectricosDto
{
    public string? Proveedor { get; set; }
    public int? ProveedorId { get; set; }
    public int Activas { get; set; }
    public int Capacidad { get; set; }
    public List<EquipoElectricoDto> Equipos { get; set; } = new();
}

/// <summary>Checklist preventivo de un tipo para configurarlo (Administrador)</summary>
public class ChecklistPreventivoTipoDto
{
    public int TipoVehiculoId { get; set; }
    public string? Tipo { get; set; }
    public List<CategoriaChecklistDto> Categorias { get; set; } = new();
}

public class CategoriaChecklistDto
{
    public int? Id { get; set; }
    public int Numero { get; set; }
    public string Nombre { get; set; } = "";
    public List<ActividadChecklistDto> Actividades { get; set; } = new();
}

public class ActividadChecklistDto
{
    public int? Id { get; set; }
    public string? Numero { get; set; }
    public string Descripcion { get; set; } = "";
}

/// <summary>Indicadores del Dashboard para equipos eléctricos (EQE-12)</summary>
public class IndicadoresElectricosDto
{
    public int TotalEquipos { get; set; }
    public int Operativos { get; set; }
    public int FueraDeServicio { get; set; }
    public List<FueraServicioTipoDto> FueraPorTipo { get; set; } = new();
    public double? HorasPromedioFueraServicio { get; set; }
    public int PreventivosAlDia { get; set; }
    public double CumplimientoPreventivos { get; set; }
    public int PreventivosVencidos { get; set; }
    public int PreventivosProximos { get; set; }
    public int Activas { get; set; }
    public int Capacidad { get; set; }
    public string? Proveedor { get; set; }
    public List<FallasEquipoDto> FallasRecurrentes { get; set; } = new();
    /// <summary>Fallas más frecuentes del diagnóstico (catálogo), últimos 180 días</summary>
    public List<ConteoFallaDto> FallasPorComponente { get; set; } = new();
    public List<ConteoFallaDto> FallasPorCategoria { get; set; } = new();
    public List<ConteoFallaDto> FallasPorTipoFalla { get; set; } = new();
}

public class ConteoFallaDto
{
    public required string Nombre { get; set; }
    public string? Detalle { get; set; }
    public int Total { get; set; }
}

public class FueraServicioTipoDto
{
    public required string Tipo { get; set; }
    public int Correctivo { get; set; }
    public int Preventivo { get; set; }
}

public class FallasEquipoDto
{
    public int VehiculoId { get; set; }
    public required string Equipo { get; set; }
    public string? Tipo { get; set; }
    public int Correctivos { get; set; }
}
