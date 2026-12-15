import httpClient from './httpClient';
import type { ApiResponse } from '@/interfaces';
import type { DocumentoOrden, EstadoValidacion, FotoEvidencia, GarantiaOrden, RefaccionOrden, SalidaMalEstado } from './ordenElectricaService';

/** Flujo de 7 etapas y Zona de Transición (PDF 23-oct-2026) */

/** sinproveedor (Reporte 6): la orden espera en SELECCIÓN porque ninguna empresa está disponible (morado oscuro) */
export type EstadoEtapa = 'completada' | 'pendiente' | 'rechazada' | 'bloqueada' | 'sinproveedor' | 'inactiva';

export interface EtapaFlujo {
  clave:
    | 'REPORTE' | 'INSPECCION' | 'TRASLADO' | 'SELECCION' | 'TALLER' | 'TRASLADO_RETORNO' | 'VALIDACION' | 'DISPONIBLE'
    // Flujo de equipos eléctricos, versión 2 (04-dic): correctivo REPORTE › ACEPTACION › INSPECCION_PREVIA ›
    // REPARACION (bloqueada «Espera refacción») › PRUEBAS › TRASLADO_AREA › APROBACION_ENTREGA › DISPONIBLE ›
    // [APROBACION_FINAL si se pidió pieza]; preventivo INICIO › TRASLADO_TALLER › CHECKLIST › TRASLADO_AREA ›
    // APROBACION_ENTREGA › VALIDACION › ORDEN_PAGO. LIBERACION y COMPLETADO quedan de la versión anterior.
    | 'ACEPTACION' | 'INSPECCION_PREVIA' | 'REPARACION' | 'PRUEBAS' | 'TRASLADO_AREA' | 'LIBERACION'
    | 'INICIO' | 'TRASLADO_TALLER' | 'CHECKLIST' | 'COMPLETADO'
    | 'APROBACION_ENTREGA' | 'ORDEN_PAGO' | 'APROBACION_FINAL';
  nombre: string;
  estado: EstadoEtapa;
  etiqueta?: string;
  responsable?: string;
  mensaje?: string;
  fecha?: string;
}

export interface ItemFlujo {
  tipo: 'checklist' | 'componente';
  id: number;
  checklistItemId?: number;
  nombre: string;
  cantidad?: number;
  notas?: string;
  reportadoPorTaller: boolean;
}

export interface HistorialFlujo {
  fecha: string;
  etapa: string;
  accion: string;
  usuario?: string;
  rol?: string;
  detalle?: string;
  motivos: string[];
}

export type AccionFlujo =
  | 'validarReporte'
  | 'rechazarReporte'
  | 'corregirReporte'
  | 'cancelarReporte'
  | 'confirmarTraslado'
  | 'aceptarOrden'
  | 'iniciarReparacion'
  | 'agregarHallazgo'
  | 'terminarReparacion'
  | 'confirmarRetorno'
  | 'validarReparacion'
  /** Reporte 6: vista previa de la etapa SELECCIÓN y reasignación (Administrador y Gerente) */
  | 'verSeleccion'
  | 'reasignarProveedor'
  // Flujo de equipos eléctricos (versión 2, 04-dic: el Líder aprueba la entrega desde su cuenta)
  | 'aceptarElectrico'
  | 'cancelarElectrico'
  | 'reasignarElectrico'
  | 'confirmarIngresoTaller'
  | 'inspeccionPrevia'
  /** En reparación: marcar cada falla resuelta (o por qué no) y agregar fallas encontradas; va con terminarReparacion */
  | 'fallasReparacion'
  | 'registrarPruebas'
  | 'checklistPreventivo'
  | 'reclasificarCorrectivo'
  | 'confirmarTrasladoArea'
  /** Versión anterior (22-nov): ya no vienen del servidor */
  | 'liberarEquipo'
  | 'subirDocumentoEntrega'
  | 'imprimirFormatoEntrega'
  // Versión 2 (04-dic)
  /** En reparación: el técnico solicita una pieza (la orden pasa a En espera de refacción) */
  | 'solicitarRefaccion'
  /** Fotos del antes y del después (técnico responsable, con el equipo en el taller) */
  | 'subirEvidencia'
  /** Líder del área: aprueba o rechaza (con motivo) la entrega desde su cuenta */
  | 'aprobarEntrega'
  | 'rechazarEntrega'
  /** Administrador: aprueba la entrega en lugar del Líder (motivo obligatorio) */
  | 'aprobarEntregaAdmin'
  /** Administrador: valida los ítems intervenidos del preventivo y lo aprueba (orden de pago) */
  | 'validarPreventivo'
  | 'rechazoDefinitivo'
  /** Taller (técnico o Encargado): responde los ítems observados */
  | 'responderObservacion'
  /** Administrador: aprobación final del correctivo que pidió pieza */
  | 'aprobacionFinal'
  | 'marcarGarantia';

