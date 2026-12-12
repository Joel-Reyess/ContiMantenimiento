import { useEffect, useMemo, useRef, useState } from 'react';
import { Truck, Plus, Loader2, RefreshCw, Info, Package, Trash2, CheckCircle2, Download, Upload, History } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatDate, getFullImageUrl } from '@/lib/utils';
import { Alert, AlertDescription, AlertTitle, Badge, Button, buttonVariants, Card, Input, Modal, ModalFooter, Select, Spinner, Textarea, SearchInput, useToast } from '@/components/ui';
import { vehiculosService, type VistaPreviaEliminacionVehiculos } from '@/services/vehiculosService';
import { vehiculoPrefijoConfigsService } from '@/services/vehiculoPrefijoConfigsService';
import { catalogosService } from '@/services/catalogosService';
import type { Area, ValidacionCodigoVehiculo, VehiculoFoto, VehiculoList } from '@/interfaces';
import { EstadoVehiculoNombres, TipoVehiculoNombres, TipoVehiculo } from '@/interfaces/Api.interface';
import { useAuth } from '@/contexts/AuthContext';
import { UbicacionLegend, UbicacionBadge } from '@/components/vehiculos/UbicacionLegend';
import { VehiculoFotosInput } from '@/components/vehiculos/VehiculoFotosInput';
import { ExcelImportModal } from '@/components/excel/ExcelImportModal';
import { excelService, type FormatoExport } from '@/services/excelService';
import { useAllowedTipoVehiculo } from '@/hooks/useAllowedTipoVehiculo';

interface FiltersState {
  busqueda: string;
  tipo?: string;
  areaId?: string;
  prefijo?: string;
}

interface CrearVehiculoForm {
  codigo: string;
  tipo: string;
  marca: string;
  modelo: string;
  numeroSerie: string;
  anio: string;
  /** Equipos eléctricos (EQE-03) */
  numeroEconomico: string;
  notas: string;
  documentacionDibujos: string;
  documentacionEspecificaciones: string;
  listaMateriales: string;
  registroModificaciones: string;
  areaId: string;
  id?: number;
}

const FORM_VACIO: CrearVehiculoForm = {
  codigo: '',
  tipo: '',
  marca: '',
  modelo: '',
  numeroSerie: '',
  anio: '',
  numeroEconomico: '',
  notas: '',
  documentacionDibujos: '',
  documentacionEspecificaciones: '',
  listaMateriales: '',
  registroModificaciones: '',
  areaId: ''
};

/**
 * Año de 4 dígitos entre 1950 y el próximo año (igual que el backend). Equipos eléctricos (versión final 22-nov):
 * modelo, número de serie, número económico y área obligatorios; marca y año opcionales
 */
function errorDatosEquipo(form: CrearVehiculoForm, electrico = false): string | null {
  if (electrico) {
    const faltan = [
      !form.modelo.trim() && 'modelo',
      !form.numeroSerie.trim() && 'número de serie',
      !form.numeroEconomico.trim() && 'número económico',
      !form.areaId && 'área'
    ].filter(Boolean);
    if (faltan.length > 0) return `Para un equipo eléctrico captura: ${faltan.join(', ')}.`;
  }
  const anio = form.anio.trim();
  if (!anio) return null;
  const maximo = new Date().getFullYear() + 1;
  const n = Number(anio);
  return /^\d{4}$/.test(anio) && n >= 1950 && n <= maximo ? null : `El año debe estar entre 1950 y ${maximo}`;
}

