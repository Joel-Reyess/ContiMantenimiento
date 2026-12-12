import { useCallback, useEffect, useMemo, useState } from 'react';
import { Package, Plus, CheckCircle, XCircle, Loader2, RefreshCcw, Search, AlertTriangle, Warehouse, Check, Upload, Trash2, Pencil } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  Input,
  Modal,
  ModalFooter,
  SearchableSelect,
  type SearchableSelectOption,
  Select,
  Spinner,
  Textarea,
  useConfirm,
  useToast
} from '@/components/ui';
import { refaccionesService } from '@/services/refaccionesService';
import { ordenesService } from '@/services/ordenesService';
import { consumiblesService } from '@/services';
import { DESTINOS_INVENTARIO, textoDestino } from '@/services/consumiblesService';
import { empresasService, type Empresa } from '@/services/empresasService';
import type { SolicitudRefaccion } from '@/services/refaccionesService';
import type { Consumible } from '@/services';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { ExcelImportModal } from '@/components/excel/ExcelImportModal';
import { BotonExportar } from '@/components/excel/BotonExportar';
import { excelService } from '@/services/excelService';

type TabType = 'stock' | 'solicitudes';
type TipoFiltro = 'todos' | 'refacciones' | 'consumibles';

const estadoOpciones = [
  { value: '', label: 'Todos los estados' },
  { value: 'Pendiente', label: 'Pendiente' },
  { value: 'Aprobada', label: 'Aprobada' },
  { value: 'Rechazada', label: 'Rechazada' },
  { value: 'Entregada', label: 'Entregada' }
];

interface FormState {
  codigo: string;
  nombre: string;
  categoria?: string;
  unidad: string;
  stockActual: number;
  stockMinimo: number;
  stockMaximo?: number;
  costoUnitario: number;
  activo: boolean;
  /** Versión 2 (EQE-25): '0' = Continental o el id de la empresa; destino '' = general */
  propietario: string;
  destino: string;
}

/** Edición de un material: datos generales, propietario y destino (EQE-25) */
interface EditarMaterialForm {
  nombre: string;
  categoria: string;
  unidad: string;
  stockMinimo: string;
  propietario: string;
  destino: string;
}

interface CrearRefaccionForm {
  ordenTrabajoId: string;
  nombreRefaccion: string;
  numeroParte: string;
  cantidad: string;
  justificacion: string;
}

type OrdenOption = SearchableSelectOption<{
  folio?: string;
  vehiculoCodigo?: string;
  prioridad?: string;
}>;

type RefaccionStockOption = SearchableSelectOption<{ costo?: number; codigo?: string; stock?: number }>;

