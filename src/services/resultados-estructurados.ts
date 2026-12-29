/**
 * Resultados estructurados de las herramientas (vuelos, hoteles, actividades) para la web.
 *
 * Antes la web reconstruía las tarjetas leyendo con expresiones regulares el markdown que escribía el modelo: si el modelo
 * cambiaba el formato, los resultados reales desaparecían (o se contaban mal). Ahora el SERVIDOR devuelve los datos tal como
 * los entregó la herramienta (normalizados a un esquema estable y versionado) y la web construye las tarjetas directamente
 * de esos datos. El texto del Travel Manager queda solo como explicación y conversación.
 *
 * Cómo se recogen: cada herramienta, al terminar, llama a registrarBloque(); un AsyncLocalStorage creado por la petición de
 * /api/chat (conColectorResultados) los acumula, también cuando la herramienta se ejecuta dentro de un agente anidado.
 * Fuera de una petición, registrarBloque() no hace nada.
 *
 * Reglas del esquema (contrato con la web, versión 1):
 *  - Nunca se inventa un dato: lo que el proveedor no da es null (no 0, no '').
 *  - Cada importe lleva su moneda ISO 4217 (o null = «Moneda no confirmada»). No hay moneda por defecto ni conversión.
 *  - `estado` distingue resultados (ok), parciales, sin resultados y errores del proveedor / de parámetros / internos.
 *  - `total` es el número real de opciones del bloque.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { monedaIso } from './moneda.js';

export const VERSION_RESULTADOS = 1;

export type EstadoBloque = 'ok' | 'parcial' | 'sin_resultados' | 'error_proveedor' | 'error_parametros' | 'error_interno';

export interface ProveedorInfo { id: string; nombre: string }

export interface BloqueBase<T extends 'vuelos' | 'hoteles' | 'actividades', C, O> {
  tipo: T;
  proveedor: ProveedorInfo;
  estado: EstadoBloque;
  /** Fallo del proveedor/parámetros/interno (null si no hubo). Un fallo NO es «sin resultados». */
  error: string | null;
  avisos: string[];
  /** Frase determinista de lo realmente obtenido (vuelos): el chat la usa para no contradecir lo que muestra la web. */
  resumen?: string;
  /** false si el resultado puede estar incompleto (estado parcial). */
  completo: boolean;
  /** Número real de opciones. */
  total: number;
  consulta: C;
  opciones: O[];
  /** Datos técnicos del fallo o de la búsqueda (HTTP, Retry-After, ejecución del actor…). Sin secretos. */
  diagnostico: Record<string, unknown> | null;
  /**
   * Tramo de la ruta multidestino al que pertenece el bloque (tramos-ruta.ts). Ausente = búsqueda de un solo destino o vuelos
   * del viaje completo. Es la clave canónica con la que la web une resultados, selecciones y acciones del chat.
   */
  tramo?: { id: string; rutaId: string; orden: number; ciudad: string; noches?: number } | null;
}

/* ---------- Vuelos ---------- */

export interface Importe { importe: number | null; moneda: string | null }
export interface AeropuertoRef { texto: string; iata: string | null }
export interface SegmentoVuelo {
  salida: { aeropuerto: string; codigo: string | null; hora: string | null };
  llegada: { aeropuerto: string; codigo: string | null; hora: string | null };
  duracionMinutos: number | null;
  aerolinea: string | null;
  numeroVuelo: string | null;
}
export interface TramoVuelo { fecha: string | null; duracionMinutos: number | null; escalas: number | null; diasLlegada: number | null; segmentos: SegmentoVuelo[] }
/**
 * Aeropuerto REAL del lado del destino pedido (llegada de la ida; salida de la vuelta en «Solo vuelta»), según el proveedor.
 * relacion: solicitado = el aeropuerto elegido o principal de la ciudad; propio = otro aeropuerto de la misma ciudad; cercano =
 * aeropuerto de otra ciudad. distanciaKm = línea recta aproximada al centro de la ciudad pedida (catálogo geográfico), nunca del proveedor.
 */
