import { conCupoApify } from './apify-concurrencia.js';
import { ApifyClient } from 'apify-client';
import { conMemoriaActividades } from './actividades-cache.js';
import { consultasActividadesParaDestino as consultasParaDestino, urlsDirectasActividades } from './actividades-ciudad.js';

export const ACTOR_ID = 'scrapesage/tours-activities-scraper';
/**
 * Actividades que se piden como máximo por DESTINO, sumando todos sus nombres. Se cobra por actividad recibida: con 0,004 USD (tarifa
 * gratuita de Apify, la más cara) 24 son 0,096 USD, por debajo del tope de 0,10 por ejecución. Llegar justo al tope cortaría la
 * ejecución y la marcaría como incompleta. Deja margen para mostrar 15 tras filtrar y quitar repetidas.
 */
export const MAX_RESULTS_PER_QUERY = 24;
export const MAX_RESULTS_PER_QUERY_TOPE = 60;

/** APIFY_ACTIVIDADES_MAX_POR_CONSULTA (1–60); vacío o inválido → 24. Es el máximo por destino; si se sube, revisar también APIFY_ACTIVIDADES_MAX_CHARGE_USD. */
export function maxPorConsulta(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.APIFY_ACTIVIDADES_MAX_POR_CONSULTA);
  if (!Number.isFinite(n) || n <= 0) return MAX_RESULTS_PER_QUERY;
  return Math.min(MAX_RESULTS_PER_QUERY_TOPE, Math.max(1, Math.round(n)));
}
/** Espera inicial de actor.call() (las búsquedas rápidas terminan aquí). */
export const WAIT_SECS = 20;

/**
 * Ciclo de vida del actor de actividades.
 *  1. actor.call(input, { waitSecs: WAIT_SECS }) arranca la ejecución y espera hasta WAIT_SECS.
 *  2. Si sigue RUNNING/READY, se consulta su estado con client.run(id).waitForFinish() hasta agotar el presupuesto total
 *     (APIFY_ACTIVIDADES_WAIT_SECS, por defecto 45 s, máximo 120): NO se lee un dataset RUNNING como si fuera final.
 *  3. Si el presupuesto se agota, se lee el dataset (resultados parciales ya guardados), se informa de «incompleta» y se
 *     ABORTA la ejecución (best effort) para que no siga consumiendo créditos sin que nadie vaya a leer su resultado.
 * El presupuesto total debe caber en la duración máxima de la función de Vercel (maxDuration en vercel.json) junto con el
 * resto de la petición (modelos, vuelos y hoteles en paralelo): no se sube «a ciegas».
 */
export const ESPERA_TOTAL_POR_DEFECTO_SECS = 45;
export const ESPERA_TOTAL_MAXIMA_SECS = 120;
const ESTADOS_TERMINALES = new Set(['SUCCEEDED', 'FAILED', 'ABORTED', 'TIMED-OUT']);

export function esperaTotalSecs(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.APIFY_ACTIVIDADES_WAIT_SECS);
  if (!Number.isFinite(n) || n <= 0) return ESPERA_TOTAL_POR_DEFECTO_SECS;
  return Math.min(ESPERA_TOTAL_MAXIMA_SECS, Math.max(1, Math.round(n)));
}

export { PLATAFORMAS_DISPONIBLES, PLATAFORMAS_ACTIVAS, etiquetaPlataformas, validarPlataformas, type PlataformaActividades } from './plataformas-actividades.js';
import { PLATAFORMAS_ACTIVAS, validarPlataformas } from './plataformas-actividades.js';
import { RESERVA_ACTOR_ACTIVIDADES_SECS, TOPE_COSTE_ACTIVIDADES_USD_POR_DEFECTO, opcionesLimite, topeCoste } from './apify-limites.js';
/** Input exacto que recibe el actor (compartido con el script de diagnóstico para que no se desvíen). */
export function inputActor(consultas: string[], plataformas: readonly string[] = PLATAFORMAS_ACTIVAS, porConsulta: number = maxPorConsulta(), urlsDirectas: readonly string[] = [], destinos = 1) {
  return {
    searchQueries: consultas,
    // Páginas de ciudad de Civitatis verificadas (mismo actor, mismo idioma): solo cuando existen (actividades-ciudad.ts).
    ...(urlsDirectas.length ? { startUrls: [...urlsDirectas] } : {}),
    platforms: validarPlataformas(plataformas),
    currency: 'EUR',
    language: 'es',
    // Sin abrir la ficha de cada actividad: el listado ya trae título, enlace, precio, valoración, duración, categoría y coordenadas.
    // Con fichas, la recogida se cortaba antes de terminar (Bratislava: 2, 4 y 5 actividades; sin fichas, las 20 en 6 s).
    includeActivityDetails: false,
    // Los nombres de un mismo destino («Roma», «Rome») comparten el máximo: no se paga dos veces la misma ciudad.
    maxResults: Math.max(1, destinos) * porConsulta,
    maxResultsPerQuery: porConsulta,
  };
}

