import { resolverAeropuertoVuelo, type AeropuertoResuelto } from './aeropuertos-vuelos.js';
import { aeropuertoFijadoPara } from './destino-fijado.js';
import { bloqueVuelos, registrarBloque } from './resultados-estructurados.js';
import { monedaComun, monedaDesdeTexto, monedaIso } from './moneda.js';
/**
 * Vuelos (Apify / Google Flights): normalización y orquestación de la búsqueda.
 *
 * Vive fuera de src/index.ts para poder probarse sin cargar el SDK de agentes.
 * Las funciones de normalización se movieron aquí SIN cambios de lógica
 * (salvo el idioma del enlace de búsqueda de Google Flights).
 *
 * Cambios de comportamiento frente a la versión anterior de buscar_vuelos:
 *  - la ida y la vuelta se consultan EN PARALELO e independientes;
 *  - si falla una dirección se devuelven las opciones válidas de la otra,
 *    marcadas como "solo ida" / "solo vuelta", con un aviso explícito;
 *  - un fallo del proveedor no se lanza: se devuelve un estado (como hoteles),
 *    de modo que nunca se confunda con "no hay vuelos";
 *  - no se combinan tramos sin precio (antes el total quedaba subestimado).
 */
import { buscarVuelosApify, muestraDelActor, type BuscarVuelosApifyParams } from './apify-flights.js';
import { aeropuertoDelPlan, codigosDelPlan, planAeropuertos, type AeropuertoDeBusqueda, type PlanAeropuertos } from './aeropuertos-cercanos.js';
import { ErrorVuelos } from './errores-vuelos.js';
import { tipoViajeActual } from './tipo-viaje.js';
import { contarMotivos, duracionDeclaradaMinutos, escalasDeTramo, escalasMinutos, evaluarCoherenciaPorAeropuerto, MAX_OPCIONES, numeroEscalas, ordenarPorGrupoAeropuerto, conVariedadDeEscalas, parsearDuracionMinutos, resumenNumeros, type MotivoIncoherencia } from './vuelos-calidad.js';

export { parsearDuracionMinutos };

export function extraerSegmentosApify(leg: any, fallbackOrigen = '', fallbackDestino = '') {
  const segmentos = Array.isArray(leg?.segments) ? leg.segments
    : Array.isArray(leg?.flights) ? leg.flights
    : Array.isArray(leg) ? leg
    : leg && (leg.departure_airport || leg.departureAirport) && (leg.departs || leg.departure_time || leg.departureTime) ? [{
        departure_airport: {
          name: typeof leg.departure_airport === 'object' ? leg.departure_airport.name : (leg.departure_airport ?? leg.departureAirport ?? fallbackOrigen),
          id: typeof leg.departure_airport === 'object' ? leg.departure_airport.id : (leg.departure_airport ?? leg.departureAirport ?? ''),
          time: leg.departs ?? leg.departure_time ?? leg.departureTime,
        },
        arrival_airport: {
          name: typeof leg.arrival_airport === 'object' ? leg.arrival_airport.name : (leg.arrival_airport ?? leg.arrivalAirport ?? fallbackDestino),
          id: typeof leg.arrival_airport === 'object' ? leg.arrival_airport.id : (leg.arrival_airport ?? leg.arrivalAirport ?? ''),
          time: leg.arrives ?? leg.arrival_time ?? leg.arrivalTime,
        },
        duration: leg.duration,
        airline: Array.isArray(leg.airlines) ? leg.airlines.join(' + ') : (leg.airlines ?? leg.airline ?? ''),
        flight_number: Array.isArray(leg.flight_numbers) ? leg.flight_numbers.join(', ') : (leg.flight_numbers ?? leg.flight_number ?? ''),
      }]
    : [];
  return segmentos.map((segmento: any) => {
    const salida = segmento.departureAirport ?? segmento.departure_airport ?? segmento.departure ?? {};
    const llegada = segmento.arrivalAirport ?? segmento.arrival_airport ?? segmento.arrival ?? {};
    const hora = (value: any) => {
      const raw = typeof value === 'string' ? value : value?.time ?? value?.datetime ?? '';
      const match = typeof raw === 'string' ? raw.match(/(?:^|\s)(\d{1,2}:\d{2})(?::\d{2})?$/) : null;
      return match ? match[1] : raw;
    };
    const codigo = (value: any) => typeof value === 'string' ? (/^[A-Z]{3}$/i.test(value) ? value.toUpperCase() : '') : value?.code ?? value?.iata ?? value?.id ?? '';
    const nombre = (value: any, fallback: string) => typeof value === 'string' ? value : value?.name ?? value?.city ?? fallback;
    const duracion = parsearDuracionMinutos(segmento.durationMinutes ?? segmento.duration_minutes ?? segmento.duration ?? 0);
    const fecha = (value: any) => {
      const raw = typeof value === 'string' ? value : value?.time ?? value?.datetime ?? '';
      const m = typeof raw === 'string' ? raw.match(/(\d{4}-\d{2}-\d{2})/) : null;
      return m ? m[1] : '';
    };
    return {
      fechaSalida: fecha(salida),
      fechaLlegada: fecha(llegada),
      aeropuertoSalida: nombre(salida, fallbackOrigen),
      codigoSalida: codigo(salida),
      horaSalida: hora(salida),
      aeropuertoLlegada: nombre(llegada, fallbackDestino),
      codigoLlegada: codigo(llegada),
      horaLlegada: hora(llegada),
      duracionMinutos: duracion,
      aerolinea: String(segmento.airlines ?? segmento.airline ?? segmento.airlineName ?? segmento.carrier ?? ''),
      numeroVuelo: String(segmento.flight_numbers ?? segmento.flightNumber ?? segmento.flight_number ?? ''),
    };
  });
}