export interface AeropuertoVueloInfo { codigo: string; nombre: string | null; relacion: 'solicitado' | 'propio' | 'cercano'; distanciaKm: number | null }
export interface VueloOpcion {
  id: string;
  aerolineas: string[];
  tipo: string;
  esIdaVuelta: boolean;
  esDirecto: boolean | null;
  precio: Importe & { porPersona: number | null };
  ida: TramoVuelo | null;
  vuelta: TramoVuelo | null;
  aeropuertoDestino: AeropuertoVueloInfo | null;
  enlace: string | null;
  /** true si el enlace es una búsqueda en Google Flights y no una oferta concreta. */
  enlaceEsBusqueda: boolean;
}
export type BloqueVuelos = BloqueBase<'vuelos', {
  origen: AeropuertoRef; destino: AeropuertoRef; destinoRegreso: string | null; fechaIda: string; fechaVuelta: string | null; pasajeros: number;
  /** Lo que se buscó: sin fecha de vuelta es «solo_ida» (sus opciones de un solo sentido son completas para esa búsqueda). */
  tipoViaje: 'ida_vuelta' | 'solo_ida';
}, VueloOpcion>;

/* ---------- Hoteles ---------- */

export interface OfertaHotelDatos {
  /** Identificador estable de la oferta (hotel + proveedor + enlace): lo usa el Trip Builder para conservar la oferta elegida. */
  id: string;
  proveedor: string;
  /** Precio por noche SIN impuestos, tal cual lo publica el proveedor. */
  porNoche: number | null;
  /** Total de la estancia: con impuestos si el dato está respaldado; si no, sin impuestos (ver impuestosIncluidos). */
  total: number | null;
  enlace: string | null;
  moneda: string | null;
  /** Total mostrado (= total) y su equivalente por noche (total / noches); null si no se puede calcular con certeza. */
  totalMostrado: number | null;
  porNocheMostrado: number | null;
  /** true: el total incluye impuestos; false: no los incluye; null: no se sabe. */
  impuestosIncluidos: boolean | null;
  oficial: boolean;
}
export interface HotelOpcion {
  id: string;
  nombre: string;
  tipoAlojamiento: string | null;
  estrellas: number | null;
  valoracion: number | null;
  valoracionEscala: number | null;
  numeroResenas: number | null;
  precio: {
    total: number | null; porNoche: number | null; moneda: string | null;
    disponible: boolean; calculado: boolean; impuestosIncluidos: boolean | null; fuente: string | null;
  };
  habitacion: string | null;
  disponibilidad: string | null;
  cancelacionGratuita: boolean | null;
  cancelacionHasta: string | null;
  zona: string | null;
  distanciaCentro: string | null;
  /** Distancia numérica al centro según el proveedor (km), solo si la facilitó. */
  distanciaCentroKm: number | null;
  /** Categoría textual original del proveedor (p. ej. «Boutique hotel»), tal cual. */
  categoriaProveedor: string | null;
  imagen: string | null;
  enlace: string | null;
  /** true si el enlace es la ficha del proveedor de búsqueda y no una oferta concreta. */
  enlaceEsAlternativo: boolean;
  ofertas: OfertaHotelDatos[];
}
export type BloqueHoteles = BloqueBase<'hoteles', { destino: string; fechaEntrada: string; fechaSalida: string; adultos: number }, HotelOpcion>;

/* ---------- Actividades ---------- */

export interface ActividadOpcion {
  id: string;
  nombre: string;
  tipo: string | null;
  plataforma: string | null;
  /** Precio «desde» orientativo del proveedor. importe null = sin precio (no es 0 ni gratis). */
  precio: Importe & { esGratis: boolean; texto: string | null };
  valoracion: number | null;
  numeroResenas: number | null;
  duracion: string | null;
  cancelacionGratuita: boolean | null;
  ciudadProveedor: string | null;
  enlace: string | null;
}
export type BloqueActividades = BloqueBase<'actividades', { destino: string; tipos: string[] }, ActividadOpcion>;

/**
 * Cambio de la selección pedido por la persona en el chat («quita la actividad de Medellín», «cambia el hotel de Bogotá»).
 * El servidor NO conoce lo elegido en el navegador: solo valida el tramo y envía la acción; es la web quien la aplica sobre el
 * Trip Builder real y quien informa de si se aplicó o no (nunca se da por hecho en el texto del asistente).
 */
export interface AccionSeleccion {
  accion: 'seleccionar' | 'quitar';
  tipo: 'hotel' | 'actividad';
  /** Tramo canónico (tramos-ruta.ts) validado contra la ruta guardada. */
  tramo: { id: string; rutaId: string; orden: number; ciudad: string };
  /** Nombre del hotel/actividad (obligatorio al seleccionar; al quitar, solo si hay varias en el tramo). */
  nombre: string | null;
  /** Proveedor de la oferta de hotel elegida (opcional): desempata ofertas del mismo hotel. */
  proveedor: string | null;
}
export interface BloqueAccion { tipo: 'accion'; accion: AccionSeleccion }