export type EjecucionActor = {
  items: any[]; status: string; runId: string | null; datasetId: string | null; consultas: string[];
  /** URLs de ciudad enviadas como entrada directa (startUrls), si las había. */
  urlsDirectas?: string[];
  /** true solo si el actor terminó con éxito: con false, los resultados pueden ser parciales. */
  completa?: boolean;
  /** Segundos esperados en total (call + sondeos). */
  esperaSegundos?: number;
  /**
   * Por qué no está completa: 'tiempo_agotado' (presupuesto de espera), 'estado_final_no_exitoso' (FAILED/ABORTED/TIMED-OUT con resultados)
   * o 'parada_anticipada_proveedor' (SUCCEEDED, pero el log del actor dice que dejó de recoger resultados antes de tiempo).
   */
  motivoIncompleta?: MotivoIncompleta;
  /**
   * Lo que se pudo comprobar en el log de una ejecución SUCCEEDED (solo se consulta en ese caso; undefined en el resto):
   *  - 'aviso_parada_anticipada': el log trae el aviso del actor → la ejecución NO se considera completa.
   *  - 'sin_aviso': el log se leyó y no trae esa señal. No prueba que el catálogo esté agotado: solo que no se vio esa señal.
   *  - 'no_verificable': no se pudo leer el log (método ausente, error, sin respuesta o vacío). No se interpreta como parada ni se descarta nada.
   */
  coberturaLog?: CoberturaLog;
  /** Fecha ISO de la consulta original si los resultados se han reutilizado (actividades-cache.ts); ausente si son de ahora. */
  reutilizadaDe?: string;
};

export type MotivoIncompleta = 'tiempo_agotado' | 'estado_final_no_exitoso' | 'parada_anticipada_proveedor';
export type CoberturaLog = 'aviso_parada_anticipada' | 'sin_aviso' | 'no_verificable';

/** Aviso literal del actor cuando corta la recogida para no pasarse del tiempo de ejecución. */
export const PATRON_PARADA_ANTICIPADA = /stopped early to stay within the run time limit/i;
/** Máximo que se espera a la lectura del log: no debe alargar la búsqueda ni bloquearla. */
export const ESPERA_MAX_LOG_MS = 5000;

/** Clasifica el texto de un log. Solo un texto legible y no vacío permite afirmar «sin_aviso»; lo demás es «no_verificable». */
export function clasificarLog(log: unknown): CoberturaLog {
  if (typeof log !== 'string' || log.trim() === '') return 'no_verificable';
  return PATRON_PARADA_ANTICIPADA.test(log) ? 'aviso_parada_anticipada' : 'sin_aviso';
}

/** Lee el log de UNA ejecución (client.run(id).log().get()). Nunca lanza: cualquier fallo es «no_verificable». */
async function leerCoberturaLog(client: any, runId: string | null | undefined): Promise<CoberturaLog> {
  if (!runId || typeof client?.run !== 'function') return 'no_verificable';
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    const registro = client.run(runId)?.log?.();
    if (typeof registro?.get !== 'function') return 'no_verificable';
    const texto = await Promise.race([
      Promise.resolve(registro.get()),
      new Promise<undefined>((resolve) => { temporizador = setTimeout(() => resolve(undefined), ESPERA_MAX_LOG_MS); }),
    ]);
    return clasificarLog(texto);
  } catch (error) {
    console.warn('[APIFY_DIAG] No se pudo consultar el log de la ejecución', JSON.stringify({ runId, error: error instanceof Error ? error.message : String(error) }));
    return 'no_verificable';
  } finally {
    if (temporizador) clearTimeout(temporizador);
  }
}

const ERROR_PARADA_ANTICIPADA_SIN_RESULTADOS = 'El proveedor de actividades detuvo anticipadamente la recogida (límite de tiempo de la ejecución) y no guardó resultados. No significa que no existan actividades.';
const ERROR_EN_CURSO_SIN_RESULTADOS = 'Apify sigue buscando actividades y todavía no ha guardado resultados. La ejecución no ha fallado, pero no hay resultados disponibles en este momento.';