/** Opción simple (Líderes del área, técnicos de la empresa) */
export interface OpcionElectrico {
  id: number;
  nombre: string;
}

/** Falla del diagnóstico estructurado (inspección previa y reparación) */
export interface FallaDiagnostico {
  id: number;
  categoria: string;
  componenteId?: number;
  /** Nombre del componente del catálogo, o el texto escrito si es «Otro» */
  componente: string;
  tipoFalla: string;
  esOtro: boolean;
  observacion?: string;
  resuelta: boolean;
  fechaResuelta?: string;
  /** Por qué no se resolvió (o nota de la resolución) */
  observacionResolucion?: string;
  registradaPor?: string;
  fecha: string;
  /** Fotos del antes y del después de esta falla */
  fotos?: FotoEvidencia[];
}

/** Actividad del checklist preventivo con su resultado, salida, validación y fotos */
export interface ActividadResultado {
  id: number;
  numero: string;
  descripcion: string;
  resultado?: 'Bueno' | 'Malo' | null;
  observacion?: string;
  /** Mal estado: Reparación menor o Requiere reparación */
  salida?: SalidaMalEstado | null;
  /** Validación del Administrador de los ítems intervenidos */
  estadoValidacion?: EstadoValidacion | null;
  observacionValidacion?: string;
  respuestaTaller?: string;
  fechaRespuesta?: string;
  fotos?: FotoEvidencia[];
}

/** Datos propios del flujo de equipos eléctricos en el seguimiento de la orden */
export interface ElectricoInfo {
  esPreventivo: boolean;
  /** Operativo o Fuera de servicio */
  estadoEquipo: string;
  /** Pendiente de ingreso, En reparación o En mantenimiento */
  subestadoEquipo?: string;
  numeroEconomico?: string;
  horometro?: number;
  empresa?: string;
  tecnico?: string;
  diagnostico?: string;
  resultadoPruebas?: string;
  trabajoRealizado?: string;
  tipoRevision?: string;
  codigoFallaEncontrado?: boolean;
  codigoFalla?: string;
  codigoFallaResuelto?: boolean;
  /** Entrega aprobada (versión 2: por el Líder desde su cuenta o por el Administrador con motivo) y equipo Operativo */
  fechaAprobacionEntrega?: string;
  /** Quién aprobó la entrega (versión anterior: técnico que registró la firma) */
  aproboEntrega?: string;
  /** Líder del área que aprobó (versión anterior: el que firmó el documento físico) */
  liderFirma?: string;
  fechaDocumentoEntrega?: string;
  /** Pendiente de aceptación, Aceptada por ingresar, Inspección previa, En reparación, En espera de refacción,
   *  En pruebas, En proceso, Por aprobar entrega, Disponible, En validación, Completado, Rechazado, Cancelada */
  estadoOrden?: string;
  /** Síntoma con el que se reportó (catálogo: Código/error, No prende...) */
  tipoReporte?: string;
  fechaFinReparacion?: string;
  /** Preventivo reclasificado a correctivo */
  fechaReclasificacion?: string;
  motivoReclasificacion?: string;
  /** El horómetro solo lo ven el técnico y el Administrador */
  verHorometro?: boolean;
  fallas?: FallaDiagnostico[];
  /** Líderes del área del equipo (solo cuando toca registrar la firma) */
  lideresArea?: OpcionElectrico[];
  /** Técnicos de la empresa para reasignar (solo el Administrador) */
  tecnicos?: OpcionElectrico[];
  documentos: { id: number; url: string; nombreArchivo: string; tipoContenido?: string; tamano: number; subidoPor?: string; fecha: string }[];
  checklist: { numero: number; nombre: string; actividades: ActividadResultado[] }[];
  activas: number;
  capacidad: number;

