import httpClient from './httpClient';
import type { ResultadoFlujo } from './flujoService';

/** Flujo de mantenimiento para equipos eléctricos (montacargas, tuggers y traspaletas; versión final 22-nov, EQE-01 a EQE-16) */

export type EstadoPreventivo = 'Programado' | 'Pendiente' | 'En proceso' | 'Vencido' | 'Completado';

export interface EquipoElectrico {
  vehiculoId: number;
  codigo: string;
  numeroEconomico?: string;
  tipoId: number;
  tipo?: string;
  area?: string;
  marca?: string;
  modelo?: string;
  numeroSerie?: string;
  /** Operativo o Fuera de servicio */
  estadoEquipo: string;
  /** Pendiente de ingreso, En reparación o En mantenimiento */
  subestadoEquipo?: string;
  /** Estado de la orden abierta (Pendiente de aceptación, En reparación, Por firmar...) */
  estadoOrden?: string;
  ordenId?: number;
  ordenFolio?: string;
  ordenTipo?: string;
  ultimoPreventivo?: string;
  proximoPreventivo?: string;
  estadoPreventivo: EstadoPreventivo;
  diasParaVencer?: number;
  /** Solo lo reciben el técnico y el Administrador */
  horometro?: number;
  horasDesdePreventivo?: number;
  horasPreventivo?: number;
  periodicidadDias: number;
  /** reportar, iniciarPreventivo, solicitarPreventivo, ajustarFecha, resolverSolicitud */
  acciones: string[];
  // ===== Versión 2 (04-dic) =====
  areaId?: number;
  activo?: boolean;
  /** Lectura del horómetro en el último preventivo y próximo servicio por horas (lectura + 5000 h) */
  horometroUltimoPreventivo?: number;
  proximoServicioHoras?: number;
  /** Solicitud de preventivo anticipado/adicional pendiente o autorizada */
  solicitud?: SolicitudPreventivo | null;
  /** Ya tuvo un preventivo este mes (el siguiente requiere autorización del Administrador) */
  preventivoEnElMes?: boolean;
  /** Montos: solo Administrador y Encargado del taller */
  cuotaEquipo?: number | null;
  saldoArea?: number | null;
}

export interface EquiposElectricos {
  proveedor?: string;
  proveedorId?: number;
  activas: number;
  capacidad: number;
  equipos: EquipoElectrico[];
  /** El usuario ve montos (Administrador o Encargado del taller) */
  verMontos?: boolean;
  /** Solicitudes de preventivo por autorizar (Administrador) */
  solicitudesPendientes?: number;
}

/** Preventivo anticipado (llegó a las horas antes de la fecha) o adicional (segundo del mes), lo autoriza el Administrador (EQE-28) */
export type TipoSolicitudPreventivo = 'Anticipado' | 'Adicional';

export interface SolicitudPreventivo {
  id: number;
  vehiculoId: number;
  equipo?: string;
  area?: string;
  tipo: TipoSolicitudPreventivo;
  motivo: string;
  horometro?: number;
  /** Pendiente, Autorizada, Rechazada, Usada */
  estado: string;
  solicitadoPor?: string;
  fechaSolicitud: string;
  resueltaPor?: string;
  fechaResolucion?: string;
  motivoRechazo?: string;
  ordenId?: number;
  ordenFolio?: string;
}

/** Resultado de una acción sobre varios equipos (los omitidos llevan el motivo) */
export interface SeleccionResultado {
  procesados: number;
  omitidos: string[];
}

/** Perfil del usuario en el flujo eléctrico (EQE-23) */
export interface PerfilElectrico {
  esTecnicoElectrico: boolean;
  esEncargado: boolean;
  verMontos: boolean;
  areaId?: number;
  area?: string;
}

/** Algo que el usuario tiene que atender (EQE-31) */
export interface Pendiente {
  clave: string;
  tipo: string;
  titulo: string;
  mensaje: string;
  url?: string;
  urgente: boolean;
  fecha?: string;
  ordenId?: number;
  vehiculoId?: number;
}

export interface Pendientes {
  total: number;
  urgentes: number;
  items: Pendiente[];
}

export interface ConfigElectrico {
  diasGarantia: number;
}

export interface ActividadChecklist {
  id?: number;
  numero?: string;
  descripcion: string;
}

export interface CategoriaChecklist {
  id?: number;
  numero: number;
  nombre: string;
  actividades: ActividadChecklist[];
}

export interface ChecklistPreventivoTipo {
  tipoVehiculoId: number;
  tipo?: string;
  categorias: CategoriaChecklist[];
}

