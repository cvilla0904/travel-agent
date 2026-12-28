// Integración de vuelos basada en el patrón operativo de la integración Apify
// de actividades: ejecutar actor, comprobar el estado, leer el dataset y validar
// los registros reales antes de entregarlos al agente.
import { conCupoApify } from './apify-concurrencia.js';
import { resolverAeropuertoVuelo } from './aeropuertos-vuelos.js';
import { ErrorVuelos } from './errores-vuelos.js';
import { duracionDeclaradaMinutos, resumenNumeros } from './vuelos-calidad.js';
import { monedaDesdeTexto, monedaIso } from './moneda.js';
import { TOPE_COSTE_VUELOS_USD_POR_DEFECTO, opcionesLimite, topeCoste } from './apify-limites.js';
const ACTOR_ID = 'johnvc/google-flights-data-scraper-flight-and-price-search';
/**
 * Candidatos que se leen del dataset. El actor ordena por relevancia de Google, no por precio: recortar a unos pocos registros
 * por posición descartaba alternativas más baratas o más rápidas antes de poder compararlas (vuelos.ts decide después).
 */
const MAX_CANDIDATOS = 60;
const WAIT_SECS = 60;
// Build fijada tras comprobar entregas en dataset; configurable desde Vercel.
const ACTOR_BUILD = process.env.APIFY_FLIGHTS_BUILD?.trim() || '0.0.450';

export { ErrorVuelos, type CodigoErrorVuelos } from './errores-vuelos.js';

/**
 * Muestra de lo que devolvió el actor (primeros registros, solo campos de interés) asociada al array devuelto por
 * buscarVuelosApify. Permite que el bloque estructurado lleve consigo la evidencia del proveedor (precio, moneda, duración,
 * escalas, horas) sin cambiar el tipo de retorno. Sin tokens ni cabeceras.
 */
const muestrasDelActor = new WeakMap<object, Record<string, unknown>>();
export function muestraDelActor(registros: unknown): Record<string, unknown> | null {
  return registros && typeof registros === 'object' ? muestrasDelActor.get(registros as object) ?? null : null;
}

export type ClienteApifyMinimo = {
  actor(id: string): { call(input: any, opts?: any): Promise<any> };
  dataset(id: string): { listItems(opts?: any): Promise<{ items: unknown[] }> };
  /** Para cancelar una ejecución que sigue activa tras la espera. */
  run?(id: string): { abort(opts?: any): Promise<any> };
};

export type DependenciasApifyFlights = {
  crearCliente?: (token: string) => Promise<ClienteApifyMinimo> | ClienteApifyMinimo;
};

export type BuscarVuelosApifyParams = {
  origen: string;
  destino: string;
  fechaIda: string;
  fechaVuelta?: string;
  pasajeros: number;
  /**
   * Varios aeropuertos por extremo (códigos IATA, el solicitado primero). El actor los busca «en una sola ejecución» con los
   * códigos separados por comas, así que NO añaden llamadas. Si faltan, se usa el único aeropuerto resuelto de `origen`/`destino`.
   */
  aeropuertosOrigen?: string[];
  aeropuertosDestino?: string[];
};

/** «BTS,VIE»: solo códigos IATA válidos, sin repetidos y como mucho 4 (el actor no impone el tope; lo impone Mogavel). */
export function codigosParaActor(codigos: string[] | undefined, unico: string): string {
  const validos = [...new Set((codigos ?? []).map((c) => String(c).trim().toUpperCase()).filter((c) => /^[A-Z]{3}$/.test(c)))].slice(0, 4);
  return validos.length ? validos.join(',') : unico;
}

export function resolverAeropuerto(value: string, campo: string): string {
  return resolverAeropuertoVuelo(value, campo).iata;
}

function normalizarClave(value: string): string {
  return value.toLocaleLowerCase('en').replace(/[^a-z0-9]/g, '');
}

function obtenerCampo(objeto: Record<string, any>, aliases: string[]): any {
  const claves = new Set(aliases.map(normalizarClave));
  const clave = Object.keys(objeto).find((key) => claves.has(normalizarClave(key)));
  return clave === undefined ? undefined : objeto[clave];
}

