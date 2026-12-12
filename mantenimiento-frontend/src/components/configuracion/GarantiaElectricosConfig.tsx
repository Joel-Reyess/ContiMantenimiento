import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Button, Card, Input, useToast } from '@/components/ui';
import { electricosService } from '@/services/electricosService';

/**
 * Configuración: días de garantía de las reparaciones de equipos eléctricos (EQE-32). Si el equipo vuelve a fallar
 * dentro del plazo, el Administrador marca la cobertura y reingresa como correctivo «reparado o cubierto por la empresa».
 */
export function GarantiaElectricosConfig() {
  const toast = useToast();
  const [dias, setDias] = useState('');
  const [error, setError] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    void electricosService.config().then((r) => {
      if (r.success && r.data) setDias(String(r.data.diasGarantia));
      else setError(r.message || 'No se pudo leer la configuración');
    });
  }, []);

  const guardar = async () => {
    const d = Number(dias);
    if (!dias.trim() || !Number.isInteger(d) || d < 0 || d > 3650) {
      setError('Escribe un número entero de días entre 0 y 3650.');
      return;
    }
    setError('');
    setGuardando(true);
    try {
      const res = await electricosService.guardarConfig({ diasGarantia: d });
      if (res.success) toast.exito(res.message || 'Días de garantía actualizados');
      else setError(res.message || 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Card className="space-y-4 p-6" data-testid="config-garantia-electricos">
      <div className="flex items-center gap-2">
        <ShieldCheck className="h-5 w-5 text-continental-yellow" />
        <h2 className="text-xl font-semibold text-continental-black">Garantía de reparaciones (equipos eléctricos)</h2>
      </div>
      <p className="text-sm text-continental-gray-1">
        Si un equipo vuelve a fallar dentro de este plazo después de su entrega, el Administrador puede marcar la cobertura y el
        equipo reingresa como correctivo con la observación «reparado o cubierto por la empresa».
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Días de garantía" type="number" min={0} max={3650} step={1} value={dias}
          onChange={(e) => { setDias(e.target.value); setError(''); }} data-testid="dias-garantia" />
      </div>
      {error && <p className="text-sm font-medium text-red-600">{error}</p>}
      <Button onClick={() => void guardar()} disabled={guardando} data-testid="guardar-garantia">{guardando ? 'Guardando...' : 'Guardar días de garantía'}</Button>
    </Card>
  );
}