export interface IndicadoresElectricos {
  totalEquipos: number;
  operativos: number;
  fueraDeServicio: number;
  fueraPorTipo: { tipo: string; correctivo: number; preventivo: number }[];
  horasPromedioFueraServicio?: number;
  preventivosAlDia: number;
  cumplimientoPreventivos: number;
  preventivosVencidos: number;
  preventivosProximos: number;
  activas: number;
  capacidad: number;
  proveedor?: string;
  fallasRecurrentes: { vehiculoId: number; equipo: string; tipo?: string; correctivos: number }[];
  /** Fallas más frecuentes del diagnóstico (catálogo), últimos 180 días */
  fallasPorComponente?: ConteoFalla[];
  fallasPorCategoria?: ConteoFalla[];
  fallasPorTipoFalla?: ConteoFalla[];
}

export interface ConteoFalla {
  nombre: string;
  /** Categoría del componente */
  detalle?: string;
  total: number;
}

/** Listas del catálogo de fallas */
export type ListaCatalogo = 'TipoReporte' | 'Categoria' | 'Componente' | 'TipoFalla';

export interface OpcionCatalogo {
  id: number;
  lista: ListaCatalogo;
  /** Solo componentes: tipo de equipo eléctrico y categoría */
  tipoVehiculoId?: number;
  categoria?: string;
  nombre: string;
  orden: number;
  activo: boolean;
}

export interface CatalogoFallas {
  tiposReporte: OpcionCatalogo[];
  categorias: OpcionCatalogo[];
  tiposFalla: OpcionCatalogo[];
  componentes: OpcionCatalogo[];
}

/** Falla registrada como «Otro» que el Administrador aún no revisa */
export interface FallaOtro {
  id: number;
  ordenId: number;
  ordenFolio?: string;
  equipo?: string;
  tipoVehiculoId?: number;
  tipo?: string;
  categoria: string;
  descripcion: string;
  tipoFalla?: string;
  registradaPor?: string;
  fecha: string;
}

export interface OpcionCatalogoGuardar {
  lista?: ListaCatalogo;
  tipoVehiculoId?: number;
  categoria?: string;
  nombre: string;
  activo?: boolean;
}

export const electricosService = {
  listar: () => httpClient.get<EquiposElectricos>('/equipos-electricos'),
  /** porHoras: el taller confirma que se alcanzaron las horas (p. ej. 5000 h) antes del plazo */
  iniciarPreventivo: (vehiculoId: number, horometro: number, porHoras = false) =>
    httpClient.post<ResultadoFlujo>('/equipos-electricos/preventivos/iniciar', { vehiculoId, horometro, porHoras }),
  /** fecha en formato yyyy-mm-dd (día del próximo preventivo) */
  ajustarProximo: (vehiculoId: number, fecha: string) =>
    httpClient.put<EquipoElectrico>(`/equipos-electricos/${vehiculoId}/proximo-preventivo`, { fecha }),
  checklist: (tipoId: number) => httpClient.get<ChecklistPreventivoTipo>(`/equipos-electricos/checklist/${tipoId}`),
  guardarChecklist: (tipoId: number, checklist: ChecklistPreventivoTipo) =>
    httpClient.put<ChecklistPreventivoTipo>(`/equipos-electricos/checklist/${tipoId}`, checklist),
  indicadores: () => httpClient.get<IndicadoresElectricos>('/equipos-electricos/indicadores'),

  // ----- Catálogo de fallas -----
  /** Opciones activas para elegir (componentes del tipo si se da); todas=true (Administrador) incluye las inactivas */
  catalogo: (tipoVehiculoId?: number, todas = false) => {
    const qs = new URLSearchParams();
    if (tipoVehiculoId) qs.append('tipoVehiculoId', String(tipoVehiculoId));
    if (todas) qs.append('todas', 'true');
    const s = qs.toString();
    return httpClient.get<CatalogoFallas>(`/equipos-electricos/catalogo${s ? `?${s}` : ''}`);
  },
  crearOpcion: (opcion: OpcionCatalogoGuardar) =>
    httpClient.post<OpcionCatalogo>('/equipos-electricos/catalogo', { activo: true, ...opcion }),
  /** Renombra o activa/desactiva (las opciones no se borran, para conservar el historial) */
  editarOpcion: (id: number, nombre: string, activo: boolean) =>
    httpClient.put<OpcionCatalogo>(`/equipos-electricos/catalogo/${id}`, { nombre, activo }),
  otros: () => httpClient.get<FallaOtro[]>('/equipos-electricos/catalogo/otros'),
  /** Convierte la falla «Otro» en componente del catálogo (con el nombre editado o el texto del técnico) */
  agregarOtro: (fallaId: number, nombre?: string) =>
    httpClient.post<OpcionCatalogo>(`/equipos-electricos/catalogo/otros/${fallaId}/agregar`, { nombre }),
  descartarOtro: (fallaId: number) => httpClient.post<boolean>(`/equipos-electricos/catalogo/otros/${fallaId}/descartar`),

  // ----- Versión 2: preventivo anticipado / adicional (EQE-28) -----
  solicitarPreventivo: (vehiculoId: number, tipo: TipoSolicitudPreventivo, motivo: string, horometro?: number) =>
    httpClient.post<SolicitudPreventivo>('/equipos-electricos/preventivos/solicitudes', { vehiculoId, tipo, motivo, horometro }),
  solicitudes: (soloPendientes = false) =>
    httpClient.get<SolicitudPreventivo[]>(`/equipos-electricos/preventivos/solicitudes${soloPendientes ? '?pendientes=true' : ''}`),
  autorizarSolicitud: (id: number) => httpClient.post<SolicitudPreventivo>(`/equipos-electricos/preventivos/solicitudes/${id}/autorizar`),
  rechazarSolicitud: (id: number, motivo: string) =>
    httpClient.post<SolicitudPreventivo>(`/equipos-electricos/preventivos/solicitudes/${id}/rechazar`, { motivo }),

  // ----- Selección múltiple del Administrador (EQE-22) -----
  cambiarArea: (ids: number[], areaId: number) => httpClient.post<SeleccionResultado>('/equipos-electricos/equipos/area', { ids, areaId }),
  /** fecha yyyy-mm-dd */
  ajustarFechas: (ids: number[], fecha: string) => httpClient.post<SeleccionResultado>('/equipos-electricos/equipos/fecha-preventivo', { ids, fecha }),
  /** Los que tienen historial se dan de baja (se conservan en sus órdenes); los demás se borran; con orden abierta se omiten */
  eliminarEquipos: (ids: number[]) => httpClient.post<SeleccionResultado>('/equipos-electricos/equipos/eliminar', { ids }),

  // ----- Perfil, pendientes y configuración (EQE-23, EQE-31, EQE-32) -----
  perfil: () => httpClient.get<PerfilElectrico>('/equipos-electricos/perfil'),
  pendientes: () => httpClient.get<Pendientes>('/equipos-electricos/pendientes'),
  config: () => httpClient.get<ConfigElectrico>('/equipos-electricos/config'),
  guardarConfig: (config: ConfigElectrico) => httpClient.put<ConfigElectrico>('/equipos-electricos/config', config),
};

