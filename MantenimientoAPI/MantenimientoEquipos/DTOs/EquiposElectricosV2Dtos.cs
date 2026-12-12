namespace MantenimientoEquipos.DTOs;

// Flujo de equipos eléctricos, versión 2 (04-dic-2026, EQE-21 a EQE-32)

/// <summary>Lo que el front necesita saber del usuario en el flujo eléctrico</summary>
public class PerfilElectricoDto
{
    /// <summary>Técnico de la empresa proveedora de equipos eléctricos (no ve Zona de Transición ni Archivo técnico)</summary>
    public bool EsTecnicoElectrico { get; set; }
    /// <summary>Encargado del taller del proveedor eléctrico</summary>
    public bool EsEncargado { get; set; }
    /// <summary>Ve montos (pólizas, cuotas, saldos y órdenes de pago): Administrador o Encargado del taller</summary>
    public bool VerMontos { get; set; }
    /// <summary>Área del Líder u Operador (solo ve los equipos de su área)</summary>
    public int? AreaId { get; set; }
    public string? Area { get; set; }
}

// ----- Entrega, validación y garantía -----

public class AprobarEntregaRequest
{
    /// <summary>Obligatorio cuando aprueba el Administrador en lugar del Líder</summary>
    public string? Motivo { get; set; }
}

public class ValidacionItemRequest
{
    public int Id { get; set; }
    /// <summary>Pendiente, Aprobado u Observado</summary>
    public string? Estado { get; set; }
    public string? Observacion { get; set; }
}

public class ValidacionRequest
{
    public List<ValidacionItemRequest> Items { get; set; } = new();
}

public class AprobarPreventivoRequest
{
    /// <summary>Atajo «Aprobar todos»: aprueba los ítems pendientes antes de aprobar el preventivo</summary>
    public bool AprobarTodos { get; set; }
}

public class RespuestaObservacionRequest
{
    public string? Respuesta { get; set; }
}

public class GarantiaRequest
{
    public string? Nota { get; set; }
}

// ----- Refacciones -----

public class SolicitarRefaccionRequest
{
    public string? Pieza { get; set; }
    public string? NumeroParte { get; set; }
    public decimal Cantidad { get; set; }
    public string? Motivo { get; set; }
    public DateTime? FechaEstimadaLlegada { get; set; }
}

public class AceptarFacturaRequest
{
    /// <summary>Artículo del inventario relacionado (o null para darlo de alta con NuevoNombre)</summary>
    public int? ConsumibleId { get; set; }
    public string? NuevoNombre { get; set; }
    public string? NuevoCodigo { get; set; }
    public string? NuevaUnidad { get; set; }
    /// <summary>Cantidad que entra al inventario (precargada con la solicitada; si llegó menos, la orden espera el faltante)</summary>
    public decimal Cantidad { get; set; }
}

public class FechaEstimadaRequest
{
    public DateTime? Fecha { get; set; }
}

/// <summary>Artículo del inventario para relacionar la pieza recibida</summary>
public class ArticuloInventarioDto
{
    public int Id { get; set; }
    public required string Codigo { get; set; }
    public required string Nombre { get; set; }
    public string? Unidad { get; set; }
    public decimal StockActual { get; set; }
    public string? Destino { get; set; }
    public int? PropietarioEmpresaId { get; set; }
    public string? Propietario { get; set; }
}

// ----- Preventivo anticipado / adicional -----

public class SolicitudPreventivoRequest
{
    public int VehiculoId { get; set; }
    /// <summary>Anticipado (por 5,000 h) o Adicional (segundo del mes)</summary>
    public string? Tipo { get; set; }
    public string? Motivo { get; set; }
    public decimal? Horometro { get; set; }
}

public class SolicitudPreventivoDto
{
    public int Id { get; set; }
    public int VehiculoId { get; set; }
    public string? Equipo { get; set; }
    public string? Area { get; set; }
    public required string Tipo { get; set; }
    public required string Motivo { get; set; }
    public decimal? Horometro { get; set; }
    public required string Estado { get; set; }
    public string? SolicitadoPor { get; set; }
    public DateTime FechaSolicitud { get; set; }
    public string? ResueltaPor { get; set; }
    public DateTime? FechaResolucion { get; set; }
    public string? MotivoRechazo { get; set; }
    public int? OrdenId { get; set; }
    public string? OrdenFolio { get; set; }
}

// ----- Selección múltiple en Vehículos Eléctricos -----

public class EquiposSeleccionRequest
{
    public List<int> Ids { get; set; } = new();
    public int? AreaId { get; set; }
    public DateTime? Fecha { get; set; }
}

public class SeleccionResultadoDto
{
    public int Procesados { get; set; }
    /// <summary>Equipos que no se pudieron procesar y por qué</summary>
    public List<string> Omitidos { get; set; } = new();
}

