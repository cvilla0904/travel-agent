/**
 * Prueba real CONTROLADA de actividades con la URL de ciudad de Civitatis (Udaipur y Jodhpur).
 *
 * Qué hace (y solo eso):
 *   1. Dos ejecuciones INDEPENDIENTES del actor de actividades de Mogavel (scrapesage/tours-activities-scraper), una por ciudad,
 *      a través de la integración real `buscarActividadesApifyDetallado` (mismo input, misma espera, mismos límites).
 *   2. Tope económico `maxTotalChargeUsd: 0.10` en CADA ejecución, con `opcionesLimite` y `topeCoste` de la integración.
 *   3. Sin reintentos: el cliente de Apify se crea con maxRetries 0 y el cliente protegido no deja pasar más de 2 llamadas
 *      (una por ciudad). Si la primera ejecución falla o queda incompleta, el proceso se detiene y NO lanza la segunda.
 *   4. Análisis y comprobación de integración LOCALES (sin llamadas al proveedor) con los resultados recibidos.
 *
 * Seguridad:
 *   - Sin la opción --ejecutar no se contacta con Apify ni se lee el token: solo se muestra el plan.
 *   - APIFY_API_TOKEN se lee SOLO de la variable de entorno. Nunca se imprime, registra ni guarda (todo lo que se escribe pasa por
 *     un filtro que sustituye el token por ***).
 *   - No se llama a OpenAI ni se ejecuta ningún otro actor. No se modifica ninguna variable de entorno del sistema ni de Vercel:
 *     solo se fija, DENTRO de este proceso, APIFY_ACTIVIDADES_MAX_CHARGE_USD=0.1 para que topeCoste() devuelva exactamente 0,10.
 *   - Antes de ejecutar nada se lee la ficha del actor (solo lectura, sin ejecutarlo) y se VERIFICA que el tope es garantizable:
 *     PAY_PER_EVENT con isPPEPlatformUsagePaidByUser === false y minimalMaxTotalChargeUsd ≤ 0,10. Si falta algún dato o no se cumple,
 *     no se ejecuta NADA (la ausencia de información no se toma como garantía).
 *   - El informe de coste separa eventos / plataforma / total / límite garantizado; con eventos de precio escalonado da un rango.
 *
 * Uso (desde la raíz del repositorio, con las dependencias instaladas):
 *   APIFY_API_TOKEN=... npx tsx scripts/diagnostico-actividades-urls.ts --ejecutar [--salida <carpeta>]
 *   npx tsx scripts/diagnostico-actividades-urls.ts --analizar <carpeta>   # re-analiza lo guardado, sin red ni token
 *   npx tsx scripts/diagnostico-actividades-urls.ts                        # solo muestra el plan
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ApifyClient } from 'apify-client';
import { ACTOR_ID, buscarActividadesApifyDetallado, esperaTotalSecs, establecerClienteApify, inputActor } from '../src/services/apify.ts';
import { TOPE_COSTE_ACTIVIDADES_USD_POR_DEFECTO, opcionesLimite, topeCoste } from '../src/services/apify-limites.ts';
import {
  ciudadDeUrlCivitatis, consultasActividadesParaDestino, coordenadasActividad, evaluarUbicacionActividad, filtrarActividadesDeCiudad,
  urlsDirectasActividades,
} from '../src/services/actividades-ciudad.ts';
import { esGratisVerificado, extraerMoneda, extraerPrecio } from '../src/services/precios-actividades.ts';
import { buscarActividadesDestino } from '../src/services/actividades-busqueda.ts';
import { buscarRecursosMultidestino } from '../src/services/recursos-multidestino.ts';
import { conColectorResultados } from '../src/services/resultados-estructurados.ts';

export const TOPE_USD = 0.1;
export const MAX_EJECUCIONES = 2;
export const CASOS = [
  { ciudad: 'Udaipur', url: 'https://www.civitatis.com/es/udaipur/' },
  { ciudad: 'Jodhpur', url: 'https://www.civitatis.com/es/jodhpur/' },
] as const;
export type Caso = { ciudad: string; url: string };

/* ───────────── Salida sin secretos ───────────── */

let secreto: string | null = null;
const ocultar = (texto: string): string => (secreto ? texto.split(secreto).join('***') : texto);
const texto = (x: unknown) => (typeof x === 'string' ? x : JSON.stringify(x, null, 2));
let silencio = false;
const log = (...partes: unknown[]) => { if (!silencio) console.log(ocultar(partes.map(texto).join(' '))); };
const escribir = (ruta: string, datos: unknown) => fs.writeFileSync(ruta, ocultar(JSON.stringify(datos, null, 2)) + '\n', 'utf8');
const mensaje = (e: unknown) => (e instanceof Error ? e.message : String(e));
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* ───────────── Comprobaciones previas (sin red) ───────────── */

