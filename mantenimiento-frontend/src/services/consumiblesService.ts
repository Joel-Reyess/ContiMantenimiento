import httpClient from './httpClient';

export interface Consumible {
  id: number;
  codigo: string;
  nombre: string;
  categoria?: string;
  unidad: string;
  stockActual: number;
  stockMinimo: number;
  stockMaximo?: number;
  costoUnitario?: number;
  alertaActiva: boolean;
  activo: boolean;
  /** Versión 2 (EQE-25): dueño del material (null = Continental) y destino del inventario */
  propietarioEmpresaId?: number | null;
  propietario?: string | null;
  /** Contenedor, Electrico o null (general) */
  destino?: string | null;
}

/** Al guardar: propietario 0 = Continental; destino '' = general */
export type ConsumibleGuardar = Omit<Partial<Consumible>, 'destino'> & { destino?: string };

export const DESTINOS_INVENTARIO = [
  { value: '', label: 'General (ambos flujos)' },
  { value: 'Contenedor', label: 'Contenedores' },
  { value: 'Electrico', label: 'Equipos eléctricos' }
];

export const textoDestino = (d?: string | null) => (d === 'Electrico' ? 'Equipos eléctricos' : d === 'Contenedor' ? 'Contenedores' : 'General');

export const consumiblesService = {
  /** destino: Contenedor, Electrico o General (sin destino) */
  getAll(params?: { activo?: boolean; bajoStock?: boolean; q?: string; destino?: string }) {
    const search = new URLSearchParams();
    if (params?.destino) search.append('destino', params.destino);
    if (params?.activo !== undefined) search.append('activo', String(params.activo));
    if (params?.bajoStock !== undefined) search.append('bajoStock', String(params.bajoStock));
    if (params?.q) search.append('q', params.q);
    const qs = search.toString();
    return httpClient.get<Consumible[]>(`/consumibles${qs ? `?${qs}` : ''}`);
  },

  getDisponibles() {
    return httpClient.get<Consumible[]>('/consumibles/disponibles');
  },

  create(payload: ConsumibleGuardar) {
    return httpClient.post('/consumibles', payload);
  },

  update(id: number, payload: ConsumibleGuardar) {
    return httpClient.put(`/consumibles/${id}`, payload);
  },

  ajustar(id: number, tipo: 'ajuste+' | 'ajuste-', cantidad: number, comentario?: string) {
    return httpClient.post(`/consumibles/${id}/ajuste`, { tipo, cantidad, comentario });
  },

  registrarConsumo(id: number, data: { ordenTrabajoId?: number; reporteId?: number; cantidad: number; comentario?: string }) {
    return httpClient.post(`/consumibles/${id}/consumo`, data);
  },

  getAlertas() {
    return httpClient.get<Consumible[]>('/consumibles/alertas');
  },

  /** Elimina el artículo y su historial de movimientos. Solo administradores. */
  delete(id: number) {
    return httpClient.delete<string>(`/consumibles/${id}`);
  }
};

export default consumiblesService;