// ----- Pólizas y saldo por área -----

public class PolizaAreaRequest
{
    public int AreaId { get; set; }
    public decimal MontoAnual { get; set; }
    public int EquiposCubiertos { get; set; }
}

public class PolizaRequest
{
    /// <summary>Preventivo (con líneas por área y saldo) o Correctivo (solo archivo y vigencia)</summary>
    public string? Tipo { get; set; }
    public int Anio { get; set; }
    public DateTime FechaInicio { get; set; }
    public DateTime FechaFin { get; set; }
    public string? Notas { get; set; }
    public bool Activa { get; set; } = true;
    public List<PolizaAreaRequest> Areas { get; set; } = new();
}

public class AjustePolizaRequest
{
    public int PolizaAreaId { get; set; }
    /// <summary>Con signo: positivo suma al saldo, negativo resta</summary>
    public decimal Monto { get; set; }
    public string? Motivo { get; set; }
}

public class PolizaAreaDto
{
    public int Id { get; set; }
    public int AreaId { get; set; }
    public required string Area { get; set; }
    public decimal MontoAnual { get; set; }
    public int EquiposCubiertos { get; set; }
    /// <summary>Equipos eléctricos activos del área (base de la cuota por equipo)</summary>
    public int EquiposActivos { get; set; }
    public decimal CuotaMensual { get; set; }
    public decimal CuotaEquipo { get; set; }
    public decimal Saldo { get; set; }
    public decimal Descontado { get; set; }
    /// <summary>Normal, Bajo (cruzó el umbral) o Insuficiente (menor a la cuota por equipo)</summary>
    public required string EstadoSaldo { get; set; }
}

public class PolizaDto
{
    public int Id { get; set; }
    public int EmpresaId { get; set; }
    public string? Empresa { get; set; }
    public required string Tipo { get; set; }
    public int Anio { get; set; }
    public DateTime FechaInicio { get; set; }
    public DateTime FechaFin { get; set; }
    public string? DocumentoUrl { get; set; }
    public string? DocumentoNombre { get; set; }
    public string? Notas { get; set; }
    public bool Activa { get; set; }
    /// <summary>Vigente, Futura o Vencida</summary>
    public required string Vigencia { get; set; }
    public int DiasParaVencer { get; set; }
    public decimal MontoTotal { get; set; }
    public decimal SaldoTotal { get; set; }
    public List<PolizaAreaDto> Areas { get; set; } = new();
    public string? CreadoPor { get; set; }
    public DateTime CreatedAt { get; set; }
}

public class PolizasDto
{
    public string? Proveedor { get; set; }
    public int? ProveedorId { get; set; }
    /// <summary>Saldo de la empresa = suma de los saldos de sus áreas (pólizas preventivas vigentes)</summary>
    public decimal SaldoEmpresa { get; set; }
    public List<PolizaDto> Polizas { get; set; } = new();
    /// <summary>El usuario puede cargar y ajustar (Administrador); el Encargado del taller solo consulta</summary>
    public bool PuedeEditar { get; set; }
}

public class MovimientoPolizaDto
{
    public int Id { get; set; }
    public int PolizaAreaId { get; set; }
    public string? Area { get; set; }
    public required string Tipo { get; set; }
    public decimal Monto { get; set; }
    public decimal SaldoResultante { get; set; }
    public string? FolioPago { get; set; }
    public string? FolioOrden { get; set; }
    public string? VehiculoCodigo { get; set; }
    public string? Motivo { get; set; }
    public string? Usuario { get; set; }
    public DateTime Fecha { get; set; }
}

// ----- Pendientes y configuración -----

/// <summary>Algo que el usuario tiene que atender (EQE-31): contador, ventana emergente al entrar y «Mis pendientes»</summary>
public class PendienteDto
{
    /// <summary>Identificador estable (tipo + id) para no repetir la ventana emergente</summary>
    public required string Clave { get; set; }
    public required string Tipo { get; set; }
    public required string Titulo { get; set; }
    public required string Mensaje { get; set; }
    public string? Url { get; set; }
    /// <summary>Se muestra en la ventana emergente al entrar</summary>
    public bool Urgente { get; set; }
    public DateTime? Fecha { get; set; }
    public int? OrdenId { get; set; }
    public int? VehiculoId { get; set; }
}

public class PendientesDto
{
    public int Total { get; set; }
    public int Urgentes { get; set; }
    public List<PendienteDto> Items { get; set; } = new();
}

public class ConfigElectricoDto
{
    /// <summary>Días de garantía de una reparación (si el equipo vuelve a fallar dentro del plazo, el Administrador marca la cobertura)</summary>
    public int DiasGarantia { get; set; }
}
