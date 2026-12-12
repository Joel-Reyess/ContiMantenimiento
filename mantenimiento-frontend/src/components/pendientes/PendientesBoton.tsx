import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ClipboardCheck } from 'lucide-react';
import { Button, Modal, ModalFooter } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { usePerfilElectrico } from '@/hooks/usePerfilElectrico';
import { electricosService, type Pendientes } from '@/services/electricosService';

/** Clave de sessionStorage: la ventana de lo urgente sale una vez por sesión */
const claveAvisoPendientes = (userId: number) => `pendientes-aviso-${userId}`;

/**
 * Contador de pendientes del flujo eléctrico (EQE-31) en el encabezado, con la ventana emergente de lo urgente al
 * entrar (una vez por sesión). Lo ven el Administrador, el Líder y el taller eléctrico (técnicos y Encargado); el
 * Operador no tiene pendientes.
 */
export function PendientesBoton() {
  const { user, hasRole } = useAuth();
  const perfil = usePerfilElectrico();
  const navigate = useNavigate();
  const [datos, setDatos] = useState<Pendientes | null>(null);
  const [avisoAbierto, setAvisoAbierto] = useState(false);

  const aplica = !!user && (hasRole(['SuperUsuario', 'Administrador', 'Lider']) || !!perfil?.esTecnicoElectrico || !!perfil?.esEncargado);

  const userId = user?.id;
  const cargar = useCallback(() => electricosService.pendientes().then((r) => {
    if (!r.success || !r.data) return;
    setDatos(r.data);
    // Ventana emergente al entrar: solo lo urgente y una vez por sesión
    if (userId && r.data.urgentes > 0 && !sessionStorage.getItem(claveAvisoPendientes(userId))) {
      sessionStorage.setItem(claveAvisoPendientes(userId), '1');
      setAvisoAbierto(true);
    }
  }), [userId]);

  useEffect(() => {
    if (!aplica) return;
    void cargar();
    const alVolver = () => { if (document.visibilityState === 'visible') void cargar(); };
    const intervalo = window.setInterval(alVolver, 60000);
    window.addEventListener('pendientes:refresh', cargar);
    window.addEventListener('notifications:refresh', cargar);
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      window.clearInterval(intervalo);
      window.removeEventListener('pendientes:refresh', cargar);
      window.removeEventListener('notifications:refresh', cargar);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [aplica, cargar]);

  if (!aplica) return null;
  const total = datos?.total ?? 0;
  const urgentes = (datos?.items ?? []).filter((i) => i.urgente);

  return (
    <>
      <Link to="/mis-pendientes" aria-label={`Mis pendientes (${total})`} data-testid="boton-pendientes">
        <Button
          variant="ghost"
          size="icon"
          className="relative !h-11 !w-11 rounded-full border border-continental-gray-3 bg-white text-continental-black shadow-md hover:bg-continental-gray-4"
        >
          <ClipboardCheck className="h-6 w-6 text-continental-black" strokeWidth={2.4} color="black" />
          {total > 0 && (
            <span
              className="absolute -top-1 -right-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1 text-xs font-semibold text-white"
              style={{ backgroundColor: (datos?.urgentes ?? 0) > 0 ? '#ff2d37' : '#ff8c00' }}
              data-testid="contador-pendientes"
            >
              {total > 99 ? '99+' : total}
            </span>
          )}
        </Button>
      </Link>

      <Modal isOpen={avisoAbierto} onClose={() => setAvisoAbierto(false)} size="md" title="Pendientes urgentes"
        description="Esto requiere tu atención. Todos tus pendientes están en «Mis pendientes».">
        <div className="flex flex-col" style={{ gap: 10 }} data-testid="aviso-pendientes">
          {urgentes.slice(0, 6).map((i) => (
            <button
              key={i.clave}
              type="button"
              className="flex w-full items-start rounded-lg border border-red-200 bg-red-50/70 text-left hover:bg-red-50"
              style={{ gap: 10, padding: 10 }}
              onClick={() => { setAvisoAbierto(false); if (i.url) navigate(i.url); }}
            >
              <AlertTriangle className="h-5 w-5 flex-shrink-0 text-red-600" style={{ marginTop: 2 }} />
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-continental-black">{i.titulo}</span>
                <span className="block text-sm text-continental-gray-1" style={{ overflowWrap: 'anywhere' }}>{i.mensaje}</span>
              </span>
            </button>
          ))}
          {urgentes.length > 6 && <p className="text-sm text-continental-gray-1">y {urgentes.length - 6} más.</p>}
        </div>
        <ModalFooter>
          <Button variant="outline" onClick={() => setAvisoAbierto(false)} data-testid="cerrar-aviso-pendientes">Cerrar</Button>
          <Button onClick={() => { setAvisoAbierto(false); navigate('/mis-pendientes'); }} data-testid="ver-mis-pendientes">Ver mis pendientes</Button>
        </ModalFooter>
      </Modal>
    </>
  );
}