/**
 * Revisión de una ruta (se añadió, quitó, movió o cambió una parada). Dice a la web qué parada de la ruta anterior es cuál en la
 * nueva, para que conserve resultados y selecciones (hoteles, actividades, vuelo) de lo que no cambió. Clave = id de tramo anterior.
 * Sin esto, un `rutaId` nuevo se entendería como otro viaje y se descartaría lo elegido.
 */
export interface RutaRevisada {
  rutaId: string;
  revisionDe: string;
  ciudades: Array<{ orden: number; ciudad: string; dias: number }>;
  equivalencias: Record<string, { id: string; orden: number; fechasCambiadas: boolean }>;
  /** Cambió la primera o la última ciudad: el vuelo elegido puede no corresponder ya a la ruta. */
  vueloAfectado: boolean;
}
export interface BloqueRuta { tipo: 'ruta'; ruta: RutaRevisada }

export type Bloque = BloqueVuelos | BloqueHoteles | BloqueActividades | BloqueAccion | BloqueRuta;

export interface ResultadosChat {
  version: typeof VERSION_RESULTADOS;
  vuelos: BloqueVuelos[];
  hoteles: BloqueHoteles[];
  actividades: BloqueActividades[];
  /** Solo presente cuando la persona pidió cambiar su selección desde el chat. */
  acciones?: AccionSeleccion[];
  /** Documentos que la persona pidió en el chat (hoy solo el PDF del viaje). La web los genera con el mismo mecanismo que el botón de la propuesta. */
  documentos?: Array<{ tipo: 'pdf' }>;
  /** Solo presente cuando la ruta se ha revisado (la web migra resultados y selecciones de lo que no cambió). */
  ruta?: RutaRevisada[];
}

/* =========================================================
   COLECTOR POR PETICIÓN
   ========================================================= */

const almacen = new AsyncLocalStorage<Bloque[]>();

export type EjecucionConColector<T> =
  | { ok: true; valor: T; resultados: ResultadosChat }
  | { ok: false; error: unknown; resultados: ResultadosChat };

/**
 * Ejecuta `fn` recogiendo los bloques que registren las herramientas. Si `fn` falla DESPUÉS de haber obtenido resultados reales
 * de los proveedores, esos resultados no se pierden: se devuelven junto con el error.
 */
export async function conColectorResultados<T>(fn: () => Promise<T>): Promise<EjecucionConColector<T>> {
  const bloques: Bloque[] = [];
  try {
    const valor = await almacen.run(bloques, fn);
    return { ok: true, valor, resultados: agruparBloques(bloques) };
  } catch (error) {
    return { ok: false, error, resultados: agruparBloques(bloques) };
  }
}

export function registrarBloque(bloque: Bloque): void {
  almacen.getStore()?.push(bloque);
}

/** Resultados recogidos hasta ahora en la petición en curso (vacíos fuera de una petición). */
export function resultadosActuales(): ResultadosChat {
  return agruparBloques(almacen.getStore() ?? []);
}

/** Las búsquedas de varias paradas terminan en cualquier orden: los bloques con tramo salen siempre en el orden de la ruta. */
function enOrdenDeRuta<T extends { tramo?: { orden: number } | null }>(lista: T[]): T[] {
  return lista.some((b) => b.tramo) ? [...lista].sort((a, b) => (a.tramo?.orden ?? 0) - (b.tramo?.orden ?? 0)) : lista;
}

export function agruparBloques(bloques: Bloque[]): ResultadosChat {
  const acciones = bloques.filter((b): b is BloqueAccion => b.tipo === 'accion').map((b) => b.accion);
  const rutas = bloques.filter((b): b is BloqueRuta => b.tipo === 'ruta').map((b) => b.ruta);
  return {
    version: VERSION_RESULTADOS,
    vuelos: bloques.filter((b): b is BloqueVuelos => b.tipo === 'vuelos'),
    hoteles: enOrdenDeRuta(bloques.filter((b): b is BloqueHoteles => b.tipo === 'hoteles')),
    actividades: enOrdenDeRuta(bloques.filter((b): b is BloqueActividades => b.tipo === 'actividades')),
    ...(acciones.length ? { acciones } : {}),
    ...(rutas.length ? { ruta: rutas } : {}),
  };
}

