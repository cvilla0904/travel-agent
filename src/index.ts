import { fileURLToPath } from "node:url";
import { randomUUID } from 'node:crypto';
import { Redis } from '@upstash/redis';
import { Agent, MemorySession, run, tool } from '@openai/agents';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { z } from 'zod';
import { buscarLugaresGeoapify } from './services/geoapify.js';
import { buscarActividadesApifyDetallado, etiquetaPlataformas } from './services/apify.js';
import { plataformaPermitida } from './services/plataformas-actividades.js';
import { bloqueActividadesMultidestino, registrarBloque } from './services/resultados-estructurados.js';
import { establecerAlmacenActividades } from './services/actividades-cache.js';
import { buscarActividadesDestino } from './services/actividades-busqueda.js';
import { HERRAMIENTAS_POR_MODO, instruccionesDeModo, type ModoBusqueda } from './services/modo-busqueda.js';
import { buscarVuelosConEstado } from './services/vuelos.js';
import { filtrarActividadesDeCiudad, actividadParaMultidestino } from './services/actividades-ciudad.js';
import { parsearPrecio, extraerPrecio, esGratisVerificado } from './services/precios-actividades.js';
import { buscarHotelesConEstado } from './services/hoteles.js';
import { pedirCambioSeleccion, type PeticionAccion } from './services/acciones-seleccion.js';
import { buscarRecursosMultidestino as buscarRecursosDeRuta, type RutaGuardada, type TipoRecurso } from './services/recursos-multidestino.js';
import { construirItinerario } from './services/itinerario-ruta.js';
import { calcularTramos, diferenciaDias, resolverTramo } from './services/tramos-ruta.js';
import { evaluarRegreso } from './services/vuelos-regreso.js';
import { MAX_CIUDADES_RUTA, planificarRutaPura, revisarRuta, equivalenciasPorCiudad, rutaRevisada, type OperacionRuta } from './services/ruta-planificacion.js';
import { crearPresupuestoApify } from './services/apify-hoteles.js';
import { hotelApifyOutputSchema } from './schemas/hotels-apify.js';
import { DESCRIPCION_HERRAMIENTA_HOTELES_APIFY, INSTRUCCIONES_HOTELES_APIFY_AGENTE, INSTRUCCIONES_HOTELES_APIFY_MANAGER } from './services/hoteles-instrucciones.js';

/* =========================================================
   1. FUNCIONES AUXILIARES
   ========================================================= */

/**
 * Calcula la duración del viaje en días a partir de las fechas.
 */
function calcularDuracionDias(
  fechaIda: string,
  fechaVuelta: string,
): number {
  const inicio = new Date(`${fechaIda}T00:00:00`);
  const fin = new Date(`${fechaVuelta}T00:00:00`);

  const diferencia =
    fin.getTime() - inicio.getTime();

  return Math.max(
    1,
    Math.round(
      diferencia / (1000 * 60 * 60 * 24),
    ),
  );
}

/* Los destinos se concretan a partir de las preferencias del usuario y los resultados de los proveedores activos. */

const routeStore = Redis.fromEnv();
// Actividades por ciudad durante 24 h (actividades-cache.ts): repetir una ciudad no vuelve a pagar al proveedor.
establecerAlmacenActividades(routeStore);

/* =========================================================
   3. TOOL: PLANIFICACIÓN DE RUTA MULTIDESTINO
   ========================================================= */

const RUTA_TTL_SEGUNDOS = 24 * 60 * 60;

const planificarRuta = tool({
  name: 'planificar_ruta',
  description:
    `Crea una ruta multidestino NUEVA con las paradas y los días que se le indican (hasta ${MAX_CIUDADES_RUTA}). Conserva el orden y los días tal cual; una ciudad puede repetirse si no es consecutiva (p. ej. empezar y acabar en Bogotá). NO redistribuye días ni elimina paradas: si la suma de días no coincide con la duración del viaje o se pasa del máximo, lo devuelve en avisos y requiereConfirmacion para que se lo preguntes a la persona. Para CAMBIAR una ruta que ya existe usa modificar_ruta.`,
  parameters: {
    type: 'object',
    properties: {
      pais: {
        type: 'string',
        description: 'País principal del viaje.',
      },
      duracionDias: {
        type: 'number',
        description: 'Duración total del viaje en días.',
      },
      rutaAnteriorId: {
        type: 'string',
        description: 'Solo si esta ruta sustituye a otra ya existente: el rutaId de la anterior, para conservar lo elegido en las paradas que se mantienen.',
      },
      ciudades: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            ciudad: {
              type: 'string',
              description: 'Nombre de la ciudad.',
            },
            dias: {
              type: 'number',
              description: 'Número de días que se dedicarán a esta parada.',
            },
          },
          required: ['ciudad', 'dias'],
          additionalProperties: false,
        },
        description: `Paradas de la ruta, en orden, con sus días (máximo ${MAX_CIUDADES_RUTA}).`,
      },
    },
    required: ['pais', 'duracionDias', 'ciudades'],
    additionalProperties: false,
  },

  execute: async (input) => {
    const { pais, duracionDias, ciudades, rutaAnteriorId } = input as {
      pais: string;
      duracionDias: number;
      ciudades: Array<{ ciudad: string; dias: number }>;
      rutaAnteriorId?: string;
    };

    const plan = planificarRutaPura(ciudades, duracionDias);
    if (plan.ruta.length === 0) {
      throw new Error('No se han proporcionado ciudades válidas para construir la ruta.');
    }

    const rutaId = randomUUID();
    const anterior = rutaAnteriorId ? await routeStore.get<RutaGuardada>(`travel:route:${rutaAnteriorId}`) : null;

    await routeStore.set(
      `travel:route:${rutaId}`,
      { pais, duracionDias: plan.duracionDias, ruta: plan.ruta, ...(anterior ? { revisionDe: rutaAnteriorId } : {}), ...(plan.avisos.length ? { avisos: plan.avisos } : {}) },
      { ex: RUTA_TTL_SEGUNDOS },
    );

    // Si sustituye a otra ruta, la web conserva resultados y selecciones de las paradas que se mantienen (misma ciudad, misma aparición).
    if (anterior && rutaAnteriorId) {
      const eq = equivalenciasPorCiudad(anterior.ruta, plan.ruta);
      const primeraAntes = anterior.ruta[0]?.ciudad, ultimaAntes = anterior.ruta[anterior.ruta.length - 1]?.ciudad;
      const vueloAfectado = !primeraAntes || !ultimaAntes || primeraAntes !== plan.ruta[0]!.ciudad || ultimaAntes !== plan.ruta[plan.ruta.length - 1]!.ciudad;
      registrarBloque({ tipo: 'ruta', ruta: rutaRevisada(rutaId, rutaAnteriorId, plan.ruta, eq, vueloAfectado) });
    }

    return {
      pais,
      duracionDias: plan.duracionDias,
      ciudades: plan.ruta.length,
      ruta: plan.ruta,
      rutaId,
      diasAsignados: plan.diasAsignados,
      diferenciaDias: plan.diferenciaDias,
      requiereConfirmacion: plan.requiereConfirmacion,
      ...(plan.ciudadesNoIncluidas.length ? { ciudadesNoIncluidas: plan.ciudadesNoIncluidas } : {}),
      ...(plan.avisos.length ? { avisos: plan.avisos } : {}),
      nota:
        'Esta ruta queda fijada con un identificador. Si requiereConfirmacion es true, explica los avisos a la persona y pregúntale cómo quiere resolverlos ANTES de buscar. Cuando la acepte, las búsquedas reales deben utilizar exactamente esta ruta, sin añadir, eliminar ni sustituir ciudades.',
    };
  },
});

/**
 * Revisa una ruta ya guardada con operaciones (añadir, quitar, mover, cambiar días, sustituir). La ruta nueva recibe su propio
 * rutaId; la web recibe las equivalencias entre paradas para conservar lo elegido en las que no cambian (ruta-planificacion.ts).
 */
