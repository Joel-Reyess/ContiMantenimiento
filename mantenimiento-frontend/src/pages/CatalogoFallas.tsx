import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Loader2, Pencil, Plus, RefreshCcw, Stethoscope, Trash2, X } from 'lucide-react';
import { Alert, AlertDescription, Button, Card, LoadingCard, useConfirm, useToast } from '@/components/ui';
import { VolverConfiguracion } from '@/components/configuracion/VolverConfiguracion';
import { catalogosService } from '@/services/catalogosService';
import {
  electricosService,
  type CatalogoFallas,
  type FallaOtro,
  type ListaCatalogo,
  type OpcionCatalogo,
} from '@/services/electricosService';
import { formatDateTime } from '@/lib/utils';

// index.css anula p-*/m-* (reglas sin capa): espacios con estilo en línea
const control: React.CSSProperties = { minHeight: 0, padding: '7px 10px', borderRadius: 8, minWidth: 0 };
const caja: React.CSSProperties = { padding: 16, gap: 12 };
const botonChico = 'flex items-center gap-1 whitespace-normal';
const estiloBotonChico: React.CSSProperties = { minHeight: 0, padding: '6px 10px', maxWidth: '100%' };

interface AccionesOpcion {
  ocupado: boolean;
  onGuardar: (op: OpcionCatalogo, nombre: string, activo: boolean) => Promise<boolean>;
}

