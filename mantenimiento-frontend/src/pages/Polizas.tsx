import { useCallback, useEffect, useState } from 'react';
import { FileText, History, Loader2, Pencil, Plus, RefreshCcw, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Alert, AlertDescription, Button, Card, Input, LoadingCard, Modal, ModalFooter, Select, Textarea, useToast } from '@/components/ui';
import { catalogosService } from '@/services/catalogosService';
import type { Area } from '@/interfaces';
import { getFullImageUrl } from '@/lib/utils';
import { moneda } from '@/services/electricosService';
import {
  polizasService,
  type MovimientoPoliza,
  type Poliza,
  type PolizaArea,
  type PolizaGuardar,
  type Polizas,
  type TipoPoliza
} from '@/services/polizasService';

/** Relleno de las celdas (las utilidades de relleno de Tailwind no aplican dentro de las tablas de este proyecto) */
const CELDA = { padding: '8px 12px' };

const COLOR_VIGENCIA: Record<string, string> = { Vigente: '#2db928', Futura: '#1f6fd1', Vencida: '#ff2d37', Inactiva: '#969696' };
const COLOR_SALDO: Record<string, string> = { Normal: '#2db928', Bajo: '#e6a700', Insuficiente: '#ff2d37' };
const TEXTO_MOVIMIENTO: Record<string, string> = { Asignacion: 'Asignación', Ajuste: 'Ajuste', Descuento: 'Descuento', Reversion: 'Reversión' };

const dia = (iso?: string) => {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
};

function Distintivo({ color, texto, testid }: { color: string; texto: string; testid?: string }) {
  return (
    <span className="inline-flex items-center rounded-full text-xs font-semibold text-white" style={{ backgroundColor: color, padding: '2px 10px' }} data-testid={testid}>
      {texto}
    </span>
  );
}

interface LineaForm {
  areaId: string;
  montoAnual: string;
  equiposCubiertos: string;
}

interface PolizaForm {
  tipo: TipoPoliza;
  anio: string;
  fechaInicio: string;
  fechaFin: string;
  notas: string;
  activa: boolean;
  lineas: LineaForm[];
}

const anioActual = new Date().getFullYear();
const FORM_VACIO = (tipo: TipoPoliza = 'Preventivo'): PolizaForm => ({
  tipo,
  anio: String(anioActual),
  fechaInicio: `${anioActual}-01-01`,
  fechaFin: `${anioActual}-12-31`,
  notas: '',
  activa: true,
  lineas: tipo === 'Preventivo' ? [{ areaId: '', montoAnual: '', equiposCubiertos: '' }] : []
});

/**
 * Pólizas del proveedor de equipos eléctricos (EQE-30). Póliza preventiva por empresa y año con una línea por área:
 * cuota mensual = monto anual ÷ 12 y cuota por equipo = cuota mensual ÷ equipos activos del área; el saldo baja al
 * aprobar cada preventivo. La póliza de correctivos solo guarda el archivo y su vigencia. El Administrador carga y
 * ajusta (con motivo); el Encargado del taller solo consulta. Nadie más ve montos.
 */
