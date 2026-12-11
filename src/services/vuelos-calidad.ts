/**
 * Calidad de los itinerarios de vuelo devueltos por el proveedor (Apify / Google Flights): duración, coherencia y ordenación.
 *
 * Dos hechos de la documentación pública del actor que justifican este módulo:
 *  - el actor ordena por RELEVANCIA de Google (best_flights antes que other_flights), no por precio: quedarse con «los primeros N
 *    registros» no es quedarse con los mejores ni con los más baratos;
 *  - la duración puede venir como texto («5h 30m») o como minutos.
 * Sin dependencias del SDK ni de red: se prueba tal cual.
 */

/** Duración en minutos: número (minutos), «5h 30m», «1 day 2 hr 5 min», «2 d 3 h». 0 si no se entiende. */
export function parsearDuracionMinutos(value: any): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return 0;
  const texto = value.trim().toLowerCase();
  const dias = texto.match(/(\d+)\s*(?:d\b|days?\b|d[ií]as?\b)/);
  const horas = texto.match(/(\d+)\s*h/);
  const minutos = texto.match(/(\d+)\s*m/);
  if (dias || horas || minutos) return Number(dias?.[1] ?? 0) * 1440 + Number(horas?.[1] ?? 0) * 60 + Number(minutos?.[1] ?? 0);
  const numerico = Number(texto);
  return Number.isFinite(numerico) ? numerico : 0;
}

const CAMPOS_DURACION = ['durationMinutes', 'duration_minutes', 'total_duration', 'totalDuration', 'duration'];

/** Duración total declarada por el proveedor para un registro (incluye esperas si trae total_duration), o 0 si no la declara. */
export function duracionDeclaradaMinutos(registro: any): number {
  if (!registro || typeof registro !== 'object') return 0;
  for (const campo of CAMPOS_DURACION) {
    const m = parsearDuracionMinutos(registro[campo]);
    if (m > 0) return m;
  }
  return 0;
}

/** Duración de cada escala (layovers) en minutos, si el registro las trae. */
export function escalasMinutos(registro: any): number[] {
  const l = registro?.layovers;
  if (!Array.isArray(l)) return [];
  return l.map((e: any) => parsearDuracionMinutos(typeof e === 'object' && e ? (e.duration ?? e.duration_minutes ?? e.durationMinutes) : e)).filter((m: number) => m > 0);
}

export function numeroEscalas(registro: any): number | null {
  const s = registro?.stops;
  if (typeof s === 'number' && Number.isFinite(s)) return Math.max(0, s);
  if (typeof s === 'string') {
    if (/^(?:direct|nonstop|non-stop|sin escalas?)$/i.test(s.trim())) return 0;
    const m = s.match(/\d+/);
    if (m) return Number(m[0]);
  }
  return null;
}

/**
 * Escalas de un tramo SIN inventar: primero lo que declara el proveedor (`stops`), después las esperas declaradas (`layovers`),
 * después los números de vuelo del propio registro (un registro con «SM 552, MS 43, MS 2753» son 3 vuelos = 2 escalas) y, por último,
 * el número de segmentos si hay más de uno. Un registro de un solo segmento y sin ningún dato de escalas NO se da por directo
 * salvo que tenga a lo sumo un número de vuelo; si no hay forma de saberlo devuelve null (se muestra como «escalas no indicadas»).
 */
export function escalasDeTramo(registro: any, numeroSegmentos: number): number | null {
  const declaradas = numeroEscalas(registro);
  if (declaradas !== null) return declaradas;
  if (Array.isArray(registro?.layovers)) return registro.layovers.length;
  const crudo = registro?.flight_numbers ?? registro?.flight_number ?? registro?.flightNumber ?? registro?.flightNumbers;
  const texto = Array.isArray(crudo) ? crudo.join(',') : typeof crudo === 'string' ? crudo : '';
  const vuelos = texto.match(/\b[A-Z0-9]{2}\s?\d{1,4}\b/g)?.length ?? 0;
  if (vuelos >= 2) return vuelos - 1;
  if (numeroSegmentos > 1) return numeroSegmentos - 1;
  if (numeroSegmentos === 1 && vuelos === 1) return 0;
  return null;
}

/** Una duración de tramo por encima de esto no es un vuelo normal (ni en rutas de larga distancia con escalas). */
export const MAX_DURACION_TRAMO_MIN = 72 * 60;
/** Una espera en una escala por encima de esto no es una conexión normal. */
export const MAX_ESCALA_MIN = 24 * 60;
/** Un tramo de más de 24 h y de más del triple que la alternativa más rápida de la misma búsqueda se trata como anómalo. */
export const UMBRAL_RELATIVO = 3;
export const UMBRAL_ABSOLUTO_RELATIVO_MIN = 24 * 60;

export type MotivoIncoherencia = 'duracion_imposible' | 'duracion_anomala_frente_a_alternativas' | 'escala_superior_24h' | 'llegada_anterior_a_salida';

function marca(v: unknown): number | null {
  const t = typeof v === 'string' ? v.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/) : null;
  return t ? Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3]), Number(t[4]), Number(t[5])) : null;
}

