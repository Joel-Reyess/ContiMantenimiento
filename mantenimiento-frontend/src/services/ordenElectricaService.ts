import httpClient from './httpClient';
import type { ApiResponse } from '@/interfaces';
import type { ResultadoFlujo } from './flujoService';
import { esErrorDeRed, MENSAJE_ENVIO_ARCHIVO } from '@/lib/archivos';

/**
 * Acciones de la orden del flujo de equipos eléctricos, versión 2 (correo del cliente del 04-dic, EQE-24 a EQE-32):
 * aprobación de la entrega por el Líder desde su cuenta, fotos del antes y del después, refacciones (cotización →
 * orden de compra → factura → inventario), validación del Administrador, aprobación final y garantía.
 */

export type MomentoFoto = 'Antes' | 'Despues';

/** Foto del antes o del después (no se modifica; registra usuario, fecha y hora) */
export interface FotoEvidencia {
  id: number;
  url: string;
  momento?: MomentoFoto | string;
  diagnosticoFallaId?: number;
  preventivoResultadoId?: number;
  subidoPor?: string;
  fecha: string;
}

export const MAX_FOTOS_POR_MOMENTO = 3;
export const EXTENSIONES_FOTO = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];
export const MAX_BYTES_FOTO = 15 * 1024 * 1024;
export const EXTENSIONES_DOCUMENTO = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.xlsx', '.xls', '.docx', '.doc', '.xml'];
export const MAX_BYTES_DOCUMENTO = 15 * 1024 * 1024;

export type EstadoRefaccion =
  | 'EnEspera' | 'CotizacionEnviada' | 'CotizacionRechazada' | 'OrdenCompraEmitida' | 'PiezaRecibida' | 'EnInventario' | 'Cancelada';

export type AccionRefaccion =
  | 'subirCotizacion' | 'cancelar' | 'aceptarCotizacion' | 'rechazarCotizacion' | 'piezaRecibida' | 'aceptarFactura' | 'fechaEstimada';

/** Pieza solicitada en un correctivo y su avance (EQE-25) */
export interface RefaccionOrden {
  id: number;
  pieza: string;
  numeroParte?: string;
  cantidad: number;
  cantidadRecibida: number;
  motivo?: string;
  estado: EstadoRefaccion | string;
  estadoTexto: string;
  fechaEstimadaLlegada?: string;
  motivoRechazo?: string;
  consumibleId?: number;
  consumible?: string;
  solicitadoPor?: string;
  fechaSolicitud: string;
  fechaCotizacion?: string;
  fechaOrdenCompra?: string;
  fechaPiezaRecibida?: string;
  fechaEntradaInventario?: string;
  diasEnEspera: number;
  /** Lo que el usuario puede hacer con esta pieza (según su rol y el estado) */
  acciones: (AccionRefaccion | string)[];
}

/** Documento de la OT: cotización, orden de compra o factura */
export interface DocumentoOrden {
  id: number;
  tipo: 'Cotizacion' | 'OrdenCompra' | 'Factura' | string;
  tipoTexto: string;
  url: string;
  nombreArchivo: string;
  tipoContenido?: string;
  tamano: number;
  refaccionOrdenId?: number;
  pieza?: string;
  subidoPor?: string;
  fecha: string;
}

/** Garantía de reparaciones (EQE-32) */
export interface GarantiaOrden {
  diasGarantia: number;
  /** El equipo volvió a fallar dentro de los días de garantía de una reparación anterior */
  posible: boolean;
  ordenAnteriorFolio?: string;
  ordenAnteriorId?: number;
  fechaReparacionAnterior?: string;
  marcada: boolean;
  fecha?: string;
  nota?: string;
  marcadaPor?: string;
}

export interface ArticuloInventario {
  id: number;
  codigo: string;
  nombre: string;
  unidad?: string;
  stockActual: number;
  destino?: string;
  propietarioEmpresaId?: number;
  propietario?: string;
}

export type EstadoValidacion = 'Pendiente' | 'Aprobado' | 'Observado';
export type SalidaMalEstado = 'ReparacionMenor' | 'RequiereReparacion';

