/**
 * Planificación y revisión de rutas multidestino. Puro (sin red, Redis ni SDK): se prueba tal cual.
 *
 * Reglas (encargo del 15-dic-2026):
 *  - Hasta MAX_CIUDADES_RUTA paradas; si se pide más, NO se recorta en silencio: las que no caben se listan y se pide confirmar.
 *  - Una ciudad puede repetirse si NO es consecutiva (Bogotá al principio y al final). Solo la repetición consecutiva se une
 *    (es la misma estancia) y se avisa.
 *  - Los días son los pedidos por parada: nunca se redistribuyen ni se suman en silencio a la última ciudad. Si la suma no coincide
 *    con la duración del viaje se devuelve la diferencia y `requiereConfirmacion`.
 *  - Revisar una ruta (añadir, quitar, mover, cambiar días, sustituir) se hace con operaciones sobre la ruta guardada, no volviendo
 *    a escribir la lista de ciudades de memoria. Cada parada conserva su identidad entre revisiones (`equivalencias`), que es lo que
 *    permite conservar hoteles, actividades y vuelo elegidos al modificar una parte del viaje.
 */
import { claveCiudad, idTramo } from './tramos-ruta.js';
import type { RutaRevisada } from './resultados-estructurados.js';

export const MAX_CIUDADES_RUTA = 12;

export interface ParadaRuta { orden: number; ciudad: string; dias: number; diaInicio: number; diaFin: number }

export interface PlanRuta {
  ruta: ParadaRuta[];
  duracionDias: number;
  diasAsignados: number;
  /** Días asignados − duración del viaje (positivo: se pasa; negativo: sobran). */
  diferenciaDias: number;
  avisos: string[];
  /** Hay que mostrar el aviso a la persona y pedir confirmación antes de buscar. */
  requiereConfirmacion: boolean;
  /** Ciudades pedidas que no caben en MAX_CIUDADES_RUTA (no se han incluido). */
  ciudadesNoIncluidas: string[];
}

interface Entrada { ciudad: string; dias: number }

function limpiar(ciudades: unknown): Entrada[] {
  if (!Array.isArray(ciudades)) return [];
  const salida: Entrada[] = [];
  for (const c of ciudades as Array<Partial<Entrada> | null | undefined>) {
    if (!c || typeof c.ciudad !== 'string' || !c.ciudad.trim()) continue;
    if (typeof c.dias !== 'number' || !Number.isFinite(c.dias) || c.dias <= 0) continue;
    salida.push({ ciudad: c.ciudad.trim(), dias: Math.max(1, Math.round(c.dias)) });
  }
  return salida;
}

function numerar(entradas: Entrada[]): ParadaRuta[] {
  let inicio = 1;
  return entradas.map((e, i) => {
    const fin = inicio + e.dias - 1;
    const p: ParadaRuta = { orden: i + 1, ciudad: e.ciudad, dias: e.dias, diaInicio: inicio, diaFin: fin };
    inicio = fin + 1;
    return p;
  });
}