// Fábrica del cliente de Apify: solo se sustituye en pruebas (cliente falso, sin red ni créditos).
let crearCliente: (token: string) => any = (token) => new ApifyClient({ token });
export function establecerClienteApify(fabrica?: (token: string) => any): void {
  crearCliente = fabrica ?? ((token) => new ApifyClient({ token }));
}

async function ejecutarActorDetallado(searchQueries: string[], urlsDirectas: string[] = [], destinos = 1): Promise<EjecucionActor> {
  const r = await conCupoApify(() => ejecutarActorDetalladoConCupo(searchQueries, urlsDirectas, destinos));
  return urlsDirectas.length ? { ...r, urlsDirectas } : r;
}

async function ejecutarActorDetalladoConCupo(searchQueries: string[], urlsDirectas: string[], destinos: number): Promise<EjecucionActor> {
  const token = process.env.APIFY_API_TOKEN;
  if (!token) throw new Error('APIFY_API_TOKEN no está configurada.');

  const consultas = [...new Set(searchQueries.map((q) => q.trim()).filter(Boolean))];
  if (consultas.length === 0) return { items: [], status: 'SUCCEEDED', runId: null, datasetId: null, consultas };

  const client = crearCliente(token);
  const actor = client.actor(ACTOR_ID);
  const actorInput = inputActor(consultas, undefined, undefined, urlsDirectas, destinos);

  console.info('[APIFY_DIAG] Starting actor', JSON.stringify({ actor: ACTOR_ID, input: actorInput }));
  const inicio = Date.now();
  const presupuestoMs = esperaTotalSecs() * 1000;
  const limites = opcionesLimite(esperaTotalSecs(), topeCoste(process.env.APIFY_ACTIVIDADES_MAX_CHARGE_USD, TOPE_COSTE_ACTIVIDADES_USD_POR_DEFECTO), RESERVA_ACTOR_ACTIVIDADES_SECS);
  let run = await actor.call(actorInput, { waitSecs: Math.min(WAIT_SECS, esperaTotalSecs()), ...limites });
  console.info('[APIFY_DIAG] Actor returned', JSON.stringify({
    status: run.status,
    runId: run.id,
    datasetId: run.defaultDatasetId ?? null,
    segundos: Math.round((Date.now() - inicio) / 100) / 10,
  }));

  if (!run.defaultDatasetId) {
    throw new Error('Apify no devolvió un conjunto de resultados para las actividades.');
  }

  // actor.call({ waitSecs }) devuelve RUNNING si el actor tarda más que la espera inicial. Eso NO significa que haya fallado,
  // pero tampoco que lo guardado en el dataset sea el resultado final: se vuelve a consultar el estado hasta que termine o se
  // agote el presupuesto de espera.
  let sondeos = 0;
  while (!ESTADOS_TERMINALES.has(String(run.status)) && run.id && typeof client.run === 'function') {
    const restanteMs = presupuestoMs - (Date.now() - inicio);
    if (restanteMs <= 500) break;
    sondeos++;
    const antes = Date.now();
    try {
      const actualizado = await client.run(run.id).waitForFinish({ waitSecs: Math.max(1, Math.min(30, Math.floor(restanteMs / 1000))) });
      if (actualizado?.status) run = { ...run, ...actualizado };
    } catch (error) {
      console.warn('[APIFY_DIAG] No se pudo consultar el estado de la ejecución', JSON.stringify({ runId: run.id, error: error instanceof Error ? error.message : String(error) }));
      break;
    }
    if (Date.now() - antes < 250) await new Promise((r) => setTimeout(r, 250));
  }
  const terminada = ESTADOS_TERMINALES.has(String(run.status));
  if (!terminada) {
    // Presupuesto agotado con la ejecución viva: se detiene para que no siga cobrando y se lee lo ya guardado.
    console.warn('[APIFY_DIAG] Presupuesto de espera agotado', JSON.stringify({ runId: run.id, status: run.status, segundos: Math.round((Date.now() - inicio) / 100) / 10, sondeos }));
    try { if (run.id && typeof client.run === 'function') await client.run(run.id).abort(); } catch { /* best effort */ }
  }
  if (run.status === 'FAILED' || run.status === 'TIMED-OUT') {
    const parcial = await client.dataset(run.defaultDatasetId).listItems();
    if (!parcial.items.length) throw new Error(`El proveedor Apify no completó la búsqueda de actividades (estado: ${String(run.status)}).`);
    return finalizar(parcial.items as any[], run, consultas, inicio, 'estado_final_no_exitoso');
  }
  if (run.status === 'ABORTED' && terminada) {
    const parcial = await client.dataset(run.defaultDatasetId).listItems();
    if (!parcial.items.length) throw new Error(`El proveedor Apify no completó la búsqueda de actividades (estado: ${String(run.status)}).`);
    return finalizar(parcial.items as any[], run, consultas, inicio, 'estado_final_no_exitoso');
  }

  const { items } = await client.dataset(run.defaultDatasetId).listItems();
  if (!terminada) return finalizar(items as any[], run, consultas, inicio, 'tiempo_agotado');
  // Solo una ejecución SUCCEEDED: SUCCEEDED no dice si el actor recogió todo o cortó antes de tiempo, y eso solo consta en su log.
  // Una única lectura por ejecución, fuera de cualquier otro estado.
  if (run.status !== 'SUCCEEDED') return finalizar(items as any[], run, consultas, inicio);
  const coberturaLog = await leerCoberturaLog(client, run.id);
  return finalizar(items as any[], run, consultas, inicio, coberturaLog === 'aviso_parada_anticipada' ? 'parada_anticipada_proveedor' : undefined, coberturaLog);
}

