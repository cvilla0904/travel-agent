/**
 * «Quiero mi viaje en PDF» pedido en el chat. Es una decisión DETERMINISTA del servidor (no depende de que el modelo lo reconozca ni
 * gasta una llamada a OpenAI): la respuesta lleva `documentos: [{ tipo: 'pdf' }]` y la web ejecuta entonces EXACTAMENTE el mismo
 * mecanismo que el botón de la propuesta final (public/pdf-viaje.js → POST /api/pdf con la selección actual → validación en servidor).
 * El servidor no puede generar el PDF por su cuenta en este turno porque la selección vive en el navegador; por eso solo lo pide.
 */
import type { CuerpoChatOk } from './chat-contrato.js';
import type { ResultadosChat } from './resultados-estructurados.js';

const sinTildes = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** La web añade al mensaje un bloque «[Selección actual del viaje en la web…]» (trip-builder.js): lo que la persona escribió es lo anterior. */
const propioDelUsuario = (m: string) => (m.split(/\n\s*\n\s*\[Selecci[oó]n actual/i)[0] ?? '').trim();

export function esPeticionPdf(mensaje: unknown): boolean {
  if (typeof mensaje !== 'string') return false;
  const propio = propioDelUsuario(mensaje);
  if (!propio || propio.length > 600) return false;
  const t = sinTildes(propio);
  if (/\b(no (quiero|necesito|hace falta|me hagas|generes|prepares)|sin)\b[^.?!]{0,30}\b(pdf|documento)\b/.test(t)) return false;
  if (/\b(que es|como funciona|para que sirve)\b[^.?!]{0,20}\bpdf\b/.test(t)) return false;
  const verbo = /\b(descarg\w*|gener\w*|prepar\w*|cre\w*|export\w*|haz\w*|dame|dam\w*|pasa\w*|quiero|necesito|me\s+gustaria|puedes|podrias|saca\w*)\b/.test(t);
  if (/\bpdf\b/.test(t)) return verbo || /\b(en|un|el|mi|tu)\s+pdf\b/.test(t);
  const objeto = /\b(documento|archivo|fichero)\b/.test(t) && /\b(todo el viaje|mi viaje|el viaje|itinerario|propuesta|presupuesto)\b/.test(t);
  const descargar = /\bdescarg\w*\b[^.?!]{0,20}\b(mi|el|todo el|tu)\s+viaje\b/.test(t);
  return (objeto && verbo) || descargar;
}

export function respuestaPeticionPdf(): CuerpoChatOk {
  const resultados: ResultadosChat = { version: 1, vuelos: [], hoteles: [], actividades: [], documentos: [{ tipo: 'pdf' }] };
  return {
    response: 'Voy a preparar el PDF de tu viaje con tu selección actual. Los importes los verifica el servidor con los resultados de esta búsqueda; en unos segundos aparecerá aquí el botón de descarga.',
    resultados,
  };
}
