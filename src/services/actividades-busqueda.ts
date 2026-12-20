/**
 * Búsqueda de actividades de un destino: proveedor → filtro de ubicación → salida de la herramienta.
 * Separada de src/index.ts para poder probarla con un proveedor simulado (sin red ni créditos).
 *
 * `estado` permite distinguir lo que el usuario debe ver:
 *  - ok:             hay actividades verificadas del destino.
 *  - parcial:        la ejecución del proveedor no había terminado; lo mostrado puede estar incompleto.
 *  - sin_resultados: el proveedor respondió y no hay actividades verificadas (ver `motivo`).
 *  - error:          la consulta falló; NO significa que no existan actividades.
 */
import type { EjecucionActor } from './apify.js';
import { filtrarActividadesDeCiudad, type DiagnosticoActividades } from './actividades-ciudad.js';
import { extraerPrecio, esGratisVerificado, extraerMoneda, parsearPrecio } from './precios-actividades.js';
import { normalizarTexto } from './ciudades.js';
import { plataformaPermitida, etiquetaPlataformas } from './plataformas-actividades.js';
import { bloqueActividades, registrarBloque } from './resultados-estructurados.js';

export type EstadoActividades = 'ok' | 'parcial' | 'sin_resultados' | 'error';
export type MotivoSinResultados = 'proveedor_sin_resultados' | 'descartadas_por_ubicacion' | 'descartadas_por_plataforma' | 'sin_titulo_o_url';

const TRADUCCIONES_TIPO: Record<string, string[]> = {
  naturaleza: ['nature', 'outdoor', 'nature tours'],
  cultura: ['culture', 'museums', 'guided tours'],
  'gastronomía': ['food', 'gastronomy', 'food tours'],
  aventura: ['adventure', 'outdoor activities'],
};

export type SalidaActividades = ReturnType<typeof construirSalida>;

function numeroOCero(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
}

function construirSalida(args: {
  destino: string;
  tipos: string[];
  estado: EstadoActividades;
  motivo: MotivoSinResultados | null;
  mensaje: string | null;
  proveedor: { runId: string | null; datasetId?: string | null; status: string | null; completa?: boolean; consultas?: string[]; esperaSegundos?: number; motivoIncompleta?: string; coberturaLog?: string };
  resultadosProveedor: number;
  diagnostico: DiagnosticoActividades | null;
  validas: any[];
  preferencias: string[];
  descartadasPorPlataforma?: number;
}) {
  const { validas, diagnostico } = args;
  const conPreferencia = validas.map((actividad: any) => ({
    ...actividad,
    _precioNormalizado: extraerPrecio(actividad),
    _esGratisVerificado: esGratisVerificado(actividad),
    _preferencia: args.preferencias.reduce((puntos, termino) =>
      puntos + (normalizarTexto(actividad.title).includes(normalizarTexto(termino)) ? 1 : 0), 0),
  }));
  const unicos = Array.from(new Map(conPreferencia.map((a: any) => [a.url || a.title, a])).values())
    .sort((a: any, b: any) => b._preferencia - a._preferencia);
  return {
    destino: args.destino,
    estado: args.estado,
    motivo: args.motivo,
    mensaje: args.mensaje,
    proveedor: args.proveedor,
    diagnosticoBusqueda: {
      consultas: [args.destino],
      resultadosProveedor: args.resultadosProveedor,
      descartadasPorPlataforma: args.descartadasPorPlataforma ?? 0,
      resultadosConTitulo: validas.length,
      resultadosConPrecioNumerico: validas.filter((a: any) => parsearPrecio(a.priceFrom) !== null).length,
      sinTituloOUrl: diagnostico?.sinTituloOUrl ?? 0,
      descartadasPorCiudad: diagnostico?.descartadasPorCiudad ?? 0,
      ciudadesDescartadas: diagnostico?.ciudadesDescartadas ?? [],
      aceptadasPorCoordenadas: diagnostico?.aceptadasPorCoordenadas ?? 0,
      descartesPorMotivo: diagnostico?.descartesPorMotivo ?? {},
    },
    actividades: unicos.slice(0, 15).map((a: any) => ({
      nombre: a.title as string,
      tipo: Array.isArray(a.categories) ? a.categories.join(', ') : args.tipos.join(', '),
      precio: a._precioNormalizado as number | null,
      esGratis: a._esGratisVerificado as boolean,
      precioTexto: typeof a.priceText === 'string' ? a.priceText : typeof a.priceLabel === 'string' ? a.priceLabel : null,
      moneda: extraerMoneda(a),
      valoracion: Number.isFinite(Number(a.rating)) ? Number(a.rating) : 0,
      numeroResenas: Number.isFinite(Number(a.reviewCount)) ? Number(a.reviewCount) : 0,
      duracion: typeof a.durationText === 'string' ? a.durationText : '',
      cancelacionGratuita: typeof a.freeCancellation === 'boolean' ? a.freeCancellation : false,
      direccion: '',
      latitud: numeroOCero(a.latitude),
      longitud: numeroOCero(a.longitude),
      url: typeof a.url === 'string' ? a.url : '',
      plataforma: typeof a.platform === 'string' ? a.platform : '',
      // Trazabilidad de la ubicación: lo que dijo el proveedor y cómo se verificó que es del destino.
      ciudadProveedor: a._ubicacion?.ciudadProveedor ?? (typeof a.city === 'string' ? a.city : ''),
      verificacionUbicacion: (a._ubicacion?.verificacion ?? 'ciudad') as string,
    })),
  };
}

