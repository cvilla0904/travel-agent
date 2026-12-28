/**
 * Aeropuertos de una búsqueda de vuelos: ciudad elegida, aeropuerto elegido y alternativas cercanas.
 *
 * Contrato del actor (johnvc/google-flights-data-scraper-flight-and-price-search, documentación de Apify): `departure_id` y
 * `arrival_id` aceptan SOLO códigos de aeropuerto, y varios separados por comas se buscan «en una sola ejecución»
 * («JFK,EWR» → «CDG,AMS,FCO»). No admite nombres de ciudad ni identificadores geográficos, no devuelve aeropuertos cercanos
 * ni distancias. Por eso Mogavel decide el conjunto de aeropuertos con su catálogo geográfico y lo envía en UNA llamada por
 * sentido (el mismo número de ejecuciones que antes).
 *
 *  - Aeropuerto elegido expresamente (IATA escrito, aeropuerto del autocompletado, «X Airport»): se envía solo ese.
 *  - Ciudad elegida: su aeropuerto principal + hasta MAX_ALTERNATIVOS aeropuertos comerciales. Primero los de la PROPIA ciudad según el
 *    catálogo, estén a la distancia que estén (Tokio → NRT, a 64 km); las plazas que queden, para los de otras ciudades a
 *    ≤ RADIO_ALTERNATIVOS_KM del CENTRO, también de otro país (Bratislava → Viena).
 *  - Las distancias son en línea recta entre las coordenadas del catálogo (aproximadas, no de carretera); el actor no las da.
 *
 * No hay listas por ciudad: la regla es la misma para todas.
 */
import { catalogoGeoActual } from './ciudades.js';
import { distanciaKm } from '../geo/normalizar.js';
import { destinoEditorial } from '../geo/destinos-editoriales.js';
import type { Catalogo } from '../geo/catalogo.js';
import type { AeropuertoResuelto } from './aeropuertos-vuelos.js';

/** Radio desde el centro de la ciudad (≈ una hora por carretera). Bratislava–Viena (VIE) ≈ 40 km. */
export const RADIO_ALTERNATIVOS_KM = 60;
/** Alternativas como máximo además del aeropuerto principal: acota el tamaño de la respuesta y el coste de la ejecución. */
export const MAX_ALTERNATIVOS = 2;

export type RelacionAeropuerto = 'solicitado' | 'propio' | 'cercano';

export interface AeropuertoDeBusqueda {
  iata: string;
  nombre: string | null;
  /** solicitado = el principal que se eligió; propio = otro aeropuerto de la misma ciudad; cercano = aeropuerto de otra ciudad. */
  relacion: RelacionAeropuerto;
  /** Distancia en línea recta al centro de la ciudad pedida (km, aproximada); null si no hay ciudad de referencia. */
  distanciaKm: number | null;
}

export interface PlanAeropuertos {
  alcance: 'aeropuerto' | 'ciudad';
  /** Texto del lugar pedido por el usuario («Bratislava»). */
  lugar: string;
  /** Aeropuertos que se envían al proveedor, el solicitado primero. */
  aeropuertos: AeropuertoDeBusqueda[];
}

export function planAeropuertos(ap: AeropuertoResuelto, lugar: string, catalogo?: Catalogo): PlanAeropuertos {
  const solo = (): PlanAeropuertos => ({
    alcance: 'aeropuerto', lugar,
    aeropuertos: [{ iata: ap.iata, nombre: ap.nombre ?? null, relacion: 'solicitado', distanciaKm: null }],
  });
  if (ap.alcance !== 'ciudad' || !ap.ciudad) return solo();
  // Región editorial (Eje Cafetero): los alternativos son los aeropuertos de acceso declarados de la región, no los «cercanos» a un centro inventado.
  const zona = ap.ciudad.id.startsWith('ed:') ? destinoEditorial(ap.ciudad.id) : undefined;
  if (zona) {
    let c0: Catalogo | undefined = catalogo;
    try { c0 ??= catalogoGeoActual(); } catch { c0 = undefined; }
    return {
      alcance: 'ciudad', lugar,
      aeropuertos: zona.aeropuertos.slice(0, 1 + MAX_ALTERNATIVOS).map((iata, i): AeropuertoDeBusqueda => ({
        iata, nombre: (iata === ap.iata ? ap.nombre : undefined) ?? c0?.aeropuertoPorIata(iata)?.nombre ?? null,
        relacion: i === 0 && iata === ap.iata ? 'solicitado' : 'cercano', distanciaKm: null,
      })),
    };
  }
  let cat = catalogo;
  try { cat ??= catalogoGeoActual(); } catch { return solo(); }
  const ciudad = cat.ciudad(ap.ciudad.id, ap.ciudad.pais);
  if (!ciudad) return solo();

  const km = (a: { lat: number; lon: number }) => Math.round(distanciaKm(ciudad, a));
  const principal = cat.aeropuertoPorIata(ap.iata);
  const candidatos = cat.todosAeropuertos()
    .filter((a) => a.iata !== ap.iata)
    .map((a) => ({ a, km: km(a), propio: a.ciudadId === ciudad.id }))
    .filter((x) => x.propio || x.km <= RADIO_ALTERNATIVOS_KM)
    .sort((x, y) => Number(y.propio) - Number(x.propio) || x.km - y.km || x.a.iata.localeCompare(y.a.iata))
    .slice(0, MAX_ALTERNATIVOS);
  return {
    alcance: 'ciudad', lugar,
    aeropuertos: [
      { iata: ap.iata, nombre: ap.nombre ?? principal?.nombre ?? null, relacion: 'solicitado', distanciaKm: principal ? km(principal) : null },
      ...candidatos.map(({ a, km: d, propio }): AeropuertoDeBusqueda => ({
        iata: a.iata, nombre: a.nombre, relacion: propio ? 'propio' : 'cercano', distanciaKm: d,
      })),
    ],
  };
}

/** Códigos que se envían al actor: «BTS,VIE». */
export function codigosDelPlan(plan: PlanAeropuertos): string[] {
  return plan.aeropuertos.map((a) => a.iata);
}

/** Datos del aeropuerto real de un vuelo respecto al lugar pedido; null si el código no está en el plan (otro aeropuerto). */
export function aeropuertoDelPlan(plan: PlanAeropuertos, iata: string): AeropuertoDeBusqueda | null {
  return plan.aeropuertos.find((a) => a.iata === iata.toUpperCase()) ?? null;
}