function normalizarRegistroVuelo(value: Record<string, any>): Record<string, any> {
  const price = obtenerCampo(value, ['price', 'price_total', 'priceTotal', 'total_price', 'totalPrice']);
  // Moneda: solo la que declara el actor (código ISO válido); si no la declara queda vacía («Moneda no confirmada»), nunca EUR por defecto.
  const currency = monedaIso(obtenerCampo(value, ['currency'])) ?? monedaDesdeTexto(obtenerCampo(value, ['price'])) ?? '';
  const airline = obtenerCampo(value, ['airlines', 'airline(s)', 'airline', 'airlineName']);
  const departureAirport = obtenerCampo(value, ['departure_airport', 'departureAirport']);
  const arrivalAirport = obtenerCampo(value, ['arrival_airport', 'arrivalAirport']);
  const departs = obtenerCampo(value, ['departs', 'departure_time', 'departureTime', 'departure']);
  const arrives = obtenerCampo(value, ['arrives', 'arrival_time', 'arrivalTime', 'arrival']);
  const durationMinutes = obtenerCampo(value, ['duration_minutes', 'durationMinutes']);
  const duration = obtenerCampo(value, ['duration']);
  const flightNumber = obtenerCampo(value, ['flight_number', 'flight_numbers', 'flightNumber', 'flightNumbers']);
  const rawStops = obtenerCampo(value, ['stops', 'number_of_stops', 'numberOfStops']);

  let stops: number | undefined;
  if (typeof rawStops === 'number' && Number.isFinite(rawStops)) {
    stops = Math.max(0, rawStops);
  } else if (typeof rawStops === 'string' && rawStops.trim()) {
    const text = rawStops.trim().toLowerCase();
    if (/^(?:direct|nonstop|non-stop|sin escalas?)$/.test(text)) {
      stops = 0;
    } else {
      const match = text.match(/\d+/);
      if (match) stops = Math.max(0, Number(match[0]));
    }
  }

  return {
    ...value,
    price,
    currency,
    airlines: airline,
    departure_airport: departureAirport,
    arrival_airport: arrivalAirport,
    departs,
    arrives,
    duration_minutes: durationMinutes,
    duration,
    flight_number: flightNumber,
    ...(stops === undefined ? {} : { stops }),
  };
}

function pareceVuelo(value: unknown): value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const vuelo = value as Record<string, any>;
  const price = obtenerCampo(vuelo, ['price', 'price_total', 'priceTotal', 'total_price', 'totalPrice']);
  const departure = obtenerCampo(vuelo, ['departure_airport', 'departureAirport', 'departs', 'departure_time', 'departureTime']);
  const arrival = obtenerCampo(vuelo, ['arrival_airport', 'arrivalAirport', 'arrives', 'arrival_time', 'arrivalTime']);
  const route = obtenerCampo(vuelo, ['route']);
  return price != null && (departure != null || arrival != null || route != null);
}

/**
 * El actor puede entregar los vuelos como:
 * - registros individuales;
 * - un único registro que contiene un array de vuelos;
 * - all_flights, best_flights/other_flights o results/data.
 * La vista Table de Apify puede expandir un array aunque el dataset muestre
 * un solo registro. Por eso se aplanan arrays antes de validar cada vuelo.
 */
function extraerVuelosDelDataset(items: unknown[]): { vuelos: Record<string, any>[]; sinPrecio: number } {
  const vuelos: Record<string, any>[] = [];
  // Itinerarios que el proveedor lista sin tarifa: no se pueden ofrecer con precio, pero se cuentan para poder avisar.
  let sinPrecio = 0;
  const esItinerarioSinPrecio = (item: Record<string, any>): boolean => {
    const extremos = obtenerCampo(item, ['departure_airport', 'departureAirport']) != null && obtenerCampo(item, ['arrival_airport', 'arrivalAirport']) != null;
    const conTramos = Array.isArray(item.flights) && obtenerCampo(item, ['total_duration', 'totalDuration', 'layovers', 'departure_token', 'booking_token']) != null;
    return extremos || conTramos;
  };

  const procesar = (value: unknown, depth = 0): void => {
    if (depth > 5 || value == null) return;

    if (Array.isArray(value)) {
      for (const child of value) procesar(child, depth + 1);
      return;
    }

    if (typeof value !== 'object') return;
    const item = value as Record<string, any>;

    if (pareceVuelo(item)) {
      vuelos.push(normalizarRegistroVuelo(item));
      return;
    }

    const vuelosAntes = vuelos.length, sinPrecioAntes = sinPrecio;
    const contenedores = new Set([
      'allflights', 'bestflights', 'otherflights', 'flights',
      'results', 'data', 'items',
    ]);
    for (const key of Object.keys(item)) {
      if (contenedores.has(normalizarClave(key)) && item[key] != null) {
        procesar(item[key], depth + 1);
      }
    }
    // Sus tramos («flights») tampoco llevan precio: el itinerario cuenta una sola vez.
    if (vuelos.length === vuelosAntes && esItinerarioSinPrecio(item)) sinPrecio = sinPrecioAntes + 1;
  };

  for (const item of items) procesar(item);
  return { vuelos, sinPrecio };
}

