/**
 * Ciudad de regreso del vuelo: la decide la PERSONA, no el modelo ni la última parada de la ruta.
 *
 * Decisión del 15-dic-2026:
 *  - «Ida y vuelta Madrid–Bogotá» ⇒ la vuelta sale de Bogotá (misma ciudad que la ida), aunque la ruta termine en otra.
 *  - Si la persona indica otra ciudad de regreso, se usa esa ciudad.
 *  - Si no ha dicho desde dónde vuelve y la ruta termina en una ciudad distinta de la primera, se le PREGUNTA antes de buscar:
 *    nunca se asume la última ciudad.
 * Puro (sin red ni SDK): lo usa la herramienta buscar_vuelos y se prueba tal cual.
 */
import { mismaCiudad } from './tramos-ruta.js';

export interface EntradaRegreso {
  destino: string;
  destinoRegreso?: string | null | undefined;
  /** El modelo afirma que la persona indicó expresamente esa ciudad de regreso. */
  indicadoPorUsuario?: boolean | null | undefined;
  /** La persona dijo expresamente que vuelve desde la MISMA ciudad a la que llega («ida y vuelta Madrid–Delhi, volveré desde Delhi»). */
  vueltaDesdeLlegadaIndicada?: boolean | null | undefined;
  /** Para redactar la pregunta (si se conoce la ruta). */
  primeraCiudad?: string | null | undefined;
  ultimaCiudad?: string | null | undefined;
}

export type EvaluacionRegreso =
  | { ok: true; tipo: 'misma_ciudad' | 'otra_ciudad'; destinoRegreso: string | undefined }
  | { ok: false; pregunta: string };

export function evaluarRegreso(e: EntradaRegreso): EvaluacionRegreso {
  const regreso = typeof e.destinoRegreso === 'string' ? e.destinoRegreso.trim() : '';
  // Sin ciudad de regreso, o la misma que la de llegada: ida y vuelta cerrada (la vuelta sale de donde llegó la ida)…
  if (!regreso || mismaCiudad(regreso, e.destino)) {
    // …salvo que la ruta multidestino termine en OTRA ciudad y la persona no haya dicho que vuelve desde la de llegada: entonces no se
    // asume ninguna de las dos (ni Delhi ni Mumbai): se pregunta antes de gastar una búsqueda (caso Madrid–India, 16-dic-2026).
    const ultima = typeof e.ultimaCiudad === 'string' ? e.ultimaCiudad.trim() : '';
    if (ultima && !mismaCiudad(ultima, e.destino) && e.vueltaDesdeLlegadaIndicada !== true && e.indicadoPorUsuario !== true) {
      return { ok: false, pregunta: preguntaRegreso(e, ultima) };
    }
    return { ok: true, tipo: 'misma_ciudad', destinoRegreso: undefined };
  }
  if (e.indicadoPorUsuario === true) return { ok: true, tipo: 'otra_ciudad', destinoRegreso: regreso };
  return { ok: false, pregunta: preguntaRegreso(e, regreso) };
}

function preguntaRegreso(e: EntradaRegreso, regreso: string): string {
  const opciones = [e.destino, e.primeraCiudad, e.ultimaCiudad, regreso]
    .filter((c): c is string => typeof c === 'string' && !!c.trim())
    .filter((c, i, l) => l.findIndex((o) => mismaCiudad(o, c)) === i);
  return `Falta saber desde qué ciudad quiere volver la persona: el vuelo de ida llega a ${e.destino} y la ruta termina en ${regreso}, pero no ha dicho desde dónde vuelve. `
    + `Pregúntaselo antes de buscar la vuelta (por ejemplo: ${opciones.map((c) => `«${c}»`).join(', ')} u otra ciudad) y no asumas ni la ciudad de llegada ni la última ciudad de la ruta. `
    + 'Si dice que vuelve desde la ciudad de llegada, busca ida y vuelta con vueltaDesdeLlegadaIndicada = true; si indica otra ciudad, envíala en destinoRegreso con regresoIndicadoPorUsuario = true.';
}
