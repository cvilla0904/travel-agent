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
import { evaluarUbicacionActividad, filtrarActividadesDeCiudad, consultasActividadesParaDestino } from './actividades-ciudad.js';
import { plataformaPermitida } from './plataformas-actividades.js';

export type CasoActividades = 'ok' | 'incompleta' | 'proveedor_vacio' | 'descartadas' | 'error' | 'no_ejecutada';

export interface EjecucionMultidestino {
  items: any[];
  status?: string | null;
  runId?: string | null;
  completa?: boolean;
  motivoIncompleta?: string;
  esperaSegundos?: number;
}

export interface ObservabilidadActividadesTramo {
  ciudad: string;
  caso: CasoActividades;
  /** Consultas que se enviaron al actor para ESTA ciudad. */
  consultas: string[];
  runId: string | null;
  status: string | null;
  completa: boolean;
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
  const base = { ciudad, consultas, runId: ejecucion?.runId ?? null, status, completa, resultadosEjecucion: items.length };
  const vacio = { porPlataforma: 0, sinTituloOUrl: 0, porUbicacion: 0, ciudadesDescartadas: [] as string[] };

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
  const vistas = new Set<string>();
  const validas = conRepetidas.filter((a) => { const k = String(a?.url || a?.title || '').trim().toLowerCase(); if (vistas.has(k)) return false; vistas.add(k); return true; });
  const otras = ciudadesRuta.filter((c) => c !== ciudad);
  // De las que no son de esta ciudad: ¿son de otra ciudad de la ruta? Entonces no se descartan, pertenecen a otro tramo.
  const conDatos = activas.filter(tieneTituloYUrl);
  let deOtras = 0;
  let sinUbicacion = 0;
  for (const a of conDatos) {
    if (evaluarUbicacionActividad(a, ciudad).ok) continue;
    if (otras.some((o) => evaluarUbicacionActividad(a, o).ok)) deOtras++; else sinUbicacion++;
  }
  // De la plataforma no activa, las que serían de esta ciudad.
  const porPlataforma = inactivas.filter(tieneTituloYUrl).filter((a) => evaluarUbicacionActividad(a, ciudad).ok).length;

  const obs: ObservabilidadActividadesTramo = {
    ...base,
    caso: 'ok',
    aceptadas: validas.length,
    deOtrasCiudadesDeLaRuta: deOtras,
    descartes: { porPlataforma, sinTituloOUrl: diagnostico.sinTituloOUrl, porUbicacion: sinUbicacion, ciudadesDescartadas: diagnostico.ciudadesDescartadas },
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
    case 'incompleta':
      return {
        validas, observabilidad: obs, estado: 'parcial', motivo: null,
        mensaje: validas.length
          ? 'Resultados parciales: el proveedor no había terminado de buscar cuando se leyó el resultado; puede haber más actividades.'
          : 'El proveedor no había terminado de buscar cuando se leyó el resultado: todavía no se han podido verificar actividades de esta ciudad.',
      };
    case 'error':
      return { validas, observabilidad: obs, estado: 'error', motivo: null, mensaje: `No se pudo consultar el proveedor de actividades: ${obs.error}. Esto no significa que no existan actividades.` };
    case 'no_ejecutada':
      return { validas, observabilidad: obs, estado: 'sin_resultados', motivo: null, mensaje: `La búsqueda de actividades de ${obs.ciudad} no se ha ejecutado todavía.` };
    case 'descartadas': {
      const partes = [
        d.porUbicacion ? `${d.porUbicacion} sin ubicación verificable en ${obs.ciudad}` : null,
        d.porPlataforma ? `${d.porPlataforma} de una plataforma no activa` : null,
        d.sinTituloOUrl ? `${d.sinTituloOUrl} sin título o enlace válido` : null,
      ].filter(Boolean);
      const motivo = d.porUbicacion ? 'descartadas_por_ubicacion' : d.porPlataforma ? 'descartadas_por_plataforma' : 'sin_titulo_o_url';
      return {
        validas, observabilidad: obs, estado: 'sin_resultados', motivo,
        mensaje: `El proveedor devolvió ${obs.resultadosEjecucion} resultado${obs.resultadosEjecucion === 1 ? '' : 's'} en total, pero ninguno se pudo aceptar para ${obs.ciudad}: ${partes.join('; ')}.`,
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
