/**
 * Actividades de un tramo de un viaje multidestino: filtrado por ciudad con observabilidad.
 *
 * Una única ejecución del actor devuelve actividades de TODAS las ciudades. Para cada ciudad se registra qué consultas se
 * enviaron, qué ejecución las produjo, cuántos resultados llegaron, cuántos se aceptaron y por qué se descartó el resto
 * (plataforma, ubicación, sin título/URL), de modo que «sin actividades» nunca es una respuesta opaca. Una actividad que
 * pertenece a OTRA ciudad de la ruta no es un descarte de esta: se cuenta aparte.
 *
 * Función pura (sin red). Los casos que ve la persona:
 *  - proveedor_vacio:   el proveedor respondió y no devolvió nada utilizable para esta ciudad.
 *  - descartadas:       el proveedor devolvió resultados y Mogavel descartó algunos o todos.
 *  - error:             la consulta falló (no significa que no existan actividades).
 *  - no_ejecutada:      la búsqueda no se hizo para esta ciudad.
 *  - incompleta:        la ejecución no había terminado al leer el resultado.
 *  - ok:                hay actividades verificadas.
 */
import { evaluarUbicacionActividad, filtrarActividadesDeCiudad, consultasActividadesParaDestino, ciudadDeUrlCivitatis, coordenadasActividad, type MotivoDescarte } from './actividades-ciudad.js';
import { sinRepetidas } from './actividades-seleccion.js';
import { plataformaPermitida } from './plataformas-actividades.js';

export type CasoActividades = 'ok' | 'incompleta' | 'proveedor_vacio' | 'descartadas' | 'error' | 'no_ejecutada';

export interface EjecucionMultidestino {
  items: any[];
  status?: string | null;
  runId?: string | null;
  /** Dataset de la ejecución: permite recuperar desde la consola de Apify exactamente lo que devolvió el actor. */
  datasetId?: string | null;
  /** Consultas realmente enviadas al actor en esta ejecución (todas las ciudades de la ruta). */
  consultas?: string[];
  completa?: boolean;
  motivoIncompleta?: string;
  /** Lo que se vio en el log de la ejecución (solo se consulta si terminó con SUCCEEDED); ver EjecucionActor.coberturaLog. */
  coberturaLog?: 'aviso_parada_anticipada' | 'sin_aviso' | 'no_verificable';
  esperaSegundos?: number;
  /** Fecha ISO de la consulta original si se han reutilizado resultados guardados. */
  reutilizadaDe?: string;
}

export interface ObservabilidadActividadesTramo {
  ciudad: string;
  caso: CasoActividades;
  /** Consultas que se enviaron al actor para ESTA ciudad. */
  consultas: string[];
  runId: string | null;
  datasetId: string | null;
  status: string | null;
  completa: boolean;
  /** Por qué la ejecución no está completa (tiempo_agotado, estado_final_no_exitoso, parada_anticipada_proveedor), si consta. */
  motivoIncompleta?: string;
  /** Cobertura según el log del proveedor; no_verificable = no se pudo leer y no se afirma nada. */
  coberturaLog?: 'aviso_parada_anticipada' | 'sin_aviso' | 'no_verificable';
  /** Consultas enviadas al actor en la ejecución compartida (la de `consultas` es la que corresponde a ESTA ciudad). */
  consultasEjecucion: string[];
  /** Fecha ISO de la consulta original si se han reutilizado resultados guardados. */
  reutilizadaDe?: string;
  /** Campos que traía el primer resultado del actor (para ver qué datos de ubicación existen realmente). */
  camposDelProveedor: string[];
  /** Resultados totales de la ejecución (todas las ciudades de la ruta). */
  resultadosEjecucion: number;
  /** Aceptadas para esta ciudad (título + URL + plataforma activa + ubicación verificada). */
  aceptadas: number;
  /** Resultados de la ejecución que son de otra ciudad de la ruta (no son un descarte). */
  deOtrasCiudadesDeLaRuta: number;
  descartes: {
    /** De esta ciudad, pero de una plataforma no activa. */
    porPlataforma: number;
    /** Sin título o sin URL http(s) (de toda la ejecución). */
    sinTituloOUrl: number;
    /** No se pudo verificar que fueran de esta ciudad ni de ninguna otra de la ruta. */
    porUbicacion: number;
    ciudadesDescartadas: string[];
    /** Los que no se aceptaron para esta ciudad ni son de otra de la ruta, agrupados por el motivo exacto de la regla de ubicación. */
    porMotivo: Partial<Record<MotivoDescarte, number>>;
    /** Lectura para la persona: de otra ciudad / homónimo sin poder desambiguar / ubicación que no se pudo comprobar. */
    porCategoria: { ciudadDistinta: number; homonimoAmbiguo: number; ubicacionNoVerificable: number };
    /** Hasta 8 ejemplos de descartes con los datos que decidieron (etiqueta de ciudad, página de ciudad de Civitatis, coordenadas). */
    muestra: Array<{ titulo: string | null; ciudadProveedor: string | null; paginaCiudad: string | null; conCoordenadas: boolean; motivo: MotivoDescarte | null }>;
  };
  error: string | null;
}