export function sinResultados(r: ResultadosChat): boolean {
  return !r.vuelos.length && !r.hoteles.length && !r.actividades.length && !r.acciones?.length && !r.ruta?.length && !r.documentos?.length;
}

/* =========================================================
   UTILIDADES
   ========================================================= */

const huella = (...partes: unknown[]) => createHash('sha1').update(partes.map((p) => String(p ?? '')).join('|')).digest('hex').slice(0, 10);
const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const positivo = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const numeroOnull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const url = (v: unknown): string | null => { const t = texto(v); return t && /^https?:\/\//i.test(t) ? t : null; };

/** Garantiza ids únicos dentro de un bloque (dos opciones idénticas se distinguen con un sufijo). */
function conIdsUnicos<T extends { id: string }>(lista: T[]): T[] {
  const vistos = new Map<string, number>();
  return lista.map((o) => {
    const n = (vistos.get(o.id) ?? 0) + 1;
    vistos.set(o.id, n);
    return n > 1 ? { ...o, id: `${o.id}-${n}` } : o;
  });
}

/* =========================================================
   VUELOS
   ========================================================= */

const ESTADOS_VUELOS = new Set<EstadoBloque>(['ok', 'parcial', 'sin_resultados', 'error_proveedor', 'error_parametros']);

export function bloqueVuelos(r: any): BloqueVuelos {
  const estado: EstadoBloque = ESTADOS_VUELOS.has(r?.estado) ? r.estado : 'error_interno';
  const esIata = (v: unknown) => typeof v === 'string' && /^[A-Z]{3}$/.test(v);
  const tramo = (t: any): TramoVuelo | null => {
    if (!t || !Array.isArray(t.segmentos) || !t.segmentos.length) return null;
    const segmentos: SegmentoVuelo[] = t.segmentos.map((s: any) => ({
      salida: { aeropuerto: String(s.aeropuertoSalida ?? ''), codigo: esIata(s.codigoSalida) ? s.codigoSalida : null, hora: texto(s.horaSalida) },
      llegada: { aeropuerto: String(s.aeropuertoLlegada ?? ''), codigo: esIata(s.codigoLlegada) ? s.codigoLlegada : null, hora: texto(s.horaLlegada) },
      duracionMinutos: positivo(s.duracionMinutos),
      aerolinea: texto(s.aerolinea),
      numeroVuelo: texto(s.numeroVuelo),
    }));
    // Días de diferencia entre la salida y la llegada (el «+1» de Google Flights), solo si el proveedor dio las dos fechas.
    const dia = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN);
    const dd = (dia(t.segmentos[t.segmentos.length - 1]?.fechaLlegada) - dia(t.segmentos[0]?.fechaSalida)) / 86_400_000;
    const diasLlegada = Number.isInteger(dd) && dd >= 0 && dd <= 5 ? dd : null;
    return { fecha: texto(t.fecha), duracionMinutos: positivo(t.duracionMinutos), escalas: null, diasLlegada, segmentos };
  };
  const opciones: VueloOpcion[] = conIdsUnicos((Array.isArray(r?.vuelos) ? r.vuelos : []).map((v: any): VueloOpcion => {
    const ida = tramo(v.ida);
    const vuelta = v.esIdaVuelta === false && !v.vuelta?.segmentos?.length ? null : tramo(v.vuelta);
    if (ida && Number.isFinite(v.escalasIda)) ida.escalas = v.escalasIda;
    if (vuelta && Number.isFinite(v.escalasVuelta)) vuelta.escalas = v.escalasVuelta;
    const enlace = url(v.enlace);
    const importe = positivo(v.precioTotal);
    const ad = v.aeropuertoDestino;
    const aeropuertoDestino: AeropuertoVueloInfo | null = ad && esIata(ad.iata)
      ? { codigo: ad.iata, nombre: texto(ad.nombre), relacion: ad.relacion === 'propio' || ad.relacion === 'cercano' ? ad.relacion : 'solicitado', distanciaKm: Number.isFinite(ad.distanciaKm) ? Number(ad.distanciaKm) : null }
      : null;
    const aerolineas = String(v.aerolinea ?? '').split(/\s*\+\s*/).map((a) => a.trim()).filter(Boolean);
    return {
      id: `vu-${huella(aerolineas.join('+'), v.tipo, ida?.fecha, vuelta?.fecha, ida?.segmentos[0]?.salida.hora, ida?.segmentos[0]?.numeroVuelo, importe, enlace)}`,
      aerolineas,
      tipo: String(v.tipo ?? ''),
      esIdaVuelta: Boolean(v.esIdaVuelta),
      esDirecto: typeof v.esDirecto === 'boolean' ? v.esDirecto : null,
      precio: { importe, moneda: importe === null ? null : monedaIso(v.moneda), porPersona: positivo(v.precioPorPersona) },
      ida,
      vuelta,
      aeropuertoDestino,
      enlace,
      enlaceEsBusqueda: /google\.com\/travel\/flights/i.test(enlace ?? ''),
    };
  }));
  return {
    tipo: 'vuelos',
    proveedor: { id: 'apify-google-flights', nombre: 'Google Flights (Apify)' },
    estado,
    error: estado === 'ok' || estado === 'sin_resultados' ? null : texto(r?.error),
    avisos: Array.isArray(r?.avisos) ? r.avisos.map(String) : [],
    ...(texto(r?.resumen) ? { resumen: String(r.resumen) } : {}),
    completo: estado === 'ok' || estado === 'sin_resultados',
    total: opciones.length,
    consulta: {
      origen: { texto: String(r?.origen ?? ''), iata: esIata(r?.aeropuertoOrigen) ? r.aeropuertoOrigen : null },
      destino: { texto: String(r?.destino ?? ''), iata: esIata(r?.aeropuertoDestino) ? r.aeropuertoDestino : null },
      destinoRegreso: texto(r?.destinoRegreso),
      fechaIda: String(r?.fechaIda ?? ''),
      fechaVuelta: texto(r?.fechaVuelta),
      pasajeros: Number(r?.pasajeros) || 1,
      tipoViaje: texto(r?.fechaVuelta) ? 'ida_vuelta' : 'solo_ida',
    },
    opciones,
    diagnostico: (() => {
      const d = {
        ...(Array.isArray(r?.direccionesConError) && r.direccionesConError.length ? { direccionesConError: r.direccionesConError } : {}),
        ...(r?.diagnostico && typeof r.diagnostico === 'object' ? r.diagnostico : {}),
      };
      return Object.keys(d).length ? d : null;
    })(),
  };
}