/** Construye el plan a partir de paradas ya limpias: une consecutivas iguales, aplica el tope y calcula la diferencia de días. */
function construirPlan(entradas: Entrada[], duracionDias: number, avisosPrevios: string[] = []): PlanRuta {
  const avisos = [...avisosPrevios];
  const unidas: Entrada[] = [];
  for (const e of entradas) {
    const anterior = unidas[unidas.length - 1];
    if (anterior && claveCiudad(anterior.ciudad) === claveCiudad(e.ciudad)) {
      anterior.dias += e.dias;
      avisos.push(`«${anterior.ciudad}» aparecía dos veces seguidas: se han unido en una sola parada de ${anterior.dias} días.`);
    } else unidas.push({ ...e });
  }
  let ciudadesNoIncluidas: string[] = [];
  let incluidas = unidas;
  if (unidas.length > MAX_CIUDADES_RUTA) {
    incluidas = unidas.slice(0, MAX_CIUDADES_RUTA);
    ciudadesNoIncluidas = unidas.slice(MAX_CIUDADES_RUTA).map((e) => e.ciudad);
    avisos.push(`Una ruta admite como máximo ${MAX_CIUDADES_RUTA} paradas: no se han incluido ${ciudadesNoIncluidas.map((c) => `«${c}»`).join(', ')}. Indica qué prefieres.`);
  }
  const diasTotales = Math.max(1, Math.round(Number.isFinite(duracionDias) ? duracionDias : 1));
  const ruta = numerar(incluidas);
  const diasAsignados = ruta.reduce((n, p) => n + p.dias, 0);
  const diferenciaDias = diasAsignados - diasTotales;
  if (diferenciaDias > 0) avisos.push(`La suma de días de las paradas (${diasAsignados}) supera en ${diferenciaDias} la duración del viaje (${diasTotales}).`);
  else if (diferenciaDias < 0) avisos.push(`La suma de días de las paradas (${diasAsignados}) deja ${-diferenciaDias} sin asignar de los ${diasTotales} del viaje.`);
  return { ruta, duracionDias: diasTotales, diasAsignados, diferenciaDias, avisos, requiereConfirmacion: diferenciaDias !== 0 || ciudadesNoIncluidas.length > 0, ciudadesNoIncluidas };
}

/** Ruta nueva a partir de las ciudades pedidas. Sin ninguna válida devuelve ruta vacía (quien llama decide el error). */
export function planificarRutaPura(ciudades: unknown, duracionDias: number): PlanRuta {
  return construirPlan(limpiar(ciudades), duracionDias);
}

/* =========================================================
   REVISIÓN POR OPERACIONES
   ========================================================= */

export type OperacionRuta =
  | { accion: 'anadir'; ciudad: string; dias: number; despuesDeOrden?: number | null }
  | { accion: 'quitar'; orden?: number | null; ciudad?: string | null }
  | { accion: 'cambiar_dias'; orden?: number | null; ciudad?: string | null; dias: number }
  | { accion: 'mover'; orden?: number | null; ciudad?: string | null; despuesDeOrden: number }
  | { accion: 'sustituir'; orden?: number | null; ciudad?: string | null; por: string; dias?: number | null };

export interface ParadaGuardada { orden: number; ciudad: string; dias: number }

export interface EquivalenciaParada {
  ordenAnterior: number;
  ordenNuevo: number;
  /** Los días de la parada o su posición en el viaje cambiaron: las fechas de alojamiento y actividades ya no coinciden. */
  fechasCambiadas: boolean;
}

export interface RevisionRuta extends PlanRuta {
  /** Paradas de la ruta anterior que siguen en la nueva (con su nuevo orden). */
  equivalencias: EquivalenciaParada[];
  /** Órdenes (nuevos) de paradas que no existían antes. */
  paradasNuevas: number[];
  /** Órdenes (anteriores) de paradas que ya no están. */
  paradasQuitadas: number[];
  /** Cambió la primera o la última ciudad: afecta al vuelo de ida o de vuelta. */
  vueloAfectado: boolean;
  /** Qué se ha hecho, en una frase por operación (para confirmárselo a la persona). */
  cambios: string[];
}

export type ResultadoRevision = ({ ok: true } & RevisionRuta) | { ok: false; error: string };

interface Item { uid: number | null; ciudad: string; dias: number }

