/**
 * Qué actividades válidas se muestran y en qué orden. Una sola regla para un destino y para cada ciudad de una ruta.
 * Pura: sin red y sin inventar nada; si el proveedor solo tiene 7, son 7.
 */
import { normalizarTexto } from './ciudades.js';

export const MAX_ACTIVIDADES_MOSTRADAS = 15;

/** Términos (sin tildes) que identifican cada tipo en el título o la categoría de Civitatis en español, y sus equivalentes en inglés. */
const TERMINOS_TIPO: Record<string, string[]> = {
  naturaleza: ['naturaleza', 'parque nacional', 'parque natural', 'senderismo', 'excursion', 'nature', 'outdoor'],
  cultura: ['visitas guiadas', 'visita guiada', 'free tour', 'museo', 'castillo', 'catedral', 'historia', 'culture', 'museum', 'guided tour'],
  gastronomia: ['gastronom', 'cata de', 'degustacion', 'comida', 'cena', 'tapas', 'vino', 'cerveza', 'food', 'tasting'],
  aventura: ['aventura', 'kayak', 'rafting', 'quad', 'buggy', 'tirolina', 'buceo', 'snorkel', 'lancha', 'adventure'],
};

export function coincideConTipos(actividad: any, tipos: string[]): boolean {
  const categorias = Array.isArray(actividad?.categories) ? actividad.categories.join(' ') : '';
  const texto = normalizarTexto(`${actividad?.title ?? ''} ${categorias}`);
  return tipos.some((t) => (TERMINOS_TIPO[normalizarTexto(t)] ?? []).some((termino) => new RegExp(`(?:^|[^a-z0-9])${termino}`).test(texto)));
}

/** Identidad de una actividad: su enlace sin parámetros, «www» ni barra final; sin enlace, el título. */
export function claveActividadProveedor(actividad: any): string {
  try {
    const u = new URL(String(actividad?.url ?? '').trim());
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch { return normalizarTexto(actividad?.title); }
}

export function sinRepetidas<T>(actividades: T[]): T[] {
  const vistas = new Set<string>();
  return actividades.filter((a) => { const k = claveActividadProveedor(a); if (vistas.has(k)) return false; vistas.add(k); return true; });
}

/** Sin repetidas; primero las del tipo pedido y, dentro de cada grupo, el orden del proveedor (Civitatis lista antes las más demandadas). */
export function seleccionarActividades<T>(validas: T[], tipos: string[], maximo: number = MAX_ACTIVIDADES_MOSTRADAS): T[] {
  const unicas = sinRepetidas(validas);
  const delTipo = unicas.filter((a) => coincideConTipos(a, tipos));
  const elegidas = new Set(delTipo);
  return [...delTipo, ...unicas.filter((a) => !elegidas.has(a))].slice(0, maximo);
}