/* =========================================================
   HOTELES (Apify / Google Hotels)
   ========================================================= */

/** Noches entre dos fechas «YYYY-MM-DD»; 0 si faltan o no son válidas (entonces no se deriva ningún importe por noche). */
function nochesEntre(entrada: unknown, salida: unknown): number {
  const f = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN);
  const d = (f(salida) - f(entrada)) / 86_400_000;
  return Number.isInteger(d) && d > 0 ? d : 0;
}

/**
 * Texto del fallo de alojamientos para el VIAJERO: sin límites de la plataforma, créditos, tokens ni errores de infraestructura.
 * El mensaje técnico original viaja solo en `diagnostico.mensajeTecnico` (datos internos). Los errores que el viajero sí puede
 * entender o corregir (destino no verificado, parámetros) se conservan.
 */
export function errorHotelesParaViajero(codigo: unknown, original: string | null): string | null {
  switch (codigo) {
    case 'limite_peticiones': case 'limite_uso': case 'autenticacion': case 'configuracion':
      return 'El proveedor de alojamientos no ha podido atender la búsqueda en este momento. Inténtalo de nuevo en unos minutos.';
    case 'api': case 'respuesta_invalida':
      return 'El proveedor de alojamientos no ha devuelto una respuesta utilizable. Inténtalo de nuevo en unos minutos.';
    default: return original;
  }
}

