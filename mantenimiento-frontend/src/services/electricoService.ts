import httpClient from './httpClient';
import type { ApiResponse } from '@/interfaces';
import type { ResultadoFlujo } from './flujoService';

/** Acciones de la orden en el flujo de equipos eléctricos (montacargas, tuggers y traspaletas; versión final 22-nov) */
export interface ResultadoChecklist {
  id: number;
  resultado?: 'Bueno' | 'Malo' | null;
  observacion?: string;
  /** Versión 2: en Mal estado, «ReparacionMenor» o «RequiereReparacion» */
  salida?: 'ReparacionMenor' | 'RequiereReparacion' | null;
}

export interface ChecklistPreventivoGuardar {
  resultados: ResultadoChecklist[];
  tipoRevision?: string;
  codigoFallaEncontrado?: boolean | null;
  codigoFalla?: string;
  codigoFallaResuelto?: boolean | null;
  notas?: string;
}

/** Una falla del diagnóstico: categoría › componente del catálogo (o «Otro» con texto) › tipo de falla */
export interface FallaRequest {
  categoria: string;
  componenteId?: number;
  esOtro: boolean;
  otro?: string;
  tipoFalla: string;
  observacion?: string;
  /** Versión 2: ids de las fotos del antes ya subidas (de 1 a 3) */
  fotosAntes?: number[];
}

export interface InspeccionPreviaRequest {
  /** Horómetro actual (obligatorio; solo lo ve el técnico) */
  horometro: number;
  /** Trabajo a realizar (opcional) */
  diagnostico?: string;
  fallas: FallaRequest[];
}

/** El Líder que firmó: de la lista del área, o su nombre si el área no tiene Líderes registrados */
export type FirmaLider = { liderId: number } | { nombreLider: string };

const base = '/equipos-electricos/ordenes';

export const electricoService = {
  aceptar: (id: number) => httpClient.post<ResultadoFlujo>(`${base}/${id}/aceptar`),
  ingresoTaller: (id: number) => httpClient.post<ResultadoFlujo>(`${base}/${id}/ingreso-taller`),
  inspeccionPrevia: (id: number, datos: InspeccionPreviaRequest) =>
    httpClient.post<ResultadoFlujo>(`${base}/${id}/inspeccion-previa`, datos),
  /** En reparación: otra falla encontrada */
  agregarFalla: (id: number, falla: FallaRequest) => httpClient.post<ResultadoFlujo>(`${base}/${id}/fallas`, falla),
  /** En reparación: resuelta, o por qué no se resolvió */
  resolverFalla: (id: number, fallaId: number, resuelta: boolean, observacion?: string) =>
    httpClient.put<ResultadoFlujo>(`${base}/${id}/fallas/${fallaId}`, { resuelta, observacion }),
  terminarReparacion: (id: number) => httpClient.post<ResultadoFlujo>(`${base}/${id}/terminar-reparacion`),
  pruebas: (id: number, aprobadas: boolean, observaciones?: string) =>
    httpClient.post<ResultadoFlujo>(`${base}/${id}/pruebas`, { aprobadas, observaciones }),
  checklist: (id: number, datos: ChecklistPreventivoGuardar, terminar = false) =>
    httpClient.put<ResultadoFlujo>(`${base}/${id}/checklist${terminar ? '?terminar=true' : ''}`, datos),
  /** Preventivo en proceso que reveló una falla: la misma orden pasa a correctiva */
  reclasificar: (id: number, motivo: string) => httpClient.post<ResultadoFlujo>(`${base}/${id}/reclasificar`, { motivo }),
  trasladoArea: (id: number) => httpClient.post<ResultadoFlujo>(`${base}/${id}/traslado-area`),
  /** El técnico registra la firma física del Líder y libera el equipo (queda Operativo; no se deshace) */
  liberar: (id: number, firma: FirmaLider) => httpClient.post<ResultadoFlujo>(`${base}/${id}/liberar`, firma),
  cancelar: (id: number, motivo: string) => httpClient.post<ResultadoFlujo>(`${base}/${id}/cancelar`, { motivo }),
  /** El Administrador reasigna la orden a otro técnico de la empresa */
  reasignar: (id: number, tecnicoId: number, motivo: string) =>
    httpClient.post<ResultadoFlujo>(`${base}/${id}/reasignar`, { tecnicoId, motivo }),
  documento: (id: number, archivos: File[]): Promise<ApiResponse<ResultadoFlujo>> => {
    const fd = new FormData();
    archivos.forEach((a) => fd.append('archivos', a));
    return httpClient.uploadFile<ResultadoFlujo>(`${base}/${id}/documento`, fd);
  },
};