  // ===== Versión 2 (04-dic) =====
  /** La entrega la aprobó el Administrador en lugar del Líder */
  aprobadaPorAdmin?: boolean;
  motivoAprobacionAdmin?: string;
  fechaEnValidacion?: string;
  /** Correctivo que pidió pieza: requiere la aprobación final del Administrador */
  requiereAprobacionFinal?: boolean;
  fechaAprobacionFinal?: string;
  aproboFinal?: string;
  fechaRechazoDefinitivo?: string;
  motivoRechazoDefinitivo?: string;
  /** Encargado del taller (contacto) */
  encargado?: string;
  telefonoEncargado?: string;
  /** Montos de la póliza: solo Administrador y Encargado del taller */
  verMontos?: boolean;
  cuotaPreventivo?: number;
  areaPoliza?: string;
  montoOrdenPago?: number;
  folioOrdenPago?: string;
  refacciones?: RefaccionOrden[];
  documentosOrden?: DocumentoOrden[];
  /** Días que lleva la orden en espera de refacción */
  diasEnEspera?: number;
  garantia?: GarantiaOrden;
  itemsIntervenidos?: number;
  itemsAprobados?: number;
  itemsObservados?: number;
  folioReporte?: string;
  area?: string;

  // ===== Orden de trabajo en el formato del proveedor (VES-FMT-12, EQE-33) =====
  marca?: string;
  modelo?: string;
  numeroSerie?: string;
  fechaOrden?: string;
  /** Ingreso al taller (o la aceptación si aún no se confirma el ingreso) */
  fechaInicioTrabajo?: string;
  /** Pruebas aprobadas (correctivo) o checklist terminado (preventivo) */
  fechaTerminoTrabajo?: string;
  /** Materiales de la orden sumados por artículo (las piezas entran al registrar su factura) */
  refaccionesInstaladas?: { cantidad: number; numeroParte?: string; descripcion: string }[];
}

export interface Flujo {
  /** Contenedor (8 etapas) o Electrico (equipos eléctricos) */
  flujo?: 'Contenedor' | 'Electrico';
  electrico?: ElectricoInfo;
  reporteId?: number;
  reporteFolio?: string;
  ordenId?: number;
  ordenFolio?: string;
  vehiculoId?: number;
  vehiculoCodigo?: string;
  vehiculoTipo?: string;
  cancelada: boolean;
  etapas: EtapaFlujo[];
  acciones: AccionFlujo[];
  bloqueo?: string;
  items: ItemFlujo[];
  reportadoPorNombre?: string;
  reporteDescripcion?: string;
  reportePrioridad?: number;
  reportePuedeOperar?: boolean;
  reporteTipoMantenimiento?: string;
  ultimoRechazo?: HistorialFlujo;
  historial: HistorialFlujo[];
}

export interface ZonaCapacidad {
  zona: 'danados' | 'reparados';
  nombre: string;
  ocupados: number;
  capacidad: number;
  disponibles: number;
  semaforo: 'verde' | 'amarillo' | 'rojo';
  alertaDesde: number;
  enFila: number;
}

export interface CapacidadZonas {
  danados: ZonaCapacidad;
  reparados: ZonaCapacidad;
}