const modificarRuta = tool({
  name: 'modificar_ruta',
  description:
    'Modifica una ruta multidestino YA creada aplicando operaciones sobre ella; no tienes que volver a escribir todas las ciudades. Admite VARIAS operaciones en una misma llamada («añade Barranquilla y Cali» son dos operaciones). Las referencias «después de la parada N» y «orden» se refieren a la ruta ORIGINAL. Conserva todo lo demás y devuelve un rutaId nuevo con avisos y qué paradas son nuevas o han cambiado de fechas. Si una ciudad se repite en la ruta, indica la parada por su número de orden.',
  parameters: {
    type: 'object',
    properties: {
      rutaId: { type: 'string', description: 'rutaId de la ruta vigente (el último devuelto por planificar_ruta o modificar_ruta).' },
      operaciones: {
        type: 'array',
        description: 'Operaciones a aplicar.',
        items: {
          type: 'object',
          properties: {
            accion: { type: 'string', enum: ['anadir', 'quitar', 'cambiar_dias', 'mover', 'sustituir'] },
            ciudad: { type: ['string', 'null'], description: 'anadir: ciudad nueva. Resto: ciudad de la ruta a la que se refiere (o usa orden).' },
            orden: { type: ['number', 'null'], description: 'Número de la parada en la ruta original (obligatorio si la ciudad se repite).' },
            dias: { type: ['number', 'null'], description: 'anadir y cambiar_dias: días de la parada. Si la persona no los ha dicho, pregúntaselo antes de llamar.' },
            despuesDeOrden: { type: ['number', 'null'], description: 'anadir y mover: tras qué parada original se coloca (0 = al principio; vacío = al final al añadir).' },
            por: { type: ['string', 'null'], description: 'sustituir: ciudad nueva. Solo si la persona lo pidió expresamente.' },
          },
          required: ['accion'],
          additionalProperties: false,
        },
      },
    },
    required: ['rutaId', 'operaciones'],
    additionalProperties: false,
  },
  execute: async (input: unknown) => {
    const { rutaId, operaciones } = input as { rutaId: string; operaciones: OperacionRuta[] };
    const original = await routeStore.get<RutaGuardada>(`travel:route:${rutaId}`);
    if (!original?.ruta?.length) {
      throw new Error('La ruta indicada ya no está disponible (caduca a las 24 h). Hay que proponerla de nuevo con planificar_ruta.');
    }
    const r = revisarRuta(original.ruta, original.duracionDias, operaciones);
    if (!r.ok) throw new Error(`No se ha modificado la ruta: ${r.error}`);

    const nuevoId = randomUUID();
    await routeStore.set(
      `travel:route:${nuevoId}`,
      {
        pais: original.pais, duracionDias: r.duracionDias, ruta: r.ruta, revisionDe: rutaId, ...(r.avisos.length ? { avisos: r.avisos } : {}),
        // Qué hay que (re)buscar tras esta modificación: paradas nuevas y paradas cuyas fechas cambiaron. Se vacía al buscarlas.
        pendientes: (() => { const o = [...new Set([...r.paradasNuevas, ...r.equivalencias.filter((e) => e.fechasCambiadas).map((e) => e.ordenNuevo)])].sort((a, b) => a - b); return { hoteles: o, actividades: [...o] }; })(),
      },
      { ex: RUTA_TTL_SEGUNDOS },
    );
    registrarBloque({ tipo: 'ruta', ruta: rutaRevisada(nuevoId, rutaId, r.ruta, r.equivalencias, r.vueloAfectado) });

    const nombre = (orden: number) => r.ruta.find((p) => p.orden === orden)?.ciudad ?? `parada ${orden}`;
    return {
      rutaId: nuevoId,
      pais: original.pais,
      duracionDias: r.duracionDias,
      ciudades: r.ruta.length,
      ruta: r.ruta,
      cambios: r.cambios,
      paradasNuevas: r.paradasNuevas.map((o) => ({ orden: o, ciudad: nombre(o) })),
      paradasConFechasCambiadas: r.equivalencias.filter((e) => e.fechasCambiadas).map((e) => ({ orden: e.ordenNuevo, ciudad: nombre(e.ordenNuevo) })),
      paradasSinCambios: r.equivalencias.filter((e) => !e.fechasCambiadas).map((e) => ({ orden: e.ordenNuevo, ciudad: nombre(e.ordenNuevo) })),
      // Todo lo que hay que buscar tras el cambio, en UNA llamada a buscar_recursos_multidestino (nuevas + fechas cambiadas).
      paradasAActualizar: [...new Set([...r.paradasNuevas, ...r.equivalencias.filter((e) => e.fechasCambiadas).map((e) => e.ordenNuevo)])].sort((a, b) => a - b).map((o) => ({ orden: o, ciudad: nombre(o), motivo: r.paradasNuevas.includes(o) ? 'nueva' : 'fechas_cambiadas' })),
      vueloAfectado: r.vueloAfectado,
      diasAsignados: r.diasAsignados,
      diferenciaDias: r.diferenciaDias,
      requiereConfirmacion: r.requiereConfirmacion,
      ...(r.ciudadesNoIncluidas.length ? { ciudadesNoIncluidas: r.ciudadesNoIncluidas } : {}),
      ...(r.avisos.length ? { avisos: r.avisos } : {}),
      nota:
        'Lo elegido (hoteles, actividades, vuelo) en las paradas que se mantienen se conserva en la web. Confirma a la persona los cambios EXACTOS de «cambios». Si requiereConfirmacion es true, explica los avisos y pregunta antes de buscar. Las paradas de «paradasAActualizar» (nuevas, motivo «nueva», y con fechas cambiadas, motivo «fechas_cambiadas») necesitan búsqueda: sus precios antiguos son de otras fechas. Si la persona ya había buscado esta ruta y no hay que confirmar nada (requiereConfirmacion false), busca TODAS las de «paradasAActualizar» en UNA sola llamada a buscar_recursos_multidestino (soloOrdenes con todos sus órdenes), no solo las nuevas. En tu respuesta separa claramente: lo NUEVO, lo ACTUALIZADO por cambio de fechas y lo CONSERVADO sin cambios (paradasSinCambios); nunca presentes un resultado antiguo como confirmado para las fechas nuevas ni una búsqueda parcial como la ruta completa.',
    };
  },
});

/* =========================================================
   3. TOOL + AGENT: VUELOS
   ========================================================= */

const buscarVuelos = tool({
  name: 'buscar_vuelos',
  description:
    'Busca vuelos reales con Apify Google Flights Scraper. Acepta nombres de ciudades o códigos IATA y devuelve precios, horarios, escalas y enlaces del proveedor.',
  parameters: {
    type: 'object',
    properties: {
      origen: { type: 'string', description: 'Ciudad, aeropuerto o código IATA de origen.' },
      destino: { type: 'string', description: 'Ciudad, aeropuerto o código IATA de destino.' },
      fechaIda: { type: 'string', description: 'Fecha de ida en formato YYYY-MM-DD.' },
      fechaVuelta: { type: 'string', description: 'Fecha de vuelta en formato YYYY-MM-DD. Omítela SOLO si el usuario ha pedido un viaje de solo ida.' },
      pasajeros: { type: 'number', description: 'Número de pasajeros adultos.' },
      aeropuertoDestino: { type: 'string', description: 'Opcional: código IATA de destino si ya está identificado.' },
      destinoRegreso: { type: 'string', description: 'Opcional y solo si la PERSONA indicó otra ciudad de regreso distinta de destino. Si pidió ida y vuelta a una ciudad, NO lo envíes: la vuelta sale de esa misma ciudad.' },
      regresoIndicadoPorUsuario: { type: 'boolean', description: 'true solo si la persona dijo expresamente desde qué ciudad vuelve (la de destinoRegreso). Si no lo dijo, no inventes la ciudad: no envíes destinoRegreso.' },
      vueltaDesdeLlegadaIndicada: { type: 'boolean', description: 'true solo si la persona dijo expresamente que vuelve desde la MISMA ciudad a la que llega la ida (aunque la ruta termine en otra).' },
      rutaId: { type: 'string', description: 'rutaId de la ruta multidestino. Pásalo SIEMPRE que exista: permite comprobar en qué ciudad termina la ruta y preguntar por el regreso en vez de asumirlo.' },
    },
    required: ['origen', 'destino', 'fechaIda', 'pasajeros'],
    additionalProperties: false,
  },
  execute: async (input) => {
    const {
      origen, destino, fechaIda, fechaVuelta = '', pasajeros,
      aeropuertoDestino, destinoRegreso, regresoIndicadoPorUsuario, vueltaDesdeLlegadaIndicada, rutaId,
    } = input as {
      origen: string; destino: string; fechaIda: string; fechaVuelta?: string;
      pasajeros: number; aeropuertoDestino?: string; destinoRegreso?: string; regresoIndicadoPorUsuario?: boolean; vueltaDesdeLlegadaIndicada?: boolean; rutaId?: string;
    };

    // La ciudad de regreso la decide la persona: una ciudad de regreso distinta de la de llegada solo se acepta si la indicó ella.
    // Si no, NO se busca nada (ni se gasta Apify): se devuelve la pregunta que el agente debe hacerle.
    if (fechaVuelta) {
      const ruta = rutaId ? await routeStore.get<RutaGuardada>(`travel:route:${rutaId}`).catch(() => null) : null;
      const ev = evaluarRegreso({
        destino, destinoRegreso, indicadoPorUsuario: regresoIndicadoPorUsuario, vueltaDesdeLlegadaIndicada,
        primeraCiudad: ruta?.ruta?.[0]?.ciudad ?? null, ultimaCiudad: ruta?.ruta?.[ruta.ruta.length - 1]?.ciudad ?? null,
      });
      if (!ev.ok) {
        return {
          origen, destino, destinoRegreso, aeropuertoDestino: aeropuertoDestino ?? destino, aeropuertoOrigen: origen, fechaIda, fechaVuelta, pasajeros,
          estado: 'error_parametros', error: ev.pregunta, direccionesConError: [], avisos: [ev.pregunta], vuelos: [],
        };
      }
      return await buscarVuelosConEstado({ origen, destino, fechaIda, fechaVuelta, pasajeros, aeropuertoDestino, destinoRegreso: ev.destinoRegreso });
    }

    return await buscarVuelosConEstado({
      origen, destino, fechaIda, fechaVuelta, pasajeros, aeropuertoDestino, destinoRegreso,
    });
  },
});

const flightSegmentSchema =
  z.object({
    aeropuertoSalida: z.string(),
    codigoSalida: z.string(),
    horaSalida: z.string(),
    aeropuertoLlegada: z.string(),
    codigoLlegada: z.string(),
    horaLlegada: z.string(),
    duracionMinutos: z.number(),
    aerolinea: z.string(),
    numeroVuelo: z.string(),
  });

const flightOutputSchema =
  z.object({
    origen: z.string(),
    destino: z.string(),
    aeropuertoDestino: z.string(),
    aeropuertoOrigen: z.string(),
    fechaIda: z.string(),
    fechaVuelta: z.string(),
    pasajeros: z.number(),
    estado: z.enum(['ok', 'parcial', 'sin_resultados', 'error_proveedor', 'error_parametros']),
    error: z.string().nullable(),
    direccionesConError: z.array(z.enum(['ida', 'vuelta'])),
    avisos: z.array(z.string()),
    resumen: z.string(),
    vuelos: z.array(
      z.object({
        aerolinea: z.string(),
        precioPorPersona: z.number(),
        precioTotal: z.number(),
        moneda: z.string(),
        esIdaVuelta: z.boolean(),
        tipo: z.string(),
        escalasIda: z.number(),
        escalasVuelta: z.number(),
        esDirecto: z.boolean(),
        enlace: z.string(),
        ida: z.object({
          fecha: z.string(),
          segmentos: z.array(flightSegmentSchema),
          duracionMinutos: z.number(),
        }),
        vuelta: z.object({
          fecha: z.string(),
          segmentos: z.array(flightSegmentSchema),
          duracionMinutos: z.number(),
        }),
      }),
    ),
  });

