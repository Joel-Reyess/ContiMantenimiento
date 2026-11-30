import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle, Ban, CheckCircle, ClipboardCheck, FileSignature, FileText, Gauge, Loader2, Plus, Printer, Repeat, Save,
  Stethoscope, Trash2, Truck, Upload, UserCog, Wrench, X, XCircle,
} from 'lucide-react';
import { Button, Input, Modal, ModalFooter, Textarea, useConfirm, useToast } from '@/components/ui';
import { formatDateTime, getFullImageUrl } from '@/lib/utils';
import type { ApiResponse } from '@/interfaces';
import type { FallaDiagnostico, Flujo, ResultadoFlujo } from '@/services/flujoService';
import { electricoService, type FallaRequest, type ResultadoChecklist } from '@/services/electricoService';
import { colorEstadoOrden, electricosService, type CatalogoFallas } from '@/services/electricosService';
import { vehiculosService } from '@/services/vehiculosService';
import { ReportFailureModal } from '@/components/tecnico';
import { useAuth } from '@/contexts/AuthContext';

interface PanelElectricoProps {
  flujo: Flujo;
  /** Recarga el seguimiento y avisa a la pantalla */
  onCambio: () => Promise<void> | void;
}

type Ventana = null | 'inspeccion' | 'pruebas' | 'cancelar' | 'documento' | 'reclasificar' | 'liberar' | 'reasignar';

// index.css anula p-*/space-y-* (reglas sin capa): cajas con estilo en línea
const caja: React.CSSProperties = { padding: 12, border: '1px solid #cdcdcd', borderRadius: 8 };
const campo: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 0, minWidth: 0 };
const control: React.CSSProperties = { minHeight: 0, padding: '8px 10px', borderRadius: 8, width: '100%' };
const avisoAmbar: React.CSSProperties = { padding: 12, gap: 8 };
// Botones con texto largo: en celular se parten en dos renglones en vez de empujar la pantalla de lado
const largo = 'flex items-center gap-2 whitespace-normal text-left';
const anchoMax: React.CSSProperties = { maxWidth: '100%' };
const COLOR_EQUIPO: Record<string, string> = { Operativo: '#2db928', 'Fuera de servicio': '#ff2d37' };
const EXTENSIONES = ['.jpg', '.jpeg', '.png', '.pdf'];
const OTRO = 'otro';

function Dato({ etiqueta, children, testid }: { etiqueta: string; children: React.ReactNode; testid?: string }) {
  return (
    <div className="flex flex-col" style={{ gap: 2, minWidth: 0, overflowWrap: 'anywhere' }} data-testid={testid}>
      <span className="text-xs uppercase tracking-wide text-continental-gray-1">{etiqueta}</span>
      <span className="text-sm font-semibold text-continental-black">{children}</span>
    </div>
  );
}

// ----- Falla del diagnóstico (inspección previa y "Agregar falla encontrada") -----

interface FallaEdicion {
  categoria: string;
  /** Id del componente del catálogo, "otro" o vacío */
  componente: string;
  otro: string;
  tipoFalla: string;
  observacion: string;
}

const FALLA_VACIA: FallaEdicion = { categoria: '', componente: '', otro: '', tipoFalla: '', observacion: '' };

function errorFalla(f: FallaEdicion, n?: number): string | null {
  const cual = n !== undefined ? ` de la falla ${n}` : '';
  if (!f.categoria) return `Elige la categoría${cual}.`;
  if (!f.componente) return `Elige el componente${cual} (o «Otro» si no está en la lista).`;
  if (f.componente === OTRO && !f.otro.trim()) return `Escribe la descripción de la falla «Otro»${cual}.`;
  if (!f.tipoFalla) return `Elige el tipo de falla${cual}.`;
  return null;
}

function aSolicitud(f: FallaEdicion): FallaRequest {
  const esOtro = f.componente === OTRO;
  return {
    categoria: f.categoria,
    componenteId: esOtro ? undefined : Number(f.componente),
    esOtro,
    otro: esOtro ? f.otro.trim() : undefined,
    tipoFalla: f.tipoFalla,
    observacion: f.observacion.trim() || undefined,
  };
}

/** Renglón de una falla: categoría › componente del tipo de equipo (o «Otro» con texto) › tipo de falla › observación */
function FilaFalla({ i, valor, catalogo, tipoId, onChange, onQuitar }: {
  i: number;
  valor: FallaEdicion;
  catalogo: CatalogoFallas;
  tipoId: number;
  onChange: (f: FallaEdicion) => void;
  onQuitar?: () => void;
}) {
  const componentes = catalogo.componentes.filter((c) => c.activo && c.tipoVehiculoId === tipoId && c.categoria === valor.categoria);
  return (
    <div className="flex flex-col rounded-lg border border-continental-gray-3" style={{ padding: 10, gap: 8 }} data-testid={`fila-falla-${i}`}>
      <div className="flex items-center justify-between" style={{ gap: 8 }}>
        <span className="text-sm font-semibold text-continental-black">Falla {i + 1}</span>
        {onQuitar && (
          <button type="button" data-icon="true" onClick={onQuitar} aria-label={`Quitar la falla ${i + 1}`} data-testid={`quitar-falla-${i}`}
            className="flex items-center text-xs font-medium text-red-600" style={{ gap: 4, padding: 4 }}>
            <Trash2 className="h-4 w-4" /> Quitar
          </button>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 8 }}>
        <label className="text-sm" style={campo}>
          Categoría *
          <select value={valor.categoria} style={control} data-testid={`falla-categoria-${i}`}
            onChange={(e) => onChange({ ...valor, categoria: e.target.value, componente: '', otro: '' })}>
            <option value="">Elige la categoría</option>
            {catalogo.categorias.filter((c) => c.activo).map((c) => <option key={c.id} value={c.nombre}>{c.nombre}</option>)}
          </select>
        </label>
        <label className="text-sm" style={campo}>
          Componente *
          <select value={valor.componente} style={control} disabled={!valor.categoria} data-testid={`falla-componente-${i}`}
            onChange={(e) => onChange({ ...valor, componente: e.target.value })}>
            <option value="">{valor.categoria ? 'Elige el componente' : 'Primero la categoría'}</option>
            {componentes.map((c) => <option key={c.id} value={String(c.id)}>{c.nombre}</option>)}
            {valor.categoria && <option value={OTRO}>Otro (no está en la lista)</option>}
          </select>
          {valor.categoria && componentes.length === 0 && (
            <span className="text-xs text-continental-gray-1">Este tipo de equipo no tiene componentes en esta categoría: usa «Otro».</span>
          )}
        </label>
        {valor.componente === OTRO && (
          <label className="text-sm sm:col-span-2" style={campo}>
            Describe la falla (no está en el catálogo) *
            <input value={valor.otro} maxLength={150} style={control} data-testid={`falla-otro-${i}`}
              placeholder="Qué componente o falla es" onChange={(e) => onChange({ ...valor, otro: e.target.value })} />
            <span className="text-xs text-continental-gray-1">Se avisa al Administrador para que la revise y, si aplica, la agregue al catálogo.</span>
          </label>
        )}
        <label className="text-sm" style={campo}>
          Tipo de falla *
          <select value={valor.tipoFalla} style={control} data-testid={`falla-tipo-${i}`}
            onChange={(e) => onChange({ ...valor, tipoFalla: e.target.value })}>
            <option value="">Elige el tipo de falla</option>
            {catalogo.tiposFalla.filter((t) => t.activo).map((t) => <option key={t.id} value={t.nombre}>{t.nombre}</option>)}
          </select>
        </label>
        <label className="text-sm" style={campo}>
          Observación (opcional)
          <input value={valor.observacion} maxLength={500} style={control} data-testid={`falla-observacion-${i}`}
            placeholder="Recomendada si la falla es ambigua" onChange={(e) => onChange({ ...valor, observacion: e.target.value })} />
        </label>
      </div>
    </div>
  );
}

