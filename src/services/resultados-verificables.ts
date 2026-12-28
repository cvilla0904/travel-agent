/**
 * Índice de lo que el SERVIDOR ha entregado a la web (vuelos, ofertas de hotel, actividades) con sus importes.
 *
 * El navegador es quien guarda lo que la persona elige, así que el PDF recibe una instantánea del cliente. Un cliente no es una fuente
 * fiable de importes: al generar el PDF cada elemento elegido se contrasta con este índice, que se rellena con las respuestas reales del
 * chat (tras cada turno) y se guarda por sesión. Lo que no esté aquí no se puede dar por verificado.
 * Puro, salvo `guardarResultados` / `leerResultados`, que reciben un almacén con get/set (Redis en producción, Map en pruebas).
 */
import type { ResultadosChat } from './resultados-estructurados.js';

export interface EntradaVuelo {
  tipo: 'vuelo'; id: string; nombre: string; importe: number | null; moneda: string | null; porPersona: number | null;
  tipoVuelo: string; esIdaVuelta: boolean; pasajeros: number; origen: string; destino: string; destinoRegreso: string | null;
  fechaIda: string; fechaVuelta: string | null; tipoViaje: 'ida_vuelta' | 'solo_ida';
}
export interface OfertaIndice { id: string; proveedor: string; total: number | null; porNoche: number | null; moneda: string | null; impuestosIncluidos: boolean | null; enlace: string | null }
export interface EntradaHotel {
  tipo: 'hotel'; id: string; nombre: string; tramoId: string | null; ciudad: string; destino: string; fechaEntrada: string; fechaSalida: string; adultos: number;
  estrellas: number | null; zona: string | null; ofertas: OfertaIndice[]; enlace: string | null;
}
export interface EntradaActividad {
  tipo: 'actividad'; id: string; nombre: string; tramoId: string | null; ciudad: string; destino: string; importe: number | null; moneda: string | null;
  esGratis: boolean; desde: boolean; duracion: string | null; plataforma: string | null; enlace: string | null;
}
export type EntradaIndice = EntradaVuelo | EntradaHotel | EntradaActividad;
export type IndiceResultados = Record<string, EntradaIndice>;

const MAX_ENTRADAS = 3000;
export const claveVuelo = (id: string) => `v|${id}`;
export const claveHotel = (tramoId: string | null, id: string) => `h|${tramoId ?? ''}|${id}`;
export const claveActividad = (tramoId: string | null, id: string) => `a|${tramoId ?? ''}|${id}`;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