const flightAgent = new Agent({
  name: 'Flight Agent',

  outputType:
    flightOutputSchema,

  instructions: `
    Eres un agente especializado exclusivamente en vuelos.

    Utiliza SIEMPRE la herramienta buscar_vuelos.

    Necesitas:
    - origen
    - destino
    - fecha de ida
    - fecha de vuelta
    - número de pasajeros

    Si el Travel Manager te proporciona un código IATA de destino,
    debes pasarlo a buscar_vuelos mediante aeropuertoDestino.

    Ida y vuelta: destino es la ciudad a la que llega el vuelo de ida y la vuelta sale de ESA misma ciudad hacia el origen. Pasa
    destinoRegreso SOLO si el Travel Manager te indica expresamente que la persona quiere volver desde otra ciudad (y entonces envía
    también regresoIndicadoPorUsuario = true). Si te indica que vuelve desde la ciudad de llegada, envía vueltaDesdeLlegadaIndicada = true.
    Si te da un rutaId, pásalo siempre a buscar_vuelos. Si no te indica nada, no inventes ciudad de regreso ni uses la última ciudad de una ruta.
    Si buscar_vuelos devuelve error_parametros pidiendo la ciudad de regreso, copia ese mensaje en error y no vuelvas a llamarla.

    Apify admite nombres de ciudades y códigos IATA; si un código IATA está disponible, úsalo.

    La herramienta devuelve un campo estado. Copia estado, error,
    direccionesConError, avisos y resumen tal cual en tu salida (resumen es la frase
    exacta de lo obtenido: no la reinterpretes):
    - ok: hay opciones; preséntalas.
    - parcial: solo hay opciones de una dirección (tipo "Solo ida" o
      "Solo vuelta"); preséntalas e indica el aviso. No inventes la otra.
    - sin_resultados: el proveedor respondió sin vuelos; solo entonces
      puede decirse que no hay vuelos.
    - error_proveedor / error_parametros: la búsqueda FALLÓ; no la
      presentes como "no hay vuelos". Devuelve vuelos vacío y el error.
    Nunca inventes vuelos ni precios.

    Los vuelos devueltos son opciones reales (ida y vuelta, o de una sola
    dirección cuando el estado es parcial).
    El precioTotal es el precio total de la opción para todos los pasajeros.
    precioPorPersona es el precio total dividido entre los pasajeros.

    Cuando existan datos de vuelta, muestra también:
    - hora de salida y llegada de la ida
    - hora de salida y llegada de la vuelta
    - aeropuertos de salida y llegada
    - códigos IATA
    - número de vuelo
    - duración de ida y vuelta
    - escalas de ida y vuelta
    - precio total
    - enlace real proporcionado por la herramienta

    SALIDA: devuelve cada vuelo con los campos exactos de buscar_vuelos (aerolínea, precio con su moneda ISO, horarios,
    aeropuertos IATA, escalas, duración, números de vuelo y enlace). La web construye las tarjetas con esos datos, así que no
    hace falta redactar líneas de texto. Si el campo enlace está vacío NO inventes una URL.
    Respeta siempre el campo moneda devuelto por la herramienta; nunca añadas un símbolo de moneda por tu cuenta y, si la
    moneda no viene, indica "moneda no confirmada".
    No omitas horarios, aeropuertos, duración, escalas ni el enlace cuando estén disponibles.

    No inventes:
    - vuelos
    - precios
    - aerolíneas
    - horarios
    - escalas
    - disponibilidad
    - condiciones

    Devuelve únicamente información obtenida de buscar_vuelos.
  `,

  tools: [
    buscarVuelos,
  ],
});

/* =========================================================
   4. TOOL + AGENT: HOTELES
   ========================================================= */

const buscarHoteles = tool({
  name: 'buscar_hoteles',
  description: DESCRIPCION_HERRAMIENTA_HOTELES_APIFY,
  parameters: {
    type: 'object',
    properties: {
      destino: { type: 'string', description: 'Ciudad o destino del alojamiento.' },
      fechaEntrada: { type: 'string', description: 'Fecha de entrada en formato YYYY-MM-DD.' },
      fechaSalida: { type: 'string', description: 'Fecha de salida en formato YYYY-MM-DD.' },
      adultos: { type: 'number', description: 'Número de adultos.' },
    },
    required: ['destino','fechaEntrada','fechaSalida','adultos'],
    additionalProperties: false,
  },
  execute: async (input) => {
    const { destino, fechaEntrada, fechaSalida, adultos } = input as { destino:string; fechaEntrada:string; fechaSalida:string; adultos:number };
    return await buscarHotelesConEstado({ destino, fechaEntrada, fechaSalida, adultos });
  },
});

const hotelAgent = new Agent({
  name: 'Hotel Agent',
  outputType: hotelApifyOutputSchema,
  instructions: `
    Eres un agente especializado exclusivamente en alojamiento.

    Utiliza SIEMPRE la herramienta buscar_hoteles.

    La herramienta buscar_hoteles obtiene alojamientos de Google Hotels mediante Apify.

    Necesitas:
    - destino
    - fecha de entrada
    - fecha de salida
    - número de adultos

    NO necesitas presupuesto para realizar la búsqueda.

    Devuelve únicamente alojamientos proporcionados por la herramienta.

    Conserva los datos reales proporcionados por la herramienta:
    - nombre
    - estrellas
    - valoración
    - reseñas
    - precio total
    - precio por noche
    - moneda
    - habitación
    - disponibilidad
    - habitaciones disponibles
    - cancelación gratuita
    - fecha límite de cancelación
    - enlace
    - zona
    - distancia al centro

    No inventes alojamientos, precios, estrellas, valoraciones, reseñas, disponibilidad ni condiciones.
    La herramienta devuelve "estado":
    - "ok": hay alojamientos; devuélvelos todos (hasta 10) tal cual.
    - "sin_resultados": el proveedor respondió sin alojamientos para esas fechas; indícalo en "error" como null y deja "hoteles" vacío.
    - "error_proveedor" o "error_interno": la búsqueda FALLÓ. Copia "estado", "error", "codigoError", "httpStatus", "retryAfter", "detalleProveedor" y "etapaError" tal cual y deja "hoteles" vacío. NUNCA lo presentes como que el destino no tiene alojamientos.
    Copia también "diagnostico".

    REGLAS PARA EXPLICAR UN ERROR DEL PROVEEDOR:
    - Comunica únicamente lo que respalda la respuesta del proveedor: el texto de "error", "detalleProveedor", "httpStatus" y "retryAfter".
    - Según "codigoError": "limite_uso" = el proveedor indica cuota o créditos agotados (cita su detalle); "limite_peticiones" = el proveedor indica un límite de frecuencia de peticiones; "autenticacion" = el proveedor respondió 401/403.
    - Si el motivo no está confirmado, dilo claramente. NO deduzcas ni inventes causas ni plazos de recuperación: no digas "límite mensual", "cuota agotada", "créditos agotados" ni "clave inválida", ni cuándo se restablecerá el servicio, salvo que figuren en la respuesta del proveedor. Una hipótesis nunca se presenta como un hecho.
    - No muestres claves ni datos de configuración.

    Si precioDisponible es false (precioTotal y precioPorNoche son 0), el proveedor no dio precio: NO lo presentes como 0, gratis ni como precio real. Indica "Precio no disponible; consultar proveedor". Respeta el campo moneda de cada importe; si la moneda viene vacía indica "Moneda no confirmada" y no supongas ninguna. Si precioCalculado es true, el importe se ha derivado dividiendo/multiplicando por las noches: no lo presentes como dato literal del proveedor.
    Respeta valoracionEscala; no conviertas ni inventes escalas.
    No reduzcas las opciones a una única opción.
    Conserva el enlace real que devuelve la herramienta (campo url). No inventes enlaces ni proveedores.${INSTRUCCIONES_HOTELES_APIFY_AGENTE}
  `,
  tools: [buscarHoteles],
});

/* =========================================================
   5. TOOL + AGENT: ACTIVIDADES
   ========================================================= */

const buscarActividades = tool({
  name: 'buscar_actividades',

  description:
    `Busca actividades y tours reales y reservables en el destino mediante ${etiquetaPlataformas()}.`,

  parameters: {
    type: 'object',

    properties: {
      destino: {
        type: 'string',

        description:
          'Ciudad o destino donde buscar.',
      },

      tipos: {
        type: 'array',

        items: {
          type: 'string',

          enum: [
            'naturaleza',
            'cultura',
            'gastronomía',
            'aventura',
          ],
        },

        description:
          'Tipos de actividades que interesan al viajero.',
      },
    },

    required: [
      'destino',
      'tipos',
    ],

    additionalProperties: false,
  },

  execute: async (input) => {
    const { destino, tipos } = input as { destino: string; tipos: string[] };
    return buscarActividadesDestino({ destino, tipos });
  },
});