/** Lo que la integración enviaría realmente por ciudad; devuelve los motivos por los que NO debe ejecutarse nada. */
export function verificarPrecondiciones(casos: readonly Caso[]): string[] {
  const errores: string[] = [];
  if (casos.length !== 2) errores.push(`Se esperaban exactamente 2 consultas y hay ${casos.length}.`);
  const limites = opcionesLimite(esperaTotalSecs(), topeCoste(process.env.APIFY_ACTIVIDADES_MAX_CHARGE_USD, TOPE_COSTE_ACTIVIDADES_USD_POR_DEFECTO));
  if (limites.maxTotalChargeUsd !== TOPE_USD) errores.push(`El tope efectivo de la integración es ${limites.maxTotalChargeUsd} USD y debe ser ${TOPE_USD}.`);
  for (const c of casos) {
    const urls = urlsDirectasActividades(c.ciudad);
    if (!igual(urls, [c.url])) errores.push(`La integración enviaría ${JSON.stringify(urls)} para ${c.ciudad} y se esperaba [${c.url}].`);
  }
  return errores;
}

export type VerificacionEconomica = { campo: string; valor: unknown; ok: boolean; motivo: string };
export type EvaluacionPrecio = {
  ok: boolean; modelo: string | null; detalle: string;
  /** Tabla de eventos de la ficha del actor (solo PAY_PER_EVENT). */
  eventos?: Record<string, any> | null;
  /** Cada comprobación económica que decide si se ejecuta; si alguna no es ok, no se ejecuta nada. */
  verificaciones: VerificacionEconomica[];
  /** Límite máximo por ejecución que queda garantizado SOLO si todas las verificaciones son ok; si no, null. */
  limiteMaximoGarantizadoUsd: number | null;
  avisos?: string[];
};

/** Registro de precios VIGENTE de la ficha del actor: el de mayor startedAt que ya haya empezado (o el último si no hay fechas). */
export function pricingInfoVigente(actor: any, ahora: number = Date.now()): any | null {
  const infos: any[] = Array.isArray(actor?.pricingInfos) ? actor.pricingInfos : [];
  if (!infos.length) return null;
  const empezadas = infos.filter((i) => { const t = new Date(i?.startedAt ?? NaN).getTime(); return Number.isFinite(t) && t <= ahora; });
  if (empezadas.length) return empezadas.reduce((a, b) => (new Date(b.startedAt).getTime() >= new Date(a.startedAt).getTime() ? b : a));
  return infos[infos.length - 1];
}

/**
 * ¿Puede garantizarse el tope? SOLO se admite el modelo PAY_PER_EVENT (cualquier otro, incluido PRICE_PER_DATASET_ITEM, se rechaza). Hace falta VERIFICAR (no suponer) que:
 *   - isPPEPlatformUsagePaidByUser === false: si fuese true, el uso de plataforma se cobra al usuario ADEMÁS de los eventos y podría
 *     superar el límite total autorizado;
 *   - minimalMaxTotalChargeUsd es un número ≤ 0,10: si fuera mayor, Apify no aceptaría (o no respetaría) un tope de 0,10.
 * Si cualquiera de los dos campos falta o no es legible, NO se ejecuta: la ausencia de información no es una garantía de coste.
 */
export function evaluarModeloDePrecio(actor: any, _maxResults?: number): EvaluacionPrecio {
  const info = pricingInfoVigente(actor);
  const modelo: string | null = info?.pricingModel ?? null;
  if (modelo === 'PAY_PER_EVENT') {
    const verificaciones: VerificacionEconomica[] = [];
    const paga = info?.isPPEPlatformUsagePaidByUser;
    verificaciones.push({
      campo: 'isPPEPlatformUsagePaidByUser', valor: paga ?? null, ok: paga === false,
      motivo: paga === false ? 'false: el uso de plataforma NO se carga al usuario; solo se factura el cargo por eventos.'
        : paga === true ? 'true: el uso de plataforma se carga al usuario ADEMÁS de los eventos y podría superar el límite total autorizado.'
        : 'No disponible: no puede verificarse y no se interpreta como garantía de coste.',
    });
    const minimo = info?.minimalMaxTotalChargeUsd;
    const minimoLegible = typeof minimo === 'number' && Number.isFinite(minimo) && minimo >= 0;
    verificaciones.push({
      campo: 'minimalMaxTotalChargeUsd', valor: minimo ?? null, ok: minimoLegible && minimo <= TOPE_USD,
      motivo: !minimoLegible ? 'No disponible o no numérico: no puede verificarse y no se interpreta como garantía de coste.'
        : minimo <= TOPE_USD ? `${minimo} USD ≤ ${TOPE_USD} USD: el tope de ${TOPE_USD} USD por ejecución es admisible.`
        : `${minimo} USD > ${TOPE_USD} USD: el actor exige un tope mínimo superior al autorizado.`,
    });
    const eventos = info?.pricingPerEvent?.actorChargeEvents ?? null;
    const ok = verificaciones.every((v) => v.ok);
    return {
      ok, modelo, eventos, verificaciones, limiteMaximoGarantizadoUsd: ok ? TOPE_USD : null,
      detalle: ok ? `Actor de pago por evento: tope de ${TOPE_USD} USD por ejecución verificado (plataforma no cargada al usuario, mínimo admisible ${minimo} USD).`
        : 'Actor de pago por evento, pero NO se cumplen las verificaciones económicas: no puede garantizarse el límite total.',
      ...(eventos && Object.keys(eventos).length ? {} : { avisos: ['La ficha no trae la tabla de eventos: el tope sigue aplicándose, pero el coste por evento no podrá calcularse.'] }),
    };
  }
  return { ok: false, modelo, verificaciones: [], limiteMaximoGarantizadoUsd: null, detalle: `Modelo de precio «${modelo ?? 'desconocido / no legible'}» no admitido: este script solo ejecuta el actor si pricingInfo confirma exactamente PAY_PER_EVENT.` };
}