export const TEXTO_SALIDA: Record<SalidaMalEstado, string> = {
  ReparacionMenor: 'Reparación menor',
  RequiereReparacion: 'Requiere reparación',
};

export interface SolicitarRefaccion {
  pieza: string;
  numeroParte?: string;
  cantidad: number;
  motivo: string;
  fechaEstimadaLlegada?: string;
}

/** Entrada a inventario de la pieza: un artículo existente o uno nuevo */
export interface AceptarFactura {
  consumibleId?: number;
  nuevoNombre?: string;
  nuevoCodigo?: string;
  nuevaUnidad?: string;
  cantidad: number;
}

/** Resultado de subir una foto: si falló la red, la foto se queda en la cola para reintentar */
export interface ResultadoFoto {
  ok: boolean;
  foto?: FotoEvidencia;
  mensaje?: string;
  /** No hubo respuesta del servidor: se puede reintentar con la misma foto */
  red?: boolean;
}

const base = '/equipos-electricos/ordenes';

const subir = (ruta: string, archivo: File, campo = 'archivo'): Promise<ApiResponse<ResultadoFlujo>> => {
  const fd = new FormData();
  fd.append(campo, archivo);
  return httpClient.uploadFile<ResultadoFlujo>(ruta, fd);
};

export const ordenElectricaService = {
  // ----- Aprobación de la entrega (EQE-24) -----
  /** El Líder del área aprueba (sin motivo); el Administrador aprueba en su lugar con motivo */
  aprobarEntrega: (id: number, motivo?: string) => httpClient.post<ResultadoFlujo>(`${base}/${id}/aprobar-entrega`, motivo ? { motivo } : {}),
  rechazarEntrega: (id: number, motivo: string) => httpClient.post<ResultadoFlujo>(`${base}/${id}/rechazar-entrega`, { motivo }),

  // ----- Validación del Administrador, aprobación final y garantía (EQE-29, EQE-32) -----
  guardarValidacion: (id: number, items: { id: number; estado: EstadoValidacion; observacion?: string }[]) =>
    httpClient.put<ResultadoFlujo>(`${base}/${id}/validacion`, { items }),
  responderObservacion: (id: number, itemId: number, respuesta: string) =>
    httpClient.post<ResultadoFlujo>(`${base}/${id}/validacion/${itemId}/respuesta`, { respuesta }),
  aprobarPreventivo: (id: number, aprobarTodos: boolean) => httpClient.post<ResultadoFlujo>(`${base}/${id}/aprobar-preventivo`, { aprobarTodos }),
  rechazoDefinitivo: (id: number, motivo: string) => httpClient.post<ResultadoFlujo>(`${base}/${id}/rechazo-definitivo`, { motivo }),
  aprobacionFinal: (id: number) => httpClient.post<ResultadoFlujo>(`${base}/${id}/aprobacion-final`),
  marcarGarantia: (id: number, nota?: string) => httpClient.post<ResultadoFlujo>(`${base}/${id}/garantia`, { nota }),

  // ----- Evidencia fotográfica (EQE-26) -----
  /**
   * Sube una foto del antes o del después. Sin fallaId ni resultadoId queda «suelta» (foto del antes de una falla que aún
   * no se guarda: inspección previa o falla nueva en reparación) y su id se manda con la falla.
   */
  subirFoto: async (id: number, foto: File, momento: MomentoFoto, opciones: { fallaId?: number; resultadoId?: number } = {}): Promise<ResultadoFoto> => {
    const fd = new FormData();
    fd.append('foto', foto);
    fd.append('momento', momento);
    if (opciones.fallaId) fd.append('fallaId', String(opciones.fallaId));
    if (opciones.resultadoId) fd.append('resultadoId', String(opciones.resultadoId));
    try {
      const r = await httpClient.uploadFile<FotoEvidencia>(`${base}/${id}/evidencias`, fd);
      if (r.success && r.data) return { ok: true, foto: r.data };
      // httpClient traduce "Failed to fetch" a este mensaje: sin respuesta, se puede reintentar
      return { ok: false, mensaje: r.message || 'No se pudo subir la foto', red: r.message === MENSAJE_ENVIO_ARCHIVO };
    } catch (e) {
      return { ok: false, mensaje: MENSAJE_ENVIO_ARCHIVO, red: esErrorDeRed(e) };
    }
  },

  // ----- Refacciones (EQE-25) -----
  solicitarRefaccion: (id: number, datos: SolicitarRefaccion) => httpClient.post<ResultadoFlujo>(`${base}/${id}/refacciones`, datos),
  subirCotizacion: (id: number, refaccionId: number, archivo: File) => subir(`${base}/${id}/refacciones/${refaccionId}/cotizacion`, archivo),
  /** El Administrador acepta la cotización subiendo la orden de compra */
  aceptarCotizacion: (id: number, refaccionId: number, ordenCompra: File) => subir(`${base}/${id}/refacciones/${refaccionId}/aceptar-cotizacion`, ordenCompra),
  rechazarCotizacion: (id: number, refaccionId: number, motivo: string) =>
    httpClient.post<ResultadoFlujo>(`${base}/${id}/refacciones/${refaccionId}/rechazar-cotizacion`, { motivo }),
  cancelarRefaccion: (id: number, refaccionId: number, motivo: string) =>
    httpClient.post<ResultadoFlujo>(`${base}/${id}/refacciones/${refaccionId}/cancelar`, { motivo }),
  /** El taller marca la pieza como recibida con su factura */
  piezaRecibida: (id: number, refaccionId: number, factura: File) => subir(`${base}/${id}/refacciones/${refaccionId}/pieza-recibida`, factura),
  aceptarFactura: (id: number, refaccionId: number, datos: AceptarFactura) =>
    httpClient.post<ResultadoFlujo>(`${base}/${id}/refacciones/${refaccionId}/aceptar-factura`, datos),
  fechaEstimada: (id: number, refaccionId: number, fecha: string | null) =>
    httpClient.put<ResultadoFlujo>(`${base}/${id}/refacciones/${refaccionId}/fecha-estimada`, { fecha }),
  /** Artículos del inventario para relacionar la pieza recibida (Administrador) */
  inventario: (buscar?: string) =>
    httpClient.get<ArticuloInventario[]>(`/equipos-electricos/inventario${buscar?.trim() ? `?buscar=${encodeURIComponent(buscar.trim())}` : ''}`),
};