export interface AlertaCapacidad {
  zona: 'danados' | 'reparados';
  nivel: 'preventiva' | 'saturada';
  mensaje: string;
  ocupados: number;
  capacidad: number;
}

export interface ResultadoFlujo {
  mensaje: string;
  ordenId?: number;
  ordenFolio?: string;
  alerta?: AlertaCapacidad | null;
}

export interface UnidadZona {
  ordenId: number;
  ordenFolio: string;
  reporteId?: number;
  reporteFolio?: string;
  vehiculoId: number;
  vehiculoCodigo: string;
  vehiculoTipo?: string;
  descripcion?: string;
  tecnico?: string;
  prioridad: number;
  desde: string;
  posicionFila?: number;
  sinEspacio: boolean;
  /** Empresa proveedora asignada (Reporte 6) */
  empresaId?: number;
  empresa?: string;
  /** En la zona sin empresa: espera en SELECCIÓN */
  sinProveedor?: boolean;
  /** La empresa está en su capacidad máxima de órdenes activas */
  capacidadLlena?: boolean;
  acciones: AccionFlujo[];
}

export interface ReportePorInspeccionar {
  reporteId: number;
  folio: string;
  vehiculoCodigo: string;
  vehiculoTipo?: string;
  descripcion?: string;
  reportadoPor?: string;
  fecha: string;
  /** 0 pendiente, 2 rechazado */
  estado: number;
}

export interface ZonaTransicion {
  capacidad: CapacidadZonas;
  porInspeccionar: ReportePorInspeccionar[];
  porTrasladar: UnidadZona[];
  enZonaDanados: UnidadZona[];
  porEntregar: UnidadZona[];
  enZonaReparados: UnidadZona[];
}

export interface MotivoRechazo {
  tipo: 'checklist' | 'componente';
  id: number;
}

export interface ItemReporte {
  checklistItemId: number;
  cantidad?: number;
  notas?: string;
}

export interface CorregirReporte {
  descripcion?: string;
  prioridad?: number;
  /** Correctivo o Preventivo: decide si la unidad puede operar (PDF 06-nov) */
  tipoMantenimiento?: string;
  items?: ItemReporte[];
  observaciones?: string;
}

/** Refacción o consumible usado en la orden (PDF 29-oct, 5.1) */
export interface MaterialOrden {
  id: number;
  consumibleId: number;
  codigo: string;
  nombre: string;
  categoria?: string;
  esRefaccion: boolean;
  unidad: string;
  cantidad: number;
  costoUnitario: number;
  subtotal: number;
  /** Ya se descontó del inventario (al terminar la reparación): no se edita */
  descontado: boolean;
  fechaDescuento?: string;
  stockActual: number;
}

export interface MaterialesOrden {
  ordenId: number;
  ordenFolio: string;
  editable: boolean;
  bloqueo?: string;
  /** Equipos eléctricos: no se muestra hasta que el equipo está en el taller */
  oculto?: boolean;
  aplicaGarantia: boolean;
  items: MaterialOrden[];
  totalRefacciones: number;
  totalConsumibles: number;
  total: number;
}

/** Situación de una empresa para la asignación automática (Reporte 6) */
export interface EmpresaSeleccion {
  id: number;
  nombre: string;
  identificador?: string;
  activa: boolean;
  tienePresupuesto: boolean;
  asignado: number;
  utilizado: number;
  saldo: number;
  /** Disponible, Preventivo, Agotado, Sin presupuesto */
  estadoFinanciero: string;
  activas: number;
  capacidad: number;
  semaforoCapacidad: 'verde' | 'amarillo' | 'rojo';
  elegible: boolean;
  motivo?: string;
  /** Disponible, Inactiva, Sin presupuesto, Capacidad máxima, Sin técnicos */
  disponibilidad: string;
  tecnicos: { id: number; nombre: string; ordenes: number }[];
}

export interface ActividadCosto {
  checklistItemId?: number;
  descripcion: string;
  cantidad: number;
  costoUnitario: number;
  subtotal: number;
}