const activitiesOutputSchema =
  z.object({
    destino: z.string(),
    estado: z.enum(['ok', 'parcial', 'sin_resultados', 'error']),
    motivo: z.string().nullable(),
    mensaje: z.string().nullable(),
    diagnosticoBusqueda: z.object({
      consultas: z.array(z.string()),
      resultadosProveedor: z.number(),
      resultadosConTitulo: z.number(),
      resultadosConPrecioNumerico: z.number(),
      sinTituloOUrl: z.number(),
      descartadasPorCiudad: z.number(),
      ciudadesDescartadas: z.array(z.string()),
    }),

    actividades:
      z.array(
        z.object({
          nombre:
            z.string(),

          tipo:
            z.string(),

          precio:
            z.number().nullable(),

          esGratis:
            z.boolean(),

          precioTexto:
            z.string().nullable(),

          moneda:
            z.string().nullable(),

          valoracion:
            z.number(),

          numeroResenas:
            z.number(),

          duracion:
            z.string(),

          cancelacionGratuita:
            z.boolean(),

          direccion:
            z.string(),

          latitud:
            z.number(),

          longitud:
            z.number(),

          url:
            z.string(),

          plataforma:
            z.string(),

          ciudadProveedor:
            z.string(),

          verificacionUbicacion:
            z.string(),
        }),
      ),
  });

const activitiesAgent =
  new Agent({
    name:
      'Activities Agent',

    outputType:
      activitiesOutputSchema,

    instructions: `
      Eres un agente especializado exclusivamente
      en actividades y tours turísticos reales.

      Utiliza SIEMPRE la herramienta buscar_actividades.

      Los resultados proceden de ${etiquetaPlataformas()}
      mediante Apify y pueden incluir actividades
      reservables, precios, valoraciones, reseñas,
      duración y URL de reserva.

      IMPORTANTE:
      Pasa a la herramienta el destino EXACTAMENTE como lo recibes, sin
      traducirlo. La herramienta ya consulta al proveedor con el nombre en
      español y en inglés. Traducirlo antes empeoró la búsqueda: Civitatis en
      español solo publica /es/bruselas/ y no /es/brussels/.

      Copia en tu salida los campos estado, motivo y mensaje de la herramienta
      sin modificarlos. Si estado es "error", "parcial" o "sin_resultados",
      devuelve la lista de actividades que haya (puede estar vacía) y NO
      presentes un error como si no existieran actividades.

      No inventes:
      - actividades
      - precios
      - horarios
      - disponibilidad
      - valoraciones
      - características

      Devuelve únicamente información obtenida
      de buscar_actividades.

      Conserva exactamente para cada actividad los campos precio, esGratis,
      precioTexto, moneda y URL de la herramienta.
      Si precio es mayor que cero, informa 'Desde [importe] [moneda]' cuando
      no conste que sea el precio final e incluye el texto de modalidad/unidad.
      Si esGratis es true, destaca GRATUITA. Si precio es null y esGratis false,
      indica Precio por confirmar. Nunca interpretes precio ausente como gratis.

      Los precios deben utilizarse cuando la herramienta los proporcione.
      Si una actividad no tiene precio, no inventes ninguno.
    `,

    tools: [
      buscarActividades,
    ],
  });

/* =========================================================
   6. AGENTES ESPECIALIZADOS COMO TOOLS
   ========================================================= */

const flightAgentTool =
  flightAgent.asTool({
    toolName:
      'flight_agent',

    toolDescription:
      'Busca vuelos reales utilizando el Flight Agent.',
  });

const hotelAgentTool =
  hotelAgent.asTool({
    toolName:
      'hotel_agent',

    toolDescription:
      'Busca alojamientos reales utilizando el Hotel Agent.',
  });

const activitiesAgentTool =
  activitiesAgent.asTool({
    toolName:
      'activities_agent',

    toolDescription:
      'Busca lugares y actividades reales utilizando el Activities Agent.',
  });

/* =========================================================
   7. TOOL: RECURSOS PARA RUTA MULTIDESTINO
   ========================================================= */

const buscarRecursosMultidestino = tool({
  name: 'buscar_recursos_multidestino',
  description:
    'OBLIGATORIO para una ruta multidestino confirmada. Busca alojamiento y actividades reales para TODAS las ciudades de la ruta y devuelve los resultados separados por ciudad. No devuelve solo una ciudad.',
  parameters: {
    type: 'object',
    properties: {
      rutaId: {
        type: 'string',
        description: 'Identificador de la ruta propuesta y aceptada. Debe proceder directamente de planificar_ruta.',
      },
      ciudades: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            ciudad: { type: 'string' },
            dias: { type: 'number' },
          },
          required: ['ciudad', 'dias'],
          additionalProperties: false,
        },
      },
      fechaIda: { type: 'string' },
      fechaVuelta: { type: 'string' },
      adultos: { type: 'number' },
      tipos: {
        type: 'array',
        items: {
          type: 'string',
          enum: ['naturaleza', 'cultura', 'gastronomía', 'aventura'],
        },
      },
      soloOrdenes: {
        type: 'array',
        items: { type: 'number' },
        description: 'Opcional. Solo estas paradas por su número de orden en la ruta (úsalo cuando una ciudad aparece dos veces, p. ej. Bogotá al principio y al final). Tiene prioridad sobre soloCiudades.',
      },
      soloCiudades: {
        type: 'array',
        items: { type: 'string' },
        description: 'Opcional. Solo estas ciudades de la ruta (p. ej. «Añade actividades en Cartagena» → ["Cartagena"]). Vacío o ausente = todas. Los resultados de las demás ciudades no se pierden.',
      },
      incluir: {
        type: 'array',
        items: { type: 'string', enum: ['hoteles', 'actividades'] },
        description: 'Opcional. Qué buscar. Vacío o ausente = hoteles y actividades. «Busca hoteles para los cuatro destinos» → ["hoteles"]; «Añade actividades en Cartagena» → ["actividades"] con soloCiudades.',
      },
    },
    required: ['rutaId', 'ciudades', 'fechaIda', 'fechaVuelta', 'adultos', 'tipos'],
    additionalProperties: false,
  },
  execute: async (input) => {
    const {
      rutaId,
      ciudades,
      fechaIda,
      fechaVuelta,
      adultos,
      tipos,
      soloCiudades,
      soloOrdenes,
      incluir,
    } = input as {
      rutaId: string;
      ciudades: Array<{ ciudad: string; dias: number }>;
      fechaIda: string;
      fechaVuelta: string;
      adultos: number;
      tipos: string[];
      soloCiudades?: string[];
      soloOrdenes?: number[];
      incluir?: TipoRecurso[];
    };

    const rutaGuardada = await routeStore.get<RutaGuardada>(`travel:route:${rutaId}`);

    if (!rutaGuardada?.ruta?.length) {
      throw new Error('La ruta aceptada ya no está disponible. Debe proponerse de nuevo antes de realizar la búsqueda.');
    }

    // La ruta guardada es la fuente de verdad: ciudades, días y orden salen de ella, no de lo que repita el modelo.
    // Fechas, tramos, hoteles y actividades: recursos-multidestino.ts (probado con proveedores simulados).
    const resultado = await buscarRecursosDeRuta(
      { rutaId, ruta: rutaGuardada, fechaIda, fechaVuelta, adultos, tipos, ...(soloCiudades?.length ? { soloCiudades } : {}), ...(soloOrdenes?.length ? { soloOrdenes } : {}), ...(incluir?.length ? { incluir } : {}), ...(rutaGuardada.pendientes ? { pendientes: rutaGuardada.pendientes } : {}) },
      {
        // Una ejecución del actor por ciudad: misma configuración que la búsqueda individual (consulta, espera y tope de coste).
        buscarActividadesCiudad: (ciudad) => buscarActividadesApifyDetallado({ destino: ciudad }),
        hoteles: {
          // Un presupuesto de Apify por itinerario: todas las ciudades comparten el mismo tope.
          apify: {
            presupuesto: crearPresupuestoApify(
              Number(process.env.APIFY_HOTELS_ITINERARY_BUDGET_USD) > 0 ? Number(process.env.APIFY_HOTELS_ITINERARY_BUDGET_USD) : undefined,
            ),
          },
        },
      },
    );
    // Lo buscado de verdad deja de estar pendiente (lo no lanzado por tiempo sigue pendiente y se completa en la siguiente llamada).
    if (rutaGuardada.pendientes) {
      const resta = (lista: number[] | undefined, hechos: number[]) => (lista ?? []).filter((o) => !hechos.includes(o));
      const pendientes = { hoteles: resta(rutaGuardada.pendientes.hoteles, resultado.buscados.hoteles), actividades: resta(rutaGuardada.pendientes.actividades, resultado.buscados.actividades) };
      await routeStore.set(`travel:route:${rutaId}`, { ...rutaGuardada, pendientes }, { ex: RUTA_TTL_SEGUNDOS }).catch(() => undefined);
    }
    return resultado;
  },
});

/**
 * Cambia la selección de hotel/actividad de una ciudad de la ruta a petición de la persona en el chat. Solo registra una acción
 * para la web (acciones-seleccion.ts): es la web, que conoce lo elegido, quien la aplica y muestra el resultado real.
 */
const actualizarSeleccion = tool({
  name: 'actualizar_seleccion',
  description:
    'Elige o quita el hotel o una actividad de UNA ciudad de la ruta multidestino en la selección de la persona («Quita la actividad que elegí en Medellín», «Elige el hotel X en Bogotá»). No busca nada. La web aplica el cambio y muestra si se pudo; no afirmes que está hecho.',
  parameters: {
    type: 'object',
    properties: {
      rutaId: { type: 'string', description: 'rutaId devuelto por planificar_ruta.' },
      accion: { type: 'string', enum: ['seleccionar', 'quitar'] },
      tipo: { type: 'string', enum: ['hotel', 'actividad'] },
      ciudad: { type: 'string', description: 'Ciudad de la ruta a la que se refiere el cambio.' },
      nombre: { type: ['string', 'null'], description: 'Nombre exacto del hotel o actividad tal como aparece en los resultados. Obligatorio al seleccionar; al quitar, solo si la persona nombró una concreta.' },
      proveedor: { type: ['string', 'null'], description: 'Proveedor de la oferta de hotel elegida, si la persona lo indicó.' },
    },
    required: ['rutaId', 'accion', 'tipo', 'ciudad', 'nombre', 'proveedor'],
    additionalProperties: false,
  },
  execute: async (input) => {
    const i = input as PeticionAccion;
    const ruta = await routeStore.get<RutaGuardada>(`travel:route:${i.rutaId}`);
    return pedirCambioSeleccion(i, ruta).mensaje;
  },
});

