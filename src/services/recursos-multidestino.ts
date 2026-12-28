/**
 * Hoteles y actividades de TODOS los tramos de una ruta multidestino (o de algunos, o solo de un tipo).
 * Extraído de src/index.ts para poder probarlo con proveedores simulados, sin el SDK, sin Redis y sin gastar nada.
 *
 * La ruta guardada es la fuente de verdad (ciudades y días); aquí solo se calculan fechas por tramo (tramos-ruta.ts), se
 * lanzan las búsquedas pedidas y se registra un bloque por tramo con su clave canónica. Pedir solo algunas ciudades o solo un
 * tipo de recurso NO borra ni vuelve a buscar el resto: cada bloque lleva su tramo y la web los fusiona por tramo.
 */
import { calcularTramos, claveCiudad, resolverTramo, type TramoConFechas } from './tramos-ruta.js';
import { buscarHotelesTramo } from './hoteles-multidestino.js';
import { actividadParaMultidestino } from './actividades-ciudad.js';
import { seleccionarActividades } from './actividades-seleccion.js';
import { actividadesDeTramo, type EjecucionMultidestino } from './actividades-multidestino.js';
import { bloqueActividadesMultidestino, registrarBloque } from './resultados-estructurados.js';
import type { DependenciasHoteles } from './hoteles.js';

export interface RutaGuardada {
  pais: string;
  duracionDias: number;
  ruta: Array<{ orden: number; ciudad: string; dias: number; diaInicio?: number; diaFin?: number }>;
  /** rutaId de la ruta de la que esta es una revisión (si la hay). */
  revisionDe?: string;
  /** Avisos del planificador (diferencia de días, tope de paradas…). */
  avisos?: string[];
  /** Paradas (por orden) pendientes de buscar o actualizar tras una modificación de ruta; se vacía al buscarlas. */
  pendientes?: { hoteles?: number[]; actividades?: number[] };
}

/** Ciudades que se consultan a la vez como máximo (cada una es una ejecución del actor). */
export const CONCURRENCIA_ACTIVIDADES = 4;
/** Búsquedas (hoteles o actividades) en marcha a la vez en una ruta; el cupo común de Apify (apify-concurrencia.ts) las limita además. */
export const CONCURRENCIA_BUSQUEDAS = 4;
/**
 * Ninguna búsqueda EMPIEZA pasado este tiempo desde que arranca la herramienta. Una búsqueda de hoteles espera hasta 90 s, la de
 * actividades 45 s: lo que empieza a los 100 s termina a los ~190 s, dejando margen para el resto del turno (vuelos, respuesta del
 * modelo) dentro de los 300 s de api/chat. Lo que no cabe se informa como pendiente, nunca como fallo.
 */
export const INICIO_MAXIMO_MS_POR_DEFECTO = 100_000;

export type TipoRecurso = 'hoteles' | 'actividades';

export interface DependenciasRecursos {
  /**
   * Una ejecución del actor POR ciudad, con la misma configuración (consultas, espera y tope de coste) que la búsqueda individual
   * que ya funciona: cada destino tiene su propio presupuesto y su propio resultado, y un fallo o un resultado parcial de una
   * ciudad no afecta a las demás. Es la vía normal.
   */
  buscarActividadesCiudad?: (ciudad: string) => Promise<EjecucionMultidestino>;
  /** Alternativa: UNA ejecución compartida para varias ciudades (todas comparten espera y tope de coste). Solo si no hay `buscarActividadesCiudad`. */
  buscarActividades?: (ciudades: string[]) => Promise<EjecucionMultidestino>;
  hoteles?: DependenciasHoteles;
  /** Reloj y límite de inicio de búsquedas (pruebas de rendimiento con tiempos simulados). */
  ahora?: () => number;
  inicioMaximoMs?: number;
}