export function bloqueHoteles(r: any, tramo?: BloqueBase<'hoteles', unknown, unknown>['tramo']): BloqueHoteles {
  const estadoCrudo = String(r?.estado ?? '');
  const estado: EstadoBloque = estadoCrudo === 'ok' || estadoCrudo === 'sin_resultados' || estadoCrudo === 'error_proveedor' || estadoCrudo === 'error_interno'
    ? estadoCrudo : 'error_interno';
  const noches = nochesEntre(r?.fechaEntrada, r?.fechaSalida);
  const opciones: HotelOpcion[] = conIdsUnicos((Array.isArray(r?.hoteles) ? r.hoteles : []).map((h: any): HotelOpcion => {
    const total = h.precioDisponible ? positivo(h.precioTotal) : null;
    const porNoche = h.precioDisponible ? positivo(h.precioPorNoche) : null;
    const hayPrecio = total !== null || porNoche !== null;
    const enlaceOferta = url(h.url);
    const enlace = enlaceOferta ?? url(h.urlGoogleHoteles);
    const valoracion = positivo(h.valoracion);
    return {
      id: `ho-${huella(h.nombre, enlace, total, porNoche)}`,
      nombre: String(h.nombre ?? ''),
      tipoAlojamiento: texto(h.tipoAlojamiento),
      estrellas: positivo(h.estrellas),
      valoracion,
      valoracionEscala: valoracion === null ? null : positivo(h.valoracionEscala),
      numeroResenas: positivo(h.numeroResenas),
      precio: {
        total, porNoche,
        moneda: hayPrecio ? monedaIso(h.moneda) : null,
        disponible: hayPrecio,
        calculado: hayPrecio && Boolean(h.precioCalculado),
        impuestosIncluidos: typeof h.impuestosIncluidos === 'boolean' ? h.impuestosIncluidos : null,
        fuente: hayPrecio ? texto(h.fuentePrecio) : null,
      },
      habitacion: texto(h.habitacion),
      disponibilidad: texto(h.disponibilidad),
      cancelacionGratuita: typeof h.cancelacionGratuita === 'boolean' ? (h.cancelacionGratuita ? true : null) : null,
      cancelacionHasta: texto(h.cancelacionHasta),
      zona: texto(h.zona) ?? texto(h.direccion),
      distanciaCentro: texto(h.distanciaCentro) ?? (positivo(h.distanciaCentroKm) !== null ? `${h.distanciaCentroKm} km` : null),
      distanciaCentroKm: positivo(h.distanciaCentroKm),
      categoriaProveedor: texto(h.categoriaOriginal),
      imagen: url(h.imagen),
      enlace,
      enlaceEsAlternativo: !enlaceOferta && enlace !== null,
      ofertas: (Array.isArray(h.ofertas) ? h.ofertas : []).map((o: any): OfertaHotelDatos => {
        const conImpuestos = positivo(o.precioTotalConImpuestos);
        const sinImpuestos = positivo(o.precioTotalSinImpuestos);
        const mostrado = conImpuestos ?? sinImpuestos;
        const enlaceOferta = url(o.url);
        return {
          id: `of-${huella(h.nombre, o.proveedor, enlaceOferta)}`,
          proveedor: String(o.proveedor ?? ''),
          porNoche: positivo(o.precioPorNocheSinImpuestos),
          total: mostrado,
          enlace: enlaceOferta,
          moneda: mostrado !== null || positivo(o.precioPorNocheSinImpuestos) !== null ? monedaIso(h.moneda) : null,
          totalMostrado: mostrado,
          porNocheMostrado: mostrado !== null && noches > 0 ? Math.round((mostrado / noches) * 100) / 100 : null,
          impuestosIncluidos: conImpuestos !== null ? true : sinImpuestos !== null ? false : null,
          oficial: Boolean(o.oficial),
        };
      }).filter((o: OfertaHotelDatos) => o.proveedor || o.enlace),
    };
  }));
  const avisos: string[] = [];
  let detalleInterno: string | null = null;
  if (r?.diagnostico && Number(r.diagnostico.sinPrecio) > 0 && opciones.length) avisos.push(`${r.diagnostico.sinPrecio} alojamiento(s) sin precio publicado por el proveedor.`);
  const fallo = estado === 'error_proveedor' || estado === 'error_interno';
  // «Sin resultados» nunca va sin su motivo comprobable: qué consulta se envió y qué devolvió el proveedor antes de filtrar.
  const dApify = r?.diagnosticoApify;
  const dBase = r?.diagnostico;
  if (estado === 'ok' && opciones.length) {
    const lugarPedido = texto(r?.destino) || 'ese destino';
    const supuesto = dApify?.centroSupuesto;
    if (supuesto?.origen === 'homonimo' && supuesto.lugar) avisos.push(`Hay varios lugares llamados «${lugarPedido}»: se muestran los alojamientos de ${supuesto.lugar}. Si buscabas otro, indica el país o la región.`);
    if (supuesto?.origen === 'inferido') avisos.push(`No se ha podido comprobar la ubicación de ${lugarPedido} en el catálogo de Mogavel. Los alojamientos están en una misma zona, pero revisa su dirección antes de reservar.`);
    const fuera = Number(dApify?.descartadasPaisOUbicacion) || 0;
    if (fuera > 0) avisos.push(fuera === 1 ? 'Se descartó 1 alojamiento del proveedor que no se pudo confirmar en este destino.' : `Se descartaron ${fuera} alojamientos del proveedor que no se pudieron confirmar en este destino.`);
  }
  if (estado === 'sin_resultados') {
    const consulta = texto(dBase?.destinoResuelto);
    const recibidos = Number(dBase?.propiedadesProveedor);
    const descartados = Number(dApify?.descartadasPaisOUbicacion);
    const partes = [
      consulta ? `consulta enviada: «${consulta}»` : null,
      Number.isFinite(recibidos) ? `alojamientos recibidos del proveedor: ${recibidos}` : null,
      Number.isFinite(descartados) && descartados > 0 ? `descartados por país o ubicación: ${descartados}` : null,
    ].filter(Boolean);
    // El detalle técnico (consulta enviada, recibidos, descartados) queda en diagnostico (datos internos): el viajero solo lee el motivo.
    if (partes.length) detalleInterno = partes.join('; ');
    const recibidosN = Number.isFinite(recibidos) ? recibidos : null;
    avisos.push(recibidosN !== null && recibidosN > 0
      ? 'El proveedor devolvió alojamientos, pero ninguno se pudo confirmar como del destino y fechas pedidos, así que no se muestran.'
      : 'El proveedor no ha devuelto alojamientos para estas fechas y este destino.');
  }
  return {
    tipo: 'hoteles',
    ...(tramo ? { tramo } : {}),
    proveedor: { id: 'apify-google-hotels', nombre: 'Google Hotels (Apify)' },
    estado,
    error: fallo ? errorHotelesParaViajero(r?.codigoError, texto(r?.error)) : null,
    avisos,
    completo: !fallo,
    total: opciones.length,
    consulta: { destino: String(r?.destino ?? ''), fechaEntrada: String(r?.fechaEntrada ?? ''), fechaSalida: String(r?.fechaSalida ?? ''), adultos: Number(r?.adultos) || 1 },
    opciones,
    diagnostico: fallo
      ? { mensajeTecnico: texto(r?.error), codigoError: r?.codigoError ?? null, httpStatus: r?.httpStatus ?? null, retryAfter: r?.retryAfter ?? null, etapa: r?.etapaError ?? null, detalleProveedor: r?.detalleProveedor ?? null }
      : (r?.diagnostico ? { ...r.diagnostico, ...(r?.diagnosticoApify ? { apify: r.diagnosticoApify } : {}), ...(detalleInterno ? { detalleBusqueda: detalleInterno } : {}) } : null),
  };
}

