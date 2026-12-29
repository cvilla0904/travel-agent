/**
 * Filtro geográfico de actividades. Nunca mostramos una actividad de otra ciudad.
 *
 * Las equivalencias de nombres (Bruselas/Brussels/Bruxelles, Viena/Vienna/Wien, Praga/Prague/Praha…)
 * salen de `variantesCiudad()` (ciudades.ts), la misma fuente que usa Booking; aquí no hay tabla propia.
 */
import { normalizarTexto, variantesCiudad, consultaProveedorParaCiudad, datosCiudad, nombreAmbiguo } from './ciudades.js';
import { extraerPrecio, esGratisVerificado, extraerMoneda } from './precios-actividades.js';

/** Quita los decorados que algunos proveedores añaden a la ciudad ("Things to do Vienna"). */
function limpiarCiudadProveedor(ciudad: string): string {
  return ciudad
    .replace(/^(atracciones|attractions|things to do)\s+/, '')
    .replace(/\s+(attractions|things to do)$/, '')
    .trim();
}

function escaparRegex(texto: string): string {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Radio (km) alrededor del centro de la ciudad en el que una actividad se considera «en el destino». */
export const RADIO_DESTINO_KM = 30;
/** Con la etiqueta de ciudad coincidente, las coordenadas hasta esta distancia se aceptan como parte de la ciudad (alrededores). */
export const RADIO_INCOHERENCIA_KM = 60;
/**
 * Excursiones de un día: Civitatis las lista bajo la ciudad de salida (p. ej. Zipaquirá, Guatavita o Villa de Leyva desde Bogotá) con
 * las coordenadas del lugar visitado. Con la etiqueta de la ciudad coincidente, hasta esta distancia se aceptan como EXCURSIÓN desde
 * el destino (verificacion «excursion»); más lejos (viajes de varios días a otras regiones) o con otra etiqueta, se descartan. Una
 * etiqueta de OTRA ciudad nunca se acepta por esta vía: no puede mezclar destinos.
 */
export const RADIO_EXCURSION_KM = 150;

export function distanciaKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Coordenadas utilizables del registro del proveedor, o null (ausentes, no numéricas, fuera de rango o 0,0). */
export function coordenadasActividad(actividad: any): { lat: number; lng: number } | null {
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
  const lat = num(actividad?.latitude);
  const lng = num(actividad?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

export type VerificacionUbicacion =
  | 'ciudad' // la etiqueta del proveedor coincide con el destino (y las coordenadas, si las hay, no la contradicen)
  | 'coordenadas' // la etiqueta no coincide, pero las coordenadas caen dentro del radio del destino
  | 'excursion' // la etiqueta coincide y las coordenadas están a más de RADIO_INCOHERENCIA_KM pero a menos de RADIO_EXCURSION_KM: excursión desde el destino
  | 'titulo' // sin ciudad ni coordenadas: el título menciona el destino como palabra completa
  | 'url'; // sin ciudad ni coordenadas utilizables: la actividad cuelga de la página de la ciudad en Civitatis (/es/<ciudad>/…)

export type MotivoDescarte =
  | 'ciudad_distinta_sin_coordenadas' // etiqueta de otra ciudad y no hay coordenadas para comprobarlo
  | 'ciudad_distinta_y_coordenadas_lejos' // etiqueta de otra ciudad y las coordenadas confirman que está lejos
  | 'coordenadas_contradicen_etiqueta' // la etiqueta coincide pero las coordenadas están muy lejos
  | 'sin_ciudad_ni_mencion' // ni ciudad, ni coordenadas, ni mención en el título
  | 'nombre_ambiguo_sin_verificar' // el nombre es de varias ciudades (Cartagena de Indias / Cartagena de España) y nada más lo desambigua
  | 'pagina_de_otra_ciudad'; // sin ciudad ni coordenadas: el título nombra el destino, pero la actividad cuelga de la página de OTRA ciudad (p. ej. «desde Barranquilla»)

export type EvaluacionUbicacion = {
  ok: boolean;
  verificacion?: VerificacionUbicacion;
  motivo?: MotivoDescarte;
  /** Etiqueta de ciudad tal y como la devolvió el proveedor (trazabilidad). */
  ciudadProveedor: string | null;
  distanciaKm?: number | undefined;
};

/**
 * Decide si una actividad pertenece al destino. No se acepta nunca por tener solo título y URL:
 *  1. Con coordenadas y centro conocido del destino, mandan las coordenadas (radio RADIO_DESTINO_KM).
 *  2. Con ciudad estructurada, debe coincidir con alguna variante del destino (tras quitar «Atracciones …»).
 *  3. Sin ciudad ni coordenadas, el título debe mencionar el destino como palabra completa.
 * Una etiqueta de otra ciudad NUNCA se reescribe: si se acepta por coordenadas se conserva la original.
 */
/**
 * Página de ciudad («hub») de una URL de Civitatis: https://www.civitatis.com/es/cartagena-de-indias/tour/ → «cartagena de indias».
 * Civitatis publica cada actividad bajo la página de su ciudad (las excursiones, bajo la ciudad de salida), de modo que es un dato
 * del propio proveedor, independiente de la etiqueta `city` y de las coordenadas, que a veces no vienen. Null si la URL no es de
 * Civitatis o no tiene esa forma.
 */
export function ciudadDeUrlCivitatis(url: unknown): string | null {
  try {
    const u = new URL(String(url ?? '').trim());
    if (!/(^|\.)civitatis\.com$/i.test(u.hostname)) return null;
    const partes = u.pathname.split('/').filter(Boolean);
    if (partes.length < 3 || !/^[a-z]{2}$/i.test(partes[0]!)) return null; // /<idioma>/<ciudad>/<actividad>
    const hub = normalizarTexto(decodeURIComponent(partes[1]!).replace(/-/g, ' '));
    return hub || null;
  } catch { return null; }
}

export function evaluarUbicacionActividad(actividad: any, ciudad: string): EvaluacionUbicacion {
  const esExtra = nombreEspanolActividades(ciudad);
  const nombresValidos = esExtra ? [...new Set([...variantesCiudad(ciudad), normalizarTexto(esExtra)])] : variantesCiudad(ciudad);
  const ciudadProveedor = actividad?.city == null || String(actividad.city).trim() === '' ? null : String(actividad.city);
  if (nombresValidos.length === 0) return { ok: false, motivo: 'sin_ciudad_ni_mencion', ciudadProveedor };

  // Nombres con los que el destino se identifica por sí solo (su nombre principal) frente a los que comparte con homónimos de otros
  // países: «Cartagena» es el nombre principal de Cartagena (España), pero para Cartagena de Indias es solo un nombre genérico.
  // Un nombre genérico NO basta para aceptar un resultado sin coordenadas: hace falta algo más (página de ciudad específica).
  const datos = datosCiudad(ciudad);
  const principales = new Set([datos?.es, datos?.en, esExtra].filter((n): n is string => !!n).map(normalizarTexto));
  const esGenerico = (nombre: string) => nombreAmbiguo(nombre) && !principales.has(nombre);

  const etiqueta = limpiarCiudadProveedor(normalizarTexto(actividad?.city));
  const nombreEtiqueta = etiqueta === '' ? undefined : nombresValidos.find((nombre) =>
    etiqueta === nombre || etiqueta.startsWith(nombre + ',') || etiqueta.startsWith(nombre + ' -') || etiqueta.startsWith(nombre + ' ('),
  );
  const coincideEtiqueta = nombreEtiqueta !== undefined;

  const coords = coordenadasActividad(actividad);
  const centro = datosCiudad(ciudad);
  const distancia = coords && centro ? distanciaKm(coords, centro) : undefined;
  const redondeada = distancia === undefined ? undefined : Math.round(distancia * 10) / 10;

  // Verificación por la página de ciudad de Civitatis: SOLO cuando no hay coordenadas con las que contrastarla (si las hay, mandan
  // ellas y las otras reglas). Una actividad de la página de OTRA ciudad no coincide y se descarta como siempre.
  const hub = ciudadDeUrlCivitatis(actividad?.url);
  const porUrl = (): EvaluacionUbicacion | null =>
    hub && distancia === undefined && nombresValidos.includes(hub) && !esGenerico(hub) ? { ok: true, verificacion: 'url', ciudadProveedor } : null;

  if (etiqueta) {
    if (coincideEtiqueta) {
      if (distancia !== undefined && distancia > RADIO_INCOHERENCIA_KM) {
        return distancia <= RADIO_EXCURSION_KM
          ? { ok: true, verificacion: 'excursion', ciudadProveedor, distanciaKm: redondeada }
          : { ok: false, motivo: 'coordenadas_contradicen_etiqueta', ciudadProveedor, distanciaKm: redondeada };
      }
      // La etiqueta coincide pero la actividad cuelga de la página de OTRA ciudad conocida (y no hay coordenadas que lo desmientan).
      if (distancia === undefined && hub && !nombresValidos.includes(hub) && datosCiudad(hub)) {
        return { ok: false, motivo: 'pagina_de_otra_ciudad', ciudadProveedor };
      }
      // Etiqueta con un nombre genérico y sin coordenadas: se acepta solo si la página de ciudad de Civitatis la desambigua.
      if (distancia === undefined && nombreEtiqueta !== undefined && esGenerico(nombreEtiqueta)) {
        return porUrl() ?? { ok: false, motivo: 'nombre_ambiguo_sin_verificar', ciudadProveedor };
      }
      return { ok: true, verificacion: 'ciudad', ciudadProveedor, distanciaKm: redondeada };
    }
    if (distancia !== undefined) {
      return distancia <= RADIO_DESTINO_KM
        ? { ok: true, verificacion: 'coordenadas', ciudadProveedor, distanciaKm: redondeada }
        : { ok: false, motivo: 'ciudad_distinta_y_coordenadas_lejos', ciudadProveedor, distanciaKm: redondeada };
    }
    // Etiqueta de OTRA ciudad y nada con lo que contrastarla: la página de ciudad no la rescata (señales contradictorias).
    return { ok: false, motivo: 'ciudad_distinta_sin_coordenadas', ciudadProveedor };
  }

  // Sin etiqueta de ciudad: coordenadas si se pueden comparar; si no, mención explícita en el título
  // (las excursiones a otros destinos suelen colgar de páginas de Roma; «roma» no debe casar con «aromas»).
  if (distancia !== undefined) {
    return distancia <= RADIO_DESTINO_KM
      ? { ok: true, verificacion: 'coordenadas', ciudadProveedor, distanciaKm: redondeada }
      : { ok: false, motivo: 'ciudad_distinta_y_coordenadas_lejos', ciudadProveedor, distanciaKm: redondeada };
  }
  const titulo = normalizarTexto(actividad?.title);
  const menciona = nombresValidos.some((nombre) => new RegExp(`(?:^|[^a-z0-9])${escaparRegex(nombre)}(?:$|[^a-z0-9])`).test(titulo));
  // Un título que nombra el destino no basta si la actividad cuelga de la página de OTRA ciudad conocida (viaje DESDE esa ciudad).
  if (menciona && hub && !nombresValidos.includes(hub)) return { ok: false, motivo: 'pagina_de_otra_ciudad', ciudadProveedor };
  const mencionaEspecifico = nombresValidos.some((nombre) => !esGenerico(nombre) && new RegExp(`(?:^|[^a-z0-9])${escaparRegex(nombre)}(?:$|[^a-z0-9])`).test(titulo));
  if (menciona && !mencionaEspecifico) return porUrl() ?? { ok: false, motivo: 'nombre_ambiguo_sin_verificar', ciudadProveedor };
  return menciona
    ? { ok: true, verificacion: 'titulo', ciudadProveedor }
    : porUrl() ?? { ok: false, motivo: 'sin_ciudad_ni_mencion', ciudadProveedor };
}

export function actividadEsDeCiudad(actividad: any, ciudad: string): boolean {
  return evaluarUbicacionActividad(actividad, ciudad).ok;
}

export type DiagnosticoActividades = {
  resultadosProveedor: number;
  sinTituloOUrl: number;
  descartadasPorCiudad: number;
  resultadosValidos: number;
  /** Etiquetas de ciudad de las descartadas (máx. 5, sin repetir) para poder ver QUÉ se ha filtrado. */
  ciudadesDescartadas: string[];
  /** Cuántas se aceptaron por coordenadas pese a una etiqueta de ciudad distinta. */
  aceptadasPorCoordenadas: number;
  /** Descartes agrupados por motivo concreto. */
  descartesPorMotivo: Partial<Record<MotivoDescarte, number>>;
  /** Hasta 8 descartes con los datos que decidieron (para poder revisarlos con el dataset real). */
  muestraDescartes: Array<{ titulo: string | null; ciudadProveedor: string | null; paginaCiudad: string | null; conCoordenadas: boolean; motivo: MotivoDescarte | null }>;
};

/**
 * Aplica título + URL HTTP(S) + ubicación y cuenta cada motivo de descarte, para distinguir
 * «el proveedor no devolvió nada» de «lo devolvió y lo hemos filtrado». Las válidas llevan
 * `_ubicacion` con la verificación y la etiqueta original del proveedor.
 */
export function filtrarActividadesDeCiudad(resultados: any[], ciudad: string): { validas: any[]; diagnostico: DiagnosticoActividades } {
  const lista = Array.isArray(resultados) ? resultados : [];
  const tieneTituloYUrl = (a: any) => {
    const url = typeof a?.url === 'string' ? a.url.trim() : '';
    return typeof a?.title === 'string' && a.title.trim().length > 0 && (url.startsWith('https://') || url.startsWith('http://'));
  };
  const conDatos = lista.filter(tieneTituloYUrl);
  const validas: any[] = [];
  const ciudadesDescartadas = new Set<string>();
  const descartesPorMotivo: Partial<Record<MotivoDescarte, number>> = {};
  const muestraDescartes: DiagnosticoActividades['muestraDescartes'] = [];
  let aceptadasPorCoordenadas = 0;
  for (const a of conDatos) {
    const ev = evaluarUbicacionActividad(a, ciudad);
    if (ev.ok) {
      if (ev.verificacion === 'coordenadas') aceptadasPorCoordenadas++;
      validas.push({ ...a, _ubicacion: { verificacion: ev.verificacion, ciudadProveedor: ev.ciudadProveedor, distanciaKm: ev.distanciaKm ?? null } });
    } else {
      if (ciudadesDescartadas.size < 5) ciudadesDescartadas.add(String(a?.city ?? '(sin ciudad)'));
      if (ev.motivo) descartesPorMotivo[ev.motivo] = (descartesPorMotivo[ev.motivo] ?? 0) + 1;
      if (muestraDescartes.length < 8) muestraDescartes.push({ titulo: typeof a?.title === 'string' ? a.title : null, ciudadProveedor: ev.ciudadProveedor, paginaCiudad: ciudadDeUrlCivitatis(a?.url), conCoordenadas: coordenadasActividad(a) !== null, motivo: ev.motivo ?? null });
    }
  }
  return {
    validas,
    diagnostico: {
      resultadosProveedor: lista.length,
      sinTituloOUrl: lista.length - conDatos.length,
      descartadasPorCiudad: conDatos.length - validas.length,
      resultadosValidos: validas.length,
      ciudadesDescartadas: [...ciudadesDescartadas],
      aceptadasPorCoordenadas,
      descartesPorMotivo,
      muestraDescartes,
    },
  };
}

/**
 * Actividad de una ciudad en una ruta multidestino. Conserva las de precio pendiente (precio = null),
 * igual que la búsqueda de un solo destino: ausencia de precio no es 0 ni gratis.
 */
export function actividadParaMultidestino(actividad: any, tiposPorDefecto: string[]) {
  return {
    nombre: actividad.title,
    tipo: Array.isArray(actividad.categories) && actividad.categories.length ? actividad.categories.join(', ') : tiposPorDefecto.join(', '),
    precio: extraerPrecio(actividad),
    esGratis: esGratisVerificado(actividad),
    precioTexto: typeof actividad.priceText === 'string' ? actividad.priceText : typeof actividad.priceLabel === 'string' ? actividad.priceLabel : null,
    moneda: extraerMoneda(actividad),
    valoracion: Number(actividad.rating ?? 0) || 0,
    numeroResenas: Number(actividad.reviewCount ?? 0) || 0,
    duracion: actividad.durationText ?? '',
    url: actividad.url ?? '',
    plataforma: actividad.platform ?? '',
  };
}

/* ---------- Consultas al actor de actividades ---------- */

// Consultamos el nombre local y el habitual en inglés. El actor puede responder
// de forma diferente según el idioma de la búsqueda, aunque el destino sea el mismo.
const ALIASES_DESTINO: Record<string, string[]> = {
  roma: ['Rome', 'Roma'],
  rome: ['Rome', 'Roma'],
  florencia: ['Florence', 'Florencia'],
  florence: ['Florence', 'Florencia'],
  venecia: ['Venice', 'Venecia'],
  venice: ['Venice', 'Venecia'],
  londres: ['London', 'Londres'],
  london: ['London', 'Londres'],
  munich: ['Munich', 'Múnich'],
  múnich: ['Munich', 'Múnich'],
  paris: ['Paris', 'París'],
  parís: ['Paris', 'París'],
  amsterdam: ['Amsterdam'],
  barcelona: ['Barcelona'],
  madrid: ['Madrid'],
};

/**
 * Nombre en español de ciudades del catálogo que NO están en la tabla curada de ciudades.ts y cuyo nombre español difiere del
 * inglés/local. El catálogo guarda un único nombre por ciudad (`datosCiudad().es` = el nombre principal de GeoNames, p. ej.
 * «Bucharest»), así que sin esta tabla el actor de Civitatis, que publica /es/bucarest/, solo recibe «Bucharest» (mismo problema
 * documentado para Bruselas). Clave: nombres normalizados (cualquier idioma) → nombre español. Solo se añaden nombres españoles
 * seguros; no es una lista exhaustiva (ver informe: otras ciudades del catálogo pueden necesitar la misma entrada).
 */
const NOMBRE_ES_ACTIVIDADES: Array<{ es: string; nombres: string[] }> = [
  { es: 'Bucarest', nombres: ['bucharest', 'bucarest', 'bucuresti'] },
  { es: 'Belgrado', nombres: ['belgrade', 'belgrado', 'beograd'] },
  { es: 'Estocolmo', nombres: ['stockholm', 'estocolmo'] },
  { es: 'Sofía', nombres: ['sofia', 'sofía'] },
  { es: 'Liubliana', nombres: ['ljubljana', 'liubliana'] },
  { es: 'Dublín', nombres: ['dublin', 'dublín'] },
  { es: 'Kiev', nombres: ['kyiv', 'kiev'] },
  { es: 'Reikiavik', nombres: ['reykjavik', 'reikiavik'] },
  // India: nombres que Civitatis usa en español (/es/india/ lista bombay, calcuta, cochin y bangalore; verificado el 21-dic-2026).
  { es: 'Bombay', nombres: ['mumbai', 'bombay', 'bombai'] },
  { es: 'Calcuta', nombres: ['kolkata', 'calcutta', 'calcuta'] },
  { es: 'Cochin', nombres: ['kochi', 'cochin'] },
  { es: 'Bangalore', nombres: ['bengaluru', 'bangalore'] },
];

/** Nombre español adicional (si la tabla lo conoce) para el destino escrito, o null. */
export function nombreEspanolActividades(ciudad: string): string | null {
  const base = normalizarTexto(String(ciudad ?? '').split(',')[0] ?? '');
  if (!base) return null;
  return NOMBRE_ES_ACTIVIDADES.find((g) => g.nombres.includes(base))?.es ?? null;
}

export function consultasActividadesParaDestino(destino: string): string[] {
  const limpio = destino.trim();
  const clave = limpio.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const alias = ALIASES_DESTINO[clave];
  if (alias) return [...new Set([alias.at(-1)!, limpio, ...alias])];
  // Ciudades conocidas: se piden SIEMPRE el nombre dado, el español y el inglés, sea cual sea el idioma de entrada.
  // Civitatis en español publica /es/bruselas/ (no /es/brussels/): si solo se envía «Brussels» el actor cae
  // en la portada y devuelve actividades de otra ciudad (caso real de Bruselas, 2026-11-19).
  const datos = datosCiudad(limpio);
  if (datos) {
    const vistos = new Set<string>();
    const esExtra = nombreEspanolActividades(limpio);
    // El nombre español va primero: los nombres de un destino comparten el máximo de resultados y se consultan en orden, así que un
    // nombre genérico («Cartagena») no debe gastar el cupo con otra ciudad antes de llegar al exacto («Cartagena de Indias»).
    // Si la persona escribió el país, esa forma es aún más precisa («Santiago, Chile»); si no existe como página, no cuesta nada.
    return [...(limpio.includes(',') ? [limpio] : []), ...(esExtra ? [esExtra] : []), datos.es, limpio, datos.en].filter((n) => {
      const k = n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return !vistos.has(k) && !!vistos.add(k);
    });
  }
  const ingles = consultaProveedorParaCiudad(limpio);
  const esTabla = nombreEspanolActividades(limpio);
  const base = ingles && ingles !== limpio ? [limpio, ingles] : [limpio];
  // Nombre español de la tabla (p. ej. «Cochin» para «Kochi», que el catálogo no resuelve): se consulta primero, sin duplicar.
  const k = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return esTabla && !base.some((n) => k(n) === k(esTabla)) ? [esTabla, ...base] : base;
}

/**
 * Páginas de ciudad de Civitatis COMPROBADAS (que existen y tienen actividades) para enviarlas al actor como entrada directa
 * (`startUrls`) además de la consulta por nombre. Solo entran aquí las verificadas una a una; nunca se construye una URL a partir del
 * nombre de la ciudad (no se inventan enlaces). Idioma español, como el resto de la integración.
 *  - Udaipur: https://www.civitatis.com/es/udaipur/ (13 excursiones y actividades) — verificada el 17-dic-2026.
 *  - Jodhpur: https://www.civitatis.com/es/jodhpur/ (17 excursiones y actividades) — verificada el 17-dic-2026.
 */
export const URLS_CIVITATIS_VERIFICADAS: Readonly<Record<string, string>> = {
  udaipur: 'https://www.civitatis.com/es/udaipur/',
  jodhpur: 'https://www.civitatis.com/es/jodhpur/',
};

export function urlsDirectasActividades(destino: string): string[] {
  const clave = String(destino ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const url = URLS_CIVITATIS_VERIFICADAS[clave];
  return url ? [url] : [];
}

/**
 * Análisis de un dataset del actor para UNA ciudad: de dónde sale cada descarte. Pura (sin red);
 * la usa el script de diagnóstico y las pruebas.
 */
export function analizarDataset(items: any[], destino: string) {
  const lista = Array.isArray(items) ? items : [];
  const ciudades: Record<string, number> = {};
  for (const a of lista) { const c = String(a?.city ?? '(sin ciudad)'); ciudades[c] = (ciudades[c] ?? 0) + 1; }
  const { validas, diagnostico } = filtrarActividadesDeCiudad(lista, destino);
  const precioNumerico = validas.filter((a) => extraerPrecio(a) !== null).length;
  return {
    destino,
    consultas: consultasActividadesParaDestino(destino),
    ...diagnostico,
    ciudadesEnDataset: ciudades,
    validasConPrecio: precioNumerico,
    validasSinPrecio: validas.length - precioNumerico,
    ejemplosValidos: validas.slice(0, 3).map((a) => ({ titulo: a.title, ciudad: a.city ?? null, verificacion: a._ubicacion?.verificacion ?? null })),
    ejemplosDescartados: lista.filter((a) => !validas.includes(a)).slice(0, 3).map((a) => ({ titulo: a?.title ?? null, ciudad: a?.city ?? null })),
  };
}