const resumenFalla = (f: FallaDiagnostico) => `${f.categoria} · ${f.esOtro ? 'Otro: ' : ''}${f.componente} · ${f.tipoFalla}`;

/**
 * Acciones y datos de una orden del flujo de equipos eléctricos (montacargas, tuggers y traspaletas; versión final
 * 22-nov). Correctivo: aceptación › ingreso al taller › inspección previa (diagnóstico estructurado con el catálogo de
 * fallas y horómetro) › reparación (cada falla resuelta o explicada) › pruebas › traslado al área y firma física del
 * Líder › liberación (el técnico registra la firma; equipo Operativo) › documento firmado (cierra la orden).
 * Preventivo: checklist jerárquico Buen/Mal estado con código de falla; si revela una falla se reclasifica a correctivo.
 * Solo el técnico responsable ejecuta; el Administrador cancela (antes de la inspección) y reasigna.
 */
export function PanelElectrico({ flujo, onCambio }: PanelElectricoProps) {
  const toast = useToast();
  const { confirmar } = useConfirm();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const info = flujo.electrico!;
  const idOrden = flujo.ordenId!;
  const puede = (a: Flujo['acciones'][number]) => flujo.acciones.includes(a);
  const fallas = useMemo(() => info.fallas ?? [], [info.fallas]);
  const [procesando, setProcesando] = useState(false);
  const [ventana, setVentana] = useState<Ventana>(null);
  const [texto, setTexto] = useState('');
  const [aprobadas, setAprobadas] = useState(true);
  const [archivos, setArchivos] = useState<File[]>([]);
  const urlsArchivos = useMemo(() => archivos.map((a) => (a.type.startsWith('image/') ? URL.createObjectURL(a) : '')), [archivos]);
  useEffect(() => () => urlsArchivos.forEach((u) => u && URL.revokeObjectURL(u)), [urlsArchivos]);
  const [errorVentana, setErrorVentana] = useState('');
  const [reporteCorrectivo, setReporteCorrectivo] = useState(false);

  // ----- Inspección previa y fallas en reparación -----
  const [horometro, setHorometro] = useState('');
  const [filas, setFilas] = useState<FallaEdicion[]>([{ ...FALLA_VACIA }]);
  const [agregando, setAgregando] = useState(false);
  const [nueva, setNueva] = useState<FallaEdicion>({ ...FALLA_VACIA });
  const [errorNueva, setErrorNueva] = useState('');
  const [obsFalla, setObsFalla] = useState<Record<number, string>>({});
  // Casilla "Resuelta" marcada mientras responde el servidor (si falla, regresa a como estaba)
  const [marcando, setMarcando] = useState<Record<number, boolean>>({});
  // Liberación y reasignación
  const [liderId, setLiderId] = useState('');
  const [nombreLider, setNombreLider] = useState('');
  const [tecnicoId, setTecnicoId] = useState('');

  // Catálogo de fallas del tipo de equipo (solo cuando el técnico registra el diagnóstico o agrega fallas)
  const necesitaCatalogo = puede('inspeccionPrevia') || puede('fallasReparacion');
  const [catalogoCargado, setCatalogo] = useState<{ vehiculoId: number; tipoId: number; datos: CatalogoFallas; horometro?: number } | null>(null);
  const [errorCatalogo, setErrorCatalogo] = useState('');
  // Si la pantalla cambia de orden sin desmontar el panel, el catálogo de otro equipo no sirve
  const catalogo = catalogoCargado?.vehiculoId === flujo.vehiculoId ? catalogoCargado : null;
  useEffect(() => {
    if (!necesitaCatalogo || !flujo.vehiculoId || catalogo) return;
    let vigente = true;
    void (async () => {
      const v = await vehiculosService.getById(flujo.vehiculoId!);
      if (!vigente) return;
      if (!v.success || !v.data) return setErrorCatalogo(v.message || 'No se pudo consultar el tipo del equipo.');
      const tipoId = Number(v.data.tipo);
      const c = await electricosService.catalogo(tipoId);
      if (!vigente) return;
      if (!c.success || !c.data) return setErrorCatalogo(c.message || 'No se pudo cargar el catálogo de fallas.');
      setErrorCatalogo('');
      setCatalogo({ vehiculoId: flujo.vehiculoId!, tipoId, datos: c.data, horometro: v.data.horometro ?? undefined });
    })();
    return () => { vigente = false; };
  }, [necesitaCatalogo, flujo.vehiculoId, catalogo]);

  // ----- Checklist preventivo (estado local editable) -----
  const [resultados, setResultados] = useState<Record<number, ResultadoChecklist>>({});
  const [codigoEncontrado, setCodigoEncontrado] = useState<boolean | null>(null);
  const [codigo, setCodigo] = useState('');
  const [resuelto, setResuelto] = useState<boolean | null>(null);
  const [notas, setNotas] = useState('');
  const [errorChecklist, setErrorChecklist] = useState('');
  const firmaChecklist = JSON.stringify(info.checklist.map((c) => c.actividades.map((a) => [a.id, a.resultado, a.observacion])));
  useEffect(() => {
    const r: Record<number, ResultadoChecklist> = {};
    info.checklist.forEach((c) => c.actividades.forEach((a) => { r[a.id] = { id: a.id, resultado: a.resultado ?? null, observacion: a.observacion ?? '' }; }));
    setResultados(r);
    setCodigoEncontrado(info.codigoFallaEncontrado ?? null);
    setCodigo(info.codigoFalla ?? '');
    setResuelto(info.codigoFallaResuelto ?? null);
    setNotas(info.trabajoRealizado ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firmaChecklist, info.codigoFallaEncontrado, info.codigoFalla, info.codigoFallaResuelto]);
  const total = useMemo(() => Object.keys(resultados).length, [resultados]);
  const hechas = Object.values(resultados).filter((r) => r.resultado).length;
  const malos = Object.values(resultados).filter((r) => r.resultado === 'Malo').length;
  const editableChecklist = puede('checklistPreventivo');
  const puedeReclasificar = puede('reclasificarCorrectivo');
  // Hallazgos en mal estado de un preventivo ya cerrado: el Líder o el Técnico pueden reportar la falla
  const entregado = flujo.etapas.some((e) => e.clave === 'COMPLETADO' && e.estado === 'completada');
  const ofrecerCorrectivo = info.esPreventivo && entregado && malos > 0 && hasRole(['Lider', 'Tecnico']);

  const editableFallas = puede('fallasReparacion');
  const resueltas = fallas.filter((f) => f.resuelta).length;
  const reclasificada = !!info.fechaReclasificacion;
  const verHorometro = info.verHorometro ?? info.horometro != null;
  const cierre = info.esPreventivo ? 'Completado' : 'Disponible';
  const lideres = info.lideresArea ?? [];
  const tecnicos = info.tecnicos ?? [];

  const ejecutar = async (fn: () => Promise<ApiResponse<ResultadoFlujo>>, dentroDeVentana = false): Promise<boolean> => {
    setProcesando(true);
    setErrorVentana('');
    try {
      const res = await fn();
      if (!res.success) {
        if (dentroDeVentana) setErrorVentana(res.message || 'No se pudo completar la acción');
        else {
          toast.error(res.message || 'No se pudo completar la acción');
          // p. ej. otro técnico aceptó primero: se actualiza el seguimiento
          await onCambio();
        }
        return false;
      }
      toast.exito(res.data?.mensaje || res.message || 'Listo');
      setVentana(null);
      await onCambio();
      return true;
    } finally {
      setProcesando(false);
    }
  };

  const simple = async (titulo: string, mensaje: React.ReactNode, boton: string, fn: () => Promise<ApiResponse<ResultadoFlujo>>) => {
    if (!(await confirmar({ titulo, mensaje, textoConfirmar: boton, tono: 'info' }))) return;
    await ejecutar(fn);
  };

  const abrir = (v: Ventana, textoInicial = '') => {
    setTexto(textoInicial);
    setAprobadas(true);
    setArchivos([]);
    setErrorVentana('');
    setLiderId('');
    setNombreLider('');
    setTecnicoId('');
    if (v === 'inspeccion') {
      setHorometro('');
      setFilas([{ ...FALLA_VACIA }]);
    }
    setVentana(v);
  };

  const datosChecklist = () => ({
    resultados: Object.values(resultados).map((r) => ({ id: r.id, resultado: r.resultado ?? null, observacion: r.observacion?.trim() || undefined })),
    codigoFallaEncontrado: codigoEncontrado,
    codigoFalla: codigo.trim() || undefined,
    codigoFallaResuelto: resuelto,
    notas: notas.trim() || undefined,
  });

  const guardarChecklist = async (terminar: boolean) => {
    setErrorChecklist('');
    if (terminar) {
      const faltan = total - hechas;
      if (faltan > 0) return setErrorChecklist(`Faltan ${faltan} actividad(es) por revisar.`);
      const sinObs = Object.values(resultados).filter((r) => r.resultado === 'Malo' && !r.observacion?.trim());
      if (sinObs.length > 0) return setErrorChecklist('Escribe la observación de cada actividad en mal estado.');
      if (codigoEncontrado === null) return setErrorChecklist('Indica si se encontró código de falla.');
      if (codigoEncontrado && (!codigo.trim() || resuelto === null)) return setErrorChecklist('Escribe el código de falla e indica si quedó resuelto.');
      const listaMalos = info.checklist.flatMap((c) => c.actividades.filter((a) => resultados[a.id]?.resultado === 'Malo'));
      if (!(await confirmar({
        titulo: 'Terminar checklist',
        mensaje: malos > 0 ? (
          <div className="flex flex-col" style={{ gap: 6 }}>
            <span>El checklist tiene {malos} actividad(es) en mal estado:</span>
            <ul className="list-disc" style={{ paddingLeft: 18 }}>
              {listaMalos.slice(0, 8).map((a) => <li key={a.id}>{a.numero} {a.descripcion}{resultados[a.id]?.observacion ? ` — ${resultados[a.id]?.observacion}` : ''}</li>)}
              {listaMalos.length > 8 && <li>y {listaMalos.length - 8} más</li>}
            </ul>
            <span>Si alguna es una falla que hay que reparar, mejor reclasifica la orden a correctiva. Al terminar se descuenta el inventario usado y el equipo se lleva a su área.</span>
          </div>
        ) : 'Todo en buen estado. Al terminar se descuenta el inventario usado y el equipo se lleva a su área.',
        textoConfirmar: 'Terminar checklist', tono: malos > 0 ? 'advertencia' : 'info'
      }))) return;
    }
    setProcesando(true);
    try {
      const res = await electricoService.checklist(idOrden, datosChecklist(), terminar);
      if (!res.success) return setErrorChecklist(res.message || 'No se pudo guardar el checklist');
      toast.exito(res.data?.mensaje || res.message || 'Checklist guardado');
      await onCambio();
    } finally {
      setProcesando(false);
    }
  };

  /** Reclasificar: primero guarda el avance del checklist (para no perder lo capturado) y luego cambia la orden */
  const reclasificar = async () => {
    const motivo = texto.trim();
    if (!motivo) return setErrorVentana('Escribe el motivo de la reclasificación.');
    await ejecutar(async () => {
      if (editableChecklist) {
        const g = await electricoService.checklist(idOrden, datosChecklist(), false);
        if (!g.success) return g;
      }
      return electricoService.reclasificar(idOrden, motivo);
    }, true);
  };

  const guardarDiagnostico = async () => {
    const h = Number(horometro);
    if (!horometro.trim() || !Number.isFinite(h) || h <= 0) return setErrorVentana('Captura el horómetro actual del equipo.');
    if (catalogo?.horometro != null && h < catalogo.horometro)
      return setErrorVentana(`El horómetro no puede ser menor al último registrado (${catalogo.horometro} h).`);
    if (filas.length === 0) return setErrorVentana('Registra al menos una falla.');
    for (let i = 0; i < filas.length; i++) {
      const e = errorFalla(filas[i], filas.length > 1 ? i + 1 : undefined);
      if (e) return setErrorVentana(e);
    }
    const otros = filas.filter((f) => f.componente === OTRO).length;
    if (!(await confirmar({
      titulo: 'Guardar diagnóstico',
      mensaje: `Se registran ${filas.length} falla(s)${otros ? ` (${otros} como «Otro», se avisa al Administrador)` : ''} y el horómetro de ${h} h. La orden pasa a reparación y ya no se puede cancelar.`,
      textoConfirmar: 'Guardar diagnóstico', tono: 'info'
    }))) return;
    await ejecutar(() => electricoService.inspeccionPrevia(idOrden, { horometro: h, diagnostico: texto.trim() || undefined, fallas: filas.map(aSolicitud) }), true);
  };

  const agregarFalla = async () => {
    const e = errorFalla(nueva);
    if (e) return setErrorNueva(e);
    setErrorNueva('');
    setProcesando(true);
    try {
      const res = await electricoService.agregarFalla(idOrden, aSolicitud(nueva));
      if (!res.success) return setErrorNueva(res.message || 'No se pudo agregar la falla');
      toast.exito(res.data?.mensaje || res.message || 'Falla agregada');
      setNueva({ ...FALLA_VACIA });
      setAgregando(false);
      await onCambio();
    } finally {
      setProcesando(false);
    }
  };

  const marcarFalla = async (f: FallaDiagnostico, resuelta: boolean, observacion?: string) => {
    setMarcando((p) => ({ ...p, [f.id]: resuelta }));
    try {
      const ok = await ejecutar(() => electricoService.resolverFalla(idOrden, f.id, resuelta, observacion));
      if (ok) setObsFalla((p) => { const n = { ...p }; delete n[f.id]; return n; });
    } finally {
      setMarcando((p) => { const n = { ...p }; delete n[f.id]; return n; });
    }
  };

  const terminarReparacion = () => {
    const pendientes = fallas.filter((f) => !f.resuelta && !f.observacionResolucion?.trim());
    if (fallas.length === 0) return toast.error('Registra el diagnóstico (al menos una falla) antes de pasar a pruebas.');
    if (pendientes.length > 0)
      return toast.error(`Marca como resuelta cada falla o explica por qué no se resolvió: ${pendientes.map(resumenFalla).join('; ')}.`);
    void simple('Terminar reparación',
      `${resueltas} de ${fallas.length} falla(s) resuelta(s). La orden pasa a pruebas operativas.`,
      'Terminar reparación', () => electricoService.terminarReparacion(idOrden));
  };

  const liberar = () => {
    if (lideres.length > 0) {
      if (!liderId) return setErrorVentana('Elige el Líder del área que firmó el documento.');
      void ejecutar(() => electricoService.liberar(idOrden, { liderId: Number(liderId) }), true);
    } else {
      if (!nombreLider.trim()) return setErrorVentana('Escribe el nombre del Líder que firmó el documento.');
      void ejecutar(() => electricoService.liberar(idOrden, { nombreLider: nombreLider.trim() }), true);
    }
  };

  const reasignar = () => {
    if (!tecnicoId) return setErrorVentana('Elige el técnico que se queda con la orden.');
    if (!texto.trim()) return setErrorVentana('Escribe el motivo de la reasignación.');
    void ejecutar(() => electricoService.reasignar(idOrden, Number(tecnicoId), texto.trim()), true);
  };

  const elegirArchivos = (lista: FileList | null) => {
    const nuevos = Array.from(lista ?? []);
    setArchivos((prev) => [...prev, ...nuevos.filter((n) => !prev.some((a) => a.name === n.name && a.size === n.size))]);
    setErrorVentana('');
  };

  const subirDocumento = () => {
    if (archivos.length === 0) return setErrorVentana('Elige el documento de entrega firmado.');
    if (archivos.length > 3) return setErrorVentana('Puedes subir máximo 3 archivos.');
    const malo = archivos.find((a) => !EXTENSIONES.some((e) => a.name.toLowerCase().endsWith(e)) || a.size > 10 * 1024 * 1024);
    if (malo) return setErrorVentana(`${malo.name}: solo JPG, PNG o PDF de hasta 10 MB.`);
    void ejecutar(() => electricoService.documento(idOrden, archivos), true);
  };

  const radio = (id: number, valor: 'Bueno' | 'Malo', etiqueta: string) => (
    <label className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 0, fontWeight: 500 }}>
      <input
        type="radio"
        name={`res-${id}`}
        disabled={!editableChecklist}
        checked={resultados[id]?.resultado === valor}
        onChange={() => setResultados((p) => ({ ...p, [id]: { ...p[id], resultado: valor } }))}
        style={{ width: 16, height: 16, minHeight: 0, padding: 0 }}
        data-testid={`res-${id}-${valor}`}
      />
      {etiqueta}
    </label>
  );

  const errorEnVentana = errorVentana && (
    <p className="text-sm font-medium text-red-600" style={{ marginBottom: 0 }} data-testid="error-ventana-electrico">{errorVentana}</p>
  );

  return (
    <div className="flex flex-col" style={{ gap: 16 }} data-testid="panel-electrico">
      <div className="flex flex-col" style={{ ...caja, gap: 12 }}>
        {info.estadoOrden && (
          <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
            <span className="text-sm font-semibold text-continental-black">Estado de la orden:</span>
            <span className="inline-flex items-center rounded-full text-xs font-semibold text-white" data-testid="estado-orden-electrica"
              style={{ backgroundColor: colorEstadoOrden(info.estadoOrden), padding: '3px 12px' }}>
              {info.estadoOrden}
            </span>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4" style={{ gap: 12 }}>
          <Dato etiqueta="Estado del equipo" testid="estado-equipo">
            <span style={{ color: COLOR_EQUIPO[info.estadoEquipo] ?? '#333' }}>{info.estadoEquipo}</span>
            {info.subestadoEquipo ? <span className="font-normal text-continental-gray-1"> · {info.subestadoEquipo}</span> : null}
          </Dato>
          <Dato etiqueta={info.esPreventivo ? 'Mantenimiento' : 'Tipo'}>
            {info.esPreventivo ? `Preventivo ${info.tipoRevision ?? ''}` : reclasificada ? 'Correctivo (reclasificado de preventivo)' : 'Correctivo'}
          </Dato>
          {!info.esPreventivo && info.tipoReporte && <Dato etiqueta="Tipo de reporte" testid="tipo-reporte">{info.tipoReporte}</Dato>}
          <Dato etiqueta="Número económico">{info.numeroEconomico || '—'}</Dato>
          {verHorometro && <Dato etiqueta="Horómetro" testid="horometro-orden">{info.horometro != null ? `${info.horometro} h` : 'Se registra en la inspección previa'}</Dato>}
          <Dato etiqueta="Proveedor">{info.empresa || 'Sin proveedor configurado'}</Dato>
          <Dato etiqueta="Técnico responsable">{info.tecnico || 'Por aceptar'}</Dato>
          <Dato etiqueta="Órdenes activas del proveedor">{info.activas} de {info.capacidad}</Dato>
          {info.liderFirma && <Dato etiqueta="Firmó (Líder del área)" testid="firma-lider">{info.liderFirma}</Dato>}
          {info.fechaAprobacionEntrega && (
            <Dato etiqueta="Firma registrada y equipo liberado" testid="liberado-por">
              {info.aproboEntrega ? `${info.aproboEntrega} · ` : ''}{formatDateTime(info.fechaAprobacionEntrega)}
            </Dato>
          )}
        </div>
      </div>

      {reclasificada && (
        <div className="flex flex-col rounded-lg border border-amber-300 bg-amber-50 text-sm" style={avisoAmbar} data-testid="reclasificada">
          <p className="flex items-center font-semibold text-amber-900" style={{ gap: 6, marginBottom: 0 }}>
            <Repeat className="h-4 w-4 flex-shrink-0" /> Preventivo reclasificado a correctivo{info.fechaReclasificacion ? ` el ${formatDateTime(info.fechaReclasificacion)}` : ''}
          </p>
          {info.motivoReclasificacion && <p style={{ marginBottom: 0 }}>Motivo: {info.motivoReclasificacion}</p>}
        </div>
      )}

      {!info.esPreventivo && !reclasificada && (info.tipoReporte || flujo.reporteDescripcion) && (
        <div className="flex flex-col text-sm" style={{ ...caja, gap: 4 }} data-testid="reporte-electrico">
          <p className="font-semibold text-continental-black" style={{ marginBottom: 0 }}>
            Reporte{flujo.reporteFolio ? ` ${flujo.reporteFolio}` : ''}{info.tipoReporte ? `: ${info.tipoReporte}` : ''}
          </p>
          {flujo.reporteDescripcion && <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>{flujo.reporteDescripcion}</p>}
          {flujo.reportadoPorNombre && <p className="text-xs text-continental-gray-1" style={{ marginBottom: 0 }}>Reportó: {flujo.reportadoPorNombre}</p>}
        </div>
      )}

      {!info.esPreventivo && (fallas.length > 0 || editableFallas || info.resultadoPruebas) && (
        <div className="flex flex-col text-sm" style={{ ...caja, gap: 10 }} data-testid="diagnostico">
          <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
            <p className="text-base font-semibold text-continental-black" style={{ marginBottom: 0 }}>
              Diagnóstico · {resueltas} de {fallas.length} falla(s) resuelta(s)
            </p>
            {!editableFallas && fallas.length > 0 && <span className="text-xs text-continental-gray-1">Solo lectura</span>}
          </div>
          {info.diagnostico && fallas.length > 0 && (
            <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }}><strong>Trabajo a realizar:</strong> {info.diagnostico}</p>
          )}
          {editableFallas && fallas.length === 0 && (
            <p className="text-amber-900" style={{ marginBottom: 0 }} data-testid="sin-fallas">
              {reclasificada
                ? 'Registra el diagnóstico de la falla encontrada en el preventivo (al menos una falla) con «Agregar falla encontrada».'
                : 'Registra al menos una falla del diagnóstico.'}
            </p>
          )}
          {fallas.map((f) => {
            const explicada = !f.resuelta && !!f.observacionResolucion;
            const color = f.resuelta ? '#2db928' : explicada ? '#9a6700' : '#ff8c00';
            const borrador = obsFalla[f.id] ?? f.observacionResolucion ?? '';
            return (
              <div key={f.id} className="flex flex-col" style={{ gap: 4, paddingLeft: 12, borderLeft: `3px solid ${color}`, minWidth: 0 }} data-testid={`falla-${f.id}`}>
                <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
                  <span className="font-medium text-continental-black" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{resumenFalla(f)}</span>
                  {editableFallas ? (
                    <label className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0, fontWeight: 600 }}>
                      <input type="checkbox" checked={marcando[f.id] ?? f.resuelta} disabled={procesando} data-testid={`falla-resuelta-${f.id}`}
                        style={{ width: 18, height: 18, minHeight: 0, padding: 0 }}
                        onChange={(e) => void marcarFalla(f, e.target.checked, e.target.checked ? undefined : (borrador.trim() || undefined))} />
                      Resuelta
                    </label>
                  ) : (
                    <span className="text-xs font-semibold" style={{ color }} data-testid={`falla-estado-${f.id}`}>
                      {f.resuelta ? '✓ Resuelta' : explicada ? 'No resuelta (explicada)' : 'Pendiente'}
                    </span>
                  )}
                </div>
                {f.observacion && <p className="text-continental-gray-1" style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>Observación: {f.observacion}</p>}
                {!editableFallas && explicada && (
                  <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>Por qué no se resolvió: {f.observacionResolucion}</p>
                )}
                {editableFallas && !f.resuelta && (
                  <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
                    <input value={borrador} maxLength={500} placeholder="¿Por qué no se resolvió?" data-testid={`falla-obs-${f.id}`}
                      aria-label={`Por qué no se resolvió: ${resumenFalla(f)}`}
                      onChange={(e) => setObsFalla((p) => ({ ...p, [f.id]: e.target.value }))}
                      style={{ ...control, flex: '1 1 160px', width: 'auto', maxWidth: '100%' }} />
                    <Button size="sm" variant="outline" disabled={procesando || !borrador.trim() || borrador.trim() === (f.observacionResolucion ?? '')}
                      onClick={() => void marcarFalla(f, false, borrador.trim())} className="flex items-center gap-2" data-testid={`guardar-obs-${f.id}`}>
                      <Save className="h-4 w-4" /> Guardar
                    </Button>
                  </div>
                )}
                <span className="text-xs text-continental-gray-1">
                  {f.registradaPor ? `${f.registradaPor} · ` : ''}{formatDateTime(f.fecha)}
                  {f.resuelta && f.fechaResuelta ? ` · resuelta ${formatDateTime(f.fechaResuelta)}` : ''}
                </span>
              </div>
            );
          })}
          {editableFallas && (
            agregando ? (
              <div className="flex flex-col" style={{ gap: 8 }} data-testid="form-agregar-falla">
                {catalogo ? (
                  <FilaFalla i={0} valor={nueva} catalogo={catalogo.datos} tipoId={catalogo.tipoId} onChange={(f) => { setNueva(f); setErrorNueva(''); }} />
                ) : (
                  <p className="text-continental-gray-1" style={{ marginBottom: 0 }}>{errorCatalogo || 'Cargando catálogo de fallas...'}</p>
                )}
                {errorNueva && <p className="font-medium text-red-600" style={{ marginBottom: 0 }} data-testid="error-agregar-falla">{errorNueva}</p>}
                <div className="flex flex-wrap" style={{ gap: 8 }}>
                  <Button size="sm" onClick={() => void agregarFalla()} disabled={procesando || !catalogo} className={largo} style={anchoMax} data-testid="guardar-falla-encontrada">
                    <Plus className="h-4 w-4 flex-shrink-0" /> Agregar al diagnóstico
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setAgregando(false); setErrorNueva(''); }} disabled={procesando}>Cancelar</Button>
                </div>
              </div>
            ) : (
              <div>
                <Button size="sm" variant="outline" onClick={() => { setNueva({ ...FALLA_VACIA }); setErrorNueva(''); setAgregando(true); }}
                  className={largo} style={anchoMax} data-testid="agregar-falla-encontrada">
                  <Plus className="h-4 w-4 flex-shrink-0" /> Agregar falla encontrada
                </Button>
              </div>
            )
          )}
          {info.resultadoPruebas && <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }}><strong>Pruebas:</strong> {info.resultadoPruebas}</p>}
        </div>
      )}

      {info.checklist.length > 0 && (
        <div className="flex flex-col" style={{ ...caja, gap: 12 }} data-testid="checklist-preventivo">
          <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
            <p className="text-base font-semibold text-continental-black" style={{ marginBottom: 0 }}>
              {info.esPreventivo ? 'Checklist del preventivo' : 'Checklist del preventivo (antes de reclasificar)'} · {hechas} de {total} revisadas{malos > 0 ? ` · ${malos} en mal estado` : ''}
            </p>
            {!editableChecklist && <span className="text-xs text-continental-gray-1">Solo lectura</span>}
          </div>
          {editableChecklist && puedeReclasificar && malos > 0 && (
            <p className="text-sm text-amber-900" style={{ marginBottom: 0 }}>
              Si una actividad en mal estado es una falla que hay que reparar, reclasifica la orden a correctiva: el equipo sigue en el taller y continúas con el diagnóstico y la reparación.
            </p>
          )}
          {info.checklist.map((c) => (
            <div key={c.numero} className="flex flex-col" style={{ gap: 6 }}>
              <p className="text-sm font-bold text-continental-black" style={{ marginBottom: 0 }}>{c.numero}. {c.nombre}</p>
              {c.actividades.map((a) => {
                const r = resultados[a.id];
                return (
                  <div key={a.id} className="flex flex-col" style={{ gap: 4, paddingLeft: 12, borderLeft: `3px solid ${r?.resultado === 'Malo' ? '#ff2d37' : r?.resultado === 'Bueno' ? '#2db928' : '#cdcdcd'}` }} data-testid={`act-${a.id}`}>
                    <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
                      <span className="text-sm">{a.numero} {a.descripcion}</span>
                      <div className="flex flex-wrap" style={{ gap: 12 }}>
                        {radio(a.id, 'Bueno', 'Buen estado')}
                        {radio(a.id, 'Malo', 'Mal estado')}
                      </div>
                    </div>
                    {r?.resultado === 'Malo' && (
                      <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
                        <input
                          type="text"
                          placeholder="Observación (obligatoria)"
                          disabled={!editableChecklist}
                          value={r.observacion ?? ''}
                          maxLength={500}
                          onChange={(e) => setResultados((p) => ({ ...p, [a.id]: { ...p[a.id], observacion: e.target.value } }))}
                          style={{ minHeight: 0, padding: '6px 10px', borderRadius: 8, flex: '1 1 160px', minWidth: 0, maxWidth: '100%' }}
                          data-testid={`obs-${a.id}`}
                        />
                        {editableChecklist && puedeReclasificar && (
                          <Button size="sm" variant="ghost" disabled={procesando} data-testid={`reclasificar-act-${a.id}`}
                            className="flex items-center gap-2 whitespace-normal text-left text-amber-800" style={anchoMax}
                            onClick={() => abrir('reclasificar', `${a.numero} ${a.descripcion} en mal estado${r.observacion?.trim() ? `: ${r.observacion.trim()}` : ''}`)}>
                            <Repeat className="h-4 w-4 flex-shrink-0" /> Reclasificar a correctivo
                          </Button>
                        )}
                      </div>
                    )}
                    {r?.resultado !== 'Malo' && !editableChecklist && r?.observacion && (
                      <span className="text-xs text-continental-gray-1">{r.observacion}</span>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
          <div className="grid grid-cols-1 md:grid-cols-3" style={{ gap: 10 }}>
            <label className="text-sm" style={campo}>
              ¿Se encuentra código de falla?
              <select disabled={!editableChecklist} value={codigoEncontrado === null ? '' : codigoEncontrado ? 'si' : 'no'}
                onChange={(e) => setCodigoEncontrado(e.target.value === '' ? null : e.target.value === 'si')} style={{ minHeight: 0, padding: '8px 10px' }} data-testid="codigo-encontrado">
                <option value="">Elige</option><option value="si">Sí</option><option value="no">No</option>
              </select>
            </label>
            {codigoEncontrado && (
              <>
                <label className="text-sm" style={campo}>
                  Código
                  <input disabled={!editableChecklist} value={codigo} maxLength={60} onChange={(e) => setCodigo(e.target.value)} style={{ minHeight: 0, padding: '8px 10px' }} data-testid="codigo-falla" />
                </label>
                <label className="text-sm" style={campo}>
                  ¿Resuelto?
                  <select disabled={!editableChecklist} value={resuelto === null ? '' : resuelto ? 'si' : 'no'}
                    onChange={(e) => setResuelto(e.target.value === '' ? null : e.target.value === 'si')} style={{ minHeight: 0, padding: '8px 10px' }} data-testid="codigo-resuelto">
                    <option value="">Elige</option><option value="si">Sí</option><option value="no">No</option>
                  </select>
                </label>
              </>
            )}
          </div>
          <Textarea label="Notas generales" value={notas} disabled={!editableChecklist} onChange={(e) => setNotas(e.target.value)} data-testid="notas-preventivo" />
          {errorChecklist && <p className="text-sm font-medium text-red-600" style={{ marginBottom: 0 }} data-testid="error-checklist">{errorChecklist}</p>}
          {editableChecklist && (
            <div className="flex flex-wrap" style={{ gap: 8 }}>
              <Button variant="outline" onClick={() => void guardarChecklist(false)} disabled={procesando} className="flex items-center gap-2" data-testid="guardar-checklist">
                <Save className="h-4 w-4" /> Guardar avance
              </Button>
              <Button onClick={() => void guardarChecklist(true)} disabled={procesando} className="flex items-center gap-2" data-testid="terminar-checklist">
                <CheckCircle className="h-4 w-4" /> Terminar checklist
              </Button>
            </div>
          )}
        </div>
      )}

      {info.documentos.length > 0 && (
        <div className="flex flex-col text-sm" style={{ ...caja, gap: 6 }} data-testid="documentos-entrega">
          <p className="font-semibold text-continental-black" style={{ marginBottom: 0 }}>Documento de entrega firmado</p>
          {info.documentos.map((d) => (
            <a key={d.id} href={getFullImageUrl(d.url)} target="_blank" rel="noreferrer" className="text-continental-blue-dark underline" style={{ overflowWrap: 'anywhere' }}>
              {d.nombreArchivo} <span className="text-continental-gray-1">· {d.subidoPor}, {formatDateTime(d.fecha)}</span>
            </a>
          ))}
        </div>
      )}

      {ofrecerCorrectivo && (
        <div className="flex flex-wrap items-center rounded-lg border border-amber-300 bg-amber-50 text-sm" style={{ padding: 12, gap: 10 }} data-testid="ofrecer-correctivo">
          <span>El preventivo tuvo {malos} actividad(es) en mal estado.</span>
          <Button size="sm" onClick={() => setReporteCorrectivo(true)}>Generar reporte correctivo</Button>
        </div>
      )}

      {flujo.acciones.length > 0 && (
        <div className="flex flex-wrap" style={{ gap: 8 }} data-testid="acciones-electrico">
          {puede('aceptarElectrico') && (
            <Button onClick={() => void simple('Aceptar orden', `Quedarás como responsable de la orden ${flujo.ordenFolio}. Recoge el equipo ${flujo.vehiculoCodigo} en su área.`, 'Aceptar orden', () => electricoService.aceptar(idOrden))}
              disabled={procesando} className="flex items-center gap-2" data-testid="aceptar-electrico">
              <ClipboardCheck className="h-4 w-4" /> Aceptar orden
            </Button>
          )}
          {puede('confirmarIngresoTaller') && (
            <Button onClick={() => void simple('Ya está en taller', `¿El equipo ${flujo.vehiculoCodigo} ya está en el taller? Quedará fuera de servicio (${info.esPreventivo ? 'en mantenimiento' : 'en reparación'}).`, 'Ya está en taller', () => electricoService.ingresoTaller(idOrden))}
              disabled={procesando} className="flex items-center gap-2" data-testid="ingreso-taller">
              <Truck className="h-4 w-4" /> Ya está en taller
            </Button>
          )}
          {puede('inspeccionPrevia') && (
            <Button onClick={() => abrir('inspeccion')} disabled={procesando} className={largo} style={anchoMax} data-testid="inspeccion-previa">
              <Stethoscope className="h-4 w-4 flex-shrink-0" /> Inspección previa (diagnóstico)
            </Button>
          )}
          {puede('terminarReparacion') && (
            <Button onClick={terminarReparacion} disabled={procesando} className="flex items-center gap-2" data-testid="terminar-reparacion">
              <Wrench className="h-4 w-4" /> Terminar reparación
            </Button>
          )}
          {puede('registrarPruebas') && (
            <Button onClick={() => abrir('pruebas')} disabled={procesando} className="flex items-center gap-2" data-testid="registrar-pruebas">
              <Gauge className="h-4 w-4" /> Registrar pruebas
            </Button>
          )}
          {puede('reclasificarCorrectivo') && (
            <Button variant="outline" onClick={() => abrir('reclasificar')} disabled={procesando} className={largo} style={anchoMax} data-testid="reclasificar">
              <Repeat className="h-4 w-4 flex-shrink-0" /> Reclasificar a correctivo
            </Button>
          )}
          {puede('confirmarTrasladoArea') && (
            <Button onClick={() => void simple('Equipo en su área',
              `¿El equipo ${flujo.vehiculoCodigo} ya está en su área de origen? El Líder del área firma el formato de entrega físico; después registras su firma y liberas el equipo.`,
              'Confirmar', () => electricoService.trasladoArea(idOrden))}
              disabled={procesando} className="flex items-center gap-2" data-testid="traslado-area">
              <Truck className="h-4 w-4" /> Equipo en su área
            </Button>
          )}
          {puede('liberarEquipo') && (
            <Button variant="success" onClick={() => abrir('liberar')} disabled={procesando} className={largo} style={anchoMax} data-testid="liberar-equipo">
              <FileSignature className="h-4 w-4 flex-shrink-0" /> Registrar firma del Líder y liberar equipo
            </Button>
          )}
          {puede('subirDocumentoEntrega') && (
            <Button onClick={() => abrir('documento')} disabled={procesando} className={largo} style={anchoMax} data-testid="subir-documento">
              <Upload className="h-4 w-4 flex-shrink-0" /> Subir documento firmado
            </Button>
          )}
          {puede('imprimirFormatoEntrega') && (
            <Button variant="outline" onClick={() => window.open(`/formato-entrega/${idOrden}`, '_blank')} className="flex items-center gap-2" data-testid="formato-entrega">
              <Printer className="h-4 w-4" /> Formato de entrega
            </Button>
          )}
          {puede('reasignarElectrico') && (
            <Button variant="outline" onClick={() => abrir('reasignar')} disabled={procesando} className="flex items-center gap-2" data-testid="reasignar">
              <UserCog className="h-4 w-4" /> Reasignar técnico
            </Button>
          )}
          {puede('cancelarElectrico') && (
            <Button variant="ghost" onClick={() => abrir('cancelar')} disabled={procesando} className="flex items-center gap-2 text-red-600" data-testid="cancelar-electrico">
              <Ban className="h-4 w-4" /> Cancelar orden
            </Button>
          )}
          {procesando && <Loader2 className="h-5 w-5 animate-spin self-center text-continental-gray-1" />}
        </div>
      )}

      <Modal isOpen={ventana === 'inspeccion'} onClose={() => setVentana(null)} title="Inspección previa"
        description="Diagnóstico estructurado: una o más fallas del catálogo, el horómetro actual y el trabajo a realizar. Después de registrarla la orden ya no se puede cancelar." size="lg">
        <div className="flex flex-col" style={{ gap: 14 }} data-testid="ventana-inspeccion">
          <Input label="Horómetro actual (horas) *" type="number" min={0} step="0.1" value={horometro} data-testid="horometro-inspeccion"
            onChange={(e) => { setHorometro(e.target.value); setErrorVentana(''); }}
            hint={catalogo?.horometro != null ? `Último registrado: ${catalogo.horometro} h. Solo lo ve el técnico (y el Administrador).` : 'Informativo; solo lo ve el técnico (y el Administrador).'} />
          <div className="flex flex-col" style={{ gap: 10 }}>
            <p className="text-sm font-semibold text-continental-black" style={{ marginBottom: 0 }}>Fallas encontradas * (al menos una)</p>
            {catalogo ? (
              <>
                {filas.map((f, i) => (
                  <FilaFalla key={i} i={i} valor={f} catalogo={catalogo.datos} tipoId={catalogo.tipoId}
                    onChange={(nf) => { setFilas((p) => p.map((x, j) => (j === i ? nf : x))); setErrorVentana(''); }}
                    onQuitar={filas.length > 1 ? () => setFilas((p) => p.filter((_, j) => j !== i)) : undefined} />
                ))}
                <div>
                  <Button size="sm" variant="outline" onClick={() => setFilas((p) => [...p, { ...FALLA_VACIA }])} className="flex items-center gap-2" data-testid="agregar-falla">
                    <Plus className="h-4 w-4" /> Agregar falla
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>{errorCatalogo || 'Cargando catálogo de fallas...'}</p>
            )}
          </div>
          <Textarea label="Trabajo a realizar (opcional)" value={texto} onChange={(e) => { setTexto(e.target.value); setErrorVentana(''); }} data-testid="diagnostico-texto" />
          {errorEnVentana}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Cancelar</Button>
          <Button onClick={() => void guardarDiagnostico()} disabled={procesando || !catalogo} data-testid="guardar-diagnostico">Guardar diagnóstico</Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana === 'pruebas'} onClose={() => setVentana(null)} title="Pruebas operativas"
        description="Verifica que la falla quedó corregida (calibración y parámetros). Si no se aprueban, la orden regresa a reparación." size="md">
        <div className="flex flex-col" style={{ gap: 10 }}>
          <div className="flex flex-wrap" style={{ gap: 16 }}>
            <label className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0 }}>
              <input type="radio" checked={aprobadas} onChange={() => setAprobadas(true)} style={{ width: 16, height: 16, minHeight: 0, padding: 0 }} data-testid="pruebas-si" /> Aprobadas
            </label>
            <label className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0 }}>
              <input type="radio" checked={!aprobadas} onChange={() => setAprobadas(false)} style={{ width: 16, height: 16, minHeight: 0, padding: 0 }} data-testid="pruebas-no" /> No aprobadas
            </label>
          </div>
          <Textarea label={aprobadas ? 'Calibración y parámetros (opcional)' : 'Qué falló (obligatorio)'} value={texto}
            onChange={(e) => { setTexto(e.target.value); setErrorVentana(''); }} data-testid="pruebas-texto" />
          {errorEnVentana}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Cancelar</Button>
          <Button variant={aprobadas ? 'success' : 'destructive'} disabled={procesando} data-testid="guardar-pruebas" className={largo} style={anchoMax}
            onClick={() => !aprobadas && !texto.trim() ? setErrorVentana('Escribe qué falló en las pruebas.') : void ejecutar(() => electricoService.pruebas(idOrden, aprobadas, texto.trim() || undefined), true)}>
            {aprobadas ? <CheckCircle className="h-4 w-4 flex-shrink-0" /> : <XCircle className="h-4 w-4 flex-shrink-0" />} {aprobadas ? 'Pruebas aprobadas' : 'Regresar a reparación'}
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana === 'reclasificar'} onClose={() => setVentana(null)} title="Reclasificar a correctivo"
        description="La misma orden pasa a correctiva: el equipo sigue en el taller, se conservan el horómetro y el checklist capturado, y continúas desde Reparación registrando el diagnóstico (fallas). El preventivo no se da por completado." size="md">
        <div className="flex flex-col" style={{ gap: 10 }}>
          <Textarea label="Motivo de la reclasificación *" value={texto} onChange={(e) => { setTexto(e.target.value); setErrorVentana(''); }}
            placeholder="Qué falla reveló el checklist" data-testid="motivo-reclasificar" />
          {editableChecklist && <p className="text-xs text-continental-gray-1" style={{ marginBottom: 0 }}>El avance del checklist se guarda antes de reclasificar.</p>}
          {errorEnVentana}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Volver</Button>
          <Button variant="warning" onClick={() => void reclasificar()} disabled={procesando} className={largo} style={anchoMax} data-testid="confirmar-reclasificar">
            <Repeat className="h-4 w-4 flex-shrink-0" /> Reclasificar a correctivo
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana === 'liberar'} onClose={() => setVentana(null)} title="Registrar firma del Líder y liberar equipo" size="md">
        <div className="flex flex-col" style={{ gap: 12 }} data-testid="ventana-liberar">
          <div className="flex items-start rounded-lg border border-amber-300 bg-amber-50 text-sm text-amber-900" style={avisoAmbar}>
            <AlertTriangle className="h-5 w-5 flex-shrink-0" />
            <span>
              Es un registro formal y <strong>no se puede deshacer</strong>: el equipo {flujo.vehiculoCodigo} queda <strong>Operativo</strong> desde
              este momento. Regístralo solo cuando el Líder del área ya firmó el formato de entrega físico. Después sube el documento firmado para cerrar la orden.
            </span>
          </div>
          {lideres.length > 0 ? (
            <label className="text-sm font-semibold text-continental-black" style={campo}>
              Líder del área que firmó *
              <select value={liderId} onChange={(e) => { setLiderId(e.target.value); setErrorVentana(''); }} style={control} data-testid="lider-firma">
                <option value="">Elige el Líder</option>
                {lideres.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}
              </select>
            </label>
          ) : (
            <>
              <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>
                El área del equipo no tiene Líderes registrados en el sistema: escribe el nombre de quien firmó.
              </p>
              <Input label="Nombre del Líder que firmó *" value={nombreLider} maxLength={150} data-testid="nombre-lider-firma"
                onChange={(e) => { setNombreLider(e.target.value); setErrorVentana(''); }} />
            </>
          )}
          {errorEnVentana}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Cancelar</Button>
          <Button variant="success" onClick={liberar} disabled={procesando} className={largo} style={anchoMax} data-testid="confirmar-liberar">
            <FileSignature className="h-4 w-4 flex-shrink-0" /> Registrar firma y liberar
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana === 'reasignar'} onClose={() => setVentana(null)} title="Reasignar orden"
        description={`${info.tecnico ? `${info.tecnico} deja de ser el responsable` : 'El técnico actual deja de ser el responsable'}; el historial conserva la reasignación y su motivo.`} size="md">
        <div className="flex flex-col" style={{ gap: 12 }} data-testid="ventana-reasignar">
          {tecnicos.length > 0 ? (
            <label className="text-sm font-semibold text-continental-black" style={campo}>
              Nuevo técnico responsable *
              <select value={tecnicoId} onChange={(e) => { setTecnicoId(e.target.value); setErrorVentana(''); }} style={control} data-testid="tecnico-reasignar">
                <option value="">Elige el técnico</option>
                {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </label>
          ) : (
            <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>{info.empresa ?? 'La empresa'} no tiene otros técnicos activos.</p>
          )}
          <Textarea label="Motivo de la reasignación *" value={texto} onChange={(e) => { setTexto(e.target.value); setErrorVentana(''); }} data-testid="motivo-reasignar" />
          {errorEnVentana}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Volver</Button>
          <Button onClick={reasignar} disabled={procesando || tecnicos.length === 0} data-testid="confirmar-reasignar">Reasignar</Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana === 'cancelar'} onClose={() => setVentana(null)} title="Cancelar orden"
        description="Solo antes de la inspección previa. El equipo regresa a Operativo." size="md">
        <div className="flex flex-col" style={{ gap: 10 }}>
          <Textarea label="Motivo de la cancelación *" value={texto} onChange={(e) => { setTexto(e.target.value); setErrorVentana(''); }} data-testid="motivo-cancelar-electrico" />
          {errorEnVentana}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Volver</Button>
          <Button variant="destructive" disabled={procesando} data-testid="confirmar-cancelar-electrico"
            onClick={() => texto.trim() ? void ejecutar(() => electricoService.cancelar(idOrden, texto.trim()), true) : setErrorVentana('Escribe el motivo de la cancelación.')}>
            Cancelar orden
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana === 'documento'} onClose={() => setVentana(null)} title="Documento de entrega firmado"
        description="JPG, PNG o PDF; hasta 3 archivos de 10 MB cada uno." size="md">
        <div className="flex flex-col" style={{ gap: 12 }}>
          <div className="flex items-start rounded-lg border border-amber-300 bg-amber-50 text-sm text-amber-900" style={avisoAmbar} data-testid="aviso-documento">
            <AlertTriangle className="h-5 w-5 flex-shrink-0" />
            <span>Revisa la vista previa: una vez cargado, el documento <strong>queda bloqueado</strong> (no se puede modificar ni reemplazar) y la orden se cierra ({cierre}).</span>
          </div>
          <input type="file" multiple accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" data-testid="archivos-entrega"
            onChange={(e) => { elegirArchivos(e.target.files); e.target.value = ''; }} style={{ maxWidth: '100%' }} />
          {archivos.length > 0 && (
            <ul className="flex flex-col" style={{ gap: 8 }} data-testid="vista-previa-documento">
              {archivos.map((a, i) => (
                <li key={`${a.name}-${a.size}`} className="flex items-center rounded-lg border border-continental-gray-3" style={{ gap: 10, padding: 8, minWidth: 0 }}>
                  {urlsArchivos[i]
                    ? <img src={urlsArchivos[i]} alt={a.name} className="rounded border object-cover" style={{ width: 56, height: 56, flexShrink: 0 }} />
                    : <span className="flex items-center justify-center rounded border bg-continental-gray-4" style={{ width: 56, height: 56, flexShrink: 0 }}><FileText className="h-6 w-6 text-continental-gray-1" /></span>}
                  <span className="flex min-w-0 flex-1 flex-col text-sm">
                    <span className="font-medium text-continental-black" style={{ overflowWrap: 'anywhere' }}>{a.name}</span>
                    <span className="text-xs text-continental-gray-1">{(a.size / 1024 / 1024).toFixed(2)} MB</span>
                  </span>
                  <button type="button" data-icon="true" aria-label={`Quitar ${a.name}`} data-testid={`quitar-archivo-${i}`}
                    onClick={() => setArchivos((p) => p.filter((_, j) => j !== i))} className="rounded-full text-continental-gray-1 hover:text-red-600" style={{ padding: 6 }}>
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {errorEnVentana}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Cancelar</Button>
          <Button onClick={subirDocumento} disabled={procesando} className={largo} style={anchoMax} data-testid="confirmar-documento">
            <FileSignature className="h-4 w-4 flex-shrink-0" /> Subir y cerrar la orden
          </Button>
        </ModalFooter>
      </Modal>

      <ReportFailureModal
        isOpen={reporteCorrectivo}
        onClose={() => setReporteCorrectivo(false)}
        initialVehiculoCodigo={flujo.vehiculoCodigo}
        onSuccess={(reporteId) => { setReporteCorrectivo(false); if (reporteId) navigate(`/reportes/${reporteId}`); }}
      />
    </div>
  );
}