/** Una opción del catálogo: renombrar y activar/desactivar (no se borran, para conservar el historial) */
function FilaOpcion({ op, ocupado, onGuardar }: { op: OpcionCatalogo } & AccionesOpcion) {
  const { confirmar } = useConfirm();
  const [editando, setEditando] = useState(false);
  const [nombre, setNombre] = useState(op.nombre);

  const guardar = async () => {
    if (!nombre.trim()) return;
    if (await onGuardar(op, nombre.trim(), op.activo)) setEditando(false);
  };
  const alternar = async () => {
    if (op.activo && !(await confirmar({
      titulo: 'Desactivar opción',
      mensaje: `«${op.nombre}» deja de aparecer al reportar o diagnosticar. Las fallas ya registradas la conservan y puedes volver a activarla.`,
      textoConfirmar: 'Desactivar', tono: 'advertencia'
    }))) return;
    await onGuardar(op, op.nombre, !op.activo);
  };

  return (
    <li className="flex flex-wrap items-center justify-between rounded-lg border border-continental-gray-3/70" style={{ padding: '6px 10px', gap: 8, opacity: op.activo ? 1 : 0.65 }}
      data-testid={`opcion-${op.id}`}>
      {editando ? (
        <>
          <input value={nombre} maxLength={150} autoFocus onChange={(e) => setNombre(e.target.value)} style={{ ...control, flex: '1 1 160px' }}
            onKeyDown={(e) => { if (e.key === 'Enter') void guardar(); if (e.key === 'Escape') { setNombre(op.nombre); setEditando(false); } }}
            aria-label={`Nuevo nombre de ${op.nombre}`} data-testid={`nombre-opcion-${op.id}`} />
          <div className="flex flex-wrap" style={{ gap: 6 }}>
            <Button size="sm" onClick={() => void guardar()} disabled={ocupado || !nombre.trim()} className={botonChico} style={estiloBotonChico} data-testid={`guardar-opcion-${op.id}`}>
              <Check className="h-4 w-4" /> Guardar
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setNombre(op.nombre); setEditando(false); }} className={botonChico} style={estiloBotonChico}>
              <X className="h-4 w-4" /> Cancelar
            </Button>
          </div>
        </>
      ) : (
        <>
          <span className="text-sm text-continental-black" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
            {op.nombre}
            {!op.activo && <span className="text-xs font-semibold text-continental-gray-1"> · inactiva</span>}
          </span>
          <div className="flex flex-wrap" style={{ gap: 6 }}>
            <Button size="sm" variant="ghost" onClick={() => { setNombre(op.nombre); setEditando(true); }} disabled={ocupado}
              className={botonChico} style={estiloBotonChico} data-testid={`renombrar-${op.id}`}>
              <Pencil className="h-4 w-4" /> Renombrar
            </Button>
            <Button size="sm" variant={op.activo ? 'ghost' : 'outline'} onClick={() => void alternar()} disabled={ocupado}
              className={`${botonChico} ${op.activo ? 'text-red-600' : ''}`} style={estiloBotonChico} data-testid={`activar-${op.id}`}>
              {op.activo ? 'Desactivar' : 'Activar'}
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

/** Lista de opciones con su formulario para agregar */
function ListaOpciones({ titulo, descripcion, opciones, testid, ocupado, onGuardar, onAgregar }: AccionesOpcion & {
  titulo: string;
  descripcion?: string;
  opciones: OpcionCatalogo[];
  testid: string;
  onAgregar: (nombre: string) => Promise<boolean>;
}) {
  const [nuevo, setNuevo] = useState('');
  const activas = opciones.filter((o) => o.activo).length;
  const agregar = async () => {
    if (!nuevo.trim()) return;
    if (await onAgregar(nuevo.trim())) setNuevo('');
  };
  return (
    <div className="flex flex-col" style={{ gap: 8, minWidth: 0 }} data-testid={testid}>
      <div>
        <p className="text-base font-semibold text-continental-black" style={{ marginBottom: 0 }}>{titulo}</p>
        <p className="text-xs text-continental-gray-1" style={{ marginBottom: 0 }}>
          {activas} activa(s){opciones.length > activas ? ` · ${opciones.length - activas} inactiva(s)` : ''}{descripcion ? ` · ${descripcion}` : ''}
        </p>
      </div>
      {opciones.length === 0 ? (
        <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>Sin opciones.</p>
      ) : (
        <ul className="flex flex-col" style={{ gap: 6 }}>
          {opciones.map((o) => <FilaOpcion key={o.id} op={o} ocupado={ocupado} onGuardar={onGuardar} />)}
        </ul>
      )}
      <div className="flex flex-wrap items-center" style={{ gap: 6 }}>
        <input value={nuevo} maxLength={150} placeholder="Nueva opción" onChange={(e) => setNuevo(e.target.value)} style={{ ...control, flex: '1 1 160px' }}
          onKeyDown={(e) => { if (e.key === 'Enter') void agregar(); }} aria-label={`Nueva opción de ${titulo}`} data-testid={`nueva-${testid}`} />
        <Button size="sm" variant="outline" onClick={() => void agregar()} disabled={ocupado || !nuevo.trim()} className={botonChico} style={estiloBotonChico}
          data-testid={`agregar-${testid}`}>
          <Plus className="h-4 w-4" /> Agregar
        </Button>
      </div>
    </div>
  );
}

/** Falla «Otro» por revisar: agregarla al catálogo (como componente de su tipo y categoría) o descartarla */
function OtroPendiente({ f, ocupado, onAgregar, onDescartar }: {
  f: FallaOtro;
  ocupado: boolean;
  onAgregar: (f: FallaOtro, nombre: string) => void;
  onDescartar: (f: FallaOtro) => void;
}) {
  const [nombre, setNombre] = useState(f.descripcion);
  return (
    <li className="flex flex-col rounded-lg border border-amber-300 bg-amber-50/60" style={{ padding: 12, gap: 8, minWidth: 0 }} data-testid={`otro-${f.id}`}>
      <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <span className="text-sm font-semibold text-continental-black" style={{ overflowWrap: 'anywhere' }}>«{f.descripcion}»</span>
        <span className="text-xs text-continental-gray-1">{formatDateTime(f.fecha)}</span>
      </div>
      <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>
        Orden <Link to={`/ordenes/${f.ordenId}`} className="font-semibold text-continental-blue-dark underline">{f.ordenFolio ?? `#${f.ordenId}`}</Link>
        {f.equipo ? ` · equipo ${f.equipo}` : ''}{f.tipo ? ` (${f.tipo})` : ''} · {f.categoria}{f.tipoFalla ? ` · ${f.tipoFalla}` : ''}
        {f.registradaPor ? ` · registró ${f.registradaPor}` : ''}
      </p>
      <label className="text-sm" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 0 }}>
        Nombre con el que entra al catálogo ({f.tipo ?? 'su tipo'} › {f.categoria})
        <input value={nombre} maxLength={150} onChange={(e) => setNombre(e.target.value)} style={control} data-testid={`nombre-otro-${f.id}`} />
      </label>
      <div className="flex flex-wrap" style={{ gap: 8 }}>
        <Button size="sm" onClick={() => onAgregar(f, nombre.trim())} disabled={ocupado || !nombre.trim()} className={botonChico} style={estiloBotonChico}
          data-testid={`agregar-otro-${f.id}`}>
          <Plus className="h-4 w-4" /> Agregar al catálogo
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onDescartar(f)} disabled={ocupado} className={`${botonChico} text-red-600`} style={estiloBotonChico}
          data-testid={`descartar-otro-${f.id}`}>
          <Trash2 className="h-4 w-4" /> Descartar
        </Button>
      </div>
    </li>
  );
}

