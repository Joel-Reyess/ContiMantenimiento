import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle,
  Download,
  Gauge,
  History,
  Loader2,
  MapPin,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCcw,
  Send,
  Trash2,
  Wallet,
  XCircle,
  Zap
} from 'lucide-react';
import { Alert, AlertDescription, Button, Card, Input, LoadingCard, Modal, ModalFooter, SearchInput, Select, Textarea, useConfirm, useToast } from '@/components/ui';
import { ReportFailureModal } from '@/components/tecnico';
import { ExcelCatalogoBotones } from '@/components/excel/ExcelCatalogoBotones';
import { excelService } from '@/services/excelService';
import { catalogosService, type TipoVehiculoItem } from '@/services/catalogosService';
import { vehiculosService } from '@/services/vehiculosService';
import type { Area, TipoVehiculo } from '@/interfaces';
import { useAuth } from '@/contexts/AuthContext';
import { useActualizacion } from '@/hooks/useActualizacion';
import {
  COLOR_PREVENTIVO,
  colorEstadoEquipo,
  colorEstadoOrden,
  electricosService,
  fechaDia,
  horas,
  moneda,
  refrescarPendientes,
  type EquipoElectrico,
  type EquiposElectricos,
  type SeleccionResultado,
  type SolicitudPreventivo,
  type TipoSolicitudPreventivo
} from '@/services/electricosService';

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function Distintivo({ color, texto, testid }: { color: string; texto: string; testid?: string }) {
  return (
    <span className="inline-flex items-center rounded-full text-xs font-semibold text-white" style={{ backgroundColor: color, padding: '2px 10px' }} data-testid={testid}>
      {texto}
    </span>
  );
}

function diasTexto(e: EquipoElectrico): string {
  if (e.estadoPreventivo === 'En proceso') return 'en proceso';
  if (e.diasParaVencer === undefined || e.diasParaVencer === null) return '';
  if (e.diasParaVencer < 0) return `vencido hace ${-e.diasParaVencer} día(s)`;
  if (e.diasParaVencer === 0) return 'vence hoy';
  return `en ${e.diasParaVencer} día(s)`;
}

const nombreEquipo = (e?: EquipoElectrico | null) => (e ? e.numeroEconomico || e.codigo : '');
const textoSolicitud = (t: TipoSolicitudPreventivo) => (t === 'Anticipado' ? 'preventivo anticipado' : 'preventivo adicional');

/** Qué solicitud puede pedir el taller: adicional si ya tuvo preventivo este mes; anticipado si está programado */
function solicitudPosible(e: EquipoElectrico): TipoSolicitudPreventivo | null {
  if (!e.acciones.includes('solicitarPreventivo')) return null;
  if (e.preventivoEnElMes) return 'Adicional';
  if (e.estadoPreventivo === 'Programado') return 'Anticipado';
  return null;
}

type Ventana =
  | null
  | { tipo: 'preventivo' | 'fecha' | 'solicitud'; equipo: EquipoElectrico }
  | { tipo: 'grupo-area' | 'grupo-fecha' }
  | { tipo: 'equipo'; equipo?: EquipoElectrico };

interface EquipoForm {
  codigo: string;
  tipoId: string;
  numeroEconomico: string;
  marca: string;
  modelo: string;
  numeroSerie: string;
  areaId: string;
}

const EQUIPO_VACIO: EquipoForm = { codigo: '', tipoId: '', numeroEconomico: '', marca: '', modelo: '', numeroSerie: '', areaId: '' };

/**
 * Módulo «Vehículos Eléctricos» (montacargas, tuggers y traspaletas; versión 2, EQE-22): estado operativo con su
 * subestado (incluye «En espera de refacción»), orden abierta, preventivo (Programado, Pendiente, En proceso, Vencido),
 * solicitudes de preventivo anticipado / adicional (EQE-28) y, para el Administrador, selección múltiple para cambiar
 * área, ajustar la fecha del preventivo o eliminar. La cuota por equipo y el saldo del área solo los ven el
 * Administrador y el Encargado del taller. El Líder y el Operador ven solo su área; el Operador solo consulta.
 */