export function parsearPrecioApify(value: any): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value !== 'string') return 0;

  // Los actores pueden devolver precios como "$123", "€123", "1.234,56 €"
  // o "1,234.56". Convertimos el valor sin depender del símbolo de moneda.
  let texto = value.trim().replace(/[^0-9,.-]/g, '');
  if (!texto) return 0;
  if (texto.includes(',') && texto.includes('.')) {
    if (texto.lastIndexOf(',') > texto.lastIndexOf('.')) {
      texto = texto.replace(/\./g, '').replace(',', '.');
    } else {
      texto = texto.replace(/,/g, '');
    }
  } else if (texto.includes(',')) {
    const decimales = texto.length - texto.lastIndexOf(',') - 1;
    texto = decimales > 0 && decimales <= 2
      ? texto.replace(',', '.')
      : texto.replace(/,/g, '');
  }
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : 0;
}

/**
 * Enlace a la búsqueda de Google Flights con los MISMOS parámetros que Mogavel: origen, destino, fechas, sentido y pasajeros.
 * «one way» cuando no hay fecha de vuelta; «for N adults» cuando son más de uno (comprobado en Google Flights: fija el selector de
 * pasajeros). Sin `pasajeros` (o 1) no se añade nada y Google usa 1 adulto, como antes.
 */
export function crearEnlaceBusquedaGoogleFlights(origen: string, destino: string, fechaIda: string, fechaVuelta = '', pasajeros = 1): string {
  const ida = `Flights from ${origen} to ${destino} on ${fechaIda}`;
  const base = fechaVuelta ? `${ida} through ${fechaVuelta}` : `${ida} one way`;
  const n = Math.floor(Number(pasajeros));
  const consulta = Number.isFinite(n) && n > 1 ? `${base} for ${n} adults` : base;
  return `https://www.google.com/travel/flights?hl=es&gl=es&q=${encodeURIComponent(consulta)}`;
}

export function normalizarVueloIdaVuelta(vuelo: any, ctx: {
  origen: string; destino: string; fechaIda: string; fechaVuelta: string; pasajeros: number;
}) {
  const ida = vuelo.outbound ?? vuelo.outboundLeg ?? vuelo.departure ?? vuelo.legs?.[0] ?? vuelo;
  const vuelta = vuelo.return ?? vuelo.returnLeg ?? vuelo.inbound ?? vuelo.legs?.[1] ?? null;
  const segmentosIda = extraerSegmentosApify(ida, ctx.origen, ctx.destino);
  const segmentosVuelta = extraerSegmentosApify(vuelta, ctx.destino, ctx.origen);
  const precioTotal = parsearPrecioApify(vuelo.price ?? vuelo.totalPrice ?? vuelo.total_price ?? vuelo.priceTotal ?? 0);
  // Las escalas del vuelo completo (`stops`) valen para el tramo de ida cuando el tramo no las declara por su cuenta.
  const idaConStops = ida === vuelo ? ida : { ...ida, stops: ida?.stops ?? vuelo.stops };
  const aerolineas = [...new Set([...segmentosIda, ...segmentosVuelta].map((s: any) => s.aerolinea).filter(Boolean))];
  return {
    aerolinea: String(Array.isArray(vuelo.airlines) ? vuelo.airlines.join(' + ') : (vuelo.airlines || aerolineas.join(' + ') || 'Aerolínea no indicada')),
    precioPorPersona: Number(vuelo.pricePerPassenger ?? vuelo.price_per_passenger ?? (precioTotal / ctx.pasajeros)),
    precioTotal,
    // Solo la moneda que declara el proveedor ('' = moneda no confirmada); nunca EUR por defecto.
    moneda: monedaIso(vuelo.currency) ?? monedaDesdeTexto(vuelo.price) ?? '',
    enlace: String(vuelo.booking_url ?? vuelo.bookingUrl ?? vuelo.googleFlightsUrl ?? vuelo.google_flights_url ?? vuelo.url ?? crearEnlaceBusquedaGoogleFlights(ctx.origen, ctx.destino, ctx.fechaIda, ctx.fechaVuelta, ctx.pasajeros)),
    esIdaVuelta: true,
    tipo: 'Ida y vuelta',
    escalasIda: escalasDeTramo(idaConStops, segmentosIda.length),
    escalasVuelta: vuelta ? escalasDeTramo(vuelta, segmentosVuelta.length) : null,
    // Directo solo si TODOS los tramos presentes tienen escalas conocidas e iguales a 0; con datos ausentes no se afirma nada.
    esDirecto: (() => {
      const a = escalasDeTramo(idaConStops, segmentosIda.length);
      const b = vuelta ? escalasDeTramo(vuelta, segmentosVuelta.length) : 0;
      return a === null || b === null ? null : a === 0 && b === 0;
    })(),
    ida: {
      fecha: ctx.fechaIda,
      segmentos: segmentosIda,
      duracionMinutos: duracionDeclaradaMinutos(ida) || (segmentosIda.reduce((t: number, s: any) => t + s.duracionMinutos, 0) + escalasMinutos(ida).reduce((t, m) => t + m, 0)),
    },
    vuelta: {
      fecha: ctx.fechaVuelta,
      segmentos: segmentosVuelta,
      duracionMinutos: duracionDeclaradaMinutos(vuelta) || (segmentosVuelta.reduce((t: number, s: any) => t + s.duracionMinutos, 0) + escalasMinutos(vuelta).reduce((t, m) => t + m, 0)),
    },
  };
}

export function combinarItinerarioAbierto(idaRaw: any, vueltaRaw: any, ctx: {
  origen: string; destino: string; destinoRegreso: string; fechaIda: string; fechaVuelta: string; pasajeros: number;
}) {
  const ida = normalizarVueloIdaVuelta({ ...idaRaw, return: null }, {
    origen: ctx.origen, destino: ctx.destino, fechaIda: ctx.fechaIda, fechaVuelta: ctx.fechaIda, pasajeros: ctx.pasajeros,
  });
  const vuelta = normalizarVueloIdaVuelta({ ...vueltaRaw, return: null }, {
    origen: ctx.destinoRegreso, destino: ctx.origen, fechaIda: ctx.fechaVuelta, fechaVuelta: ctx.fechaVuelta, pasajeros: ctx.pasajeros,
  });
  const precioTotal = ida.precioTotal + vuelta.precioTotal;
  return {
    aerolinea: [ida.aerolinea, vuelta.aerolinea].filter(Boolean).join(' + '),
    precioPorPersona: Math.round(precioTotal / ctx.pasajeros),
    precioTotal,
    // Dos tramos se suman solo si declaran la misma moneda; si no, queda sin confirmar (y se descarta la combinación).
    moneda: monedaComun([ida.moneda, vuelta.moneda]),
    monedasDistintas: Boolean(ida.moneda && vuelta.moneda && ida.moneda !== vuelta.moneda),
    enlace: crearEnlaceBusquedaGoogleFlights(ctx.origen, ctx.destino, ctx.fechaIda, ctx.fechaVuelta, ctx.pasajeros),
    esIdaVuelta: true,
    tipo: ctx.destinoRegreso === ctx.destino ? 'Ida y vuelta' : 'Itinerario abierto / multidestino',
    escalasIda: ida.escalasIda,
    escalasVuelta: vuelta.escalasIda,
    esDirecto: ida.esDirecto === null || vuelta.esDirecto === null ? null : ida.esDirecto && vuelta.esDirecto,
    ida: ida.ida,
    vuelta: { ...vuelta.ida, fecha: ctx.fechaVuelta },
  };
}


