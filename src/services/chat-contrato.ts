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

export interface CuerpoChatOk {
  response: string;
  resultados: ResultadosChat;
  aviso?: string;
  /** Modo de búsqueda con el que el servidor ejecutó el turno (el que llegó, o el guardado de la sesión). */
  modo?: ModoBusqueda;
  /** Categorías que el servidor completó en un segundo paso porque el agente no las había ejecutado (ver categoriasFaltantes). */
  completadas?: Array<'hoteles' | 'actividades'>;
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
  /** Segundo paso con el mismo agente y la misma sesión; solo se llama si falta alguna categoría pedida. */
  completar?: (mensaje: string) => Promise<{ finalOutput?: unknown }>;
}

/**
 * Categorías que «Viaje completo» debía ejecutar en la búsqueda inicial y no se ejecutaron. Es una decisión del servidor sobre
 * lo que REALMENTE se ejecutó (bloques de resultados), no sobre lo que el modelo diga. Solo se pide completar si los vuelos sí
 * se buscaron (hay destino, fechas y viajeros) y no por falta de datos: sin vuelos el agente puede estar pidiendo un dato.
 * Un bloque con error o sin resultados cuenta como ejecutado: un fallo real no se reintenta ni se disfraza.
 */
export function categoriasFaltantes(r: ResultadosChat, o: OpcionesTurno): Array<'hoteles' | 'actividades'> {
  if (o.modo !== 'complete' || !o.busquedaInicial) return [];
  if (!r.vuelos.length || r.vuelos.every((b) => b.estado === 'error_parametros')) return [];
  const faltan: Array<'hoteles' | 'actividades'> = [];
  if (!r.hoteles.length) faltan.push('hoteles');
  if (o.actividadesSolicitadas && !r.actividades.length) faltan.push('actividades');
  return faltan;
}

export function mensajeCompletar(faltan: Array<'hoteles' | 'actividades'>): string {
  const partes = faltan.map((f) => (f === 'hoteles'
    ? 'alojamiento: llama a hotel_agent con el destino seleccionado, las fechas y los viajeros de este viaje'
    : 'actividades: llama a activities_agent con el destino (solo el nombre de la ciudad) y los tipos indicados en el formulario'));
  return `[Completar búsqueda del modo «Viaje completo»] Los vuelos ya están buscados, pero faltan por ejecutar: ${partes.join('; ')}. ` +
    'Hazlo ahora con los datos que ya tienes de la conversación, sin repetir la búsqueda de vuelos ni pedir datos que ya diste. ' +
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
): OpcionesTurno {
  const b = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as { busquedaInicial?: unknown };
  return { modo, busquedaInicial: b.busquedaInicial === true, actividadesSolicitadas: actividades?.solicitadas === true, completar };
}

/** Ejecuta un turno del agente con el destino fijado y recogiendo los resultados estructurados de las herramientas. */
export async function turnoChat(
  destinoSeleccionado: unknown,
  ejecutar: () => Promise<{ finalOutput?: unknown }>,
  opciones: OpcionesTurno = {},
): Promise<RespuestaChat> {
  const completadas: Array<'hoteles' | 'actividades'> = [];
  let avisoCompletar: string | undefined;
  const r = await conColectorResultados(() => conDestinoFijado(destinoSeleccionado, async () => {
    const primero = await ejecutar();
    const faltan = opciones.completar ? categoriasFaltantes(resultadosActuales(), opciones) : [];
    if (!faltan.length) return primero;
    console.info('[CHAT_DIAG] Categorías sin ejecutar en «Viaje completo»; se completa una vez', JSON.stringify({ faltan }));
    try {
      const segundo = await opciones.completar!(mensajeCompletar(faltan));
      completadas.push(...faltan);
      return aTexto(segundo.finalOutput).trim() ? segundo : primero;
    } catch (error) {
      console.error('[CHAT_DIAG] Falló el segundo paso', error);
      avisoCompletar = `No se pudo completar la búsqueda de ${faltan.map((f) => (f === 'hoteles' ? 'alojamiento' : 'actividades')).join(' y ')}. Puedes pedirla en el chat.`;
      return primero;
    }
  }));
  if (r.ok) {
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