/* =========================================================
   ACTIVIDADES
   ========================================================= */

function fechaHoraEspana(iso: unknown): string | null {
  const fecha = typeof iso === 'string' ? new Date(iso) : null;
  if (!fecha || Number.isNaN(fecha.getTime())) return null;
  return new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(fecha).replace(',', ' a las');
}

export function bloqueActividades(r: any, tramo?: BloqueBase<'actividades', unknown, unknown>['tramo']): BloqueActividades {
  const mapa: Record<string, EstadoBloque> = { ok: 'ok', parcial: 'parcial', sin_resultados: 'sin_resultados', error: 'error_proveedor' };
  const estado: EstadoBloque = mapa[String(r?.estado)] ?? 'error_interno';
  const opciones: ActividadOpcion[] = conIdsUnicos((Array.isArray(r?.actividades) ? r.actividades : []).map((a: any): ActividadOpcion => {
    const importe = typeof a.precio === 'number' && Number.isFinite(a.precio) && a.precio > 0 ? a.precio : null;
    const enlace = url(a.url);
    return {
      id: `ac-${huella(a.nombre, enlace, importe)}`,
      nombre: String(a.nombre ?? ''),
      tipo: texto(a.tipo),
      plataforma: texto(a.plataforma),
      precio: {
        importe,
        moneda: importe === null ? null : monedaIso(a.moneda),
        esGratis: Boolean(a.esGratis) && importe === null,
        texto: texto(a.precioTexto),
      },
      valoracion: positivo(a.valoracion),
      numeroResenas: positivo(a.numeroResenas),
      duracion: texto(a.duracion),
      cancelacionGratuita: typeof a.cancelacionGratuita === 'boolean' ? (a.cancelacionGratuita ? true : null) : null,
      ciudadProveedor: texto(a.ciudadProveedor) ?? texto(a.ciudad),
      enlace,
    };
  }));
  const incompleto = estado === 'parcial';
  const avisos = incompleto && texto(r?.mensaje) ? [String(r.mensaje)] : [];
  // Lo que el proveedor devolvió y no se muestra se dice: la pérdida nunca es silenciosa (ver diagnosticoBusqueda).
  const diag = r?.diagnosticoBusqueda;
  const recibidas = Number(diag?.resultadosProveedor) || 0;
  const noMostradas = (Number(diag?.descartadasPorCiudad) || 0) + (Number(diag?.sinTituloOUrl) || 0);
  if (opciones.length > 0 && noMostradas > 0) {
    avisos.push(`El proveedor devolvió ${recibidas} resultado${recibidas === 1 ? '' : 's'}; ${noMostradas} no se muestra${noMostradas === 1 ? '' : 'n'} porque no se pudo verificar que fueran del destino o no tenían título o enlace válido.`);
  }
  // Resultados reutilizados (actividades-cache.ts): los precios son de esa consulta, y se dice cuándo fue.
  const consultados = fechaHoraEspana(r?.proveedor?.reutilizadaDe);
  if (opciones.length > 0 && consultados) avisos.push(`Precios consultados el ${consultados} (hora de España). Confírmalos en Civitatis antes de reservar.`);
  return {
    tipo: 'actividades',
    ...(tramo ? { tramo } : {}),
    proveedor: { id: 'apify-civitatis', nombre: 'Civitatis (Apify)' },
    estado,
    error: estado === 'error_proveedor' || estado === 'error_interno' ? texto(r?.mensaje) : null,
    avisos: estado === 'sin_resultados' && texto(r?.mensaje) ? [String(r.mensaje)] : avisos,
    completo: !incompleto && estado !== 'error_proveedor' && estado !== 'error_interno',
    total: opciones.length,
    consulta: { destino: String(r?.destino ?? ''), tipos: Array.isArray(r?.tipos) ? r.tipos.map(String) : [] },
    opciones,
    diagnostico: {
      ...(r?.proveedor ? { proveedor: r.proveedor } : {}),
      ...(r?.motivo ? { motivo: r.motivo } : {}),
      ...(r?.diagnosticoBusqueda ? { busqueda: r.diagnosticoBusqueda } : {}),
    },
  };
}

