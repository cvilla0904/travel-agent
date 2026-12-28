/**
 * Memoria por ciudad de las actividades del proveedor (24 h). Cada actividad recibida se cobra, así que repetir una ciudad (otra
 * persona, otra sesión, otra ruta) reutiliza la última recogida en vez de volver a pagarla.
 *
 *  - La clave es la huella del input EXACTO del actor: dos escrituras del mismo destino comparten entrada solo si se consultaría lo
 *    mismo, y cambiar la configuración (máximo, idioma, detalles…) invalida lo anterior por sí solo.
 *  - Se guardan los registros del proveedor SIN filtrar: el filtro de ubicación se aplica siempre después, para el destino pedido.
 *  - Solo se guarda una recogida terminada, con resultados y sin aviso de parada anticipada. Una lista parcial, vacía o de cobertura
 *    desconocida se vuelve a consultar la próxima vez: nunca se fija una búsqueda incompleta durante un día.
 *  - Es una ayuda, no una dependencia: si Redis falla o tarda, se consulta al proveedor como siempre.
 */
import { createHash } from 'node:crypto';
import type { EjecucionActor } from './apify.js';

export const TTL_ACTIVIDADES_SECS = 24 * 60 * 60;
/** Máximo que se espera a Redis en cada operación: no debe retrasar la búsqueda. */
export const ESPERA_MAX_CACHE_MS = 1500;

export interface AlmacenActividades {
  get(clave: string): Promise<unknown>;
  set(clave: string, valor: unknown, opciones: { ex: number }): Promise<unknown>;
}

type Guardado = { v: 1; consultadaEn: string; ejecucion: EjecucionActor };

// Sin almacén no hay memoria: las pruebas y los scripts consultan siempre al proveedor (index.ts conecta Redis en el servidor).
let almacen: AlmacenActividades | null = null;
export function establecerAlmacenActividades(nuevo: AlmacenActividades | null): void {
  almacen = nuevo;
}

export function claveCacheActividades(input: unknown): string {
  return `travel:actividades:v1:${createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 32)}`;
}

/** Campos pesados que Mogavel no usa: fuera de lo guardado. */
const CAMPOS_NO_GUARDADOS = new Set(['description', 'images', 'imageUrl']);
const aligerar = (item: any) => (item && typeof item === 'object'
  ? Object.fromEntries(Object.entries(item).filter(([k]) => !CAMPOS_NO_GUARDADOS.has(k)))
  : item);

async function conLimite<T>(operacion: () => Promise<T>): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operacion(),
      new Promise<never>((_, rechazar) => { temporizador = setTimeout(() => rechazar(new Error('sin respuesta a tiempo')), ESPERA_MAX_CACHE_MS); }),
    ]);
  } finally {
    if (temporizador) clearTimeout(temporizador);
  }
}

const avisar = (accion: string, error: unknown) =>
  console.warn(`[ACTIVITIES_DIAG] No se pudo ${accion} la memoria de actividades`, JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));

export function esGuardable(e: EjecucionActor): boolean {
  return e.completa === true && e.status === 'SUCCEEDED' && e.coberturaLog === 'sin_aviso' && e.items.length > 0;
}

function valido(x: any, ahora: number): x is Guardado {
  const fecha = Date.parse(x?.consultadaEn);
  return x?.v === 1 && Array.isArray(x.ejecucion?.items) && x.ejecucion.items.length > 0
    && Number.isFinite(fecha) && ahora - fecha < TTL_ACTIVIDADES_SECS * 1000;
}

export async function conMemoriaActividades(input: unknown, consultar: () => Promise<EjecucionActor>, ahora: () => number = Date.now): Promise<EjecucionActor> {
  const actual = almacen;
  if (!actual) return consultar();
  const clave = claveCacheActividades(input);
  try {
    const previo = await conLimite(() => actual.get(clave));
    if (valido(previo, ahora())) {
      console.info('[ACTIVITIES_DIAG] Actividades reutilizadas', JSON.stringify({ runId: previo.ejecucion.runId, consultadaEn: previo.consultadaEn, items: previo.ejecucion.items.length }));
      return { ...previo.ejecucion, esperaSegundos: 0, reutilizadaDe: previo.consultadaEn };
    }
  } catch (error) { avisar('leer', error); }

  const ejecucion = await consultar();
  if (esGuardable(ejecucion)) {
    const guardado: Guardado = { v: 1, consultadaEn: new Date(ahora()).toISOString(), ejecucion: { ...ejecucion, items: ejecucion.items.map(aligerar) } };
    try { await conLimite(() => actual.set(clave, guardado, { ex: TTL_ACTIVIDADES_SECS })); } catch (error) { avisar('guardar', error); }
  }
  return ejecucion;
}