/**
 * Catálogo de fallas de los equipos eléctricos (Administrador): tipos de reporte (síntoma al reportar), categorías,
 * tipos de falla y componentes por tipo de equipo y categoría (diagnóstico de la inspección previa). Se agregan,
 * renombran y activan/desactivan opciones (no se borran) y se revisan las fallas registradas como «Otro».
 */
export function CatalogoFallasPage() {
  const toast = useToast();
  const { confirmar } = useConfirm();
  const [tipos, setTipos] = useState<{ id: number; nombre: string }[] | null>(null);
  const [tipoId, setTipoId] = useState<number | null>(null);
  const [catalogo, setCatalogo] = useState<CatalogoFallas | null>(null);
  const [otros, setOtros] = useState<FallaOtro[] | null>(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    let vigente = true;
    void catalogosService.getTiposVehiculo().then((r) => {
      if (!vigente) return;
      const electricos = (r.success && r.data ? r.data : []).filter((t) => t.flujoMantenimiento === 'Electrico').map((t) => ({ id: t.id, nombre: t.nombre }));
      setTipos(electricos);
      setTipoId((actual) => actual ?? electricos[0]?.id ?? null);
    });
    return () => { vigente = false; };
  }, []);

  const cargarCatalogo = useCallback(async (tipo: number | null) => {
    const r = await electricosService.catalogo(tipo ?? undefined, true);
    if (r.success && r.data) {
      setCatalogo(r.data);
      setError('');
    } else setError(r.message || 'No se pudo cargar el catálogo de fallas');
  }, []);
  const cargarOtros = useCallback(async () => {
    const r = await electricosService.otros();
    if (r.success && r.data) setOtros(r.data);
    else setError(r.message || 'No se pudieron cargar las fallas «Otro»');
  }, []);

  useEffect(() => {
    if (tipos === null) return;
    void cargarCatalogo(tipoId);
  }, [tipos, tipoId, cargarCatalogo]);
  useEffect(() => { void cargarOtros(); }, [cargarOtros]);

  const recargar = async () => { await Promise.all([cargarCatalogo(tipoId), cargarOtros()]); };

  /** Ejecuta un cambio con aviso de éxito o error y recarga */
  const cambiar = async (fn: () => Promise<{ success: boolean; message?: string }>, exito: string): Promise<boolean> => {
    setOcupado(true);
    try {
      const r = await fn();
      if (!r.success) {
        toast.error(r.message || 'No se pudo guardar el cambio');
        return false;
      }
      toast.exito(r.message || exito);
      await recargar();
      return true;
    } finally {
      setOcupado(false);
    }
  };

  const guardarOpcion = (op: OpcionCatalogo, nombre: string, activo: boolean) =>
    cambiar(() => electricosService.editarOpcion(op.id, nombre, activo), 'Opción guardada');
  const agregarOpcion = (lista: ListaCatalogo, nombre: string, categoria?: string) =>
    cambiar(() => electricosService.crearOpcion({ lista, nombre, categoria, tipoVehiculoId: lista === 'Componente' ? tipoId ?? undefined : undefined }), 'Opción agregada al catálogo');

  const agregarOtro = (f: FallaOtro, nombre: string) =>
    void cambiar(() => electricosService.agregarOtro(f.id, nombre && nombre !== f.descripcion ? nombre : undefined), 'Agregada al catálogo');
  const descartarOtro = async (f: FallaOtro) => {
    if (!(await confirmar({
      titulo: 'Descartar falla «Otro»',
      mensaje: `«${f.descripcion}» se marca como revisada y no se agrega al catálogo. La falla registrada en la orden ${f.ordenFolio ?? ''} no cambia.`,
      textoConfirmar: 'Descartar', tono: 'advertencia'
    }))) return;
    await cambiar(() => electricosService.descartarOtro(f.id), 'Falla revisada');
  };

  const componentesPorCategoria = useMemo(() => {
    const comps = (catalogo?.componentes ?? []).filter((c) => c.tipoVehiculoId === tipoId);
    return (catalogo?.categorias ?? []).map((cat) => ({ categoria: cat, componentes: comps.filter((c) => c.categoria === cat.nombre) }));
  }, [catalogo, tipoId]);

  if (error && !catalogo) return <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!catalogo || tipos === null) return <LoadingCard message="Cargando catálogo de fallas..." />;

  const tipoNombre = tipos.find((t) => t.id === tipoId)?.nombre;

  return (
    <div className="dashboard-wrapper flex flex-col gap-4" data-testid="catalogo-fallas">
      <VolverConfiguracion />
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div style={{ minWidth: 0 }}>
          <p className="text-sm uppercase tracking-[0.3em] text-continental-gray-1">Equipos eléctricos</p>
          <h1 className="flex items-center text-3xl font-semibold text-continental-black" style={{ gap: 8 }}>
            <Stethoscope className="h-7 w-7 flex-shrink-0" style={{ color: '#ff8c00' }} /> Catálogo de fallas
          </h1>
          <p className="text-continental-gray-1">
            El tipo de reporte lo elige quien reporta; categoría, componente y tipo de falla, el técnico en la inspección previa. Las opciones no se borran:
            se desactivan para conservar el historial.
          </p>
        </div>
        <Button variant="outline" onClick={() => void recargar()} disabled={ocupado} className="flex items-center gap-2 self-start">
          {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />} Actualizar
        </Button>
      </div>

      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}

      <Card className="flex flex-col" style={caja} data-testid="otros-pendientes">
        <div>
          <p className="text-lg font-semibold text-continental-black" style={{ marginBottom: 0 }}>Fallas «Otro» por revisar ({otros?.length ?? 0})</p>
          <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>
            Fallas que el técnico registró fuera del catálogo. Agrégalas como componente nuevo (de su tipo y categoría) o descártalas.
          </p>
        </div>
        {otros === null ? (
          <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>Cargando...</p>
        ) : otros.length === 0 ? (
          <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }} data-testid="sin-otros">No hay fallas «Otro» pendientes.</p>
        ) : (
          <ul className="grid grid-cols-1 lg:grid-cols-2" style={{ gap: 10 }}>
            {otros.map((f) => <OtroPendiente key={f.id} f={f} ocupado={ocupado} onAgregar={agregarOtro} onDescartar={(x) => void descartarOtro(x)} />)}
          </ul>
        )}
      </Card>

      <Card className="grid grid-cols-1 lg:grid-cols-3" style={{ padding: 16, gap: 20 }}>
        <ListaOpciones titulo="Tipos de reporte" descripcion="síntoma al reportar" opciones={catalogo.tiposReporte} testid="lista-TipoReporte"
          ocupado={ocupado} onGuardar={guardarOpcion} onAgregar={(n) => agregarOpcion('TipoReporte', n)} />
        <ListaOpciones titulo="Categorías" descripcion="renombrar una categoría arrastra a sus componentes" opciones={catalogo.categorias} testid="lista-Categoria"
          ocupado={ocupado} onGuardar={guardarOpcion} onAgregar={(n) => agregarOpcion('Categoria', n)} />
        <ListaOpciones titulo="Tipos de falla" opciones={catalogo.tiposFalla} testid="lista-TipoFalla"
          ocupado={ocupado} onGuardar={guardarOpcion} onAgregar={(n) => agregarOpcion('TipoFalla', n)} />
      </Card>

      <Card className="flex flex-col" style={caja} data-testid="componentes-catalogo">
        <div className="flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
          <div style={{ minWidth: 0 }}>
            <p className="text-lg font-semibold text-continental-black" style={{ marginBottom: 0 }}>Componentes por tipo de equipo</p>
            <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>
              Cada tipo de equipo tiene sus componentes por categoría (por ejemplo, el carro de arrastre no tiene hidráulicos).
            </p>
          </div>
          {tipos.length > 0 && (
            <label className="text-sm font-semibold text-continental-black" style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 0 }}>
              Tipo de equipo
              <select value={tipoId ?? ''} onChange={(e) => setTipoId(Number(e.target.value))} style={{ ...control, padding: '8px 10px' }} data-testid="tipo-componentes">
                {tipos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </label>
          )}
        </div>
        {tipos.length === 0 ? (
          <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>
            No hay tipos de vehículo con flujo «Equipo eléctrico» (Configuración → Tipos de vehículo).
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3" style={{ gap: 20 }}>
            {componentesPorCategoria.map(({ categoria, componentes }, i) => (
              <ListaOpciones key={categoria.id} titulo={`${categoria.nombre}${categoria.activo ? '' : ' (categoría inactiva)'}`}
                descripcion={tipoNombre} opciones={componentes} testid={`componentes-cat-${i}`}
                ocupado={ocupado} onGuardar={guardarOpcion} onAgregar={(n) => agregarOpcion('Componente', n, categoria.nombre)} />
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
