import { useState, useRef, useEffect, useCallback, useMemo, type ChangeEvent } from 'react';
import { X, Camera, Upload, QrCode, Check, AlertTriangle, Info, ScanLine } from 'lucide-react';
import {
  Button,
  SearchableSelect,
  type SearchableSelectOption,
  Spinner,
  QrScannerButton,
  useToast
} from '@/components/ui';
import {
  reportesService,
  vehiculosService,
  checklistService,
  catalogosService,
  vehicleImagePointsService
} from '@/services';
import { electricosService } from '@/services/electricosService';
import { Prioridad } from '@/interfaces/Api.interface';
import type {
  ReporteFallaCreateRequest,
  ReportImageFaultCreateRequest,
  VehicleImagePoint,
} from '@/interfaces';
import { getFullImageUrl } from '@/lib/utils';
import { actividadDeComponente } from '@/lib/componentesActividades';
import { useAuth } from '@/contexts/AuthContext';
import { InteractiveVehicleImage } from '@/components/vehiculos/InteractiveVehicleImage';

interface ChecklistItem {
  id: number;
  orden: number;
  pregunta: string;
  /** FV-03: título corto del ítem */
  titulo?: string | null;
  tipoRespuesta: number;
  tipoRespuestaNombre?: string;
  opciones?: string;
  obligatorio: boolean;
  requiereFoto: boolean;
  costoEstimado?: number;
}

type VehiculoOption = SearchableSelectOption<{
  codigo: string;
  tipo?: string;
  area?: string;
  tipoId?: number;
}>;

interface ReportFailureModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Recibe el id del reporte creado (OT-36: Órdenes lleva al usuario al reporte recién creado) */
  onSuccess?: (reporteId?: number) => void;
  initialVehiculoId?: number | null;
  initialVehiculoCodigo?: string | null;
  initialTipoMantenimiento?: 'Preventivo' | 'Correctivo';
  forceFormStep?: boolean;
}


// RPF-11 (Reporte 7): index.css trae reglas globales sin capa (`label { display: block }` e `input { padding; min-height: 48px }`)
// que ganan a las clases de Tailwind; por eso el renglón y el campo de cantidad llevan su estilo en línea:
// casilla › número del punto › título (con la descripción debajo) › cantidad a la derecha
const filaRenglon: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 0, fontWeight: 400 };
const campoCantidad: React.CSSProperties = { width: 64, minHeight: 0, height: 32, padding: '2px 6px', borderRadius: 8 };