/** Parada de la ruta ORIGINAL a la que se refiere una operación (por orden o por nombre). Un nombre repetido exige indicar el orden. */
function localizar(original: ParadaGuardada[], orden: number | null | undefined, ciudad: string | null | undefined): { ok: true; orden: number } | { ok: false; error: string } {
  if (typeof orden === 'number' && Number.isFinite(orden)) {
    return original.some((p) => p.orden === orden) ? { ok: true, orden } : { ok: false, error: `La ruta no tiene una parada nº ${orden} (tiene ${original.length}).` };
  }
  if (typeof ciudad === 'string' && ciudad.trim()) {
    const clave = claveCiudad(ciudad);
    const coinciden = original.filter((p) => claveCiudad(p.ciudad) === clave || (!clave.includes('|') && claveCiudad(p.ciudad).split('|')[0] === clave));
    if (coinciden.length === 1) return { ok: true, orden: coinciden[0]!.orden };
    if (coinciden.length === 0) return { ok: false, error: `«${ciudad}» no es una parada de la ruta (${original.map((p) => `${p.orden}. ${p.ciudad}`).join(', ')}).` };
    return { ok: false, error: `«${ciudad}» aparece varias veces en la ruta (paradas ${coinciden.map((p) => p.orden).join(' y ')}): indica cuál por su número de orden.` };
  }
  return { ok: false, error: 'Falta indicar la parada (número de orden o ciudad).' };
}

/**
 * Aplica operaciones a la ruta guardada. Las referencias («después de la parada 3», «quita Medellín») se refieren SIEMPRE a la ruta
 * original, de modo que varias operaciones en un mismo mensaje no se desplazan entre sí. Si una operación no se puede aplicar,
 * no se aplica ninguna (no hay revisiones a medias).
 */
