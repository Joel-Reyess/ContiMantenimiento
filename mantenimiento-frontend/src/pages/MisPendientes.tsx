import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ArrowRight, ClipboardCheck, RefreshCcw } from 'lucide-react';
import { Alert, AlertDescription, Button, Card, LoadingCard, Select } from '@/components/ui';
import { useActualizacion } from '@/hooks/useActualizacion';
import { electricosService, type Pendiente, type Pendientes } from '@/services/electricosService';

const fechaCorta = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

/**
 * «Mis pendientes» (EQE-31): lo que el usuario tiene que atender en el flujo de equipos eléctricos, primero lo urgente.
 * Técnico y Encargado del taller: órdenes por avanzar, refacciones e ítems observados; Líder: entregas por aprobar;
 * Administrador: solicitudes, cotizaciones, facturas, validaciones, aprobaciones finales, entregas sin aprobar y fallas
 * «Otro». El Operador no tiene pendientes.
 */
export function MisPendientesPage() {
  const [datos, setDatos] = useState<Pendientes | null>(null);
  const [error, setError] = useState('');
  const [tipo, setTipo] = useState('');

  const cargar = useCallback(() => electricosService.pendientes().then((r) => {
    if (r.success && r.data) {
      setDatos(r.data);
      setError('');
    } else setError(r.message || 'No se pudieron cargar tus pendientes');
  }), []);

  useEffect(() => { void cargar(); }, [cargar]);
  useActualizacion(cargar);

  const titulos = useMemo(() => [...new Set((datos?.items ?? []).map((i) => i.titulo))].sort(), [datos]);
  const visibles = (datos?.items ?? []).filter((i) => !tipo || i.titulo === tipo);

  if (error && !datos) return <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>;
  if (!datos) return <LoadingCard message="Cargando tus pendientes..." />;

  const Fila = ({ p }: { p: Pendiente }) => (
    <Card className="flex flex-wrap items-start" style={{ padding: 14, gap: 12, borderLeft: `4px solid ${p.urgente ? '#ff2d37' : '#ff8c00'}` }}
      data-testid={`pendiente-${p.clave}`}>
      <div className="min-w-0" style={{ flex: '1 1 16rem' }}>
        <p className="flex flex-wrap items-center font-semibold text-continental-black" style={{ gap: 6 }}>
          {p.urgente && <AlertTriangle className="h-4 w-4 text-red-600" />}
          {p.titulo}
          {p.urgente && <span className="rounded-full bg-red-100 text-xs font-semibold text-red-700" style={{ padding: '1px 8px' }}>Urgente</span>}
        </p>
        <p className="text-sm text-continental-gray-1" style={{ overflowWrap: 'anywhere' }}>{p.mensaje}</p>
        {p.fecha && <p className="text-xs text-continental-gray-2">{fechaCorta(p.fecha)}</p>}
      </div>
      {p.url && (
        <Link to={p.url} className="flex-shrink-0" style={{ marginLeft: 'auto' }}>
          <Button size="sm" variant="outline" className="flex items-center gap-2">
            Abrir <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      )}
    </Card>
  );

  return (
    <div className="dashboard-wrapper flex flex-col gap-4" data-testid="pagina-mis-pendientes">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm uppercase tracking-[0.3em] text-continental-gray-1">Vehículos eléctricos</p>
          <h1 className="flex items-center text-3xl font-semibold text-continental-black" style={{ gap: 10 }}>
            <ClipboardCheck className="h-7 w-7" /> Mis pendientes
          </h1>
          <p className="text-continental-gray-1">
            {datos.total === 0 ? 'No tienes pendientes.' : `${datos.total} pendiente(s), ${datos.urgentes} urgente(s).`}
          </p>
        </div>
        <div className="flex flex-wrap items-center" style={{ gap: 8 }}>
          {titulos.length > 1 && (
            <Select value={tipo} onChange={setTipo} data-testid="filtro-pendientes" style={{ minWidth: 220 }}
              options={[{ value: '', label: 'Todos los pendientes' }, ...titulos.map((t) => ({ value: t, label: t }))]} />
          )}
          <Button variant="outline" onClick={() => void cargar()} className="flex items-center gap-2">
            <RefreshCcw className="h-4 w-4" /> Actualizar
          </Button>
        </div>
      </div>
      {visibles.length === 0 ? (
        <Card style={{ padding: 20 }}>
          <p className="text-sm text-continental-gray-1" data-testid="sin-pendientes">Todo al día: no hay nada que atender.</p>
        </Card>
      ) : (
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="lista-pendientes">
          {visibles.map((p) => <Fila key={p.clave} p={p} />)}
        </div>
      )}
    </div>
  );
}