export function ReportFailureModal({
  isOpen,
  onClose,
  onSuccess,
  initialVehiculoId = null,
  initialVehiculoCodigo = null,
  initialTipoMantenimiento,
  forceFormStep = false
}: ReportFailureModalProps) {
  const toast = useToast();
  // 'preview' = vista previa antes de enviar (requerimiento 9.1.4)
  const [step, setStep] = useState<'scan' | 'form' | 'preview'>('scan');
  const [vehiculoSeleccionado, setVehiculoSeleccionado] = useState<VehiculoOption | null>(null);
  const [codigoVehiculo, setCodigoVehiculo] = useState('');
  // Sin opción predeterminada: el usuario debe elegir (requerimiento 9.1.2)
  const [prioridad, setPrioridad] = useState('');
  const [tipoMantenimiento, setTipoMantenimiento] = useState('');
  const [fotos, setFotos] = useState<File[]>([]);
  // Una URL por foto (y se liberan al cambiar), en vez de crear una nueva en cada render
  const urlsFotos = useMemo(() => fotos.map((f) => URL.createObjectURL(f)), [fotos]);
  useEffect(() => () => urlsFotos.forEach((u) => URL.revokeObjectURL(u)), [urlsFotos]);
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([]);
  const [selectedChecklistItems, setSelectedChecklistItems] = useState<number[]>([]);
  const [checklistQuantities, setChecklistQuantities] = useState<Record<number, number>>({});
  const [loadingChecklist, setLoadingChecklist] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // useRef además del estado: dos clics seguidos llegan antes de que React vuelva a pintar el botón deshabilitado
  const submittingRef = useRef(false);
  const { hasRole } = useAuth();
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'vehiculo' | 'prioridad' | 'tipoMantenimiento' | 'trabajos' | 'tipoReporte' | 'descripcion', string>>>({});
  const [showConfirmDuplicate, setShowConfirmDuplicate] = useState(false);
  const [duplicateInfo, setDuplicateInfo] = useState<{ tipo: 'orden' | 'reporte'; folio: string; fecha?: string } | null>(null);
  const [tiposVehiculoCatalogo, setTiposVehiculoCatalogo] = useState<Array<{ id: number; nombre: string; imagenUrl?: string; imagenFallasUrl?: string; flujoMantenimiento?: string }>>([]);
  // Equipos eléctricos (versión final 22-nov): tipo de reporte (síntoma) del catálogo y descripción; reportan solo el
  // Líder (equipos de su área) y el Técnico del proveedor. El horómetro lo registra el técnico en la inspección previa.
  const [tipoReporte, setTipoReporte] = useState('');
  const [tiposReporte, setTiposReporte] = useState<string[] | null>(null);
  const [errorTiposReporte, setErrorTiposReporte] = useState('');
  const [descripcionFalla, setDescripcionFalla] = useState('');
  const [tipoVehiculoIdSeleccionado, setTipoVehiculoIdSeleccionado] = useState<number | null>(null);
  const [tipoVehiculoNombreSeleccionado, setTipoVehiculoNombreSeleccionado] = useState('');
  const [vehicleImageUrl, setVehicleImageUrl] = useState<string | undefined>(undefined);
  const [vehicleImagePoints, setVehicleImagePoints] = useState<VehicleImagePoint[]>([]);
  const [selectedImageFaults, setSelectedImageFaults] = useState<ReportImageFaultCreateRequest[]>([]);
  // Cantidad por componente (PDF 06-nov: componente + cantidad en una sola sección)
  const [cantidadesComponente, setCantidadesComponente] = useState<Record<number, number>>({});
  const [loadingImagePoints, setLoadingImagePoints] = useState(false);
  const [showImageSelectorModal, setShowImageSelectorModal] = useState(false);

  // FV-03: cada punto de la foto es una actividad del checklist (se ubica en Fallas visuales). Los puntos anteriores
  // que aún no se ligan a una actividad también se ofrecen (auditoría visual de nov-2026: al ocultarlos "se perdieron"
  // componentes de la foto); se marcan como "sin actividad ligada" y no generan trabajo con costo.
  const actividadPorPunto: Record<number, ChecklistItem | undefined> = {};
  vehicleImagePoints.forEach((point) => {
    actividadPorPunto[point.id] = actividadDeComponente(point, checklistItems);
  });
  // Numeracion estable de los componentes: se ordena por id (orden de carga) y se enumera 1..N.
  // Ese numero es el que se pinta sobre la foto y en la lista lateral (estilo cajitas de la presentacion).
  const orderedImagePoints = [...vehicleImagePoints].sort((a, b) => a.id - b.id);
  const imagePointNumbers: Record<number, number> = {};
  orderedImagePoints.forEach((point, index) => {
    imagePointNumbers[point.id] = index + 1;
  });
  const actividadesConComponente = new Set(Object.values(actividadPorPunto).filter(Boolean).map((a) => a!.id));
  const otrasActividades = checklistItems.filter((i) => !actividadesConComponente.has(i.id));
  const esElectrico = tiposVehiculoCatalogo.find((t) => t.id === tipoVehiculoIdSeleccionado)?.flujoMantenimiento === 'Electrico';
  // Mismos mensajes que el servidor (403): en equipos eléctricos el Operador y el Administrador no reportan
  const sinPermisoElectrico = hasRole(['Lider', 'Tecnico'])
    ? ''
    : hasRole(['Administrador', 'SuperUsuario', 'Supervisor'])
      ? 'En los equipos eléctricos el reporte lo crea el Líder del área o un técnico del proveedor; el Administrador lo consulta.'
      : 'En los equipos eléctricos el Operador no crea reportes: avisa al Líder de tu área para que lo reporte.';

  // Tipos de reporte del catálogo de fallas: se cargan la primera vez que se elige un equipo eléctrico
  useEffect(() => {
    if (!esElectrico || tiposReporte !== null) return;
    let vigente = true;
    void electricosService.catalogo().then((r) => {
      if (!vigente) return;
      if (r.success && r.data) {
        setTiposReporte(r.data.tiposReporte.filter((t) => t.activo).map((t) => t.nombre));
        setErrorTiposReporte('');
      } else setErrorTiposReporte(r.message || 'No se pudieron cargar los tipos de reporte.');
    });
    return () => { vigente = false; };
  }, [esElectrico, tiposReporte]);

  /** Orden activa o reporte pendiente para el vehículo: se pide confirmación antes de crear otro */
  const getDuplicate = (res: any): { tipo: 'orden' | 'reporte'; folio: string; fecha?: string } | null => {
    const code = res?.errorCode || (res?.errors && res.errors.length > 0 ? res.errors[0] : null);
    const msg = (res?.message || '').toLowerCase();
    const meta = res?.metadata || res?.data?.metadata || res?.data || {};
    if (code === 'DuplicateActiveReport' || msg.includes('ya tiene un reporte activo')) {
      return {
        tipo: 'reporte',
        folio: meta?.existingReportFolio || meta?.ExistingReportFolio || 'N/A',
        fecha: meta?.existingReportFecha || meta?.ExistingReportFecha
      };
    }
    if (code === 'DuplicateActiveOrder' || msg.includes('ya tiene una orden de trabajo activa')) {
      return { tipo: 'orden', folio: meta?.existingOrderFolio || meta?.ExistingOrderFolio || meta?.folio || 'N/A' };
    }
    return null;
  };

  // Un solo aviso por acción; se pinta en el body para que siga visible después de cerrar la ventana
  const showGlobalToast = (message: string, tono: 'exito' | 'aviso' = 'exito') => {
    if (typeof document === 'undefined') return;
    const colores = tono === 'exito' ? 'bg-green-50 border-green-200 text-green-800' : 'bg-amber-50 border-amber-200 text-amber-900';
    const wrapper = document.createElement('div');
    wrapper.className =
      'fixed top-6 right-6 z-[2000] transition-opacity duration-200 ease-out';
    wrapper.innerHTML = `<div class="${colores} border px-8 py-6 rounded-xl shadow-2xl flex items-center gap-4 min-w-[350px]">
      <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>
      <div class="text-lg leading-snug font-bold"></div>
    </div>`;
    // textContent: el folio/mensaje nunca se interpreta como HTML
    (wrapper.querySelector('.text-lg') as HTMLElement).textContent = message;
    document.body.appendChild(wrapper);
    setTimeout(() => {
      wrapper.style.opacity = '0';
      setTimeout(() => wrapper.remove(), 300);
    }, 5000);
  };
  const scanVideoRef = useRef<HTMLVideoElement>(null);
  const scanStreamRef = useRef<MediaStream | null>(null);
  const evidenceVideoRef = useRef<HTMLVideoElement>(null);
  const evidenceStreamRef = useRef<MediaStream | null>(null);
  const [isCameraOn, setIsCameraOn] = useState(false);

const vehiculosFetchSeqRef = useRef(0);
const vehiculosDebounceRef = useRef<number | null>(null);

const templatesCacheRef = useRef(new Map<string, ChecklistItem[]>());
const checklistReqSeqRef = useRef(0);

  const buildImageKey = useCallback((tipoVehiculoId?: number | null) => {
    if (!tipoVehiculoId || Number.isNaN(Number(tipoVehiculoId))) return '';
    return `tipo_${Number(tipoVehiculoId)}`;
  }, []);

  const loadTiposVehiculoCatalogo = useCallback(async () => {
    try {
      const res = await catalogosService.getTiposVehiculo();
      if (res.success && Array.isArray(res.data)) {
        setTiposVehiculoCatalogo(
          res.data.map((t) => ({
            id: t.id,
            nombre: t.nombre,
            imagenUrl: t.imagenUrl,
            imagenFallasUrl: t.imagenFallasUrl,
            flujoMantenimiento: (t as { flujoMantenimiento?: string }).flujoMantenimiento,
          }))
        );
      } else {
        setTiposVehiculoCatalogo([]);
      }
    } catch (err) {
      console.error('No se pudo cargar catálogo de tipos de vehículo', err);
      setTiposVehiculoCatalogo([]);
    }
  }, []);

  const loadVehicleImagePointsByTipo = useCallback(async (tipoVehiculoId?: number | null) => {
    if (!tipoVehiculoId) {
      setVehicleImagePoints([]);
      return;
    }

    const imageKey = buildImageKey(tipoVehiculoId);
    if (!imageKey) {
      setVehicleImagePoints([]);
      return;
    }

    setLoadingImagePoints(true);
    try {
      const res = await vehicleImagePointsService.getAll({ imageKey, onlyActive: true });
      if (res.success && Array.isArray(res.data)) {
        setVehicleImagePoints(res.data);
      } else {
        setVehicleImagePoints([]);
      }
    } catch (err) {
      console.error('No se pudieron cargar puntos de imagen del vehículo', err);
      setVehicleImagePoints([]);
    } finally {
      setLoadingImagePoints(false);
    }
  }, [buildImageKey]);

  const handleToggleImagePoint = useCallback((point: VehicleImagePoint) => {
    setFieldErrors((f) => ({ ...f, trabajos: undefined }));
    setSelectedImageFaults((prev) => {
      const idx = prev.findIndex(
        (x) =>
          x.imageFaultId === point.imageFaultId &&
          (x.vehicleImagePointId || 0) === point.id
      );
      if (idx >= 0) {
        return prev.filter((_, i) => i !== idx);
      }
      return [...prev, { imageFaultId: point.imageFaultId, vehicleImagePointId: point.id }];
    });
    setCantidadesComponente((q) => (q[point.id] ? q : { ...q, [point.id]: 1 }));
  }, []);

  const applyTipoVehiculoContext = useCallback((tipoVehiculoId?: number | null) => {
    const parsed = tipoVehiculoId ? Number(tipoVehiculoId) : null;
    setTipoVehiculoIdSeleccionado(parsed);
    void loadVehicleImagePointsByTipo(parsed);
  }, [loadVehicleImagePointsByTipo]);

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      stopCameraEvidence();
      resetForm();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    void loadTiposVehiculoCatalogo();
  }, [isOpen, loadTiposVehiculoCatalogo]);

  useEffect(() => {
    if (!tipoVehiculoIdSeleccionado) {
      setTipoVehiculoNombreSeleccionado('');
      setVehicleImageUrl(undefined);
      return;
    }

    const tipo = tiposVehiculoCatalogo.find((t) => t.id === tipoVehiculoIdSeleccionado);
    setTipoVehiculoNombreSeleccionado(tipo?.nombre || `Tipo ${tipoVehiculoIdSeleccionado}`);
    const preferredImage = tipo?.imagenFallasUrl || tipo?.imagenUrl;
    if (!preferredImage) {
      setVehicleImageUrl(undefined);
      return;
    }
    const full = getFullImageUrl(preferredImage);
    const sep = full.includes('?') ? '&' : '?';
    setVehicleImageUrl(`${full}${sep}v=${Date.now()}`);
  }, [tipoVehiculoIdSeleccionado, tiposVehiculoCatalogo]);

  useEffect(() => {
    if (!isOpen) return;

    const codigoInicial = (initialVehiculoCodigo || '').trim();
    const tienePrefill = Boolean(initialVehiculoId || codigoInicial);

    if (!tienePrefill && !forceFormStep) return;

    const mantenimientoInicial = initialTipoMantenimiento || '';

    setStep('form');
    setTipoMantenimiento(mantenimientoInicial);
    setError('');

    const prefillVehiculo = async () => {
      if (initialVehiculoId && codigoInicial) {
        const option: VehiculoOption = {
          value: String(initialVehiculoId),
          label: codigoInicial,
          description: '',
          meta: { codigo: codigoInicial },
        };
        setVehiculoSeleccionado(option);
        setCodigoVehiculo(codigoInicial);
        await loadChecklistItems(initialVehiculoId, undefined, false);
        return;
      }

      if (initialVehiculoId) {
        try {
          const vehiculoRes = await vehiculosService.getById(initialVehiculoId);
          if (vehiculoRes.success && vehiculoRes.data) {
            const codigo = (vehiculoRes.data.codigo || '').trim();
            const option: VehiculoOption = {
              value: String(initialVehiculoId),
              label: codigo,
              description: vehiculoRes.data.areaNombre || vehiculoRes.data.estadoNombre || '',
              meta: {
                codigo,
                tipo: vehiculoRes.data.tipoNombre,
                area: vehiculoRes.data.areaNombre,
                tipoId: vehiculoRes.data.tipo,
              },
            };
            setVehiculoSeleccionado(option);
            setCodigoVehiculo(codigo);
            applyTipoVehiculoContext(vehiculoRes.data.tipo);
            await loadChecklistItems(initialVehiculoId, undefined, false);
            return;
          }
        } catch (err) {
          console.error('No se pudo precargar el vehiculo en reporte de falla', err);
        }
      }

      if (codigoInicial) {
        const vehiculoRes = await vehiculosService.getByCodigo(codigoInicial).catch(() => null);
        if (vehiculoRes?.success && vehiculoRes.data) {
          const v = vehiculoRes.data;
          setVehiculoSeleccionado({
            value: String(v.id),
            label: v.codigo,
            description: v.areaNombre || v.estadoNombre || '',
            meta: { codigo: v.codigo, tipo: v.tipoNombre, area: v.areaNombre, tipoId: v.tipo },
          });
          setCodigoVehiculo(v.codigo);
          applyTipoVehiculoContext(v.tipo);
          await loadChecklistItems(v.id, undefined, false);
        } else {
          setVehiculoSeleccionado(null);
          setCodigoVehiculo('');
          setError(`El vehículo ${codigoInicial} no está registrado en la plataforma. Regístralo en Flota de Contenedores antes de generar el reporte de falla.`);
        }
      }
    };

    void prefillVehiculo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialVehiculoId, initialVehiculoCodigo, initialTipoMantenimiento, forceFormStep]);


  const fetchVehiculos = useCallback((busqueda: string): Promise<VehiculoOption[]> => {
    const typed = (busqueda || '').trim();

    vehiculosFetchSeqRef.current += 1;
    const mySeq = vehiculosFetchSeqRef.current;

    if (vehiculosDebounceRef.current) {
      window.clearTimeout(vehiculosDebounceRef.current);
    }

    return new Promise((resolve) => {
      vehiculosDebounceRef.current = window.setTimeout(async () => {
        if (mySeq !== vehiculosFetchSeqRef.current) {
          resolve([]);
          return;
        }

        try {
          const res = await vehiculosService.getAll({
            busqueda: typed || undefined,
            soloActivos: true,
            page: 1,
            pageSize: 10,
          });

          const options: VehiculoOption[] = [];
          if (res.success && res.data) {
            const data = res.data as any;
            const items =
              (data && (data.items || data.Items)) ||
              (Array.isArray(data) ? data : []);

            (items || []).forEach((v: any) => {
              options.push({
                value: v.id.toString(),
                label: `${v.codigo}${v.tipoNombre ? ` - ${v.tipoNombre}` : ''}`,
                description: v.areaNombre || v.estadoNombre || '',
                meta: { codigo: v.codigo, tipo: v.tipoNombre, area: v.areaNombre, tipoId: v.tipo },
              });
            });
          }

          // Solo vehículos registrados: el reporte ya no da de alta vehículos (PDF 29-oct)
          resolve(options);
        } catch (err) {
          console.error('No se pudo cargar vehiculos', err);
          resolve([]);
        }
      }, 250);
    });
  }, []);

  const resetForm = () => {
    setStep('scan');
    setVehiculoSeleccionado(null);
    setCodigoVehiculo('');
    setPrioridad('');
    setTipoMantenimiento('');
    setTipoReporte('');
    setDescripcionFalla('');
    setFotos([]);
    setChecklistItems([]);
    setSelectedChecklistItems([]);
    setChecklistQuantities({});
    setTipoVehiculoIdSeleccionado(null);
    setTipoVehiculoNombreSeleccionado('');
    setVehicleImageUrl(undefined);
    setVehicleImagePoints([]);
    setSelectedImageFaults([]);
    setCantidadesComponente({});
    setShowImageSelectorModal(false);
    setError('');
    setFieldErrors({});
    setShowConfirmDuplicate(false);
    setDuplicateInfo(null);
  };


  const stopCamera = () => {
    if (scanStreamRef.current) {
      scanStreamRef.current.getTracks().forEach((track) => track.stop());
      scanStreamRef.current = null;
    }
    if (scanVideoRef.current) {
      scanVideoRef.current.srcObject = null;
    }
    setIsScanning(false);
    setIsCameraOn(false);
  };

  const handleManualEntry = () => {
    setStep('form');
    stopCamera();
  };

    const loadChecklistItems = async (
    vehiculoId?: number,
    tipoVehiculoId?: number,
    autoSelect = false
  ) => {
    if (!vehiculoId && tipoVehiculoId === undefined) return;

    const reqSeq = ++checklistReqSeqRef.current;
    let tipoVehiculo = tipoVehiculoId;

    setLoadingChecklist(true);
    try {
      if (vehiculoId) {
        try {
          const vehiculoRes = await vehiculosService.getById(vehiculoId);
          if (vehiculoRes.success && vehiculoRes.data) {
            tipoVehiculo = vehiculoRes.data.tipo;
            applyTipoVehiculoContext(Number(vehiculoRes.data.tipo));
          }
        } catch (vehiculoErr) {
          console.error('Error al obtener el tipo de vehiculo:', vehiculoErr);
        }
      } else if (tipoVehiculo !== undefined && tipoVehiculo !== null) {
        applyTipoVehiculoContext(Number(tipoVehiculo));
      }

      if (tipoVehiculo === undefined || tipoVehiculo === null || Number.isNaN(Number(tipoVehiculo))) {
        applyTipoVehiculoContext(null);
        setChecklistItems([]);
        setSelectedChecklistItems([]);
        setError('No se pudo determinar el tipo de vehiculo para cargar el checklist.');
        return;
      }

      // 12.3: un checklist por tipo de vehículo; ya no depende del mantenimiento ni de asignaciones
      const tipoNum = Number(tipoVehiculo);
      let items = templatesCacheRef.current.get(String(tipoNum));
      if (!items) {
        const res = await checklistService.getPorTipo(tipoNum);
        if (!res.success) throw new Error(res.message || 'No se pudo cargar el checklist');
        items = (res.data?.items || []) as ChecklistItem[];
        templatesCacheRef.current.set(String(tipoNum), items);
      }

      if (reqSeq !== checklistReqSeqRef.current) return;

      setChecklistItems(items);
      if (autoSelect) setSelectedChecklistItems(items.map((i) => i.id));
      else setSelectedChecklistItems([]);
      setChecklistQuantities({});
      // Equipos eléctricos: el reporte no lleva actividades (tipo de reporte y descripción; el diagnóstico lo hace el taller)
      const tipoElectrico = tiposVehiculoCatalogo.find((t) => t.id === tipoNum)?.flujoMantenimiento === 'Electrico';
      setError(items.length === 0 && !tipoElectrico ? 'No hay checklist configurado para este tipo de vehículo.' : '');
    } catch (err) {
      console.error('Error al cargar los items del checklist:', err);
      setChecklistItems([]);
      setSelectedChecklistItems([]);
      setError('Error al cargar el checklist.');
    } finally {
      setLoadingChecklist(false);
    }
  };

    const handleScanResult
 = async (codigo: string) => {
    stopCamera();
    try {
      const response = await vehiculosService.getAll({ busqueda: codigo });
      const data: any = response.data;
      const items = (data && (data.items || data.Items)) || (Array.isArray(data) ? data : []);
      // La búsqueda es por "contiene": se toma solo el vehículo con ese código exacto
      const vehiculo = items.find((v: { codigo?: string }) => (v.codigo || '').trim().toLowerCase() === codigo.trim().toLowerCase());

      if (vehiculo) {
        const option: VehiculoOption = {
          value: vehiculo.id.toString(),
          label: `${vehiculo.codigo}${vehiculo.tipoNombre ? ` - ${vehiculo.tipoNombre}` : ''}`,
          description: vehiculo.areaNombre || vehiculo.estadoNombre || '',
          meta: { codigo: vehiculo.codigo, tipo: vehiculo.tipoNombre, area: vehiculo.areaNombre, tipoId: vehiculo.tipo },
        };

        setVehiculoSeleccionado(option);
        setCodigoVehiculo(vehiculo.codigo);
        setSelectedImageFaults([]);
        applyTipoVehiculoContext(vehiculo.tipo);
        setStep('form');
        await loadChecklistItems(vehiculo.id, undefined, false);
      } else {
        setVehiculoSeleccionado(null);
        setCodigoVehiculo('');
        setSelectedImageFaults([]);
        applyTipoVehiculoContext(null);
        setStep('form');
        setError(`El vehículo ${codigo} no está registrado en la plataforma. Regístralo en Flota de Contenedores antes de generar el reporte de falla.`);
      }
    } catch {
      setVehiculoSeleccionado(null);
      setCodigoVehiculo('');
      setSelectedImageFaults([]);
      applyTipoVehiculoContext(null);
      setStep('form');
      setError('No se pudo buscar el vehículo. Inténtalo de nuevo o búscalo por código.');
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      setFotos((prev) => [...prev, ...Array.from(e.target.files!)]);
    }
  };

  const stopCameraEvidence = () => {
    if (evidenceStreamRef.current) {
      evidenceStreamRef.current.getTracks().forEach((t) => t.stop());
      evidenceStreamRef.current = null;
    }
    if (evidenceVideoRef.current) {
      evidenceVideoRef.current.srcObject = null;
    }
    setIsCameraOn(false);
  };

  const startCameraEvidence = async () => {
    try {
      if (evidenceStreamRef.current) {
        evidenceStreamRef.current.getTracks().forEach((t) => t.stop());
        evidenceStreamRef.current = null;
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      evidenceStreamRef.current = stream;
      setIsCameraOn(true);
      if (evidenceVideoRef.current) {
        evidenceVideoRef.current.srcObject = stream;
        evidenceVideoRef.current.onloadedmetadata = () => {
          evidenceVideoRef.current?.play().catch(() => {});
        };
      }
    } catch {
      setError('No se pudo acceder a la camara. Usa la galeria.');
      setIsCameraOn(false);
    }
  };

  useEffect(() => {
    if (isScanning && scanStreamRef.current && scanVideoRef.current) {
      scanVideoRef.current.srcObject = scanStreamRef.current;
      scanVideoRef.current.onloadedmetadata = () => {
        scanVideoRef.current?.play().catch(() => {});
      };
    }
  }, [isScanning]);

  useEffect(() => {
    if (isCameraOn && evidenceStreamRef.current && evidenceVideoRef.current) {
      evidenceVideoRef.current.srcObject = evidenceStreamRef.current;
      evidenceVideoRef.current.onloadedmetadata = () => {
        evidenceVideoRef.current?.play().catch(() => {});
      };
    }
    if (!isCameraOn && evidenceVideoRef.current) {
      evidenceVideoRef.current.srcObject = null;
    }
  }, [isCameraOn]);

  const capturePhoto = () => {
    if (!evidenceVideoRef.current || !isCameraOn) return;
    const video = evidenceVideoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (blob) {
        const file = new File([blob], `captura-${Date.now()}.jpg`, { type: 'image/jpeg' });
        setFotos((prev) => [...prev, file]);
      }
    }, 'image/jpeg', 0.92);
  };

  const removePhoto = (index: number) => {
    setFotos((prev) => prev.filter((_, i) => i !== index));
  };

  /** Validación antes de enviar (requerimiento 9.1.2); los mensajes se muestran debajo de cada campo */
  const validar = () => {
    const code = (vehiculoSeleccionado?.meta?.codigo || codigoVehiculo).trim();
    const errores: typeof fieldErrors = {};
    if (!code) errores.vehiculo = 'Selecciona o escanea el vehículo.';
    else if (!vehiculoSeleccionado) errores.vehiculo = `El vehículo ${code} no está registrado en la plataforma. Regístralo en Flota de Contenedores antes de generar el reporte de falla.`;
    if (esElectrico) {
      // Equipos eléctricos: equipo, tipo de reporte y descripción (sin prioridad, componentes ni horómetro)
      if (sinPermisoElectrico) errores.vehiculo = sinPermisoElectrico;
      if (!tipoReporte) errores.tipoReporte = 'Elige el tipo de reporte (síntoma).';
      if (!descripcionFalla.trim()) errores.descripcion = 'Escribe la descripción de la falla.';
      setFieldErrors(errores);
      return Object.keys(errores).length === 0;
    }
    if (!prioridad) errores.prioridad = 'Selecciona el nivel de prioridad.';
    if (!tipoMantenimiento) errores.tipoMantenimiento = 'Selecciona el tipo de mantenimiento.';
    const otrasElegidas = selectedChecklistItems.filter((id) => otrasActividades.some((a) => a.id === id));
    if (otrasElegidas.length === 0 && selectedImageFaults.length === 0) {
      errores.trabajos = 'Selecciona al menos un componente con falla.';
    } else if (
      selectedImageFaults.some((f) => (cantidadesComponente[f.vehicleImagePointId ?? 0] ?? 1) < 1) ||
      otrasElegidas.some((id) => !checklistQuantities[id] || checklistQuantities[id] < 1)
    ) {
      errores.trabajos = 'Cada componente seleccionado debe tener una cantidad de 1 o más.';
    }
    setFieldErrors(errores);
    return Object.keys(errores).length === 0;
  };

  /**
   * Arma el reporte tal como se va a registrar. Lo usan la vista previa (9.1.4) y el envío,
   * así lo que el usuario confirma es exactamente lo que se guarda.
   */
  const armarReporte = () => {
    const code = (vehiculoSeleccionado?.meta?.codigo || codigoVehiculo).trim();

    // PDF 06-nov: cada componente genera su actividad con la cantidad capturada; las actividades sin componente
    // en la foto se eligen en la misma sección ("Otras actividades")
    const porActividad = new Map<number, number>();
    const componentes = selectedImageFaults.map((fault) => {
      const point = vehicleImagePoints.find((p) => p.id === fault.vehicleImagePointId);
      const actividad = point ? actividadDeComponente(point, checklistItems) : undefined;
      const cantidad = point ? cantidadesComponente[point.id] ?? 1 : 1;
      if (actividad) porActividad.set(actividad.id, (porActividad.get(actividad.id) ?? 0) + cantidad);
      return {
        numero: point ? imagePointNumbers[point.id] : undefined,
        nombre: point?.imageFaultName || 'Componente',
        cantidad,
        actividad: actividad?.pregunta
      };
    });
    selectedChecklistItems
      .filter((id) => otrasActividades.some((a) => a.id === id))
      .forEach((id) => porActividad.set(id, (porActividad.get(id) ?? 0) + (checklistQuantities[id] || 1)));
    const trabajos = Array.from(porActividad.entries()).map(([id, cantidad]) => ({
      id,
      pregunta: checklistItems.find((i) => i.id === id)?.pregunta ?? `Trabajo ${id}`,
      cantidad
    }));

    const itemsSummary = trabajos.map((t) => t.pregunta).join(', ');
    const visualNames = Array.from(new Set(componentes.filter((c) => c.nombre !== 'Componente').map((c) => c.nombre)));
    const visualSummary = visualNames.length > 0 ? `Fallas visuales: ${visualNames.join(', ')}` : '';
    const descripcionCompuesta = [itemsSummary, visualSummary].filter(Boolean).join(' | ');

    const reporteData: ReporteFallaCreateRequest = esElectrico
      ? {
          // Equipos eléctricos: siempre correctivo (el preventivo lo inicia el técnico), el equipo sale de operación;
          // sin componentes ni prioridad (el diagnóstico lo hace el taller en la inspección previa)
          codigoVehiculo: code,
          descripcion: descripcionFalla.trim(),
          tipoReporte,
          prioridad: Prioridad.Media,
          puedeOperar: false,
          tipoMantenimiento: 'Correctivo',
          checklistItemIds: [],
          checklistItems: [],
          imageFaults: []
        }
      : {
          codigoVehiculo: code,
          descripcion: descripcionCompuesta || 'Reporte de falla generado desde selector visual/checklist',
          prioridad: Prioridad[prioridad as keyof typeof Prioridad] || Prioridad.Media,
          // PDF 06-nov: lo decide el tipo de mantenimiento; la prioridad solo es informativa.
          puedeOperar: tipoMantenimiento !== 'Correctivo',
          tipoMantenimiento,
          checklistItemIds: [], // Legacy
          checklistItems: trabajos.map((t) => ({ id: t.id, cantidad: t.cantidad })), // New structure
          imageFaults: selectedImageFaults
        };

    return { code, trabajos, componentes, reporteData };
  };

  /** "Revisar reporte": valida y muestra la vista previa; el envío se hace al confirmar */
  const irAVistaPrevia = () => {
    if (submittingRef.current) return;
    if (!validar()) {
      setError('');
      return;
    }
    setError('');
    setStep('preview');
  };

  const handleSubmit = async (force: boolean = false) => {
    if (submittingRef.current) return;
    if (!validar()) {
      setError('');
      setStep('form');
      return;
    }
    const { reporteData } = armarReporte();

    submittingRef.current = true;
    setIsSubmitting(true);
    setError('');
    if (!force) setShowConfirmDuplicate(false);

    try {
      const response = await reportesService.createWithAutoChecklist(reporteData, force);

      if (response.success && response.data?.id) {
        const reporteId = response.data.id;
        const folio = (response.data as any).folio as string | undefined;
        let fotosFallidas = 0;
        if (fotos.length > 0) {
          const resultados = await Promise.allSettled(
            fotos.map((foto) =>
              reportesService.uploadEvidencia(reporteId, foto, `Evidencia de falla: ${foto.name}`, 'antes')
            )
          );
          fotosFallidas = resultados.filter((r) => r.status === 'rejected' || !r.value?.success).length;
        }

        // El reporte ya existe: se cierra la ventana aunque fallen fotos, para no poder generarlo dos veces
        // (equipos eléctricos: el mensaje del servidor trae la orden que se generó)
        const creado = esElectrico && response.message ? response.message : `Reporte ${folio ?? ''} creado con éxito`;
        if (fotosFallidas > 0) {
          showGlobalToast(`${creado}, pero ${fotosFallidas} foto(s) no se pudieron subir`, 'aviso');
        } else {
          showGlobalToast(creado);
        }
        window.dispatchEvent(new CustomEvent('notifications:refresh'));
        onSuccess?.(reporteId);
        onClose();
        return;
      }

      const duplicado = getDuplicate(response);
      if (duplicado) {
        setDuplicateInfo(duplicado);
        setError('');
        setShowConfirmDuplicate(true);
      } else {
        // Cerrar el aviso de duplicado (si se confirmó desde ahí) para que el error no quede tapado,
        // y avisarlo también arriba: en la vista previa el mensaje queda fuera de la vista
        const mensaje = response.message || 'Error al crear reporte';
        setShowConfirmDuplicate(false);
        setError(mensaje);
        toast.error(mensaje);
      }
    } catch (err: any) {
      console.error('Error in handleSubmit:', err);
      const resData = err.response?.data || err;
      const duplicado = getDuplicate(resData);
      if (duplicado) {
        setDuplicateInfo(duplicado);
        setError('');
        setShowConfirmDuplicate(true);
      } else {
        const mensaje = resData?.message || err.message || 'No se pudo crear el reporte. Revise su conexion.';
        setShowConfirmDuplicate(false);
        setError(mensaje);
        toast.error(mensaje);
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const skipAndSubmit = () => {
    void handleSubmit(true);
  };

  if (!isOpen) return null;

  // Colores en línea: index.css pinta todos los <p> y bordes de <select> por fuera de las capas de Tailwind
  const errorCampo = (campo: keyof typeof fieldErrors) =>
    fieldErrors[campo] ? (
      <p className="mt-1 text-sm font-medium" style={{ color: '#dc2626', marginBottom: 0 }}>
        {fieldErrors[campo]}
      </p>
    ) : null;
  const bordeError = (campo: keyof typeof fieldErrors) => (fieldErrors[campo] ? { borderColor: '#ef4444' } : undefined);

  /** 9.1.4: lo que se va a registrar, para confirmarlo antes de enviar */
  const renderVistaPrevia = () => {
    const { code, trabajos, componentes, reporteData } = armarReporte();
    const area = vehiculoSeleccionado?.meta?.area;
    const fila = (etiqueta: string, valor: React.ReactNode) => (
      <div className="flex flex-col gap-1 sm:flex-row sm:gap-3">
        <span className="w-48 flex-shrink-0 text-sm font-semibold text-gray-600">{etiqueta}</span>
        <span className="text-sm text-gray-900" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{valor}</span>
      </div>
    );

    // Equipos eléctricos: resumen y "Confirmar reporte"; el equipo queda fuera de servicio desde ese momento
    if (esElectrico) {
      return (
        <div className="flex flex-col gap-5" data-testid="vista-previa-reporte">
          <div>
            <h3 className="text-xl font-bold text-gray-900">Confirma el reporte</h3>
            <p className="text-sm text-gray-600">Revisa que todo esté correcto. Así se va a registrar:</p>
          </div>
          <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50" style={{ padding: 16 }} data-testid="resumen-reporte-electrico">
            {fila(
              'Equipo',
              <>
                <span className="font-mono font-bold">{code}</span>
                {tipoVehiculoNombreSeleccionado ? ` · ${tipoVehiculoNombreSeleccionado}` : ''}
                {area ? ` · ${area}` : ''}
              </>
            )}
            {fila('Tipo de reporte', reporteData.tipoReporte)}
            {fila('Descripción de la falla', reporteData.descripcion)}
            {fila('Mantenimiento', 'Correctivo: la orden de trabajo se genera sola para el proveedor de equipos eléctricos')}
            {fotos.length > 0 && fila('Imágenes adjuntas', `${fotos.length}`)}
          </div>
          {fotos.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {fotos.map((foto, i) => (
                <img key={i} src={urlsFotos[i]} alt={`Imagen ${i + 1} (${foto.name})`} className="h-20 w-20 rounded-lg border object-cover" />
              ))}
            </div>
          )}
          <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 text-sm text-amber-900" style={{ padding: 14 }} data-testid="aviso-fuera-servicio">
            <AlertTriangle className="h-5 w-5 flex-shrink-0" />
            <span>
              Al confirmar, el equipo <strong>{code}</strong> queda <strong>Fuera de servicio</strong> (pendiente de ingreso al taller) desde este
              momento y no debe operarse hasta que el taller lo libere.
            </span>
          </div>
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 text-sm text-red-700" style={{ padding: 12 }} data-testid="error-reporte">
              {error}
            </div>
          )}
          <div className="flex flex-wrap gap-3 pt-2">
            <Button variant="outline" onClick={() => { setError(''); setStep('form'); }} className="flex-1" disabled={isSubmitting}>
              Corregir
            </Button>
            <Button
              onClick={() => void handleSubmit(false)}
              disabled={isSubmitting}
              className="flex-1 whitespace-normal bg-yellow-500 hover:bg-yellow-600 text-white"
              data-testid="confirmar-reporte"
            >
              {isSubmitting ? 'Enviando...' : 'Confirmar reporte'}
            </Button>
          </div>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-5" data-testid="vista-previa-reporte">
        <div>
          <h3 className="text-xl font-bold text-gray-900">Vista previa del reporte</h3>
          <p className="text-sm text-gray-600">Revisa que todo esté correcto. Así se va a registrar:</p>
        </div>

        <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-gray-50" style={{ padding: 16 }}>
          {fila(
            'Vehículo',
            <>
              <span className="font-mono font-bold">{code}</span>
              {tipoVehiculoNombreSeleccionado ? ` · ${tipoVehiculoNombreSeleccionado}` : ''}
              {area ? ` · ${area}` : ''}
            </>
          )}
          {fila('Tipo de mantenimiento', `${reporteData.tipoMantenimiento} · ${reporteData.puedeOperar ? 'El vehículo puede continuar operando' : 'El vehículo no puede operar'}`)}
          {fila('Prioridad', `${prioridad} (informativa para mantenimiento)`)}
          {fila('Descripción de la falla', reporteData.descripcion)}
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-gray-700">Componentes con falla ({componentes.length})</p>
          {componentes.length === 0 ? (
            <p className="text-sm text-gray-500">Ninguno</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {componentes.map((c, i) => (
                <li key={i} className="rounded-full border border-blue-200 bg-blue-50 text-sm text-blue-900" style={{ padding: '4px 12px' }}>
                  {c.numero ? `#${c.numero} ` : ''}
                  {c.nombre} · Cant: {c.cantidad}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-gray-700">Actividades que se generan en la orden ({trabajos.length})</p>
          {trabajos.length === 0 ? (
            <p className="text-sm text-gray-500">Ninguno</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {trabajos.map((t) => (
                <li key={t.id} className="flex justify-between gap-3 border-b border-gray-100 text-sm text-gray-900" style={{ paddingBottom: 4 }}>
                  <span>{t.pregunta}</span>
                  <span className="flex-shrink-0 text-gray-600">× {t.cantidad ?? 1}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-gray-700">Imágenes adjuntas ({fotos.length})</p>
          {fotos.length === 0 ? (
            <p className="text-sm text-gray-500">Sin imágenes</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {fotos.map((foto, i) => (
                <img key={i} src={urlsFotos[i]} alt={`Imagen ${i + 1} (${foto.name})`} className="h-24 w-24 rounded-lg border object-cover" />
              ))}
            </div>
          )}
        </div>

        <div className="flex gap-3 pt-2">
          <Button variant="outline" onClick={() => setStep('form')} className="flex-1" disabled={isSubmitting}>
            Corregir
          </Button>
          <Button
            onClick={() => void handleSubmit(false)}
            disabled={isSubmitting}
            className="flex-1 bg-yellow-500 hover:bg-yellow-600 text-white"
          >
            {isSubmitting ? 'Enviando...' : 'Confirmar y generar reporte'}
          </Button>
        </div>
      </div>
    );
  };

  return (
    <>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 bg-opacity-50">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto border border-gray-300">
        {showConfirmDuplicate && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60">
            <div className="bg-white rounded-xl shadow-2xl p-8 max-w-md w-full mx-4 space-y-6">
              <div className="flex items-center gap-3 text-amber-600">
                <AlertTriangle className="h-8 w-8" />
                <h3 className="text-xl font-bold">
                  {duplicateInfo?.tipo === 'reporte' ? 'Reporte activo detectado' : 'Orden activa detectada'}
                </h3>
              </div>

              <div className="space-y-4 text-gray-600">
                <p>
                  {duplicateInfo?.tipo === 'reporte'
                    ? 'El vehículo ya tiene un reporte de falla pendiente (todavía sin orden de trabajo):'
                    : 'El vehículo seleccionado ya tiene una orden de trabajo activa:'}
                  {duplicateInfo && (
                    <span className="block mt-1 font-mono font-bold text-gray-900 bg-gray-100 p-2 rounded text-center">
                      {duplicateInfo.folio}
                      {duplicateInfo.fecha ? ` · ${new Date(duplicateInfo.fecha).toLocaleDateString('es-MX')}` : ''}
                    </span>
                  )}
                </p>
                <p className="text-sm">¿Deseas crear este nuevo reporte de falla de todos modos?</p>
              </div>

              <div className="flex gap-3 pt-2">
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => setShowConfirmDuplicate(false)}
                  disabled={isSubmitting}
                >
                  Cancelar
                </Button>
                <Button
                  className="flex-1 bg-amber-600 hover:bg-amber-700 text-white"
                  onClick={skipAndSubmit}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Enviando...' : 'Sí, reportar'}
                </Button>
              </div>
            </div>
          </div>
        )}
        {showImageSelectorModal && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4">
            <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-hidden border border-gray-200 flex flex-col">
              <div className="sticky top-0 bg-white border-b px-6 py-4 flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-semibold text-gray-900">Selección de componentes</h3>
                  <p className="text-sm text-gray-600">
                    {tipoVehiculoNombreSeleccionado
                      ? `Tipo de vehículo: ${tipoVehiculoNombreSeleccionado}`
                      : 'Toca un número sobre la foto o en la lista para reportar el componente con falla.'}
                  </p>
                </div>
                <button
                  className="p-2 rounded-full hover:bg-gray-100"
                  onClick={() => setShowImageSelectorModal(false)}
                  aria-label="Cerrar selección de componentes"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="p-4 sm:p-6 overflow-y-auto flex-1">
                {loadingImagePoints ? (
                  <div className="flex items-center justify-center py-10">
                    <Spinner size="sm" />
                    <span className="ml-2 text-sm text-gray-600">Cargando componentes...</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-6 items-start">
                    {/* Columna izquierda: foto del carro con los números encima */}
                    <div className="md:sticky md:top-0">
                      <InteractiveVehicleImage
                        imageUrl={vehicleImageUrl}
                        points={orderedImagePoints}
                        selectedPointIds={selectedImageFaults
                          .map((f) => f.vehicleImagePointId)
                          .filter((id): id is number => typeof id === 'number' && Number.isFinite(id))}
                        onTogglePoint={handleToggleImagePoint}
                        pointNumbers={imagePointNumbers}
                        showPointLabels={false}
                        className="space-y-2"
                        emptyMessage="No hay componentes configurados para este tipo de vehículo."
                      />
                    </div>

                    {/* Columna derecha: lista numerada de componentes */}
                    <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3">
                      <p className="mb-2 flex items-center justify-between text-xs font-medium uppercase tracking-wide text-gray-500">
                        <span>Componentes</span>
                        <span className="text-continental-blue-dark">{selectedImageFaults.length} seleccionado(s)</span>
                      </p>
                      {orderedImagePoints.length === 0 ? (
                        <p className="py-6 text-center text-sm italic text-gray-500">
                          No hay componentes configurados para este tipo de vehículo.
                        </p>
                      ) : (
                        <div className="flex flex-col gap-2 max-h-[52vh] overflow-y-auto pr-1">
                          {orderedImagePoints.map((point) => {
                            const numero = imagePointNumbers[point.id];
                            const checked = selectedImageFaults.some(
                              (f) =>
                                f.imageFaultId === point.imageFaultId &&
                                (f.vehicleImagePointId || 0) === point.id
                            );
                            return (
                              <button
                                key={point.id}
                                type="button"
                                onClick={() => handleToggleImagePoint(point)}
                                className={`w-full flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors min-h-[48px] ${
                                  checked
                                    ? 'border-continental-yellow bg-yellow-50 text-yellow-900'
                                    : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
                                }`}
                              >
                                <span
                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sm font-bold tabular-nums ${
                                    checked
                                      ? 'bg-continental-yellow text-continental-blue-dark ring-2 ring-white'
                                      : 'bg-red-600 text-white'
                                  }`}
                                >
                                  {numero}
                                </span>
                                <span className="flex-1 text-sm leading-5">
                                  {point.imageFaultName || `Componente #${point.imageFaultId}`}
                                  {point.imageFaultDescription && (
                                    <span className="block text-xs text-gray-500">{point.imageFaultDescription}</span>
                                  )}
                                </span>
                                {checked && (
                                  <Check className="h-5 w-5 shrink-0 text-continental-blue-dark" strokeWidth={3} />
                                )}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="sticky bottom-0 bg-white border-t px-4 sm:px-6 py-3 flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setSelectedImageFaults([])}
                  disabled={selectedImageFaults.length === 0}
                  className="!min-h-10 !px-4 !py-2 !text-sm rounded-lg"
                >
                  Limpiar selección
                </Button>
                <Button size="sm" onClick={() => setShowImageSelectorModal(false)} className="!min-h-10 !px-5 !py-2 !text-sm rounded-lg">
                  Aceptar
                </Button>
              </div>
            </div>
          </div>
        )}

        <div className="sticky top-0 bg-white px-6 py-4 border-b flex items-center justify-between" style={{ paddingLeft: '3.5rem', paddingRight: '3.5rem' }}>
          <h2 className="text-xl font-semibold text-gray-800">Reportar Falla</h2>
          {/* Bloqueada mientras se envía: si se cerraba, la respuesta tardía dejaba avisos del reporte anterior */}
          <button
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Cerrar"
            className="p-2 hover:bg-gray-100 rounded-full disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-14 pt-4">
          <div className="p-4 bg-blue-50 border-blue-200 rounded-xl flex gap-3 items-start">
            <Info className="h-5 w-5 text-blue-600 mt-0.5" />
            <p className="text-xs text-blue-800">
              Registre una nueva solicitud de mantenimiento. Escanee el código QR o busque la unidad por su código. Describa detalladamente el problema para facilitar el diagnóstico.
            </p>
          </div>
        </div>

        <div className="p-8 md:p-10 space-y-6" style={{ padding: '3rem 3.5rem' }}>
          {/* En la confirmación del reporte eléctrico el error sale junto al botón "Confirmar reporte" */}
          {error && !(step === 'preview' && esElectrico) && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">
              {error}
            </div>
          )}

          {step === 'scan' ? (
            <div className="space-y-8">
              <div className="bg-gray-50 border-2 border-dashed border-yellow-500 rounded-xl p-8 text-center flex flex-col items-center gap-4">
                <QrCode className="h-16 w-16 text-yellow-500" />
                <h3 className="text-lg font-semibold text-gray-800">
                  Escanear Código de Barras / QR
                </h3>
                <p className="text-gray-600">
                  Utiliza la cámara o sube una foto del código del vehículo. Acepta QR y Códigos de Barras.
                </p>
                
                <QrScannerButton 
                  onResult={(code) => handleScanResult(code)}
                  className="w-full flex justify-center"
                />

                {import.meta.env.DEV && (
                  <div className="flex flex-col gap-2 mt-2 w-full">
                    <p className="text-[10px] text-gray-400 uppercase tracking-widest font-bold text-center">Simulación de Escaneo</p>
                    <Button 
                      variant="outline" 
                      size="sm" 
                      onClick={() => handleScanResult('9162100001')} 
                      className="text-blue-600 border-blue-200 bg-blue-50 hover:bg-blue-100 w-full"
                    >
                      <ScanLine className="h-4 w-4 mr-2" /> 9162100001 (Código de Barras)
                    </Button>
                  </div>
                )}
              </div>

              <div className="text-center text-gray-500">- O -</div>

              <Button variant="outline" onClick={handleManualEntry} className="w-full">
                Ingresar Manualmente
              </Button>
            </div>
          ) : step === 'preview' ? (
            renderVistaPrevia()
          ) : (
            <div className="space-y-6">
              <div className="space-y-5">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Vehiculo *
                  </label>
                  <SearchableSelect
                    placeholder="Buscar por codigo, tipo o area"
                    selected={vehiculoSeleccionado}
                    fetchOptions={fetchVehiculos}
                    noResultsText="Sin resultados. Solo se pueden reportar vehículos registrados en Flota de Contenedores."
                    onSelect={async (option) => {
                      if (!option) return;

                      setVehiculoSeleccionado(option);
                      setCodigoVehiculo(option.meta?.codigo || '');
                      setSelectedImageFaults([]);
                      applyTipoVehiculoContext(option.meta?.tipoId);
                      setError('');
                      setFieldErrors((f) => ({ ...f, vehiculo: undefined }));
                      await loadChecklistItems(Number(option.value), undefined, false);
                    }}
                  />
                  {errorCampo('vehiculo')}
                </div>

                {/* Equipos eléctricos: sin prioridad (el documento pide equipo, tipo de reporte y descripción) */}
                <div style={esElectrico ? { display: 'none' } : undefined}>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Prioridad *
                  </label>
                  <select
                    value={prioridad}
                    onChange={(e) => {
                      setPrioridad(e.target.value);
                      setFieldErrors((f) => ({ ...f, prioridad: undefined }));
                    }}
                    className={`w-full p-3 border rounded-lg focus:border-yellow-500 focus:outline-none ${fieldErrors.prioridad ? 'border-red-500' : 'border-gray-300'} ${prioridad ? '' : 'text-gray-500'}`}
                    style={bordeError('prioridad')}
                  >
                    <option value="" disabled>
                      Selecciona el nivel de prioridad
                    </option>
                    <option value="Alta">Alta</option>
                    <option value="Media">Media</option>
                    <option value="Baja">Baja</option>
                  </select>
                  <p className="mt-1 text-xs text-gray-500" style={{ marginBottom: 0 }}>
                    Informativa para el área de mantenimiento; no cambia la disponibilidad del vehículo.
                  </p>
                  {errorCampo('prioridad')}
                </div>

                {esElectrico && (
                  <div className="flex flex-col rounded-lg border border-blue-200 bg-blue-50" style={{ padding: 12, gap: 10 }} data-testid="datos-electrico">
                    <p className="text-sm text-blue-900" style={{ marginBottom: 0 }}>
                      Equipo eléctrico: al confirmar el reporte se genera sola la orden de trabajo para el proveedor de equipos eléctricos
                      y el equipo queda fuera de servicio desde ese momento. El diagnóstico y el horómetro los registra el técnico en el taller.
                    </p>
                    {sinPermisoElectrico && (
                      <p className="text-sm font-semibold text-red-700" style={{ marginBottom: 0 }} data-testid="operador-electrico">
                        {sinPermisoElectrico}
                      </p>
                    )}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="tipo-reporte-electrico">Tipo de reporte *</label>
                      <select
                        id="tipo-reporte-electrico"
                        value={tipoReporte}
                        data-testid="tipo-reporte"
                        onChange={(e) => { setTipoReporte(e.target.value); setFieldErrors((f) => ({ ...f, tipoReporte: undefined })); }}
                        className={`w-full p-3 border rounded-lg focus:border-yellow-500 focus:outline-none border-gray-300 ${tipoReporte ? '' : 'text-gray-500'}`}
                        style={bordeError('tipoReporte')}
                      >
                        <option value="" disabled>
                          {tiposReporte === null && !errorTiposReporte ? 'Cargando...' : 'Qué síntoma tiene el equipo'}
                        </option>
                        {(tiposReporte ?? []).map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                      {errorTiposReporte && <p className="mt-1 text-sm font-medium" style={{ color: '#dc2626', marginBottom: 0 }}>{errorTiposReporte}</p>}
                      {errorCampo('tipoReporte')}
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2" htmlFor="falla-electrico">Descripción de la falla *</label>
                      <textarea
                        id="falla-electrico"
                        value={descripcionFalla}
                        data-testid="falla-electrico"
                        placeholder="Qué le pasa al equipo"
                        maxLength={1000}
                        onChange={(e) => { setDescripcionFalla(e.target.value); setFieldErrors((f) => ({ ...f, descripcion: undefined })); }}
                        className="w-full rounded-lg border border-gray-300"
                        style={{ minHeight: 80, ...bordeError('descripcion') }}
                      />
                      {errorCampo('descripcion')}
                    </div>
                  </div>
                )}

                <div className="grid gap-4 sm:grid-cols-1" style={esElectrico ? { display: 'none' } : undefined}>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Tipo de mantenimiento *
                    </label>
                    <select
                      value={tipoMantenimiento}
                      onChange={(e) => {
                        const m = e.target.value;
                        setTipoMantenimiento(m);
                        setError('');
                        setFieldErrors((f) => ({ ...f, tipoMantenimiento: undefined }));
                      }}
                      className={`w-full p-3 border rounded-lg focus:border-yellow-500 focus:outline-none ${fieldErrors.tipoMantenimiento ? 'border-red-500' : 'border-gray-300'} ${tipoMantenimiento ? '' : 'text-gray-500'}`}
                      style={bordeError('tipoMantenimiento')}
                    >
                      <option value="" disabled>
                        Selecciona el tipo de mantenimiento
                      </option>
                      <option value="Preventivo">Preventivo</option>
                      <option value="Correctivo">Correctivo</option>
                    </select>
                    {tipoMantenimiento && (
                      <p className="mt-1 text-xs text-gray-600" style={{ marginBottom: 0 }} data-testid="aviso-operacion">
                        {tipoMantenimiento === 'Correctivo' ? 'Correctivo: el vehículo no puede operar.' : 'Preventivo: el vehículo puede continuar operando.'}
                      </p>
                    )}
                    {errorCampo('tipoMantenimiento')}
                  </div>
                </div>

                {/* Equipos eléctricos: sin componentes de la foto (el diagnóstico lo hace el taller con el catálogo de fallas) */}
                <div className="space-y-2" data-testid="componentes-falla" style={esElectrico ? { display: 'none' } : undefined}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-sm font-medium text-gray-700">Componentes con falla *</label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!tipoVehiculoIdSeleccionado || orderedImagePoints.length === 0}
                      onClick={() => {
                        setShowImageSelectorModal(true);
                        if (tipoVehiculoIdSeleccionado) void loadVehicleImagePointsByTipo(tipoVehiculoIdSeleccionado);
                      }}
                    >
                      Ver en la foto
                    </Button>
                  </div>
                  <p className="text-xs text-gray-500" style={{ marginBottom: 0 }}>
                    {tipoVehiculoIdSeleccionado
                      ? `Tipo detectado: ${tipoVehiculoNombreSeleccionado || `Tipo ${tipoVehiculoIdSeleccionado}`}. Marca cada componente con falla y su cantidad; la actividad se agrega sola a la orden de trabajo.`
                      : 'Selecciona el vehículo para ver sus componentes.'}
                  </p>
                  {loadingChecklist || loadingImagePoints ? (
                    <div className="flex items-center justify-center p-4">
                      <Spinner size="sm" />
                      <span className="ml-2 text-sm text-gray-600">Cargando componentes...</span>
                    </div>
                  ) : orderedImagePoints.length > 0 || otrasActividades.length > 0 ? (
                    <div
                      className="max-h-80 overflow-y-auto border border-gray-300 rounded-xl p-3 space-y-2 shadow-sm"
                      style={bordeError('trabajos')}
                    >
                      {orderedImagePoints.map((point) => {
                        const checked = selectedImageFaults.some((f) => (f.vehicleImagePointId || 0) === point.id);
                        const actividad = actividadPorPunto[point.id];
                        return (
                          <div
                            key={`p-${point.id}`}
                            data-testid={`componente-${point.id}`}
                            className={`flex flex-row items-center justify-between gap-2 p-2 rounded-lg border ${checked ? 'border-yellow-300 bg-yellow-50/60' : 'border-gray-200'}`}
                          >
                            <label className="flex flex-1 min-w-0 cursor-pointer items-center gap-2" style={filaRenglon}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleImagePoint(point)}
                                className="h-4 w-4 shrink-0 rounded min-h-0 p-0 shadow-none cursor-pointer"
                                style={{ width: '1rem', height: '1rem' }}
                                aria-label={point.imageFaultName || `Componente ${imagePointNumbers[point.id]}`}
                              />
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-red-600 text-xs font-bold tabular-nums text-white">
                                {imagePointNumbers[point.id]}
                              </span>
                              <span className="min-w-0 text-sm text-gray-800" style={{ fontWeight: 400 }}>
                                <span className="block font-medium uppercase">{point.imageFaultName || `Componente #${point.imageFaultId}`}</span>
                                {(() => {
                                  // Descripción de la actividad (FV-03); en puntos anteriores, la del componente
                                  const detalle = point.imageFaultDescription || (actividad && actividad.pregunta !== point.imageFaultName ? actividad.pregunta : '');
                                  if (!actividad)
                                    return (
                                      // Punto aún sin ligar a una actividad: se ofrece igual (antes "se perdían" componentes),
                                      // sin el aviso que el 06-nov pidieron quitar (FV-03)
                                      <span className="block text-xs text-gray-500" data-testid="sin-actividad">
                                        {point.imageFaultDescription || ''}
                                      </span>
                                    );
                                  return detalle ? <span className="block text-xs text-gray-500">{detalle}</span> : null;
                                })()}
                              </span>
                            </label>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className={`text-xs font-medium ${checked ? 'text-gray-700' : 'text-gray-400'}`}>Cant:</span>
                              <input
                                type="number"
                                min="1"
                                disabled={!checked}
                                aria-label={`Cantidad de ${point.imageFaultName || 'componente'}`}
                                style={campoCantidad}
                                className={`w-14 p-1 text-sm border rounded focus:outline-none text-center ${checked ? 'border-gray-300 bg-white' : 'border-gray-200 bg-gray-100 text-gray-400'}`}
                                value={checked ? cantidadesComponente[point.id] ?? 1 : ''}
                                onChange={(e) => {
                                  const val = e.target.value ? Number(e.target.value) : 0;
                                  setCantidadesComponente((prev) => ({ ...prev, [point.id]: val }));
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}

                      {otrasActividades.length > 0 && (
                        <>
                          {orderedImagePoints.length > 0 && (
                            <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-gray-500" style={{ marginBottom: 0 }}>
                              Otras actividades del checklist
                            </p>
                          )}
                          {otrasActividades.map((item) => {
                            const isSelected = selectedChecklistItems.includes(item.id);
                            const toggleItem = () => {
                              const id = item.id;
                              setFieldErrors((f) => ({ ...f, trabajos: undefined }));
                              setSelectedChecklistItems((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
                              setChecklistQuantities((q) => (q[id] ? q : { ...q, [id]: 1 }));
                            };
                            return (
                              <div
                                key={`a-${item.id}`}
                                data-testid={`actividad-${item.id}`}
                                className={`flex flex-row items-center justify-between gap-2 p-2 rounded-lg border ${isSelected ? 'border-yellow-300 bg-yellow-50/60' : 'border-gray-200'}`}
                              >
                                <label className="flex flex-1 min-w-0 cursor-pointer items-center gap-2" style={filaRenglon}>
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={toggleItem}
                                    className="h-4 w-4 shrink-0 rounded min-h-0 p-0 shadow-none cursor-pointer"
                                    style={{ width: '1rem', height: '1rem' }}
                                    aria-label={item.pregunta}
                                  />
                                  <span className="min-w-0 text-sm text-gray-800" style={{ fontWeight: 400 }}>
                                    {item.titulo ? (
                                      <>
                                        <span className="block font-medium">{item.titulo}</span>
                                        {item.pregunta !== item.titulo && <span className="block text-xs text-gray-500">{item.pregunta}</span>}
                                      </>
                                    ) : (
                                      <span className="block font-medium">{item.pregunta}</span>
                                    )}
                                  </span>
                                </label>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <span className={`text-xs font-medium ${isSelected ? 'text-gray-700' : 'text-gray-400'}`}>Cant:</span>
                                  <input
                                    type="number"
                                    min="1"
                                    disabled={!isSelected}
                                    aria-label={`Cantidad de ${item.pregunta}`}
                                    style={campoCantidad}
                                    className={`w-14 p-1 text-sm border rounded focus:outline-none text-center ${isSelected ? 'border-gray-300 bg-white' : 'border-gray-200 bg-gray-100 text-gray-400'}`}
                                    value={isSelected ? checklistQuantities[item.id] || '' : ''}
                                    onChange={(e) => {
                                      const val = e.target.value ? Number(e.target.value) : 0;
                                      setChecklistQuantities((prev) => ({ ...prev, [item.id]: val }));
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-gray-500 italic">
                      {vehiculoSeleccionado || codigoVehiculo.trim()
                        ? 'No hay componentes ni checklist configurados para este tipo de vehículo.'
                        : 'Selecciona el vehículo para ver sus componentes.'}
                    </p>
                  )}
                  {errorCampo('trabajos')}
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Evidencia Fotografica
                  </label>
                  <div className="border-2 border-dashed border-gray-300 rounded-xl p-6 space-y-6 bg-white shadow-sm">
                    <div className="flex flex-wrap gap-3 items-center justify-center">
                        <Button variant="outline" size="sm" onClick={startCameraEvidence}>
                          <Camera className="h-4 w-4 mr-2" /> Usar camara
                        </Button>
                        <Button variant="secondary" size="sm" onClick={capturePhoto} disabled={!isCameraOn}>
                          Capturar foto
                        </Button>
                        {isCameraOn && (
                          <Button variant="ghost" size="sm" onClick={stopCameraEvidence}>
                            Cerrar camara
                          </Button>
                        )}
                    </div>
                    {isCameraOn && (
                      <div className="overflow-hidden rounded-xl border border-gray-200 shadow-sm">
                        <video
                          ref={evidenceVideoRef}
                          className="w-full h-64 max-h-64 object-cover bg-black"
                          muted
                          playsInline
                          autoPlay
                        />
                      </div>
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      multiple
                      onChange={handleFileChange}
                      className="hidden"
                      id="photo-upload"
                    />
                    <label
                      htmlFor="photo-upload"
                      className="flex flex-col items-center justify-center gap-4 cursor-pointer py-12 w-full hover:bg-gray-50 transition-colors rounded-xl mb-0"
                    >
                      <Upload className="text-gray-300" style={{ width: '6rem', height: '6rem' }} />
                      <span className="text-lg text-gray-600 font-medium text-center">Click para subir fotos (galería)</span>
                    </label>
                  </div>
                  {fotos.length > 0 && (
                    <div className="flex gap-2 mt-2 flex-wrap">
                      {fotos.map((foto, index) => (
                        <div key={index} className="relative">
                          <img
                            src={urlsFotos[index]}
                            alt={`Foto ${index + 1} (${foto.name})`}
                            className="h-16 w-16 object-cover rounded"
                          />
                          <button
                            onClick={() => removePhoto(index)}
                            className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              </div>

              {(Object.values(fieldErrors).some(Boolean) || error) && (
                <div className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-lg text-sm">
                  {error || 'Revisa los campos marcados en rojo antes de enviar el reporte.'}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <Button
                  variant="outline"
                  onClick={() => setStep('scan')}
                  className="flex-1"
                  disabled={isSubmitting}
                >
                  Atras
                </Button>
                <Button
                  onClick={irAVistaPrevia}
                  disabled={isSubmitting}
                  className="flex-1 bg-yellow-500 hover:bg-yellow-600 text-white"
                >
                  Revisar reporte
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
      )}
    </>
  );
}