/* ───────────── Cliente protegido: solo deja pasar lo autorizado ───────────── */

export type EstadoGuarda = { llamadas: number; entradas: Array<{ actor: string; input: any; opciones: any }>; runs: any[] };

export function crearClienteProtegido(real: any, casos: readonly Caso[], estado: EstadoGuarda) {
  return {
    actor: (id: string) => {
      if (id !== ACTOR_ID) throw new Error(`Bloqueado: solo se permite el actor ${ACTOR_ID} y se pidió ${id}.`);
      const actor = real.actor(id);
      return {
        call: async (input: any, opciones: any) => {
          estado.llamadas += 1;
          if (estado.llamadas > MAX_EJECUCIONES) throw new Error(`Bloqueado: máximo ${MAX_EJECUCIONES} ejecuciones y no se permiten reintentos.`);
          const caso = casos[estado.llamadas - 1];
          if (!caso) throw new Error('Bloqueado: ejecución no prevista.');
          if (Number(opciones?.maxTotalChargeUsd) !== TOPE_USD) throw new Error(`Bloqueado: maxTotalChargeUsd es ${opciones?.maxTotalChargeUsd} y debe ser ${TOPE_USD}.`);
          if (!Number.isFinite(Number(opciones?.timeout))) throw new Error('Bloqueado: la ejecución no lleva timeout.');
          if (!igual(input?.startUrls, [caso.url])) throw new Error(`Bloqueado: startUrls ${JSON.stringify(input?.startUrls)} no es [${caso.url}].`);
          if (!igual(input?.platforms, ['civitatis'])) throw new Error(`Bloqueado: platforms ${JSON.stringify(input?.platforms)} no es ["civitatis"].`);
          if (!Array.isArray(input?.searchQueries) || !input.searchQueries.every((q: unknown) => typeof q === 'string' && q.toLowerCase().includes(caso.ciudad.toLowerCase()))) {
            throw new Error(`Bloqueado: searchQueries ${JSON.stringify(input?.searchQueries)} no corresponde a ${caso.ciudad}.`);
          }
          estado.entradas.push({ actor: id, input: JSON.parse(JSON.stringify(input)), opciones: JSON.parse(JSON.stringify(opciones)) });
          const run = await actor.call(input, opciones);
          estado.runs.push(run);
          return run;
        },
      };
    },
    run: (id: string) => real.run(id),
    dataset: (id: string) => real.dataset(id),
  };
}

/* ───────────── Análisis local (sin red) ───────────── */

export type ClaseProblema = 'A' | 'B' | 'C' | 'D' | 'sin_problema_en_busqueda_ni_filtro' | 'no_concluyente';

export function analizarEjecucion(ciudad: string, ejecucion: any) {
  const items: any[] = Array.isArray(ejecucion?.items) ? ejecucion.items : [];
  const { validas, diagnostico } = filtrarActividadesDeCiudad(items, ciudad);
  const detalle = items.map((a) => {
    const url = typeof a?.url === 'string' ? a.url.trim() : '';
    const titulo = typeof a?.title === 'string' ? a.title.trim() : '';
    const formatoOk = titulo.length > 0 && /^https?:\/\//.test(url);
    const ev = formatoOk ? evaluarUbicacionActividad(a, ciudad) : null;
    return {
      nombre: titulo || null, proveedor: a?.platform ?? null, url: url || null,
      precio: extraerPrecio(a), moneda: extraerMoneda(a), esGratis: esGratisVerificado(a), precioTexto: a?.priceText ?? a?.priceLabel ?? null,
      ciudadProveedor: a?.city ?? null, paginaCiudadEnUrl: ciudadDeUrlCivitatis(a?.url), conCoordenadas: coordenadasActividad(a) !== null,
      resultado: ev?.ok ? 'valida' : 'descartada',
      motivoDescarte: !formatoOk ? 'sin_titulo_o_url_http' : ev && !ev.ok ? (ev.motivo ?? 'sin_motivo') : null,
      verificacionUbicacion: ev?.verificacion ?? null,
      camposDelItem: Object.keys(a ?? {}),
    };
  });
  const nValidas = detalle.filter((d) => d.resultado === 'valida').length;
  const descartadas = detalle.filter((d) => d.resultado === 'descartada');
  const motivos: Record<string, number> = {};
  for (const d of descartadas) motivos[d.motivoDescarte ?? 'sin_motivo'] = (motivos[d.motivoDescarte ?? 'sin_motivo'] ?? 0) + 1;
  const ciudadesEnDataset: Record<string, number> = {};
  for (const a of items) { const c = String(a?.city ?? '(sin ciudad)'); ciudadesEnDataset[c] = (ciudadesEnDataset[c] ?? 0) + 1; }

  const completa = ejecucion?.completa === true;
  let clase: ClaseProblema; let lectura: string;
  if (!completa) {
    clase = 'no_concluyente';
    lectura = `La ejecución no terminó con éxito (estado ${ejecucion?.status}, motivo ${ejecucion?.motivoIncompleta ?? 'n/d'}): lo recibido puede ser parcial y no permite concluir.`;
  } else if (items.length === 0) {
    clase = 'A'; lectura = 'A. El actor terminó con éxito pero NO devolvió ninguna actividad (aun enviando la URL de la ciudad).';
  } else if (descartadas.length === items.length && descartadas.every((d) => d.motivoDescarte === 'sin_titulo_o_url_http')) {
    clase = 'C'; lectura = 'C. El actor devolvió datos, pero ninguno con título y URL http(s) que Mogavel pueda interpretar.';
  } else if (nValidas === 0) {
    clase = 'B'; lectura = `B. El actor devolvió ${items.length} resultados y Mogavel los descartó todos (motivos: ${JSON.stringify(motivos)}).`;
  } else {
    clase = 'sin_problema_en_busqueda_ni_filtro';
    lectura = `El actor devolvió ${items.length} resultados y ${nValidas} superan los filtros. Falta la comprobación local de integración (D) para confirmar que llegan a la interfaz.`;
  }
  if (clase !== 'C' && detalle.some((d) => d.motivoDescarte === 'sin_titulo_o_url_http')) lectura += ' Además hay resultados sin título o URL http(s) (posible C parcial).';

  return {
    ciudad, clase: clase as ClaseProblema, lectura,
    resultadosBrutos: items.length, resultadosValidos: nValidas, resultadosDescartados: descartadas.length, motivosDescarte: motivos,
    ciudadesEnDataset,
    coincidenciaConFiltroDeMogavel: nValidas === validas.length,
    diagnosticoMogavel: diagnostico,
    actividades: detalle,
  };
}