export function PolizasPage() {
  const toast = useToast();
  const [datos, setDatos] = useState<Polizas | null>(null);
  const [error, setError] = useState('');
  const [areas, setAreas] = useState<Area[]>([]);

  const [editando, setEditando] = useState<Poliza | null>(null);
  const [formAbierto, setFormAbierto] = useState(false);
  const [form, setForm] = useState<PolizaForm>(FORM_VACIO());
  const [documento, setDocumento] = useState<File | null>(null);
  const [errorForm, setErrorForm] = useState('');
  const [guardando, setGuardando] = useState(false);

  const [ajuste, setAjuste] = useState<{ linea: PolizaArea; poliza: Poliza } | null>(null);
  const [ajusteSentido, setAjusteSentido] = useState<'+' | '-'>('+');
  const [ajusteMonto, setAjusteMonto] = useState('');
  const [ajusteMotivo, setAjusteMotivo] = useState('');
  const [errorAjuste, setErrorAjuste] = useState('');

  const [movimientosDe, setMovimientosDe] = useState<{ titulo: string; items: MovimientoPoliza[] | null } | null>(null);

  const cargar = useCallback(async () => {
    const r = await polizasService.listar();
    if (r.success && r.data) {
      setDatos(r.data);
      setError('');
    } else setError(r.message || 'No se pudieron cargar las pólizas');
  }, []);

  useEffect(() => {
    void cargar();
    void catalogosService.getAreas().then((r) => { if (r.success && r.data) setAreas(r.data.filter((a) => a.activa !== false)); });
  }, [cargar]);

  if (error && !datos) return <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!datos) return <LoadingCard message="Cargando pólizas..." />;

  const puedeEditar = datos.puedeEditar;

  const abrirNueva = (tipo: TipoPoliza) => {
    setEditando(null);
    setForm(FORM_VACIO(tipo));
    setDocumento(null);
    setErrorForm('');
    setFormAbierto(true);
  };

  const abrirEditar = (p: Poliza) => {
    setEditando(p);
    setForm({
      tipo: p.tipo,
      anio: String(p.anio),
      fechaInicio: p.fechaInicio.slice(0, 10),
      fechaFin: p.fechaFin.slice(0, 10),
      notas: p.notas || '',
      activa: p.activa,
      lineas: p.areas.map((a) => ({ areaId: String(a.areaId), montoAnual: String(a.montoAnual), equiposCubiertos: String(a.equiposCubiertos) }))
    });
    setDocumento(null);
    setErrorForm('');
    setFormAbierto(true);
  };

  const linea = (i: number, cambio: Partial<LineaForm>) => {
    setForm((f) => ({ ...f, lineas: f.lineas.map((l, j) => (j === i ? { ...l, ...cambio } : l)) }));
    setErrorForm('');
  };

  const guardar = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.fechaInicio) || !/^\d{4}-\d{2}-\d{2}$/.test(form.fechaFin))
      return setErrorForm('Captura las fechas de vigencia (inicio y fin).');
    if (form.fechaFin <= form.fechaInicio) return setErrorForm('La fecha de fin de la vigencia debe ser posterior a la de inicio.');
    const anio = Number(form.anio);
    if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) return setErrorForm('Escribe el año de la póliza.');
    const lineas = form.lineas.filter((l) => l.areaId || l.montoAnual || l.equiposCubiertos);
    if (form.tipo === 'Preventivo') {
      if (lineas.length === 0) return setErrorForm('Agrega al menos un área con su monto anual.');
      for (const l of lineas) {
        const area = areas.find((a) => String(a.id) === l.areaId)?.nombre ?? 'el área';
        if (!l.areaId) return setErrorForm('Elige el área de cada línea.');
        const monto = Number(l.montoAnual);
        if (!l.montoAnual.trim() || !Number.isFinite(monto) || monto <= 0) return setErrorForm(`El monto anual de ${area} debe ser mayor a $0.`);
        const equipos = Number(l.equiposCubiertos || '0');
        if (!Number.isInteger(equipos) || equipos < 0) return setErrorForm(`Los equipos cubiertos de ${area} deben ser un número entero.`);
      }
      if (new Set(lineas.map((l) => l.areaId)).size !== lineas.length) return setErrorForm('Cada área va una sola vez en la póliza.');
    }
    const datosPoliza: PolizaGuardar = {
      tipo: form.tipo,
      anio,
      fechaInicio: form.fechaInicio,
      fechaFin: form.fechaFin,
      notas: form.notas.trim() || undefined,
      activa: form.activa,
      areas: form.tipo === 'Preventivo'
        ? lineas.map((l) => ({ areaId: Number(l.areaId), montoAnual: Number(l.montoAnual), equiposCubiertos: Number(l.equiposCubiertos || '0') }))
        : []
    };
    setGuardando(true);
    try {
      const r = editando ? await polizasService.editar(editando.id, datosPoliza, documento) : await polizasService.crear(datosPoliza, documento);
      if (!r.success) return setErrorForm(r.message || 'No se pudo guardar la póliza');
      toast.exito(r.message || 'Póliza guardada');
      setFormAbierto(false);
      await cargar();
    } finally {
      setGuardando(false);
    }
  };

  const abrirAjuste = (poliza: Poliza, l: PolizaArea) => {
    setAjuste({ poliza, linea: l });
    setAjusteSentido('+');
    setAjusteMonto('');
    setAjusteMotivo('');
    setErrorAjuste('');
  };

  const guardarAjuste = async () => {
    if (!ajuste) return;
    const monto = Number(ajusteMonto);
    if (!ajusteMonto.trim() || !Number.isFinite(monto) || monto <= 0) return setErrorAjuste('Escribe el monto del ajuste (mayor a $0).');
    if (!ajusteMotivo.trim()) return setErrorAjuste('Escribe el motivo del ajuste.');
    setGuardando(true);
    try {
      const r = await polizasService.ajustar(ajuste.linea.id, ajusteSentido === '+' ? monto : -monto, ajusteMotivo.trim());
      if (!r.success) return setErrorAjuste(r.message || 'No se pudo registrar el ajuste');
      toast.exito(r.message || 'Ajuste registrado');
      setAjuste(null);
      await cargar();
    } finally {
      setGuardando(false);
    }
  };

  const verMovimientos = async (titulo: string, filtro: { polizaId?: number; polizaAreaId?: number }) => {
    setMovimientosDe({ titulo, items: null });
    const r = await polizasService.movimientos(filtro);
    setMovimientosDe({ titulo, items: r.success && r.data ? r.data : [] });
    if (!r.success) toast.error(r.message || 'No se pudieron cargar los movimientos');
  };

  const preventivas = datos.polizas.filter((p) => p.tipo === 'Preventivo');
  const correctivas = datos.polizas.filter((p) => p.tipo === 'Correctivo');

  const TarjetaPoliza = ({ p }: { p: Poliza }) => (
    <Card className="flex flex-col" style={{ padding: 16, gap: 12 }} data-testid={`poliza-${p.id}`}>
      <div className="flex flex-wrap items-start justify-between" style={{ gap: 10 }}>
        <div className="min-w-0" style={{ flex: '1 1 16rem' }}>
          <p className="flex flex-wrap items-center text-lg font-semibold text-continental-black" style={{ gap: 8 }}>
            <ShieldCheck className="h-5 w-5" style={{ color: '#004eaf' }} />
            Póliza {p.tipo === 'Preventivo' ? 'preventiva' : 'de correctivos'} {p.anio}
            <Distintivo color={COLOR_VIGENCIA[p.vigencia] ?? '#969696'} texto={p.vigencia} testid="vigencia-poliza" />
          </p>
          <p className="text-sm text-continental-gray-1">
            {p.empresa} · vigencia {dia(p.fechaInicio)} – {dia(p.fechaFin)}
            {p.vigencia === 'Vigente' && p.diasParaVencer <= 60 ? ` · vence en ${p.diasParaVencer} día(s)` : ''}
          </p>
          {p.notas && <p className="text-sm text-continental-gray-1" style={{ overflowWrap: 'anywhere' }}>{p.notas}</p>}
          {p.documentoUrl ? (
            <a href={getFullImageUrl(p.documentoUrl)} target="_blank" rel="noreferrer" className="inline-flex items-center text-sm font-semibold text-continental-blue-dark underline"
              style={{ gap: 4, overflowWrap: 'anywhere' }} data-testid="documento-poliza">
              <FileText className="h-4 w-4 flex-shrink-0" /> {p.documentoNombre || 'Documento de la póliza'}
            </a>
          ) : (
            <p className="text-xs text-continental-gray-2">Sin documento anexo</p>
          )}
        </div>
        <div className="flex flex-col items-end" style={{ gap: 6, marginLeft: 'auto' }}>
          {p.tipo === 'Preventivo' && (
            <>
              <p className="text-sm text-continental-gray-1">Monto anual: <strong className="text-continental-black">{moneda(p.montoTotal)}</strong></p>
              <p className="text-sm text-continental-gray-1">Saldo: <strong className="text-continental-black" data-testid="saldo-poliza">{moneda(p.saldoTotal)}</strong></p>
            </>
          )}
          <div className="flex flex-wrap justify-end" style={{ gap: 6 }}>
            {p.tipo === 'Preventivo' && (
              <Button size="sm" variant="ghost" onClick={() => void verMovimientos(`Póliza ${p.anio}`, { polizaId: p.id })} className="flex items-center gap-1">
                <History className="h-4 w-4" /> Movimientos
              </Button>
            )}
            {puedeEditar && (
              <Button size="sm" variant="outline" onClick={() => abrirEditar(p)} className="flex items-center gap-1" data-testid="editar-poliza">
                <Pencil className="h-4 w-4" /> Editar
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* En celular cada área va en su propio bloque; en computadora, tabla */}
      {p.tipo === 'Preventivo' && (
        <div className="flex flex-col sm:hidden" style={{ gap: 8 }} data-testid="areas-poliza-movil">
          {p.areas.map((a) => (
            <div key={a.id} className="rounded-lg border border-continental-gray-3/70 text-sm" style={{ padding: 10 }}>
              <div className="flex items-center justify-between" style={{ gap: 8 }}>
                <strong className="text-continental-black">{a.area}</strong>
                <Distintivo color={COLOR_SALDO[a.estadoSaldo] ?? '#969696'} texto={a.estadoSaldo} />
              </div>
              <dl className="grid grid-cols-2 text-continental-gray-1" style={{ gap: '2px 10px', marginTop: 6 }}>
                <dt>Monto anual</dt><dd className="text-right text-continental-black">{moneda(a.montoAnual)}</dd>
                <dt>Equipos (cubiertos / activos)</dt><dd className="text-right text-continental-black">{a.equiposCubiertos} / {a.equiposActivos}</dd>
                <dt>Cuota mensual</dt><dd className="text-right text-continental-black">{moneda(a.cuotaMensual)}</dd>
                <dt>Cuota por equipo</dt><dd className="text-right text-continental-black">{moneda(a.cuotaEquipo)}</dd>
                <dt>Descontado</dt><dd className="text-right text-continental-black">{moneda(a.descontado)}</dd>
                <dt className="font-semibold">Saldo</dt><dd className="text-right font-semibold text-continental-black">{moneda(a.saldo)}</dd>
              </dl>
              <div className="flex flex-wrap" style={{ gap: 6, marginTop: 8 }}>
                <Button size="sm" variant="ghost" onClick={() => void verMovimientos(`${a.area} · póliza ${p.anio}`, { polizaAreaId: a.id })} className="flex items-center gap-1">
                  <History className="h-4 w-4" /> Movimientos
                </Button>
                {puedeEditar && (
                  <Button size="sm" variant="outline" onClick={() => abrirAjuste(p, a)} className="flex items-center gap-1" data-testid="ajustar-saldo-movil">
                    <SlidersHorizontal className="h-4 w-4" /> Ajustar
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {p.tipo === 'Preventivo' && (
        <div className="hidden overflow-x-auto rounded-xl border border-continental-gray-3/60 sm:block">
          <table className="min-w-full text-sm" data-testid="areas-poliza">
            <thead className="bg-continental-bg text-xs uppercase tracking-wide text-continental-gray-1">
              <tr>
                <th className="whitespace-nowrap text-left font-semibold text-continental-black" style={CELDA}>Área</th>
                <th className="whitespace-nowrap text-right font-semibold text-continental-black" style={CELDA}>Monto anual</th>
                <th className="whitespace-nowrap text-right font-semibold text-continental-black" style={CELDA}>Equipos (cub. / activos)</th>
                <th className="whitespace-nowrap text-right font-semibold text-continental-black" style={CELDA}>Cuota mensual</th>
                <th className="whitespace-nowrap text-right font-semibold text-continental-black" style={CELDA}>Cuota por equipo</th>
                <th className="whitespace-nowrap text-right font-semibold text-continental-black" style={CELDA}>Descontado</th>
                <th className="whitespace-nowrap text-right font-semibold text-continental-black" style={CELDA}>Saldo</th>
                <th className="whitespace-nowrap text-left font-semibold text-continental-black" style={CELDA}>Estado</th>
                <th className="whitespace-nowrap text-left font-semibold text-continental-black" style={CELDA}>Acciones</th>
              </tr>
            </thead>
            <tbody>
              {p.areas.map((a) => (
                <tr key={a.id} className="border-t border-continental-gray-3/60" data-testid={`linea-${a.id}`}>
                  <td className="font-semibold text-continental-black" style={CELDA}>{a.area}</td>
                  <td className="text-right" style={CELDA}>{moneda(a.montoAnual)}</td>
                  <td className="text-right" style={CELDA}>{a.equiposCubiertos} / {a.equiposActivos}</td>
                  <td className="text-right" style={CELDA}>{moneda(a.cuotaMensual)}</td>
                  <td className="text-right" style={CELDA} data-testid="cuota-equipo">{moneda(a.cuotaEquipo)}</td>
                  <td className="text-right" style={CELDA}>{moneda(a.descontado)}</td>
                  <td className="text-right font-semibold" style={CELDA} data-testid="saldo-area">{moneda(a.saldo)}</td>
                  <td  style={CELDA}><Distintivo color={COLOR_SALDO[a.estadoSaldo] ?? '#969696'} texto={a.estadoSaldo} testid="estado-saldo" /></td>
                  <td  style={CELDA}>
                    <div className="flex flex-nowrap" style={{ gap: 6 }}>
                      <Button size="sm" variant="ghost" onClick={() => void verMovimientos(`${a.area} · póliza ${p.anio}`, { polizaAreaId: a.id })}
                        aria-label={`Movimientos de ${a.area}`}>
                        <History className="h-4 w-4" />
                      </Button>
                      {puedeEditar && (
                        <Button size="sm" variant="outline" onClick={() => abrirAjuste(p, a)} className="flex items-center gap-1" data-testid="ajustar-saldo">
                          <SlidersHorizontal className="h-4 w-4" /> Ajustar
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );

  return (
    <div className="dashboard-wrapper flex flex-col gap-4" data-testid="pagina-polizas">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-continental-gray-1">Vehículos eléctricos</p>
          <h1 className="text-3xl font-semibold text-continental-black">Pólizas y saldo</h1>
          <p className="text-continental-gray-1">
            {datos.proveedor ? `Proveedor: ${datos.proveedor}. ` : ''}Solo los preventivos se cobran con la póliza del área: cuota por equipo = monto anual ÷ 12 ÷ equipos activos del área.
          </p>
        </div>
        <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
          <Button variant="outline" onClick={() => void cargar()} className="flex items-center gap-2">
            <RefreshCcw className="h-4 w-4" /> Actualizar
          </Button>
          {puedeEditar && (
            <>
              <Button variant="outline" onClick={() => abrirNueva('Correctivo')} className="flex items-center gap-2" data-testid="nueva-poliza-correctivos">
                <Plus className="h-4 w-4" /> Póliza de correctivos
              </Button>
              <Button onClick={() => abrirNueva('Preventivo')} className="flex items-center gap-2" data-testid="nueva-poliza">
                <Plus className="h-4 w-4" /> Nueva póliza preventiva
              </Button>
            </>
          )}
        </div>
      </div>

      {!puedeEditar && (
        <p className="text-sm text-continental-gray-1" data-testid="solo-consulta">Consulta: las pólizas las carga y ajusta el Administrador.</p>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 12 }}>
        <Card style={{ padding: 14 }}>
          <p className="text-xs uppercase text-continental-gray-1">Saldo de la empresa (pólizas vigentes)</p>
          <p className="text-2xl font-semibold text-continental-black" data-testid="saldo-empresa">{moneda(datos.saldoEmpresa)}</p>
        </Card>
        <Card style={{ padding: 14 }}>
          <p className="text-xs uppercase text-continental-gray-1">Pólizas</p>
          <p className="text-2xl font-semibold text-continental-black">{preventivas.length} preventiva(s) · {correctivas.length} de correctivos</p>
        </Card>
      </div>

      {datos.polizas.length === 0 ? (
        <Card style={{ padding: 20 }}>
          <p className="text-sm text-continental-gray-1" data-testid="sin-polizas">
            No hay pólizas cargadas. Sin póliza preventiva vigente del área no se pueden iniciar preventivos de sus equipos.
          </p>
        </Card>
      ) : (
        <div className="flex flex-col" style={{ gap: 14 }} data-testid="lista-polizas">
          {[...preventivas, ...correctivas].map((p) => <TarjetaPoliza key={p.id} p={p} />)}
        </div>
      )}

      {/* Alta / edición */}
      <Modal isOpen={formAbierto} onClose={() => setFormAbierto(false)} size="lg"
        title={editando ? `Editar póliza ${form.tipo === 'Preventivo' ? 'preventiva' : 'de correctivos'} ${editando.anio}` : form.tipo === 'Preventivo' ? 'Nueva póliza preventiva' : 'Nueva póliza de correctivos'}
        description={form.tipo === 'Preventivo'
          ? 'Una por empresa y año, con una línea por área. El documento anexo cubre todas las áreas.'
          : 'La póliza de correctivos no tiene saldo: se guarda el archivo y su vigencia (se avisa a los 60, 30 y 15 días del vencimiento).'}>
        <div className="flex flex-col" style={{ gap: 12 }} data-testid="formulario-poliza">
          <div className="grid grid-cols-1 sm:grid-cols-3" style={{ gap: 10 }}>
            <Input label="Año *" type="number" value={form.anio} onChange={(e) => { setForm((f) => ({ ...f, anio: e.target.value })); setErrorForm(''); }} data-testid="anio-poliza" />
            <Input label="Inicio de vigencia *" type="date" value={form.fechaInicio} onChange={(e) => { setForm((f) => ({ ...f, fechaInicio: e.target.value })); setErrorForm(''); }} data-testid="inicio-poliza" />
            <Input label="Fin de vigencia *" type="date" value={form.fechaFin} onChange={(e) => { setForm((f) => ({ ...f, fechaFin: e.target.value })); setErrorForm(''); }} data-testid="fin-poliza" />
          </div>
          {form.tipo === 'Preventivo' && (
            <div className="flex flex-col" style={{ gap: 8 }}>
              <p className="text-sm font-semibold text-continental-black">Áreas (monto anual y equipos cubiertos)</p>
              {form.lineas.map((l, i) => (
                <div key={i} className="grid grid-cols-1 items-end sm:grid-cols-[2fr_1.4fr_1fr_auto] rounded-lg border border-continental-gray-3/70" style={{ gap: 8, padding: 8 }}
                  data-testid={`linea-form-${i}`}>
                  <Select label="Área" value={l.areaId} onChange={(v) => linea(i, { areaId: v })} data-testid="linea-area"
                    options={[{ value: '', label: 'Elige el área' }, ...areas.map((a) => ({ value: String(a.id), label: a.nombre }))]} />
                  <Input label="Monto anual ($)" type="number" min={0} step="0.01" value={l.montoAnual} onChange={(e) => linea(i, { montoAnual: e.target.value })} data-testid="linea-monto" />
                  <Input label="Equipos cubiertos" type="number" min={0} step="1" value={l.equiposCubiertos} onChange={(e) => linea(i, { equiposCubiertos: e.target.value })} data-testid="linea-equipos" />
                  <Button variant="ghost" size="sm" aria-label="Quitar área" className="text-red-600"
                    onClick={() => setForm((f) => ({ ...f, lineas: f.lineas.filter((_, j) => j !== i) }))}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button variant="outline" size="sm" className="flex items-center gap-2 self-start" data-testid="agregar-area"
                onClick={() => setForm((f) => ({ ...f, lineas: [...f.lineas, { areaId: '', montoAnual: '', equiposCubiertos: '' }] }))}>
                <Plus className="h-4 w-4" /> Agregar área
              </Button>
              {editando && <p className="text-xs text-continental-gray-1">Cambiar el monto anual de un área registra un ajuste por la diferencia en sus movimientos.</p>}
            </div>
          )}
          <Textarea label="Notas" value={form.notas} onChange={(e) => setForm((f) => ({ ...f, notas: e.target.value }))} rows={2} />
          <div className="flex flex-col" style={{ gap: 4 }}>
            <label className="text-sm font-medium text-continental-black" htmlFor="documento-poliza">Documento de la póliza (PDF, imagen, Excel o Word)</label>
            <input id="documento-poliza" type="file" accept=".pdf,.jpg,.jpeg,.png,.xlsx,.xls,.doc,.docx"
              onChange={(e) => setDocumento(e.target.files?.[0] ?? null)} data-testid="archivo-poliza" className="text-sm" style={{ maxWidth: '100%' }} />
            {editando?.documentoNombre && !documento && <p className="text-xs text-continental-gray-1">Actual: {editando.documentoNombre} (elige otro para reemplazarlo)</p>}
          </div>
          <label className="flex items-center text-sm text-continental-black" style={{ gap: 8, marginBottom: 0, fontWeight: 500 }}>
            <input type="checkbox" checked={form.activa} onChange={(e) => setForm((f) => ({ ...f, activa: e.target.checked }))}
              style={{ width: 18, height: 18, minHeight: 0, padding: 0 }} data-testid="activa-poliza" />
            Activa
          </label>
          {errorForm && <p className="text-sm font-medium text-red-600" data-testid="error-poliza">{errorForm}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setFormAbierto(false)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void guardar()} disabled={guardando} data-testid="guardar-poliza">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Guardar póliza
          </Button>
        </ModalFooter>
      </Modal>

      {/* Ajuste de saldo */}
      <Modal isOpen={ajuste !== null} onClose={() => setAjuste(null)} size="sm" title={`Ajustar saldo · ${ajuste?.linea.area ?? ''}`}
        description={`Saldo actual: ${moneda(ajuste?.linea.saldo)}. El ajuste queda en el historial de movimientos con su motivo.`}>
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="ventana-ajuste">
          <Select label="Tipo de ajuste" value={ajusteSentido} onChange={(v) => setAjusteSentido(v as '+' | '-')} data-testid="sentido-ajuste"
            options={[{ value: '+', label: 'Sumar al saldo' }, { value: '-', label: 'Restar del saldo' }]} />
          <Input label="Monto ($) *" type="number" min={0} step="0.01" value={ajusteMonto} onChange={(e) => { setAjusteMonto(e.target.value); setErrorAjuste(''); }} data-testid="monto-ajuste" />
          <Textarea label="Motivo *" value={ajusteMotivo} onChange={(e) => { setAjusteMotivo(e.target.value); setErrorAjuste(''); }} rows={2} data-testid="motivo-ajuste" />
          {errorAjuste && <p className="text-sm font-medium text-red-600" data-testid="error-ajuste">{errorAjuste}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setAjuste(null)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void guardarAjuste()} disabled={guardando} data-testid="guardar-ajuste">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Registrar ajuste
          </Button>
        </ModalFooter>
      </Modal>

      {/* Movimientos */}
      <Modal isOpen={movimientosDe !== null} onClose={() => setMovimientosDe(null)} size="lg" title={`Movimientos · ${movimientosDe?.titulo ?? ''}`}
        description="Asignaciones, ajustes, descuentos por preventivo aprobado y reversiones.">
        <div data-testid="ventana-movimientos">
          {movimientosDe?.items === null ? (
            <p className="text-sm text-continental-gray-1">Cargando...</p>
          ) : (movimientosDe?.items ?? []).length === 0 ? (
            <p className="text-sm text-continental-gray-1">Sin movimientos.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="text-xs uppercase text-continental-gray-1">
                  <tr>
                    <th className="text-left" style={CELDA}>Fecha</th>
                    <th className="text-left" style={CELDA}>Movimiento</th>
                    <th className="text-left" style={CELDA}>Área</th>
                    <th className="text-right" style={CELDA}>Monto</th>
                    <th className="text-right" style={CELDA}>Saldo</th>
                    <th className="text-left" style={CELDA}>Detalle</th>
                  </tr>
                </thead>
                <tbody>
                  {(movimientosDe?.items ?? []).map((m) => (
                    <tr key={m.id} className="border-t border-continental-gray-3/60">
                      <td className="whitespace-nowrap" style={CELDA}>{new Date(m.fecha).toLocaleDateString('es-MX')}</td>
                      <td className="font-semibold" style={CELDA}>{TEXTO_MOVIMIENTO[m.tipo] ?? m.tipo}</td>
                      <td style={CELDA}>{m.area}</td>
                      <td className="whitespace-nowrap text-right" style={{ ...CELDA, color: m.monto < 0 ? '#c0161f' : '#1b7f17' }}>{moneda(m.monto)}</td>
                      <td className="whitespace-nowrap text-right" style={CELDA}>{moneda(m.saldoResultante)}</td>
                      <td className="text-continental-gray-1" style={{ ...CELDA, minWidth: 180 }}>
                        {[m.folioPago, m.folioOrden, m.vehiculoCodigo, m.motivo].filter(Boolean).join(' · ')}
                        {m.usuario ? ` (${m.usuario})` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setMovimientosDe(null)}>Cerrar</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