export interface PedidoRecursos {
  rutaId: string;
  ruta: RutaGuardada;
  fechaIda: string;
  fechaVuelta: string;
  adultos: number;
  tipos: string[];
  /** Solo estas ciudades (nombres tal como las escribe la persona); por defecto, todas. */
  soloCiudades?: string[];
  /** Solo estas paradas por su número de orden: la forma exacta de pedir UNA de las apariciones de una ciudad repetida (Bogotá 1 y 7). */
  soloOrdenes?: number[];
  /** Qué buscar; por defecto, hoteles y actividades. */
  incluir?: TipoRecurso[];
  /**
   * Paradas (por orden) cuyos recursos están por buscar o por actualizar tras modificar la ruta: nuevas o con fechas cambiadas.
   * Si se piden solo algunas paradas, estas se añaden a la búsqueda (con aviso): una revisión de ruta no puede quedar a medias
   * porque el modelo haya pedido solo las ciudades nuevas.
   */
  pendientes?: { hoteles?: number[]; actividades?: number[] };
}

export async function buscarRecursosMultidestino(pedido: PedidoRecursos, deps: DependenciasRecursos) {
  const { rutaId, ruta, fechaIda, fechaVuelta, adultos, tipos } = pedido;
  const incluir = new Set<TipoRecurso>(pedido.incluir?.length ? pedido.incluir : ['hoteles', 'actividades']);
  const plan = calcularTramos(rutaId, fechaIda, fechaVuelta, ruta.ruta.map((t) => ({ ciudad: t.ciudad, dias: t.dias })));
  const avisos = [...plan.avisos];

  // Tramos pedidos: se resuelven por la clave canónica, no por igualdad de texto. Una ciudad que no está en la ruta se dice.
  let seleccion: TramoConFechas[] = plan.tramos;
  if (pedido.soloOrdenes?.length) {
    const validos = new Set(plan.tramos.map((t) => t.orden));
    for (const o of pedido.soloOrdenes) if (!validos.has(o)) avisos.push(`La parada nº ${o} no existe en la ruta guardada (tiene ${plan.tramos.length}): no se ha buscado nada para ella.`);
    seleccion = plan.tramos.filter((t) => pedido.soloOrdenes!.includes(t.orden));
  } else if (pedido.soloCiudades?.length) {
    const ids = new Set<string>();
    for (const nombre of pedido.soloCiudades) {
      const id = resolverTramo(plan.tramos, nombre);
      if (id === null) avisos.push(`«${nombre}» no es una ciudad de la ruta guardada (${plan.tramos.map((t) => t.ciudad).join(', ')}): no se ha buscado nada para ella.`);
      else if (id === 'ambigua') avisos.push(`«${nombre}» coincide con varias paradas de la ruta (${plan.tramos.filter((t) => claveCiudad(t.ciudad) === claveCiudad(nombre)).map((t) => `nº ${t.orden}`).join(', ') || 'varias'}); indica cuál por su número de orden.`);
      else ids.add(id);
    }
    seleccion = plan.tramos.filter((t) => ids.has(t.id));
  }
  // Paradas pendientes de la última modificación de ruta que la petición no incluye: se añaden y se avisa.
  if (pedido.pendientes && (pedido.soloOrdenes?.length || pedido.soloCiudades?.length)) {
    const hayHoteles = incluir.has('hoteles'), hayActs = incluir.has('actividades');
    const debidas = new Set<number>([...(hayHoteles ? pedido.pendientes.hoteles ?? [] : []), ...(hayActs ? pedido.pendientes.actividades ?? [] : [])]);
    const yaPedidas = new Set(seleccion.map((t) => t.orden));
    const extra = plan.tramos.filter((t) => debidas.has(t.orden) && !yaPedidas.has(t.orden));
    if (extra.length) {
      seleccion = plan.tramos.filter((t) => yaPedidas.has(t.orden) || extra.some((e) => e.orden === t.orden));
      avisos.push(`Al modificar la ruta cambiaron las fechas (o son paradas nuevas) de ${extra.map((t) => `${t.ciudad} (parada ${t.orden})`).join(', ')}: se han buscado también, para que ningún resultado antiguo se quede como válido con las fechas nuevas.`);
    }
  }
  const ciudadesRuta = plan.tramos.map((t) => t.ciudad);

  // Todas las búsquedas (hoteles de cada tramo y actividades de cada ciudad) se reparten en un mismo grupo de trabajadores: hasta
  // CONCURRENCIA_BUSQUEDAS a la vez (por debajo del cupo común de Apify, apify-concurrencia.ts) en vez de una detrás de otra. Una búsqueda que no puede EMPEZAR antes de
  // `inicioMaximoMs` no se lanza: se dice qué ciudades quedaron pendientes y la persona las pide después (soloCiudades), en lugar
  // de agotar el tiempo de la función y perderlo todo.
  const reloj = deps.ahora ?? Date.now;
  const inicio = reloj();
  const inicioMaximoMs = deps.inicioMaximoMs ?? INICIO_MAXIMO_MS_POR_DEFECTO;
  const puedeIniciar = () => reloj() - inicio < inicioMaximoMs;
  const msg = (e: any) => String(e?.message ?? 'No se pudieron consultar las actividades.');

  let ejecucion: EjecucionMultidestino | null = null;
  let errorActividades: string | null = null;
  const porCiudad = new Map<string, { ejecucion: EjecucionMultidestino | null; error: string | null }>();
  const hotelesPorTramo = new Map<string, any>();
  type Tarea = { pendiente: { ciudad: string; recurso: TipoRecurso }; ejecutar: () => Promise<void> };
  const tareasHoteles = new Map<string, Tarea>();
  const tareasActividades = new Map<string, Tarea>();
  const tareas: Tarea[] = [];

  if (incluir.has('hoteles')) {
    for (const tramo of seleccion) {
      const { ciudad, fechaEntrada, fechaSalida } = tramo;
      const refTramo = { id: tramo.id, rutaId, orden: tramo.orden, ciudad, noches: tramo.noches };
      tareasHoteles.set(tramo.id, {
        pendiente: { ciudad, recurso: 'hoteles' },
        ejecutar: async () => {
          hotelesPorTramo.set(tramo.id, await buscarHotelesTramo(
            { ciudad, fechaEntrada, fechaSalida },
            { pais: ruta.pais, adultos },
            { ...(deps.hoteles ?? {}), tramo: refTramo },
          ));
        },
      });
    }
  }
  if (incluir.has('actividades') && seleccion.length) {
    if (deps.buscarActividadesCiudad) {
      for (const t of seleccion) {
        if (tareasActividades.has(claveCiudad(t.ciudad))) continue; // una ciudad repetida en la ruta se consulta una sola vez
        tareasActividades.set(claveCiudad(t.ciudad), {
          pendiente: { ciudad: t.ciudad, recurso: 'actividades' },
          ejecutar: async () => {
            try { porCiudad.set(claveCiudad(t.ciudad), { ejecucion: await deps.buscarActividadesCiudad!(t.ciudad), error: null }); }
            catch (error: any) { porCiudad.set(claveCiudad(t.ciudad), { ejecucion: null, error: msg(error) }); }
          },
        });
      }
    } else if (deps.buscarActividades) {
      tareas.push({
        pendiente: { ciudad: seleccion.map((t) => t.ciudad).join(', '), recurso: 'actividades' },
        ejecutar: async () => { try { ejecucion = await deps.buscarActividades!(seleccion.map((t) => t.ciudad)); } catch (error: any) { errorActividades = msg(error); } },
      });
    } else {
      errorActividades = 'No hay proveedor de actividades configurado.';
    }
  }
  // Orden de lanzamiento: ciudad a ciudad (su alojamiento y sus actividades juntos). Si el tiempo no alcanza, quedan pendientes las
  // ÚLTIMAS ciudades completas, no «las actividades de todas»: cada ciudad buscada es utilizable para presupuesto e itinerario.
  const yaPuesta = new Set<string>();
  for (const tramo of seleccion) {
    const h = tareasHoteles.get(tramo.id); if (h) tareas.push(h);
    const clave = claveCiudad(tramo.ciudad);
    const a = tareasActividades.get(clave);
    if (a && !yaPuesta.has(clave)) { tareas.push(a); yaPuesta.add(clave); }
  }

  const pendientes: Array<{ ciudad: string; recurso: TipoRecurso }> = [];
  let siguiente = 0;
  const trabajador = async () => {
    for (;;) {
      const tarea = tareas[siguiente++];
      if (!tarea) return;
      if (!puedeIniciar()) { pendientes.push(tarea.pendiente); continue; }
      await tarea.ejecutar();
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCIA_BUSQUEDAS, tareas.length) }, trabajador));
  if (pendientes.length) {
    const lista = pendientes.map((p) => `${p.recurso === 'hoteles' ? 'alojamiento' : 'actividades'} de ${p.ciudad}`).join('; ');
    avisos.push(`Para no superar el tiempo máximo de la búsqueda no se han lanzado: ${lista}. No es un fallo ni significa que no existan: pide esas ciudades otra vez (solo ellas) y se buscarán sin perder lo ya obtenido.`);
  }
  const sinLanzar = (ciudad: string, recurso: TipoRecurso) => pendientes.some((p) => p.recurso === recurso && (p.ciudad === ciudad || p.ciudad.split(', ').includes(ciudad)));

  // Los bloques y el resultado se componen en el orden de la ruta, no en el de llegada de cada búsqueda.
  const resultados: any[] = [];
  for (const tramo of seleccion) {
    const { ciudad, dias, fechaEntrada, fechaSalida } = tramo;
    const refTramo = { id: tramo.id, rutaId, orden: tramo.orden, ciudad, noches: tramo.noches };
    let hoteles: any[] = [];
    let errorAlojamientos: string | null = null;
    let diagnosticoErrorAlojamientos: unknown = null;
    if (incluir.has('hoteles')) {
      const hotelResult: any = hotelesPorTramo.get(tramo.id);
      if (hotelResult) {
        hoteles = hotelResult.hoteles.slice(0, 10);
        errorAlojamientos = hotelResult.error;
        diagnosticoErrorAlojamientos = errorAlojamientos
          ? { codigoError: hotelResult.codigoError, httpStatus: hotelResult.httpStatus, retryAfter: hotelResult.retryAfter, detalleProveedor: hotelResult.detalleProveedor, etapaError: hotelResult.etapaError }
          : null;
      } else if (sinLanzar(ciudad, 'hoteles')) {
        errorAlojamientos = `El alojamiento de ${ciudad} no se ha buscado todavía para no superar el tiempo máximo de la búsqueda; pídelo de nuevo (solo esta ciudad).`;
        diagnosticoErrorAlojamientos = { codigoError: 'pendiente_por_tiempo' };
      }
    }

    let actividades: any[] = [];
    let observabilidad: unknown = null;
    if (incluir.has('actividades')) {
      const propia = porCiudad.get(claveCiudad(ciudad));
      const noLanzada = sinLanzar(ciudad, 'actividades');
      const r = actividadesDeTramo({ ciudad, ciudadesRuta, ejecucion: noLanzada ? null : (propia ? propia.ejecucion : ejecucion), error: noLanzada ? null : (propia ? propia.error : errorActividades) });
      console.info('[ACTIVITIES_DIAG] Multidestino city filter', JSON.stringify(r.observabilidad));
      actividades = seleccionarActividades(r.validas, tipos).map((a: any) => actividadParaMultidestino(a, tipos));
      observabilidad = r.observabilidad;
      registrarBloque(bloqueActividadesMultidestino({ ciudad, tipos, actividades, tramo: refTramo, resultado: r }));
    }

    resultados.push({
      tramo: refTramo, ciudad, dias, noches: tramo.noches, fechaEntrada, fechaSalida, hoteles, actividades,
      errores: { alojamientos: errorAlojamientos, actividades: porCiudad.get(claveCiudad(ciudad))?.error ?? errorActividades },
      observabilidadActividades: observabilidad,
      diagnosticoErrorAlojamientos,
    });
  }

  // Órdenes de parada cuya búsqueda se lanzó de verdad (no las pendientes por tiempo): quien llama las da por actualizadas.
  const buscados = {
    hoteles: incluir.has('hoteles') ? seleccion.filter((t) => !sinLanzar(t.ciudad, 'hoteles')).map((t) => t.orden) : [],
    actividades: incluir.has('actividades') ? seleccion.filter((t) => !sinLanzar(t.ciudad, 'actividades')).map((t) => t.orden) : [],
  };
  return {
    rutaId,
    buscados,
    ciudades: resultados,
    ...(avisos.length ? { avisos } : {}),
    nota: 'Los resultados están agrupados por ciudad y proceden de búsquedas reales. En actividades, si precio es null y esGratis es false, el precio está por confirmar: no lo presentes como 0 ni como gratis. Los resultados de las ciudades que no se han buscado en esta llamada siguen disponibles en la web.',
  };
}


