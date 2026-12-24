/**
 * Modelo de tramos de un viaje multidestino.
 *
 * Un viaje es UNA ruta (rutaId, guardada por planificar_ruta) con varios tramos; cada tramo es una ciudad con sus fechas, sus
 * resultados (hoteles, actividades) y su selección. Este módulo es puro (sin red ni Redis) y es la única fuente de:
 *  - el identificador canónico de un tramo (`<rutaId>:<orden>`): lo que une resultados, selecciones y acciones del chat;
 *  - el cálculo de fechas y noches de cada tramo;
 *  - la comparación de nombres de ciudad (normalizados, con región/país como desempate de homónimos).
 * Nunca se compara el texto de la ciudad «a pelo»: «Bogotá», «bogota» y «Bogotá, Colombia» son el mismo tramo; «Salento, Quindío»
 * y «Salento, Apulia» no.
 */
import { normalizarTexto } from './ciudades.js';

export interface TramoRuta {
  /** Identificador canónico: `<rutaId>:<orden>`. Estable mientras la ruta no se replanifique. */
  id: string;
  rutaId: string;
  orden: number;
  ciudad: string;
}

export interface TramoConFechas extends TramoRuta {
  dias: number;
  /** Noches de alojamiento del tramo (= fechaSalida − fechaEntrada). */
  noches: number;
  fechaEntrada: string;
  fechaSalida: string;
  esUltimo: boolean;
}

export function idTramo(rutaId: string, orden: number): string { return `${rutaId}:${orden}`; }

const MS_DIA = 86_400_000;
export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
export function diferenciaDias(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / MS_DIA);
}

export interface PlanTramos { tramos: TramoConFechas[]; avisos: string[] }

/**
 * Fechas de cada tramo. Los tramos intermedios duran lo que dice la ruta; el ÚLTIMO sale el día de vuelta, de modo que no queda
 * ninguna noche sin alojamiento (antes dependía de que la suma de días coincidiera con la duración total). Si los días de la ruta
 * no encajan con las fechas, se avisa en vez de ajustar en silencio.
 */
export function calcularTramos(
  rutaId: string,
  fechaIda: string,
  fechaVuelta: string,
  ruta: Array<{ ciudad: string; dias: number }>,
): PlanTramos {
  const avisos: string[] = [];
  const total = diferenciaDias(fechaIda, fechaVuelta);
  const suma = ruta.reduce((n, t) => n + t.dias, 0);
  if (Number.isFinite(total) && suma !== total && suma !== total + 1) {
    avisos.push(`Los días de la ruta (${suma}) no coinciden con las fechas del viaje (${total} noches); el último destino ocupa el tiempo restante hasta el ${fechaVuelta}.`);
  }
  let transcurridos = 0;
  const tramos = ruta.map((t, i): TramoConFechas => {
    const esUltimo = i === ruta.length - 1;
    const fechaEntrada = sumarDias(fechaIda, transcurridos);
    const fechaSalida = esUltimo ? fechaVuelta : sumarDias(fechaEntrada, t.dias);
    transcurridos += t.dias;
    return { id: idTramo(rutaId, i + 1), rutaId, orden: i + 1, ciudad: t.ciudad, dias: t.dias, noches: Math.max(0, diferenciaDias(fechaEntrada, fechaSalida)), fechaEntrada, fechaSalida, esUltimo };
  });
  for (const t of tramos) {
    if (t.noches < 1) avisos.push(`${t.ciudad}: las fechas dejan ${t.noches} noches de alojamiento (${t.fechaEntrada} → ${t.fechaSalida}); revisa la ruta.`);
  }
  return { tramos, avisos };
}

/** Partes de un nombre de ciudad: base, región/provincia intermedia y país, todo normalizado. */
export function partesCiudad(texto: string): { base: string; calificadores: string[] } {
  const partes = String(texto ?? '').split(',').map((p) => normalizarTexto(p).replace(/\s+/g, ' ').trim()).filter(Boolean);
  return { base: partes[0] ?? '', calificadores: partes.slice(1) };
}

/** Clave estable y legible de una ciudad (sin acentos ni mayúsculas): «bogota», «salento|quindio». */
export function claveCiudad(texto: string): string {
  const { base, calificadores } = partesCiudad(texto);
  return [base, ...calificadores].join('|');
}

/**
 * ¿Es la misma ciudad? Mismo nombre base y, si AMBOS traen calificadores (región o país), que compartan alguno.
 * «Salento» a secas coincide con «Salento, Quindío»; «Salento, Quindío» no coincide con «Salento, Apulia».
 */
export function mismaCiudad(a: string, b: string): boolean {
  const x = partesCiudad(a);
  const y = partesCiudad(b);
  if (!x.base || x.base !== y.base) return false;
  if (!x.calificadores.length || !y.calificadores.length) return true;
  return x.calificadores.some((c) => y.calificadores.includes(c));
}

/**
 * Tramo de la ruta al que se refiere un nombre de ciudad. null si no hay ninguno; 'ambigua' si varios tramos encajan
 * (una ruta con «Salento» dos veces) y no se puede decidir sin más datos.
 */
export function resolverTramo(tramos: Array<{ id: string; ciudad: string }>, nombre: string): string | null | 'ambigua' {
  const exactos = tramos.filter((t) => claveCiudad(t.ciudad) === claveCiudad(nombre));
  if (exactos.length === 1) return exactos[0]!.id;
  const candidatos = exactos.length ? exactos : tramos.filter((t) => mismaCiudad(t.ciudad, nombre));
  if (candidatos.length === 1) return candidatos[0]!.id;
  return candidatos.length ? 'ambigua' : null;
}