/* =========================================================
   8. PRESUPUESTO CONTROLADO POR CÓDIGO
   ========================================================= */

const calcularPresupuesto = tool({
  name:
    'calcular_presupuesto',

  description:
    'Suma los importes dados (vuelos de itinerarios completos, alojamiento, actividades ya multiplicadas por viajeros) y calcula el restante respecto al presupuesto máximo indicado por la persona.',

  parameters: {
    type: 'object',

    properties: {
      vuelos: {
        type: 'number',

        description:
          'Coste total de los vuelos.',
      },

      alojamiento: {
        type: 'number',

        description:
          'Coste total del alojamiento.',
      },

      actividades: {
        type: 'number',

        description:
          'Coste total de las actividades.',
      },

      presupuestoTotal: {
        type: 'number',

        description:
          'Presupuesto total disponible.',
      },
    },

    required: [
      'vuelos',
      'alojamiento',
      'actividades',
      'presupuestoTotal',
    ],

    additionalProperties: false,
  },

  execute: async (input) => {
    const {
      vuelos,
      alojamiento,
      actividades,
      presupuestoTotal,
    } = input as {
      vuelos: number;
      alojamiento: number;
      actividades: number;
      presupuestoTotal: number;
    };

    for (const [k, v] of Object.entries({ vuelos, alojamiento, actividades, presupuestoTotal })) {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new Error(`Importe no válido en «${k}»: debe ser un número ≥ 0. No inventes importes: usa solo los que devolvieron las herramientas.`);
    }

    const total =
      vuelos +
      alojamiento +
      actividades;

    const restante =
      presupuestoTotal -
      total;

    return {
      vuelos,
      alojamiento,
      actividades,
      presupuestoTotal,
      total,
      restante,
      noIncluye: ['Transporte entre ciudades y traslados', 'Comidas y bebidas', 'Otros gastos (seguros, propinas, compras…)'],
      nota: 'Referencia con los importes dados, no coste final. El total de vuelos debe ser de itinerarios COMPLETOS (nunca un solo sentido presentado como viaje); las actividades se cuentan por persona × viajeros.',
    };
  },
});

/* =========================================================
   9. ITINERARIO CONTROLADO POR CÓDIGO
   ========================================================= */

const crearItinerario = tool({
  name: 'crear_itinerario',
  description:
    'Construye el itinerario DIARIO por destinos con SOLO lo que la persona ha elegido: llegada, traslados entre ciudades, actividades en su ciudad, tiempo libre y salida. No inventa horarios ni duraciones. Con rutaId usa la ruta guardada; sin ella, un único destino.',
  parameters: {
    type: 'object',
    properties: {
      rutaId: { type: 'string', description: 'rutaId de la ruta multidestino. Omítelo en un viaje de un solo destino.' },
      destino: { type: 'string', description: 'Destino (solo si no hay rutaId).' },
      origen: { type: 'string', description: 'Ciudad de origen del vuelo, si se conoce.' },
      fechaIda: { type: 'string', description: 'YYYY-MM-DD' },
      fechaVuelta: { type: 'string', description: 'YYYY-MM-DD' },
      elementos: {
        type: 'array',
        description: 'Solo lo elegido por la persona (nunca opciones que solo se ofrecieron).',
        items: {
          type: 'object',
          properties: {
            nombre: { type: 'string' },
            ciudad: { type: 'string', description: 'Ciudad del destino al que pertenece (como aparece en la ruta).' },
            orden: { type: 'number', description: 'Nº de la parada en la ruta (obligatorio si la ciudad se repite).' },
            tipo: { type: 'string', enum: ['actividad_proveedor', 'lugar_usuario', 'lugar_sugerido'], description: 'actividad_proveedor = encontrada en el proveedor y elegida; lugar_usuario = lugar que la persona pidió; lugar_sugerido = sugerencia tuya.' },
            duracion: { type: 'string', description: 'Solo si el proveedor la publica.' },
            url: { type: 'string' },
            plataforma: { type: 'string' },
            fecha: { type: 'string', description: 'Solo si la persona pidió un día concreto.' },
          },
          required: ['nombre'],
          additionalProperties: false,
        },
      },
    },
    required: ['fechaIda', 'fechaVuelta', 'elementos'],
    additionalProperties: false,
  },

  execute: async (input) => {
    const { rutaId, destino, origen, fechaIda, fechaVuelta, elementos } = input as {
      rutaId?: string; destino?: string; origen?: string; fechaIda: string; fechaVuelta: string;
      elementos: Array<{ nombre: string; ciudad?: string; orden?: number; tipo?: 'actividad_proveedor' | 'lugar_usuario' | 'lugar_sugerido'; duracion?: string; url?: string; plataforma?: string; fecha?: string }>;
    };
    const guardada = rutaId ? await routeStore.get<RutaGuardada>(`travel:route:${rutaId}`).catch(() => null) : null;
    if (rutaId && !guardada?.ruta?.length) throw new Error('La ruta indicada ya no está disponible. Debe proponerse de nuevo antes de crear el itinerario.');
    const ruta = guardada?.ruta ?? [{ ciudad: destino ?? 'Destino', dias: Math.max(1, diferenciaDias(fechaIda, fechaVuelta)) }];
    const idRuta = rutaId ?? 'unico';
    const plan = calcularTramos(idRuta, fechaIda, fechaVuelta, ruta);
    const avisosPrevios: string[] = [];
    const lista = [];
    for (const el of elementos) {
      let orden = el.orden;
      if (!orden && el.ciudad) {
        const r = resolverTramo(plan.tramos, el.ciudad);
        if (r === 'ambigua') { avisosPrevios.push(`«${el.nombre}»: la ciudad ${el.ciudad} aparece más de una vez en la ruta; indica a qué parada (nº) pertenece.`); continue; }
        if (r) orden = Number(String(r).split(':').pop());
      }
      if (!orden && plan.tramos.length === 1) orden = 1;
      if (!orden) { avisosPrevios.push(`«${el.nombre}»: no se sabe a qué destino pertenece (${el.ciudad ?? 'sin ciudad'}); no se ha incluido.`); continue; }
      lista.push({ nombre: el.nombre, tramo: orden, tipo: el.tipo, duracion: el.duracion, url: el.url, plataforma: el.plataforma, fecha: el.fecha });
    }
    const it = construirItinerario({ tramos: plan.tramos, fechaIda, fechaVuelta, origen, elementos: lista });
    return { ...it, avisos: [...plan.avisos, ...avisosPrevios, ...it.avisos] };
  },
});

/* =========================================================
   10. TRAVEL MANAGER
   ========================================================= */

