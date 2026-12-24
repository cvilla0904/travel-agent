/**
 * Validación en SERVIDOR de la instantánea de selecciones que envía el navegador para generar el PDF.
 *
 * Principio: del cliente solo se acepta QUÉ elementos eligió la persona (ids) y el contexto del viaje (fechas, ruta, viajeros).
 * Los importes, monedas, proveedores, fechas de alojamiento, nombres y totales que mande el cliente se IGNORAN: todo se toma del índice
 * de resultados que el servidor entregó en esa sesión (resultados-verificables.ts). El presupuesto se recalcula aquí con el mismo
 * módulo que usa la web (public/presupuesto-viaje.js), de modo que PDF y pantalla no pueden discrepar.
 * Lo que no se puede verificar NO se suma: queda en «no verificados» y el PDF lo dice.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { calcularTramos, diferenciaDias, mismaCiudad, type TramoConFechas } from './tramos-ruta.js';
import { claveActividad, claveHotel, claveVuelo, type EntradaActividad, type EntradaHotel, type EntradaVuelo, type IndiceResultados } from './resultados-verificables.js';
import { construirItinerario, type ElementoItinerario, type Itinerario } from './itinerario-ruta.js';

type Presupuesto = {
  vuelos: any[]; alojamientos: any[]; actividades: any[]; pendientes: any[]; subtotales: Record<string, { confirmado: number; estimado: number }>;
  total: null | { moneda: string; confirmado: number; estimado: number; valor: number }; monedas: string[]; monedaSinConfirmar: boolean;
  noIncluido: string[]; viajeros: number | null; actividadesSinViajeros: boolean;
};
/**
 * El presupuesto se calcula con EL MISMO script que usa la web (public/presupuesto-viaje.js): una sola fuente de reglas.
 * Es un script clásico (no módulo), así que se evalúa en un contexto aislado de vm. Debe incluirse en el despliegue (vercel.json includeFiles).
 */
let calculadora: ((items: any[]) => Presupuesto) | null = null;
function calcularPresupuesto(items: any[]): Presupuesto {
  if (!calculadora) {
    const codigo = fs.readFileSync(fileURLToPath(new URL('../../public/presupuesto-viaje.js', import.meta.url)), 'utf8');
    const ctx: any = vm.createContext({});
    vm.runInContext(codigo, ctx, { filename: 'presupuesto-viaje.js' });
    if (typeof ctx.MogavelPresupuesto?.calcular !== 'function') throw new Error('No se pudo cargar el cálculo de presupuesto.');
    calculadora = ctx.MogavelPresupuesto.calcular;
  }
  return calculadora!(items);
}

export const MAX_HOTELES = 12;
export const MAX_ACTIVIDADES = 60;
export const MAX_VIAJEROS = 20;
export const IMPORTE_MAXIMO = 1_000_000;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export type EstadoPrecio = 'publicado' | 'estimado' | 'pendiente' | 'gratis';

export interface RutaDelViaje { pais?: string; ruta: Array<{ orden?: number; ciudad: string; dias: number }> }
export interface ContextoValidacion {
  indice: IndiceResultados;
  /** Ruta guardada en el servidor para viaje.rutaId (null/undefined si no existe o es un solo destino). */
  ruta?: RutaDelViaje | null;
}

export interface VueloValidado { nombre: string; tipoVuelo: string; importe: number; moneda: string; porPersona: number | null; origen: string; destino: string; destinoRegreso: string | null; fechaIda: string; fechaVuelta: string | null; estado: 'publicado' }
export interface HotelValidado {
  orden: number; ciudad: string; nombre: string; proveedor: string; fechaEntrada: string; fechaSalida: string; noches: number;
  total: number | null; porNoche: number | null; moneda: string | null; impuestosIncluidos: boolean | null; estado: EstadoPrecio; motivo: string | null; estrellas: number | null; zona: string | null; enlace: string | null;
}
export interface ActividadValidada {
  orden: number; ciudad: string; nombre: string; plataforma: string | null; duracion: string | null; porPersona: number | null; importe: number | null; viajeros: number; moneda: string | null;
  estado: EstadoPrecio; enlace: string | null; id: string;
}
export interface ParadaValidada { orden: number; ciudad: string; dias: number; fechaEntrada: string; fechaSalida: string; noches: number }
export interface ViajeValidado {
  titulo: string; origen: string; fechaIda: string; fechaVuelta: string; viajeros: number; viajerosVerificado: boolean;
  paradas: ParadaValidada[]; vuelo: VueloValidado | null; hoteles: HotelValidado[]; actividades: ActividadValidada[];
  noVerificados: Array<{ tipo: string; nombre: string; motivo: string }>; rechazados: Array<{ tipo: string; nombre: string; motivo: string }>;
  avisos: string[]; presupuesto: Presupuesto; itinerario: Itinerario;
}
export type ResultadoValidacion = { ok: true; viaje: ViajeValidado } | { ok: false; status: number; error: string };

