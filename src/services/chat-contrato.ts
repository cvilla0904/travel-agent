/**
 * Contrato de /api/chat (versión 1 de los resultados estructurados).
 *
 * Respuesta correcta (HTTP 200):
 *   { response: string,            // explicación y conversación del Travel Manager (texto; NO es la fuente de los resultados)
 *     resultados: ResultadosChat,  // vuelos / hoteles / actividades como datos (resultados-estructurados.ts)
 *     aviso?: string }             // solo si el agente falló después de obtener resultados reales: se conservan
 *   Error: HTTP 4xx/5xx con { error: string }.
 * `response` se mantiene por compatibilidad con los clientes anteriores.
 *
 * Compartido por api/index.ts (Vercel) y src/server.ts (local); sin dependencias del SDK, de modo que se prueba tal cual.
 */
import { conDestinoFijado } from './destino-fijado.js';
import { conColectorResultados, resultadosActuales, sinResultados, type ResultadosChat } from './resultados-estructurados.js';
import type { ModoBusqueda } from './modo-busqueda.js';
import { categoriasPedidas, type CategoriaPedida } from './peticion-seguimiento.js';

export interface CuerpoChatOk {
  response: string;
  resultados: ResultadosChat;
  aviso?: string;
  /** Modo de búsqueda con el que el servidor ejecutó el turno (el que llegó, o el guardado de la sesión). */
  modo?: ModoBusqueda;
  /** Categorías que el servidor completó en un segundo paso porque el agente no las había ejecutado (ver categoriasFaltantes). */
  completadas?: CategoriaPedida[];
}
export type RespuestaChat = { status: 200; body: CuerpoChatOk } | { status: 500; body: { error: string } };

function aTexto(salida: unknown): string {
  if (typeof salida === 'string') return salida;
  if (salida === null || salida === undefined) return '';
  try { return JSON.stringify(salida); } catch { return String(salida); }
}

export interface OpcionesTurno {
  modo?: ModoBusqueda;
  /** true solo en la primera búsqueda del formulario (no en los mensajes de seguimiento). */
  busquedaInicial?: boolean;
  /** El usuario marcó actividades en el formulario (sin eso, en «Viaje completo» no se buscan). */
  actividadesSolicitadas?: boolean;
  /** Mensaje del usuario en un seguimiento: si pide vuelos/hoteles/actividades y no se ejecutaron, se completa o se avisa. */
  mensajeUsuario?: string;
  /** Segundo paso con el mismo agente y la misma sesión; solo se llama si falta alguna categoría pedida. */
  completar?: (mensaje: string) => Promise<{ finalOutput?: unknown }>;
}

/**
 * Categorías que «Viaje completo» debía ejecutar en la búsqueda inicial y no se ejecutaron. Es una decisión del servidor sobre
 * lo que REALMENTE se ejecutó (bloques de resultados), no sobre lo que el modelo diga. Solo se pide completar si los vuelos sí
 * se buscaron (hay destino, fechas y viajeros) y no por falta de datos: sin vuelos el agente puede estar pidiendo un dato.
 * Un bloque con error o sin resultados cuenta como ejecutado: un fallo real no se reintenta ni se disfraza.
 */
export function categoriasFaltantes(r: ResultadosChat, o: OpcionesTurno): CategoriaPedida[] {
  if (o.modo !== 'complete') return [];
  if (!o.busquedaInicial) {
    // Seguimiento: lo que el usuario PIDE explícitamente prevalece sobre lo marcado en el formulario; se juzga por los bloques ejecutados.
    const hay: Record<CategoriaPedida, boolean> = { vuelos: r.vuelos.length > 0, hoteles: r.hoteles.length > 0, actividades: r.actividades.length > 0 };
    return categoriasPedidas(o.mensajeUsuario ?? '').filter((c) => !hay[c]);
  }
  if (!r.vuelos.length || r.vuelos.every((b) => b.estado === 'error_parametros')) return [];
  const faltan: CategoriaPedida[] = [];
  if (!r.hoteles.length) faltan.push('hoteles');
  if (o.actividadesSolicitadas && !r.actividades.length) faltan.push('actividades');
  return faltan;
}

const ETIQUETA: Record<CategoriaPedida, string> = { vuelos: 'vuelos', hoteles: 'alojamiento', actividades: 'actividades' };

export function mensajeCompletar(faltan: CategoriaPedida[], seguimiento = false): string {
  const partes = faltan.map((f) => (f === 'hoteles'
    ? 'alojamiento: llama a hotel_agent con el destino seleccionado, las fechas y los viajeros de este viaje (en una ruta multidestino, buscar_recursos_multidestino con incluir ["hoteles"] y el rutaId de la ruta aceptada)'
    : f === 'actividades'
      ? 'actividades: llama a activities_agent con el destino (solo el nombre de la ciudad) y los tipos indicados en el formulario (en una ruta multidestino, buscar_recursos_multidestino con incluir ["actividades"] y el rutaId de la ruta aceptada; la petición explícita del usuario prevalece sobre la nota del formulario)'
      : 'vuelos: llama a flight_agent con el ORIGEN DEL VIAJE (el del formulario, nunca la primera ciudad de la ruta), destino = primera ciudad de la ruta, el rutaId, las fechas y los viajeros (sin fecha de vuelta solo en «solo ida»). La ciudad de regreso es la que indicó la persona; si no la indicó y la ruta termina en otra ciudad, pregúntasela en lugar de suponerla'));
  const cabecera = seguimiento
    ? '[Completar petición del usuario] El usuario pidió explícitamente esta búsqueda y no se ha ejecutado'
    : '[Completar búsqueda del modo «Viaje completo»] Los vuelos ya están buscados, pero faltan por ejecutar';
  return `${cabecera}: ${partes.join('; ')}. ` +
    (seguimiento ? 'Hazlo ahora con los datos que ya tienes de la conversación y del formulario, sin repetir lo ya buscado ni pedir datos que ya diste. ' : 'Hazlo ahora con los datos que ya tienes de la conversación, sin repetir la búsqueda de vuelos ni pedir datos que ya diste. ') +
    'Si no tienes alguno de los datos imprescindibles, dilo claramente en lugar de inventarlo.';
}