export interface EvaluacionCoherencia<T> {
  coherentes: T[];
  descartados: Array<{ registro: T; motivo: MotivoIncoherencia; detalle: string }>;
}

/**
 * Separa los itinerarios coherentes de los que no lo son. Las reglas dependen solo de la estructura del dato, NUNCA del precio
 * (no se descarta un vuelo por caro ni se fabrica uno barato). Un registro sin duración declarada no se puede validar y se conserva.
 */
export function evaluarCoherencia<T>(registros: T[]): EvaluacionCoherencia<T> {
  const duraciones = registros.map((r) => duracionDeclaradaMinutos(r)).filter((d) => d > 0);
  const minima = duraciones.length ? Math.min(...duraciones) : 0;
  const coherentes: T[] = [];
  const descartados: EvaluacionCoherencia<T>['descartados'] = [];
  const fmt = (m: number) => `${Math.floor(m / 60)} h ${m % 60} min`;
  for (const r of registros) {
    const d = duracionDeclaradaMinutos(r);
    let fallo: { motivo: MotivoIncoherencia; detalle: string } | null = null;
    if (d > MAX_DURACION_TRAMO_MIN) fallo = { motivo: 'duracion_imposible', detalle: `${fmt(d)} supera el máximo admitido para un tramo (${MAX_DURACION_TRAMO_MIN / 60} h)` };
    else if (d > UMBRAL_ABSOLUTO_RELATIVO_MIN && minima > 0 && d > UMBRAL_RELATIVO * minima) fallo = { motivo: 'duracion_anomala_frente_a_alternativas', detalle: `${fmt(d)} frente a ${fmt(minima)} de la alternativa más rápida` };
    else {
      const larga = escalasMinutos(r).find((m) => m > MAX_ESCALA_MIN);
      if (larga) fallo = { motivo: 'escala_superior_24h', detalle: `escala de ${fmt(larga)}` };
      else {
        const sal = marca((r as any)?.departs ?? (r as any)?.departure_time), lle = marca((r as any)?.arrives ?? (r as any)?.arrival_time);
        // Las horas son locales de cada aeropuerto: la diferencia horaria máxima entre dos puntos es de unas 26 h.
        if (sal !== null && lle !== null && lle - sal < -26 * 3_600_000) fallo = { motivo: 'llegada_anterior_a_salida', detalle: 'la llegada es anterior a la salida más allá de cualquier diferencia horaria' };
      }
    }
    if (fallo) descartados.push({ registro: r, ...fallo }); else coherentes.push(r);
  }
  return { coherentes, descartados };
}

export function contarMotivos(d: Array<{ motivo: string }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const x of d) out[x.motivo] = (out[x.motivo] ?? 0) + 1;
  return out;
}

export interface Valorable { precio: number; minutos: number; escalas: number | null }

/** a domina a b si no es peor en precio, duración ni escalas (con dato en ambos) y es mejor en alguna. */
export function domina(a: Valorable, b: Valorable): boolean {
  let mejor = false;
  const cmp = (x: number | null, y: number | null): boolean => {
    if (x === null || y === null || x <= 0 || y <= 0) return true;
    if (x > y) return false;
    if (x < y) mejor = true;
    return true;
  };
  // Para escalas 0 es un dato válido (directo): se compara aparte.
  if (a.precio > b.precio) return false;
  if (a.precio < b.precio) mejor = true;
  if (!cmp(a.minutos, b.minutos)) return false;
  if (a.escalas !== null && b.escalas !== null) {
    if (a.escalas > b.escalas) return false;
    if (a.escalas < b.escalas) mejor = true;
  }
  return mejor;
}

/**
 * Orden útil: primero las opciones que ninguna otra supera a la vez en precio, duración y escalas (de más barata a más cara);
 * después las superadas por otra válida (también por precio). Así un itinerario claramente peor — más caro, más largo y con más
 * escalas que otro disponible — no aparece antes que la alternativa mejor.
 */
export function ordenarPorValor<T>(lista: T[], valor: (x: T) => Valorable): T[] {
  const v = lista.map((x) => ({ x, v: valor(x) }));
  const porPrecio = (a: { v: Valorable }, b: { v: Valorable }) => a.v.precio - b.v.precio || (a.v.minutos || Infinity) - (b.v.minutos || Infinity);
  const libres = v.filter((a) => !v.some((b) => b !== a && domina(b.v, a.v))).sort(porPrecio);
  const superadas = v.filter((a) => v.some((b) => b !== a && domina(b.v, a.v))).sort(porPrecio);
  return [...libres, ...superadas].map((e) => e.x);
}

export interface ResumenPrecios { n: number; min: number | null; mediana: number | null; max: number | null }
export function resumenNumeros(valores: number[]): ResumenPrecios {
  const v = valores.filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (!v.length) return { n: 0, min: null, mediana: null, max: null };
  const m = Math.floor(v.length / 2);
  return { n: v.length, min: v[0]!, mediana: v.length % 2 ? v[m]! : Math.round(((v[m - 1]! + v[m]!) / 2) * 100) / 100, max: v[v.length - 1]! };
}

