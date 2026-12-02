/**
 * El navegador no guarda el contenido del archivo elegido, solo una referencia al archivo del disco. Si el archivo
 * cambia después de elegirlo (lo corrigen y guardan en Excel, OneDrive lo sincroniza, lo mueven), el navegador ya no
 * lo puede leer ni enviar y la petición falla con "Failed to fetch" (net::ERR_UPLOAD_FILE_CHANGED).
 * Por eso el archivo se lee completo al validarlo y se envía esa copia; al importar se manda la misma copia validada.
 */
export const MENSAJE_ARCHIVO_CAMBIO =
  'El archivo cambió después de elegirlo (por ejemplo, lo corregiste y guardaste en Excel) o ya no está en la misma carpeta. ' +
  'Vuelve a elegirlo con "Elegir archivo" para tomar la versión nueva.';

/**
 * Mensaje cuando fetch no recibe respuesta: servidor detenido, red caída o la dirección con la que se abrió el sistema
 * (nombre o IP) no está autorizada en la API (CORS); el navegador no deja distinguir entre estos casos.
 */
export const MENSAJE_SIN_RESPUESTA =
  'No se pudo comunicar con el servidor. Revisa tu conexión e inténtalo de nuevo; si continúa, avisa al administrador del sistema ' +
  '(también pasa si la dirección con la que abriste el sistema no está autorizada en el servidor).';

/** Mensaje cuando no se pudo enviar un archivo (sin respuesta del servidor o el archivo cambió en el disco) */
export const MENSAJE_ENVIO_ARCHIVO =
  'No se pudo enviar el archivo. Si lo modificaste después de elegirlo, vuelve a elegirlo; si no, revisa tu conexión e inténtalo de nuevo.';

/** Lee el archivo elegido y regresa una copia en memoria que se puede enviar las veces que haga falta */
export async function copiaEnMemoria(archivo: File): Promise<File> {
  let datos: ArrayBuffer;
  try {
    datos = await archivo.arrayBuffer();
  } catch {
    throw new Error(MENSAJE_ARCHIVO_CAMBIO);
  }
  return new File([datos], archivo.name, { type: archivo.type, lastModified: archivo.lastModified });
}

/**
 * fetch rechaza con TypeError cuando no hubo respuesta: "Failed to fetch" (Chrome/Edge),
 * "NetworkError when attempting to fetch resource." (Firefox) o "Load failed" (Safari).
 */
export function esErrorDeRed(error: unknown): boolean {
  return error instanceof TypeError && /failed to fetch|networkerror|load failed|network request failed/i.test(error.message);
}