export function MaterialesUnificadoPage() {
  const { confirmar, pedirTexto } = useConfirm();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<TabType>('stock');
  const [tipoFiltro, setTipoFiltro] = useState<TipoFiltro>('todos');

  // Stock state
  const [items, setItems] = useState<Consumible[]>([]);
  const [loadingStock, setLoadingStock] = useState(true);
  const [q, setQ] = useState('');
  const [soloBajoStock, setSoloBajoStock] = useState(false);
  const [destinoFiltro, setDestinoFiltro] = useState('');
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [editando, setEditando] = useState<Consumible | null>(null);
  const [editForm, setEditForm] = useState<EditarMaterialForm>({ nombre: '', categoria: '', unidad: '', stockMinimo: '0', propietario: '0', destino: '' });
  const [showCreate, setShowCreate] = useState(false);
  const [showAdjust, setShowAdjust] = useState<Consumible | null>(null);
  const [savingStock, setSavingStock] = useState(false);
  const [errorStock, setErrorStock] = useState('');
  const { hasRole } = useAuth();
  // Eliminar solicitudes: solo administradores (estandarización de eliminación)
  const canEliminarSolicitud = hasRole(['SuperUsuario', 'Administrador']);
  const canImport = hasRole(['SuperUsuario', 'Administrador']);
  // El Técnico consulta el inventario y solicita materiales; aprobar, entregar y exportar es del Supervisor
  const puedeAprobar = hasRole(['SuperUsuario', 'Administrador', 'Supervisor']);
  // El Gerente de Mantenimiento registra refacciones y consumibles y autoriza ajustes (PDF 29-oct); eliminar sigue siendo de administración
  const puedeGestionarStock = hasRole(['SuperUsuario', 'Administrador', 'Supervisor']);
  const [importOpen, setImportOpen] = useState(false);
  const [mensajeExcel, setMensajeExcel] = useState<{ tipo: 'success' | 'destructive'; texto: string } | null>(null);
  const [form, setForm] = useState<FormState>({
    codigo: '',
    nombre: '',
    categoria: '',
    unidad: 'pieza',
    stockActual: 0,
    stockMinimo: 0,
    stockMaximo: undefined,
    costoUnitario: 0,
    activo: true,
    propietario: '0',
    destino: '',
  });
  const [ajuste, setAjuste] = useState<{ tipo: 'ajuste+' | 'ajuste-'; cantidad: number; comentario: string }>({
    tipo: 'ajuste+',
    cantidad: 1,
    comentario: '',
  });

  // Solicitudes state
  const [estadoFiltro, setEstadoFiltro] = useState('');
  const [refacciones, setRefacciones] = useState<SolicitudRefaccion[]>([]);
  const [loadingSolicitudes, setLoadingSolicitudes] = useState(false);
  const [errorSolicitudes, setErrorSolicitudes] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creando, setCreando] = useState(false);
  const [accionando, setAccionando] = useState(false);
  const [ordenSeleccionada, setOrdenSeleccionada] = useState<OrdenOption | null>(null);
  const [refaccionSeleccionada, setRefaccionSeleccionada] = useState<RefaccionStockOption | null>(null);
  const [formSolicitud, setFormSolicitud] = useState<CrearRefaccionForm>({
    ordenTrabajoId: '',
    nombreRefaccion: '',
    numeroParte: '',
    cantidad: '1',
    justificacion: ''
  });

  // Load stock
  const loadStock = async () => {
    try {
      setLoadingStock(true);
      const resp = await consumiblesService.getAll({ bajoStock: soloBajoStock, q: q.trim() || undefined, destino: destinoFiltro || undefined });
      if (resp.success && resp.data) setItems(resp.data as Consumible[]);
      else setItems([]);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingStock(false);
    }
  };

  // Load solicitudes
  const loadRefacciones = async () => {
    setLoadingSolicitudes(true);
    setErrorSolicitudes('');
    try {
      const res = await refaccionesService.getAll(estadoFiltro || undefined);
      if (res.success && res.data) {
        setRefacciones(res.data || []);
      } else {
        setRefacciones([]);
        setErrorSolicitudes(res.message || 'No se pudieron cargar las solicitudes');
      }
    } catch (err) {
      console.error(err);
      setErrorSolicitudes('No se pudo conectar con el servicio de refacciones');
      setRefacciones([]);
    } finally {
      setLoadingSolicitudes(false);
    }
  };

  useEffect(() => {
    loadStock();
    loadRefacciones();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadStock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [soloBajoStock, destinoFiltro]);

  // Propietario del material: Continental o una empresa proveedora (solo quien da de alta o edita)
  useEffect(() => {
    if (!puedeGestionarStock) return;
    void empresasService.getAll().then((r) => { if (r.success && r.data) setEmpresas(r.data); });
  }, [puedeGestionarStock]);

  const opcionesPropietario = useMemo(
    () => [{ value: '0', label: 'Continental' }, ...empresas.filter((e) => e.activo).map((e) => ({ value: String(e.id), label: e.nombre }))],
    [empresas]
  );

  const abrirEditar = (c: Consumible) => {
    setErrorStock('');
    setEditando(c);
    setEditForm({
      nombre: c.nombre,
      categoria: c.categoria || '',
      unidad: c.unidad,
      stockMinimo: String(c.stockMinimo ?? 0),
      propietario: c.propietarioEmpresaId ? String(c.propietarioEmpresaId) : '0',
      destino: c.destino || ''
    });
  };

  const guardarEdicion = async () => {
    if (!editando) return;
    if (!editForm.nombre.trim()) {
      setErrorStock('El nombre es obligatorio');
      return;
    }
    const minimo = Number(editForm.stockMinimo);
    if (!Number.isFinite(minimo) || minimo < 0) {
      setErrorStock('El stock mínimo no es válido');
      return;
    }
    setSavingStock(true);
    setErrorStock('');
    try {
      const resp = await consumiblesService.update(editando.id, {
        nombre: editForm.nombre.trim(),
        categoria: editForm.categoria.trim(),
        unidad: editForm.unidad.trim() || 'pieza',
        stockMinimo: minimo,
        propietarioEmpresaId: Number(editForm.propietario) || 0,
        destino: editForm.destino
      });
      if (resp.success) {
        toast.exito(`${editForm.nombre.trim()} actualizado`);
        setEditando(null);
        loadStock();
      } else setErrorStock(resp.message || 'No se pudo guardar');
    } catch {
      setErrorStock('Error al guardar');
    } finally {
      setSavingStock(false);
    }
  };

  // Filter stock by tipo
  const filteredStock = useMemo(() => {
    const term = q.toLowerCase();
    return items.filter((i) => {
      const matchesQuery =
        !term ||
        i.nombre.toLowerCase().includes(term) ||
        i.codigo.toLowerCase().includes(term) ||
        (i.categoria || '').toLowerCase().includes(term);

      const cat = (i.categoria || '').toLowerCase();
      const esRefaccion = cat.includes('refac');
      if (tipoFiltro === 'refacciones' && !esRefaccion) return false;
      if (tipoFiltro === 'consumibles' && esRefaccion) return false;
      return matchesQuery;
    });
  }, [items, q, tipoFiltro]);

  // Filter solicitudes by tipo
  const filteredSolicitudes = useMemo(() => {
    if (tipoFiltro === 'todos') return refacciones;
    // For solicitudes, we don't have a direct category, so show all
    return refacciones;
  }, [refacciones, tipoFiltro]);

  const fetchOrdenes = useCallback(async (busqueda: string): Promise<OrdenOption[]> => {
    try {
      const res = await ordenesService.getAll({
        busqueda: busqueda || undefined,
        page: 1,
        pageSize: 10
      });

      if (res.success && res.data) {
        const data: unknown = res.data as unknown;
        const items =
          (data as { items?: any[]; Items?: any[] }).items ||
          (data as { items?: any[]; Items?: any[] }).Items ||
          (Array.isArray(data) ? (data as unknown[]) : []);

        return (items as any[]).map((o) => ({
          value: o.id,
          label: `${o.folio || `Orden ${o.id}`}${o.vehiculoCodigo ? ` - ${o.vehiculoCodigo}` : ''}`,
          description: o.prioridadNombre || '',
          meta: {
            folio: o.folio,
            vehiculoCodigo: o.vehiculoCodigo,
            prioridad: o.prioridadNombre
          }
        }));
      }
    } catch (err) {
      console.error('No se pudieron cargar ordenes', err);
    }
    return [];
  }, []);

  const handleCreateStock = async () => {
    if (!form.codigo.trim() || !form.nombre.trim()) {
      setErrorStock('Codigo y nombre son obligatorios');
      return;
    }
    setSavingStock(true);
    setErrorStock('');
    try {
      const resp = await consumiblesService.create({
        codigo: form.codigo.trim(),
        nombre: form.nombre.trim(),
        categoria: form.categoria?.trim() || (tipoFiltro === 'refacciones' ? 'Refaccion' : undefined),
        unidad: form.unidad.trim() || 'pieza',
        stockActual: Number(form.stockActual) || 0,
        stockMinimo: Number(form.stockMinimo) || 0,
        stockMaximo: form.stockMaximo !== undefined ? Number(form.stockMaximo) || 0 : undefined,
        costoUnitario: Number(form.costoUnitario) || 0,
        activo: form.activo,
        propietarioEmpresaId: Number(form.propietario) || 0,
        destino: form.destino
      });
      if (resp.success) {
        setShowCreate(false);
        toast.exito(`${form.nombre.trim()} agregado al inventario`);
        setForm({
          codigo: '',
          nombre: '',
          categoria: '',
          unidad: 'pieza',
          stockActual: 0,
          stockMinimo: 0,
          stockMaximo: undefined,
          costoUnitario: 0,
          activo: true,
          propietario: '0',
          destino: '',
        });
        loadStock();
      } else setErrorStock(resp.message || 'No se pudo crear');
    } catch (err) {
      setErrorStock('Error al crear');
    } finally {
      setSavingStock(false);
    }
  };

  const handleAjuste = async () => {
    if (!showAdjust) return;
    if (ajuste.cantidad <= 0) {
      setErrorStock('Cantidad invalida');
      return;
    }
    setSavingStock(true);
    setErrorStock('');
    try {
      const resp = await consumiblesService.ajustar(
        showAdjust.id,
        ajuste.tipo,
        Number(ajuste.cantidad) || 0,
        ajuste.comentario?.trim() || undefined
      );
      if (resp.success) {
        toast.exito(`Stock de ${showAdjust.nombre} ajustado`);
        setShowAdjust(null);
        setAjuste({ tipo: 'ajuste+', cantidad: 1, comentario: '' });
        loadStock();
      } else setErrorStock(resp.message || 'No se pudo ajustar');
    } catch (err) {
      setErrorStock('Error al ajustar stock');
    } finally {
      setSavingStock(false);
    }
  };

  // Error de la ventana "Nueva solicitud": dentro de ella (antes iba al aviso de la pestaña, detrás de la ventana)
  const [errorVentanaSolicitud, setErrorVentanaSolicitud] = useState('');

  const handleCreateSolicitud = async () => {
    setErrorVentanaSolicitud('');
    if (!formSolicitud.ordenTrabajoId) {
      setErrorVentanaSolicitud('Selecciona una orden de trabajo.');
      return;
    }
    if (!(refaccionSeleccionada?.label || formSolicitud.nombreRefaccion).trim()) {
      setErrorVentanaSolicitud('Elige una refacción de la lista o escribe su nombre.');
      return;
    }
    setCreando(true);
    try {
      const costoEstimadoAuto = refaccionSeleccionada?.meta?.costo;
      const payload = {
        ordenTrabajoId: Number(formSolicitud.ordenTrabajoId),
        nombreRefaccion: (refaccionSeleccionada?.label || formSolicitud.nombreRefaccion).trim(),
        numeroParte: formSolicitud.numeroParte.trim() || refaccionSeleccionada?.meta?.codigo || undefined,
        cantidad: Number(formSolicitud.cantidad) || 1,
        justificacion: formSolicitud.justificacion.trim() || undefined,
        costoEstimado: costoEstimadoAuto
      };
      const res = await refaccionesService.create(payload);
      if (res.success) {
        setCreateOpen(false);
        setFormSolicitud({
          ordenTrabajoId: '',
          nombreRefaccion: '',
          numeroParte: '',
          cantidad: '1',
          justificacion: ''
        });
        setOrdenSeleccionada(null);
        setRefaccionSeleccionada(null);
        toast.exito(`Solicitud de ${payload.nombreRefaccion} enviada`);
        loadRefacciones();
      } else {
        setErrorVentanaSolicitud(res.message || 'No se pudo crear la solicitud');
      }
    } catch (err) {
      console.error(err);
      setErrorVentanaSolicitud('Error al crear la solicitud de refacción');
    } finally {
      setCreando(false);
    }
  };

  /** Ejecuta la acción y avisa éxito o error (antes el error de la API se ignoraba) */
  const doAccion = async (fn: () => Promise<unknown>, mensajeExito: string) => {
    setAccionando(true);
    setErrorSolicitudes('');
    try {
      const res = (await fn()) as { success?: boolean; message?: string } | undefined;
      if (res && res.success === false) toast.error(res.message || 'No se pudo completar la acción');
      else toast.exito(mensajeExito);
      await loadRefacciones();
    } catch (err) {
      console.error(err);
      setErrorSolicitudes('No se pudo completar la accion');
    } finally {
      setAccionando(false);
    }
  };

  const eliminarConsumible = async (c: Consumible) => {
    const ok = await confirmar({
      titulo: `Eliminar ${c.codigo}`,
      mensaje: `¿Eliminar "${c.nombre}" del inventario? También se borrará su historial de movimientos. Esta acción no se puede deshacer.`,
      textoConfirmar: 'Eliminar',
      tono: 'peligro'
    });
    if (!ok) return;
    try {
      const res = await consumiblesService.delete(c.id);
      if (res.success === false) toast.error(res.message || 'No se pudo eliminar el artículo');
      else toast.exito(res.message || `Artículo ${c.codigo} eliminado`);
      loadStock();
    } catch (err) {
      console.error(err);
      toast.error('No se pudo eliminar el artículo');
    }
  };

  const handleAprobar = (id: number) => doAccion(() => refaccionesService.aprobar(id, undefined), 'Solicitud aprobada');
  const handleEliminarSolicitud = async (item: { id: number; nombreRefaccion: string; cantidad: number }) => {
    const ok = await confirmar({
      titulo: 'Eliminar solicitud de refacción',
      mensaje: `¿Eliminar la solicitud de ${item.nombreRefaccion} (x${item.cantidad})? Esta acción no se puede deshacer y quedará registrada en la bitácora.`,
      textoConfirmar: 'Eliminar',
      tono: 'peligro'
    });
    if (!ok) return;
    doAccion(() => refaccionesService.delete(item.id), `Solicitud de ${item.nombreRefaccion} eliminada`);
  };

  const handleRechazar = async (id: number) => {
    const motivo = await pedirTexto({
      titulo: 'Rechazar solicitud de refacción',
      etiqueta: 'Motivo de rechazo',
      requerido: true,
      textoConfirmar: 'Rechazar',
      tono: 'peligro'
    });
    if (!motivo) return;
    doAccion(() => refaccionesService.rechazar(id, motivo), 'Solicitud rechazada');
  };
  const handleEntregar = (id: number) => doAccion(() => refaccionesService.marcarEntregada(id), 'Marcada como entregada');

  const badgeVariant = (estado: string) => {
    if (estado.toLowerCase().includes('pend')) return 'outline';
    if (estado.toLowerCase().includes('aprob')) return 'default';
    if (estado.toLowerCase().includes('rech')) return 'destructive';
    return 'secondary';
  };

  return (
    <div className="dashboard-wrapper space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-continental-gray-1">Materiales</p>
          <h1 className="text-3xl font-semibold text-continental-black">Refacciones y Consumibles</h1>
          <p className="text-continental-gray-1">Gestiona stock y solicitudes en un solo lugar.</p>
        </div>
      </header>

      {/* Tab Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-continental-gray-3 pb-3">
        <Button
          variant={activeTab === 'stock' ? 'default' : 'ghost'}
          onClick={() => setActiveTab('stock')}
          className="flex items-center gap-2"
        >
          <Warehouse className="h-4 w-4" />
          Stock de Materiales
        </Button>
        <Button
          variant={activeTab === 'solicitudes' ? 'default' : 'ghost'}
          onClick={() => setActiveTab('solicitudes')}
          className="flex items-center gap-2"
        >
          <Package className="h-4 w-4" />
          Solicitudes de Refacciones
        </Button>
      </div>

      {/* Type Filter */}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant={tipoFiltro === 'todos' ? 'default' : 'outline'}
          onClick={() => setTipoFiltro('todos')}
        >
          Todos
        </Button>
        <Button
          size="sm"
          variant={tipoFiltro === 'refacciones' ? 'default' : 'outline'}
          onClick={() => setTipoFiltro('refacciones')}
        >
          Refacciones
        </Button>
        <Button
          size="sm"
          variant={tipoFiltro === 'consumibles' ? 'default' : 'outline'}
          onClick={() => setTipoFiltro('consumibles')}
        >
          Consumibles
        </Button>
      </div>

      {/* Stock Tab Content */}
      {activeTab === 'stock' && (
        <div className="dashboard-card p-6 space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-md">
              <Search className="h-4 w-4 text-continental-gray-2 absolute left-4 top-1/2 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadStock()}
                placeholder="Buscar por codigo, nombre o categoria"
                className="w-full h-11 rounded-lg border border-continental-gray-3 pl-14 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-continental-yellow/70"
                style={{ paddingLeft: '3.5rem' }}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Select
                aria-label="Destino"
                data-testid="filtro-destino"
                value={destinoFiltro}
                onChange={setDestinoFiltro}
                options={[
                  { value: '', label: 'Todos los destinos' },
                  { value: 'Contenedor', label: 'Contenedores' },
                  { value: 'Electrico', label: 'Equipos eléctricos' },
                  { value: 'General', label: 'General' }
                ]}
              />
              <Button
                variant="outline"
                onClick={() => setSoloBajoStock((v) => !v)}
                className={cn(soloBajoStock && 'border-continental-yellow text-continental-yellow')}
              >
                <AlertTriangle className="h-4 w-4 mr-1" /> Bajo stock
              </Button>
              <Button variant="outline" onClick={loadStock}>
                <RefreshCcw className="h-4 w-4 mr-1" /> Actualizar
              </Button>
              {puedeAprobar && (
                <BotonExportar
                  onExportar={(formato) => { setMensajeExcel(null); return excelService.exportar('inventario', formato); }}
                  onError={(texto) => setMensajeExcel({ tipo: 'destructive', texto })}
                />
              )}
              {canImport && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setMensajeExcel(null);
                    setImportOpen(true);
                  }}
                >
                  <Upload className="h-4 w-4 mr-1" /> Importar
                </Button>
              )}
              {/* Dar de alta materiales: administración y Gerente de Mantenimiento */}
              {puedeGestionarStock && (
                <Button onClick={() => { setErrorStock(''); setShowCreate(true); }}>
                  <Plus className="h-4 w-4 mr-1" /> Nuevo
                </Button>
              )}
            </div>
          </div>

          {mensajeExcel && (
            <Alert variant={mensajeExcel.tipo} onClose={() => setMensajeExcel(null)}>
              <AlertDescription>{mensajeExcel.texto}</AlertDescription>
            </Alert>
          )}

          {loadingStock ? (
            <Spinner />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-continental-gray-3/60">
              <table className="min-w-full text-sm">
                <thead className="bg-continental-bg text-continental-gray-1 uppercase tracking-wide">
                  <tr>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Codigo</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Nombre</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Categoria</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Propietario</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Destino</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Unidad</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Stock</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Min</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Estado</th>
                    <th className="px-4 py-3 text-left font-semibold text-continental-black">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredStock.map((c) => {
                    const bajo = c.stockActual <= c.stockMinimo;
                    return (
                      <tr key={c.id} className="border-t border-continental-gray-3/60 hover:bg-continental-gray-4/40">
                        <td className="px-4 py-3 font-semibold text-continental-black">{c.codigo}</td>
                        <td className="px-4 py-3 text-continental-gray-1">{c.nombre}</td>
                        <td className="px-4 py-3 text-continental-gray-1">{c.categoria || 'N/D'}</td>
                        <td className="px-4 py-3 text-continental-gray-1" data-testid="propietario-material">{c.propietario || 'Continental'}</td>
                        <td className="px-4 py-3 text-continental-gray-1" data-testid="destino-material">{textoDestino(c.destino)}</td>
                        <td className="px-4 py-3 text-continental-gray-1">{c.unidad}</td>
                        <td className="px-4 py-3 text-continental-black">{c.stockActual}</td>
                        <td className="px-4 py-3 text-continental-gray-1">{c.stockMinimo}</td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              'inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold',
                              bajo ? 'bg-continental-red/15 text-continental-red' : 'bg-continental-green/15 text-continental-green'
                            )}
                          >
                            {bajo ? <AlertTriangle className="h-4 w-4" /> : <Check className="h-4 w-4" />}
                            {bajo ? 'Bajo' : 'OK'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex gap-2">
                            {/* Ajustar stock: administración y Gerente de Mantenimiento */}
                            {puedeGestionarStock && (
                              <Button size="sm" variant="outline" onClick={() => { setShowAdjust(c); setErrorStock(''); }}>
                                Ajustar
                              </Button>
                            )}
                            {puedeGestionarStock && (
                              <Button size="sm" variant="outline" aria-label={`Editar ${c.codigo}`} data-testid="editar-material" onClick={() => abrirEditar(c)}>
                                <Pencil className="h-4 w-4" />
                              </Button>
                            )}
                            {canImport && (
                              <Button
                                size="sm"
                                variant="outline"
                                aria-label={`Eliminar ${c.codigo}`}
                                className="border-red-300 text-red-700 hover:bg-red-50"
                                onClick={() => eliminarConsumible(c)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredStock.length === 0 && (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-continental-gray-1">
                        Sin resultados
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Solicitudes Tab Content */}
      {activeTab === 'solicitudes' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <Select options={estadoOpciones} value={estadoFiltro} onChange={(value) => setEstadoFiltro(value)} />
            <div className="flex gap-2">
              <Button variant="outline" onClick={loadRefacciones} className="flex items-center gap-2">
                <RefreshCcw className="h-4 w-4" />
                Actualizar
              </Button>
              <Button className="bg-continental-gradient text-white flex items-center gap-2" onClick={() => { setErrorVentanaSolicitud(''); setCreateOpen(true); }}>
                <Plus className="h-4 w-4" />
                Nueva solicitud
              </Button>
            </div>
          </div>

          {errorSolicitudes && (
            <Alert variant="destructive">
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{errorSolicitudes}</AlertDescription>
            </Alert>
          )}

          {loadingSolicitudes ? (
            <Spinner />
          ) : filteredSolicitudes.length === 0 ? (
            <Card className="p-6 text-center space-y-3">
              <p className="text-lg font-semibold text-continental-black">No hay solicitudes</p>
              <p className="text-continental-gray-1">Aun no se han solicitado refacciones.</p>
            </Card>
          ) : (
            <div className="space-y-3">
              {filteredSolicitudes.map((item) => (
                <Card key={item.id} className="px-8 py-7 border-l-4 border-continental-yellow">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-2 leading-relaxed">
                      <div className="flex items-center gap-2 mb-1">
                        <Package className="h-4 w-4 text-continental-yellow" />
                        <p className="font-semibold text-continental-black">{item.nombreRefaccion}</p>
                      </div>
                      <p className="text-sm text-continental-gray-1">
                        Orden: {item.ordenTrabajoFolio || item.ordenTrabajoId} - Cantidad: {item.cantidad}
                      </p>
                      <p className="text-xs text-continental-gray-2">
                        Solicitado: {new Date(item.fechaSolicitud).toLocaleString()} - Por: {item.solicitadoPorNombre || 'N/D'}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-3">
                      <Badge variant={badgeVariant(item.estado)}>{item.estado}</Badge>
                      <div className="flex gap-3">
                        {puedeAprobar && item.estado.toLowerCase().includes('pend') && (
                          <>
                            <Button size="sm" onClick={() => handleAprobar(item.id)} disabled={accionando} className="flex items-center gap-1">
                              <CheckCircle className="h-4 w-4" />
                              Aprobar
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => handleRechazar(item.id)} disabled={accionando} className="flex items-center gap-1 text-red-600">
                              <XCircle className="h-4 w-4" />
                              Rechazar
                            </Button>
                          </>
                        )}
                        {puedeAprobar && item.estado.toLowerCase().includes('aprob') && (
                          <Button size="sm" onClick={() => handleEntregar(item.id)} disabled={accionando} className="flex items-center gap-1">
                            <CheckCircle className="h-4 w-4" />
                            Entregar
                          </Button>
                        )}
                        {canEliminarSolicitud && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleEliminarSolicitud(item)}
                            disabled={accionando}
                            aria-label={`Eliminar solicitud ${item.nombreRefaccion}`}
                            title="Eliminar solicitud"
                            className="text-red-700 border-red-300 hover:bg-red-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Create Stock Modal */}
      {showCreate && (
        <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title="Nuevo material" description="Agrega refaccion o consumible al inventario.">
          <div className="space-y-4">
            {errorStock && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">{errorStock}</div>}
            <div className="grid md:grid-cols-2 gap-4">
              <Input label="Codigo" value={form.codigo} onChange={(e) => setForm((s) => ({ ...s, codigo: e.target.value }))} />
              <Input label="Nombre" value={form.nombre} onChange={(e) => setForm((s) => ({ ...s, nombre: e.target.value }))} />
              <Input label="Categoria" value={form.categoria || ''} onChange={(e) => setForm((s) => ({ ...s, categoria: e.target.value }))} placeholder="Ej: Refaccion, Consumible" />
              <Input label="Unidad" value={form.unidad} onChange={(e) => setForm((s) => ({ ...s, unidad: e.target.value }))} />
              <Input label="Stock actual" type="number" value={String(form.stockActual)} onChange={(e) => setForm((s) => ({ ...s, stockActual: Number(e.target.value) || 0 }))} />
              <Input label="Stock minimo" type="number" value={String(form.stockMinimo)} onChange={(e) => setForm((s) => ({ ...s, stockMinimo: Number(e.target.value) || 0 }))} />
              <Select label="Propietario" data-testid="propietario-nuevo" value={form.propietario} options={opcionesPropietario}
                onChange={(v) => setForm((s) => ({ ...s, propietario: v }))} />
              <Select label="Destino" data-testid="destino-nuevo" value={form.destino} options={DESTINOS_INVENTARIO}
                onChange={(v) => setForm((s) => ({ ...s, destino: v }))} />
            </div>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setShowCreate(false)}>Cancelar</Button>
            <Button onClick={handleCreateStock} disabled={savingStock}>
              {savingStock ? 'Guardando...' : 'Guardar'}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Editar material: datos, propietario y destino (EQE-25) */}
      {editando && (
        <Modal isOpen={!!editando} onClose={() => setEditando(null)} title={`Editar material - ${editando.codigo}`}
          description="El propietario es quien surte el material (Continental o el proveedor); el destino separa el inventario de contenedores y de equipos eléctricos.">
          <div className="space-y-4" data-testid="ventana-editar-material">
            {errorStock && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">{errorStock}</div>}
            <div className="grid md:grid-cols-2 gap-4">
              <Input label="Nombre" value={editForm.nombre} onChange={(e) => setEditForm((s) => ({ ...s, nombre: e.target.value }))} />
              <Input label="Categoria" value={editForm.categoria} onChange={(e) => setEditForm((s) => ({ ...s, categoria: e.target.value }))} />
              <Input label="Unidad" value={editForm.unidad} onChange={(e) => setEditForm((s) => ({ ...s, unidad: e.target.value }))} />
              <Input label="Stock minimo" type="number" value={editForm.stockMinimo} onChange={(e) => setEditForm((s) => ({ ...s, stockMinimo: e.target.value }))} />
              <Select label="Propietario" data-testid="propietario-editar" value={editForm.propietario}
                options={editForm.propietario !== '0' && !opcionesPropietario.some((o) => o.value === editForm.propietario)
                  ? [...opcionesPropietario, { value: editForm.propietario, label: editando.propietario || `Empresa ${editForm.propietario}` }]
                  : opcionesPropietario}
                onChange={(v) => setEditForm((s) => ({ ...s, propietario: v }))} />
              <Select label="Destino" data-testid="destino-editar" value={editForm.destino} options={DESTINOS_INVENTARIO}
                onChange={(v) => setEditForm((s) => ({ ...s, destino: v }))} />
            </div>
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button onClick={() => void guardarEdicion()} disabled={savingStock} data-testid="guardar-material">
              {savingStock ? 'Guardando...' : 'Guardar'}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Adjust Stock Modal */}
      {showAdjust && (
        <Modal isOpen={!!showAdjust} onClose={() => setShowAdjust(null)} title={`Ajustar stock - ${showAdjust.nombre}`}>
          <div className="space-y-4">
            {errorStock && <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">{errorStock}</div>}
            <div className="grid md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-continental-black mb-2">Tipo</label>
                <select
                  value={ajuste.tipo}
                  onChange={(e) => setAjuste((s) => ({ ...s, tipo: e.target.value as 'ajuste+' | 'ajuste-' }))}
                  className="w-full h-11 rounded-lg border border-continental-gray-3 px-3 text-sm"
                >
                  <option value="ajuste+">Entrada (+)</option>
                  <option value="ajuste-">Salida (-)</option>
                </select>
              </div>
              <Input label="Cantidad" type="number" value={String(ajuste.cantidad)} onChange={(e) => setAjuste((s) => ({ ...s, cantidad: Number(e.target.value) || 1 }))} />
            </div>
            <Input label="Comentario" value={ajuste.comentario} onChange={(e) => setAjuste((s) => ({ ...s, comentario: e.target.value }))} />
          </div>
          <ModalFooter>
            <Button variant="outline" onClick={() => setShowAdjust(null)}>Cancelar</Button>
            <Button onClick={handleAjuste} disabled={savingStock}>
              {savingStock ? 'Aplicando...' : 'Aplicar'}
            </Button>
          </ModalFooter>
        </Modal>
      )}

      {/* Create Solicitud Modal */}
      <Modal
        isOpen={createOpen}
        onClose={() => {
          setCreateOpen(false);
          setOrdenSeleccionada(null);
          setRefaccionSeleccionada(null);
          setFormSolicitud({
            ordenTrabajoId: '',
            nombreRefaccion: '',
            numeroParte: '',
            cantidad: '1',
            justificacion: ''
          });
        }}
        title="Nueva solicitud de refaccion"
        description="Solicita una refaccion ligada a una orden de trabajo."
      >
        <div className="space-y-3">
          {errorVentanaSolicitud && (
            <Alert variant="destructive">
              <AlertDescription>{errorVentanaSolicitud}</AlertDescription>
            </Alert>
          )}
          <SearchableSelect
            label="Orden de trabajo"
            placeholder="Buscar por folio, vehiculo o texto"
            selected={ordenSeleccionada}
            onSelect={(option) => {
              setOrdenSeleccionada(option);
              setFormSolicitud((prev) => ({
                ...prev,
                ordenTrabajoId: option ? String(option.value) : ''
              }));
            }}
            fetchOptions={fetchOrdenes}
            noResultsText="No se encontraron ordenes"
          />
          <SearchableSelect
            label="Refaccion (inventario)"
            placeholder="Busca por codigo o nombre"
            selected={refaccionSeleccionada}
            onSelect={(opt) => {
              setRefaccionSeleccionada(opt);
              setFormSolicitud((prev) => ({
                ...prev,
                nombreRefaccion: opt?.label || '',
                numeroParte: opt?.meta?.codigo || ''
              }));
            }}
            fetchOptions={async (query) => {
              try {
                const res = await consumiblesService.getAll({ q: query?.trim() || undefined });
                if (res.success && res.data) {
                  const lista = (res.data as any[]).filter((c) => (c.categoria || '').toLowerCase().includes('refac'));
                  return lista.map((r) => ({
                    value: r.id,
                    label: `${r.nombre} (${r.codigo})`,
                    description: `Stock: ${r.stockActual ?? 0}`,
                    meta: { codigo: r.codigo, stock: r.stockActual ?? 0 }
                  }));
                }
              } catch (err) {
                console.error('No se pudieron cargar refacciones', err);
              }
              return [];
            }}
            noResultsText="Sin refacciones"
          />
          <Input
            label="Nombre de la refaccion (si no esta en inventario)"
            placeholder="Ej. Filtro hidraulico"
            value={formSolicitud.nombreRefaccion}
            onChange={(e) => {
              setFormSolicitud((prev) => ({ ...prev, nombreRefaccion: e.target.value }));
              if (e.target.value) setRefaccionSeleccionada(null);
            }}
          />
          <Input
            label="Numero de parte"
            placeholder="Opcional"
            value={formSolicitud.numeroParte}
            onChange={(e) => setFormSolicitud((prev) => ({ ...prev, numeroParte: e.target.value }))}
          />
          <Input
            label="Cantidad"
            type="number"
            value={formSolicitud.cantidad}
            onChange={(e) => setFormSolicitud((prev) => ({ ...prev, cantidad: e.target.value }))}
          />
          <Textarea
            label="Justificacion"
            placeholder="Por que se requiere?"
            value={formSolicitud.justificacion}
            onChange={(e) => setFormSolicitud((prev) => ({ ...prev, justificacion: e.target.value }))}
          />
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setCreateOpen(false)}>
            Cancelar
          </Button>
          <Button onClick={handleCreateSolicitud} disabled={creando} className="flex items-center gap-2">
            {creando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            Guardar
          </Button>
        </ModalFooter>
      </Modal>
      <ExcelImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        entidad="inventario"
        titulo="artículos de inventario"
        onImportado={(r) => {
          toast.exito(`Importación completada: ${r.nuevos} nuevo(s) y ${r.actualizados} actualizado(s)`);
          setMensajeExcel({
            tipo: 'success',
            texto: `Importación completada: ${r.nuevos} artículo(s) nuevo(s) y ${r.actualizados} actualizado(s)`
          });
          loadStock();
        }}
      />
    </div>
  );
}
