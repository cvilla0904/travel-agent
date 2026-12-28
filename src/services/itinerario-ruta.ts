/**
 * Itinerario diario determinista por tramos de ruta. Puro (sin red, sin IA): mismo input ⇒ mismo itinerario.
 *
 * Cada fecha del viaje pertenece a UN tramo (ciudad). Cada día lleva bloques que distinguen su origen:
 *   llegada | traslado | salida                 → desplazamientos (sin horarios inventados)
 *   actividad_proveedor                         → actividad encontrada en el proveedor Y elegida por la persona
 *   lugar_usuario                               → lugar que la persona pidió visitar (no es una oferta de proveedor)
 *   lugar_sugerido                              → sugerencia de Mogavel, marcada como tal y sin precio ni reserva
 *   tiempo_libre                                → día (o parte) sin nada elegido
 * Nunca se inventan horas, duraciones ni precios: solo se arrastra lo que el proveedor publicó (`duracion` tal cual).
 */
import { calcularTramos, sumarDias, diferenciaDias, type TramoConFechas } from './tramos-ruta.js';

export type TipoBloque = 'llegada' | 'traslado' | 'salida' | 'actividad_proveedor' | 'lugar_usuario' | 'lugar_sugerido' | 'tiempo_libre';

export interface ElementoItinerario {
  nombre: string;
  /** Orden del tramo (1..n) al que pertenece. */
  tramo: number;
  tipo?: 'actividad_proveedor' | 'lugar_usuario' | 'lugar_sugerido' | undefined;
  /** Texto de duración publicado por el proveedor (p. ej. «3 h»). No se interpreta ni se suma. */
  duracion?: string | undefined;
  url?: string | undefined;
  plataforma?: string | undefined;
  /** Día concreto pedido por la persona (YYYY-MM-DD); debe caer dentro del tramo. */
  fecha?: string | undefined;
}

export interface BloqueDia {
  tipo: TipoBloque;
  nombre: string;
  duracion?: string | undefined;
  url?: string | undefined;
  plataforma?: string | undefined;
  desde?: string;
  hasta?: string;
  nota?: string;
}

export interface DiaItinerario {
  dia: number;
  fecha: string;
  ciudad: string;
  tramo: number;
  bloques: BloqueDia[];
}

export interface Itinerario {
  dias: DiaItinerario[];
  avisos: string[];
  /** Elementos que no se pudieron colocar (tramo inexistente o fecha fuera del tramo). */
  noColocados: ElementoItinerario[];
}

export interface EntradaItinerario {
  tramos: TramoConFechas[];
  fechaIda: string;
  fechaVuelta: string;
  origen?: string | undefined;
  elementos: ElementoItinerario[];
}

/** Actividades por día a partir de las cuales se avisa de que el día queda muy cargado (no se recorta nada). */
export const ACTIVIDADES_DIA_CARGADO = 3;

