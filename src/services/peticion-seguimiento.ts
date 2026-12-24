/**
 * Peticiones explícitas en los mensajes de seguimiento del chat y datos del viaje del formulario.
 *
 * Dos problemas reales de la prueba en móvil («Me gusta el itinerario. Quiero que busques vuelos ida y vuelta desde Bogotá y
 * me ofrezcas opciones de hoteles para cada destino. También actividades para cada uno de los destinos»):
 *  1. El origen del viaje (Barcelona) solo existía como texto del primer mensaje; «desde Bogotá» (la primera ciudad de la ruta)
 *     podía tomarse como origen y el vuelo Bogotá→Bogotá se rechazaba. Ahora la web envía los datos del formulario en cada
 *     petición y el servidor los añade al mensaje, con la regla de interpretación.
 *  2. Si el modelo no ejecutaba una categoría pedida, nadie lo notaba. Ahora el servidor decide por los bloques que REALMENTE
 *     se ejecutaron (como ya hace con la búsqueda inicial) y, si falta algo, lo completa una vez o lo dice con claridad.
 * Sin dependencias del SDK ni de proveedores: se prueba tal cual.
 */

export type CategoriaPedida = 'vuelos' | 'hoteles' | 'actividades';

const VERBO_PETICION = /\b(busca\w*|b[uú]sca\w*|ofr[eé]c\w*|ofrece\w*|ens[eé]ñ\w*|muestr\w*|mu[eé]str\w*|dame|dime|quiero|necesito|a[nñ][aá]d\w*|opciones|propon\w*|encuentr\w*|consulta\w*)\b/i;
const VERBO_CAMBIO = /\b(cambi\w+|quit\w+|elimin\w+|sustitu\w+|borr\w+|elige|elegir|elijo|selecciona\w*)\b/i;
const PATRONES: Array<[CategoriaPedida, RegExp]> = [
  ['vuelos', /\b(vuelos?|billetes?\s+de\s+avi[oó]n|pasajes?)\b/i],
  ['hoteles', /\b(hotel(?:es)?|alojamientos?|hospedaje|d[oó]nde\s+(?:dormir|alojar))\b/i],
  ['actividades', /\b(actividades?|excursion(?:es)?|experiencias?|tours?|visitas?\s+guiadas?)\b/i],
];

/** Categorías que el mensaje pide explícitamente buscar. Un mensaje sin verbo de petición («cambia el hotel») no pide nada. */
export function categoriasPedidas(mensaje: string): CategoriaPedida[] {
  // Solo el texto de la persona: lo que la web añade debajo (selección actual, datos del viaje) no es una petición.
  const texto = String(mensaje ?? '').split(/\n\n\[(?:Selección actual|Datos del viaje)/)[0]!.replace(/\[[^\]]*\]/g, ' ');
  // Por frases: «Quiero cambiar el hotel de Bogotá» cambia una selección, no pide una búsqueda. Una frase sin verbo
  // («También actividades para cada destino») continúa la petición si otra frase del mensaje sí la formula.
  const todas = texto.split(/[.;!?\n]+/);
  if (!todas.some((f) => VERBO_PETICION.test(f) && !VERBO_CAMBIO.test(f))) return [];
  const frases = todas.filter((f) => !VERBO_CAMBIO.test(f));
  return PATRONES.filter(([, re]) => frases.some((f) => re.test(f))).map(([c]) => c);
}

/* ---- Datos del viaje (formulario) ---- */

export interface DatosViaje { origen: string; ida: string; vuelta: string; viajeros: string }
export type ValidacionDatosViaje = { ok: true; datos: DatosViaje | null } | { ok: false; status: 400; error: string };

const limpio = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\r\n\[\]\s]+/g, ' ').trim().slice(0, max) : '');

/** `viaje` ausente es válido (null). Si viene debe ser un objeto; los campos se limpian (sin saltos ni corchetes, longitud acotada). */
export function validarDatosViaje(bruto: unknown): ValidacionDatosViaje {
  if (bruto === undefined || bruto === null) return { ok: true, datos: null };
  if (typeof bruto !== 'object' || Array.isArray(bruto)) return { ok: false, status: 400, error: 'Datos del viaje no válidos.' };
  const b = bruto as Record<string, unknown>;
  const fecha = (v: unknown) => { const s = limpio(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };
  const datos = { origen: limpio(b.origen, 80), ida: fecha(b.ida), vuelta: fecha(b.vuelta), viajeros: limpio(b.viajeros, 3).replace(/\D/g, '') };
  return { ok: true, datos: datos.origen || datos.ida || datos.vuelta || datos.viajeros ? datos : null };
}

/** Añade al mensaje los datos del formulario y la regla para interpretar «desde <primera ciudad de la ruta>». */
export function mensajeConDatosViaje(mensaje: string, datos: DatosViaje | null): string {
  if (!datos) return mensaje;
  const partes: string[] = [];
  if (datos.origen) partes.push(`origen del viaje ${datos.origen}`);
  if (datos.ida) partes.push(`ida ${datos.ida}`);
  if (datos.vuelta) partes.push(`vuelta ${datos.vuelta}`);
  if (datos.viajeros) partes.push(`${datos.viajeros} viajero${datos.viajeros === '1' ? '' : 's'}`);
  const regla = datos.origen
    ? ` El origen de los vuelos es ${datos.origen}. Si el usuario dice «vuelos desde <ciudad>» y esa ciudad es la primera de la ruta, se refiere a volar HACIA ella: usa ${datos.origen} como origen y no pidas el origen otra vez.`
    : '';
  return `${mensaje}\n\n[Datos del viaje del formulario: ${partes.join('; ')}.${regla}]`;
}