export interface ActividadesDeTramo {
  validas: any[];
  observabilidad: ObservabilidadActividadesTramo;
  /** Estado del bloque (mismo vocabulario que la búsqueda de un solo destino). */
  estado: 'ok' | 'parcial' | 'sin_resultados' | 'error';
  mensaje: string | null;
  motivo: 'proveedor_sin_resultados' | 'descartadas_por_ubicacion' | 'descartadas_por_plataforma' | 'sin_titulo_o_url' | null;
}

const tieneTituloYUrl = (a: any) => typeof a?.title === 'string' && a.title.trim().length > 0 && /^https?:\/\//i.test(typeof a?.url === 'string' ? a.url.trim() : '');

export function actividadesDeTramo(args: {
  ciudad: string;
  /** Todas las ciudades de la ruta (para distinguir «de otra ciudad de la ruta» de «sin ubicación verificable»). */
  ciudadesRuta: string[];
  /** Ejecución compartida del actor; null si no se llegó a ejecutar. */
  ejecucion: EjecucionMultidestino | null;
  error: string | null;
}): ActividadesDeTramo {
  const { ciudad, ciudadesRuta, ejecucion, error } = args;
  const consultas = consultasActividadesParaDestino(ciudad);
  const items = ejecucion?.items ?? [];
  const status = ejecucion?.status ?? null;
  const completa = ejecucion ? ejecucion.completa !== false && status === 'SUCCEEDED' : false;
  const base = {
    ciudad, consultas, runId: ejecucion?.runId ?? null, datasetId: ejecucion?.datasetId ?? null, status, completa, resultadosEjecucion: items.length,
    ...(ejecucion?.motivoIncompleta ? { motivoIncompleta: ejecucion.motivoIncompleta } : {}), ...(ejecucion?.coberturaLog ? { coberturaLog: ejecucion.coberturaLog } : {}), ...(ejecucion?.reutilizadaDe ? { reutilizadaDe: ejecucion.reutilizadaDe } : {}),
    consultasEjecucion: ejecucion?.consultas ?? [], camposDelProveedor: items[0] && typeof items[0] === 'object' ? Object.keys(items[0]) : [],
  };
  const vacio = {
    porPlataforma: 0, sinTituloOUrl: 0, porUbicacion: 0, ciudadesDescartadas: [] as string[],
    porMotivo: {} as Partial<Record<MotivoDescarte, number>>, porCategoria: { ciudadDistinta: 0, homonimoAmbiguo: 0, ubicacionNoVerificable: 0 }, muestra: [] as ObservabilidadActividadesTramo['descartes']['muestra'],
  };

  if (error) {
    return fin({ ...base, caso: 'error', aceptadas: 0, deOtrasCiudadesDeLaRuta: 0, descartes: vacio, error }, []);
  }
  if (!ejecucion) {
    return fin({ ...base, caso: 'no_ejecutada', aceptadas: 0, deOtrasCiudadesDeLaRuta: 0, descartes: vacio, error: null }, []);
  }

  const activas = items.filter((a) => plataformaPermitida(a?.platform));
  const inactivas = items.filter((a) => !plataformaPermitida(a?.platform));
  const { validas: conRepetidas, diagnostico } = filtrarActividadesDeCiudad(activas, ciudad);
  // Una ciudad se consulta con varios nombres (p. ej. «Cartagena» y «Cartagena de Indias») y el actor devuelve la misma actividad
  // por cada uno: se queda una sola por enlace (o por título si no hay enlace), conservando el orden.
  const validas = sinRepetidas(conRepetidas);
  const otras = ciudadesRuta.filter((c) => c !== ciudad);
  // De las que no son de esta ciudad: ¿son de otra ciudad de la ruta? Entonces no se descartan, pertenecen a otro tramo.
  const conDatos = activas.filter(tieneTituloYUrl);
  let deOtras = 0;
  let sinUbicacion = 0;
  const porMotivo: Partial<Record<MotivoDescarte, number>> = {};
  const porCategoria = { ciudadDistinta: 0, homonimoAmbiguo: 0, ubicacionNoVerificable: 0 };
  const muestra: ObservabilidadActividadesTramo['descartes']['muestra'] = [];
  for (const a of conDatos) {
    const ev = evaluarUbicacionActividad(a, ciudad);
    if (ev.ok) continue;
    if (otras.some((o) => evaluarUbicacionActividad(a, o).ok)) { deOtras++; continue; }
    sinUbicacion++;
    if (ev.motivo) {
      porMotivo[ev.motivo] = (porMotivo[ev.motivo] ?? 0) + 1;
      if (ev.motivo === 'nombre_ambiguo_sin_verificar') porCategoria.homonimoAmbiguo++;
      else if (ev.motivo === 'sin_ciudad_ni_mencion') porCategoria.ubicacionNoVerificable++;
      else porCategoria.ciudadDistinta++;
    } else porCategoria.ubicacionNoVerificable++;
    if (muestra.length < 8) muestra.push({ titulo: typeof a?.title === 'string' ? a.title : null, ciudadProveedor: ev.ciudadProveedor, paginaCiudad: ciudadDeUrlCivitatis(a?.url), conCoordenadas: coordenadasActividad(a) !== null, motivo: ev.motivo ?? null });
  }
  // De la plataforma no activa, las que serían de esta ciudad.
  const porPlataforma = inactivas.filter(tieneTituloYUrl).filter((a) => evaluarUbicacionActividad(a, ciudad).ok).length;

  const obs: ObservabilidadActividadesTramo = {
    ...base,
    caso: 'ok',
    aceptadas: validas.length,
    deOtrasCiudadesDeLaRuta: deOtras,
    descartes: { porPlataforma, sinTituloOUrl: diagnostico.sinTituloOUrl, porUbicacion: sinUbicacion, ciudadesDescartadas: diagnostico.ciudadesDescartadas, porMotivo, porCategoria, muestra },
    error: null,
  };
  if (validas.length > 0) obs.caso = completa ? 'ok' : 'incompleta';
  else if (!completa) obs.caso = 'incompleta';
  else {
    const hayDescartes = porPlataforma + obs.descartes.sinTituloOUrl + sinUbicacion > 0;
    obs.caso = hayDescartes ? 'descartadas' : 'proveedor_vacio';
  }
  return fin(obs, validas);
}