/* =========================================================
   Aeropuertos: coherencia por aeropuerto y prioridad del aeropuerto solicitado
   ========================================================= */

/**
 * Evalúa la coherencia SEPARADAMENTE para cada aeropuerto (`claveDe`: normalmente el IATA real del vuelo). La regla relativa
 * («más del triple que la alternativa más rápida») compara itinerarios del mismo aeropuerto: una alternativa rápida en otro
 * aeropuerto (VIE) no puede hacer que un vuelo válido a BTS parezca «anómalo». Las reglas absolutas (72 h, escala de 24 h,
 * llegada anterior a la salida) no cambian. El orden original de `coherentes` se conserva.
 */
export function evaluarCoherenciaPorAeropuerto<T>(registros: T[], claveDe: (r: T) => string): EvaluacionCoherencia<T> & { porAeropuerto: Record<string, { candidatos: number; descartados: number }> } {
  const grupos = new Map<string, T[]>();
  for (const r of registros) {
    const k = claveDe(r) || '?';
    grupos.set(k, [...(grupos.get(k) ?? []), r]);
  }
  const mantener = new Set<T>();
  const descartados: EvaluacionCoherencia<T>['descartados'] = [];
  const porAeropuerto: Record<string, { candidatos: number; descartados: number }> = {};
  for (const [k, lista] of grupos) {
    const ev = evaluarCoherencia(lista);
    ev.coherentes.forEach((r) => mantener.add(r));
    descartados.push(...ev.descartados);
    porAeropuerto[k] = { candidatos: lista.length, descartados: ev.descartados.length };
  }
  return { coherentes: registros.filter((r) => mantener.has(r)), descartados, porAeropuerto };
}

/** Total máximo de opciones que se muestran y tope del grupo del aeropuerto solicitado (el resto queda para las alternativas). */
export const MAX_OPCIONES = 10;
export const MAX_OPCIONES_AEROPUERTO_SOLICITADO = 7;

/**
 * Orden por grupos de aeropuerto, no por precio global:
 *  1. Opciones al aeropuerto solicitado (el elegido o de su misma ciudad), ordenadas por valor.
 *  2. Alternativas en otro aeropuerto cercano, ordenadas por valor y siempre DESPUÉS.
 * Las alternativas no se ocultan aunque el aeropuerto solicitado tenga opciones (el usuario ve la diferencia y decide): conservan
 * al menos MAX_OPCIONES − MAX_OPCIONES_AEROPUERTO_SOLICITADO plazas cuando existen. Ningún umbral de calidad cambia: aquí solo
 * se ordena y se reparte el espacio.
 */
export function ordenarPorGrupoAeropuerto<T>(
  lista: T[], valor: (x: T) => Valorable, relacionDe: (x: T) => string | null | undefined,
  max = MAX_OPCIONES, maxSolicitado = MAX_OPCIONES_AEROPUERTO_SOLICITADO,
): T[] {
  const solicitados = ordenarPorValor(lista.filter((x) => relacionDe(x) !== 'cercano'), valor);
  const alternativas = ordenarPorValor(lista.filter((x) => relacionDe(x) === 'cercano'), valor);
  const cupoAlternativas = Math.min(alternativas.length, max - Math.min(solicitados.length, maxSolicitado));
  const cupoSolicitados = Math.min(solicitados.length, max - cupoAlternativas);
  return [...solicitados.slice(0, cupoSolicitados), ...alternativas.slice(0, cupoAlternativas)];
}

/**
 * Variedad de escalas SIN pedir nada más al proveedor: de las opciones ya recibidas, la selección mostrada incluye al menos la
 * mejor opción de cada categoría (directo, 1 escala, 2 o más) que exista, siempre dentro del mismo grupo de aeropuerto que la
 * opción a la que sustituye. Solo reparte las plazas ya existentes (nunca aumenta el total ni cambia el orden relativo).
 */
export function conVariedadDeEscalas<T>(
  seleccion: T[], todas: T[], escalasDe: (x: T) => number | null, grupoDe: (x: T) => string,
): T[] {
  const cat = (x: T) => { const e = escalasDe(x); return e === null ? -1 : e >= 2 ? 2 : e; };
  const sel = seleccion.slice();
  for (const c of [0, 1, 2]) {
    if (sel.some((x) => cat(x) === c)) continue;
    const candidato = todas.find((x) => cat(x) === c && !sel.includes(x));
    if (!candidato) continue;
    // Se sustituye la peor opción (la última) de una categoría repetida del mismo grupo de aeropuerto.
    for (let i = sel.length - 1; i >= 0; i--) {
      const x = sel[i]!;
      if (grupoDe(x) === grupoDe(candidato) && sel.filter((y) => cat(y) === cat(x)).length > 1) { sel[i] = candidato; break; }
    }
  }
  const pos = new Map(todas.map((x, i) => [x, i] as const));
  return sel.sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));
}