/** Colores del estado de la orden (tabla "Estados de la orden de trabajo" del documento) */
export function colorEstadoOrden(estado?: string): string {
  switch (estado) {
    case 'Pendiente de aceptación':
    case 'Aceptada, por ingresar':
      return '#ff8c00';
    case 'Inspección previa':
    case 'En reparación':
    case 'En pruebas':
      return '#ff2d37';
    case 'En proceso':
      return '#1f6fd1';
    case 'Por firmar':
    case 'Por aprobar entrega':
      return '#9a6700';
    case 'Liberada, pendiente de documento':
    case 'En validación':
      return '#004eaf';
    case 'En espera de refacción':
      return '#7a3db8';
    case 'Disponible':
    case 'Completado':
    case 'Cerrada':
      return '#2db928';
    default:
      return '#969696';
  }
}

/** Colores del diagrama del preventivo */
export const COLOR_PREVENTIVO: Record<string, string> = {
  Programado: '#1f2d55',
  Pendiente: '#ff8c00',
  'En proceso': '#1f6fd1',
  Completado: '#2db928',
  Vencido: '#4b1f6f',
};

/** Operativo verde; fuera de servicio rojo (pendiente de ingreso naranja) */
export function colorEstadoEquipo(estado: string, subestado?: string): string {
  if (estado === 'Operativo') return '#2db928';
  if (subestado === 'Pendiente de ingreso') return '#ff8c00';
  if (subestado === 'En mantenimiento') return '#1f6fd1';
  if (subestado === 'En espera de refacción') return '#7a3db8';
  return '#ff2d37';
}

/** "2026-12-20T00:00:00" → "20/12/2026" sin mover el día por la zona horaria (son fechas sin hora) */
export function fechaDia(valor?: string): string {
  if (!valor) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(valor);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : valor;
}

/** Montos con 2 decimales (se guardan con 4) */
export const moneda = (n?: number | null) =>
  n === undefined || n === null ? '—' : Number(n).toLocaleString('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Avisa a la campana de pendientes que algo cambió (acciones en otras pantallas) */
export const refrescarPendientes = () => window.dispatchEvent(new Event('pendientes:refresh'));

export const horas = (n?: number) => (n === undefined || n === null ? '—' : `${Number(n).toLocaleString('es-MX', { maximumFractionDigits: 1 })} h`);
