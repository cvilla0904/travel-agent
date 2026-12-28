/**
 * Acciones de selección pedidas desde el chat (P7). Pura y probable sin SDK ni Redis: valida la petición contra la ruta guardada y
 * registra una acción estructurada para la web; devuelve al modelo un texto que NO afirma que el cambio ya esté hecho.
 */
import { resolverTramo, calcularTramos } from './tramos-ruta.js';
import { registrarBloque, type AccionSeleccion } from './resultados-estructurados.js';
import type { RutaGuardada } from './recursos-multidestino.js';

export interface PeticionAccion {
  rutaId: string;
  accion: 'seleccionar' | 'quitar';
  tipo: 'hotel' | 'actividad';
  ciudad: string;
  nombre?: string | null | undefined;
  proveedor?: string | null | undefined;
}

export type ResultadoAccion = { ok: true; accion: AccionSeleccion; mensaje: string } | { ok: false; mensaje: string };

export function pedirCambioSeleccion(p: PeticionAccion, ruta: RutaGuardada | null | undefined): ResultadoAccion {
  if (!ruta?.ruta?.length) return { ok: false, mensaje: 'La ruta ya no está disponible: no se puede cambiar la selección de una ciudad. Vuelve a planificar la ruta.' };
  // Solo se necesitan ciudades y orden; las fechas no intervienen en la clave del tramo.
  const plan = calcularTramos(p.rutaId, '2000-01-01', '2000-01-02', ruta.ruta.map((t) => ({ ciudad: t.ciudad, dias: t.dias })));
  const id = resolverTramo(plan.tramos, p.ciudad);
  if (id === null) return { ok: false, mensaje: `«${p.ciudad}» no es una ciudad de la ruta (${plan.tramos.map((t) => t.ciudad).join(', ')}): no se ha cambiado nada.` };
  if (id === 'ambigua') return { ok: false, mensaje: `«${p.ciudad}» coincide con varias paradas de la ruta: pide a la persona que indique cuál.` };
  const nombre = (p.nombre ?? '').trim() || null;
  if (p.accion === 'seleccionar' && !nombre) return { ok: false, mensaje: 'Para elegir un hotel o actividad hace falta su nombre exacto tal como aparece en los resultados.' };
  const tramo = plan.tramos.find((t) => t.id === id)!;
  const accion: AccionSeleccion = {
    accion: p.accion, tipo: p.tipo, nombre, proveedor: (p.proveedor ?? '').trim() || null,
    tramo: { id: tramo.id, rutaId: tramo.rutaId, orden: tramo.orden, ciudad: tramo.ciudad },
  };
  registrarBloque({ tipo: 'accion', accion });
  return {
    ok: true, accion,
    mensaje: `Petición enviada a la web (${p.accion} ${p.tipo} en ${tramo.ciudad}${nombre ? `: ${nombre}` : ''}). La web la aplica sobre la selección real y muestra si se pudo o no: NO afirmes que ya está hecho; di que lo has pedido y que la selección de la web lo confirmará.`,
  };
}
