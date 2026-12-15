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
  /** Para redactar la pregunta (si se conoce la ruta). */
  primeraCiudad?: string | null | undefined;
  ultimaCiudad?: string | null | undefined;
}

export type EvaluacionRegreso =
  | { ok: true; tipo: 'misma_ciudad' | 'otra_ciudad'; destinoRegreso: string | undefined }
  | { ok: false; pregunta: string };

export function evaluarRegreso(e: EntradaRegreso): EvaluacionRegreso {
  const regreso = typeof e.destinoRegreso === 'string' ? e.destinoRegreso.trim() : '';
  // Sin ciudad de regreso, o la misma que la de llegada: ida y vuelta cerrada (la vuelta sale de donde llegó la ida).
  if (!regreso || mismaCiudad(regreso, e.destino)) return { ok: true, tipo: 'misma_ciudad', destinoRegreso: undefined };
  if (e.indicadoPorUsuario === true) return { ok: true, tipo: 'otra_ciudad', destinoRegreso: regreso };
  const opciones = [e.primeraCiudad, e.ultimaCiudad, regreso]
    .filter((c): c is string => typeof c === 'string' && !!c.trim())
    .filter((c, i, l) => l.findIndex((o) => mismaCiudad(o, c)) === i);
  return {
    ok: false,
    pregunta: `Falta saber desde qué ciudad quiere volver la persona: el vuelo de ida llega a ${e.destino} y se iba a buscar la vuelta desde ${regreso}, pero no lo ha indicado. `
      + `Pregúntaselo antes de buscar la vuelta (por ejemplo: ${opciones.map((c) => `«${c}»`).join(', ')} u otra ciudad) y no asumas la última ciudad de la ruta. `
      + 'Si quiere volver desde la misma ciudad a la que llega, busca ida y vuelta sin ciudad de regreso.',
  };
}