function finalizar(items: any[], run: any, consultas: string[], inicio: number, motivo?: MotivoIncompleta, coberturaLog?: CoberturaLog): EjecucionActor {
  const esperaSegundos = Math.round((Date.now() - inicio) / 100) / 10;
  console.info('[APIFY_DIAG] Dataset read', JSON.stringify({
    runId: run.id, status: run.status, datasetId: run.defaultDatasetId, itemCount: items.length, completa: !motivo, esperaSegundos,
    ...(coberturaLog ? { coberturaLog } : {}), ...(motivo ? { motivoIncompleta: motivo } : {}),
    sampleFields: items[0] ? Object.keys(items[0] as Record<string, unknown>) : [],
    // Etiquetas de ciudad del dataset (máx. 10): permiten ver si el actor responde con otro nombre/idioma.
    ciudades: resumenCiudades(items),
  }));
  // Si se interrumpió por tiempo, el estado informado es el del momento de la lectura: nunca SUCCEEDED.
  const status = motivo === 'tiempo_agotado' && run.status === 'SUCCEEDED' ? 'RUNNING' : String(run.status);
  return {
    items, status, runId: run.id ?? null, datasetId: run.defaultDatasetId ?? null, consultas,
    completa: !motivo && status === 'SUCCEEDED', esperaSegundos, ...(motivo ? { motivoIncompleta: motivo } : {}),
    ...(coberturaLog ? { coberturaLog } : {}),
  };
}

async function ejecutarActor(searchQueries: string[], destinos = 1) {
  const ejecucion = await ejecutarActorDetallado(searchQueries, [], destinos);
  if (ejecucion.items.length === 0 && ejecucion.completa === false) {
    throw new Error(ejecucion.motivoIncompleta === 'parada_anticipada_proveedor' ? ERROR_PARADA_ANTICIPADA_SIN_RESULTADOS : ERROR_EN_CURSO_SIN_RESULTADOS);
  }
  return ejecucion.items;
}

/** Como buscarActividadesApify, pero conserva el estado de la ejecución para poder informar de «incompleta». */
export async function buscarActividadesApifyDetallado(params: { destino: string }) {
  const consultas = consultasParaDestino(params.destino);
  const urls = urlsDirectasActividades(params.destino);
  return conMemoriaActividades(inputActor(consultas, undefined, undefined, urls), () => ejecutarActorDetallado(consultas, urls));
}

export async function buscarActividadesApify(params: {
  destino: string;
  categoria?: string;
}) {
  return ejecutarActor(consultasParaDestino(params.destino));
}

/** Multidestino conservando el estado de la ejecución (completa / parcial) para poder informar de «incompleta». */
export async function buscarActividadesApifyMultidestinoDetallado(destinos: string[]) {
  return ejecutarActorDetallado(destinos.flatMap(consultasParaDestino), [], destinos.length);
}

export async function buscarActividadesApifyMultidestino(destinos: string[]) {
  return ejecutarActor(destinos.flatMap(consultasParaDestino), destinos.length);
}

function resumenCiudades(items: any[]): Record<string, number> {
  const cuenta: Record<string, number> = {};
  for (const item of items) {
    const ciudad = String(item?.city ?? '(sin ciudad)');
    if (Object.keys(cuenta).length < 10 || ciudad in cuenta) cuenta[ciudad] = (cuenta[ciudad] ?? 0) + 1;
  }
  return cuenta;
}
