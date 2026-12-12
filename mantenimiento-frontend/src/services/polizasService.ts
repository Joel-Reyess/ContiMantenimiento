import httpClient from './httpClient';

/**
 * Pólizas del proveedor de equipos eléctricos (versión 2, 04-dic, EQE-30): póliza preventiva por empresa y año con una
 * línea por área (monto anual y equipos cubiertos) y su saldo; póliza de correctivos aparte (archivo y vigencia, sin
 * saldo). Las carga y ajusta el Administrador; el Encargado del taller solo consulta.
 */
export type TipoPoliza = 'Preventivo' | 'Correctivo';

export interface PolizaArea {
  id: number;
  areaId: number;
  area: string;
  montoAnual: number;
  equiposCubiertos: number;
  equiposActivos: number;
  cuotaMensual: number;
  cuotaEquipo: number;
  saldo: number;
  descontado: number;
  /** Normal, Bajo o Insuficiente */
  estadoSaldo: string;
}

export interface Poliza {
  id: number;
  empresaId: number;
  empresa?: string;
  tipo: TipoPoliza;
  anio: number;
  fechaInicio: string;
  fechaFin: string;
  documentoUrl?: string;
  documentoNombre?: string;
  notas?: string;
  activa: boolean;
  /** Vigente, Por iniciar, Vencida… */
  vigencia: string;
  diasParaVencer: number;
  montoTotal: number;
  saldoTotal: number;
  areas: PolizaArea[];
  creadoPor?: string;
  createdAt: string;
}

export interface Polizas {
  proveedor?: string;
  proveedorId?: number;
  saldoEmpresa: number;
  polizas: Poliza[];
  puedeEditar: boolean;
}

export interface PolizaAreaGuardar {
  areaId: number;
  montoAnual: number;
  equiposCubiertos: number;
}

export interface PolizaGuardar {
  tipo: TipoPoliza;
  anio: number;
  /** yyyy-mm-dd */
  fechaInicio: string;
  fechaFin: string;
  notas?: string;
  activa: boolean;
  areas: PolizaAreaGuardar[];
}

export interface MovimientoPoliza {
  id: number;
  polizaAreaId: number;
  area?: string;
  /** Asignacion, Ajuste, Descuento, Reversion */
  tipo: string;
  monto: number;
  saldoResultante: number;
  folioPago?: string;
  folioOrden?: string;
  vehiculoCodigo?: string;
  motivo?: string;
  usuario?: string;
  fecha: string;
}

const formulario = (datos: PolizaGuardar, documento?: File | null) => {
  const fd = new FormData();
  fd.append('datos', JSON.stringify(datos));
  if (documento) fd.append('documento', documento);
  return fd;
};

export const polizasService = {
  listar: () => httpClient.get<Polizas>('/polizas'),
  crear: (datos: PolizaGuardar, documento?: File | null) => httpClient.uploadFile<Poliza>('/polizas', formulario(datos, documento)),
  editar: (id: number, datos: PolizaGuardar, documento?: File | null) =>
    httpClient.uploadFile<Poliza>(`/polizas/${id}`, formulario(datos, documento), 'PUT'),
  /** monto con signo: positivo suma al saldo del área, negativo resta (motivo obligatorio) */
  ajustar: (polizaAreaId: number, monto: number, motivo: string) =>
    httpClient.post<MovimientoPoliza>('/polizas/ajustes', { polizaAreaId, monto, motivo }),
  movimientos: (filtro: { polizaId?: number; polizaAreaId?: number }) => {
    const qs = new URLSearchParams();
    if (filtro.polizaId) qs.append('polizaId', String(filtro.polizaId));
    if (filtro.polizaAreaId) qs.append('polizaAreaId', String(filtro.polizaAreaId));
    const s = qs.toString();
    return httpClient.get<MovimientoPoliza[]>(`/polizas/movimientos${s ? `?${s}` : ''}`);
  }
};