export async function buscarActividadesDestino(
  params: { destino: string; tipos: string[] },
  buscar?: (p: { destino: string }) => Promise<EjecucionActor>,
) {
  const salida = await buscarActividadesDestinoInterno(params, buscar);
  // La web recibe las actividades como datos estructurados (resultados-estructurados.ts), no como markdown del modelo.
  registrarBloque(bloqueActividades({ ...salida, tipos: params.tipos }));
  return salida;
}

async function buscarActividadesDestinoInterno(
  params: { destino: string; tipos: string[] },
  // Import diferido: el cliente de Apify solo se carga si se usa el proveedor real (las pruebas inyectan uno simulado).
  buscar: (p: { destino: string }) => Promise<EjecucionActor> = async (p) => (await import('./apify.js')).buscarActividadesApifyDetallado(p),
) {
  const { destino, tipos } = params;
  const preferencias = tipos.flatMap((t) => TRADUCCIONES_TIPO[t] ?? []);
  console.info('[ACTIVITIES_DIAG] Tool started', JSON.stringify({ destino, tipos, preferencias }));

  let ejecucion: EjecucionActor;
  try {
    ejecucion = await buscar({ destino });
  } catch (error) {
    // Un fallo del proveedor no se convierte en «no hay actividades»: se informa como error.
    const detalle = error instanceof Error ? error.message : String(error);
    console.info('[ACTIVITIES_DIAG] Provider error', JSON.stringify({ destino, detalle }));
    return construirSalida({
      destino, tipos, estado: 'error', motivo: null,
      mensaje: `No se pudo consultar el proveedor de actividades: ${detalle}`,
      proveedor: { runId: null, status: null }, resultadosProveedor: 0, diagnostico: null, validas: [], preferencias,
    });
  }

  const { status, runId } = ejecucion;
  // Defensa: solo se muestran actividades de las plataformas activas (Civitatis). Si el actor devolviera otra, se descarta.
  const items = ejecucion.items.filter((a: any) => plataformaPermitida(a?.platform));
  const descartadasPorPlataforma = ejecucion.items.length - items.length;
  if (descartadasPorPlataforma > 0) console.warn('[ACTIVITIES_DIAG] Resultados de plataformas no activas descartados', JSON.stringify({ destino, descartadas: descartadasPorPlataforma }));
  console.info('[ACTIVITIES_DIAG] Provider returned', JSON.stringify({ destino, runId, status, count: items.length, sampleFields: items[0] ? Object.keys(items[0]) : [] }));
  const { validas, diagnostico } = filtrarActividadesDeCiudad(items, destino);
  console.info('[ACTIVITIES_DIAG] City filter', JSON.stringify({ destino, ...diagnostico }));
  const incompleta = status !== 'SUCCEEDED' || ejecucion.completa === false;
  const consultasEnviadas = Array.isArray(ejecucion.consultas) ? ejecucion.consultas : [];
  const proveedor = { runId, datasetId: ejecucion.datasetId ?? null, status, completa: !incompleta, consultas: consultasEnviadas, ...(ejecucion.esperaSegundos !== undefined ? { esperaSegundos: ejecucion.esperaSegundos } : {}), ...(ejecucion.motivoIncompleta ? { motivoIncompleta: ejecucion.motivoIncompleta } : {}), ...(ejecucion.coberturaLog ? { coberturaLog: ejecucion.coberturaLog } : {}) };
  // El proveedor avisó (en su log) de que cortó la recogida antes de tiempo, aunque la ejecución figure como SUCCEEDED.
  const paradaAnticipada = ejecucion.coberturaLog === 'aviso_parada_anticipada' || ejecucion.motivoIncompleta === 'parada_anticipada_proveedor';
  if (ejecucion.coberturaLog === 'no_verificable') console.warn('[ACTIVITIES_DIAG] Cobertura no verificable: no se pudo leer el log del proveedor; los resultados se conservan y no se afirma que estén completos', JSON.stringify({ destino, runId }));

  let estado: EstadoActividades;
  let motivo: MotivoSinResultados | null = null;
  let mensaje: string | null = null;
  if (validas.length > 0) {
    estado = incompleta ? 'parcial' : 'ok';
    if (paradaAnticipada) mensaje = 'Resultados parciales: el proveedor detuvo anticipadamente la recogida de actividades (límite de tiempo de su ejecución), así que pueden existir más actividades de las mostradas.';
    else if (incompleta) mensaje = 'Resultados parciales: el proveedor no había terminado de buscar (se agotó el tiempo de espera), puede haber más actividades de las mostradas.';
  } else if (incompleta) {
    estado = 'parcial';
    mensaje = paradaAnticipada
      ? 'El proveedor detuvo anticipadamente la recogida de actividades y no se ha podido verificar ninguna del destino; pueden existir actividades que no se han recogido.'
      : 'El proveedor no había terminado de buscar cuando se leyó el resultado; no se han podido verificar actividades todavía.';
  } else {
    estado = 'sin_resultados';
    // Si TODO lo que devolvió el actor era de otra plataforma, no es «sin resultados»: el proveedor respondió y Mogavel lo descartó.
    if (items.length === 0 && descartadasPorPlataforma > 0) { motivo = 'descartadas_por_plataforma'; mensaje = `El proveedor devolvió ${ejecucion.items.length} resultado${ejecucion.items.length === 1 ? '' : 's'}, pero ninguno es de una plataforma activa (${etiquetaPlataformas()}).`; }
    else if (items.length === 0) { motivo = 'proveedor_sin_resultados'; mensaje = 'El proveedor respondió sin actividades para este destino.'; }
    else if (diagnostico.descartadasPorCiudad > 0) { motivo = 'descartadas_por_ubicacion'; mensaje = `El proveedor devolvió ${items.length} resultados, pero ninguno se pudo verificar como del destino, así que no se muestran. No se ha podido verificar su ubicación, lo que no significa que no existan actividades en ese destino.`; }
    else { motivo = 'sin_titulo_o_url'; mensaje = 'El proveedor devolvió resultados sin título o enlace válido.'; }
  }

  const salida = construirSalida({ destino, tipos, estado, motivo, mensaje, proveedor, resultadosProveedor: items.length, diagnostico, validas, preferencias, descartadasPorPlataforma });
  console.info('[ACTIVITIES_DIAG] Tool output', JSON.stringify({ destino, estado, motivo, returnedActivities: salida.actividades.length }));
  return salida;
}