export function revisarRuta(original: ParadaGuardada[], duracionDias: number, operaciones: OperacionRuta[]): ResultadoRevision {
  if (!Array.isArray(original) || !original.length) return { ok: false, error: 'La ruta original no tiene paradas.' };
  if (!Array.isArray(operaciones) || !operaciones.length) return { ok: false, error: 'No se ha indicado ninguna operación.' };

  let items: Item[] = original.map((p) => ({ uid: p.orden, ciudad: p.ciudad, dias: p.dias }));
  const cambios: string[] = [];
  // Altas pendientes: se insertan al final del proceso respecto a la ruta ORIGINAL (despuesDeOrden = orden original; 0 = al principio).
  const altas: Array<{ despues: number | null; item: Item }> = [];
  const movimientos: Array<{ uid: number; despues: number }> = [];

  for (const op of operaciones) {
    switch (op.accion) {
      case 'anadir': {
        const ciudad = typeof op.ciudad === 'string' ? op.ciudad.trim() : '';
        if (!ciudad) return { ok: false, error: 'Falta la ciudad que se quiere añadir.' };
        if (typeof op.dias !== 'number' || !(op.dias > 0)) return { ok: false, error: `Falta cuántos días se dedican a «${ciudad}»: pregúntaselo a la persona, no lo supongas.` };
        const despues = typeof op.despuesDeOrden === 'number' ? op.despuesDeOrden : null;
        if (despues !== null && (despues < 0 || despues > original.length)) return { ok: false, error: `«después de la parada ${despues}» no existe (la ruta tiene ${original.length}).` };
        altas.push({ despues, item: { uid: null, ciudad, dias: Math.max(1, Math.round(op.dias)) } });
        cambios.push(`Añadida «${ciudad}» (${Math.max(1, Math.round(op.dias))} días)${despues === null ? ' al final' : despues === 0 ? ' al principio' : ` después de la parada ${despues}`}.`);
        break;
      }
      case 'quitar': {
        const l = localizar(original, op.orden, op.ciudad);
        if (!l.ok) return l;
        const nombre = original.find((p) => p.orden === l.orden)!.ciudad;
        items = items.filter((i) => i.uid !== l.orden);
        cambios.push(`Quitada «${nombre}» (parada ${l.orden}).`);
        break;
      }
      case 'cambiar_dias': {
        const l = localizar(original, op.orden, op.ciudad);
        if (!l.ok) return l;
        if (typeof op.dias !== 'number' || !(op.dias > 0)) return { ok: false, error: 'Los días deben ser un número mayor que cero.' };
        const it = items.find((i) => i.uid === l.orden);
        if (!it) return { ok: false, error: `La parada ${l.orden} ya se había quitado en esta misma petición.` };
        cambios.push(`«${it.ciudad}»: de ${it.dias} a ${Math.max(1, Math.round(op.dias))} días.`);
        it.dias = Math.max(1, Math.round(op.dias));
        break;
      }
      case 'mover': {
        const l = localizar(original, op.orden, op.ciudad);
        if (!l.ok) return l;
        if (typeof op.despuesDeOrden !== 'number' || op.despuesDeOrden < 0 || op.despuesDeOrden > original.length) return { ok: false, error: `Posición de destino no válida (la ruta tiene ${original.length} paradas).` };
        if (op.despuesDeOrden === l.orden) return { ok: false, error: `No se puede mover la parada ${l.orden} después de sí misma.` };
        movimientos.push({ uid: l.orden, despues: op.despuesDeOrden });
        cambios.push(`Movida «${original.find((p) => p.orden === l.orden)!.ciudad}» ${op.despuesDeOrden === 0 ? 'al principio' : `después de la parada ${op.despuesDeOrden}`}.`);
        break;
      }
      case 'sustituir': {
        const l = localizar(original, op.orden, op.ciudad);
        if (!l.ok) return l;
        const por = typeof op.por === 'string' ? op.por.trim() : '';
        if (!por) return { ok: false, error: 'Falta la ciudad por la que se sustituye.' };
        const it = items.find((i) => i.uid === l.orden);
        if (!it) return { ok: false, error: `La parada ${l.orden} ya se había quitado en esta misma petición.` };
        cambios.push(`Sustituida «${it.ciudad}» por «${por}».`);
        // Es otra ciudad: pierde la identidad (sus resultados y selecciones no valen para la nueva).
        it.uid = null; it.ciudad = por;
        if (typeof op.dias === 'number' && op.dias > 0) it.dias = Math.max(1, Math.round(op.dias));
        break;
      }
      default:
        return { ok: false, error: `Operación desconocida: ${String((op as { accion?: unknown }).accion)}.` };
    }
  }

  // Movimientos: se sacan y se reinsertan tras la parada de referencia (referencia a la ruta original; si esa parada se quitó, falla).
  for (const m of movimientos) {
    const it = items.find((i) => i.uid === m.uid);
    if (!it) return { ok: false, error: `No se puede mover la parada ${m.uid}: ya se había quitado.` };
    items = items.filter((i) => i !== it);
    if (m.despues === 0) items.unshift(it);
    else {
      const idx = items.findIndex((i) => i.uid === m.despues);
      if (idx < 0) return { ok: false, error: `No se puede mover tras la parada ${m.despues}: ya no está en la ruta.` };
      items.splice(idx + 1, 0, it);
    }
  }
  // Altas, en el orden en que se pidieron.
  for (const a of altas) {
    if (a.despues === null) items.push(a.item);
    else if (a.despues === 0) items.unshift(a.item);
    else {
      let idx = items.findIndex((i) => i.uid === a.despues);
      if (idx < 0) return { ok: false, error: `No se puede añadir tras la parada ${a.despues}: ya no está en la ruta.` };
      // Varias altas tras la misma parada mantienen el orden pedido.
      while (idx + 1 < items.length && items[idx + 1]!.uid === null && altas.some((o) => o.item === items[idx + 1] && o.despues === a.despues)) idx++;
      items.splice(idx + 1, 0, a.item);
    }
  }
  if (!items.length) return { ok: false, error: 'La ruta se quedaría sin paradas.' };

  // Una parada que repite a la anterior se une: la identidad de la que desaparece se pierde (se avisa en el plan).
  const plan = construirPlan(items.map((i) => ({ ciudad: i.ciudad, dias: i.dias })), duracionDias);
  // Identidad tras la posible unión de consecutivas y el tope: se recorre en paralelo.
  const equivalencias: EquivalenciaParada[] = [];
  const paradasNuevas: number[] = [];
  let k = 0;
  let previa: Item | null = null;
  const porOrdenNuevo = new Map<number, Item>();
  for (const it of items) {
    if (previa && claveCiudad(previa.ciudad) === claveCiudad(it.ciudad)) { continue; } // unida a la anterior
    k += 1;
    porOrdenNuevo.set(k, it);
    previa = it;
  }
  for (const p of plan.ruta) {
    const it = porOrdenNuevo.get(p.orden);
    if (!it || it.uid === null) { paradasNuevas.push(p.orden); continue; }
    const antes = original.find((o) => o.orden === it.uid)!;
    const diaInicioAntes = original.filter((o) => o.orden < antes.orden).reduce((n, o) => n + o.dias, 0) + 1;
    equivalencias.push({ ordenAnterior: antes.orden, ordenNuevo: p.orden, fechasCambiadas: antes.dias !== p.dias || diaInicioAntes !== p.diaInicio });
  }
  const conservadas = new Set(equivalencias.map((e) => e.ordenAnterior));
  const paradasQuitadas = original.filter((o) => !conservadas.has(o.orden)).map((o) => o.orden);
  const primeraAntes = claveCiudad(original[0]!.ciudad), ultimaAntes = claveCiudad(original[original.length - 1]!.ciudad);
  const vueloAfectado = claveCiudad(plan.ruta[0]!.ciudad) !== primeraAntes || claveCiudad(plan.ruta[plan.ruta.length - 1]!.ciudad) !== ultimaAntes;
  return { ok: true, ...plan, equivalencias, paradasNuevas, paradasQuitadas, vueloAfectado, cambios };
}

