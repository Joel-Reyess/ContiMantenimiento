/**
 * Dirección de la API (incidente del 07-dic: login desde el iPad por VPN entrando por la IP del servidor).
 *
 * El front se compila con VITE_API_URL fija (p. ej. http://slas052a:PUERTO/api). Si el sistema se abre por otra
 * dirección del mismo servidor (p. ej. http://10.220.54.72:5174) desde un equipo que no resuelve el nombre, todas
 * las llamadas a la API fallan por red ("Failed to fetch") aunque la API permita ese origen. Por eso, si la dirección
 * configurada no responde por red, se reintenta con el mismo puerto y ruta pero con el host con el que se abrió la
 * página; si esa sí responde, se usa en el resto de la sesión (también para fotos y archivos).
 *
 * Solo se reintenta cuando el navegador no obtuvo respuesta (DNS, conexión o CORS en la verificación previa), es
 * decir, cuando la petición no llegó a procesarse: no hay riesgo de duplicar una operación.
 */
import { esErrorDeRed } from '@/lib/archivos';

const CONFIGURADA = (import.meta.env.VITE_API_URL as string | undefined) || '/api';
const CLAVE = 'api-base-efectiva';

/** La misma dirección configurada con el host de la página (null si ya es el mismo host o es relativa) */
function alternativa(): string | null {
  if (!/^https?:\/\//i.test(CONFIGURADA) || typeof window === 'undefined') return null;
  try {
    const url = new URL(CONFIGURADA);
    const host = window.location.hostname;
    if (!host || url.hostname.toLowerCase() === host.toLowerCase()) return null;
    url.hostname = host;
    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** Dirección de la API que se está usando (la configurada, o la del host de la página si la configurada no respondió) */
export function apiBase(): string {
  try {
    const guardada = sessionStorage.getItem(CLAVE);
    if (guardada && guardada === alternativa()) return guardada;
  } catch {
    // sin sessionStorage: se usa la configurada
  }
  return CONFIGURADA;
}

/** Raíz del servidor de la API para archivos (/uploads/...): la dirección de la API sin /api; vacía si es relativa */
export function baseArchivos(): string {
  const base = apiBase();
  return /^https?:\/\//i.test(base) ? base.replace(/\/api\/?$/, '') : '';
}

/**
 * fetch a la API: `ruta` empieza con "/" (p. ej. "/auth/login"). Si la dirección en uso no responde por red y la
 * página se abrió por otro host, reintenta una vez con ese host y lo recuerda en la sesión.
 */
export async function fetchApi(ruta: string, init?: RequestInit): Promise<Response> {
  const actual = apiBase();
  try {
    return await fetch(`${actual}${ruta}`, init);
  } catch (error) {
    const otra = alternativa();
    if (!esErrorDeRed(error) || !otra || otra === actual) throw error;
    const respuesta = await fetch(`${otra}${ruta}`, init);
    try {
      sessionStorage.setItem(CLAVE, otra);
    } catch {
      // sin sessionStorage: se reintenta en cada petición
    }
    return respuesta;
  }
}