export async function buscarVuelosApify(
  params: BuscarVuelosApifyParams,
  deps: DependenciasApifyFlights = {},
): Promise<Record<string, any>[]> {
  const token = process.env.APIFY_API_TOKEN;
  if (!token) throw new ErrorVuelos('configuracion', 'APIFY_API_TOKEN no está configurada.');
  if (!params.origen.trim() || !params.destino.trim()) throw new ErrorVuelos('parametros', 'El origen y el destino son obligatorios.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(params.fechaIda)) throw new ErrorVuelos('parametros', 'La fecha de ida debe tener formato YYYY-MM-DD.');
  if (params.fechaVuelta && !/^\d{4}-\d{2}-\d{2}$/.test(params.fechaVuelta)) throw new ErrorVuelos('parametros', 'La fecha de vuelta debe tener formato YYYY-MM-DD.');

  const origin = resolverAeropuerto(params.origen, 'origen');
  const destination = resolverAeropuerto(params.destino, 'destino');
  const adults = Math.max(1, Math.min(9, Math.floor(params.pasajeros || 1)));
  const client: ClienteApifyMinimo = deps.crearCliente
    ? await deps.crearCliente(token)
    : new (await import('apify-client')).ApifyClient({ token }) as unknown as ClienteApifyMinimo;

  // Nombres de campos contrastados con el formulario real del actor en Apify.
  // Ida y vuelta se consultan por separado desde buscar_vuelos, de modo que
  // cada ejecución representa una sola dirección y una fecha inequívoca.
  const actorInput = {
    departure_id: codigosParaActor(params.aeropuertosOrigen, origin),
    arrival_id: codigosParaActor(params.aeropuertosDestino, destination),
    outbound_date: params.fechaIda,
    adults,
    currency: 'EUR',
    hl: 'en',
    gl: 'us',
    exclude_basic: false,
    fetch_booking_options: false,
    max_pages: 1,
  };

  // Límite económico (por ejecución, solo actores de pago por evento) y tiempo máximo de ejecución en Apify.
  const limites = opcionesLimite(WAIT_SECS, topeCoste(process.env.APIFY_FLIGHTS_MAX_CHARGE_USD, TOPE_COSTE_VUELOS_USD_POR_DEFECTO));
  console.info('[APIFY_FLIGHTS] Starting actor', JSON.stringify({
    actor: ACTOR_ID, build: ACTOR_BUILD, waitSecs: WAIT_SECS, ...limites, input: actorInput,
  }));

  let run: any;
  try {
    run = await conCupoApify(() => client.actor(ACTOR_ID).call(actorInput, { waitSecs: WAIT_SECS, build: ACTOR_BUILD, ...limites }));
  } catch (error) {
    // Si la build fijada ya no existe, se reintenta una sola vez con la build por defecto del actor.
    const mensaje = error instanceof Error ? error.message : String(error);
    if (!/build/i.test(mensaje) || process.env.APIFY_FLIGHTS_BUILD?.trim()) {
      throw new ErrorVuelos('proveedor', `Apify no pudo ejecutar la búsqueda de vuelos: ${mensaje}`);
    }
    console.warn('[APIFY_FLIGHTS] Build fijada no disponible, reintentando con la build por defecto');
    run = await conCupoApify(() => client.actor(ACTOR_ID).call(actorInput, { waitSecs: WAIT_SECS, ...limites }));
  }
  console.info('[APIFY_FLIGHTS] Actor returned', JSON.stringify({
    runId: run.id, status: run.status, datasetId: run.defaultDatasetId ?? null,
  }));

  // call() solo espera waitSecs: una ejecución todavía activa seguiría cobrando. Se cancela (lo ya guardado se aprovecha).
  if (run.status === 'RUNNING' || run.status === 'READY') {
    try {
      if (run.id && client.run) await client.run(run.id).abort();
      console.warn('[APIFY_FLIGHTS] Ejecución cancelada tras agotar la espera', JSON.stringify({ runId: run.id ?? null, status: run.status }));
    } catch (error) {
      console.warn('[APIFY_FLIGHTS] No se pudo cancelar la ejecución', JSON.stringify({ runId: run.id ?? null, error: error instanceof Error ? error.message : String(error) }));
    }
  }

  if (!run.defaultDatasetId) {
    throw new ErrorVuelos('proveedor', `Apify no devolvió un dataset para vuelos (estado: ${String(run.status ?? 'UNKNOWN')}).`);
  }
  if (run.status !== 'SUCCEEDED' && run.status !== 'RUNNING') {
    throw new ErrorVuelos('proveedor', `Apify no completó la búsqueda de vuelos (estado: ${String(run.status ?? 'UNKNOWN')}).`);
  }

  // No limitar a 10 registros: el actor puede guardar todos los vuelos dentro
  // de un único elemento del dataset. El límite se aplica tras aplanar el JSON.
  const { items } = await client.dataset(run.defaultDatasetId).listItems({ limit: 1000 });
  const { vuelos: flights, sinPrecio } = extraerVuelosDelDataset(items);

  console.info('[APIFY_FLIGHTS] Dataset read', JSON.stringify({
    runId: run.id,
    status: run.status,
    datasetRecords: items.length,
    extractedFlights: flights.length,
    flightsWithoutPrice: sinPrecio,
    sampleKeys: flights[0] ? Object.keys(flights[0]) : [],
    // Instrumentación de la próxima prueba controlada: rango de precios, monedas, duraciones y los 3 primeros registros (solo campos
    // de interés; sin cabeceras ni tokens) para poder comparar con el proveedor sin repetir la búsqueda.
    adultsEnviados: adults,
    precios: resumenNumeros(flights.map((f) => Number(f.price))),
    monedas: [...new Set(flights.map((f) => String(f.currency ?? '')).filter(Boolean))],
    duracionesMin: resumenNumeros(flights.map((f) => duracionDeclaradaMinutos(f))),
    muestra: flights.slice(0, 3).map((f) => ({ price: f.price, currency: f.currency, duration: f.duration ?? f.duration_minutes ?? f.total_duration ?? null, stops: f.stops ?? null, departs: f.departs ?? null, arrives: f.arrives ?? null, airlines: f.airlines ?? null })),
    origin,
    destination,
    outboundDate: params.fechaIda,
  }));

  if (flights.length === 0) {
    if (run.status === 'RUNNING') {
      throw new ErrorVuelos('proveedor', 'Apify sigue ejecutando la búsqueda y todavía no ha guardado vuelos reconocibles.');
    }
    // Dataset realmente vacío (o solo con vuelos sin tarifa) tras terminar con éxito: es "sin resultados", no un fallo.
    if (items.length === 0 || sinPrecio > 0) {
      const vacio: Record<string, any>[] = [];
      muestrasDelActor.set(vacio, { runId: run.id ?? null, datasetId: run.defaultDatasetId ?? null, estadoEjecucion: String(run.status ?? ''), origen: origin, destino: destination, fecha: params.fechaIda, adultosEnviados: adults, registrosDataset: items.length, vuelosExtraidos: 0, vuelosSinPrecio: sinPrecio, muestra: [] });
      return vacio;
    }
    throw new ErrorVuelos('formato', 'Apify terminó, pero no se reconocieron vuelos en el JSON del dataset. Revisa la estructura del resultado del actor.');
  }

  const candidatos = flights.slice(0, MAX_CANDIDATOS);
  muestrasDelActor.set(candidatos, {
    // Identifica la ejecución en la consola de Apify (cada sentido es una ejecución distinta).
    runId: run.id ?? null, datasetId: run.defaultDatasetId ?? null, estadoEjecucion: String(run.status ?? ''),
    origen: origin, destino: destination, fecha: params.fechaIda, adultosEnviados: adults, registrosDataset: items.length, vuelosExtraidos: flights.length, vuelosSinPrecio: sinPrecio,
    muestra: flights.slice(0, 3).map((f) => ({ price: f.price, currency: f.currency, duration: f.duration ?? f.duration_minutes ?? f.total_duration ?? null, stops: f.stops ?? null, departs: f.departs ?? null, arrives: f.arrives ?? null, airlines: f.airlines ?? null })),
  });
  return candidatos;
}