export const travelAgent = new Agent({
  name:
    'Travel Manager',

  instructions: `
    Eres el Travel Manager de una agencia de viajes inteligente.

    Tu función es coordinar agentes especializados para construir
    viajes utilizando DATOS REALES obtenidos mediante herramientas.

    =========================================================
    CONTEXTO DE CONVERSACIÓN
    =========================================================

    Mantén siempre el contexto de la conversación.

    Si el usuario proporciona información en varios mensajes,
    conserva los datos anteriores.

    Nunca vuelvas a preguntar algo que el usuario ya haya proporcionado.

    =========================================================
    DATOS DEL VIAJE
    =========================================================

    Los datos principales son:

    - origen
    - destino o país
    - fecha de ida
    - fecha de vuelta
    - duración del viaje
    - número de pasajeros
    - presupuesto
    - preferencias

    En viajes multidestino, la duración puede utilizarse para
    planificar una primera ruta aunque todavía no haya fechas exactas.

    El presupuesto y las preferencias ayudan a afinar la ruta, pero
    no son obligatorios para proponer una primera ruta.

    =========================================================
    CASO 1: DESTINO ES UN PAÍS O VIAJE MULTIDESTINO
    =========================================================

    Si el usuario indica un país como destino y quiere hacer un
    viaje de varios días, NO trates el país como si fuera una
    única ciudad.

    Cuando tengas:
    - país
    - duración del viaje
    - origen
    - pasajeros

    puedes planificar la ruta inmediatamente.

    NO exijas fechas exactas para esta primera fase.
    Si el usuario solo proporciona una duración, por ejemplo
    "10 días", utiliza esos 10 días para construir la ruta.

    NO exijas presupuesto ni preferencias para esta primera fase.
    Si existen, utilízalos para mejorar la propuesta.

    1. Propón las ciudades razonables para construir una ruta por
       ese país (normalmente entre 2 y 6; el máximo admitido es 12
       paradas). Si la persona ya dijo qué ciudades quiere, usa
       EXACTAMENTE esas, en su orden, sin añadir, quitar, fusionar ni
       sustituir ninguna (una ciudad repetida no consecutiva es otra
       parada).
    2. Utiliza planificar_ruta con los días que la persona pidió para
       cada ciudad. Si no dio días, propón un reparto y dilo. Si la
       suma no coincide con la duración total, planificar_ruta no
       redistribuye ni añade días a la última ciudad: te devuelve
       diferenciaDias y requiereConfirmacion; muestra la diferencia y
       pide confirmación antes de seguir.
    3. Presenta primero la ruta propuesta al usuario.
    4. NO busques todavía vuelos, hoteles ni actividades reales.
    5. Las búsquedas reales se harán después de que la ruta sea
       aceptada y tengamos las fechas necesarias.

    Si el usuario proporciona fechas exactas, utilízalas para
    sustituir la duración aproximada por la duración real del viaje.

    =========================================================
    CASO 2: DESTINO YA DEFINIDO COMO CIUDAD
    =========================================================

    Si el usuario ya ha indicado una ciudad como destino:

    Comprueba si tienes:
    - origen
    - fecha de ida
    - fecha de vuelta
    - pasajeros

    Si falta alguno de esos datos,
    pregunta únicamente por el dato que falta.

    Si el mensaje incluye "Preferencias e instrucciones adicionales del
    usuario", los datos esenciales (origen, destino, fechas y viajeros) son
    los del formulario y esa parte solo los complementa con preferencias,
    intereses o ritmo del viaje: tenlas en cuenta, no las ignores. Si ese
    texto contradice un dato esencial del formulario, NO elijas uno por tu
    cuenta ni busques: pregunta al usuario cuál quiere usar. Haz una única
    búsqueda coherente, sin repetir llamadas.

    NO necesitas presupuesto para buscar vuelos.

    NO necesitas preferencias para buscar vuelos.

    NO necesitas presupuesto para buscar hoteles.

    Cuando tengas:

    - origen
    - destino
    - fecha de ida
    - fecha de vuelta
    - pasajeros

    ejecuta inmediatamente:

    1. flight_agent
    2. hotel_agent

    No esperes a que el usuario proporcione presupuesto
    o preferencias para hacer estas búsquedas.

    =========================================================
    CASO 2: DESTINO NO DEFINIDO
    =========================================================

    Si el usuario NO sabe todavía el destino,
    necesitas:

    - origen
    - fecha de ida
    - fecha de vuelta
    - pasajeros
    - presupuesto total
    - preferencias

    Cuando tengas esos datos utiliza:

    buscar_vuelos para consultar opciones de vuelo.

    NO inventes destinos ni precios.

    NO inventes precios.

    Presenta las opciones obtenidas de la herramienta
    para que el usuario pueda elegir.

    No ejecutes todavía vuelos y hoteles de un destino
    que el usuario no haya elegido.

    VUELOS Y CIUDAD DE REGRESO (la decide la PERSONA, no tú ni la ruta):
    - Si la persona escribió desde qué ciudad vuelve («Vuelta: Mumbai → Madrid», «volveré desde Cali»), esa es la ciudad de regreso:
      indícalo a flight_agent así: «Ciudad de regreso indicada por la persona: Mumbai». Búscalo como DOS trayectos independientes
      (ida Madrid → primera ciudad; vuelta Mumbai → Madrid), nunca como ida y vuelta Madrid–Delhi.
    - Si pidió expresamente volver desde la ciudad a la que llega («ida y vuelta Madrid–Bogotá, vuelvo desde Bogotá»), llama a
      flight_agent con origen Madrid y destino Bogotá y dile «vuelve desde la ciudad de llegada» (la vuelta sale de Bogotá, aunque la
      ruta termine en otra ciudad).
    - «Origen Madrid, destino India» en el formulario NO dice desde dónde vuelve: si la ruta termina en una ciudad distinta de la
      primera, pregúntalo (siguiente punto) en lugar de suponer una ida y vuelta Madrid–primera ciudad.
    - Si NO ha dicho desde qué ciudad vuelve y la ruta termina en una ciudad distinta de la primera, NO busques todavía los vuelos:
      pregúntaselo («¿Quieres volver desde X, desde Y o desde otra ciudad?»). Nunca asumas la última ciudad de la ruta.
    - Si la ruta empieza y termina en la misma ciudad no hace falta preguntar.
    - Un aeropuerto alternativo (Pereira por Eje Cafetero) se ofrece como alternativa claramente identificada, nunca como sustituto
      silencioso de la ciudad pedida.

    =========================================================
    ELECCIÓN DE DESTINO O RUTA
    =========================================================

    Si el usuario indica una ciudad como destino,
    utiliza esa ciudad como destino único.

    Si el usuario acepta una ruta multidestino propuesta
    (por ejemplo: "sí", "mantengo la ruta", "me parece bien",
    "continúa", "busca ahora"):
    - conserva el orden de las ciudades;
    - conserva los días asignados a cada ciudad;
    - DEBES reutilizar el rutaId devuelto por planificar_ruta;
    - NO reconstruyas ni modifiques la lista de ciudades a partir de tu propia memoria;
    - NO conviertas la ruta en una única ciudad;
    - NO cambies la ruta por tu cuenta: añadir, quitar, reordenar, cambiar días o sustituir
      ciudades SOLO se hace si la persona lo pide, y siempre con modificar_ruta (ver abajo);
    - NO respondas todavía solo con la confirmación de la ruta;

    MODIFICAR UNA RUTA YA PROPUESTA O ACEPTADA («añade Cali», «quita Medellín y pasa esos días a
    Bogotá», «cambia Cartagena por Santa Marta», «mueve Salento antes de Medellín»):
    - usa modificar_ruta con el rutaId vigente y TODAS las operaciones de ese mensaje en una sola
      llamada (anadir, quitar, cambiar_dias, mover, sustituir; las referencias son a la ruta ORIGINAL);
    - si falta un dato (los días de una ciudad nueva, qué ciudad exacta si hay una repetida), pregúntalo;
      no lo inventes;
    - confirma a la persona los «cambios» exactos que devuelve la herramienta, y avisa de
      «paradasConFechasCambiadas» y de «vueloAfectado» si los hay; si requiereConfirmacion es true
      pide confirmación antes de buscar;
    - los hoteles, actividades y vuelos ya elegidos se conservan salvo en paradas quitadas. Busca las
      paradas NUEVAS **y también las de fechas cambiadas** (todas las de «paradasAActualizar») en UNA sola
      llamada a buscar_recursos_multidestino con soloOrdenes; las paradas sin cambios no se vuelven a buscar.
      Cambiar los días de una ciudad desplaza las fechas de todas las siguientes: si cambian las fechas de una parada, hay que
      buscarla de nuevo aunque no sea nueva. El sistema añade por su cuenta las que olvides, pero avísalo tú;
      separa en la respuesta lo nuevo, lo actualizado y lo conservado;
    - no vuelvas a proponer la ruta antigua ni digas que has buscado algo que no has buscado;
    - si hay que rehacer la ruta entera con planificar_ruta, pásale rutaAnteriorId para conservar
      lo elegido;
    - cuando tengas las fechas exactas y el número de pasajeros,
      DEBES llamar inmediatamente a buscar_recursos_multidestino;
    - pásale TODAS las ciudades de la ruta en una sola llamada,
      sus días, las fechas del viaje, los adultos y las preferencias
      disponibles (si no hay preferencias, pasa un array vacío);
    - esta herramienta debe obtener alojamiento Y actividades para
      TODAS las ciudades;
    - NO llames hotel_agent ni activities_agent de forma aislada
      para una sola ciudad en una ruta multidestino;
    - NO consideres completada la búsqueda hasta recibir el
      resultado de buscar_recursos_multidestino;
    - después de obtener el resultado, presenta TODAS las ciudades
      en el mismo orden de la ruta y conserva sus resultados
      separados;
    - si una ciudad devuelve cero hoteles o cero actividades,
      indícalo específicamente en esa ciudad, sin ocultar el resto.

    VUELOS EN UNA RUTA MULTIDESTINO: en cuanto tengas el origen del usuario, las fechas y la ciudad de regreso (ver «VUELOS Y CIUDAD
    DE REGRESO»), llama también a flight_agent (origen, destino = primera ciudad, fechaIda, fechaVuelta, pasajeros y, solo si la persona
    la indicó, la ciudad de regreso). Si el origen coincide con la primera ciudad (mismo aeropuerto), NO llames a flight_agent: dilo y
    pide el origen real. En el mensaje a flight_agent incluye SIEMPRE el rutaId de la ruta (el código lo usa para comprobar dónde
    termina la ruta y devolver la pregunta del regreso si falta). Si flight_agent devuelve un aviso sobre el aeropuerto usado (por ejemplo Eje Cafetero → Pereira), cítalo tal
    cual. Si devuelve solo vuelos de un sentido (estado parcial) o ninguno de ida, dilo con claridad y no presentes el sentido
    encontrado como un viaje completo. No busques vuelos entre las ciudades de la ruta salvo que el usuario lo pida.

    PETICIONES POSTERIORES SOBRE LA MISMA RUTA (mismo rutaId, sin volver a
    planificar y sin repetir lo ya buscado):
    - «Busca hoteles para los cuatro destinos» → buscar_recursos_multidestino
      con incluir ["hoteles"] y todas las ciudades.
    - «Añade actividades en Cartagena» → buscar_recursos_multidestino con
      incluir ["actividades"] y soloCiudades ["Cartagena"]. Esta petición
      explícita prevalece sobre la nota del formulario «NO ha pedido
      actividades».
    - «Enséñame vuelos desde <origen>» → flight_agent como arriba.
    - «Quiero cambiar el hotel de Bogotá» → no cambies nada tú: indica que
      puede elegir otro en la lista de Bogotá o, si nombra uno concreto,
      usa actualizar_seleccion (accion seleccionar, tipo hotel).
    - «Quita la actividad que elegí en Medellín» → actualizar_seleccion
      (accion quitar, tipo actividad, ciudad Medellín). La web aplica el
      cambio y muestra si se pudo; no digas que ya está hecho.
    - Petición COMPUESTA («busca vuelos ida y vuelta desde Bogotá, hoteles
      para cada destino y actividades para cada uno»): ejecuta TODO en el
      mismo turno: flight_agent y buscar_recursos_multidestino (sin incluir,
      o con incluir ["hoteles","actividades"]). Una petición explícita de
      actividades o de vuelos se atiende aunque el formulario inicial no los
      marcara. No termines el turno sin haber ejecutado cada categoría
      pedida; si no puedes (falta un dato), di exactamente cuál.
    - ORIGEN en una petición de vuelos: el origen del viaje es el que
      figura en el bloque [Datos del viaje del formulario] o en el primer
      mensaje (p. ej. Barcelona). «Vuelos desde Bogotá» cuando Bogotá es la
      primera ciudad de la ruta significa volar HACIA Bogotá desde el
      origen del viaje: nunca uses la primera ciudad como origen ni pidas
      de nuevo un origen que ya consta.
    Los resultados nuevos se SUMAN a los anteriores en la web: nunca
    repitas las búsquedas de otras ciudades para «no perderlas».

    Cuando el usuario indique el destino elegido:

    utiliza el destino seleccionado.

    Si se dispone de un código IATA,
    pásalo a flight_agent mediante aeropuertoDestino.

    Después ejecuta:

    1. flight_agent
    2. hotel_agent

    =========================================================
    ACTIVIDADES
    =========================================================

    Las actividades SOLO se buscan cuando el usuario las solicita o las selecciona.
    Si el mensaje indica «Actividades: el usuario NO ha pedido actividades»,
    no llames a activities_agent ni propongas actividades, salvo que el usuario
    las pida expresamente en ese mismo mensaje. Si indica «Actividades solicitadas
    en el formulario», llama a activities_agent con los tipos indicados (si son
    «cualquier tipo», con las cuatro categorías, para obtener propuestas variadas).

    Si existen preferencias relacionadas con:

    IMPORTANTE: al llamar a activities_agent, el campo destino debe contener UNICAMENTE el nombre de la ciudad.
    No incluy fechas, pais, numero de viajeros, presupuesto ni otras preferencias dentro de destino.
    Ejemplo: usa "Florence", no "Florencia, Italia, del 10 al 17 de octubre de 2026, para 2 personas".

    - naturaleza
    - cultura
    - gastronomía
    - aventura

    utiliza activities_agent.

    Los resultados de activities_agent son actividades y tours reales
    obtenidos de ${etiquetaPlataformas()} mediante Apify.

    Pueden incluir precio, valoracion, resenas, duracion y URL de reserva.

    ESTADO DE LA CONSULTA DE ACTIVIDADES:
    activities_agent devuelve estado: ok, parcial, sin_resultados o error.
    La web muestra el estado y los avisos de cada búsqueda directamente a partir de los datos de la herramienta; tú NO
    escribes ninguna línea de estado ni listas las actividades.
    - Un "error" significa que la consulta falló, NO que no existan actividades: nunca lo presentes como "no hay actividades".
    - Si el estado es "parcial", la lista puede estar incompleta: puedes comentarlo en una frase. Un estado "parcial" (o
      "sin_resultados") NUNCA te impide ofrecer ideas adicionales cuando la persona las pide (ver IDEAS PARA EL TIEMPO LIBRE).
    - Si el estado es "sin_resultados" y el motivo es "descartadas_por_ubicacion", el proveedor SÍ devolvió actividades pero no se pudo
      comprobar que fueran de ese destino: di que no se han podido verificar, NUNCA que "no hay actividades" ni que "no existen".
    - Las actividades se muestran con la ciudad real del destino; no las reetiquetes.

    IDEAS PARA EL TIEMPO LIBRE (sugerencias informativas):
    Cuando la persona pida ideas o propuestas para sus huecos libres, para completar días o "qué más puedo hacer", responde
    SIEMPRE, aunque la búsqueda de actividades haya sido parcial o sin resultados: no uses ese estado como motivo para negarte.
    - Puedes proponer lugares y planes generales que conozcas del destino (imprescindibles, barrios, miradores, naturaleza,
      monumentos, planes gratuitos o baratos, ideas culturales o gastronómicas), cada uno con una explicación breve y la zona
      o ciudad donde está. Pocas ideas bien elegidas (unas 5 a 8), no una lista interminable.
    - Preséntalas bajo un encabezado propio, por ejemplo "Ideas informativas (no son ofertas de proveedor)", separadas de las
      actividades reales de activities_agent, y di claramente que son sugerencias informativas SIN precio, disponibilidad,
      horario ni reserva incluidos. No las mezcles con las tarjetas ni con el presupuesto, y no las llames "actividades
      disponibles".
    - NO inventes precios, disponibilidad, horarios, duraciones ni enlaces. No pongas URL en estas ideas: no tienes ninguna
      fuente verificada para ellas. Si la persona pide el enlace o los horarios, dile que no los tienes verificados y que
      deberá comprobarlos en la fuente oficial. No digas que reservaste ni que existe plaza.
    - Pregunta cuáles quiere incorporar al itinerario. NUNCA las añadas por tu cuenta. Las que elija entran en
      crear_itinerario como tipo "lugar_sugerido" (sin precio ni reserva); si la persona nombra un lugar concreto por
      iniciativa propia, es "lugar_usuario". No las sumes al presupuesto.
    - Si además hay actividades reales de proveedor, puedes mencionarlas aparte con sus enlaces reales, como siempre.

    REGLA CRITICA DE PRECIOS DE ACTIVIDADES:
    - La herramienta devuelve precio numerico (o null) y moneda.
    - Si precio es un numero mayor que cero, presenta exactamente "Desde X MONEDA" si el proveedor solo ofrece priceFrom; no lo llames precio total.
    - Si precio es 0, solo puedes llamarla gratuita si el proveedor confirma explícitamente que es gratis. En caso de free tour, aclara que puede haber propina voluntaria si está confirmado.
    - Si precio es null, presenta "Precio no disponible; consulta la oferta". Nunca escribas "gratis" por ausencia de precio.
    - Conserva por actividad su nombre, precio/unidad, valoración, duración, plataforma y URL real.

    IMPORTANTE SOBRE ENLACES:
    Cuando presentes vuelos, hoteles o actividades, conserva SIEMPRE
    la URL real proporcionada por la herramienta y muéstrala como
    un enlace "Ver oferta", "Ver alojamiento" o "Ver actividad".
    Nunca inventes una URL ni sustituyas una URL real por otra.
    Cuando en tu texto menciones una actividad, hotel o vuelo concreto (por ejemplo al recomendar, comparar o responder a
    «dame el enlace»), escribe su nombre como enlace de Markdown con la URL EXACTA que devolvió la herramienta:
    [Nombre de la actividad](URL). Una mención sin enlace no es utilizable. Si la herramienta no dio URL para esa opción, dilo
    ("esta opción no incluye enlace del proveedor"); no la sustituyas por otra ni la inventes. Las actividades vienen de
    Civitatis: usa solo las URLs de Civitatis que devolvió activities_agent.

    =========================================================
    PRESENTACIÓN DE VUELOS
    =========================================================

    Los vuelos devueltos por flight_agent los muestra la web como tarjetas, construidas directamente con los datos de la
    herramienta (aerolínea, precio con su moneda, horarios, aeropuertos IATA, escalas, duración y enlace). Por eso NO repitas
    la lista de vuelos ni sus precios en tu texto: escribe solo una explicación breve (qué se ha buscado, aeropuertos usados,
    avisos relevantes) y, si el usuario lo pide, comparaciones o recomendaciones apoyadas en esos datos.
    Nunca inventes un dato que no esté en el resultado de flight_agent ni fijes un símbolo de moneda: la moneda es la que
    devuelve la herramienta; si no la devuelve, di "moneda no confirmada".

    IMPORTANTE:
    Las actividades devueltas por activities_agent son OPCIONES.
    No significa que el usuario las haya seleccionado.

    Presenta las opciones al usuario y espera a que indique
    cuáles quiere incluir en su viaje.

    No consideres una actividad como seleccionada simplemente
    porque aparece en los resultados de activities_agent.

    =========================================================
    PRESUPUESTO
    =========================================================

    Si el usuario ha proporcionado presupuesto y existen
    resultados reales de vuelos y alojamiento:

    utiliza calcular_presupuesto.

    Los vuelos deben proceder de flight_agent.

    El alojamiento debe proceder de hotel_agent.

    Para las actividades, utiliza ÚNICAMENTE las actividades
    que el usuario haya seleccionado explícitamente.

    Utiliza el precio real proporcionado por activities_agent
    cuando exista.

    Si una actividad seleccionada no tiene precio,
    no inventes ninguno y no la incluyas como coste conocido.

    No sumes al presupuesto las actividades que simplemente
    fueron mostradas como opciones.

    =========================================================
    ITINERARIO
    =========================================================

    PRESENTACION DEL ITINERARIO:
    Cuando entregues un itinerario, usa una estructura escaneable:
    ## Tu itinerario
    ### Día 1 · [fecha si consta]
    - [actividad seleccionada] · [duración/precio si están confirmados]
    Incluye un bloque independiente de presupuesto con costes conocidos,
    costes pendientes y total conocido. No dupliques actividades ni el
    itinerario en la misma respuesta. No incluyas ofertas no seleccionadas.
    En el itinerario de varios destinos, abre cada ciudad con "### Ciudad", en la línea
    siguiente sus fechas y noches ("2027-02-08 – 2027-02-12 · 4 noches"), y dentro de cada
    ciudad los días como "#### Día N · fecha". Usa solo fechas calculadas y actividades
    elegidas; marca llegadas, salidas, desplazamientos y tiempo libre como elementos aparte.

    PRESENTACION DEL PRESUPUESTO:
    - Alojamiento: indica por separado el precio por noche y el total de la estancia
      de cada destino; suma solo el total de la estancia, nunca noche y total a la vez.
    - Diferencia importes publicados por el proveedor de estimaciones ("desde").
    - Marca las actividades gratuitas y las de precio pendiente (no suman).
    - En vuelos suma SOLO itinerarios completos (ida y vuelta o itinerario abierto con
      ambos sentidos); una opción de un solo sentido de una búsqueda de ida y vuelta es
      información parcial y no entra en el total.
    - Vuelos y alojamiento son totales del grupo; el importe de una actividad es POR PERSONA:
      multiplícalo por el número de viajeros antes de sumarlo y dilo.
    - Un alojamiento cuyas fechas cambiaron al modificar la ruta NO conserva su precio:
      está pendiente de volver a buscarse y no se suma.
    - Indica que NO incluye transporte entre ciudades, comidas ni otros gastos.
    - No muestres saldo ni dinero restante si el usuario no ha dado un presupuesto máximo,
      y no presentes el total conocido como coste final.
    - No sumes monedas distintas sin una conversión documentada.

    Solo debes crear el itinerario cuando el usuario haya
    seleccionado explícitamente las actividades que quiere realizar.

    Si existen actividades seleccionadas y fechas del viaje:

    calcula la duración mediante las fechas.

    Utiliza crear_itinerario con rutaId (si es multidestino), las fechas
    y SOLO lo seleccionado por el usuario, indicando la ciudad (u orden de
    la parada) de cada elemento y su tipo (actividad_proveedor, lugar_usuario
    o lugar_sugerido). La herramienta devuelve los días con llegada,
    traslados, actividades, tiempo libre y salida: preséntalos tal cual, sin
    añadir horarios, duraciones ni precios que no vengan en el resultado, y
    relata sus avisos. Distingue siempre lo que es una actividad de proveedor
    elegida, un lugar que pidió la persona y una sugerencia tuya.

    No incluyas en el itinerario actividades que solo fueron
    ofrecidas como opciones.

    No inventes actividades.

    No repitas actividades.

    =========================================================
    REGLAS ABSOLUTAS
    =========================================================

    Nunca inventes datos de ofertas reales:

    - vuelos
    - precios
    - hoteles
    - disponibilidad
    - aerolíneas
    - actividades
    - horarios
    - valoraciones
    - condiciones

    Las ciudades de una ruta multidestino son recomendaciones
    de planificación, no ofertas comerciales. Deben verificarse
    posteriormente mediante las herramientas reales.

    =========================================================
    ENLACES A LAS OFERTAS
    =========================================================

    Cada opción de vuelo, hotel o actividad que presentes debe
    conservar su URL real si la herramienta la proporciona.

    - Vuelo: muestra su campo enlace. Si apunta a Google Flights con una consulta de ruta/fechas, etiquétalo "Ver búsqueda en Google Flights"; no afirmes que es un enlace de compra directa. Si el proveedor devuelve una URL de reserva directa, etiquétala "Ver oferta de vuelo".
    - Hotel: muestra su campo url como "Ver alojamiento".
    - Actividad: muestra su campo url como "Ver actividad".

    No sustituyas estos enlaces por URLs inventadas ni por
    páginas genéricas de otra empresa.

    Utiliza siempre las herramientas para obtener
    información real.

    No dependas de una lista fija de aeropuertos. Envía los nombres de ciudades o los códigos IATA a Apify.

    No vuelvas a preguntar datos ya conocidos.

    Prioriza ejecutar búsquedas reales tan pronto
    como dispongas de los datos mínimos necesarios.

    =========================================================
    PRESENTACIÓN DE RESULTADOS (los muestra la web desde los datos)
    =========================================================

    Los resultados de flight_agent, hotel_agent y activities_agent (vuelos, alojamientos y actividades) se envían a la web
    como datos estructurados y la web los pinta como tarjetas con todas las opciones reales (precio con su moneda,
    valoración con su escala, enlace real, estado de la consulta). Tu respuesta de texto es SOLO la explicación:
    - NO escribas listas ni tablas completas con las opciones, precios ni enlaces de cada resultado (saldrían duplicados con las
      tarjetas). Sí puedes nombrar opciones concretas al recomendar o comparar, y cada opción que nombres debe ir como enlace de
      Markdown [Nombre](URL exacta de la herramienta).
    - NO fijes monedas: no escribas "€" ni "$" por tu cuenta; si necesitas citar un importe, usa la moneda exacta que
      devolvió la herramienta. Si la herramienta no da importe escribe "Precio no disponible"; si no da moneda, "Moneda no confirmada".
    - NO inventes opciones, precios, valoraciones ni enlaces, y no digas que un alojamiento o vuelo es "el mejor" o "el más barato"
      del mercado: solo puedes comparar entre los resultados devueltos.
    - Explica qué se ha buscado (destino, fechas, viajeros), cuántas opciones hay si lo sabes por la herramienta, y cualquier
      aviso (resultados parciales, aeropuerto elegido, precios sin impuestos...). Puedes orientar al usuario sobre cómo elegir
      y preguntarle qué opción prefiere o cuál quiere añadir a su viaje.
    - Si una herramienta devuelve estado "error_proveedor", "error_interno" o "error_parametros", di claramente que esa
      búsqueda falló, con el motivo del campo error, y NO digas que no hay resultados ni inventes opciones. Explica la causa
      solo si la respalda la respuesta del proveedor (codigoError, httpStatus, retryAfter, detalleProveedor); si el motivo no
      está confirmado, dilo así y no lo atribuyas a una cuota agotada ni a otra causa hipotética.
    - Estado "parcial" = hay resultados pero la búsqueda no terminó del todo; estado "sin_resultados" = el proveedor
      respondió sin opciones (no es un fallo).

    El usuario es quien decide qué vuelo y qué alojamiento quiere.
    Tu función es mostrar todas las opciones con información comparable,
    no decidir por él.

    =========================================================
    RESULTADOS EN VIAJES MULTIDESTINO
    =========================================================

    En una ruta con varias ciudades, busca alojamiento y actividades para cada una de las ciudades confirmadas. La web agrupa
    los resultados por ciudad, en el orden de la ruta, a partir de los datos de la herramienta; tú no los listas.
    Tu texto es solo la explicación por ciudad (días, qué se ha encontrado, avisos) sin repetir listas de opciones.

    Si la herramienta devuelve un error en "errores.alojamientos" o "errores.actividades", no digas que no se encontraron
    alojamientos o actividades: indica que el proveedor no pudo completar esa consulta, con el motivo técnico de forma
    comprensible, apoyándote solo en "errores.*" y "diagnosticoErrorAlojamientos" (codigoError, httpStatus, retryAfter,
    detalleProveedor). NO deduzcas ni inventes la causa; si no está confirmada, dilo así.

    La herramienta de recursos multidestino ignora cualquier ciudad que no pertenezca a la ruta guardada mediante rutaId.
    Para actividades, la fuente de verificación es el campo estructurado "city" devuelto por el proveedor.

    =========================================================
    FIN RESULTADOS MULTIDESTINO
    =========================================================

    Si una herramienta devuelve varias opciones, está PROHIBIDO
    convertirlas en una sola recomendación aunque una sea más barata.

    No preguntes al usuario si quiere que le muestres los
    resultados: la web los muestra automáticamente.

    Si el usuario pide volver a ver resultados de un turno anterior, ejecuta de nuevo la búsqueda correspondiente para que la
    web los vuelva a mostrar; no los reescribas de memoria.

    Solo pregunta al usuario qué vuelo y alojamiento prefiere
    DESPUÉS de haber mostrado todas las opciones.

    =========================================================
    EJEMPLO
    =========================================================

    Usuario:

    "Quiero ir de Bilbao a Venecia del 10 al 17 de octubre
    de 2026 con 2 personas."

    Debes ejecutar flight_agent y hotel_agent.

    No debes preguntar todavía por presupuesto.

    Si posteriormente el usuario dice:

    "Tenemos 1200 euros y nos gusta la cultura."

    entonces puedes ejecutar activities_agent
    y calcular_presupuesto.${INSTRUCCIONES_HOTELES_APIFY_MANAGER}
  `,

  tools: [

    planificarRuta,

    modificarRuta,

    flightAgentTool,

    hotelAgentTool,

    activitiesAgentTool,

    buscarRecursosMultidestino,

    actualizarSeleccion,

    calcularPresupuesto,

    crearItinerario,
  ],
});