/* ───────────── Comprobación local de integración (sin proveedor) ───────────── */

export async function comprobarIntegracionLocal(ciudad: string, ejecucion: any, analisis: ReturnType<typeof analizarEjecucion>) {
  const comprobaciones: Array<{ comprobacion: string; ok: boolean; detalle?: unknown }> = [];
  const anotar = (comprobacion: string, ok: boolean, detalle?: unknown) => comprobaciones.push({ comprobacion, ok, ...(detalle !== undefined ? { detalle } : {}) });
  const urlsBrutas = new Set<string>((ejecucion?.items ?? []).map((a: any) => String(a?.url ?? '').trim()).filter(Boolean));
  const validasEsperadas = analisis.resultadosValidos;

  const revisarOpciones = (nombre: string, opciones: any[]) => {
    anotar(`${nombre}: cada actividad tiene nombre, enlace http(s) y plataforma civitatis`,
      opciones.every((o) => typeof o?.nombre === 'string' && o.nombre.length > 0 && /^https?:\/\//.test(String(o?.enlace ?? o?.url ?? '')) && String(o?.plataforma ?? '').toLowerCase() === 'civitatis'));
    anotar(`${nombre}: ningún enlace inventado (todos salen del dataset del proveedor)`, opciones.every((o) => urlsBrutas.has(String(o?.enlace ?? o?.url ?? '').trim())));
    anotar(`${nombre}: precio null o numérico, y nunca 0 sin ser gratis verificado`,
      opciones.every((o) => { const imp = o?.precio?.importe ?? o?.precio; const gratis = o?.precio?.esGratis ?? o?.esGratis; return (imp === null || typeof imp === 'number') && !(imp === 0 && !gratis); }));
  };

  // 1) Un solo destino (lo que consume la tarjeta de actividades).
  try {
    const r = await conColectorResultados(() => buscarActividadesDestino({ destino: ciudad, tipos: [] }, async () => ejecucion));
    anotar('Un destino: el procesamiento termina sin excepción', r.ok, r.ok ? undefined : mensaje((r as any).error));
    const bloque: any = r.resultados.actividades[0];
    anotar('Un destino: se registra un bloque de actividades para la interfaz', !!bloque);
    if (bloque) {
      anotar('Un destino: estado del bloque coherente con lo recibido',
        validasEsperadas > 0 ? ['ok', 'parcial'].includes(bloque.estado) : ['sin_resultados', 'parcial', 'error_proveedor'].includes(bloque.estado), { estado: bloque.estado, total: bloque.total, completo: bloque.completo, error: bloque.error });
      anotar('Un destino: total coincide con el número de opciones', bloque.total === bloque.opciones.length, { total: bloque.total, opciones: bloque.opciones.length });
      anotar('Un destino: hay actividades visibles si hay válidas', validasEsperadas === 0 || (bloque.opciones.length > 0 && bloque.opciones.length <= validasEsperadas), { validas: validasEsperadas, opciones: bloque.opciones.length });
      revisarOpciones('Un destino', bloque.opciones);
      anotar('Un destino: el bloque viaja como JSON (lo que recibe la interfaz)', igual(JSON.parse(JSON.stringify(r.resultados)), JSON.parse(JSON.stringify(r.resultados))));
    }
    if (bloque) (comprobaciones as any).bloqueUnDestino = { estado: bloque.estado, total: bloque.total, opciones: bloque.opciones.slice(0, 20) };
  } catch (e) { anotar('Un destino: el procesamiento termina sin excepción', false, mensaje(e)); }

  // 2) Multidestino (lo que se usa en una ruta como la de India).
  try {
    const pedido = {
      rutaId: `diag-${ciudad.toLowerCase()}`, ruta: { pais: 'India', duracionDias: 2, ruta: [{ orden: 1, ciudad, dias: 2, diaInicio: 1, diaFin: 2 }] },
      fechaIda: '2027-02-15', fechaVuelta: '2027-02-17', adultos: 2, tipos: [] as string[], incluir: ['actividades' as const],
    };
    const r = await conColectorResultados(() => buscarRecursosMultidestino(pedido as any, { buscarActividadesCiudad: async () => ejecucion } as any));
    anotar('Multidestino: el procesamiento termina sin excepción', r.ok, r.ok ? undefined : mensaje((r as any).error));
    if (r.ok) {
      const tramo: any = (r.valor as any).ciudades?.[0];
      anotar('Multidestino: la ciudad trae actividades si hay válidas', validasEsperadas === 0 || (tramo?.actividades?.length ?? 0) > 0, { validas: validasEsperadas, actividades: tramo?.actividades?.length ?? 0 });
      anotar('Multidestino: sin error de actividades en la ciudad', (tramo?.errores?.actividades ?? null) === null, tramo?.errores);
      const bloque: any = r.resultados.actividades.find((b: any) => b.tramo?.ciudad === ciudad);
      anotar('Multidestino: bloque de la ciudad con su tramo para la interfaz', !!bloque && bloque.tramo?.orden === 1);
      if (bloque) {
        anotar('Multidestino: total coincide con el número de opciones', bloque.total === bloque.opciones.length, { total: bloque.total, opciones: bloque.opciones.length });
        revisarOpciones('Multidestino', bloque.opciones);
        (comprobaciones as any).bloqueMultidestino = { estado: bloque.estado, total: bloque.total, completo: bloque.completo, avisos: bloque.avisos, opciones: bloque.opciones.slice(0, 20) };
      }
    }
  } catch (e) { anotar('Multidestino: el procesamiento termina sin excepción', false, mensaje(e)); }

  const todoOk = comprobaciones.every((c) => c.ok);
  return { ok: todoOk, comprobaciones, bloqueUnDestino: (comprobaciones as any).bloqueUnDestino ?? null, bloqueMultidestino: (comprobaciones as any).bloqueMultidestino ?? null };
}

/* ───────────── Coste real (lectura de metadatos de ESA ejecución) ───────────── */

export type PrecioEvento = { tipo: 'fijo' | 'escalonado'; minimo: number; maximo: number; escalones?: Record<string, number> };
const redondear = (n: number) => Math.round(n * 1e6) / 1e6;

/** Precio de un evento: fijo (eventPriceUsd) o escalonado (eventTieredPricingUsd[escalón].tieredEventPriceUsd). Null si no es legible. */
export function precioDeEvento(ev: any): PrecioEvento | null {
  if (typeof ev?.eventPriceUsd === 'number' && Number.isFinite(ev.eventPriceUsd)) return { tipo: 'fijo', minimo: ev.eventPriceUsd, maximo: ev.eventPriceUsd };
  const t = ev?.eventTieredPricingUsd;
  if (t && typeof t === 'object') {
    const escalones: Record<string, number> = {};
    for (const [nombre, v] of Object.entries<any>(t)) { const n = Number(v?.tieredEventPriceUsd); if (Number.isFinite(n)) escalones[nombre] = n; }
    const precios = Object.values(escalones);
    if (precios.length) return { tipo: 'escalonado', minimo: Math.min(...precios), maximo: Math.max(...precios), escalones };
  }
  return null;
}

/**
 * Coste de los eventos cobrados = Σ cantidad × precio. Con eventos de precio escalonado el escalón aplicado depende del plan de la
 * cuenta de Apify y este script no lo conoce: se da el RANGO (escalón más barato – más caro) y se indica que no es exacto.
 * Si falta algún dato (contadores, tabla de precios, precio de un evento cobrado) NO se calcula nada.
 */
export function calcularCosteEventos(contadores: Record<string, number> | null | undefined, eventos: Record<string, any> | null | undefined) {
  const noCalculable = (motivo: string, detalle: any[] = []) => ({ calculable: false as const, exacto: false, minimoUsd: null, maximoUsd: null, detalle, motivo });
  if (!contadores || typeof contadores !== 'object') return noCalculable('Apify no devolvió chargedEventCounts de la ejecución: no puede calcularse el coste de eventos.');
  if (!eventos || typeof eventos !== 'object') return noCalculable('No hay tabla de precios de eventos (ni en la ejecución ni en la ficha del actor): no puede calcularse el coste de eventos.');
  let min = 0; let max = 0; const detalle: any[] = []; const problemas: string[] = [];
  for (const [evento, n] of Object.entries(contadores)) {
    const cantidad = Number(n);
    if (!Number.isFinite(cantidad)) { problemas.push(`Evento «${evento}»: cantidad no numérica`); detalle.push({ evento, cantidad: n, precio: null }); continue; }
    if (cantidad === 0) { detalle.push({ evento, cantidad, precio: null }); continue; }
    const precio = precioDeEvento(eventos[evento]);
    if (!precio) { problemas.push(`Evento «${evento}»: sin precio fijo ni escalonado legible`); detalle.push({ evento, cantidad, precio: null }); continue; }
    min += cantidad * precio.minimo; max += cantidad * precio.maximo;
    detalle.push({ evento, cantidad, precio, subtotalMinimoUsd: redondear(cantidad * precio.minimo), subtotalMaximoUsd: redondear(cantidad * precio.maximo) });
  }
  if (problemas.length) return noCalculable(problemas.join('; '), detalle);
  const exacto = Math.abs(max - min) < 1e-12;
  return {
    calculable: true as const, exacto, minimoUsd: redondear(min), maximoUsd: redondear(max), detalle,
    ...(exacto ? {} : { motivo: 'Hay eventos con precio ESCALONADO por plan de Apify y no se conoce el escalón de la cuenta: se da el rango entre el escalón más barato y el más caro (no es una cifra exacta).' }),
  };
}

export async function leerCoste(real: any, runId: string | null, eventosActor: Record<string, any> | null | undefined) {
  if (!runId) return { disponible: false, motivo: 'sin identificador de ejecución' };
  try {
    const r: any = await real.run(runId).get();
    const eventos = r?.pricingInfo?.pricingPerEvent?.actorChargeEvents ?? eventosActor ?? null;
    const ev = calcularCosteEventos(r?.chargedEventCounts, eventos);
    const usageTotal = typeof r?.usageTotalUsd === 'number' ? r.usageTotalUsd : null;
    const posibleExceso = ev.calculable ? (ev.maximoUsd as number) > TOPE_USD : null;
    return {
      disponible: true, estado: r?.status ?? null,
      // 1) Eventos: lo que factura el actor por lo que hace.
      costeEventos: ev,
      // 2) Plataforma: consumo de cómputo/almacenamiento de la ejecución según Apify. Solo se factura al usuario si el actor es
      //    «PPE + uso de plataforma»; antes de ejecutar se verificó que isPPEPlatformUsagePaidByUser es false, así que NO se suma.
      costePlataforma: {
        usageTotalUsd: usageTotal, usageUsd: r?.usageUsd ?? null, facturadoAlUsuario: false,
        nota: 'Uso de plataforma informado por Apify. No se suma al cargo porque isPPEPlatformUsagePaidByUser === false (verificado antes de ejecutar).',
      },
      // 3) Total: solo es una cifra única si los eventos son exactos; con escalones solo hay rango; sin datos no se determina.
      costeTotal: ev.calculable && ev.exacto
        ? { determinable: true, usd: ev.minimoUsd, criterio: 'Eventos (exacto) + plataforma facturada al usuario (0).' }
        : ev.calculable
          ? { determinable: false, rangoUsd: [ev.minimoUsd, ev.maximoUsd], criterio: ev.motivo }
          : { determinable: false, rangoUsd: null, criterio: ev.motivo },
      // 4) Límite máximo garantizado por la configuración de la ejecución.
      limiteMaximoGarantizadoUsd: TOPE_USD,
      maxTotalChargeUsdEnLaEjecucion: r?.options?.maxTotalChargeUsd ?? null,
      posibleExcesoSobreLimite: posibleExceso,
      modeloDePrecio: r?.pricingInfo?.pricingModel ?? null,
    };
  } catch (e) { return { disponible: false, motivo: mensaje(e) }; }
}

/* ───────────── Resumen en pantalla ───────────── */

function imprimirCoste(c: any) {
  if (!c.disponible) { log(`Coste: no disponible (${c.motivo})`); return; }
  const e = c.costeEventos;
  log(`Coste de EVENTOS: ${e.calculable ? (e.exacto ? `${e.minimoUsd} USD (exacto)` : `entre ${e.minimoUsd} y ${e.maximoUsd} USD (precio escalonado: no exacto)`) : `NO calculable — ${e.motivo}`}`);
  log(`Coste de PLATAFORMA (informado por Apify, no facturado al usuario): ${c.costePlataforma.usageTotalUsd ?? 'n/d'} USD`);
  const t = c.costeTotal;
  log(`Coste TOTAL: ${t.determinable ? `${t.usd} USD` : t.rangoUsd ? `no determinable con exactitud; rango ${t.rangoUsd[0]}–${t.rangoUsd[1]} USD` : `no determinable — ${t.criterio}`}`);
  log(`Límite máximo garantizado: ${c.limiteMaximoGarantizadoUsd} USD por ejecución (maxTotalChargeUsd en la ejecución: ${c.maxTotalChargeUsdEnLaEjecucion ?? 'n/d'})${c.posibleExcesoSobreLimite ? ' · ATENCIÓN: el rango superior supera el límite' : ''}`);
}

function imprimirInforme(i: any) {
  log(`\n════════ ${i.ciudad} ════════`);
  log(`URL enviada: ${i.urlEnviada}`);
  log(`Ejecución: ${i.run?.runId ?? 'n/d'} · estado ${i.run?.status ?? 'n/d'} · ${i.run?.esperaSegundos ?? 'n/d'} s · completa ${i.run?.completa}`);
  log(`Brutos: ${i.analisis.resultadosBrutos} · válidos: ${i.analisis.resultadosValidos} · descartados: ${i.analisis.resultadosDescartados} ${JSON.stringify(i.analisis.motivosDescarte)}`);
  log(`Lectura: ${i.analisis.lectura}`);
  for (const a of i.analisis.actividades.slice(0, 25)) log(` - [${a.resultado}${a.motivoDescarte ? ':' + a.motivoDescarte : ''}] ${a.nombre} | ${a.proveedor} | ${a.url} | ${a.precio ?? 'sin precio'} ${a.moneda ?? ''}`);
  if (i.coste) imprimirCoste(i.coste);
  if (i.integracionLocal) { log(`Integración local: ${i.integracionLocal.ok ? 'OK' : 'CON FALLOS'}`); for (const c of i.integracionLocal.comprobaciones.filter((c: any) => !c.ok)) log(`   ✗ ${c.comprobacion} ${c.detalle !== undefined ? JSON.stringify(c.detalle) : ''}`); }
  if (i.error) log(`ERROR: ${i.error}`);
}

/* ───────────── Ejecución real (o simulada con un cliente inyectado en pruebas) ───────────── */

export type OpcionesDiagnostico = { token: string; salida: string; casos?: readonly Caso[]; crearClienteReal?: (token: string) => any };

export async function ejecutarDiagnostico(op: OpcionesDiagnostico): Promise<{ codigo: number; informes: any[]; motivo?: string }> {
  const casos = op.casos ?? CASOS;
  secreto = op.token || null;
  fs.mkdirSync(op.salida, { recursive: true });
  const informes: any[] = [];
  try {
    // Solo dentro de este proceso: que topeCoste() devuelva exactamente 0,10 aunque el entorno tuviera otro valor.
    process.env.APIFY_ACTIVIDADES_MAX_CHARGE_USD = String(TOPE_USD);
    const errores = verificarPrecondiciones(casos);
    if (errores.length) { log('NO se ejecuta nada:\n- ' + errores.join('\n- ')); return { codigo: 2, informes, motivo: errores.join(' | ') }; }

    const real = (op.crearClienteReal ?? ((t: string) => new ApifyClient({ token: t, maxRetries: 0 })))(op.token);
    // Comprobación de solo lectura de la ficha del actor: no lo ejecuta ni cuesta nada.
    let actorInfo: any;
    try { actorInfo = await real.actor(ACTOR_ID).get(); } catch (e) { actorInfo = null; log(`No se pudo leer la ficha del actor: ${mensaje(e)}`); }
    const maxResults = inputActor(['x'], undefined, undefined, ['https://x']).maxResults;
    const precio: EvaluacionPrecio = actorInfo ? evaluarModeloDePrecio(actorInfo, maxResults)
      : { ok: false, modelo: null, detalle: 'No se pudo leer la ficha del actor: no puede comprobarse el modelo de precio.', verificaciones: [], limiteMaximoGarantizadoUsd: null };
    log(`Modelo de precio del actor: ${precio.modelo ?? 'n/d'} — ${precio.detalle}`);
    for (const v of precio.verificaciones) log(` ${v.ok ? '✓' : '✗'} ${v.campo} = ${JSON.stringify(v.valor)} — ${v.motivo}`);
    for (const a of precio.avisos ?? []) log(` ! ${a}`);
    if (!precio.ok) { log('NO se ejecuta nada: no puede garantizarse el límite de coste.'); return { codigo: 2, informes, motivo: `${precio.detalle} ${precio.verificaciones.filter((v) => !v.ok).map((v) => `${v.campo}: ${v.motivo}`).join(' | ')}`.trim() }; }

    const estado: EstadoGuarda = { llamadas: 0, entradas: [], runs: [] };
    establecerClienteApify(() => crearClienteProtegido(real, casos, estado));

    for (const caso of casos) {
      const informe: any = { ciudad: caso.ciudad, urlEnviada: caso.url, limiteCosteUsd: TOPE_USD, verificacionesEconomicas: { modelo: precio.modelo, limiteMaximoGarantizadoUsd: precio.limiteMaximoGarantizadoUsd, verificaciones: precio.verificaciones } };
      let ejecucion: any = null;
      try {
        ejecucion = await buscarActividadesApifyDetallado({ destino: caso.ciudad });
      } catch (e) {
        informe.error = mensaje(e);
      }
      const entrada = estado.entradas[informes.length];
      informe.consultaCompleta = entrada ? { actor: entrada.actor, input: entrada.input, opcionesDeEjecucion: entrada.opciones } : null;
      const run = ejecucion ?? (estado.runs.length ? { runId: estado.runs.at(-1)?.id } : null);
      informe.run = ejecucion
        ? { runId: ejecucion.runId, datasetId: ejecucion.datasetId, status: ejecucion.status, completa: ejecucion.completa, motivoIncompleta: ejecucion.motivoIncompleta ?? null, esperaSegundos: ejecucion.esperaSegundos ?? null, urlsDirectas: ejecucion.urlsDirectas ?? null }
        : { runId: estado.runs.at(-1)?.id ?? null, status: estado.runs.at(-1)?.status ?? null, completa: false };
      informe.coste = await leerCoste(real, run?.runId ?? null, precio.eventos);
      const slug = caso.ciudad.toLowerCase();
      if (ejecucion) {
        escribir(path.join(op.salida, `${slug}-ejecucion.json`), ejecucion);
        informe.analisis = analizarEjecucion(caso.ciudad, ejecucion);
        informe.integracionLocal = ejecucion.completa ? await comprobarIntegracionLocal(caso.ciudad, ejecucion, informe.analisis) : null;
        if (informe.integracionLocal && !informe.integracionLocal.ok && informe.analisis.resultadosValidos > 0) informe.analisis.clase = 'D';
      } else {
        informe.analisis = analizarEjecucion(caso.ciudad, null);
      }
      escribir(path.join(op.salida, `${slug}-informe.json`), informe);
      informes.push(informe);
      imprimirInforme(informe);
      if (!ejecucion || !ejecucion.completa) {
        log(`\nLa ejecución de ${caso.ciudad} ${ejecucion ? 'quedó incompleta' : 'falló'}: se detiene el proceso y no se lanza la siguiente (sin reintentos).`);
        escribir(path.join(op.salida, 'resumen.json'), { detenidoEn: caso.ciudad, informes: informes.map((i) => ({ ciudad: i.ciudad, clase: i.analisis?.clase, error: i.error ?? null })) });
        return { codigo: 3, informes, motivo: `Ejecución de ${caso.ciudad} fallida o incompleta.` };
      }
    }
    escribir(path.join(op.salida, 'resumen.json'), {
      ejecuciones: informes.length, limiteCostePorEjecucionUsd: TOPE_USD, verificacionesEconomicas: { modelo: precio.modelo, limiteMaximoGarantizadoUsd: precio.limiteMaximoGarantizadoUsd, verificaciones: precio.verificaciones },
      ciudades: informes.map((i) => ({ ciudad: i.ciudad, runId: i.run?.runId, brutos: i.analisis.resultadosBrutos, validos: i.analisis.resultadosValidos, descartados: i.analisis.resultadosDescartados, clase: i.analisis.clase, integracionLocalOk: i.integracionLocal?.ok ?? null, coste: i.coste })),
    });
    log(`\nFicheros guardados en: ${op.salida}`);
    return { codigo: 0, informes };
  } finally {
    establecerClienteApify(undefined);
  }
}

/* ───────────── Re-análisis local de lo guardado (sin red ni token) ───────────── */

export async function reanalizarCarpeta(carpeta: string): Promise<number> {
  let n = 0;
  for (const caso of CASOS) {
    const f = path.join(carpeta, `${caso.ciudad.toLowerCase()}-ejecucion.json`);
    if (!fs.existsSync(f)) { log(`No existe ${f}`); continue; }
    const ejecucion = JSON.parse(fs.readFileSync(f, 'utf8'));
    const analisis = analizarEjecucion(caso.ciudad, ejecucion);
    const integracionLocal = ejecucion.completa ? await comprobarIntegracionLocal(caso.ciudad, ejecucion, analisis) : null;
    if (integracionLocal && !integracionLocal.ok && analisis.resultadosValidos > 0) analisis.clase = 'D';
    imprimirInforme({ ciudad: caso.ciudad, urlEnviada: caso.url, run: { runId: ejecucion.runId, status: ejecucion.status, esperaSegundos: ejecucion.esperaSegundos, completa: ejecucion.completa }, analisis, integracionLocal });
    n++;
  }
  return n ? 0 : 2;
}

/* ───────────── Línea de órdenes ───────────── */

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const valor = (nombre: string) => { const i = args.indexOf(nombre); return i >= 0 ? args[i + 1] : undefined; };

  const carpetaAnalisis = valor('--analizar');
  if (carpetaAnalisis) return reanalizarCarpeta(path.resolve(carpetaAnalisis));

  const errores = verificarPrecondiciones(CASOS);
  log('PLAN (no se ha contactado con Apify):');
  for (const c of CASOS) log(` - ${c.ciudad}: URL ${c.url} · consultas ${JSON.stringify(consultasActividadesParaDestino(c.ciudad))} · actor ${ACTOR_ID} · tope ${TOPE_USD} USD · 1 ejecución, sin reintentos`);
  if (errores.length) { log('Comprobaciones previas fallidas:\n- ' + errores.join('\n- ')); return 2; }
  if (!args.includes('--ejecutar')) { log('\nPara ejecutar de verdad (2 ejecuciones, máx. 0,20 USD): añade --ejecutar y define APIFY_API_TOKEN en el entorno.'); return 0; }

  const token = process.env.APIFY_API_TOKEN;
  if (!token) { console.error('Falta APIFY_API_TOKEN en el entorno (no se ejecuta nada).'); return 2; }
  const salida = path.resolve(valor('--salida') ?? path.join(os.tmpdir(), `mogavel-diagnostico-actividades-${new Date().toISOString().replace(/[:.]/g, '-')}`));
  return (await ejecutarDiagnostico({ token, salida })).codigo;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((codigo) => process.exit(codigo), (e) => { console.error(ocultar(mensaje(e))); process.exit(1); });
}
/** Solo para pruebas: silencia la salida por pantalla. */
export const silenciar = (v: boolean) => { silencio = v; };
