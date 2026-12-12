import { useEffect, useState } from 'react';
import { Ban, CalendarClock, CheckCircle, FileText, Loader2, PackageCheck, PackagePlus, Upload, XCircle } from 'lucide-react';
import { Button, Input, Modal, ModalFooter, Textarea, useToast } from '@/components/ui';
import { formatDate, formatDateTime, getFullImageUrl } from '@/lib/utils';
import { copiaEnMemoria } from '@/lib/archivos';
import type { ApiResponse } from '@/interfaces';
import type { ElectricoInfo, ResultadoFlujo } from '@/services/flujoService';
import {
  colorEstadoRefaccion, EXTENSIONES_DOCUMENTO, extensionValida, MAX_BYTES_DOCUMENTO, ordenElectricaService,
  type ArticuloInventario, type RefaccionOrden,
} from '@/services/ordenElectricaService';

const caja: React.CSSProperties = { padding: 12, border: '1px solid #cdcdcd', borderRadius: 8 };
const campo: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 0, minWidth: 0 };
const control: React.CSSProperties = { minHeight: 0, padding: '8px 10px', borderRadius: 8, width: '100%' };
const largo = 'flex items-center gap-2 whitespace-normal text-left';
const anchoMax: React.CSSProperties = { maxWidth: '100%' };

type Ventana =
  | null
  | { tipo: 'solicitar' }
  | { tipo: 'cotizacion' | 'aceptarCotizacion' | 'piezaRecibida' | 'rechazarCotizacion' | 'cancelar' | 'fechaEstimada' | 'aceptarFactura'; r: RefaccionOrden };

const TITULO: Record<string, string> = {
  solicitar: 'Solicitar refacción',
  cotizacion: 'Subir cotización',
  aceptarCotizacion: 'Aceptar cotización',
  rechazarCotizacion: 'Rechazar cotización',
  piezaRecibida: 'Pieza recibida',
  aceptarFactura: 'Aceptar factura y dar entrada a inventario',
  cancelar: 'Cancelar refacción',
  fechaEstimada: 'Fecha estimada de llegada',
};

const hoyLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const cantidadTexto = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * Refacciones de un correctivo (EQE-25): el técnico la solicita en Reparación (la orden pasa a «En espera de
 * refacción»), sube la cotización; el Administrador la acepta con la orden de compra o la rechaza con motivo; el
 * taller marca la pieza recibida con su factura y el Administrador acepta la factura dando entrada a inventario (artículo
 * existente o nuevo, con propietario y destino). Con todas las piezas en inventario la reparación continúa.
 */