export function indexarResultados(r: ResultadosChat | undefined | null): IndiceResultados {
  const out: IndiceResultados = {};
  for (const b of r?.vuelos ?? []) {
    const c: any = b.consulta ?? {};
    for (const o of b.opciones ?? []) {
      out[claveVuelo(o.id)] = {
        tipo: 'vuelo', id: o.id, nombre: (o.aerolineas ?? []).join(' + ') || 'Aerolínea no indicada',
        importe: num(o.precio?.importe), moneda: o.precio?.moneda ?? null, porPersona: num(o.precio?.porPersona),
        tipoVuelo: str(o.tipo), esIdaVuelta: o.esIdaVuelta === true, pasajeros: num(c.pasajeros) ?? 1,
        origen: str(c.origen?.texto ?? c.origen?.iata), destino: str(c.destino?.texto ?? c.destino?.iata),
        destinoRegreso: c.destinoRegreso ?? null, fechaIda: str(c.fechaIda), fechaVuelta: c.fechaVuelta ?? null, tipoViaje: c.tipoViaje === 'solo_ida' ? 'solo_ida' : 'ida_vuelta',
      };
    }
  }
  for (const b of r?.hoteles ?? []) {
    const c: any = b.consulta ?? {}; const tramoId = b.tramo?.id ?? null;
    for (const o of b.opciones ?? []) {
      out[claveHotel(tramoId, o.id)] = {
        tipo: 'hotel', id: o.id, nombre: o.nombre, tramoId, ciudad: b.tramo?.ciudad ?? str(c.destino), destino: str(c.destino), fechaEntrada: str(c.fechaEntrada), fechaSalida: str(c.fechaSalida),
        adultos: num(c.adultos) ?? 1, estrellas: num(o.estrellas), zona: o.zona ?? null, enlace: o.enlace ?? null,
        ofertas: (o.ofertas ?? []).map((x) => ({ id: x.id, proveedor: x.proveedor, total: num(x.total), porNoche: num(x.porNoche), moneda: x.moneda ?? null, impuestosIncluidos: x.impuestosIncluidos ?? null, enlace: x.enlace ?? null })),
      };
    }
  }
  for (const b of r?.actividades ?? []) {
    const c: any = b.consulta ?? {}; const tramoId = b.tramo?.id ?? null;
    for (const o of b.opciones ?? []) {
      out[claveActividad(tramoId, o.id)] = {
        tipo: 'actividad', id: o.id, nombre: o.nombre, tramoId, ciudad: b.tramo?.ciudad ?? str(c.destino), destino: str(c.destino), importe: num(o.precio?.importe), moneda: o.precio?.moneda ?? null,
        esGratis: o.precio?.esGratis === true, desde: true, duracion: o.duracion ?? null, plataforma: o.plataforma ?? null, enlace: o.enlace ?? null,
      };
    }
  }
  return out;
}

export interface Almacen { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown, opts?: { ex: number }) => Promise<unknown> }
export const claveResultados = (sessionId: string) => `travel:resultados:${sessionId}`;
const TTL = 7 * 24 * 60 * 60;

/** Mezcla (lo nuevo sustituye a lo anterior con la misma clave) y limita el tamaño. */
export const claveRutaVigente = (sessionId: string) => `travel:ruta-vigente:${sessionId}`;

/** rutaId más reciente que aparece en una respuesta del chat (revisión de ruta o tramos de sus bloques), o '' si no hay. */
export function rutaIdDeResultados(r: ResultadosChat | undefined | null): string {
  if (!r) return '';
  const rev = (r.ruta ?? []).map((b: any) => b?.ruta?.rutaId).filter((x: any) => typeof x === 'string' && x).pop();
  if (rev) return rev;
  const ids = [...(r.vuelos ?? []), ...(r.hoteles ?? []), ...(r.actividades ?? [])].map((b: any) => b?.tramo?.rutaId).filter((x: any) => typeof x === 'string' && x);
  return ids.pop() ?? '';
}

export async function guardarResultados(almacen: Almacen, sessionId: string, r: ResultadosChat | undefined | null): Promise<void> {
  // La ruta VIGENTE de la sesión la fija el servidor con lo que él mismo respondió; el PDF no acepta otra (p. ej. de una pestaña antigua).
  const vigente = rutaIdDeResultados(r);
  if (vigente) await almacen.set(claveRutaVigente(sessionId), vigente, { ex: TTL }).catch(() => undefined);
  const nuevo = indexarResultados(r);
  if (!Object.keys(nuevo).length) return;
  const previo = ((await almacen.get(claveResultados(sessionId)).catch(() => null)) ?? {}) as IndiceResultados;
  const mezcla = { ...previo, ...nuevo };
  const claves = Object.keys(mezcla);
  const recorte = claves.length > MAX_ENTRADAS ? Object.fromEntries(claves.slice(claves.length - MAX_ENTRADAS).map((k) => [k, mezcla[k]!])) : mezcla;
  await almacen.set(claveResultados(sessionId), recorte, { ex: TTL });
}
export async function leerResultados(almacen: Almacen, sessionId: string): Promise<IndiceResultados> {
  const v = await almacen.get(claveResultados(sessionId)).catch(() => null);
  return v && typeof v === 'object' ? (v as IndiceResultados) : {};
}
