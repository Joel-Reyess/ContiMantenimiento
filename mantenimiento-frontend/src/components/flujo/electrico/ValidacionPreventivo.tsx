import { useEffect, useMemo, useState } from 'react';
import { CheckCheck, CheckCircle, MessageSquareReply, Save, ShieldX } from 'lucide-react';
import { Button, Modal, ModalFooter, Textarea, useConfirm, useToast } from '@/components/ui';
import { formatDateTime } from '@/lib/utils';
import type { ApiResponse } from '@/interfaces';
import type { ActividadResultado, ElectricoInfo, Flujo, ResultadoFlujo } from '@/services/flujoService';
import { moneda, ordenElectricaService, TEXTO_SALIDA, type EstadoValidacion, type SalidaMalEstado } from '@/services/ordenElectricaService';
import { Miniaturas } from './FotosEvidencia';

const caja: React.CSSProperties = { padding: 12, border: '1px solid #cdcdcd', borderRadius: 8 };
const control: React.CSSProperties = { minHeight: 0, padding: '6px 10px', borderRadius: 8 };
const largo = 'flex items-center gap-2 whitespace-normal text-left';
const anchoMax: React.CSSProperties = { maxWidth: '100%' };

const COLOR: Record<EstadoValidacion, string> = { Pendiente: '#ff8c00', Aprobado: '#2db928', Observado: '#ff2d37' };

interface Borrador {
  estado: EstadoValidacion;
  observacion: string;
}

/**
 * Validación del Administrador (EQE-29): después de aprobada la entrega el preventivo queda «En validación». El
 * Administrador revisa solo los ítems intervenidos (Mal estado) con sus fotos del antes y del después y marca cada uno
 * Pendiente, Aprobado u Observado (con observación). El taller responde las observaciones. Con todo aprobado (o
 * «Aprobar todos») se genera la orden de pago por la cuota del área; también puede rechazarlo definitivamente.
 */