export function RefaccionesOrden({ ordenId, info, puedeSolicitar, onCambio }: {
  ordenId: number;
  info: ElectricoInfo;
  puedeSolicitar: boolean;
  onCambio: () => Promise<void> | void;
}) {
  const toast = useToast();
  const refacciones = info.refacciones ?? [];
  const documentos = info.documentosOrden ?? [];
  const [ventana, setVentana] = useState<Ventana>(null);
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState('');
  // Formularios
  const [pieza, setPieza] = useState('');
  const [numeroParte, setNumeroParte] = useState('');
  const [cantidad, setCantidad] = useState('1');
  const [motivo, setMotivo] = useState('');
  const [fecha, setFecha] = useState('');
  const [archivo, setArchivo] = useState<File | null>(null);
  // Aceptar factura
  const [modo, setModo] = useState<'existente' | 'nuevo'>('existente');
  const [buscar, setBuscar] = useState('');
  const [articulos, setArticulos] = useState<ArticuloInventario[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [consumibleId, setConsumibleId] = useState<number | null>(null);
  const [nuevoNombre, setNuevoNombre] = useState('');
  const [nuevoCodigo, setNuevoCodigo] = useState('');
  const [nuevaUnidad, setNuevaUnidad] = useState('pieza');

  const abrir = (v: Ventana) => {
    setError('');
    setPieza(''); setNumeroParte(''); setCantidad('1'); setMotivo(''); setArchivo(null);
    setFecha(v && 'r' in v && v.r.fechaEstimadaLlegada ? v.r.fechaEstimadaLlegada.slice(0, 10) : '');
    setModo('existente'); setBuscar(''); setArticulos([]); setConsumibleId(null);
    if (v && 'r' in v && v.tipo === 'aceptarFactura') {
      setCantidad(cantidadTexto(Math.max(v.r.cantidad - v.r.cantidadRecibida, 0) || v.r.cantidad));
      setNuevoNombre(`${v.r.pieza}${v.r.numeroParte ? ` ${v.r.numeroParte}` : ''}`.slice(0, 150));
      setNuevoCodigo(''); setNuevaUnidad('pieza');
    }
    setVentana(v);
  };

  // Búsqueda de artículos del inventario para la factura (Administrador)
  const buscarArticulos = ventana?.tipo === 'aceptarFactura' && modo === 'existente';
  useEffect(() => {
    if (!buscarArticulos) return;
    let vigente = true;
    const t = window.setTimeout(() => {
      setBuscando(true);
      void ordenElectricaService.inventario(buscar).then((r) => {
        if (!vigente) return;
        setBuscando(false);
        if (r.success && r.data) setArticulos(r.data);
        else setError(r.message || 'No se pudo consultar el inventario');
      });
    }, 300);
    return () => { vigente = false; window.clearTimeout(t); };
  }, [buscarArticulos, buscar]);

  const ejecutar = async (fn: () => Promise<ApiResponse<ResultadoFlujo>>) => {
    setProcesando(true);
    setError('');
    try {
      const r = await fn();
      if (!r.success) return setError(r.message || 'No se pudo completar la acción');
      toast.exito(r.data?.mensaje || r.message || 'Listo');
      setVentana(null);
      await onCambio();
    } finally {
      setProcesando(false);
    }
  };

  const conArchivo = async (fn: (a: File) => Promise<ApiResponse<ResultadoFlujo>>, nombre: string) => {
    if (!archivo) return setError(`Adjunta ${nombre}.`);
    if (!extensionValida(archivo.name, EXTENSIONES_DOCUMENTO)) return setError(`${archivo.name}: se aceptan PDF, imagen, Excel, Word o XML.`);
    if (archivo.size > MAX_BYTES_DOCUMENTO) return setError(`${archivo.name} pasa de 15 MB.`);
    let copia: File;
    try {
      copia = await copiaEnMemoria(archivo);
    } catch (e) {
      return setError(e instanceof Error ? e.message : 'No se pudo leer el archivo.');
    }
    await ejecutar(() => fn(copia));
  };

  const confirmar = async () => {
    if (!ventana) return;
    if (ventana.tipo === 'solicitar') {
      const c = Number(cantidad);
      if (!pieza.trim()) return setError('Escribe la pieza que se necesita.');
      if (!Number.isFinite(c) || c <= 0) return setError('La cantidad debe ser mayor a 0.');
      if (!motivo.trim()) return setError('Escribe el motivo de la solicitud.');
      return ejecutar(() => ordenElectricaService.solicitarRefaccion(ordenId, {
        pieza: pieza.trim(), numeroParte: numeroParte.trim() || undefined, cantidad: c, motivo: motivo.trim(), fechaEstimadaLlegada: fecha || undefined,
      }));
    }
    const r = ventana.r;
    switch (ventana.tipo) {
      case 'cotizacion': return conArchivo((a) => ordenElectricaService.subirCotizacion(ordenId, r.id, a), 'la cotización');
      case 'aceptarCotizacion': return conArchivo((a) => ordenElectricaService.aceptarCotizacion(ordenId, r.id, a), 'la orden de compra');
      case 'piezaRecibida': return conArchivo((a) => ordenElectricaService.piezaRecibida(ordenId, r.id, a), 'la factura');
      case 'rechazarCotizacion':
        if (!motivo.trim()) return setError('Escribe el motivo del rechazo.');
        return ejecutar(() => ordenElectricaService.rechazarCotizacion(ordenId, r.id, motivo.trim()));
      case 'cancelar':
        if (!motivo.trim()) return setError('Escribe el motivo de la cancelación.');
        return ejecutar(() => ordenElectricaService.cancelarRefaccion(ordenId, r.id, motivo.trim()));
      case 'fechaEstimada':
        return ejecutar(() => ordenElectricaService.fechaEstimada(ordenId, r.id, fecha || null));
      case 'aceptarFactura': {
        const c = Number(cantidad);
        if (!Number.isFinite(c) || c <= 0) return setError('La cantidad que entra a inventario debe ser mayor a 0.');
        if (modo === 'existente') {
          if (!consumibleId) return setError('Elige el artículo del inventario (o da de alta uno nuevo).');
          return ejecutar(() => ordenElectricaService.aceptarFactura(ordenId, r.id, { consumibleId, cantidad: c }));
        }
        if (!nuevoNombre.trim()) return setError('Escribe el nombre del artículo nuevo.');
        return ejecutar(() => ordenElectricaService.aceptarFactura(ordenId, r.id, {
          nuevoNombre: nuevoNombre.trim(), nuevoCodigo: nuevoCodigo.trim() || undefined, nuevaUnidad: nuevaUnidad.trim() || undefined, cantidad: c,
        }));
      }
    }
  };

  const boton = (r: RefaccionOrden, accion: string, etiqueta: string, icono: React.ReactNode, variante: 'default' | 'outline' | 'ghost' | 'success' = 'outline') =>
    r.acciones.includes(accion) && (
      <Button size="sm" variant={variante} disabled={procesando} className={largo} style={anchoMax} data-testid={`ref-${accion}-${r.id}`}
        onClick={() => abrir({ tipo: accion === 'subirCotizacion' ? 'cotizacion' : accion as Exclude<NonNullable<Ventana>['tipo'], 'solicitar' | 'cotizacion'>, r })}>
        {icono} {etiqueta}
      </Button>
    );

  const t = ventana?.tipo;
  const conArchivoVentana = t === 'cotizacion' || t === 'aceptarCotizacion' || t === 'piezaRecibida';
  const pendienteFactura = ventana && 'r' in ventana ? Math.max(ventana.r.cantidad - ventana.r.cantidadRecibida, 0) : 0;

  return (
    <div className="flex flex-col text-sm" style={{ ...caja, gap: 10 }} data-testid="refacciones-orden">
      <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
        <p className="text-base font-semibold text-continental-black" style={{ marginBottom: 0 }}>Refacciones solicitadas</p>
        {puedeSolicitar && (
          <Button size="sm" variant="outline" onClick={() => abrir({ tipo: 'solicitar' })} disabled={procesando} className={largo} style={anchoMax} data-testid="solicitar-refaccion">
            <PackagePlus className="h-4 w-4 flex-shrink-0" /> Solicitar refacción
          </Button>
        )}
      </div>
      {info.diasEnEspera != null && (
        <p className="rounded-lg border text-sm font-medium" style={{ padding: '8px 12px', marginBottom: 0, borderColor: '#004eaf', backgroundColor: '#eef4fc', color: '#00387d' }} data-testid="dias-espera">
          En espera de refacción · {info.diasEnEspera} día(s). La reparación continúa cuando todas las piezas estén en inventario.
        </p>
      )}
      {refacciones.length === 0 && (
        <p className="text-continental-gray-1" style={{ marginBottom: 0 }}>
          Si la reparación necesita una pieza, solicítala aquí: la orden pasa a «En espera de refacción» y no cuenta en el tope de órdenes.
        </p>
      )}
      {refacciones.map((r) => (
        <div key={r.id} className="flex flex-col" style={{ gap: 6, paddingLeft: 12, borderLeft: `3px solid ${colorEstadoRefaccion(r.estado)}`, minWidth: 0 }} data-testid={`refaccion-${r.id}`}>
          <div className="flex flex-wrap items-center justify-between" style={{ gap: 8 }}>
            <span className="font-semibold text-continental-black" style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
              {r.pieza}{r.numeroParte ? ` · No. de parte ${r.numeroParte}` : ''} · {cantidadTexto(r.cantidad)} pza(s)
            </span>
            <span className="inline-flex items-center rounded-full text-xs font-semibold text-white" data-testid={`refaccion-estado-${r.id}`} data-estado={r.estado}
              style={{ backgroundColor: colorEstadoRefaccion(r.estado), padding: '2px 10px' }}>
              {r.estadoTexto}
            </span>
          </div>
          {r.motivo && <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>Motivo: {r.motivo}</p>}
          {r.motivoRechazo && <p className="text-red-700" style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>Motivo del rechazo/cancelación: {r.motivoRechazo}</p>}
          {r.cantidadRecibida > 0 && r.cantidadRecibida < r.cantidad && (
            <p className="text-amber-800" style={{ marginBottom: 0 }}>Recibidas {cantidadTexto(r.cantidadRecibida)} de {cantidadTexto(r.cantidad)}: falta el resto.</p>
          )}
          {r.consumible && <p style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>En inventario: {r.consumible}</p>}
          <span className="text-xs text-continental-gray-1">
            {r.solicitadoPor ? `${r.solicitadoPor} · ` : ''}{formatDateTime(r.fechaSolicitud)}
            {r.fechaEstimadaLlegada ? ` · llegada estimada ${formatDate(r.fechaEstimadaLlegada)}` : ''}
            {r.estado !== 'EnInventario' && r.estado !== 'Cancelada' ? ` · ${r.diasEnEspera} día(s) en espera` : ''}
          </span>
          {r.acciones.length > 0 && (
            <div className="flex flex-wrap" style={{ gap: 6 }}>
              {boton(r, 'subirCotizacion', r.estado === 'CotizacionRechazada' ? 'Subir otra cotización' : 'Subir cotización', <Upload className="h-4 w-4 flex-shrink-0" />, 'default')}
              {boton(r, 'aceptarCotizacion', 'Aceptar (subir orden de compra)', <CheckCircle className="h-4 w-4 flex-shrink-0" />, 'success')}
              {boton(r, 'rechazarCotizacion', 'Rechazar cotización', <XCircle className="h-4 w-4 flex-shrink-0" />)}
              {boton(r, 'piezaRecibida', 'Pieza recibida (subir factura)', <PackageCheck className="h-4 w-4 flex-shrink-0" />, 'default')}
              {boton(r, 'aceptarFactura', 'Aceptar factura', <PackageCheck className="h-4 w-4 flex-shrink-0" />, 'success')}
              {boton(r, 'fechaEstimada', 'Fecha estimada', <CalendarClock className="h-4 w-4 flex-shrink-0" />, 'ghost')}
              {boton(r, 'cancelar', 'Cancelar', <Ban className="h-4 w-4 flex-shrink-0" />, 'ghost')}
            </div>
          )}
        </div>
      ))}
      {documentos.length > 0 && (
        <div className="flex flex-col" style={{ gap: 4 }} data-testid="documentos-orden">
          <p className="font-semibold text-continental-black" style={{ marginBottom: 0 }}>Documentos de la orden</p>
          {documentos.map((d) => (
            <a key={d.id} href={getFullImageUrl(d.url)} target="_blank" rel="noreferrer" className="flex items-start text-continental-blue-dark underline"
              style={{ gap: 6, overflowWrap: 'anywhere' }} data-testid={`documento-orden-${d.id}`}>
              <FileText className="h-4 w-4 flex-shrink-0" style={{ marginTop: 2 }} />
              <span>
                {d.tipoTexto}{d.pieza ? ` (${d.pieza})` : ''}: {d.nombreArchivo}
                <span className="text-continental-gray-1"> · {d.subidoPor ? `${d.subidoPor}, ` : ''}{formatDateTime(d.fecha)}</span>
              </span>
            </a>
          ))}
        </div>
      )}

      <Modal isOpen={ventana !== null} onClose={() => setVentana(null)} title={t ? TITULO[t] : ''} size={t === 'aceptarFactura' ? 'lg' : 'md'}
        description={ventana && 'r' in ventana ? `${ventana.r.pieza}${ventana.r.numeroParte ? ` · ${ventana.r.numeroParte}` : ''} · ${cantidadTexto(ventana.r.cantidad)} pza(s)` : undefined}>
        <div className="flex flex-col" style={{ gap: 12 }} data-testid="ventana-refaccion">
          {t === 'solicitar' && (
            <>
              <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>
                La orden pasa a «En espera de refacción» (deja de contar en el tope de órdenes) y se avisa al Administrador. Después sube la cotización de la pieza.
              </p>
              <Input label="Pieza *" value={pieza} maxLength={200} onChange={(e) => setPieza(e.target.value)} data-testid="refaccion-pieza" />
              <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 10 }}>
                <Input label="Número de parte" value={numeroParte} maxLength={100} onChange={(e) => setNumeroParte(e.target.value)} data-testid="refaccion-parte" />
                <Input label="Cantidad *" type="number" min={0} step="1" value={cantidad} onChange={(e) => setCantidad(e.target.value)} data-testid="refaccion-cantidad" />
              </div>
              <Textarea label="Motivo *" value={motivo} onChange={(e) => setMotivo(e.target.value)} data-testid="refaccion-motivo" />
              <Input label="Fecha estimada de llegada (opcional)" type="date" min={hoyLocal()} value={fecha} onChange={(e) => setFecha(e.target.value)} data-testid="refaccion-fecha" />
            </>
          )}
          {conArchivoVentana && (
            <>
              <p className="text-sm text-continental-gray-1" style={{ marginBottom: 0 }}>
                {t === 'cotizacion' && 'Sube la cotización de la pieza; el Administrador la revisa.'}
                {t === 'aceptarCotizacion' && 'Para aceptar la cotización sube la orden de compra; el taller espera la pieza.'}
                {t === 'piezaRecibida' && 'Sube la factura de la pieza recibida; el Administrador la acepta y da entrada a inventario.'}
                {' '}PDF, imagen, Excel, Word o XML de hasta 15 MB.
              </p>
              <label className="text-sm font-semibold text-continental-black" style={campo}>
                {t === 'cotizacion' ? 'Cotización *' : t === 'aceptarCotizacion' ? 'Orden de compra *' : 'Factura *'}
                <input type="file" accept={EXTENSIONES_DOCUMENTO.join(',')} data-testid="refaccion-archivo"
                  onChange={(e) => { setArchivo(e.target.files?.[0] ?? null); setError(''); }} style={{ maxWidth: '100%' }} />
              </label>
              {archivo && <p className="text-xs text-continental-gray-1" style={{ marginBottom: 0, overflowWrap: 'anywhere' }}>{archivo.name} · {(archivo.size / 1024 / 1024).toFixed(2)} MB</p>}
            </>
          )}
          {(t === 'rechazarCotizacion' || t === 'cancelar') && (
            <Textarea label={t === 'cancelar' ? 'Motivo de la cancelación *' : 'Motivo del rechazo *'} value={motivo}
              onChange={(e) => { setMotivo(e.target.value); setError(''); }} data-testid="refaccion-motivo-accion" />
          )}
          {t === 'fechaEstimada' && (
            <Input label="Fecha estimada de llegada" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} data-testid="refaccion-fecha-estimada"
              hint="Déjala vacía para quitarla." />
          )}
          {t === 'aceptarFactura' && (
            <>
              <div className="flex flex-wrap" style={{ gap: 16 }}>
                <label className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0 }}>
                  <input type="radio" checked={modo === 'existente'} onChange={() => { setModo('existente'); setError(''); }} style={{ width: 16, height: 16, minHeight: 0, padding: 0 }} data-testid="factura-existente" />
                  Artículo del inventario
                </label>
                <label className="text-sm" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 0 }}>
                  <input type="radio" checked={modo === 'nuevo'} onChange={() => { setModo('nuevo'); setError(''); }} style={{ width: 16, height: 16, minHeight: 0, padding: 0 }} data-testid="factura-nuevo" />
                  Dar de alta un artículo nuevo
                </label>
              </div>
              {modo === 'existente' ? (
                <div className="flex flex-col" style={{ gap: 8 }}>
                  <Input label="Buscar en el inventario" value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Código o nombre" data-testid="factura-buscar" />
                  <div className="flex flex-col overflow-y-auto rounded-lg border border-continental-gray-3" style={{ maxHeight: 220 }} data-testid="factura-articulos">
                    {buscando && <span className="flex items-center text-continental-gray-1" style={{ gap: 6, padding: 8 }}><Loader2 className="h-4 w-4 animate-spin" /> Buscando...</span>}
                    {!buscando && articulos.length === 0 && <span className="text-continental-gray-1" style={{ padding: 8 }}>Sin artículos; da de alta uno nuevo.</span>}
                    {articulos.map((a) => (
                      <label key={a.id} className="flex items-start text-sm" data-testid={`factura-articulo-${a.id}`}
                        style={{ gap: 8, padding: '6px 8px', marginBottom: 0, backgroundColor: consumibleId === a.id ? '#fff6e0' : undefined, borderBottom: '1px solid #eee' }}>
                        <input type="radio" name="articulo-factura" checked={consumibleId === a.id} onChange={() => { setConsumibleId(a.id); setError(''); }}
                          style={{ width: 16, height: 16, minHeight: 0, padding: 0, marginTop: 2 }} />
                        <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
                          <strong>{a.codigo}</strong> {a.nombre}
                          <span className="text-xs text-continental-gray-1"> · existencia {a.stockActual} {a.unidad ?? ''}{a.propietario ? ` · ${a.propietario}` : ''}{a.destino ? ` · ${a.destino === 'Electrico' ? 'Eléctricos' : a.destino}` : ''}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 10 }}>
                  <div className="sm:col-span-2">
                    <Input label="Nombre del artículo *" value={nuevoNombre} maxLength={150} onChange={(e) => setNuevoNombre(e.target.value)} data-testid="factura-nombre" />
                  </div>
                  <Input label="Código (opcional)" value={nuevoCodigo} maxLength={50} onChange={(e) => setNuevoCodigo(e.target.value)} data-testid="factura-codigo"
                    hint="Vacío = se genera REF-folio-pieza" />
                  <Input label="Unidad" value={nuevaUnidad} maxLength={20} onChange={(e) => setNuevaUnidad(e.target.value)} data-testid="factura-unidad" />
                  <p className="text-xs text-continental-gray-1 sm:col-span-2" style={{ marginBottom: 0 }}>
                    Se registra con destino «Eléctricos» y como propiedad de {info.empresa ?? 'la empresa de la orden'}.
                  </p>
                </div>
              )}
              <label className="text-sm" style={campo}>
                Cantidad que entra a inventario *
                <input type="number" min={0} step="1" value={cantidad} onChange={(e) => setCantidad(e.target.value)} style={control} data-testid="factura-cantidad" />
                <span className="text-xs text-continental-gray-1">
                  Faltan {cantidadTexto(pendienteFactura)} de la solicitud. Si entra menos, la refacción espera el resto; la pieza queda reservada para esta orden.
                </span>
              </label>
            </>
          )}
          {error && <p className="text-sm font-medium text-red-600" style={{ marginBottom: 0 }} data-testid="error-refaccion">{error}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={procesando}>Volver</Button>
          <Button onClick={() => void confirmar()} disabled={procesando} className={largo} style={anchoMax} data-testid="confirmar-refaccion"
            variant={t === 'rechazarCotizacion' || t === 'cancelar' ? 'destructive' : t === 'aceptarCotizacion' || t === 'aceptarFactura' ? 'success' : 'default'}>
            {procesando && <Loader2 className="h-4 w-4 animate-spin" />}
            {t === 'solicitar' ? 'Solicitar' : t === 'cotizacion' ? 'Subir cotización' : t === 'aceptarCotizacion' ? 'Aceptar cotización'
              : t === 'rechazarCotizacion' ? 'Rechazar' : t === 'piezaRecibida' ? 'Registrar pieza recibida' : t === 'aceptarFactura' ? 'Aceptar factura'
                : t === 'cancelar' ? 'Cancelar refacción' : 'Guardar'}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}
