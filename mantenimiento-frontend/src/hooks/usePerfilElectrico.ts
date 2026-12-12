import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { electricosService, type PerfilElectrico } from '@/services/electricosService';

// Un solo pedido por usuario y sesión de la pestaña (el menú, el encabezado y las páginas lo comparten)
let cache: { userId: number; promesa: Promise<PerfilElectrico | null> } | null = null;

const pedir = (userId: number) => {
  if (!cache || cache.userId !== userId) {
    const promesa = electricosService.perfil().then((r) => (r.success && r.data ? r.data : null));
    cache = { userId, promesa };
    // Si falló, el siguiente componente lo vuelve a pedir
    void promesa.then((p) => { if (!p && cache?.promesa === promesa) cache = null; });
  }
  return cache.promesa;
};

/**
 * Perfil del usuario en el flujo eléctrico (EQE-23): técnico del proveedor eléctrico, Encargado del taller y si ve
 * montos. null mientras carga o si no se pudo leer.
 */
export function usePerfilElectrico(): PerfilElectrico | null {
  const { user } = useAuth();
  const userId = user?.id;
  const [leido, setLeido] = useState<{ userId: number; perfil: PerfilElectrico | null } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let vigente = true;
    void pedir(userId).then((perfil) => { if (vigente) setLeido({ userId, perfil }); });
    return () => { vigente = false; };
  }, [userId]);

  return userId && leido?.userId === userId ? leido.perfil : null;
}