/**
 * Opciones del turno a partir del cuerpo de la petición (compartido por api/index.ts y src/server.ts).
 * `busquedaInicial` solo vale si la web lo envía como booleano true; cualquier otra cosa es un mensaje de seguimiento.
 */
export function opcionesDeTurno(
  cuerpo: unknown,
  modo: ModoBusqueda,
  actividades: { solicitadas: boolean } | null,
  completar: (mensaje: string) => Promise<{ finalOutput?: unknown }>,
  mensajeUsuario?: string,
): OpcionesTurno {
  const b = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as { busquedaInicial?: unknown };
  return { modo, busquedaInicial: b.busquedaInicial === true, actividadesSolicitadas: actividades?.solicitadas === true, completar, ...(mensajeUsuario ? { mensajeUsuario } : {}) };
}

/** Ejecuta un turno del agente con el destino fijado y recogiendo los resultados estructurados de las herramientas. */
export async function turnoChat(
  destinoSeleccionado: unknown,
  ejecutar: () => Promise<{ finalOutput?: unknown }>,
  opciones: OpcionesTurno = {},
): Promise<RespuestaChat> {
  const completadas: CategoriaPedida[] = [];
  let avisoCompletar: string | undefined;
  const r = await conColectorResultados(() => conDestinoFijado(destinoSeleccionado, async () => {
    const primero = await ejecutar();
    const faltan = opciones.completar ? categoriasFaltantes(resultadosActuales(), opciones) : [];
    if (!faltan.length) return primero;
    console.info('[CHAT_DIAG] Categorías sin ejecutar; se completa una vez', JSON.stringify({ faltan, seguimiento: !opciones.busquedaInicial }));
    try {
      const segundo = await opciones.completar!(mensajeCompletar(faltan, !opciones.busquedaInicial));
      completadas.push(...faltan);
      return aTexto(segundo.finalOutput).trim() ? segundo : primero;
    } catch (error) {
      console.error('[CHAT_DIAG] Falló el segundo paso', error);
      avisoCompletar = `No se pudo completar la búsqueda de ${faltan.map((f) => ETIQUETA[f]).join(' y ')}. Puedes pedirla de nuevo en el chat.`;
      return primero;
    }
  }));
  if (r.ok && !opciones.busquedaInicial && opciones.modo === 'complete') {
    // Lo pedido que, tras el segundo paso, sigue sin ejecutarse se dice tal cual: la web no muestra nada nuevo de esa categoría.
    const siguen = categoriasFaltantes(r.resultados, opciones);
    if (siguen.length) {
      const sin = `No se ha ejecutado la búsqueda de ${siguen.map((f) => ETIQUETA[f]).join(' ni de ')}: no hay resultados nuevos de ${siguen.length > 1 ? 'esas categorías' : 'esa categoría'}. Puedes pedirla de nuevo indicando los datos que falten.`;
      avisoCompletar = avisoCompletar ? `${avisoCompletar} ${sin}` : sin;
    }
  }
  if (r.ok) {
    // Lo que la web muestra de los vuelos no puede contradecirlo el texto del chat: si la búsqueda NO quedó completa (parcial, error
    // o sin resultados), el servidor añade la frase determinista de lo realmente obtenido, sea cual sea lo que el modelo haya escrito.
    const incompletos = r.resultados.vuelos.filter((b) => b.estado !== 'ok' && b.resumen).map((b) => b.resumen as string);
    if (incompletos.length) {
      const nota = [...new Set(incompletos)].join(' ');
      avisoCompletar = avisoCompletar ? `${avisoCompletar} ${nota}` : nota;
    }
    console.info('[CHAT_DIAG] Turno', JSON.stringify({ modo: opciones.modo ?? null, vuelos: r.resultados.vuelos.map((b) => b.estado), hoteles: r.resultados.hoteles.map((b) => b.estado), actividades: r.resultados.actividades.map((b) => b.estado), completadas }));
    return {
      status: 200,
      body: {
        response: aTexto(r.valor.finalOutput),
        resultados: r.resultados,
        ...(avisoCompletar ? { aviso: avisoCompletar } : {}),
        ...(opciones.modo ? { modo: opciones.modo } : {}),
        ...(completadas.length ? { completadas } : {}),
      },
    };
  }
  const mensaje = r.error instanceof Error ? r.error.message : 'Error interno.';
  console.error(r.error);
  // Resultados reales ya obtenidos: no se tiran por un fallo posterior del agente al redactar la explicación.
  if (!sinResultados(r.resultados)) {
    return {
      status: 200,
      body: {
        response: '',
        resultados: r.resultados,
        aviso: 'Se han obtenido los resultados de los proveedores, pero no se ha podido redactar la explicación. Puedes pedirla de nuevo.',
      },
    };
  }
  return { status: 500, body: { error: mensaje || 'Error interno.' } };
}