function fin(obs: ObservabilidadActividadesTramo, validas: any[]): ActividadesDeTramo {
  const d = obs.descartes;
  switch (obs.caso) {
    case 'ok':
      return { validas, observabilidad: obs, estado: 'ok', mensaje: null, motivo: null };
    case 'incompleta': {
      const parada = obs.coberturaLog === 'aviso_parada_anticipada' || obs.motivoIncompleta === 'parada_anticipada_proveedor';
      return {
        validas, observabilidad: obs, estado: 'parcial', motivo: null,
        mensaje: parada
          ? (validas.length
            ? 'Resultados parciales: el proveedor detuvo anticipadamente la recogida de actividades (límite de tiempo de su ejecución); pueden existir más actividades de las mostradas.'
            : 'El proveedor detuvo anticipadamente la recogida de actividades y no se ha podido verificar ninguna de esta ciudad; pueden existir actividades que no se han recogido.')
          : validas.length
            ? 'Resultados parciales: el proveedor no había terminado de buscar cuando se leyó el resultado; puede haber más actividades.'
            : 'El proveedor no había terminado de buscar cuando se leyó el resultado: todavía no se han podido verificar actividades de esta ciudad.',
      };
    }
    case 'error':
      return { validas, observabilidad: obs, estado: 'error', motivo: null, mensaje: `No se pudo consultar el proveedor de actividades: ${obs.error}. Esto no significa que no existan actividades.` };
    case 'no_ejecutada':
      return { validas, observabilidad: obs, estado: 'sin_resultados', motivo: null, mensaje: `La búsqueda de actividades de ${obs.ciudad} no se ha ejecutado todavía.` };
    case 'descartadas': {
      const c = d.porCategoria;
      const partes = [
        c.ciudadDistinta ? `${c.ciudadDistinta} de otra ciudad o con coordenadas lejanas` : null,
        c.homonimoAmbiguo ? `${c.homonimoAmbiguo} con un nombre de ciudad ambiguo (homónimo) que no se pudo desambiguar` : null,
        c.ubicacionNoVerificable ? `${c.ubicacionNoVerificable} sin ubicación verificable en ${obs.ciudad}` : null,
        d.porPlataforma ? `${d.porPlataforma} de una plataforma no activa` : null,
        d.sinTituloOUrl ? `${d.sinTituloOUrl} sin título o enlace válido` : null,
      ].filter(Boolean);
      // Que no se haya podido VERIFICAR la ubicación no es que no existan actividades: se dice con esas palabras.
      const aviso = d.porUbicacion ? ' No se ha podido verificar su ubicación, lo que no significa que no existan actividades en ese destino.' : '';
      const motivo = d.porUbicacion ? 'descartadas_por_ubicacion' : d.porPlataforma ? 'descartadas_por_plataforma' : 'sin_titulo_o_url';
      return {
        validas, observabilidad: obs, estado: 'sin_resultados', motivo,
        mensaje: `El proveedor devolvió ${obs.resultadosEjecucion} resultado${obs.resultadosEjecucion === 1 ? '' : 's'} en total, pero ninguno se pudo aceptar para ${obs.ciudad}: ${partes.join('; ')}.${aviso}`,
      };
    }
    case 'proveedor_vacio':
    default:
      return {
        validas, observabilidad: obs, estado: 'sin_resultados', motivo: 'proveedor_sin_resultados',
        mensaje: `El proveedor respondió sin actividades para ${obs.ciudad}.`,
      };
  }
}