export function EquiposElectricosPage() {
  const toast = useToast();
  const { confirmar, pedirTexto } = useConfirm();
  const navigate = useNavigate();
  const { hasRole } = useAuth();
  const [datos, setDatos] = useState<EquiposElectricos | null>(null);
  const [error, setError] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [filtroTipo, setFiltroTipo] = useState('');
  const [filtroArea, setFiltroArea] = useState('');
  const [filtroEstado, setFiltroEstado] = useState('');
  const [filtroPreventivo, setFiltroPreventivo] = useState('');
  const [ventana, setVentana] = useState<Ventana>(null);
  const [horometro, setHorometro] = useState('');
  const [fecha, setFecha] = useState('');
  const [areaGrupo, setAreaGrupo] = useState('');
  const [tipoSolicitud, setTipoSolicitud] = useState<TipoSolicitudPreventivo>('Anticipado');
  const [motivoSolicitud, setMotivoSolicitud] = useState('');
  const [equipoForm, setEquipoForm] = useState<EquipoForm>(EQUIPO_VACIO);
  const [bajandoPlantilla, setBajandoPlantilla] = useState(false);
  const [errorVentana, setErrorVentana] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [reportar, setReportar] = useState<EquipoElectrico | null>(null);
  const [seleccion, setSeleccion] = useState<Set<number>>(new Set());
  const [resultadoGrupo, setResultadoGrupo] = useState<{ titulo: string; r: SeleccionResultado } | null>(null);
  const [solicitudes, setSolicitudes] = useState<SolicitudPreventivo[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [tiposElectricos, setTiposElectricos] = useState<TipoVehiculoItem[]>([]);

  const esAdmin = hasRole(['Administrador', 'SuperUsuario']);

  const aplicar = useCallback((r: Awaited<ReturnType<typeof electricosService.listar>>) => {
    if (r.success && r.data) {
      setDatos(r.data);
      setError('');
      // La selección se queda solo con los equipos que siguen en la lista
      setSeleccion((s) => new Set([...s].filter((id) => r.data!.equipos.some((e) => e.vehiculoId === id))));
    } else setError(r.message || 'No se pudieron cargar los equipos eléctricos');
  }, []);
  const cargarSolicitudes = useCallback(async () => {
    if (!esAdmin) return;
    const r = await electricosService.solicitudes(true);
    setSolicitudes(r.success && r.data ? r.data : []);
  }, [esAdmin]);
  const cargar = useCallback(async () => {
    aplicar(await electricosService.listar());
    await cargarSolicitudes();
  }, [aplicar, cargarSolicitudes]);

  useEffect(() => {
    let vigente = true;
    void electricosService.listar().then((r) => { if (vigente) aplicar(r); });
    void cargarSolicitudes();
    if (esAdmin) {
      void catalogosService.getAreas().then((r) => { if (vigente && r.success && r.data) setAreas(r.data.filter((a) => a.activa !== false)); });
      void catalogosService.getTiposVehiculo().then((r) => {
        if (vigente && r.success && r.data) setTiposElectricos(r.data.filter((t) => t.flujoMantenimiento === 'Electrico'));
      });
    }
    return () => { vigente = false; };
  }, [aplicar, cargarSolicitudes, esAdmin]);
  useActualizacion(cargar);

  const tipos = useMemo(() => [...new Set((datos?.equipos ?? []).map((e) => e.tipo).filter(Boolean) as string[])].sort(), [datos]);
  const areasLista = useMemo(() => [...new Set((datos?.equipos ?? []).map((e) => e.area).filter(Boolean) as string[])].sort(), [datos]);

  const visibles = useMemo(() => {
    const q = sinAcentos(busqueda.trim());
    return (datos?.equipos ?? []).filter((e) => {
      if (filtroTipo && e.tipo !== filtroTipo) return false;
      if (filtroArea && (filtroArea === '-' ? !!e.area : e.area !== filtroArea)) return false;
      if (filtroEstado && e.estadoEquipo !== filtroEstado) return false;
      if (filtroPreventivo && e.estadoPreventivo !== filtroPreventivo) return false;
      if (!q) return true;
      return [e.codigo, e.numeroEconomico, e.tipo, e.area, e.marca, e.modelo, e.numeroSerie, e.ordenFolio]
        .some((x) => x && sinAcentos(x).includes(q));
    });
  }, [datos, busqueda, filtroTipo, filtroArea, filtroEstado, filtroPreventivo]);

  if (error && !datos) return <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!datos) return <LoadingCard message="Cargando vehículos eléctricos..." />;

  const abrir = (tipo: 'preventivo' | 'fecha' | 'solicitud', equipo: EquipoElectrico) => {
    setVentana({ tipo, equipo });
    setErrorVentana('');
    setHorometro('');
    setMotivoSolicitud('');
    setTipoSolicitud(solicitudPosible(equipo) ?? 'Anticipado');
    setFecha(equipo.proximoPreventivo ? equipo.proximoPreventivo.slice(0, 10) : '');
  };

  const abrirGrupo = (tipo: 'grupo-area' | 'grupo-fecha') => {
    setVentana({ tipo });
    setErrorVentana('');
    setAreaGrupo('');
    setFecha('');
  };

  const abrirEquipo = (equipo?: EquipoElectrico) => {
    setVentana({ tipo: 'equipo', equipo });
    setErrorVentana('');
    setEquipoForm(equipo
      ? {
          codigo: equipo.codigo, tipoId: String(equipo.tipoId), numeroEconomico: equipo.numeroEconomico || '', marca: equipo.marca || '',
          modelo: equipo.modelo || '', numeroSerie: equipo.numeroSerie || '', areaId: equipo.areaId ? String(equipo.areaId) : ''
        }
      : { ...EQUIPO_VACIO, tipoId: tiposElectricos.length === 1 ? String(tiposElectricos[0].id) : '' });
  };

  const descargarPlantilla = async () => {
    setBajandoPlantilla(true);
    try {
      await excelService.descargarPlantilla('equipos-electricos');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo descargar la plantilla');
    } finally {
      setBajandoPlantilla(false);
    }
  };

  const ejecutar = async (accion: () => Promise<boolean>) => {
    setGuardando(true);
    setErrorVentana('');
    try {
      if (await accion()) {
        setVentana(null);
        refrescarPendientes();
      }
    } finally {
      setGuardando(false);
    }
  };

  const iniciarPreventivo = () => ejecutar(async () => {
    if (!ventana || !('equipo' in ventana) || !ventana.equipo) return false;
    const h = Number(horometro);
    if (!horometro.trim() || !Number.isFinite(h) || h <= 0) { setErrorVentana('Captura el horómetro actual del equipo.'); return false; }
    const r = await electricosService.iniciarPreventivo(ventana.equipo.vehiculoId, h);
    if (!r.success || !r.data) { setErrorVentana(r.message || 'No se pudo iniciar el preventivo'); return false; }
    toast.exito(r.data.mensaje || r.message || 'Preventivo iniciado');
    if (r.data.ordenId) navigate(`/ordenes/${r.data.ordenId}`);
    else await cargar();
    return true;
  });

  const ajustarFecha = () => ejecutar(async () => {
    if (!ventana || !('equipo' in ventana) || !ventana.equipo) return false;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { setErrorVentana('Elige la fecha del próximo preventivo.'); return false; }
    const r = await electricosService.ajustarProximo(ventana.equipo.vehiculoId, fecha);
    if (!r.success) { setErrorVentana(r.message || 'No se pudo ajustar la fecha'); return false; }
    toast.exito(r.message || 'Fecha actualizada');
    await cargar();
    return true;
  });

  const solicitar = () => ejecutar(async () => {
    if (!ventana || !('equipo' in ventana) || !ventana.equipo) return false;
    if (!motivoSolicitud.trim()) { setErrorVentana('Escribe el motivo de la solicitud.'); return false; }
    const h = horometro.trim() ? Number(horometro) : undefined;
    if (h !== undefined && (!Number.isFinite(h) || h < 0)) { setErrorVentana('El horómetro no es válido.'); return false; }
    const r = await electricosService.solicitarPreventivo(ventana.equipo.vehiculoId, tipoSolicitud, motivoSolicitud.trim(), h);
    if (!r.success) { setErrorVentana(r.message || 'No se pudo enviar la solicitud'); return false; }
    toast.exito(r.message || 'Solicitud enviada al Administrador');
    await cargar();
    return true;
  });

  const resolver = async (s: { id: number; tipo: TipoSolicitudPreventivo; equipo?: string }, autorizar: boolean) => {
    let motivo: string | null = null;
    if (!autorizar) {
      motivo = await pedirTexto({
        titulo: `No autorizar el ${textoSolicitud(s.tipo)}`,
        mensaje: s.equipo ? `Equipo ${s.equipo}. El técnico recibe el motivo.` : 'El técnico recibe el motivo.',
        etiqueta: 'Motivo',
        requerido: true,
        textoConfirmar: 'No autorizar',
        tono: 'advertencia'
      });
      if (motivo === null) return;
    }
    const r = autorizar ? await electricosService.autorizarSolicitud(s.id) : await electricosService.rechazarSolicitud(s.id, motivo ?? '');
    if (r.success) {
      toast.exito(r.message || (autorizar ? 'Preventivo autorizado' : 'Solicitud no autorizada'));
      refrescarPendientes();
    } else toast.error(r.message || 'No se pudo resolver la solicitud');
    await cargar();
  };

  const idsSeleccion = [...seleccion];
  const grupoArea = () => ejecutar(async () => {
    if (!areaGrupo) { setErrorVentana('Elige el área.'); return false; }
    const r = await electricosService.cambiarArea(idsSeleccion, Number(areaGrupo));
    if (!r.success || !r.data) { setErrorVentana(r.message || 'No se pudo cambiar el área'); return false; }
    toast.exito(r.message || 'Área actualizada');
    setSeleccion(new Set());
    await cargar();
    return true;
  });
  const grupoFecha = () => ejecutar(async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) { setErrorVentana('Elige la fecha del próximo preventivo.'); return false; }
    const r = await electricosService.ajustarFechas(idsSeleccion, fecha);
    if (!r.success || !r.data) { setErrorVentana(r.message || 'No se pudo ajustar la fecha'); return false; }
    toast.exito(r.message || 'Fecha actualizada');
    setSeleccion(new Set());
    await cargar();
    return true;
  });
  const grupoEliminar = async () => {
    const n = idsSeleccion.length;
    const ok = await confirmar({
      titulo: `Eliminar ${n} equipo(s)`,
      mensaje: 'Los equipos con una orden abierta no se eliminan. Los que tienen historial se dan de baja y conservan su nombre y folio en sus órdenes de trabajo y de pago; los demás se borran.',
      textoConfirmar: 'Eliminar',
      tono: 'peligro'
    });
    if (!ok) return;
    setGuardando(true);
    try {
      const r = await electricosService.eliminarEquipos(idsSeleccion);
      if (!r.success || !r.data) {
        toast.error(r.message || 'No se pudieron eliminar los equipos');
        return;
      }
      if (r.data.omitidos.length > 0) setResultadoGrupo({ titulo: 'Eliminar equipos', r: r.data });
      else toast.exito(r.message || 'Equipos eliminados');
      setSeleccion(new Set());
      await cargar();
    } finally {
      setGuardando(false);
    }
  };

  const guardarEquipo = () => ejecutar(async () => {
    if (!ventana || ventana.tipo !== 'equipo') return false;
    const f = equipoForm;
    const nuevo = !ventana.equipo;
    if (nuevo && !f.codigo.trim()) { setErrorVentana('Escribe el código del equipo.'); return false; }
    if (nuevo && !f.tipoId) { setErrorVentana('Elige el tipo de equipo.'); return false; }
    if (!f.numeroEconomico.trim()) { setErrorVentana('Escribe el número económico.'); return false; }
    if (!f.modelo.trim() || !f.numeroSerie.trim()) { setErrorVentana('Escribe el modelo y el número de serie.'); return false; }
    if (!f.areaId) { setErrorVentana('El área es obligatoria en cada equipo eléctrico.'); return false; }
    const comunes = {
      numeroEconomico: f.numeroEconomico.trim(),
      marca: f.marca.trim() || undefined,
      modelo: f.modelo.trim(),
      numeroSerie: f.numeroSerie.trim(),
      areaId: Number(f.areaId)
    };
    const r = nuevo
      ? await vehiculosService.create({ codigo: f.codigo.trim(), tipo: Number(f.tipoId) as TipoVehiculo, ...comunes })
      : await vehiculosService.update(ventana.equipo!.vehiculoId, comunes);
    if (!r.success) { setErrorVentana(r.message || 'No se pudo guardar el equipo'); return false; }
    toast.exito(nuevo ? `Equipo ${f.numeroEconomico.trim()} agregado` : 'Equipo actualizado');
    await cargar();
    return true;
  });

  const soloLectura = !hasRole(['Administrador', 'Lider', 'Tecnico']);
  // El horómetro solo lo ven el técnico y el Administrador (el servidor no lo manda a los demás)
  const verHorometro = hasRole(['Administrador', 'SuperUsuario', 'Supervisor', 'Tecnico']);
  const verMontos = !!datos.verMontos;
  const tope = datos.capacidad > 0 ? datos.activas / datos.capacidad : 0;
  const colorTope = datos.activas >= datos.capacidad ? '#ff2d37' : tope >= 0.7 ? '#e6a700' : '#2db928';
  const fuera = datos.equipos.filter((e) => e.estadoEquipo !== 'Operativo').length;
  const vencidos = datos.equipos.filter((e) => e.estadoPreventivo === 'Vencido').length;
  const pendientes = datos.equipos.filter((e) => e.estadoPreventivo === 'Pendiente').length;
  const todosVisiblesSeleccionados = visibles.length > 0 && visibles.every((e) => seleccion.has(e.vehiculoId));
  const alternar = (id: number) => setSeleccion((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const equipoVentana = ventana && 'equipo' in ventana ? ventana.equipo : undefined;

  return (
    <div className="dashboard-wrapper flex flex-col gap-4" data-testid="pagina-equipos-electricos">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-continental-gray-1">Montacargas, tuggers y traspaletas</p>
          <h1 className="text-3xl font-semibold text-continental-black">Vehículos Eléctricos</h1>
          <p className="text-continental-gray-1">
            Estado de cada equipo y su mantenimiento preventivo (cada {datos.equipos[0]?.periodicidadDias ?? 30} días; por horas de uso con autorización del Administrador).
          </p>
        </div>
        <div className="flex flex-wrap items-center" style={{ gap: 8 }} data-testid="botones-equipos">
          <Button variant="outline" onClick={() => void cargar()} className="flex items-center gap-2">
            <RefreshCcw className="h-4 w-4" /> Actualizar
          </Button>
          {esAdmin && (
            <>
              <Button onClick={() => abrirEquipo()} className="flex items-center gap-2" data-testid="agregar-equipo">
                <Plus className="h-4 w-4" /> Agregar equipo
              </Button>
              <Button variant="outline" onClick={() => void descargarPlantilla()} disabled={bajandoPlantilla} className="flex items-center gap-2" data-testid="plantilla-equipos-electricos">
                {bajandoPlantilla ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Plantilla
              </Button>
              <ExcelCatalogoBotones entidad="equipos-electricos" titulo="equipos eléctricos" onImportado={() => void cargar()} />
            </>
          )}
        </div>
      </div>
      {esAdmin && (
        <p className="text-xs text-continental-gray-1" style={{ marginBottom: 0 }} data-testid="nota-plantilla">
          Carga masiva con la plantilla propia de equipos eléctricos: Número económico, Modelo, Número de serie y Área obligatorios; incluye las
          columnas opcionales «Fecha del último preventivo» (para no programar todos los equipos el mismo día) y «Horómetro» (lectura inicial, informativa).
        </p>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4" style={{ gap: 12 }} data-testid="resumen-electricos">
        <Card style={{ padding: 14 }}>
          <p className="text-xs uppercase text-continental-gray-1">Equipos</p>
          <p className="text-2xl font-semibold text-continental-black">{datos.equipos.length}</p>
        </Card>
        <Card style={{ padding: 14 }}>
          <p className="text-xs uppercase text-continental-gray-1">Fuera de servicio</p>
          <p className="text-2xl font-semibold" style={{ color: fuera > 0 ? '#ff2d37' : undefined }}>{fuera}</p>
        </Card>
        <Card style={{ padding: 14 }}>
          <p className="text-xs uppercase text-continental-gray-1">Preventivos vencidos / pendientes</p>
          <p className="text-2xl font-semibold"><span style={{ color: COLOR_PREVENTIVO.Vencido }}>{vencidos}</span> / <span style={{ color: COLOR_PREVENTIVO.Pendiente }}>{pendientes}</span></p>
        </Card>
        <Card style={{ padding: 14 }} data-testid="tope-proveedor">
          <p className="text-xs uppercase text-continental-gray-1">{datos.proveedor ? `Órdenes activas · ${datos.proveedor}` : 'Proveedor eléctrico'}</p>
          {datos.proveedor ? (
            <p className="flex items-center text-2xl font-semibold" style={{ gap: 8 }}>
              <span aria-hidden className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: colorTope }} />
              {datos.activas} de {datos.capacidad}
            </p>
          ) : (
            <p className="text-sm font-medium" style={{ color: '#9a6700' }}>Sin proveedor configurado (Empresas Proveedoras)</p>
          )}
        </Card>
      </div>

      {/* EQE-28: solicitudes de preventivo anticipado / adicional por autorizar (Administrador) */}
      {esAdmin && solicitudes.length > 0 && (
        <Card className="flex flex-col border border-amber-300 bg-amber-50/60" style={{ padding: 14, gap: 10 }} data-testid="solicitudes-pendientes">
          <p className="flex items-center font-semibold text-continental-black" style={{ gap: 8 }}>
            <Send className="h-4 w-4" /> Solicitudes de preventivo por autorizar ({solicitudes.length})
          </p>
          {solicitudes.map((s) => (
            <div key={s.id} className="flex flex-wrap items-start rounded-lg border border-amber-200 bg-white" style={{ gap: 10, padding: 10 }} data-testid={`solicitud-${s.id}`}>
              <div className="min-w-0" style={{ flex: '1 1 16rem' }}>
                <p className="text-sm font-semibold text-continental-black">
                  {s.tipo === 'Anticipado' ? 'Preventivo anticipado' : 'Segundo preventivo del mes'} · {s.equipo}{s.area ? ` · ${s.area}` : ''}
                </p>
                <p className="text-sm text-continental-gray-1" style={{ overflowWrap: 'anywhere' }}>
                  {s.motivo}{s.horometro !== undefined && s.horometro !== null ? ` · horómetro ${horas(s.horometro)}` : ''}
                </p>
                <p className="text-xs text-continental-gray-2">{s.solicitadoPor} · {new Date(s.fechaSolicitud).toLocaleString('es-MX')}</p>
              </div>
              <div className="flex flex-wrap" style={{ gap: 6, marginLeft: 'auto' }}>
                <Button size="sm" onClick={() => void resolver(s, true)} className="flex items-center gap-1" data-testid="autorizar-solicitud">
                  <CheckCircle className="h-4 w-4" /> Autorizar
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void resolver(s, false)} className="flex items-center gap-1 text-red-600" data-testid="rechazar-solicitud">
                  <XCircle className="h-4 w-4" /> No autorizar
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      <div className="grid md:grid-cols-5" style={{ gap: 12 }}>
        <SearchInput placeholder="Buscar por número económico, código, área, serie..." value={busqueda}
          onChange={(e) => setBusqueda(e.target.value)} data-testid="buscar-equipo" />
        <Select value={filtroArea} onChange={setFiltroArea} data-testid="filtro-area"
          options={[{ value: '', label: 'Todas las áreas' }, ...areasLista.map((a) => ({ value: a, label: a })), ...(datos.equipos.some((e) => !e.area) ? [{ value: '-', label: 'Sin área' }] : [])]} />
        <Select value={filtroTipo} onChange={setFiltroTipo} data-testid="filtro-tipo"
          options={[{ value: '', label: 'Todos los tipos' }, ...tipos.map((t) => ({ value: t, label: t }))]} />
        <Select value={filtroEstado} onChange={setFiltroEstado} data-testid="filtro-estado"
          options={[{ value: '', label: 'Todos los estados' }, { value: 'Operativo', label: 'Operativo' }, { value: 'Fuera de servicio', label: 'Fuera de servicio' }]} />
        <Select value={filtroPreventivo} onChange={setFiltroPreventivo} data-testid="filtro-preventivo"
          options={[{ value: '', label: 'Todos los preventivos' }, ...['Programado', 'Pendiente', 'En proceso', 'Vencido'].map((x) => ({ value: x, label: x }))]} />
      </div>

      {soloLectura && (
        <p className="text-sm text-continental-gray-1" data-testid="solo-lectura">
          Consulta de solo lectura. Si un equipo falla, avisa al Líder de tu área para que lo reporte.
        </p>
      )}

      {/* EQE-22: selección múltiple del Administrador (cambiar área, ajustar fecha del preventivo, eliminar) */}
      {esAdmin && visibles.length > 0 && (
        <div className="flex flex-wrap items-center" style={{ gap: 10 }}>
          <label className="flex items-center text-sm text-continental-gray-1" style={{ gap: 8, marginBottom: 0, fontWeight: 500 }}>
            <input type="checkbox" checked={todosVisiblesSeleccionados} data-testid="seleccionar-todos"
              onChange={() => setSeleccion((s) => {
                const n = new Set(s);
                if (todosVisiblesSeleccionados) visibles.forEach((e) => n.delete(e.vehiculoId));
                else visibles.forEach((e) => n.add(e.vehiculoId));
                return n;
              })}
              style={{ width: 18, height: 18, minHeight: 0, padding: 0 }} />
            Seleccionar los {visibles.length} visibles
          </label>
        </div>
      )}
      {esAdmin && seleccion.size > 0 && (
        <div className="sticky top-[7.5rem] z-10 flex flex-wrap items-center justify-between rounded-lg border border-continental-gray-3 bg-white shadow-md"
          style={{ gap: 8, padding: 10 }} data-testid="barra-seleccion">
          <div className="flex items-center" style={{ gap: 8 }}>
            <span className="font-semibold text-continental-black" data-testid="conteo-seleccion">{seleccion.size} seleccionado(s)</span>
            <Button variant="ghost" size="sm" onClick={() => setSeleccion(new Set())}>Quitar selección</Button>
          </div>
          <div className="flex flex-wrap" style={{ gap: 8 }}>
            <Button size="sm" variant="outline" onClick={() => abrirGrupo('grupo-area')} className="flex items-center gap-1" data-testid="grupo-area">
              <MapPin className="h-4 w-4" /> Cambiar área
            </Button>
            <Button size="sm" variant="outline" onClick={() => abrirGrupo('grupo-fecha')} className="flex items-center gap-1" data-testid="grupo-fecha">
              <CalendarClock className="h-4 w-4" /> Ajustar fecha de preventivo
            </Button>
            <Button size="sm" variant="outline" onClick={() => void grupoEliminar()} disabled={guardando}
              className="flex items-center gap-1 border-red-300 text-red-700 hover:bg-red-50" data-testid="grupo-eliminar">
              <Trash2 className="h-4 w-4" /> Eliminar
            </Button>
          </div>
        </div>
      )}

      {datos.equipos.length === 0 ? (
        <Card style={{ padding: 20 }}>
          <p className="text-sm text-continental-gray-1">
            No hay equipos eléctricos registrados. Un tipo de vehículo se vuelve eléctrico en Configuración → Tipos de vehículo (Flujo de mantenimiento).
          </p>
        </Card>
      ) : visibles.length === 0 ? (
        <p className="text-sm text-continental-gray-1">No hay equipos con esos filtros.</p>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3" style={{ gap: 16 }} data-testid="lista-equipos">
          {visibles.map((e) => {
            const posible = solicitudPosible(e);
            return (
              <Card key={e.vehiculoId} className="flex flex-col" style={{ padding: 16, gap: 10, outline: seleccion.has(e.vehiculoId) ? '2px solid #ffa500' : undefined }}
                data-testid={`equipo-${e.vehiculoId}`}>
                <div className="flex items-start justify-between" style={{ gap: 8 }}>
                  <div className="flex min-w-0 items-start" style={{ gap: 8 }}>
                    {esAdmin && (
                      <input type="checkbox" checked={seleccion.has(e.vehiculoId)} onChange={() => alternar(e.vehiculoId)}
                        aria-label={`Seleccionar ${nombreEquipo(e)}`} data-testid="seleccionar-equipo"
                        style={{ width: 18, height: 18, minHeight: 0, padding: 0, marginTop: 5, flexShrink: 0 }} />
                    )}
                    <div className="min-w-0">
                      <p className="flex items-center text-lg font-semibold text-continental-black" style={{ gap: 6 }}>
                        <Zap className="h-5 w-5 flex-shrink-0" style={{ color: '#ff8c00' }} />
                        <span className="truncate">{nombreEquipo(e)}</span>
                      </p>
                      <p className="text-xs text-continental-gray-1" style={{ overflowWrap: 'anywhere' }}>
                        {e.tipo} · {e.codigo} · {e.area ? e.area : <span style={{ color: '#c0161f', fontWeight: 600 }}>sin área</span>}
                      </p>
                      {(e.marca || e.modelo || e.numeroSerie) && (
                        <p className="text-xs text-continental-gray-1" style={{ overflowWrap: 'anywhere' }}>{[e.marca, e.modelo, e.numeroSerie && `S/N ${e.numeroSerie}`].filter(Boolean).join(' · ')}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-col items-end" style={{ gap: 4 }}>
                    <Distintivo color={colorEstadoEquipo(e.estadoEquipo, e.subestadoEquipo)} texto={e.estadoEquipo} testid="estado-equipo" />
                    {e.subestadoEquipo && <span className="text-right text-xs font-medium text-continental-gray-1" data-testid="subestado-equipo">{e.subestadoEquipo}</span>}
                  </div>
                </div>

                {e.ordenId && (
                  <div className="flex flex-wrap items-center text-sm" style={{ gap: 6 }}>
                    <span data-testid="orden-abierta">
                      Orden {e.ordenTipo === 'Preventivo' ? 'preventiva' : 'correctiva'}:{' '}
                      <Link to={`/ordenes/${e.ordenId}`} className="font-semibold text-continental-blue-dark underline">{e.ordenFolio}</Link>
                    </span>
                    {e.estadoOrden && <Distintivo color={colorEstadoOrden(e.estadoOrden)} texto={e.estadoOrden} testid="estado-orden" />}
                  </div>
                )}

                <div className="rounded-lg border border-continental-gray-3/70 text-sm" style={{ padding: 10 }}>
                  <div className="flex flex-wrap items-center justify-between" style={{ gap: 6 }}>
                    <span className="flex items-center font-semibold text-continental-black" style={{ gap: 6 }}>
                      <CalendarClock className="h-4 w-4" /> Preventivo
                    </span>
                    <Distintivo color={COLOR_PREVENTIVO[e.estadoPreventivo] ?? '#969696'} texto={e.estadoPreventivo} testid="estado-preventivo" />
                  </div>
                  <p className="text-continental-gray-1" style={{ marginTop: 4 }} data-testid="proximo-preventivo">
                    Próximo: <strong className="text-continental-black">{fechaDia(e.proximoPreventivo)}</strong>
                    {diasTexto(e) ? ` (${diasTexto(e)})` : ''}
                  </p>
                  <p className="text-continental-gray-1">Último: {e.ultimoPreventivo ? new Date(e.ultimoPreventivo).toLocaleDateString('es-MX') : 'sin registro'}</p>
                  {e.preventivoEnElMes && (
                    <p className="text-xs font-medium" style={{ color: '#9a6700' }} data-testid="preventivo-del-mes">
                      Ya tuvo preventivo este mes: otro requiere autorización del Administrador.
                    </p>
                  )}
                  {verHorometro ? (
                    <p className="flex items-start text-continental-gray-1" style={{ gap: 6 }} data-testid="horas-equipo">
                      <Gauge className="h-4 w-4 flex-shrink-0" style={{ marginTop: 3 }} />
                      <span>
                        Horómetro: {horas(e.horometro)}
                        {e.proximoServicioHoras ? ` · próximo servicio por horas: ${horas(e.proximoServicioHoras)}` : ''}
                      </span>
                    </p>
                  ) : (
                    <p className="text-continental-gray-1" data-testid="periodicidad-equipo">
                      Cada {e.periodicidadDias} días{e.horasPreventivo ? ` o ${horas(e.horasPreventivo)} (con autorización)` : ''}
                    </p>
                  )}
                  {verMontos && (
                    <p className="flex items-start text-continental-gray-1" style={{ gap: 6 }} data-testid="montos-equipo">
                      <Wallet className="h-4 w-4 flex-shrink-0" style={{ marginTop: 3 }} />
                      {e.cuotaEquipo !== undefined && e.cuotaEquipo !== null
                        ? <span>Cuota por equipo: <strong className="text-continental-black">{moneda(e.cuotaEquipo)}</strong> · saldo del área: <strong className="text-continental-black">{moneda(e.saldoArea)}</strong></span>
                        : <span style={{ color: '#c0161f' }}>El área no tiene póliza preventiva vigente</span>}
                    </p>
                  )}
                </div>

                {e.solicitud && (
                  <div className="rounded-lg border text-sm" style={{ padding: 8, borderColor: e.solicitud.estado === 'Autorizada' ? '#2db928' : '#e6a700' }} data-testid="solicitud-equipo">
                    <p className="font-semibold text-continental-black">
                      {e.solicitud.tipo === 'Anticipado' ? 'Preventivo anticipado' : 'Preventivo adicional'}: {e.solicitud.estado === 'Autorizada' ? 'autorizado' : 'por autorizar'}
                    </p>
                    <p className="text-continental-gray-1" style={{ overflowWrap: 'anywhere' }}>{e.solicitud.motivo}</p>
                  </div>
                )}

                <div className="flex flex-wrap" style={{ gap: 8 }}>
                  {e.acciones.includes('reportar') && (
                    <Button size="sm" variant="outline" onClick={() => setReportar(e)} className="flex items-center gap-2" data-testid="reportar-falla">
                      <AlertTriangle className="h-4 w-4" /> Reportar falla
                    </Button>
                  )}
                  {e.acciones.includes('iniciarPreventivo') && (
                    <Button size="sm" onClick={() => abrir('preventivo', e)} className="flex items-center gap-2" data-testid="iniciar-preventivo">
                      <PlayCircle className="h-4 w-4" /> Iniciar preventivo
                    </Button>
                  )}
                  {posible && (
                    <Button size="sm" variant="outline" onClick={() => abrir('solicitud', e)} className="flex items-center gap-2" data-testid="solicitar-preventivo">
                      <Send className="h-4 w-4" /> Solicitar {textoSolicitud(posible)}
                    </Button>
                  )}
                  {e.acciones.includes('resolverSolicitud') && e.solicitud && (
                    <>
                      <Button size="sm" onClick={() => void resolver({ id: e.solicitud!.id, tipo: e.solicitud!.tipo, equipo: nombreEquipo(e) }, true)}
                        className="flex items-center gap-1" data-testid="autorizar-solicitud-equipo">
                        <CheckCircle className="h-4 w-4" /> Autorizar
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void resolver({ id: e.solicitud!.id, tipo: e.solicitud!.tipo, equipo: nombreEquipo(e) }, false)}
                        className="flex items-center gap-1 text-red-600" data-testid="rechazar-solicitud-equipo">
                        <XCircle className="h-4 w-4" /> No autorizar
                      </Button>
                    </>
                  )}
                  {e.acciones.includes('ajustarFecha') && (
                    <Button size="sm" variant="ghost" onClick={() => abrir('fecha', e)} className="flex items-center gap-2" data-testid="ajustar-fecha">
                      <CalendarClock className="h-4 w-4" /> Ajustar fecha
                    </Button>
                  )}
                  <Link to={`/vehiculos/${e.vehiculoId}#historial`}>
                    <Button size="sm" variant="ghost" className="flex items-center gap-2" data-testid="historial-equipo">
                      <History className="h-4 w-4" /> Historial
                    </Button>
                  </Link>
                  {esAdmin && (
                    <Button size="sm" variant="ghost" onClick={() => abrirEquipo(e)} className="flex items-center gap-2" data-testid="editar-equipo">
                      <Pencil className="h-4 w-4" /> Editar
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal isOpen={ventana?.tipo === 'preventivo'} onClose={() => setVentana(null)} size="md"
        title={`Iniciar preventivo · ${nombreEquipo(equipoVentana)}`}
        description="Al iniciarlo aceptas la orden: recoge el equipo y confirma su ingreso al taller.">
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="ventana-preventivo">
          {equipoVentana && (
            <p className="text-sm text-continental-gray-1">
              Estado: <strong>{equipoVentana.estadoPreventivo}</strong> · próximo {fechaDia(equipoVentana.proximoPreventivo)}.
              {equipoVentana.solicitud?.estado === 'Autorizada' ? ` ${equipoVentana.solicitud.tipo === 'Anticipado' ? 'Preventivo anticipado' : 'Preventivo adicional'} autorizado por el Administrador.` : ''}
              {verMontos && equipoVentana.cuotaEquipo ? ` Se cobrará la cuota del área (${moneda(equipoVentana.cuotaEquipo)}) al aprobarse.` : ''}
            </p>
          )}
          <Input label="Horómetro actual (horas) *" type="number" min={0} step="0.1" value={horometro}
            onChange={(ev) => { setHorometro(ev.target.value); setErrorVentana(''); }} data-testid="horometro-preventivo"
            hint={equipoVentana?.horometro ? `Último registrado: ${horas(equipoVentana.horometro)}` : undefined} />
          {errorVentana && <p className="text-sm font-medium text-red-600" data-testid="error-ventana">{errorVentana}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void iniciarPreventivo()} disabled={guardando} data-testid="confirmar-preventivo">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlayCircle className="h-4 w-4" />} Iniciar y aceptar
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana?.tipo === 'solicitud'} onClose={() => setVentana(null)} size="md"
        title={`Solicitar preventivo · ${nombreEquipo(equipoVentana)}`}
        description="El Administrador la autoriza o la rechaza con motivo; al autorizarla podrás iniciar el preventivo.">
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="ventana-solicitud">
          {/* El tipo lo decide el estado del equipo: adicional si ya tuvo preventivo este mes; si no, anticipado */}
          <p className="rounded-lg border border-continental-gray-3/70 text-sm text-continental-black" style={{ padding: 10 }} data-testid="tipo-solicitud">
            <strong>{tipoSolicitud === 'Anticipado' ? 'Preventivo anticipado' : 'Preventivo adicional'}</strong>
            {tipoSolicitud === 'Anticipado'
              ? ': el equipo alcanzó las horas de uso antes de la fecha programada.'
              : ': el equipo ya tuvo su preventivo este mes y necesita otro.'}
          </p>
          <Textarea label="Motivo *" value={motivoSolicitud} onChange={(ev) => { setMotivoSolicitud(ev.target.value); setErrorVentana(''); }} rows={3} data-testid="motivo-solicitud" />
          <Input label="Horómetro actual (horas)" type="number" min={0} step="0.1" value={horometro}
            onChange={(ev) => { setHorometro(ev.target.value); setErrorVentana(''); }} data-testid="horometro-solicitud"
            hint={equipoVentana?.horometro ? `Último registrado: ${horas(equipoVentana.horometro)}` : undefined} />
          {errorVentana && <p className="text-sm font-medium text-red-600" data-testid="error-ventana">{errorVentana}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void solicitar()} disabled={guardando} data-testid="enviar-solicitud">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar solicitud
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana?.tipo === 'fecha'} onClose={() => setVentana(null)} size="sm"
        title={`Próximo preventivo · ${nombreEquipo(equipoVentana)}`}
        description="El sistema la calcula sola al aprobar cada preventivo; aquí la ajusta el Administrador.">
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="ventana-fecha">
          <Input label="Fecha" type="date" value={fecha} onChange={(ev) => { setFecha(ev.target.value); setErrorVentana(''); }} data-testid="fecha-preventivo" />
          {errorVentana && <p className="text-sm font-medium text-red-600">{errorVentana}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void ajustarFecha()} disabled={guardando} data-testid="guardar-fecha">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Guardar
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana?.tipo === 'grupo-area'} onClose={() => setVentana(null)} size="sm"
        title={`Cambiar área · ${seleccion.size} equipo(s)`}
        description="Si un equipo tiene una orden abierta, su entrega la aprueban los Líderes del área nueva.">
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="ventana-grupo-area">
          <Select label="Área" value={areaGrupo} onChange={(v) => { setAreaGrupo(v); setErrorVentana(''); }} data-testid="area-grupo"
            options={[{ value: '', label: 'Elige el área' }, ...areas.map((a) => ({ value: String(a.id), label: a.nombre }))]} />
          {errorVentana && <p className="text-sm font-medium text-red-600">{errorVentana}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void grupoArea()} disabled={guardando} data-testid="guardar-grupo-area">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Cambiar área
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana?.tipo === 'grupo-fecha'} onClose={() => setVentana(null)} size="sm"
        title={`Ajustar fecha de preventivo · ${seleccion.size} equipo(s)`}
        description="Se avisa a los técnicos del proveedor y al Líder del área; queda en la bitácora.">
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="ventana-grupo-fecha">
          <Input label="Fecha del próximo preventivo" type="date" value={fecha} onChange={(ev) => { setFecha(ev.target.value); setErrorVentana(''); }} data-testid="fecha-grupo" />
          {errorVentana && <p className="text-sm font-medium text-red-600">{errorVentana}</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void grupoFecha()} disabled={guardando} data-testid="guardar-grupo-fecha">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Guardar fecha
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={ventana?.tipo === 'equipo'} onClose={() => setVentana(null)} size="md"
        title={equipoVentana ? `Editar equipo · ${nombreEquipo(equipoVentana)}` : 'Agregar equipo eléctrico'}
        description="Número económico, modelo, número de serie y área son obligatorios.">
        <div className="grid grid-cols-1 sm:grid-cols-2" style={{ gap: 10 }} data-testid="ventana-equipo">
          <Input label="Código *" value={equipoForm.codigo} disabled={!!equipoVentana} data-testid="codigo-equipo"
            onChange={(ev) => { setEquipoForm((f) => ({ ...f, codigo: ev.target.value })); setErrorVentana(''); }} />
          <Select label="Tipo *" value={equipoForm.tipoId} disabled={!!equipoVentana} data-testid="tipo-equipo"
            onChange={(v) => { setEquipoForm((f) => ({ ...f, tipoId: v })); setErrorVentana(''); }}
            options={[{ value: '', label: 'Elige el tipo' }, ...(equipoVentana && !tiposElectricos.some((t) => t.id === equipoVentana.tipoId)
              ? [{ value: String(equipoVentana.tipoId), label: equipoVentana.tipo ?? '' }] : []),
              ...tiposElectricos.map((t) => ({ value: String(t.id), label: t.nombre }))]} />
          <Input label="Número económico *" value={equipoForm.numeroEconomico} data-testid="economico-equipo"
            onChange={(ev) => { setEquipoForm((f) => ({ ...f, numeroEconomico: ev.target.value })); setErrorVentana(''); }} />
          <Select label="Área *" value={equipoForm.areaId} data-testid="area-equipo"
            onChange={(v) => { setEquipoForm((f) => ({ ...f, areaId: v })); setErrorVentana(''); }}
            options={[{ value: '', label: 'Elige el área' }, ...areas.map((a) => ({ value: String(a.id), label: a.nombre }))]} />
          <Input label="Marca" value={equipoForm.marca} onChange={(ev) => setEquipoForm((f) => ({ ...f, marca: ev.target.value }))} data-testid="marca-equipo" />
          <Input label="Modelo *" value={equipoForm.modelo} data-testid="modelo-equipo"
            onChange={(ev) => { setEquipoForm((f) => ({ ...f, modelo: ev.target.value })); setErrorVentana(''); }} />
          <Input label="Número de serie *" value={equipoForm.numeroSerie} data-testid="serie-equipo"
            onChange={(ev) => { setEquipoForm((f) => ({ ...f, numeroSerie: ev.target.value })); setErrorVentana(''); }} />
        </div>
        {errorVentana && <p className="text-sm font-medium text-red-600" style={{ marginTop: 10 }} data-testid="error-ventana">{errorVentana}</p>}
        <ModalFooter>
          <Button variant="outline" onClick={() => setVentana(null)} disabled={guardando}>Cancelar</Button>
          <Button onClick={() => void guardarEquipo()} disabled={guardando} data-testid="guardar-equipo">
            {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Guardar
          </Button>
        </ModalFooter>
      </Modal>

      <Modal isOpen={resultadoGrupo !== null} onClose={() => setResultadoGrupo(null)} size="md" title={resultadoGrupo?.titulo ?? ''}
        description={`${resultadoGrupo?.r.procesados ?? 0} equipo(s) eliminado(s).`}>
        <div className="flex flex-col" style={{ gap: 6 }} data-testid="resultado-grupo">
          <p className="text-sm font-semibold text-continental-black">No se eliminaron:</p>
          {(resultadoGrupo?.r.omitidos ?? []).map((o) => <p key={o} className="text-sm text-continental-gray-1">• {o}</p>)}
        </div>
        <ModalFooter>
          <Button onClick={() => setResultadoGrupo(null)}>Entendido</Button>
        </ModalFooter>
      </Modal>

      <ReportFailureModal
        isOpen={reportar !== null}
        onClose={() => setReportar(null)}
        initialVehiculoCodigo={reportar?.codigo ?? null}
        forceFormStep
        onSuccess={() => { setReportar(null); void cargar(); }}
      />
    </div>
  );
}