export function construirItinerario(e: EntradaItinerario): Itinerario {
  const avisos: string[] = [];
  const noColocados: ElementoItinerario[] = [];
  const total = Math.max(1, diferenciaDias(e.fechaIda, e.fechaVuelta) + 1);
  const dias: DiaItinerario[] = [];
  for (let i = 0; i < total; i++) {
    const fecha = sumarDias(e.fechaIda, i);
    // El día de vuelta pertenece al último tramo; el resto, al tramo cuya entrada ≤ fecha < salida.
    const t = e.tramos.find((x) => fecha >= x.fechaEntrada && fecha < x.fechaSalida) ?? e.tramos[e.tramos.length - 1];
    if (!t) continue;
    dias.push({ dia: i + 1, fecha, ciudad: t.ciudad, tramo: t.orden, bloques: [] });
  }
  if (!dias.length) return { dias, avisos: ['No hay tramos de ruta con los que construir el itinerario.'], noColocados: [...e.elementos] };

  // Desplazamientos: llegada el primer día, traslado al entrar en cada tramo nuevo, salida el último día.
  dias[0]!.bloques.push({ tipo: 'llegada', nombre: e.origen ? `Llegada a ${dias[0]!.ciudad} (desde ${e.origen})` : `Llegada a ${dias[0]!.ciudad}`, nota: 'Horario según el vuelo elegido; no se asigna aquí.' });
  for (let i = 1; i < dias.length; i++) {
    if (dias[i]!.tramo !== dias[i - 1]!.tramo) {
      dias[i]!.bloques.push({ tipo: 'traslado', nombre: `Traslado de ${dias[i - 1]!.ciudad} a ${dias[i]!.ciudad}`, nota: 'El medio de transporte y el horario no están incluidos ni elegidos.' });
    }
  }
  const ultimo = dias[dias.length - 1]!;
  ultimo.bloques.push({ tipo: 'salida', nombre: `Salida desde ${ultimo.ciudad}`, nota: 'Horario según el vuelo elegido; no se asigna aquí.' });

  // Elementos: primero los que tienen fecha pedida; el resto se reparte por los días del tramo, equilibrado y estable.
  const porTramo = new Map<number, DiaItinerario[]>();
  for (const d of dias) porTramo.set(d.tramo, [...(porTramo.get(d.tramo) ?? []), d]);
  const carga = new Map<string, number>(); // fecha → nº de elementos
  const colocar = (d: DiaItinerario, el: ElementoItinerario) => {
    const b: BloqueDia = { tipo: el.tipo ?? 'actividad_proveedor', nombre: el.nombre };
    if (el.duracion) b.duracion = el.duracion;
    if (el.url) b.url = el.url;
    if (el.plataforma) b.plataforma = el.plataforma;
    if (b.tipo === 'lugar_sugerido') b.nota = 'Sugerencia de Mogavel: sin precio ni reserva incluidos.';
    // Los elementos van antes del desplazamiento de salida, para que el día termine con él.
    const posSalida = d.bloques.findIndex((x) => x.tipo === 'salida');
    d.bloques.splice(posSalida === -1 ? d.bloques.length : posSalida, 0, b);
    carga.set(d.fecha, (carga.get(d.fecha) ?? 0) + 1);
  };
  const vistos = new Set<string>();
  const unicos = e.elementos.filter((el) => {
    const k = `${el.tramo}|${el.tipo ?? 'actividad_proveedor'}|${el.nombre.trim().toLowerCase()}|${el.fecha ?? ''}`;
    if (vistos.has(k)) { avisos.push(`«${el.nombre}» estaba repetida en el mismo destino y se ha incluido una sola vez.`); return false; }
    vistos.add(k); return true;
  });
  const sinFecha: ElementoItinerario[] = [];
  for (const el of unicos) {
    const diasTramo = porTramo.get(el.tramo);
    if (!diasTramo) { noColocados.push(el); avisos.push(`«${el.nombre}» pertenece a un destino que ya no está en la ruta (nº ${el.tramo}); no se ha incluido.`); continue; }
    if (el.fecha) {
      const d = diasTramo.find((x) => x.fecha === el.fecha);
      if (!d) { noColocados.push(el); avisos.push(`«${el.nombre}» se pidió para el ${el.fecha}, que no cae en ${diasTramo[0]!.ciudad}; no se ha incluido.`); continue; }
      colocar(d, el);
    } else sinFecha.push(el);
  }
  for (const el of sinFecha) {
    const candidatos = porTramo.get(el.tramo)!;
    // Día menos cargado; a igualdad, el primero que NO sea de desplazamiento y después el más temprano (estable).
    const conViaje = (d: DiaItinerario) => d.bloques.some((b) => b.tipo === 'traslado' || b.tipo === 'llegada' || b.tipo === 'salida') ? 1 : 0;
    const d = [...candidatos].sort((a, b) => (carga.get(a.fecha) ?? 0) - (carga.get(b.fecha) ?? 0) || conViaje(a) - conViaje(b) || a.dia - b.dia)[0]!;
    colocar(d, el);
  }

  for (const d of dias) {
    const n = carga.get(d.fecha) ?? 0;
    if (n === 0) {
      const posSalida = d.bloques.findIndex((x) => x.tipo === 'salida');
      d.bloques.splice(posSalida === -1 ? d.bloques.length : posSalida, 0, { tipo: 'tiempo_libre', nombre: 'Tiempo libre', nota: 'Sin actividades elegidas para este día.' });
    } else if (n > ACTIVIDADES_DIA_CARGADO) {
      avisos.push(`El día ${d.dia} (${d.fecha}, ${d.ciudad}) tiene ${n} elementos: puede ser demasiado para un solo día.`);
    }
  }
  return { dias, avisos, noColocados };
}

/** Atajo: tramos con fechas a partir de la ruta guardada y construcción del itinerario. */
export function itinerarioDeRuta(p: { rutaId: string; ruta: Array<{ ciudad: string; dias: number }>; fechaIda: string; fechaVuelta: string; origen?: string | undefined; elementos: ElementoItinerario[] }): Itinerario {
  const plan = calcularTramos(p.rutaId, p.fechaIda, p.fechaVuelta, p.ruta);
  const r = construirItinerario({ tramos: plan.tramos, fechaIda: p.fechaIda, fechaVuelta: p.fechaVuelta, origen: p.origen, elementos: p.elementos });
  return { ...r, avisos: [...plan.avisos, ...r.avisos] };
}