/**
 * Bloque de actividades de una ciudad en una ruta multidestino (la herramienta ya filtró por ciudad con
 * actividades-multidestino.ts: `actividadesDeTramo`). Lleva el tramo canónico y la observabilidad de esa ciudad.
 */
export function bloqueActividadesMultidestino(args: {
  ciudad: string; tipos: string[]; actividades: any[]; tramo?: BloqueBase<'actividades', unknown, unknown>['tramo'];
  /** Resultado de actividadesDeTramo: estado, mensaje, motivo y observabilidad por ciudad. */
  resultado: { estado: 'ok' | 'parcial' | 'sin_resultados' | 'error'; mensaje: string | null; motivo: string | null; observabilidad: Record<string, any> };
}): BloqueActividades {
  const { resultado, ciudad, tipos, actividades, tramo } = args;
  const obs = resultado.observabilidad;
  const bloque = bloqueActividades({
    destino: ciudad, tipos, estado: resultado.estado, motivo: resultado.motivo, mensaje: resultado.mensaje, actividades,
    proveedor: { runId: obs.runId ?? null, datasetId: obs.datasetId ?? null, status: obs.status ?? null, completa: obs.completa, consultas: obs.consultas, ...(obs.motivoIncompleta ? { motivoIncompleta: obs.motivoIncompleta } : {}), ...(obs.coberturaLog ? { coberturaLog: obs.coberturaLog } : {}), ...(obs.reutilizadaDe ? { reutilizadaDe: obs.reutilizadaDe } : {}) },
  }, tramo);
  return { ...bloque, diagnostico: { ...(bloque.diagnostico ?? {}), multidestino: obs, caso: obs.caso } };
}