/**
 * Equivalencias entre una ruta anterior y otra nueva cuando la nueva se escribió completa (planificar_ruta con `rutaAnteriorId`):
 * la parada n-ésima de una ciudad en la nueva ruta equivale a la n-ésima de esa misma ciudad en la anterior.
 */
export function equivalenciasPorCiudad(anterior: ParadaGuardada[], nueva: ParadaRuta[]): EquivalenciaParada[] {
  const cuenta = (lista: Array<{ ciudad: string }>, hasta: number) => lista.slice(0, hasta).filter((p) => claveCiudad(p.ciudad) === claveCiudad(lista[hasta]!.ciudad)).length;
  const salida: EquivalenciaParada[] = [];
  for (let i = 0; i < nueva.length; i++) {
    const n = cuenta(nueva, i);
    const candidatas = anterior.filter((a) => claveCiudad(a.ciudad) === claveCiudad(nueva[i]!.ciudad));
    const previa = candidatas[n];
    if (!previa) continue;
    const diaInicioAntes = anterior.filter((o) => o.orden < previa.orden).reduce((s, o) => s + o.dias, 0) + 1;
    salida.push({ ordenAnterior: previa.orden, ordenNuevo: nueva[i]!.orden, fechasCambiadas: previa.dias !== nueva[i]!.dias || diaInicioAntes !== nueva[i]!.diaInicio });
  }
  return salida;
}

/** Descripción de la revisión para la web: equivalencias indexadas por el id de tramo de la ruta anterior. */
export function rutaRevisada(rutaId: string, revisionDe: string, ruta: ParadaRuta[], equivalencias: EquivalenciaParada[], vueloAfectado: boolean): RutaRevisada {
  return {
    rutaId,
    revisionDe,
    ciudades: ruta.map((p) => ({ orden: p.orden, ciudad: p.ciudad, dias: p.dias })),
    equivalencias: Object.fromEntries(equivalencias.map((e) => [idTramo(revisionDe, e.ordenAnterior), { id: idTramo(rutaId, e.ordenNuevo), orden: e.ordenNuevo, fechasCambiadas: e.fechasCambiadas }])),
    vueloAfectado,
  };
}