export function ValidacionPreventivo({ flujo, info, onCambio }: { flujo: Flujo; info: ElectricoInfo; onCambio: () => Promise<void> | void }) {
  const toast = useToast();
  const { confirmar } = useConfirm();
  const idOrden = flujo.ordenId!;
  const puede = (a: Flujo['acciones'][number]) => flujo.acciones.includes(a);
  const admin = puede('validarPreventivo');
  const taller = puede('responderObservacion');
  const items = useMemo(
    () => info.checklist.flatMap((c) => c.actividades.filter((a) => a.estadoValidacion).map((a) => ({ ...a, categoria: c.nombre }))),
    [info.checklist],
  );
  const firma = JSON.stringify(items.map((i) => [i.id, i.estadoValidacion, i.observacionValidacion]));
  const [borrador, setBorrador] = useState<Record<number, Borrador>>({});
  useEffect(() => {
    const b: Record<number, Borrador> = {};
    items.forEach((i) => { b[i.id] = { estado: (i.estadoValidacion ?? 'Pendiente') as EstadoValidacion, observacion: i.observacionValidacion ?? '' }; });
    setBorrador(b);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma]);
  const [respuestas, setRespuestas] = useState<Record<number, string>>({});
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');
  const [rechazo, setRechazo] = useState(false);
  const [motivo, setMotivo] = useState('');

  const cambios = items.filter((i) => {
    const b = borrador[i.id];
    return b && (b.estado !== i.estadoValidacion || (b.estado === 'Observado' && b.observacion.trim() !== (i.observacionValidacion ?? '')));
  });
  const aprobados = items.filter((i) => borrador[i.id]?.estado === 'Aprobado').length;
  const observados = items.filter((i) => i.estadoValidacion === 'Observado');
  const sinResponder = observados.filter((i) => !i.respuestaTaller).length;
  const cerrada = !info.fechaEnValidacion || !!info.fechaRechazoDefinitivo || flujo.etapas.some((e) => e.clave === 'ORDEN_PAGO' && e.estado === 'completada');

  const ejecutar = async (fn: () => Promise<ApiResponse<ResultadoFlujo>>, alTerminar?: () => void) => {
    setProcesando(true);
    setError('');
    try {
      const r = await fn();
      if (!r.success) {
        setError(r.message || 'No se pudo completar la acción');
        return false;
      }
      toast.exito(r.data?.mensaje || r.message || 'Listo');
      alTerminar?.();
      await onCambio();
      return true;
    } finally {
      setProcesando(false);
    }
  };

  const guardar = () => {
    const sinObs = cambios.find((i) => borrador[i.id].estado === 'Observado' && !borrador[i.id].observacion.trim());
    if (sinObs) return setError(`Escribe la observación del ítem ${sinObs.numero}.`);
    return ejecutar(() => ordenElectricaService.guardarValidacion(idOrden, cambios.map((i) => ({
      id: i.id, estado: borrador[i.id].estado, observacion: borrador[i.id].estado === 'Observado' ? borrador[i.id].observacion.trim() : undefined,
    }))));
  };

  const aprobar = async (todos: boolean) => {
    if (cambios.length > 0) return setError('Guarda la validación antes de aprobar (hay cambios sin guardar).');
    const pendientes = items.length - aprobados;
    if (!todos && pendientes > 0) return setError(`Faltan ${pendientes} ítem(s) por aprobar: apruébalos o usa «Aprobar todos».`);
    if (!(await confirmar({
      titulo: todos ? 'Aprobar todos y generar la orden de pago' : 'Aprobar preventivo',
      mensaje: (
        <div className="flex flex-col" style={{ gap: 6 }}>
          {todos && pendientes > 0 && <span>Se aprueban los {pendientes} ítem(s) que faltan{observados.length > 0 ? ' (incluidos los observados)' : ''}.</span>}
          <span>
            Se genera la orden de pago{info.verMontos && info.cuotaPreventivo != null ? ` por ${moneda(info.cuotaPreventivo)}` : ''} con cargo a la póliza
            del área{info.areaPoliza ? ` ${info.areaPoliza}` : ''}, se descuenta del saldo y se calcula el siguiente preventivo.
          </span>
        </div>
      ),
      textoConfirmar: 'Aprobar preventivo', tono: 'info',
    }))) return;
    await ejecutar(() => ordenElectricaService.aprobarPreventivo(idOrden, todos));
  };

  const responder = (i: ActividadResultado) => {
    const t = (respuestas[i.id] ?? '').trim();
    if (!t) return setError(`Escribe la respuesta del ítem ${i.numero}.`);
    return ejecutar(() => ordenElectricaService.responderObservacion(idOrden, i.id, t),
      () => setRespuestas((p) => { const n = { ...p }; delete n[i.id]; return n; }));
  };

  const rechazar = () => {
    if (!motivo.trim()) return setError('Escribe el motivo del rechazo definitivo.');
    return ejecutar(() => ordenElectricaService.rechazoDefinitivo(idOrden, motivo.trim()), () => setRechazo(false));
  };

  return (
    <div className="flex flex-col text-sm" style={{ ...caja, gap: 12 }} data-testid="validacion-preventivo">
      <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <p className="text-base font-semibold text-continental-black" style={{ marginBottom: 0 }}>
          Validación del Administrador · {items.length === 0 ? 'sin ítems intervenidos' : `${info.itemsAprobados ?? 0} de ${items.length} aprobado(s)${observados.length ? ` · ${observados.length} observado(s)` : ''}`}
        </p>
        {!admin && !taller && <span className="text-xs text-continental-gray-1">Solo lectura</span>}
      </div>
      {info.fechaRechazoDefinitivo && (
        <p className="rounded-lg border border-red-300 bg-red-50 text-red-800" style={{ padding: '8px 12px', marginBottom: 0 }} data-testid="rechazo-definitivo-info">
          Rechazado definitivamente el {formatDateTime(info.fechaRechazoDefinitivo)}: {info.motivoRechazoDefinitivo}. Sin orden de pago ni descuento; el preventivo se rehace en una orden nueva.
        </p>
      )}
      {!cerrada && admin && items.length === 0 && (
        <p className="text-continental-gray-1" style={{ marginBottom: 0 }}>Todas las actividades quedaron en buen estado: no hay ítems por revisar. Aprueba el preventivo para generar la orden de pago.</p>
      )}
      {!cerrada && taller && sinResponder > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 text-amber-900" style={{ padding: '8px 12px', marginBottom: 0 }} data-testid="aviso-observados">
          El Administrador observó {sinResponder} ítem(s): responde cada observación para que pueda aprobar el preventivo.
        </p>
      )}
      {items.map((i) => {
        const b = borrador[i.id];
        const estado = (i.estadoValidacion ?? 'Pendiente') as EstadoValidacion;
        return (
          <div key={i.id} className="flex flex-col" style={{ gap: 6, paddingLeft: 12, borderLeft: `3px solid ${COLOR[b?.estado ?? estado]}`, minWidth: 0 }} data-testid={`validacion-item-${i.id}`}>
            <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
              <span className="font-medium text-continental-black" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{i.numero} {i.descripcion}</span>
              {admin && !cerrada ? (
                <select value={b?.estado ?? estado} disabled={procesando} style={control} data-testid={`validacion-estado-${i.id}`} aria-label={`Validación del ítem ${i.numero}`}
                  onChange={(e) => { setError(''); setBorrador((p) => ({ ...p, [i.id]: { ...p[i.id], estado: e.target.value as EstadoValidacion } })); }}>
                  <option value="Pendiente">Pendiente</option>
                  <option value="Aprobado">Aprobado</option>
                  <option value="Observado">Observado</option>
                </select>
              ) : (
                <span className="text-xs font-semibold" style={{ color: COLOR[estado] }} data-testid={`validacion-estado-texto-${i.id}`}>{estado}</span>
              )}
            </div>
            <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>
              <span className="text-continental-gray-1">{i.categoria} · </span>
              Mal estado{i.salida ? ` · ${TEXTO_SALIDA[i.salida as SalidaMalEstado] ?? i.salida}` : ''}{i.observacion ? `: ${i.observacion}` : ''}
            </p>
            <Miniaturas fotos={i.fotos ?? []} testid={`validacion-fotos-${i.id}`} />
            {admin && !cerrada && b?.estado === 'Observado' && (
              <input value={b.observacion} maxLength={500} placeholder="Observación para el taller (obligatoria)" data-testid={`validacion-obs-${i.id}`}
                onChange={(e) => { setError(''); setBorrador((p) => ({ ...p, [i.id]: { ...p[i.id], observacion: e.target.value } })); }}
                style={{ ...control, width: '100%' }} />
            )}
            {(!admin || cerrada) && i.estadoValidacion === 'Observado' && i.observacionValidacion && (
              <p className="text-red-700" style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>Observación: {i.observacionValidacion}</p>
            )}
            {i.respuestaTaller && (
              <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }} data-testid={`validacion-respuesta-${i.id}`}>
                <strong>Respuesta del taller:</strong> {i.respuestaTaller}
                {i.fechaRespuesta && <span className="text-xs text-continental-gray-1"> · {formatDateTime(i.fechaRespuesta)}</span>}
              </p>
            )}
            {taller && !cerrada && i.estadoValidacion === 'Observado' && !i.respuestaTaller && (
              <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
                <input value={respuestas[i.id] ?? ''} maxLength={500} placeholder="Respuesta del taller" data-testid={`respuesta-${i.id}`}
                  onChange={(e) => { setError(''); setRespuestas((p) => ({ ...p, [i.id]: e.target.value })); }}
                  style={{ ...control, flex: '1 1 160px', minWidth: 0, maxWidth: '100%' }} />
                <Button size="sm" variant="outline" disabled={procesando} onClick={() => void responder(i)} className={largo} style={anchoMax} data-testid={`responder-${i.id}`}>
                  <MessageSquareReply className="h-4 w-4" /> Responder
                </Button>
              </div>
            )}
          </div>
        );
      })}
      {error && <p className="font-medium text-red-600" style={{ marginBottom: 0 }} data-testid="error-validacion">{error}</p>}
      {admin && !cerrada && (
        <div className="flex flex-col" style={{ gap: 8 }}>
          {info.verMontos && info.cuotaPreventivo != null && (
            <p className="text-continental-gray-1" style={{ marginBottom: 0 }} data-testid="cuota-validacion">
              Al aprobar se genera la orden de pago por {moneda(info.cuotaPreventivo)} (cuota por equipo del área {info.areaPoliza ?? info.area ?? ''}).
            </p>
          )}
          <div className="flex flex-wrap" style={{ gap: 8 }}>
            {items.length > 0 && (
              <Button variant="outline" disabled={procesando || cambios.length === 0} onClick={() => void guardar()} className={largo} style={anchoMax} data-testid="guardar-validacion">
                <Save className="h-4 w-4" /> Guardar validación
              </Button>
            )}
            {items.length > 0 && aprobados < items.length && (
              <Button variant="success" disabled={procesando} onClick={() => void aprobar(true)} className={largo} style={anchoMax} data-testid="aprobar-todos">
                <CheckCheck className="h-4 w-4 flex-shrink-0" /> Aprobar todos
              </Button>
            )}
            {(items.length === 0 || aprobados === items.length) && (
              <Button variant="success" disabled={procesando} onClick={() => void aprobar(false)} className={largo} style={anchoMax} data-testid="aprobar-preventivo">
                <CheckCircle className="h-4 w-4 flex-shrink-0" /> Aprobar preventivo (orden de pago)
              </Button>
            )}
            {puede('rechazoDefinitivo') && (
              <Button variant="ghost" disabled={procesando} onClick={() => { setMotivo(''); setError(''); setRechazo(true); }} className={`${largo} text-red-600`} style={anchoMax} data-testid="rechazo-definitivo">
                <ShieldX className="h-4 w-4" /> Rechazo definitivo
              </Button>
            )}
          </div>
        </div>
      )}

      <Modal isOpen={rechazo} onClose={() => setRechazo(false)} title="Rechazo definitivo del preventivo"
        description="La orden se cierra sin orden de pago ni descuento de saldo; el preventivo del mes se rehace en una orden nueva (no cuenta como segundo preventivo)." size="md">
        <div className="flex flex-col" style={{ gap: 10 }}>
          <Textarea label="Motivo *" value={motivo} onChange={(e) => { setMotivo(e.target.value); setError(''); }} data-testid="motivo-rechazo-definitivo" />
          {error && <p className="text-sm font-medium text-red-600" style={{ marginBottom: 0 }}>{error}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setRechazo(false)} disabled={procesando}>Volver</Button>
          <Button variant="destructive" onClick={() => void rechazar()} disabled={procesando} data-testid="confirmar-rechazo-definitivo">Rechazar definitivamente</Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
