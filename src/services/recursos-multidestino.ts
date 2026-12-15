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
}

/** Ciudades que se consultan a la vez como máximo (cada una es una ejecución del actor). */
export const CONCURRENCIA_ACTIVIDADES = 4;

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
  /** Qué buscar; por defecto, hoteles y actividades. */
  incluir?: TipoRecurso[];
}

export async function buscarRecursosMultidestino(pedido: PedidoRecursos, deps: DependenciasRecursos) {
  const { rutaId, ruta, fechaIda, fechaVuelta, adultos, tipos } = pedido;
  const incluir = new Set<TipoRecurso>(pedido.incluir?.length ? pedido.incluir : ['hoteles', 'actividades']);
  const plan = calcularTramos(rutaId, fechaIda, fechaVuelta, ruta.ruta.map((t) => ({ ciudad: t.ciudad, dias: t.dias })));
  const avisos = [...plan.avisos];

  // Tramos pedidos: se resuelven por la clave canónica, no por igualdad de texto. Una ciudad que no está en la ruta se dice.
  let seleccion: TramoConFechas[] = plan.tramos;
  if (pedido.soloCiudades?.length) {
    const ids = new Set<string>();
    for (const nombre of pedido.soloCiudades) {
      const id = resolverTramo(plan.tramos, nombre);
      if (id === null) avisos.push(`«${nombre}» no es una ciudad de la ruta guardada (${plan.tramos.map((t) => t.ciudad).join(', ')}): no se ha buscado nada para ella.`);
      else if (id === 'ambigua') avisos.push(`«${nombre}» coincide con varias paradas de la ruta; indica cuál (región o país).`);
      else ids.add(id);
    }
    seleccion = plan.tramos.filter((t) => ids.has(t.id));
  }
  const ciudadesRuta = plan.tramos.map((t) => t.ciudad);

  // Actividades: una ejecución del actor POR ciudad (independientes, en paralelo y con tope de simultáneas): cada destino conserva su
  // propia consulta, su presupuesto y su resultado. Con la alternativa compartida, una sola ejecución sirve a todas las ciudades.
  let ejecucion: EjecucionMultidestino | null = null;
  let errorActividades: string | null = null;
  const porCiudad = new Map<string, { ejecucion: EjecucionMultidestino | null; error: string | null }>();
  if (incluir.has('actividades') && seleccion.length) {
    const msg = (e: any) => String(e?.message ?? 'No se pudieron consultar las actividades.');
    if (deps.buscarActividadesCiudad) {
      const unicas = seleccion.filter((t, i) => seleccion.findIndex((o) => claveCiudad(o.ciudad) === claveCiudad(t.ciudad)) === i);
      for (let i = 0; i < unicas.length; i += CONCURRENCIA_ACTIVIDADES) {
        await Promise.all(unicas.slice(i, i + CONCURRENCIA_ACTIVIDADES).map(async (t) => {
          try { porCiudad.set(claveCiudad(t.ciudad), { ejecucion: await deps.buscarActividadesCiudad!(t.ciudad), error: null }); }
          catch (error: any) { porCiudad.set(claveCiudad(t.ciudad), { ejecucion: null, error: msg(error) }); }
        }));
      }
    } else if (deps.buscarActividades) {
      try { ejecucion = await deps.buscarActividades(seleccion.map((t) => t.ciudad)); } catch (error: any) { errorActividades = msg(error); }
    } else {
      errorActividades = 'No hay proveedor de actividades configurado.';
    }
  }

  const resultados: any[] = [];
  for (const tramo of seleccion) {
    const { ciudad, dias, fechaEntrada, fechaSalida } = tramo;
    const refTramo = { id: tramo.id, rutaId, orden: tramo.orden, ciudad, noches: tramo.noches };
    let hoteles: any[] = [];
    let errorAlojamientos: string | null = null;
    let diagnosticoErrorAlojamientos: unknown = null;
    if (incluir.has('hoteles')) {
      const hotelResult: any = await buscarHotelesTramo(
        { ciudad, fechaEntrada, fechaSalida },
        { pais: ruta.pais, adultos },
        { ...(deps.hoteles ?? {}), tramo: refTramo },
      );
      hoteles = hotelResult.hoteles.slice(0, 10);
      errorAlojamientos = hotelResult.error;
      diagnosticoErrorAlojamientos = errorAlojamientos
        ? { codigoError: hotelResult.codigoError, httpStatus: hotelResult.httpStatus, retryAfter: hotelResult.retryAfter, detalleProveedor: hotelResult.detalleProveedor, etapaError: hotelResult.etapaError }
        : null;
    }

    let actividades: any[] = [];
    let observabilidad: unknown = null;
    if (incluir.has('actividades')) {
      const propia = porCiudad.get(claveCiudad(ciudad));
      const r = actividadesDeTramo({ ciudad, ciudadesRuta, ejecucion: propia ? propia.ejecucion : ejecucion, error: propia ? propia.error : errorActividades });
      console.info('[ACTIVITIES_DIAG] Multidestino city filter', JSON.stringify(r.observabilidad));
      actividades = r.validas.slice(0, 10).map((a: any) => actividadParaMultidestino(a, tipos));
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

  return {
    rutaId,
    ciudades: resultados,
    ...(avisos.length ? { avisos } : {}),
    nota: 'Los resultados están agrupados por ciudad y proceden de búsquedas reales. En actividades, si precio es null y esGratis es false, el precio está por confirmar: no lo presentes como 0 ni como gratis. Los resultados de las ciudades que no se han buscado en esta llamada siguen disponibles en la web.',
  };
}