/* =========================================================
   AEROPUERTO REAL DE CADA VUELO (ciudad elegida vs aeropuerto elegido vs alternativas cercanas)
   ========================================================= */

const infoAeropuertoDeRegistro = new WeakMap<object, AeropuertoDeBusqueda>();

/** Código IATA con el que el proveedor dice que LLEGA el vuelo (último segmento) o SALE (primer segmento); '' si no lo indica. */
export function codigoExtremoDeRegistro(registro: any, extremo: 'llegada' | 'salida'): string {
  const segmentos = extraerSegmentosApify(registro);
  const s = extremo === 'llegada' ? segmentos[segmentos.length - 1] : segmentos[0];
  let c: unknown = extremo === 'llegada' ? s?.codigoLlegada : s?.codigoSalida;
  if (!c) {
    // Sin segmentos utilizables: el resumen del propio registro (código suelto u objeto {id|code|iata}).
    const v = extremo === 'llegada' ? (registro?.arrival_airport ?? registro?.arrivalAirport) : (registro?.departure_airport ?? registro?.departureAirport);
    c = typeof v === 'string' ? v : v?.id ?? v?.code ?? v?.iata;
  }
  return typeof c === 'string' && /^[A-Za-z]{3}$/.test(c) ? c.toUpperCase() : '';
}

/** Día de salida (YYYY-MM-DD) que declara el proveedor: el del primer segmento o, sin segmentos utilizables, el del propio registro; '' si no lo indica. */
export function fechaSalidaDeRegistro(registro: any): string {
  const deSegmento = extraerSegmentosApify(registro)[0]?.fechaSalida;
  if (deSegmento) return deSegmento;
  const aeropuerto = registro?.departure_airport ?? registro?.departureAirport;
  const bruto = registro?.departs ?? registro?.departure_time ?? registro?.departureTime ?? aeropuerto?.time ?? aeropuerto?.datetime;
  return typeof bruto === 'string' ? bruto.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? '' : '';
}

/**
 * Comprueba que cada vuelo llega (o sale) de un aeropuerto del plan y le asocia ese aeropuerto. Nunca se da por bueno un vuelo a
 * otro aeropuerto: con código fuera del plan se descarta (un vuelo a Viena no es un vuelo a Bratislava); sin código solo se acepta
 * si el plan tiene un único aeropuerto (el actor solo pudo devolver ese); con varios no se puede saber cuál es y se descarta.
 * `pedido` comprueba además el otro extremo (el aeropuerto del viajero) y el día de salida: si el proveedor declara otro distinto del
 * solicitado, el vuelo se descarta; si no lo declara, no se afirma nada y se conserva.
 */
export function verificarAeropuertos(registros: any[], plan: PlanAeropuertos, extremo: 'llegada' | 'salida', pedido?: { otroExtremo: string; fecha: string }) {
  const validos: any[] = [];
  const descartados = { aeropuerto_distinto: 0, aeropuerto_no_identificado: 0, fecha_distinta: 0 };
  const ejemplos: string[] = [];
  for (const r of registros) {
    if (pedido) {
      const otro = codigoExtremoDeRegistro(r, extremo === 'llegada' ? 'salida' : 'llegada');
      if (otro && otro !== pedido.otroExtremo.toUpperCase()) { descartados.aeropuerto_distinto += 1; if (ejemplos.length < 3) ejemplos.push(otro); continue; }
      const dia = fechaSalidaDeRegistro(r);
      if (dia && dia !== pedido.fecha) { descartados.fecha_distinta += 1; continue; }
    }
    const codigo = codigoExtremoDeRegistro(r, extremo);
    const info = codigo ? aeropuertoDelPlan(plan, codigo) : (plan.aeropuertos.length === 1 ? plan.aeropuertos[0]! : null);
    if (info) { infoAeropuertoDeRegistro.set(r, info); validos.push(r); continue; }
    if (codigo) { descartados.aeropuerto_distinto += 1; if (ejemplos.length < 3) ejemplos.push(codigo); } else descartados.aeropuerto_no_identificado += 1;
  }
  return { validos, descartados, ejemplos };
}

function infoDe(registro: any): AeropuertoDeBusqueda | null {
  return registro && typeof registro === 'object' ? infoAeropuertoDeRegistro.get(registro) ?? null : null;
}

function textoDistancia(a: AeropuertoDeBusqueda): string {
  return a.distanciaKm === null ? '' : `, a unos ${a.distanciaKm} km (línea recta aproximada)`;
}

/* =========================================================
   ORQUESTACIÓN CON ESTADO EXPLÍCITO
   ========================================================= */

export type EstadoVuelos = 'ok' | 'parcial' | 'sin_resultados' | 'error_proveedor' | 'error_parametros';
export type DireccionVuelo = 'ida' | 'vuelta';

export interface ParametrosVuelos {
  origen: string;
  destino: string;
  fechaIda: string;
  fechaVuelta: string;
  pasajeros: number;
  aeropuertoDestino?: string | undefined;
  destinoRegreso?: string | undefined;
}

