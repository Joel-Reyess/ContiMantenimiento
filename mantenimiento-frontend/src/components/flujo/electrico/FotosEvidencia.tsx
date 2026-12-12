import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ImagePlus, Loader2, RefreshCw, X } from 'lucide-react';
import { formatDateTime, getFullImageUrl } from '@/lib/utils';
import { copiaEnMemoria } from '@/lib/archivos';
import {
  EXTENSIONES_FOTO, extensionValida, MAX_BYTES_FOTO, MAX_FOTOS_POR_MOMENTO, ordenElectricaService,
  type FotoEvidencia, type MomentoFoto,
} from '@/services/ordenElectricaService';

const TEXTO_MOMENTO: Record<string, string> = { Antes: 'Antes', Despues: 'Después' };

/** Miniaturas de las fotos (se abren en otra pestaña); muestran el momento, quién la subió y cuándo */
export function Miniaturas({ fotos, testid, onQuitar }: {
  fotos: FotoEvidencia[];
  testid?: string;
  /** Solo para fotos aún no ligadas (inspección previa): quitarlas de la falla que se está capturando */
  onQuitar?: (id: number) => void;
}) {
  if (fotos.length === 0) return null;
  return (
    <div className="flex flex-wrap" style={{ gap: 8 }} data-testid={testid}>
      {fotos.map((f) => (
        <figure key={f.id} className="relative flex flex-col" style={{ width: 84, margin: 0, gap: 2 }} data-testid={`foto-${f.id}`} data-momento={f.momento}>
          <a href={getFullImageUrl(f.url)} target="_blank" rel="noreferrer" title={`${TEXTO_MOMENTO[f.momento ?? ''] ?? ''} · ${f.subidoPor ?? ''} · ${formatDateTime(f.fecha)}`}>
            <img src={getFullImageUrl(f.url)} alt={`Foto del ${(TEXTO_MOMENTO[f.momento ?? ''] ?? '').toLowerCase()}`}
              className="rounded border object-cover" style={{ width: 84, height: 64 }} loading="lazy" />
          </a>
          <figcaption className="text-continental-gray-1" style={{ fontSize: 10, lineHeight: 1.2, overflowWrap: 'anywhere' }}>
            <strong className="text-continental-black">{TEXTO_MOMENTO[f.momento ?? ''] ?? 'Foto'}</strong>
            {f.subidoPor ? ` · ${f.subidoPor}` : ''}<br />{formatDateTime(f.fecha)}
          </figcaption>
          {onQuitar && (
            <button type="button" data-icon="true" onClick={() => onQuitar(f.id)} aria-label="Quitar la foto de esta falla"
              className="absolute rounded-full bg-white text-continental-gray-1 shadow hover:text-red-600" style={{ top: -6, right: -6, padding: 2 }}>
              <X className="h-3 w-3" />
            </button>
          )}
        </figure>
      ))}
    </div>
  );
}

interface EnCola {
  clave: string;
  archivo: File;
  vista: string;
  enviando: boolean;
  error?: string;
}

/**
 * Botones para tomar o elegir fotos (cámara o galería) del antes o del después. Cada foto se lee a memoria y se sube al
 * momento; si no hay conexión se queda en la cola con «Reintentar» (y se reintenta sola al volver la conexión), sin
 * perder la foto elegida. Máximo 3 fotos por momento.
 */