export function VehiculosPage() {
  const { hasRole } = useAuth();
  const { allowedTipoIds } = useAllowedTipoVehiculo();
  const [filters, setFilters] = useState<FiltersState>({ busqueda: '' });
  // Filtros con los que se cargó la lista (lo escrito en el buscador sin "Aplicar" no cuenta).
  // Se reutilizan al recargar después de guardar, para no perder la búsqueda (requerimiento 8.5).
  const filtrosAplicados = useRef<FiltersState>({ busqueda: '' });
  const [vehiculos, setVehiculos] = useState<VehiculoList[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 12, totalPages: 1, totalItems: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creando, setCreando] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [form, setForm] = useState<CrearVehiculoForm>(FORM_VACIO);
  const [formError, setFormError] = useState('');
  // Fotos: las nuevas se suben y las quitadas se borran al guardar
  const [fotosNuevas, setFotosNuevas] = useState<File[]>([]);
  const [fotosExistentes, setFotosExistentes] = useState<VehiculoFoto[]>([]);
  const [fotosQuitadas, setFotosQuitadas] = useState<number[]>([]);
  // Alta: validación del código (duplicado + tipo detectado por prefijo)
  const [validacion, setValidacion] = useState<ValidacionCodigoVehiculo | null>(null);
  const [validando, setValidando] = useState(false);

  const [tiposVehiculo, setTiposVehiculo] = useState<{ value: string; label: string }[]>([]);
  // Tipos con flujo de equipos eléctricos: datos del equipo, número económico y área obligatorios (EQE-03)
  const [tiposElectricos, setTiposElectricos] = useState<Set<string>>(new Set());
  // Tipos que piden Marca, Modelo, Año y Número de serie (Tuggers y Montacargas; se configura en Tipos de vehículo)
  const [tiposConDatosEquipo, setTiposConDatosEquipo] = useState<Set<string>>(new Set());
  const [loadingTipos, setLoadingTipos] = useState(true);

  const canDelete = hasRole(['SuperUsuario', 'Administrador']);
  // El Líder solo consulta la flota: sin alta, edición ni exportación
  const puedeEditar = hasRole(['SuperUsuario', 'Administrador', 'Supervisor']);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [deleteTargets, setDeleteTargets] = useState<VehiculoList[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [exportando, setExportando] = useState(false);
  // Exportar: "lo que estoy viendo" (filtros aplicados y pestaña) o toda la flota
  const [exportOpen, setExportOpen] = useState(false);
  const [alcanceExport, setAlcanceExport] = useState<'vista' | 'todo'>('vista');
  const [formatoExport, setFormatoExport] = useState<FormatoExport>('xlsx');
  const [errorExport, setErrorExport] = useState('');
  // Eliminación por filtro (área, tipo, prefijo): primero se ve cuántos y cuáles, y se confirma escribiendo el total
  const [eliminarFiltroOpen, setEliminarFiltroOpen] = useState(false);
  const [vistaEliminar, setVistaEliminar] = useState<VistaPreviaEliminacionVehiculos | null>(null);
  const [cargandoVistaEliminar, setCargandoVistaEliminar] = useState(false);
  const [totalEscrito, setTotalEscrito] = useState('');
  const [eliminandoFiltro, setEliminandoFiltro] = useState(false);
  const [errorEliminarFiltro, setErrorEliminarFiltro] = useState('');
  const [prefijos, setPrefijos] = useState<{ prefijo: string; tipoId: number }[]>([]);
  const toast = useToast();

  /** Lo que se está viendo, igual que lo pide loadVehiculos */
  const filtrosDeLaVista = () => {
    const f = filtrosAplicados.current;
    return {
      busqueda: f.busqueda?.trim() || undefined,
      tipo: f.tipo ? Number(f.tipo) : undefined,
      areaId: f.areaId ? Number(f.areaId) : undefined,
      prefijo: f.prefijo || undefined
    };
  };

  /** Hay cambios en los filtros que no se han aplicado (exportar y eliminar usan los aplicados) */
  const filtrosSinAplicar = () => {
    const f = filtrosAplicados.current;
    return (filters.busqueda || '') !== (f.busqueda || '') || (filters.tipo || '') !== (f.tipo || '') ||
      (filters.areaId || '') !== (f.areaId || '') || (filters.prefijo || '') !== (f.prefijo || '');
  };

  const handleExportar = () => {
    setAlcanceExport('vista');
    setErrorExport('');
    setExportOpen(true);
  };

  const descargarExport = async () => {
    setExportando(true);
    setErrorExport('');
    try {
      if (alcanceExport === 'todo') await excelService.exportar('vehiculos', formatoExport);
      else await excelService.exportarFlotaFiltrada(filtrosDeLaVista(), formatoExport);
      toast.exito(alcanceExport === 'todo' ? 'Se descargó toda la flota' : 'Se descargó la flota filtrada');
      setExportOpen(false);
    } catch (err) {
      setErrorExport(err instanceof Error ? err.message : 'No se pudo exportar');
    } finally {
      setExportando(false);
    }
  };

  useEffect(() => {
    const fetchTiposVehiculo = async () => {
      try {
        const res = await catalogosService.getTiposVehiculo();
        if (res.success && res.data) {
          const options = res.data.map((tipo: any) => ({
            value: String(tipo.id),
            label: tipo.nombre
          }));
          setTiposVehiculo(options);
          setTiposConDatosEquipo(new Set(res.data.filter((t) => t.pideDatosEquipo).map((t) => String(t.id))));
          setTiposElectricos(new Set(res.data.filter((t) => t.flujoMantenimiento === 'Electrico').map((t) => String(t.id))));
        }
        setLoadingTipos(false);
      } catch (error) {
        console.error('Error al cargar tipos de vehículo:', error);
        setLoadingTipos(false);
      }
    };

    fetchTiposVehiculo();
  }, []);

  const [areas, setAreas] = useState<Area[]>([]);

  useEffect(() => {
    vehiculoPrefijoConfigsService
      .getAll({ activo: true, pageSize: 500 })
      .then((res) => {
        if (res.success && res.data)
          setPrefijos(
            (res.data.items || [])
              .map((p) => ({ prefijo: p.prefijoCodigo, tipoId: p.tipoVehiculoId }))
              .sort((a, b) => a.prefijo.localeCompare(b.prefijo))
          );
      })
      .catch((err) => console.error('Error al cargar prefijos:', err));
  }, []);

  useEffect(() => {
    catalogosService
      .getAreas()
      .then((res) => {
        if (res.success && res.data) setAreas(res.data);
      })
      .catch((err) => console.error('Error al cargar áreas:', err));
  }, []);

  // Solo áreas activas, pero conservando la que ya tenga asignada el vehículo en edición
  const areaFormOptions = useMemo(
    () => [
      { value: '', label: 'Sin área asignada' },
      ...areas
        .filter((a) => a.activa || String(a.id) === form.areaId)
        .map((a) => ({ value: String(a.id), label: a.nombre }))
    ],
    [areas, form.areaId]
  );

  const areaFilterOptions = useMemo(
    () => [{ value: '', label: 'Todas las áreas' }, ...areas.map((a) => ({ value: String(a.id), label: a.nombre }))],
    [areas]
  );

  const tipoOptions = useMemo(() => {
    if (loadingTipos) {
      return [{ value: '', label: 'Cargando...' }];
    }
    const filteredTipos =
      allowedTipoIds && allowedTipoIds.length > 0
        ? tiposVehiculo.filter((t) => allowedTipoIds.includes(Number(t.value)))
        : tiposVehiculo;
    return [{ value: '', label: 'Todos los tipos' }, ...filteredTipos];
  }, [tiposVehiculo, loadingTipos, allowedTipoIds]);

  // El filtro de tipo de Flota no ofrece los tipos eléctricos (no salen en esta lista)
  const tipoFiltroOptions = useMemo(
    () => tipoOptions.filter((t) => !tiposElectricos.has(t.value)),
    [tipoOptions, tiposElectricos]
  );

  // Solo los prefijos de los tipos que el usuario puede ver
  const prefijoFilterOptions = useMemo(
    () => [
      { value: '', label: 'Todos los prefijos' },
      ...prefijos
        .filter((p) => !allowedTipoIds || allowedTipoIds.length === 0 || allowedTipoIds.includes(p.tipoId))
        .map((p) => {
          const tipo = tiposVehiculo.find((t) => t.value === String(p.tipoId))?.label;
          return { value: p.prefijo, label: tipo ? `${p.prefijo} · ${tipo}` : p.prefijo };
        })
    ],
    [prefijos, tiposVehiculo, allowedTipoIds]
  );

  /** Los filtros aplicados en palabras (los muestran Exportar y Eliminar por filtro) */
  const describirFiltros = () => {
    const f = filtrosAplicados.current;
    const tipoNombre = f.tipo ? tipoOptions.find((t) => t.value === f.tipo)?.label ?? f.tipo : 'Todos';
    const areaNombre = f.areaId ? areaFilterOptions.find((o) => o.value === f.areaId)?.label ?? f.areaId : 'Todas';
    return `Búsqueda: ${f.busqueda?.trim() ? `"${f.busqueda.trim()}"` : 'ninguna'} · ` +
      `Tipo: ${tipoNombre} · Área: ${areaNombre} · Prefijo: ${f.prefijo || 'Todos'}`;
  };

  const tipoFormOptions = useMemo(
    () => [{ value: '', label: 'Selecciona un tipo' }, ...tipoOptions.filter((t) => t.value !== '')],
    [tipoOptions]
  );

  // Al escribir el código en el alta: ¿ya existe? ¿qué tipo le corresponde por prefijo?
  useEffect(() => {
    if (!createOpen) return;
    const codigo = form.codigo.trim();
    if (!codigo) {
      setValidacion(null);
      setValidando(false);
      return;
    }
    setValidando(true);
    let vigente = true;
    const timer = setTimeout(async () => {
      try {
        const res = await vehiculosService.validarCodigo(codigo);
        if (!vigente) return;
        const data = res.success ? res.data : null;
        setValidacion(data);
        setForm((prev) => ({ ...prev, tipo: data?.tipoDetectado ? String(data.tipoDetectado) : '' }));
      } finally {
        if (vigente) setValidando(false);
      }
    }, 400);
    return () => {
      vigente = false;
      clearTimeout(timer);
    };
  }, [form.codigo, createOpen]);

  /**
   * silencioso: recarga sin spinner, así la lista no se desmonta y el usuario se queda en la misma
   * posición de la página (se usa al guardar o eliminar).
   */
  const loadVehiculos = async (page = 1, f: FiltersState = filtrosAplicados.current, silencioso = false) => {
    if (!silencioso) setLoading(true);
    setError('');
    setSelectedIds(new Set());
    try {
      // FLT-10: sin pestañas Contenedores/Tuggers; el tipo se filtra solo con el selector de tipo
      // Versión 2 (EQE-22): Flota es solo de contenedores; los eléctricos viven en «Vehículos Eléctricos»
      const res = await vehiculosService.getAll({
        busqueda: f.busqueda || undefined,
        tipo: f.tipo ? Number(f.tipo) : undefined,
        areaId: f.areaId ? Number(f.areaId) : undefined,
        prefijo: f.prefijo || undefined,
        flujo: 'Contenedor',
        page: page,
        pageSize: 100 // Request more items to handle client-side filtering if needed
      });
      
      if (res.success && res.data) {
        const paginatedData = res.data;
        // Si al eliminar se vació la última página, se muestra la anterior
        if ((paginatedData.items || []).length === 0 && page > 1) {
          await loadVehiculos(page - 1, f, silencioso);
          return;
        }
        let items = paginatedData.items || [];
        
        // Filter by allowed types if necessary
        if (allowedTipoIds && allowedTipoIds.length > 0) {
           items = items.filter((v) => allowedTipoIds.includes(Number(v.tipo)));
        }

        setVehiculos(items);
        setPagination(prev => ({
          ...prev,
          page: paginatedData.page,
          totalPages: paginatedData.totalPages, // Note: Total pages might be inaccurate due to client filtering
          totalItems: paginatedData.totalItems
        }));
      } else {
        setVehiculos([]);
        setError(res.message || 'No se pudo cargar el listado de vehiculos');
      }
    } catch (err) {
      console.error(err);
      setError('No se pudo conectar con el servicio de vehiculos');
      setVehiculos([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadVehiculos(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadVehiculos(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedTipoIds]);

  const applyFilters = () => {
    filtrosAplicados.current = filters;
    loadVehiculos(1, filters);
  };

  const resetFilters = () => {
    const vacios = { busqueda: '' };
    setFilters(vacios);
    filtrosAplicados.current = vacios;
    loadVehiculos(1, vacios);
  };

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= pagination.totalPages) {
        loadVehiculos(newPage);
    }
  };

  const resetFormState = () => {
    setForm(FORM_VACIO);
    setFormError('');
    setFotosNuevas([]);
    setFotosExistentes([]);
    setFotosQuitadas([]);
    setValidacion(null);
    setValidando(false);
  };

  const openCreate = () => {
    resetFormState();
    setSuccessMessage('');
    setCreateOpen(true);
  };

  const openEdit = async (id: number) => {
    try {
      const res = await vehiculosService.getById(id);
      if (res.success && res.data) {
        const data = res.data;
        resetFormState();
        setSuccessMessage('');
        setForm({
          id: data.id,
          codigo: data.codigo,
          tipo: String(data.tipo),
          marca: data.marca || '',
          modelo: data.modelo || '',
          numeroSerie: data.numeroSerie || '',
          anio: data.anio ? String(data.anio) : '',
          numeroEconomico: data.numeroEconomico || '',
          notas: data.notas || '',
          documentacionDibujos: data.documentacionDibujos || '',
          documentacionEspecificaciones: data.documentacionEspecificaciones || '',
          listaMateriales: data.listaMateriales || '',
          registroModificaciones: data.registroModificaciones || '',
          areaId: data.areaId ? String(data.areaId) : ''
        });
        setFotosExistentes(data.fotos || []);
        setEditOpen(true);
      } else {
        setError(res.message || 'No se pudo cargar el vehiculo');
      }
    } catch (err) {
      console.error(err);
      setError('No se pudo cargar el vehiculo');
    }
  };

  /** Sube las fotos una por una (cada petición queda bajo el límite de IIS) y regresa las que fallaron */
  const subirFotos = async (vehiculoId: number, files: File[]) => {
    const fallidas: string[] = [];
    for (const file of files) {
      const res = await vehiculosService.uploadFoto(vehiculoId, file);
      if (!res.success) fallidas.push(`${file.name}${res.message ? ` (${res.message})` : ''}`);
    }
    return fallidas;
  };

  const terminarGuardado = (mensaje: string, fallidas: string[]) => {
    resetFormState();
    // Además del aviso de arriba, un toast: al conservar la página y la posición (8.5) el de arriba puede quedar fuera de la vista
    if (fallidas.length > 0) {
      setError(`${mensaje}, pero no se pudieron subir estas fotos: ${fallidas.join(', ')}`);
      toast.error(`${mensaje}, pero no se pudieron subir ${fallidas.length} foto(s)`);
    } else {
      setSuccessMessage(mensaje);
      toast.exito(mensaje);
    }
    loadVehiculos(pagination.page, filtrosAplicados.current, true);
  };

  // Marca, Modelo, Año y Número de serie: solo para los tipos que los piden (o si el vehículo ya los tiene capturados).
  // Equipos eléctricos: además número económico, y todo obligatorio (con el área)
  const esElectrico = tiposElectricos.has(form.tipo);
  const pideDatosEquipo = tiposConDatosEquipo.has(form.tipo) || esElectrico;
  const mostrarDatosEquipoEdicion =
    pideDatosEquipo || Boolean(form.marca.trim() || form.modelo.trim() || form.numeroSerie.trim() || form.anio.trim() || form.numeroEconomico.trim());
  const obligatorio = esElectrico ? ' *' : '';

  const datosEquipoCampos = (
    <div className="rounded-lg border border-continental-gray-3 bg-continental-gray-4/40" style={{ padding: 12 }} data-testid="datos-equipo">
      <p className="text-sm font-semibold text-continental-black" style={{ marginBottom: 8 }}>
        Datos del equipo
      </p>
      {esElectrico && (
        <p className="text-xs text-continental-gray-1" style={{ marginBottom: 8 }} data-testid="aviso-equipo-electrico">
          Equipo eléctrico: modelo, número de serie, número económico y área son obligatorios (marca y año, opcionales). Serie y número económico no se repiten. El horómetro no se captura aquí: lo registra el técnico en cada mantenimiento.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Input
          label="Marca"
          placeholder="Ej. Toyota"
          value={form.marca}
          maxLength={100}
          onChange={(e) => setForm((prev) => ({ ...prev, marca: e.target.value }))}
        />
        <Input
          label={`Modelo${obligatorio}`}
          placeholder="Ej. 8FGU25"
          value={form.modelo}
          maxLength={100}
          onChange={(e) => setForm((prev) => ({ ...prev, modelo: e.target.value }))}
        />
        <Input
          label={`Número de serie${obligatorio}`}
          placeholder="Número de serie del fabricante"
          value={form.numeroSerie}
          maxLength={50}
          onChange={(e) => setForm((prev) => ({ ...prev, numeroSerie: e.target.value }))}
        />
        <Input
          label="Año"
          placeholder={`Ej. ${new Date().getFullYear()}`}
          inputMode="numeric"
          maxLength={4}
          value={form.anio}
          onChange={(e) => setForm((prev) => ({ ...prev, anio: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
        />
        {esElectrico && (
          <Input
            label="Número económico *"
            placeholder="Ej. ME-0012"
            value={form.numeroEconomico}
            maxLength={30}
            data-testid="numero-economico"
            onChange={(e) => setForm((prev) => ({ ...prev, numeroEconomico: e.target.value.toUpperCase() }))}
          />
        )}
      </div>
    </div>
  );

  const handleCreate = async () => {
    const errorDatos = pideDatosEquipo ? errorDatosEquipo(form, esElectrico) : null;
    if (errorDatos) {
      setFormError(errorDatos);
      return;
    }
    setCreando(true);
    setFormError('');
    try {
      const res = await vehiculosService.create({
        codigo: form.codigo.trim(),
        // Si no se eligió, el backend lo detecta por prefijo
        tipo: form.tipo ? (Number(form.tipo) as TipoVehiculo) : undefined,
        areaId: form.areaId ? Number(form.areaId) : undefined,
        ...(pideDatosEquipo
          ? {
              marca: form.marca.trim() || undefined,
              modelo: form.modelo.trim() || undefined,
              numeroSerie: form.numeroSerie.trim() || undefined,
              anio: form.anio.trim() ? Number(form.anio) : undefined,
              numeroEconomico: esElectrico ? form.numeroEconomico.trim() || undefined : undefined
            }
          : {})
      });
      if (!res.success || !res.data) {
        setFormError(res.message || 'No se pudo crear el vehiculo');
        return;
      }
      const fallidas = await subirFotos(res.data.id, fotosNuevas);
      setCreateOpen(false);
      terminarGuardado(
        res.message || `El vehículo ${form.codigo.trim()} ha sido registrado correctamente y se encuentra disponible para operación.`,
        fallidas
      );
    } catch (err) {
      console.error(err);
      setFormError('Error al crear el vehiculo');
    } finally {
      setCreando(false);
    }
  };

  const handleEdit = async () => {
    if (!form.id) return;
    const errorDatos = mostrarDatosEquipoEdicion ? errorDatosEquipo(form, esElectrico) : null;
    if (errorDatos) {
      setFormError(errorDatos);
      return;
    }
    setCreando(true);
    setFormError('');
    try {
      const payload = {
        tipo: Number(form.tipo),
        // Con la sección visible se mandan tal cual: vacío = se borra el dato
        ...(mostrarDatosEquipoEdicion
          ? {
              marca: form.marca.trim(),
              modelo: form.modelo.trim(),
              numeroSerie: form.numeroSerie.trim(),
              anio: form.anio.trim() ? Number(form.anio) : 0,
              numeroEconomico: form.numeroEconomico.trim()
            }
          : {}),
        notas: form.notas.trim() || undefined,
        // 0 = quitar el área asignada
        areaId: form.areaId ? Number(form.areaId) : 0
      };
      const res = await vehiculosService.update(form.id, payload as any);
      if (!res.success) {
        setFormError(res.message || 'No se pudo actualizar el vehiculo');
        return;
      }
      const fallidas: string[] = [];
      for (const fotoId of fotosQuitadas) {
        const r = await vehiculosService.deleteFoto(form.id, fotoId);
        if (!r.success) fallidas.push(`foto #${fotoId} (no se pudo quitar)`);
      }
      fallidas.push(...(await subirFotos(form.id, fotosNuevas)));
      setEditOpen(false);
      terminarGuardado('Vehículo actualizado correctamente', fallidas);
    } catch (err) {
      console.error(err);
      setFormError('Error al actualizar el vehiculo');
    } finally {
      setCreando(false);
    }
  };

  const toggleSelected = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allSelected = vehiculos.length > 0 && vehiculos.every((v) => selectedIds.has(v.id));

  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(vehiculos.map((v) => v.id)));
  };

  const openDeleteModal = (targets: VehiculoList[]) => {
    if (targets.length === 0) return;
    setDeleteError('');
    setSuccessMessage('');
    setDeleteTargets(targets);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTargets || deleteTargets.length === 0) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const res = await vehiculosService.deleteMany(deleteTargets.map((v) => v.id));
      if (res.success) {
        setSuccessMessage(res.message || 'Vehiculos eliminados correctamente');
        toast.exito(res.message || 'Vehículos eliminados correctamente');
        setDeleteTargets(null);
        setEditOpen(false);
        loadVehiculos(pagination.page, filtrosAplicados.current, true);
      } else {
        setDeleteError(res.message || 'No se pudieron eliminar los vehiculos');
      }
    } catch (err) {
      console.error(err);
      setDeleteError('Error al eliminar los vehiculos');
    } finally {
      setDeleting(false);
    }
  };

  const targetsConHistorial = (deleteTargets || []).filter((v) => (v.totalReportes ?? 0) > 0);

  // Eliminar por filtro: solo con un tipo, área o prefijo aplicado
  const filtroEliminable = Boolean(filtrosAplicados.current.tipo || filtrosAplicados.current.areaId || filtrosAplicados.current.prefijo);

  const cargarVistaEliminar = async () => {
    setCargandoVistaEliminar(true);
    try {
      const res = await vehiculosService.vistaPreviaEliminarPorFiltro(filtrosDeLaVista());
      if (res.success && res.data) setVistaEliminar(res.data);
      else setErrorEliminarFiltro(res.message || 'No se pudo calcular qué vehículos se eliminarían');
    } finally {
      setCargandoVistaEliminar(false);
    }
  };

  const abrirEliminarFiltro = () => {
    setSuccessMessage('');
    setErrorEliminarFiltro('');
    setTotalEscrito('');
    setVistaEliminar(null);
    setEliminarFiltroOpen(true);
    void cargarVistaEliminar();
  };

  const confirmarEliminarFiltro = async () => {
    if (!vistaEliminar) return;
    setEliminandoFiltro(true);
    setErrorEliminarFiltro('');
    try {
      const res = await vehiculosService.eliminarPorFiltro(filtrosDeLaVista(), vistaEliminar.total);
      if (res.success) {
        setSuccessMessage(res.message || 'Vehículos eliminados correctamente');
        toast.exito(res.message || 'Vehículos eliminados correctamente');
        setEliminarFiltroOpen(false);
        loadVehiculos(1, filtrosAplicados.current, true);
      } else {
        setErrorEliminarFiltro(res.message || 'No se pudieron eliminar los vehículos');
        // Si la flota cambió mientras tanto, se muestra la lista nueva para confirmar otra vez
        setTotalEscrito('');
        await cargarVistaEliminar();
      }
    } finally {
      setEliminandoFiltro(false);
    }
  };

  return (
    <div className="dashboard-wrapper space-y-4">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div className="flex-1">
          <p className="text-sm uppercase tracking-[0.3em] text-continental-gray-1">Contenedores</p>
          <h1 className="text-3xl font-semibold text-continental-black">Gestión de Flota</h1>
          <p className="text-continental-gray-1">
            Listado en vivo de contenedores con su estado actual, ubicación y área asignada. Administre la información técnica y operativa de cada unidad.
          </p>
          <Card className="p-4 bg-blue-50 border-blue-200 flex gap-3 items-start mt-4">
            <Info className="h-5 w-5 text-blue-600 mt-0.5" />
            <p className="text-sm text-blue-800">
              Utilice este panel para supervisar la disponibilidad de los contenedores en tiempo real. Puede filtrar por código o tipo, y gestionar los detalles técnicos de cada unidad para asegurar su correcto mantenimiento.
            </p>
          </Card>
          <UbicacionLegend className="mt-3" />
        </div>
        <div className="flex flex-wrap gap-2">
          {puedeEditar && (
            <Button variant="outline" className="flex items-center gap-2" onClick={handleExportar} disabled={exportando}>
              {exportando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              Exportar
            </Button>
          )}
          {canDelete && (
            <Button
              variant="outline"
              className="flex items-center gap-2"
              onClick={() => {
                setSuccessMessage('');
                setImportOpen(true);
              }}
            >
              <Upload className="h-4 w-4" />
              Importar
            </Button>
          )}
          {puedeEditar && (
            <Button className="bg-continental-gradient text-white flex items-center gap-2" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Nuevo vehiculo
            </Button>
          )}
        </div>
      </div>

      {/* FLT-10: título neutral en lugar de las pestañas Contenedores / Tuggers */}
      <div className="border-b border-gray-200">
        <h2 className="py-2 text-sm font-semibold text-continental-black" style={{ marginBottom: 0 }} data-testid="titulo-vehiculos">
          Vehículos
        </h2>
      </div>

      <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-6">
        <div className="md:col-span-2">
          <SearchInput
            placeholder="Buscar por codigo, modelo o marca"
            value={filters.busqueda}
            onChange={(e) => setFilters((prev) => ({ ...prev, busqueda: e.target.value }))}
            onBuscar={applyFilters}
          />
        </div>
        <Select
          options={tipoFiltroOptions}
          value={filters.tipo || ''}
          onChange={(value) => setFilters((prev) => ({ ...prev, tipo: value }))}
        />
        <Select
          options={areaFilterOptions}
          value={filters.areaId || ''}
          onChange={(value) => setFilters((prev) => ({ ...prev, areaId: value }))}
        />
        <Select
          options={prefijoFilterOptions}
          value={filters.prefijo || ''}
          onChange={(value) => setFilters((prev) => ({ ...prev, prefijo: value }))}
        />
        <div className="flex gap-2 md:col-span-2 lg:col-span-1">
          <Button variant="secondary" className="w-full" onClick={resetFilters}>
            Limpiar
          </Button>
          <Button className="w-full" onClick={applyFilters}>
            Aplicar
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {successMessage && (
        <Alert variant="success" onClose={() => setSuccessMessage('')}>
          <AlertTitle>Listo</AlertTitle>
          <AlertDescription>{successMessage}</AlertDescription>
        </Alert>
      )}

      {canDelete && !loading && vehiculos.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-continental-gray-3 bg-white px-4 py-3">
          {/* style inline: index.css define label { display: block } fuera de capa y le gana a las utilidades */}
          <label
            className="items-center gap-2 text-sm font-medium text-continental-black cursor-pointer select-none"
            style={{ display: 'flex', marginBottom: 0 }}
          >
            <input
              type="checkbox"
              className="h-4 w-4 accent-orange-500 cursor-pointer"
              checked={allSelected}
              onChange={toggleSelectAll}
            />
            Seleccionar todos ({vehiculos.length})
          </label>
          <div className="flex flex-wrap items-center gap-2">
            {selectedIds.size > 0 && (
              <>
                <span className="text-sm text-continental-gray-1">{selectedIds.size} seleccionado(s)</span>
                <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
                  Quitar seleccion
                </Button>
              </>
            )}
            <Button
              size="sm"
              variant="outline"
              className="flex items-center gap-2 border-red-300 text-red-700 hover:bg-red-50"
              disabled={selectedIds.size === 0}
              onClick={() => openDeleteModal(vehiculos.filter((v) => selectedIds.has(v.id)))}
            >
              <Trash2 className="h-4 w-4" />
              Eliminar seleccionados
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="flex items-center gap-2 border-red-300 text-red-700 hover:bg-red-50"
              disabled={!filtroEliminable}
              title={filtroEliminable ? undefined : 'Aplica un filtro de tipo, área o prefijo para eliminar por filtro'}
              onClick={abrirEliminarFiltro}
            >
              <Trash2 className="h-4 w-4" />
              Eliminar lo filtrado ({pagination.totalItems})
            </Button>
          </div>
        </div>
      )}

      {loading ? (
        <Spinner />
      ) : vehiculos.length === 0 ? (
        <Card className="p-6 text-center space-y-3">
          <p className="text-lg font-semibold text-continental-black">No hay contenedores</p>
          <p className="text-continental-gray-1">Aún no se han registrado contenedores en el sistema.</p>
          <div className="flex justify-center gap-2">
            <Button className="bg-continental-gradient text-white flex items-center gap-2" onClick={openCreate}>
              <Plus className="h-4 w-4" />
              Crear vehiculo
            </Button>
            <Button variant="outline" onClick={() => loadVehiculos(1)}>
              <RefreshCw className="h-4 w-4" />
              Actualizar
            </Button>
          </div>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {vehiculos.map((v) => {
            const ubicacionActual = v.ubicacion ?? v.ubicacionNombre ?? null;
            return (
            <Card
              key={v.id}
              className={`relative px-10 py-8 border-l-4 border-continental-yellow shadow-sm space-y-4 ${
                selectedIds.has(v.id) ? 'ring-2 ring-orange-400 bg-orange-50' : ''
              }`}
            >
              {canDelete && (
                <input
                  type="checkbox"
                  aria-label={`Seleccionar ${v.codigo}`}
                  className="absolute left-2 top-2 h-4 w-4 accent-orange-500 cursor-pointer"
                  checked={selectedIds.has(v.id)}
                  onChange={() => toggleSelected(v.id)}
                />
              )}
              <div className="relative flex items-start gap-6 pr-8">
                <div className="flex gap-4 min-w-0">
                  {v.fotoUrl || (v as any).tipoImagenUrl || (v as any).imagenUrl ? (
                    <div className="h-16 w-16 rounded-lg overflow-hidden border border-continental-gray-3/30 bg-white flex-shrink-0">
                      <img
                        src={getFullImageUrl(v.fotoUrl || (v as any).tipoImagenUrl || (v as any).imagenUrl)}
                        alt={v.codigo}
                        className={`h-full w-full ${v.fotoUrl ? 'object-cover' : 'object-contain'}`}
                      />
                    </div>
                  ) : (
                    <div className="h-16 w-16 rounded-lg bg-continental-bg flex items-center justify-center border border-dashed border-continental-gray-3 flex-shrink-0">
                       <Package className="h-8 w-8 text-continental-gray-2" />
                    </div>
                  )}
                  <div className="space-y-1 min-w-0">
                    <p className="text-lg font-semibold text-continental-black">{v.codigo}</p>
                    <p className="text-sm text-continental-gray-1 leading-relaxed">
                      {v.tipoNombre || 
                        (tiposVehiculo.length > 0 
                          ? tiposVehiculo.find(t => t.value === String(v.tipo))?.label
                          : (v.tipo && typeof v.tipo === 'number' 
                              ? TipoVehiculoNombres[v.tipo] || String(v.tipo)
                              : String(v.tipo)))}
                    </p>
                  </div>
                </div>
                <Truck className="h-5 w-5 text-continental-yellow absolute right-0 top-1" />
              </div>
              <div className="mt-4 space-y-2 text-sm text-continental-gray-1 leading-relaxed">
                <div className="flex flex-col items-start gap-1">
                  <span>Ubicacion actual:</span>
                  <UbicacionBadge ubicacion={ubicacionActual} size="sm" />
                </div>
                <div className="flex flex-col items-start gap-1">
                  <span>Estado operativo:</span>
                  <Badge
                    variant="outline"
                    className={
                      (v.estadoNombre || '').toLowerCase().includes('aprob') ||
                      (v.estadoNombre || '').toLowerCase().includes('activo') ||
                      (v.estadoNombre || '').toLowerCase().includes('dispon')
                        ? 'bg-green-100 text-green-700 border-green-200'
                        : 'bg-red-100 text-red-700 border-red-200'
                    }
                  >
                    {v.estadoNombre || EstadoVehiculoNombres[v.estado]}
                  </Badge>
                </div>
                {(v.esElectrico || v.numeroEconomico) && (
                  <p data-testid="numero-economico-tarjeta">No. económico: <strong className="text-continental-black">{v.numeroEconomico || 'sin capturar'}</strong></p>
                )}
                <p>Area: {v.areaNombre || 'No asignada'}</p>
                <p>
                  Reportes:{' '}
                  {/* Reporte 6 (FLT-11): el contador lleva al historial de mantenimiento del vehículo */}
                  <Link
                    to={`/vehiculos/${v.id}#historial`}
                    className="font-semibold text-continental-blue underline"
                    data-testid="contador-reportes"
                    aria-label={`Ver el historial de mantenimiento de ${v.codigo}`}
                  >
                    {v.totalReportes ?? 0}
                  </Link>
                </p>
                {v.notas && typeof v.notas === 'string' && <p>Notas: {v.notas}</p>}
              </div>
              <div style={{ paddingTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {/* Solo ícono para que Historial, Editar y Eliminar quepan en un renglón (auditoría visual A6) */}
                <Link
                  to={`/vehiculos/${v.id}#historial`}
                  data-testid="ver-historial"
                  title={`Historial de mantenimiento de ${v.codigo}`}
                  aria-label={`Historial de mantenimiento de ${v.codigo}`}
                  className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  style={{ display: 'inline-flex', alignItems: 'center', padding: '10px 12px', textDecoration: 'none' }}
                >
                  <History className="h-4 w-4" />
                  <span className="sr-only">Historial</span>
                </Link>
                {puedeEditar && (
                  <Button size="sm" variant="outline" onClick={() => openEdit(v.id)}>
                    Editar
                  </Button>
                )}
                {puedeEditar && canDelete && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex items-center gap-2 border-red-300 text-red-700 hover:bg-red-50"
                    onClick={() => openDeleteModal([v])}
                  >
                    <Trash2 className="h-4 w-4" />
                    Eliminar
                  </Button>
                )}
              </div>
            </Card>
            );
          })}
        </div>
      )}

      {/* Pagination Controls */}
      {vehiculos.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-4 px-4">
            <div className="text-sm text-gray-500">
                Página {pagination.page} de {pagination.totalPages} ({pagination.totalItems} registros)
            </div>
            <div className="flex gap-2">
                <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={() => handlePageChange(pagination.page - 1)}
                    disabled={pagination.page <= 1 || loading}
                >
                    Anterior
                </Button>
                <Button 
                    variant="outline" 
                    size="sm" 
                    onClick={() => handlePageChange(pagination.page + 1)}
                    disabled={pagination.page >= pagination.totalPages || loading}
                >
                    Siguiente
                </Button>
            </div>
        </div>
      )}

      <Modal
        isOpen={createOpen}
        onClose={() => {
          if (!creando) setCreateOpen(false);
        }}
        title="Nuevo vehiculo"
        description="Captura el código y el área; el tipo se detecta por el prefijo."
      >
        <div className="space-y-3">
          <Input
            label="Codigo"
            placeholder="Ej. MTC-045"
            value={form.codigo}
            onChange={(e) => setForm((prev) => ({ ...prev, codigo: e.target.value }))}
            autoFocus
          />
          {form.codigo.trim() && validando && (
            <p className="flex items-center gap-2 text-xs text-continental-gray-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Verificando código...
            </p>
          )}
          {!validando && validacion?.existe && (
            <Alert variant="warning">
              <AlertTitle>Vehículo duplicado</AlertTitle>
              <AlertDescription>
                El vehículo <strong>{validacion.codigo || form.codigo.trim()}</strong> de tipo <strong>{validacion.tipoNombre || 'N/D'}</strong> ya
                se encuentra registrado en el sistema. Verifique la información antes de continuar.
                <br />
                Área: <strong>{validacion.areaNombre || 'Sin área'}</strong> · Registrado:{' '}
                <strong>{validacion.fechaRegistro ? formatDate(validacion.fechaRegistro) : 'N/D'}</strong>
              </AlertDescription>
            </Alert>
          )}
          {!validando && validacion && !validacion.existe && validacion.tipoDetectado && (
            <div>
              <p className="mb-1 text-sm font-semibold text-continental-black">Tipo</p>
              <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
                <CheckCircle2 className="h-4 w-4" />
                <span className="font-semibold">{validacion.tipoDetectadoNombre}</span>
                <span className="text-xs">(detectado por el prefijo)</span>
              </div>
            </div>
          )}
          {!validando && validacion && !validacion.existe && !validacion.tipoDetectado && (
            <>
              <Alert variant="info">
                <AlertDescription>No hay un prefijo configurado para este código. Selecciona el tipo manualmente.</AlertDescription>
              </Alert>
              <Select
                label="Tipo"
                value={form.tipo}
                onChange={(value) => setForm((prev) => ({ ...prev, tipo: value }))}
                options={tipoFormOptions}
              />
            </>
          )}
          {!validando && validacion && !validacion.existe && pideDatosEquipo && datosEquipoCampos}
          <Select
            label="Área"
            value={form.areaId}
            onChange={(value) => setForm((prev) => ({ ...prev, areaId: value }))}
            options={areaFormOptions}
          />
          <VehiculoFotosInput
            nuevas={fotosNuevas}
            onAgregar={(files) => setFotosNuevas((prev) => [...prev, ...files])}
            onQuitarNueva={(i) => setFotosNuevas((prev) => prev.filter((_, idx) => idx !== i))}
            disabled={creando}
          />
          {formError && (
            <Alert variant="destructive">
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setCreateOpen(false)} disabled={creando}>
            Cancelar
          </Button>
          <Button
            onClick={handleCreate}
            disabled={creando || validando || !form.codigo.trim() || !form.tipo || !!validacion?.existe}
            className="flex items-center gap-2"
          >
            {creando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {creando ? 'Guardando...' : 'Guardar'}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal
        isOpen={editOpen}
        onClose={() => {
          if (!creando) setEditOpen(false);
        }}
        title="Editar vehiculo"
        description="Actualiza los datos del equipo."
      >
        <div className="space-y-3">
          {/* El backend no permite cambiar el código; para corregirlo se elimina y se registra de nuevo */}
          <Input label="Codigo" value={form.codigo} disabled readOnly />
          <Select
            label="Tipo"
            value={form.tipo}
            onChange={(value) => setForm((prev) => ({ ...prev, tipo: value }))}
            options={tipoFormOptions}
          />
          <Select
            label="Área"
            value={form.areaId}
            onChange={(value) => setForm((prev) => ({ ...prev, areaId: value }))}
            options={areaFormOptions}
          />
          {mostrarDatosEquipoEdicion && datosEquipoCampos}
          <Textarea
            label="Notas"
            placeholder="Notas adicionales"
            value={form.notas}
            onChange={(e) => setForm((prev) => ({ ...prev, notas: e.target.value }))}
          />
          <VehiculoFotosInput
            existentes={fotosExistentes.filter((f) => !fotosQuitadas.includes(f.id))}
            // Quitar fotos ya guardadas es eliminar datos: solo administradores
            onQuitarExistente={canDelete ? (id) => setFotosQuitadas((prev) => [...prev, id]) : undefined}
            nuevas={fotosNuevas}
            onAgregar={(files) => setFotosNuevas((prev) => [...prev, ...files])}
            onQuitarNueva={(i) => setFotosNuevas((prev) => prev.filter((_, idx) => idx !== i))}
            disabled={creando}
          />
          {formError && (
            <Alert variant="destructive">
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
        </div>
        <ModalFooter>
          {canDelete && form.id && (
            <Button
              variant="outline"
              className="flex items-center gap-2 border-red-300 text-red-700 hover:bg-red-50"
              onClick={() => {
                const actual = vehiculos.find((v) => v.id === form.id);
                openDeleteModal([actual ?? ({ id: form.id, codigo: form.codigo } as VehiculoList)]);
              }}
            >
              <Trash2 className="h-4 w-4" />
              Eliminar
            </Button>
          )}
          <Button variant="outline" onClick={() => setEditOpen(false)} disabled={creando}>
            Cancelar
          </Button>
          <Button onClick={handleEdit} disabled={creando || !form.tipo} className="flex items-center gap-2">
            {creando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {creando ? 'Guardando...' : 'Guardar cambios'}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal
        isOpen={deleteTargets !== null}
        onClose={() => {
          if (!deleting) setDeleteTargets(null);
        }}
        title={deleteTargets && deleteTargets.length > 1 ? `Eliminar ${deleteTargets.length} vehiculos` : 'Eliminar vehiculo'}
        description="Esta accion no se puede deshacer."
      >
        <div className="space-y-3">
          <p className="text-sm text-continental-black">Se eliminaran definitivamente:</p>
          <div className="max-h-48 overflow-y-auto rounded-lg border border-continental-gray-3 bg-continental-gray-4/40 px-3 py-2">
            <ul className="space-y-1 text-sm text-continental-black">
              {(deleteTargets || []).map((v) => (
                <li key={v.id} className="flex justify-between gap-3">
                  <span className="font-medium">{v.codigo}</span>
                  {(v.totalReportes ?? 0) > 0 && (
                    <span className="text-xs text-red-700">{v.totalReportes} reporte(s)</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
          {targetsConHistorial.length > 0 && (
            <Alert variant="warning">
              <AlertTitle>Tiene historial</AlertTitle>
              <AlertDescription>
                {targetsConHistorial.length === 1 ? '1 vehiculo tiene' : `${targetsConHistorial.length} vehiculos tienen`} reportes registrados.
                Tambien se borraran sus reportes, ordenes de trabajo, evidencias, checklists y pagos asociados.
              </AlertDescription>
            </Alert>
          )}
          {deleteError && (
            <Alert variant="destructive">
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{deleteError}</AlertDescription>
            </Alert>
          )}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setDeleteTargets(null)} disabled={deleting}>
            Cancelar
          </Button>
          <Button className="bg-red-600 hover:bg-red-700 text-white flex items-center gap-2" onClick={handleConfirmDelete} disabled={deleting}>
            {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {deleting ? 'Eliminando...' : 'Si, eliminar'}
          </Button>
        </ModalFooter>
      </Modal>
      <Modal
        isOpen={exportOpen}
        onClose={() => !exportando && setExportOpen(false)}
        title="Exportar flota"
        description="Elige qué vehículos quieres descargar y en qué formato."
        size="md"
      >
        {(() => {
          const sinAplicar = filtrosSinAplicar();
          const opcion = (valor: 'vista' | 'todo', titulo: string, contenido: React.ReactNode) => (
            <button
              type="button"
              data-icon="true"
              aria-pressed={alcanceExport === valor}
              onClick={() => setAlcanceExport(valor)}
              className={`w-full rounded-xl border-2 text-left transition ${
                alcanceExport === valor ? 'border-continental-yellow bg-continental-yellow/10' : 'border-continental-gray-3 hover:border-continental-gray-2'
              }`}
              style={{ padding: 16 }}
            >
              <span className="block font-semibold text-continental-black">{titulo}</span>
              <span className="block text-sm text-continental-gray-1">{contenido}</span>
            </button>
          );
          return (
            <div className="flex flex-col gap-3">
              {opcion(
                'vista',
                `Lo que estoy viendo (${pagination.totalItems} vehículo${pagination.totalItems === 1 ? '' : 's'})`,
                describirFiltros()
              )}
              {opcion('todo', 'Toda la flota', 'Todos los vehículos, incluidos los inactivos.')}
              <div className="flex flex-wrap items-center gap-2 text-sm" role="radiogroup" aria-label="Formato">
                <span className="font-semibold text-continental-black">Formato:</span>
                {(['xlsx', 'csv'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    data-icon="true"
                    role="radio"
                    aria-checked={formatoExport === f}
                    onClick={() => setFormatoExport(f)}
                    className={`rounded-lg border-2 ${formatoExport === f ? 'border-continental-yellow bg-continental-yellow/10' : 'border-continental-gray-3'}`}
                    style={{ padding: '6px 12px' }}
                  >
                    {f === 'xlsx' ? 'Excel (.xlsx)' : 'CSV (.csv)'}
                  </button>
                ))}
              </div>
              {sinAplicar && alcanceExport === 'vista' && (
                <p className="text-sm font-medium" style={{ color: '#b45309', marginBottom: 0 }}>
                  Tienes cambios en los filtros que no has aplicado; el archivo usa los filtros aplicados. Presiona "Aplicar" para incluirlos.
                </p>
              )}
              {errorExport && (
                <Alert variant="destructive">
                  <AlertDescription>{errorExport}</AlertDescription>
                </Alert>
              )}
            </div>
          );
        })()}
        <ModalFooter>
          <Button variant="outline" onClick={() => setExportOpen(false)} disabled={exportando}>
            Cancelar
          </Button>
          <Button onClick={descargarExport} disabled={exportando} className="flex items-center gap-2">
            {exportando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Descargar
          </Button>
        </ModalFooter>
      </Modal>

      <Modal
        isOpen={eliminarFiltroOpen}
        onClose={() => !eliminandoFiltro && setEliminarFiltroOpen(false)}
        title="Eliminar vehículos por filtro"
        description="Esta acción no se puede deshacer."
      >
        <div className="space-y-3" data-testid="eliminar-por-filtro">
          <p className="text-sm text-continental-gray-1">{describirFiltros()}</p>
          {cargandoVistaEliminar && !vistaEliminar ? (
            <Spinner />
          ) : vistaEliminar && vistaEliminar.total === 0 ? (
            <p className="text-sm text-continental-black">No hay vehículos con estos filtros.</p>
          ) : vistaEliminar ? (
            <>
              <p className="text-sm text-continental-black">
                Se eliminarán definitivamente <strong data-testid="total-a-eliminar">{vistaEliminar.total}</strong> vehículo(s):
              </p>
              <div className="max-h-48 overflow-y-auto rounded-lg border border-continental-gray-3 bg-continental-gray-4/40 px-3 py-2">
                <ul className="space-y-1 text-sm font-medium text-continental-black">
                  {vistaEliminar.codigos.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
                {vistaEliminar.total > vistaEliminar.codigos.length && (
                  <p className="mt-1 text-xs text-continental-gray-1" style={{ marginBottom: 0 }}>
                    y {vistaEliminar.total - vistaEliminar.codigos.length} más
                  </p>
                )}
              </div>
              {vistaEliminar.conHistorial > 0 && (
                <Alert variant="warning">
                  <AlertTitle>Tienen historial</AlertTitle>
                  <AlertDescription>
                    {vistaEliminar.conHistorial === 1 ? '1 vehículo tiene' : `${vistaEliminar.conHistorial} vehículos tienen`} reportes u órdenes
                    registrados. También se borrarán sus reportes, órdenes de trabajo, evidencias, checklists y pagos asociados.
                  </AlertDescription>
                </Alert>
              )}
              <Input
                label={`Para confirmar, escribe el número de vehículos (${vistaEliminar.total})`}
                inputMode="numeric"
                value={totalEscrito}
                onChange={(e) => setTotalEscrito(e.target.value)}
                disabled={eliminandoFiltro}
              />
            </>
          ) : null}
          {filtrosSinAplicar() && (
            <p className="text-sm font-medium" style={{ color: '#b45309', marginBottom: 0 }}>
              Tienes cambios en los filtros que no has aplicado; se eliminan los vehículos de los filtros aplicados.
            </p>
          )}
          {errorEliminarFiltro && (
            <Alert variant="destructive">
              <AlertTitle>Error</AlertTitle>
              <AlertDescription>{errorEliminarFiltro}</AlertDescription>
            </Alert>
          )}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setEliminarFiltroOpen(false)} disabled={eliminandoFiltro}>
            Cancelar
          </Button>
          <Button
            className="bg-red-600 hover:bg-red-700 text-white flex items-center gap-2"
            onClick={confirmarEliminarFiltro}
            disabled={eliminandoFiltro || !vistaEliminar || vistaEliminar.total === 0 || totalEscrito.trim() !== String(vistaEliminar.total)}
          >
            {eliminandoFiltro ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {eliminandoFiltro ? 'Eliminando...' : 'Sí, eliminar'}
          </Button>
        </ModalFooter>
      </Modal>

      <ExcelImportModal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        entidad="vehiculos"
        titulo="vehículos"
        onImportado={(r) => {
          setSuccessMessage(`Importación completada: ${r.nuevos} vehículo(s) nuevo(s) y ${r.actualizados} actualizado(s)`);
          toast.exito(`Importación completada: ${r.nuevos} nuevo(s) y ${r.actualizados} actualizado(s)`);
          loadVehiculos(pagination.page, filtrosAplicados.current, true);
        }}
      />
    </div>
  );
}