const monedaValida = (m: unknown): m is string => typeof m === 'string' && /^[A-Z]{3}$/.test(m) && (Intl as any).supportedValuesOf('currency').includes(m);
const importeValido = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= IMPORTE_MAXIMO;
const r2 = (n: number) => Math.round(n * 100) / 100;
const txt = (v: unknown, max = 200): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
/** El id del navegador lleva prefijo de tipo y sufijo de duplicado («hotel:abc#2»): se deja el id del servidor. */
const idServidor = (v: unknown): string => txt(v, 300).replace(/^(flight|hotel|activity):/, '').replace(/#\d+$/, '');

export function validarInstantanea(raw: unknown, ctx: ContextoValidacion): ResultadoValidacion {
  const bad = (error: string): ResultadoValidacion => ({ ok: false, status: 400, error });
  if (!raw || typeof raw !== 'object') return bad('Falta la selección del viaje.');
  const b = raw as any;
  const v = b.viaje;
  if (!v || typeof v !== 'object') return bad('Faltan los datos del viaje.');
  if (!Array.isArray(b.seleccion)) return bad('La selección debe ser una lista.');
  if (b.seleccion.length === 0) return bad('No hay nada seleccionado: elige al menos un vuelo, un alojamiento o una actividad.');
  if (b.seleccion.length > MAX_HOTELES + MAX_ACTIVIDADES + 1) return bad('La selección es demasiado grande.');
  const fechaIda = txt(v.fechaIda, 10), fechaVueltaIn = txt(v.fechaVuelta, 10);
  if (!FECHA.test(fechaIda) || !Number.isFinite(Date.parse(fechaIda))) return bad('La fecha de ida no es válida (AAAA-MM-DD).');
  if (!FECHA.test(fechaVueltaIn) || !Number.isFinite(Date.parse(fechaVueltaIn))) return bad('La fecha de vuelta no es válida (AAAA-MM-DD).');
  if (diferenciaDias(fechaIda, fechaVueltaIn) < 0) return bad('La fecha de vuelta es anterior a la de ida.');
  if (diferenciaDias(fechaIda, fechaVueltaIn) > 120) return bad('El viaje supera la duración máxima admitida (120 días).');
  const fechaVuelta = fechaVueltaIn;
  const avisos: string[] = [];
  const noVerificados: ViajeValidado['noVerificados'] = [];
  const rechazados: ViajeValidado['rechazados'] = [];

  const indiceInicial = ctx.indice ?? {};
  // ---- Ruta: la fuente de verdad es la guardada en el servidor, no la que diga el navegador ----
  const rutaId = txt(v.rutaId, 80);
  let tramos: TramoConFechas[];
  if (rutaId) {
    if (!ctx.ruta?.ruta?.length) return bad('La ruta de este viaje ya no está disponible (caduca a las 24 h). Vuelve a generarla para crear el PDF.');
    const plan = calcularTramos(rutaId, fechaIda, fechaVuelta, ctx.ruta.ruta.map((t) => ({ ciudad: t.ciudad, dias: t.dias })));
    tramos = plan.tramos; avisos.push(...plan.avisos);
  } else {
    // Un solo destino: el nombre lo da el primer elemento elegido que el servidor reconoce (no el navegador).
    const primero = b.seleccion.map((x: any) => Object.values(indiceInicial).find((e) => (e.tipo === 'hotel' || e.tipo === 'actividad') && e.id === idServidor(x?.id))).find(Boolean) as (EntradaHotel | EntradaActividad | undefined);
    const destino = primero?.ciudad || txt(v.destino, 120) || 'Destino';
    tramos = [{ id: 'unico:1', rutaId: 'unico', orden: 1, ciudad: destino, dias: Math.max(1, diferenciaDias(fechaIda, fechaVuelta)), noches: Math.max(0, diferenciaDias(fechaIda, fechaVuelta)), fechaEntrada: fechaIda, fechaSalida: fechaVuelta, esUltimo: true }];
  }
  const tramoDe = (item: any): TramoConFechas | null => {
    const id = txt(item.tramo, 120);
    if (rutaId) return tramos.find((t) => t.id === id) ?? null;
    return tramos[0]!;
  };

  const indice = ctx.indice ?? {};
  const todos = Object.values(indice);

  // ---- Vuelo ----
  let vuelo: VueloValidado | null = null;
  let entradaVuelo: EntradaVuelo | null = null;
  const vuelosSel = b.seleccion.filter((x: any) => x?.kind === 'flight');
  if (vuelosSel.length > 1) rechazados.push({ tipo: 'vuelo', nombre: 'Varios vuelos', motivo: 'Solo se admite un vuelo por viaje; se ha usado el primero.' });
  if (vuelosSel[0]) {
    const sel = vuelosSel[0]; const id = idServidor(sel.id);
    const e = indice[claveVuelo(id)] as EntradaVuelo | undefined;
    const nombre = txt(sel.name, 120) || 'Vuelo';
    if (!id || !e || e.tipo !== 'vuelo') noVerificados.push({ tipo: 'vuelo', nombre, motivo: 'No coincide con ningún resultado entregado por Mogavel en esta sesión: su precio no se ha podido verificar y no se suma.' });
    else if (e.fechaIda !== fechaIda || (e.fechaVuelta && e.fechaVuelta !== fechaVuelta)) rechazados.push({ tipo: 'vuelo', nombre: e.nombre, motivo: `Sus fechas (${e.fechaIda}${e.fechaVuelta ? ' – ' + e.fechaVuelta : ''}) no son las del viaje (${fechaIda} – ${fechaVuelta}).` });
    else if (e.tipoViaje === 'ida_vuelta' && !e.esIdaVuelta) rechazados.push({ tipo: 'vuelo', nombre: e.nombre, motivo: 'Es información parcial (un solo sentido de una búsqueda de ida y vuelta), no un itinerario completo.' });
    else if (!importeValido(e.importe) || !monedaValida(e.moneda)) noVerificados.push({ tipo: 'vuelo', nombre: e.nombre, motivo: 'El resultado no trae un importe y una moneda válidos: queda pendiente y no se suma.' });
    else {
      entradaVuelo = e;
      vuelo = { nombre: e.nombre, tipoVuelo: e.tipoVuelo || (e.esIdaVuelta ? 'Ida y vuelta' : 'Solo ida'), importe: e.importe, moneda: e.moneda, porPersona: importeValido(e.porPersona) ? e.porPersona : null, origen: e.origen, destino: e.destino, destinoRegreso: e.destinoRegreso, fechaIda: e.fechaIda, fechaVuelta: e.fechaVuelta, estado: 'publicado' };
      if (tramos[0] && e.destino && !mismaCiudad(e.destino.split(/[(,]/)[0]!.trim(), tramos[0].ciudad)) avisos.push(`El vuelo llega a ${e.destino}, y el primer destino de la ruta es ${tramos[0].ciudad}.`);
    }
  }

  // ---- Viajeros: lo que dice el servidor manda; el del navegador solo si no hay otra fuente ----
  const viajerosCliente = Number.isInteger(v.viajeros) && v.viajeros >= 1 && v.viajeros <= MAX_VIAJEROS ? (v.viajeros as number) : null;
  const hotelesSel = b.seleccion.filter((x: any) => x?.kind === 'hotel');
  const actividadesSel = b.seleccion.filter((x: any) => x?.kind === 'activity');
  if (hotelesSel.length > MAX_HOTELES) return bad(`Demasiados alojamientos (máximo ${MAX_HOTELES}).`);
  if (actividadesSel.length > MAX_ACTIVIDADES) return bad(`Demasiadas actividades (máximo ${MAX_ACTIVIDADES}).`);
  let viajeros: number | null = entradaVuelo?.pasajeros ?? null;
  const hoteleIndex = (sel: any): EntradaHotel | undefined => {
    const id = idServidor(sel.id); const t = tramoDe(sel);
    const exacto = t ? indice[claveHotel(rutaId ? t.id : '', id)] : undefined;
    if (exacto?.tipo === 'hotel') return exacto;
    // Tras modificar la ruta el tramo cambia de id: se acepta el mismo hotel si es de la misma ciudad.
    return todos.find((e): e is EntradaHotel => e.tipo === 'hotel' && e.id === id && !!t && (!rutaId || mismaCiudad(e.ciudad, t.ciudad)));
  };
  if (viajeros === null) {
    for (const s of hotelesSel) { const e = hoteleIndex(s); if (e) { viajeros = e.adultos; break; } }
  }
  let viajerosVerificado = viajeros !== null;
  if (viajeros === null && viajerosCliente !== null) { viajeros = viajerosCliente; avisos.push('El número de viajeros lo ha indicado el navegador y no se ha podido contrastar con ninguna búsqueda.'); }
  if (viajeros === null) { viajeros = 1; viajerosVerificado = false; avisos.push('No se conoce el número de viajeros: se muestran importes por persona sin multiplicar.'); }
  else if (viajerosCliente !== null && viajerosVerificado && viajerosCliente !== viajeros) avisos.push(`El navegador indicó ${viajerosCliente} viajero(s), pero las búsquedas se hicieron para ${viajeros}: se usa ${viajeros}.`);

  // ---- Alojamientos ----
  const hoteles: HotelValidado[] = [];
  const itemsPresupuesto: any[] = [];
  if (vuelo) itemsPresupuesto.push({ kind: 'flight', name: vuelo.nombre, price: { value: vuelo.importe, currency: vuelo.moneda, basis: 'total' }, viajeros: viajerosVerificado ? viajeros : null, tipoVuelo: vuelo.tipoVuelo });
  const usados = new Set<number>();
  for (const sel of hotelesSel) {
    const nombreSel = txt(sel.name, 120) || 'Alojamiento';
    const t = tramoDe(sel);
    if (!t) { rechazados.push({ tipo: 'alojamiento', nombre: nombreSel, motivo: 'Su destino no pertenece a la ruta de este viaje.' }); continue; }
    if (usados.has(t.orden)) { rechazados.push({ tipo: 'alojamiento', nombre: nombreSel, motivo: `Ya hay un alojamiento elegido en ${t.ciudad}: solo se admite uno por destino.` }); continue; }
    const e = hoteleIndex(sel);
    if (!e) { noVerificados.push({ tipo: 'alojamiento', nombre: nombreSel, motivo: 'No coincide con ningún resultado entregado por Mogavel en esta sesión: su precio no se ha podido verificar y no se suma.' }); continue; }
    const oferta = e.ofertas.find((o) => o.id === idServidor(sel.offerId)) ?? (e.ofertas.length === 1 ? e.ofertas[0] : undefined);
    const noches = Math.max(0, diferenciaDias(t.fechaEntrada, t.fechaSalida));
    usados.add(t.orden);
    const base = { orden: t.orden, ciudad: t.ciudad, nombre: e.nombre, fechaEntrada: t.fechaEntrada, fechaSalida: t.fechaSalida, noches, estrellas: e.estrellas, zona: e.zona, enlace: oferta?.enlace ?? e.enlace };
    if (e.fechaEntrada !== t.fechaEntrada || e.fechaSalida !== t.fechaSalida) {
      hoteles.push({ ...base, proveedor: oferta?.proveedor ?? '', total: null, porNoche: null, moneda: null, impuestosIncluidos: null, estado: 'pendiente', motivo: `El precio publicado era para ${e.fechaEntrada} – ${e.fechaSalida}; las fechas actuales de este destino son ${t.fechaEntrada} – ${t.fechaSalida}. Hay que volver a buscar el alojamiento.` });
      itemsPresupuesto.push({ kind: 'hotel', ciudad: t.ciudad, name: e.nombre, price: null, entrada: t.fechaEntrada, salida: t.fechaSalida, precioObsoleto: true, viajeros: viajerosVerificado ? viajeros : null });
      continue;
    }
    if (!oferta) { noVerificados.push({ tipo: 'alojamiento', nombre: e.nombre, motivo: 'No se ha podido identificar la oferta concreta elegida: sin importe verificado.' }); usados.delete(t.orden); continue; }
    const moneda = monedaValida(oferta.moneda) ? oferta.moneda : null;
    let total = importeValido(oferta.total) ? oferta.total : null; const porNoche = importeValido(oferta.porNoche) ? oferta.porNoche : null;
    let estado: EstadoPrecio = 'publicado'; let motivo: string | null = null;
    if (total !== null && porNoche !== null && noches > 0 && Math.abs(total - porNoche * noches) / total > 0.5 && oferta.impuestosIncluidos !== true) {
      motivo = `El total (${total}) y el precio por noche × ${noches} noches (${r2(porNoche * noches)}) no son coherentes; se usa el total publicado por el proveedor.`;
    }
    if (total === null && porNoche !== null && noches > 0) { total = r2(porNoche * noches); estado = 'estimado'; motivo = 'Estimación: precio por noche × noches (el proveedor no publica el total de la estancia).'; }
    if (total === null || !moneda) { estado = 'pendiente'; motivo = motivo ?? 'Sin importe o sin moneda válidos: no se suma.'; total = null; }
    hoteles.push({ ...base, proveedor: oferta.proveedor, total, porNoche: porNoche ?? (total !== null && noches ? r2(total / noches) : null), moneda, impuestosIncluidos: oferta.impuestosIncluidos, estado, motivo });
    itemsPresupuesto.push({ kind: 'hotel', ciudad: t.ciudad, name: e.nombre, price: total !== null && moneda ? { value: total, currency: moneda, basis: estado === 'estimado' ? 'noche' : 'total' } : null, precioNoche: estado === 'estimado' ? porNoche : null, precioTotal: estado === 'publicado' ? total : null, moneda, impuestosIncluidos: oferta.impuestosIncluidos, entrada: t.fechaEntrada, salida: t.fechaSalida, viajeros: viajerosVerificado ? viajeros : null });
  }

  // ---- Actividades ----
  const actividades: ActividadValidada[] = [];
  const vistas = new Set<string>();
  for (const sel of actividadesSel) {
    const nombreSel = txt(sel.name, 120) || 'Actividad';
    const t = tramoDe(sel);
    if (!t) { rechazados.push({ tipo: 'actividad', nombre: nombreSel, motivo: 'Su destino no pertenece a la ruta de este viaje.' }); continue; }
    const id = idServidor(sel.id);
    let e = indice[claveActividad(rutaId ? t.id : '', id)] as EntradaActividad | undefined;
    if (e?.tipo !== 'actividad') e = todos.find((x): x is EntradaActividad => x.tipo === 'actividad' && x.id === id && (!rutaId || mismaCiudad(x.ciudad, t.ciudad)));
    if (!id || !e) { noVerificados.push({ tipo: 'actividad', nombre: nombreSel, motivo: 'No coincide con ningún resultado entregado por Mogavel en esta sesión: su precio no se ha podido verificar y no se suma.' }); continue; }
    if (vistas.has(`${t.orden}|${e.id}`)) { avisos.push(`«${e.nombre}» estaba repetida en ${t.ciudad}; se ha incluido una vez.`); continue; }
    vistas.add(`${t.orden}|${e.id}`);
    let estado: EstadoPrecio; let porPersona: number | null = null; let importe: number | null = null; let moneda: string | null = null;
    if (e.esGratis) estado = 'gratis';
    else if (importeValido(e.importe) && monedaValida(e.moneda)) { estado = 'estimado'; porPersona = e.importe; moneda = e.moneda; importe = r2(e.importe * viajeros); }
    else estado = 'pendiente';
    actividades.push({ orden: t.orden, ciudad: t.ciudad, nombre: e.nombre, plataforma: e.plataforma, duracion: e.duracion, porPersona, importe, viajeros, moneda, estado, enlace: e.enlace, id: e.id });
    itemsPresupuesto.push({ kind: 'activity', ciudad: t.ciudad, name: e.nombre, price: estado === 'gratis' ? { value: 0, currency: null, basis: 'gratuita', free: true } : estado === 'estimado' ? { value: porPersona, currency: moneda, basis: 'desde' } : null });
  }

  if (!vuelo && !hoteles.length && !actividades.length) {
    return { ok: false, status: 422, error: 'Ninguno de los elementos elegidos se ha podido verificar con los resultados de esta sesión. Vuelve a buscar y a elegirlos antes de generar el PDF.' };
  }

  // ---- Presupuesto recalculado con los datos YA validados ----
  const presupuesto = calcularPresupuesto(itemsPresupuesto);
  if (!viajerosVerificado) presupuesto.viajeros = null;

  // ---- Itinerario a partir de lo validado ----
  const elementos: ElementoItinerario[] = actividades.map((a) => ({ nombre: a.nombre, tramo: a.orden, tipo: 'actividad_proveedor', ...(a.duracion ? { duracion: a.duracion } : {}), ...(a.enlace ? { url: a.enlace } : {}), ...(a.plataforma ? { plataforma: a.plataforma } : {}) }));
  const itinerario = construirItinerario({ tramos, fechaIda, fechaVuelta, ...(txt(v.origen, 80) ? { origen: txt(v.origen, 80) } : {}), elementos });

  const paradas = tramos.map((t) => ({ orden: t.orden, ciudad: t.ciudad, dias: t.dias, fechaEntrada: t.fechaEntrada, fechaSalida: t.fechaSalida, noches: t.noches }));
  const nombres = [...new Set(tramos.map((t) => t.ciudad))];
  const titulo = tramos.length === 1 ? tramos[0]!.ciudad : nombres.length <= 4 ? `Ruta por ${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}` : `Ruta por ${nombres.length} destinos`;
  return { ok: true, viaje: { titulo, origen: txt(v.origen, 80), fechaIda, fechaVuelta, viajeros, viajerosVerificado, paradas, vuelo, hoteles, actividades, noVerificados, rechazados, avisos: [...avisos, ...itinerario.avisos], presupuesto, itinerario } };
}