/** Color del estado de la orden eléctrica (versión 2) */
export function colorEstadoOrdenElectrica(estado?: string): string {
  switch (estado) {
    case 'Pendiente de aceptación':
    case 'Aceptada, por ingresar':
    case 'Aceptada por ingresar':
      return '#ff8c00';
    case 'Inspección previa':
    case 'En reparación':
    case 'En pruebas':
      return '#ff2d37';
    case 'En espera de refacción':
      return '#004eaf';
    case 'En proceso':
      return '#1f6fd1';
    case 'Por aprobar entrega':
      return '#9a6700';
    case 'En validación':
      return '#6f42c1';
    case 'Disponible':
    case 'Completado':
    case 'Cerrada':
      return '#2db928';
    case 'Rechazado':
    case 'Cancelada':
      return '#646464';
    default:
      return '#969696';
  }
}

export function colorEstadoRefaccion(estado: string): string {
  switch (estado) {
    case 'EnEspera': return '#ff8c00';
    case 'CotizacionEnviada': return '#1f6fd1';
    case 'CotizacionRechazada': return '#ff2d37';
    case 'OrdenCompraEmitida': return '#004eaf';
    case 'PiezaRecibida': return '#9a6700';
    case 'EnInventario': return '#2db928';
    default: return '#969696';
  }
}

/** Formato de moneda de la póliza (montos solo para Administrador y Encargado del taller) */
export const moneda = (n?: number | null) =>
  n == null ? '—' : n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Fotos de un momento (antes o después) de una falla o actividad */
export const fotosDe = (fotos: FotoEvidencia[] | undefined, momento: MomentoFoto) => (fotos ?? []).filter((f) => f.momento === momento);

export function extensionValida(nombre: string, extensiones: string[]) {
  const n = nombre.toLowerCase();
  return extensiones.some((e) => n.endsWith(e));
}
