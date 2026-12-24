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
  if (/\bno\b[^.?!]{0,30}\b(imprim\w*|descarg\w*|exporta\w*)/.test(t)) return false;
  if (/\b(que es|como funciona|para que sirve)\b[^.?!]{0,20}\bpdf\b/.test(t)) return false;
  // Con la palabra «pdf» basta (salvo negación o pregunta por lo que es). Sin ella hacen falta tres señales: salida + objeto + soporte.
  if (/\bpdf\b/.test(t)) return true;
  const objeto = /\b(viaje|itinerario|propuesta|presupuesto|plan|ruta|reserva|todo)\b/.test(t);
  if (!objeto) return false;
  const soporte = /\b(documento|archivo|fichero|papel|impres\w*|imprimir|copia|formato)\b/.test(t);
  const salida = /\b(descarg\w*|export\w*|imprim\w*|guard\w*|prepar\w*|gener\w*|cre[ae]\w*|pas[ae]\w*|mand\w*|envi\w*|haz\w*|dame|dam\w*|saca\w*|llev\w*|quiero|necesito|me\s+gustaria|puedes|podrias)\b/.test(t);
  if (/\b(imprimir|impreso|impresa|papel)\b/.test(t)) return true; // «para imprimir», «impreso»: solo se imprime un documento
  if (/\b(descarg\w*|export\w*)\b/.test(t) && /\b(mi viaje|el viaje|la propuesta|el itinerario|el presupuesto|todo el viaje)\b/.test(t)) return true;
  return salida && soporte;
}

export function respuestaPeticionPdf(): CuerpoChatOk {
  const resultados: ResultadosChat = { version: 1, vuelos: [], hoteles: [], actividades: [], documentos: [{ tipo: 'pdf' }] };
  return {
    response: 'Voy a preparar el PDF de tu viaje con tu selección actual. Los importes los verifica el servidor con los resultados de esta búsqueda; en unos segundos aparecerá aquí el botón de descarga.',
    resultados,
  };
}