export function SubirFoto({ ordenId, momento, fallaId, resultadoId, actuales, onSubida, disabled, etiqueta, testid }: {
  ordenId: number;
  momento: MomentoFoto;
  fallaId?: number;
  resultadoId?: number;
  /** Fotos de este momento que ya tiene la falla o actividad */
  actuales: number;
  onSubida: (foto: FotoEvidencia) => void | Promise<void>;
  disabled?: boolean;
  etiqueta?: string;
  testid: string;
}) {
  const [cola, setCola] = useState<EnCola[]>([]);
  const [error, setError] = useState('');
  // Lo último de la cola y del aviso para los reintentos (evento «online») y al desmontar
  const colaRef = useRef(cola);
  const onSubidaRef = useRef(onSubida);
  useEffect(() => { colaRef.current = cola; }, [cola]);
  useEffect(() => { onSubidaRef.current = onSubida; }, [onSubida]);
  const camara = useRef<HTMLInputElement>(null);
  const galeria = useRef<HTMLInputElement>(null);
  const restantes = MAX_FOTOS_POR_MOMENTO - actuales - cola.length;

  useEffect(() => () => colaRef.current.forEach((c) => URL.revokeObjectURL(c.vista)), []);

  const enviar = useCallback(async (item: EnCola) => {
    setCola((p) => p.map((c) => (c.clave === item.clave ? { ...c, enviando: true, error: undefined } : c)));
    const r = await ordenElectricaService.subirFoto(ordenId, item.archivo, momento, { fallaId, resultadoId });
    if (r.ok && r.foto) {
      URL.revokeObjectURL(item.vista);
      setCola((p) => p.filter((c) => c.clave !== item.clave));
      await onSubidaRef.current(r.foto);
      return;
    }
    if (r.red) {
      // Sin conexión: la foto se queda en la cola para reintentar
      setCola((p) => p.map((c) => (c.clave === item.clave ? { ...c, enviando: false, error: 'Sin conexión: la foto se reintenta al volver la red.' } : c)));
      return;
    }
    URL.revokeObjectURL(item.vista);
    setCola((p) => p.filter((c) => c.clave !== item.clave));
    setError(r.mensaje || 'No se pudo subir la foto');
  }, [ordenId, momento, fallaId, resultadoId]);

  // Al volver la conexión se reintentan las que quedaron en la cola
  useEffect(() => {
    const reintentar = () => colaRef.current.filter((c) => !c.enviando).forEach((c) => void enviar(c));
    window.addEventListener('online', reintentar);
    return () => window.removeEventListener('online', reintentar);
  }, [enviar]);

  const elegir = async (lista: FileList | null) => {
    setError('');
    const archivos = Array.from(lista ?? []);
    if (archivos.length === 0) return;
    if (archivos.length > restantes) {
      setError(restantes <= 0 ? `Ya hay ${MAX_FOTOS_POR_MOMENTO} fotos del ${momento === 'Antes' ? 'antes' : 'después'}: es el máximo.`
        : `Puedes agregar ${restantes} foto(s) más del ${momento === 'Antes' ? 'antes' : 'después'} (máximo ${MAX_FOTOS_POR_MOMENTO}).`);
      return;
    }
    for (const a of archivos) {
      if (!extensionValida(a.name, EXTENSIONES_FOTO) && !a.type.startsWith('image/')) return setError(`${a.name}: la evidencia debe ser una foto (JPG, PNG, WEBP o HEIC).`);
      if (a.size > MAX_BYTES_FOTO) return setError(`${a.name} pasa de 15 MB.`);
    }
    const nuevos: EnCola[] = [];
    for (const a of archivos) {
      try {
        const copia = await copiaEnMemoria(a);
        nuevos.push({ clave: `${Date.now()}-${Math.random()}`, archivo: copia, vista: URL.createObjectURL(copia), enviando: true });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo leer la foto.');
      }
    }
    setCola((p) => [...p, ...nuevos]);
    for (const n of nuevos) await enviar(n);
  };

  const texto = etiqueta ?? (momento === 'Antes' ? 'Foto del antes' : 'Foto del después');
  const bloqueado = disabled || restantes <= 0;
  return (
    <div className="flex flex-col" style={{ gap: 6, minWidth: 0 }} data-testid={testid}>
      <div className="flex flex-wrap items-center" style={{ gap: 6 }}>
        <span className="text-xs font-semibold text-continental-black">{texto}</span>
        <button type="button" disabled={bloqueado} onClick={() => camara.current?.click()} data-testid={`${testid}-camara`}
          className="inline-flex items-center rounded-md border border-continental-gray-3 text-xs font-medium text-continental-blue-dark disabled:opacity-50"
          style={{ gap: 4, padding: '4px 8px', minHeight: 0 }}>
          <Camera className="h-4 w-4" /> Tomar foto
        </button>
        <button type="button" disabled={bloqueado} onClick={() => galeria.current?.click()} data-testid={`${testid}-galeria`}
          className="inline-flex items-center rounded-md border border-continental-gray-3 text-xs font-medium text-continental-blue-dark disabled:opacity-50"
          style={{ gap: 4, padding: '4px 8px', minHeight: 0 }}>
          <ImagePlus className="h-4 w-4" /> Galería
        </button>
        <span className="text-xs text-continental-gray-1">{actuales + cola.length} de {MAX_FOTOS_POR_MOMENTO}</span>
        <input ref={camara} type="file" accept="image/*" capture="environment" hidden data-testid={`${testid}-input-camara`}
          onChange={(e) => { void elegir(e.target.files); e.target.value = ''; }} />
        <input ref={galeria} type="file" accept="image/*,.heic,.heif" multiple hidden data-testid={`${testid}-input`}
          onChange={(e) => { void elegir(e.target.files); e.target.value = ''; }} />
      </div>
      {cola.length > 0 && (
        <div className="flex flex-wrap" style={{ gap: 8 }} data-testid={`${testid}-cola`}>
          {cola.map((c) => (
            <div key={c.clave} className="flex flex-col" style={{ width: 84, gap: 2 }}>
              <div className="relative">
                <img src={c.vista} alt="Foto por enviar" className="rounded border object-cover" style={{ width: 84, height: 64, opacity: c.enviando ? 0.6 : 1 }} />
                {c.enviando && <Loader2 className="absolute h-5 w-5 animate-spin text-continental-blue-dark" style={{ top: 22, left: 32 }} />}
              </div>
              {c.error && (
                <>
                  <span className="text-amber-800" style={{ fontSize: 10, lineHeight: 1.2 }}>{c.error}</span>
                  <div className="flex" style={{ gap: 4 }}>
                    <button type="button" onClick={() => void enviar(c)} data-testid={`${testid}-reintentar`}
                      className="inline-flex items-center text-xs font-medium text-continental-blue-dark" style={{ gap: 2, padding: 0, minHeight: 0 }}>
                      <RefreshCw className="h-3 w-3" /> Reintentar
                    </button>
                    <button type="button" data-icon="true" aria-label="Descartar la foto"
                      onClick={() => { URL.revokeObjectURL(c.vista); setCola((p) => p.filter((x) => x.clave !== c.clave)); }}
                      className="text-xs text-continental-gray-1 hover:text-red-600" style={{ padding: 0, minHeight: 0 }}>
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {error && <span className="text-xs font-medium text-red-600" data-testid={`${testid}-error`}>{error}</span>}
    </div>
  );
}