export interface ResultadoVuelos {
  origen: string;
  destino: string;
  destinoRegreso?: string;
  aeropuertoDestino: string;
  aeropuertoOrigen: string;
  fechaIda: string;
  fechaVuelta: string;
  pasajeros: number;
  /** Lo que se buscó: con fecha de vuelta, «ida_vuelta»; sin ella, «solo_ida». */
  tipoViaje?: 'ida_vuelta' | 'solo_ida';
  estado: EstadoVuelos;
  /** Mensaje del fallo principal; null si no hubo fallo. */
  error: string | null;
  /** Direcciones cuya consulta FALLÓ (no confundir con "sin resultados"). */
  direccionesConError: DireccionVuelo[];
  /** Avisos legibles (p. ej. "no se pudo consultar la vuelta"). */
  avisos: string[];
  /** Frase determinista (lo realmente obtenido) que el chat debe usar para contar el resultado: no se deduce de las tarjetas. */
  resumen?: string;
  vuelos: any[];
  /** Datos técnicos de la búsqueda (candidatos, descartes por incoherencia, rango de precios). Sin secretos. */
  diagnostico?: Record<string, unknown>;
}

export interface DependenciasVuelos {
  buscar?: (params: BuscarVuelosApifyParams) => Promise<Record<string, any>[]>;
}

/** Tramos que se combinan por dirección (los mejores por valor tras descartar los incoherentes; NO los primeros del proveedor). */
const MAX_TRAMOS_POR_DIRECCION = 8;

export function precioDeRegistro(registro: any): number {
  return parsearPrecioApify(registro?.price ?? registro?.totalPrice ?? registro?.total_price ?? registro?.priceTotal ?? 0);
}

function conPrecio(registros: any[]): any[] {
  return registros.filter((registro) => precioDeRegistro(registro) > 0);
}

