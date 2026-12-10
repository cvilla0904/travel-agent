/**
 * Cupo común de ejecuciones SIMULTÁNEAS de actores de Apify dentro de un mismo proceso.
 *
 * Apify limita las ejecuciones concurrentes de la cuenta. Un solo turno del agente puede pedir a la vez vuelos (una ejecución por
 * sentido), hoteles (una por destino) y actividades (una por ciudad): sin un tope común la suma superaba el límite y la
 * plataforma rechazaba las últimas («no se pudo consultar la ida»). Las ejecuciones que no caben ESPERAN su turno (cola FIFO);
 * el tiempo de espera en cola no consume el presupuesto de espera de la propia ejecución, que empieza al obtener cupo.
 *
 * El valor por defecto deja margen bajo el límite de Apify (5). Puede ajustarse con APIFY_MAX_EJECUCIONES_SIMULTANEAS (1–20).
 * Solo cubre el proceso actual: es la protección que corresponde a un turno de chat, que se resuelve en una sola invocación.
 */
export const MAX_EJECUCIONES_SIMULTANEAS_POR_DEFECTO = 4;

export function maxEjecucionesSimultaneas(): number {
  const n = Number(process.env.APIFY_MAX_EJECUCIONES_SIMULTANEAS);
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : MAX_EJECUCIONES_SIMULTANEAS_POR_DEFECTO;
}

let activas = 0;
let picoActivas = 0;
const cola: Array<() => void> = [];

export function estadoCupoApify() { return { activas, enCola: cola.length, pico: picoActivas }; }
export function reiniciarPicoApify() { picoActivas = activas; }

export async function conCupoApify<T>(tarea: () => Promise<T>): Promise<T> {
  if (activas >= maxEjecucionesSimultaneas()) await new Promise<void>((resolver) => cola.push(resolver));
  else activas += 1;
  // Con la cola, el cupo se TRASPASA al siguiente sin liberarlo: «activas» no baja ni sube.
  picoActivas = Math.max(picoActivas, activas);
  try {
    return await tarea();
  } finally {
    const siguiente = cola.shift();
    if (siguiente) siguiente(); else activas -= 1;
  }
}
