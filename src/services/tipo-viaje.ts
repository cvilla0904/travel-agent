/**
 * Tipo de viaje elegido en la web: «Ida y vuelta» (por defecto) o «Solo ida».
 *
 * Recorrido: casilla del formulario → /api/chat (`tipoViaje`) → este módulo (validación en el servidor) → mensaje al Travel
 * Manager Y contexto asíncrono que viaja con la petición hasta `buscarVuelosConEstado`. Con solo una frase en el prompt el modelo
 * podría rellenar una fecha de vuelta o buscarla por su cuenta; aquí la decisión del usuario se impone en el servidor, igual que
 * el destino elegido (destino-fijado.ts): con «Solo ida» NUNCA se consulta el sentido de vuelta, diga lo que diga el modelo.
 *
 * Sin dependencias del SDK ni de proveedores: se prueba tal cual.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export const TIPOS_VIAJE = ['ida_vuelta', 'solo_ida'] as const;
export type TipoViaje = (typeof TIPOS_VIAJE)[number];

export function esTipoViaje(valor: unknown): valor is TipoViaje {
  return typeof valor === 'string' && (TIPOS_VIAJE as readonly string[]).includes(valor);
}

export type ValidacionTipoViaje =
  | { ok: true; tipoViaje: TipoViaje | null }
  | { ok: false; status: 400; error: string };

/** `tipoViaje` ausente (null/undefined) es válido y significa «no indicado» (comportamiento anterior); otro valor debe ser uno de los dos. */
export function validarTipoViaje(bruto: unknown): ValidacionTipoViaje {
  if (bruto === undefined || bruto === null) return { ok: true, tipoViaje: null };
  if (esTipoViaje(bruto)) return { ok: true, tipoViaje: bruto };
  return { ok: false, status: 400, error: `Tipo de viaje no válido. Valores admitidos: ${TIPOS_VIAJE.join(', ')}.` };
}

/**
 * Instrucción para el agente. Solo «Solo ida» añade texto: «Ida y vuelta» es el comportamiento de siempre y no cambia el prompt.
 * Las noches de estancia no se inventan: alojamiento y actividades dependen de ellas y sin fecha de vuelta no se conocen.
 */
export function mensajeConTipoViaje(mensaje: string, tipo: TipoViaje | null): string {
  if (tipo !== 'solo_ida') return mensaje;
  return `${mensaje}\n\n[Tipo de viaje elegido en el formulario: SOLO IDA. No hay fecha de vuelta. ` +
    'No pidas fecha de vuelta, no busques vuelo de vuelta y llama a buscar_vuelos SIN fechaVuelta (ni destinoRegreso). ' +
    'Presenta los vuelos como solo ida, nunca como ida y vuelta. ' +
    'Si hay que buscar alojamiento o actividades, dependen de las noches de estancia: pregunta cuántas noches se queda o hasta qué fecha, sin inventarlo.]';
}

const almacen = new AsyncLocalStorage<TipoViaje>();

/** Ejecuta `fn` con el tipo de viaje fijado (si lo hay). Sin tipo, ejecuta `fn` tal cual. */
export function conTipoViaje<T>(tipo: TipoViaje | null, fn: () => T): T {
  return tipo ? almacen.run(tipo, fn) : fn();
}

export function tipoViajeActual(): TipoViaje | undefined {
  return almacen.getStore();
}