/** Vista previa de la etapa SELECCIÓN de una orden */
export interface SeleccionOrden {
  ordenId: number;
  ordenFolio: string;
  vehiculoCodigo?: string;
  estado: 'pendiente' | 'asignada' | 'sinDisponibilidad' | 'aceptada';
  empresa?: EmpresaSeleccion;
  tecnicoId?: number;
  tecnico?: string;
  fechaSeleccion?: string;
  fechaSinProveedor?: string;
  costosAplicables: ActividadCosto[];
  costoEstimado: number;
  puedeReasignar: boolean;
  empresas: EmpresaSeleccion[];
  historial: HistorialFlujo[];
}

export const flujoService = {
  capacidad: () => httpClient.get<CapacidadZonas>('/flujo/capacidad'),
  guardarCapacidad: (danados: number, reparados: number) =>
    httpClient.put<CapacidadZonas>('/flujo/capacidad', { danados, reparados }),
  zona: () => httpClient.get<ZonaTransicion>('/flujo/zona'),
  deOrden: (id: number) => httpClient.get<Flujo>(`/flujo/orden/${id}`),
  deReporte: (id: number) => httpClient.get<Flujo>(`/flujo/reporte/${id}`),

  validarReporte: (id: number, observaciones?: string): Promise<ApiResponse<ResultadoFlujo>> =>
    httpClient.post<ResultadoFlujo>(`/flujo/reportes/${id}/validar`, { observaciones }),
  /** Cancela el reporte en INSPECCIÓN (PDF 06-nov); el motivo es obligatorio */
  cancelarReporte: (id: number, motivo: string) =>
    httpClient.post<ResultadoFlujo>(`/flujo/reportes/${id}/cancelar`, { motivo }),
  rechazarReporte: (id: number, motivos: MotivoRechazo[], observacion?: string) =>
    httpClient.post<ResultadoFlujo>(`/flujo/reportes/${id}/rechazar`, { motivos, observacion }),
  corregirReporte: (id: number, cambios: CorregirReporte) =>
    httpClient.post<ResultadoFlujo>(`/flujo/reportes/${id}/corregir`, cambios),

  confirmarTraslado: (ordenId: number) => httpClient.post<ResultadoFlujo>(`/flujo/ordenes/${ordenId}/traslado`),
  aceptar: (ordenId: number) => httpClient.post<ResultadoFlujo>(`/flujo/ordenes/${ordenId}/aceptar`),
  hallazgos: (ordenId: number, items: ItemReporte[]) =>
    httpClient.post<ResultadoFlujo>(`/flujo/ordenes/${ordenId}/hallazgos`, { items }),
  confirmarRetorno: (ordenId: number) => httpClient.post<ResultadoFlujo>(`/flujo/ordenes/${ordenId}/retorno`),
  seleccion: (ordenId: number) => httpClient.get<SeleccionOrden>(`/flujo/ordenes/${ordenId}/seleccion`),
  reasignar: (ordenId: number, empresaId: number, tecnicoId: number | undefined, motivo: string) =>
    httpClient.post<ResultadoFlujo>(`/flujo/ordenes/${ordenId}/seleccion/reasignar`, { empresaId, tecnicoId, motivo }),
  validarReparacion: (ordenId: number, aprobado: boolean, motivos: MotivoRechazo[] = [], observacion?: string) =>
    httpClient.post<ResultadoFlujo>(`/flujo/ordenes/${ordenId}/validar`, { aprobado, motivos, observacion }),

  materiales: (ordenId: number) => httpClient.get<MaterialesOrden>(`/flujo/ordenes/${ordenId}/materiales`),
  /** Reemplaza los materiales aún no descontados */
  guardarMateriales: (ordenId: number, items: { consumibleId: number; cantidad: number }[]) =>
    httpClient.put<MaterialesOrden>(`/flujo/ordenes/${ordenId}/materiales`, { items }),
};