function redactar(mensaje: string): string {
  return mensaje
    .replace(/apify_api_[A-Za-z0-9]+/g, '[REDACTED]')
    .replace(/(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/(token["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
}

function mensajeDe(razon: unknown): string {
  return redactar(razon instanceof Error ? razon.message : String(razon));
}

/**
 * Explicación para el VIAJERO de por qué falló una dirección: sin límites internos, identificadores ni errores de infraestructura.
 * El motivo técnico exacto queda en diagnostico.fallos (datos internos) y en el log del servidor.
 */
export function motivoLlano(razon: unknown): string {
  const t = mensajeDe(razon).toLowerCase();
  if (/concurrent|simult|429|too many|rate|límite|limit|quota|cuota|crédit|credit/.test(t)) return 'el proveedor de vuelos estaba saturado en ese momento';
  if (/sigue ejecut|running|timeout|timed|tiempo|tard/.test(t)) return 'el proveedor tardó demasiado en responder';
  if (/no se reconocieron|estructura|json/.test(t)) return 'el proveedor devolvió una respuesta que no se ha podido interpretar';
  return 'el proveedor no pudo completar la búsqueda';
}

function esErrorDeParametros(razon: unknown): boolean {
  return razon instanceof ErrorVuelos && (razon.codigo === 'parametros' || razon.codigo === 'configuracion');
}

export async function buscarVuelosConEstado(
  p: ParametrosVuelos,
  dependencias: DependenciasVuelos = {},
): Promise<ResultadoVuelos> {
  const resultado = await buscarVuelosConEstadoInterno(p, dependencias);
  // La web recibe los vuelos como datos (no como markdown escrito por el modelo): se registran para la respuesta de /api/chat.
  registrarBloque(bloqueVuelos(resultado));
  return resultado;
}

async function buscarVuelosConEstadoInterno(
  pedido: ParametrosVuelos,
  dependencias: DependenciasVuelos = {},
): Promise<ResultadoVuelos> {
  // Tipo de viaje elegido por el usuario en la web (tipo-viaje.ts): el servidor lo impone, diga lo que diga el modelo.
  //  - «Solo ida»: nunca se consulta el sentido de vuelta ni se arma un itinerario abierto.
  //  - «Ida y vuelta» elegido expresamente: sin fecha de vuelta no se busca nada (no se degrada en silencio a solo ida).
  const tipoElegido = tipoViajeActual();
  const p: ParametrosVuelos = tipoElegido === 'solo_ida' ? { ...pedido, fechaVuelta: '', destinoRegreso: undefined } : pedido;
  if (tipoElegido === 'ida_vuelta' && !p.fechaVuelta) {
    const error = 'La búsqueda es de ida y vuelta, pero falta la fecha de vuelta. Indica la fecha de vuelta o elige «Solo ida».';
    return {
      origen: p.origen, destino: p.destino, aeropuertoDestino: p.aeropuertoDestino?.toUpperCase() ?? p.destino, aeropuertoOrigen: p.origen,
      fechaIda: p.fechaIda, fechaVuelta: '', pasajeros: p.pasajeros, tipoViaje: 'ida_vuelta',
      estado: 'error_parametros', error, direccionesConError: [], avisos: [error], vuelos: [],
    };
  }
  const buscar = dependencias.buscar ?? buscarVuelosApify;
  // El aeropuerto se resuelve AQUÍ, con el nombre original que escribió el modelo (nunca traducido antes), y se envía al
  // proveedor como código IATA. Si el usuario eligió el destino en el autocompletado, el servidor impone su aeropuerto:
  // el modelo no puede sustituirlo con un código inventado en aeropuertoDestino.
  const aeropuertoIndicado = p.aeropuertoDestino?.trim();
  const resolver = (texto: string, campo: string, indicado?: string): AeropuertoResuelto | ErrorVuelos => {
    try {
      const fijado = aeropuertoFijadoPara(texto) ?? (indicado ? aeropuertoFijadoPara(indicado) : undefined);
      if (fijado) return fijado;
      return resolverAeropuertoVuelo(indicado || texto, campo);
    } catch (e) {
      return e instanceof ErrorVuelos ? e : new ErrorVuelos('parametros', e instanceof Error ? e.message : String(e));
    }
  };
  const apOrigen = resolver(p.origen, 'origen');
  const apDestino = resolver(p.destino, 'destino', aeropuertoIndicado);
  const apRegreso = p.destinoRegreso ? resolver(p.destinoRegreso, 'destino de regreso') : apDestino;
  const destinoBusqueda = p.destino;
  const errorResolucion = [apOrigen, apDestino, apRegreso].find((x): x is ErrorVuelos => x instanceof ErrorVuelos);
  const iata = (x: AeropuertoResuelto | ErrorVuelos) => (x instanceof ErrorVuelos ? '' : x.iata);
  const origenProveedor = iata(apOrigen);
  const destinoProveedor = iata(apDestino);
  const regresoProveedor = iata(apRegreso);
  const hayVuelta = Boolean(p.fechaVuelta);
  const abierto = Boolean(p.destinoRegreso);
  const origenVuelta = p.destinoRegreso || destinoBusqueda;

  const base = {
    origen: p.origen,
    destino: p.destino,
    ...(p.destinoRegreso ? { destinoRegreso: p.destinoRegreso } : {}),
    // Códigos IATA realmente enviados al proveedor (vacío si no se pudo resolver el aeropuerto).
    aeropuertoDestino: destinoProveedor || aeropuertoIndicado?.toUpperCase() || p.destino,
    aeropuertoOrigen: origenProveedor || p.origen,
    fechaIda: p.fechaIda,
    fechaVuelta: p.fechaVuelta,
    pasajeros: p.pasajeros,
    tipoViaje: hayVuelta ? 'ida_vuelta' as const : 'solo_ida' as const,
  };

  if (errorResolucion) {
    return {
      ...base, estado: 'error_parametros', error: errorResolucion.message, direccionesConError: [], avisos: [errorResolucion.message], vuelos: [],
    };
  }
  // Mismo aeropuerto en los dos extremos de un sentido (BOG→BOG): no es un vuelo. Se rechaza ANTES de llamar al proveedor, con un
  // mensaje que dice qué dato corregir (en un viaje multidestino suele ser un origen que coincide con la primera ciudad).
  const tramoSinSentido = origenProveedor === destinoProveedor
    ? { de: p.origen, a: p.destino, iata: origenProveedor, campo: 'destino' }
    : hayVuelta && regresoProveedor === origenProveedor
      ? { de: p.destinoRegreso || p.destino, a: p.origen, iata: origenProveedor, campo: abierto ? 'destino de regreso' : 'destino' }
      : null;
  if (tramoSinSentido) {
    const error = `El origen («${tramoSinSentido.de}») y el destino («${tramoSinSentido.a}») usan el mismo aeropuerto (${tramoSinSentido.iata}): no hay vuelo que buscar. Indica un origen distinto del ${tramoSinSentido.campo}; si no tienes que volar hasta allí, pídeme solo hoteles y actividades.`;
    return { ...base, estado: 'error_parametros', error, direccionesConError: [], avisos: [error], vuelos: [] };
  }
  const avisosAeropuerto: string[] = [apOrigen, apDestino, apRegreso]
    .filter((x): x is AeropuertoResuelto => !(x instanceof ErrorVuelos) && !!x.aviso)
    .map((x) => x.aviso!);

  // Aeropuertos de cada extremo (aeropuertos-cercanos.ts): aeropuerto elegido → solo ese; ciudad elegida → su principal más los
  // cercanos que haya en el catálogo. El origen no se amplía. Siguen siendo UNA ejecución del actor por sentido (códigos con comas).
  const planDestino = planAeropuertos(apDestino as AeropuertoResuelto, p.destino);
  const planRegreso = abierto ? planAeropuertos(apRegreso as AeropuertoResuelto, p.destinoRegreso!) : planDestino;
  const planOrigen = planAeropuertos({ ...(apOrigen as AeropuertoResuelto), alcance: 'aeropuerto' }, p.origen);
  const variosDestino = planDestino.aeropuertos.length > 1;
  const variosRegreso = planRegreso.aeropuertos.length > 1;
  for (const a of planDestino.aeropuertos.slice(1)) {
    avisosAeropuerto.push(`Además de ${planDestino.aeropuertos[0]!.iata}, se han buscado vuelos a ${a.nombre ?? a.iata} (${a.iata})${textoDistancia(a)} por ser un aeropuerto ${a.relacion === 'propio' ? 'de la misma ciudad' : 'cercano'} a ${p.destino}. Cada vuelo indica su aeropuerto real.`);
  }

  // Las dos direcciones son independientes: se lanzan a la vez y un fallo de una no cancela la otra.
  const [rIda, rVuelta] = await Promise.allSettled([
    buscar({ origen: origenProveedor, destino: destinoProveedor, fechaIda: p.fechaIda, pasajeros: p.pasajeros, ...(variosDestino ? { aeropuertosDestino: codigosDelPlan(planDestino) } : {}) }),
    hayVuelta
      ? buscar({ origen: regresoProveedor, destino: origenProveedor, fechaIda: p.fechaVuelta, pasajeros: p.pasajeros, ...(variosRegreso ? { aeropuertosOrigen: codigosDelPlan(planRegreso) } : {}) })
      : Promise.resolve([] as Record<string, any>[]),
  ]);

  const fallos: Array<{ direccion: DireccionVuelo; razon: unknown }> = [];
  if (rIda.status === 'rejected') fallos.push({ direccion: 'ida', razon: rIda.reason });
  if (hayVuelta && rVuelta.status === 'rejected') fallos.push({ direccion: 'vuelta', razon: rVuelta.reason });

  const idaCruda = rIda.status === 'fulfilled' ? rIda.value : [];
  const vueltaCruda = rVuelta.status === 'fulfilled' ? rVuelta.value : [];
  // Itinerarios con datos incoherentes (duración imposible, escalas de más de 24 h…) no se presentan como opciones normales.
  // La decisión no depende del precio. Después, los tramos que quedan se ordenan por valor y se combinan los mejores.
  const vIda = verificarAeropuertos(conPrecio(idaCruda), planDestino, 'llegada', { otroExtremo: origenProveedor, fecha: p.fechaIda });
  const vVuelta = verificarAeropuertos(conPrecio(vueltaCruda), planRegreso, 'salida', { otroExtremo: origenProveedor, fecha: p.fechaVuelta });
  const valorDeRegistro = (r: any) => ({ precio: precioDeRegistro(r), minutos: duracionDeclaradaMinutos(r), escalas: numeroEscalas(r) });
  // La coherencia se evalúa por aeropuerto (BTS y VIE no se comparan entre sí); el orden de los tramos es por grupos de aeropuerto.
  const evIda = evaluarCoherenciaPorAeropuerto(vIda.validos, (r) => infoDe(r)?.iata ?? '');
  const evVuelta = evaluarCoherenciaPorAeropuerto(vVuelta.validos, (r) => infoDe(r)?.iata ?? '');
  const ordenarTramos = (lista: any[]) => ordenarPorGrupoAeropuerto(lista, valorDeRegistro, (r) => infoDe(r)?.relacion, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
  const idaValida = ordenarTramos(evIda.coherentes);
  const vueltaValida = ordenarTramos(evVuelta.coherentes);
  const nDescartados = evIda.descartados.length + evVuelta.descartados.length;
  const nOtroAeropuerto = vIda.descartados.aeropuerto_distinto + vVuelta.descartados.aeropuerto_distinto;
  const nSinAeropuerto = vIda.descartados.aeropuerto_no_identificado + vVuelta.descartados.aeropuerto_no_identificado;
  const nOtraFecha = vIda.descartados.fecha_distinta + vVuelta.descartados.fecha_distinta;
  // Vuelos sin tarifa: los que ya apartó la lectura del dataset y los que llegan aquí sin un precio utilizable.
  const sinPrecioDe = (cruda: any[]) => (Number(muestraDelActor(cruda)?.vuelosSinPrecio) || 0) + cruda.length - conPrecio(cruda).length;
  const nSinPrecio = { ida: sinPrecioDe(idaCruda), vuelta: sinPrecioDe(vueltaCruda) };
  const diagnostico: Record<string, unknown> = {
    pasajerosEnviados: p.pasajeros,
    candidatos: { ida: idaCruda.length, vuelta: vueltaCruda.length },
    conPrecio: { ida: conPrecio(idaCruda).length, vuelta: conPrecio(vueltaCruda).length },
    sinPrecio: nSinPrecio,
    descartadosPorIncoherencia: { ida: contarMotivos(evIda.descartados), vuelta: contarMotivos(evVuelta.descartados) },
    coherenciaPorAeropuerto: { ida: evIda.porAeropuerto, vuelta: evVuelta.porAeropuerto },
    ejemplosDescartados: [...evIda.descartados, ...evVuelta.descartados].slice(0, 3).map((d) => ({ motivo: d.motivo as MotivoIncoherencia, detalle: d.detalle })),
    precioProveedor: { ida: resumenNumeros(idaCruda.map(precioDeRegistro)), vuelta: resumenNumeros(vueltaCruda.map(precioDeRegistro)) },
    monedas: [...new Set([...idaCruda, ...vueltaCruda].map((r: any) => String(r?.currency ?? '')).filter(Boolean))],
    actor: { ida: muestraDelActor(idaCruda), vuelta: muestraDelActor(vueltaCruda) },
    fallos: fallos.map((f) => ({ direccion: f.direccion, motivo: mensajeDe(f.razon).slice(0, 400) })),
    aeropuertos: {
      alcanceDestino: planDestino.alcance,
      enviadosIda: { salida: planOrigen.aeropuertos.map((a) => a.iata), llegada: codigosDelPlan(planDestino) },
      enviadosVuelta: { salida: codigosDelPlan(planRegreso), llegada: planOrigen.aeropuertos.map((a) => a.iata) },
      descartadosPorAeropuerto: { ida: vIda.descartados, vuelta: vVuelta.descartados },
      ...(vIda.ejemplos.length || vVuelta.ejemplos.length ? { codigosInesperados: [...new Set([...vIda.ejemplos, ...vVuelta.ejemplos])] } : {}),
    },
  };

  const avisos: string[] = [];
  if (nDescartados > 0) avisos.push(`Se omitieron ${nDescartados} itinerario${nDescartados === 1 ? '' : 's'} del proveedor por datos incoherentes (por ejemplo, duraciones o esperas imposibles); no se muestran como opciones normales.`);
  if (nOtroAeropuerto > 0) avisos.push(`Se omitieron ${nOtroAeropuerto} vuelo${nOtroAeropuerto === 1 ? '' : 's'} del proveedor que llegaban o salían de un aeropuerto distinto de los buscados; no se presentan como vuelos a ${p.destino}.`);
  if (nOtraFecha > 0) avisos.push(`Se omitieron ${nOtraFecha} vuelo${nOtraFecha === 1 ? '' : 's'} del proveedor con una fecha de salida distinta de la solicitada.`);
  if (nSinPrecio.ida + nSinPrecio.vuelta > 0) avisos.push(`El proveedor también listó vuelos sin precio publicado (${[nSinPrecio.ida ? `${nSinPrecio.ida} de ida` : '', nSinPrecio.vuelta ? `${nSinPrecio.vuelta} de vuelta` : ''].filter(Boolean).join(' y ')}), que no se muestran. Puedes consultarlos en Google Flights.`);
  if (nSinAeropuerto > 0) avisos.push(`Se omitieron ${nSinAeropuerto} vuelo${nSinAeropuerto === 1 ? '' : 's'} del proveedor sin aeropuerto de llegada o salida identificable (no se puede saber a cuál de los buscados corresponden).`);
  for (const f of fallos) {
    console.warn('[VUELOS_DIAG] Dirección sin consultar', JSON.stringify({ direccion: f.direccion, motivo: mensajeDe(f.razon).slice(0, 300) }));
    avisos.push(`No se pudo consultar la ${f.direccion}: ${motivoLlano(f.razon)}. Puedes repetir la búsqueda en unos minutos.`);
  }
  const direccionesConError = fallos.map((f) => f.direccion);

  const ctxIda = { origen: p.origen, destino: destinoBusqueda, fechaIda: p.fechaIda, fechaVuelta: '', pasajeros: p.pasajeros };
  const soloIda = () => idaValida.map((registro: any) => ({
    ...normalizarVueloIdaVuelta(registro, ctxIda), esIdaVuelta: false, tipo: 'Solo ida', aeropuertoDestino: infoDe(registro),
  }));
  const soloVuelta = () => vueltaValida.map((registro: any) => {
    const n = normalizarVueloIdaVuelta(registro, {
      origen: origenVuelta, destino: p.origen, fechaIda: p.fechaVuelta, fechaVuelta: '', pasajeros: p.pasajeros,
    });
    return { ...n, escalasVuelta: n.escalasIda, esIdaVuelta: false, tipo: 'Solo vuelta', aeropuertoDestino: infoDe(registro), ida: { fecha: '', segmentos: [], duracionMinutos: 0 }, vuelta: { ...n.ida, fecha: p.fechaVuelta } };
  });
  // Orden por grupos de aeropuerto: primero las opciones al aeropuerto solicitado (por valor: lo que ninguna otra supera a la vez en
  // precio, duración y escalas va delante) y DESPUÉS las alternativas cercanas, siempre identificadas (ver vuelos-calidad.ts).
  const ordenar = (lista: any[]) => {
    const validos = lista.filter((v) => Number.isFinite(v.precioTotal) && v.precioTotal > 0);
    const valor = (v: any) => ({ precio: v.precioTotal, minutos: (v.ida?.duracionMinutos || 0) && (v.vuelta?.duracionMinutos || 0) ? v.ida.duracionMinutos + v.vuelta.duracionMinutos : (v.ida?.duracionMinutos || v.vuelta?.duracionMinutos || 0), escalas: Number.isFinite(v.escalasIda) ? v.escalasIda + (v.vuelta?.segmentos?.length ? (Number.isFinite(v.escalasVuelta) ? v.escalasVuelta : 0) : 0) : null });
    const relacion = (v: any) => v.aeropuertoDestino?.relacion;
    const top = ordenarPorGrupoAeropuerto(validos, valor, relacion, MAX_OPCIONES);
    // Más variedad sin más consultas: las plazas ya existentes incluyen la mejor opción directa, de 1 escala y de 2 o más, si las hay.
    const todas = ordenarPorGrupoAeropuerto(validos, valor, relacion, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    const peorSentido = (v: any) => { const a = Number.isFinite(v.escalasIda) ? v.escalasIda : null, b = v.vuelta?.segmentos?.length && Number.isFinite(v.escalasVuelta) ? v.escalasVuelta : null; return a === null && b === null ? null : Math.max(a ?? 0, b ?? 0); };
    return conVariedadDeEscalas(top, todas, peorSentido, (v) => relacion(v) === 'cercano' ? 'cercano' : 'solicitado');
  };

  // Resumen por aeropuerto de lo que se muestra (códigos reales, nunca el texto pedido): permite comprobar de un vistazo cuántas
  // opciones hay al aeropuerto solicitado y cuántas en alternativas, sin acceso a los logs.
  const resumenPorAeropuerto = (vuelos: any[]) => {
    const g: Record<string, { relacion: string; distanciaKm: number | null; opciones: number; precioMinimo: number | null }> = {};
    for (const v of vuelos) {
      const a = v.aeropuertoDestino as AeropuertoDeBusqueda | null;
      const k = a?.iata ?? '?';
      const x = g[k] ?? (g[k] = { relacion: a?.relacion ?? 'desconocida', distanciaKm: a?.distanciaKm ?? null, opciones: 0, precioMinimo: null });
      x.opciones += 1;
      x.precioMinimo = x.precioMinimo === null ? v.precioTotal : Math.min(x.precioMinimo, v.precioTotal);
    }
    return g;
  };
  const resumenDe = (estado: EstadoVuelos, vuelos: any[]): string => {
    const idaVuelo = `ida (${p.origen} → ${p.destino}, ${p.fechaIda})`;
    const vueltaVuelo = `vuelta (${origenVuelta} → ${p.origen}, ${p.fechaVuelta})`;
    const completos = vuelos.filter((v) => v.esIdaVuelta).length;
    const soloDeIda = vuelos.filter((v) => v.tipo === 'Solo ida').length;
    const soloDeVuelta = vuelos.filter((v) => v.tipo === 'Solo vuelta').length;
    if (estado === 'error_parametros' || estado === 'error_proveedor') return 'No se ha obtenido ningún vuelo: la búsqueda no se pudo completar. No hay opciones ni precios.';
    if (estado === 'sin_resultados') return 'El proveedor no ha devuelto vuelos con precio para estas fechas.';
    if (!hayVuelta) return `${vuelos.length} opción(es) de solo ida, ${p.origen} → ${p.destino}, ${p.fechaIda}.`;
    if (completos) return `${completos} itinerario(s) completo(s) de ida y vuelta con precio total (ida + vuelta del mismo aeropuerto).`;
    const faltaIda = soloDeVuelta > 0 && soloDeIda === 0, faltaVuelta = soloDeIda > 0 && soloDeVuelta === 0;
    if (faltaIda) return `INFORMACIÓN PARCIAL: solo se han obtenido vuelos de ${vueltaVuelo}. NO se han obtenido vuelos de ${idaVuelo}. No hay ningún itinerario completo ni precio total del viaje.`;
    if (faltaVuelta) return `INFORMACIÓN PARCIAL: solo se han obtenido vuelos de ${idaVuelo}. NO se han obtenido vuelos de ${vueltaVuelo}. No hay ningún itinerario completo ni precio total del viaje.`;
    return `INFORMACIÓN PARCIAL: hay vuelos de ${idaVuelo} y de ${vueltaVuelo}, pero ninguna combinación completa válida. No hay precio total del viaje.`;
  };
  const resultado = (estado: EstadoVuelos, vuelos: any[], error: string | null): ResultadoVuelos => ({
    ...base, estado, error, direccionesConError, avisos: [...new Set(avisosAeropuerto), ...avisos], resumen: resumenDe(estado, vuelos), vuelos,
    diagnostico: { ...diagnostico, mostradosPorAeropuerto: resumenPorAeropuerto(vuelos) },
  });

  /** Aeropuertos con vuelos en un solo sentido: no forman un viaje completo, pero no se ocultan en silencio. */
  const avisosSinPareja = (idas: any[], vueltas: any[]): string[] => {
    const codigosDe = (l: any[]) => new Set(l.map((r) => infoDe(r)?.iata ?? ''));
    const sueltos = (lista: any[], otros: Set<string>, sentido: DireccionVuelo) => [...codigosDe(lista)].filter((iata) => iata && !otros.has(iata)).map((iata) => {
      const suyos = lista.filter((r) => infoDe(r)?.iata === iata);
      const barato = suyos.reduce((a, b) => (precioDeRegistro(b) < precioDeRegistro(a) ? b : a));
      const moneda = monedaIso(barato.currency) ?? monedaDesdeTexto(barato.price);
      const desde = moneda && monedaComun(suyos.map((r) => monedaIso(r.currency) ?? monedaDesdeTexto(r.price) ?? '')) ? `, desde ${precioDeRegistro(barato)} ${moneda} en total por ese sentido` : '';
      const nombre = `${infoDe(suyos[0])?.nombre ?? iata} (${iata})`;
      return sentido === 'ida'
        ? `También hay ${suyos.length} vuelo${suyos.length === 1 ? '' : 's'} de ida a ${nombre}${desde}, pero no se ha encontrado una vuelta válida desde ese aeropuerto el ${p.fechaVuelta}, así que no se muestran como viaje completo. Prueba con otra fecha de vuelta.`
        : `También hay ${suyos.length} vuelo${suyos.length === 1 ? '' : 's'} de vuelta desde ${nombre}${desde}, pero no se ha encontrado una ida válida a ese aeropuerto el ${p.fechaIda}, así que no se muestran como viaje completo. Prueba con otra fecha de ida.`;
    });
    return [...sueltos(idas, codigosDe(vueltas), 'ida'), ...sueltos(vueltas, codigosDe(idas), 'vuelta')];
  };

  // Solo ida solicitada (sin fecha de vuelta).
  if (!hayVuelta) {
    if (fallos.length) return resultado(esErrorDeParametros(fallos[0]!.razon) ? 'error_parametros' : 'error_proveedor', [], avisos[0] ?? null);
    const lista = ordenar(soloIda());
    return resultado(lista.length ? 'ok' : 'sin_resultados', lista, null);
  }

  // Ambas direcciones consultadas con éxito.
  if (!fallos.length) {
    if (idaValida.length && vueltaValida.length) {
      // Los mejores tramos POR AEROPUERTO (con un solo aeropuerto es lo de siempre: los mejores por valor). Una ida y una vuelta de
      // la misma ciudad solo se combinan si usan el mismo aeropuerto: llegar a Viena y volver desde Bratislava no es un viaje de
      // ida y vuelta. En itinerarios abiertos (otra ciudad de regreso) no hay nada que casar.
      const mejoresPorAeropuerto = (lista: any[]) => {
        const cuenta = new Map<string, number>();
        return lista.filter((r) => {
          const k = infoDe(r)?.iata ?? '';
          const n = cuenta.get(k) ?? 0;
          cuenta.set(k, n + 1);
          return n < MAX_TRAMOS_POR_DIRECCION;
        });
      };
      const ctxCombinar = abierto
        ? { origen: p.origen, destino: p.destino, destinoRegreso: p.destinoRegreso!, fechaIda: p.fechaIda, fechaVuelta: p.fechaVuelta, pasajeros: p.pasajeros }
        : { origen: p.origen, destino: destinoBusqueda, destinoRegreso: destinoBusqueda, fechaIda: p.fechaIda, fechaVuelta: p.fechaVuelta, pasajeros: p.pasajeros };
      let sinCasar = 0;
      const combinados = mejoresPorAeropuerto(idaValida).flatMap((ida: any) =>
        mejoresPorAeropuerto(vueltaValida).flatMap((vuelta: any) => {
          if (!abierto && infoDe(ida)?.iata !== infoDe(vuelta)?.iata) { sinCasar += 1; return []; }
          return [{ ...combinarItinerarioAbierto(ida, vuelta, ctxCombinar), aeropuertoDestino: infoDe(ida) }];
        }));
      const compatibles = combinados.filter((c: any) => !c.monedasDistintas);
      if (compatibles.length < combinados.length) avisos.push('Se omitieron combinaciones de ida y vuelta cuyos precios vienen en monedas distintas (no se suman ni se convierten).');
      const lista = ordenar(compatibles);
      if (!abierto && combinados.length) avisos.push(...avisosSinPareja(idaValida, vueltaValida));
      if (lista.length) return resultado('ok', lista, null);
      if (!combinados.length && sinCasar > 0) {
        avisos.push(`Hay vuelos de ida y de vuelta, pero ninguna ida y vuelta usa el mismo aeropuerto de ${p.destino}; se muestran por separado y no se presentan como un viaje de ida y vuelta.`);
        return resultado('parcial', ordenar([...soloIda(), ...soloVuelta()]), null);
      }
    }
    // Una dirección respondió pero sin ningún vuelo con precio: se conservan las opciones válidas de la otra.
    if (idaValida.length || vueltaValida.length) {
      const sinResultados = idaValida.length ? 'vuelta' : 'ida';
      const brutos = conPrecio(sinResultados === 'ida' ? idaCruda : vueltaCruda).length;
      avisos.push(brutos > 0
        ? `De los ${brutos} vuelo${brutos === 1 ? '' : 's'} con precio que devolvió el proveedor para la ${sinResultados}, ninguno tiene datos coherentes (ver detalle); no hay itinerario completo de ida y vuelta y se muestran solo los de la otra dirección.`
        : `El proveedor no devolvió vuelos con precio para la ${sinResultados}; no hay itinerario completo de ida y vuelta y se muestran solo los de la otra dirección.`);
      return resultado('parcial', ordenar(idaValida.length ? soloIda() : soloVuelta()), null);
    }
    return resultado('sin_resultados', [], null);
  }

  // Alguna dirección ha FALLADO.
  const disponibles = ordenar([...(rIda.status === 'fulfilled' ? soloIda() : []), ...(rVuelta.status === 'fulfilled' ? soloVuelta() : [])]);
  if (disponibles.length) return resultado('parcial', disponibles, avisos[0] ?? null);
  const todoParametros = fallos.every((f) => esErrorDeParametros(f.razon));
  return resultado(todoParametros ? 'error_parametros' : 'error_proveedor', [], avisos.join(' | '));
}