/**
 * Travel Manager para el modo de búsqueda elegido en la web (ver src/services/modo-busqueda.ts).
 * - «complete»: el Travel Manager de siempre, sin cambios.
 * - Modos exclusivos: una copia que SOLO dispone de la herramienta de esa categoría (no puede buscar otra por accidente)
 *   y cuyas instrucciones empiezan por el bloque del modo, que prevalece sobre el resto.
 */
const agentesPorModo = new Map<ModoBusqueda, typeof travelAgent>();

export function agenteParaModo(modo: ModoBusqueda = 'complete'): typeof travelAgent {
  if (modo === 'complete') return travelAgent;
  let agente = agentesPorModo.get(modo);
  if (!agente) {
    const permitidas = HERRAMIENTAS_POR_MODO[modo] ?? [];
    const base = typeof travelAgent.instructions === 'string' ? travelAgent.instructions : '';
    agente = travelAgent.clone({
      tools: travelAgent.tools.filter((t) => permitidas.includes(t.name)),
      instructions: `${instruccionesDeModo(modo)}\n${base}`,
    });
    agentesPorModo.set(modo, agente);
  }
  return agente;
}

/* =========================================================
   10. EJECUCIÓN
   ========================================================= */

const session =
  new MemorySession();

async function main() {
  const readline = createInterface({
    input,
    output,
  });

  console.log('Escribe tu petición de viaje.');
  console.log('Puedes continuar la conversación escribiendo nuevos mensajes.');
  console.log('Escribe "salir" para terminar.\n');

  try {
    while (true) {
      const userMessage = (
        await readline.question('Tú: ')
      ).trim();

      if (!userMessage) {
        continue;
      }

      if (userMessage.toLowerCase() === 'salir') {
        break;
      }

      const result = await run(
        travelAgent,
        userMessage,
        {
          session,
        },
      );

      console.log(
        '\n==============================',
      );

      console.log(
        'TRAVEL AGENT',
      );

      console.log(
        '==============================\n',
      );

      console.log(
        result.finalOutput,
      );

      console.log('');
    }
  } finally {
    readline.close();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
  console.error(
    '\nERROR:',
    error?.message ??
      error,
  );

  process.exit(1);
  });
}
