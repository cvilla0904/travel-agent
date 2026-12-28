// DATOS SIMULADOS (no son ofertas reales) con la forma del contrato /api/chat para el viaje de prueba Barcelona – Cartagena de Indias.
// Los importes, nombres y enlaces son inventados para probar el PDF; no proceden de Apify ni de ningún proveedor.
import type { ResultadosChat } from '../../src/services/resultados-estructurados.ts';
import { indexarResultados } from '../../src/services/resultados-verificables.ts';

const proveedor = { nombre: 'Simulado', actor: 'simulado' } as any;
const base = { proveedor, estado: 'ok', error: null, avisos: [], completo: true, diagnostico: null } as any;

export const VIAJE_BCN_CTG = { origen: 'Barcelona', destino: 'Cartagena de Indias', fechaIda: '2027-03-10', fechaVuelta: '2027-03-17', viajeros: 2 };

export const RESULTADOS_BCN_CTG = {
  vuelos: [{
    ...base, tipo: 'vuelos', total: 1,
    consulta: { origen: { texto: 'Barcelona', iata: 'BCN' }, destino: { texto: 'Cartagena de Indias', iata: 'CTG' }, destinoRegreso: null, fechaIda: '2027-03-10', fechaVuelta: '2027-03-17', pasajeros: 2, tipoViaje: 'ida_vuelta' },
    opciones: [{
      id: 'vuelo-sim-1', aerolineas: ['Iberia', 'Avianca'], tipo: 'Ida y vuelta', esIdaVuelta: true, esDirecto: false,
      precio: { importe: 1386, moneda: 'EUR', porPersona: 693 }, ida: null, vuelta: null, aeropuertoDestino: { codigo: 'CTG', nombre: 'Rafael Núñez', relacion: 'solicitado', distanciaKm: null }, enlace: 'https://www.google.com/travel/flights?q=BCN-CTG', enlaceEsBusqueda: true,
    }, {
      id: 'vuelo-sim-solo-ida', aerolineas: ['Air Europa'], tipo: 'Solo ida', esIdaVuelta: false, esDirecto: true,
      precio: { importe: 540, moneda: 'EUR', porPersona: 270 }, ida: null, vuelta: null, aeropuertoDestino: null, enlace: null, enlaceEsBusqueda: false,
    }],
  }],
  hoteles: [{
    ...base, tipo: 'hoteles', total: 2,
    consulta: { destino: 'Cartagena de Indias', fechaEntrada: '2027-03-10', fechaSalida: '2027-03-17', adultos: 2 },
    opciones: [{
      id: 'hotel-sim-1', nombre: 'Hotel Casa del Arzobispado (simulado)', tipoAlojamiento: 'Hotel boutique', estrellas: 4, valoracion: 4.6, valoracionEscala: 5, numeroResenas: 812,
      precio: { total: 1218, porNoche: 174, moneda: 'EUR', disponible: true, calculado: false, impuestosIncluidos: true, fuente: 'simulado' }, habitacion: null, disponibilidad: null,
      cancelacionGratuita: true, cancelacionHasta: null, zona: 'Centro histórico', distanciaCentro: null, distanciaCentroKm: null, categoriaProveedor: null, imagen: null, enlace: 'https://example.com/hotel-sim-1', enlaceEsAlternativo: false,
      ofertas: [{ id: 'oferta-sim-1a', proveedor: 'Booking.com', porNoche: 174, total: 1218, enlace: 'https://example.com/booking/oferta-sim-1a?checkin=2027-03-10&checkout=2027-03-17&group_adults=2&req_adults=2&selected_currency=EUR&utm_source=mogavel&utm_content=muestra', moneda: 'EUR', totalMostrado: 1218, porNocheMostrado: 174, impuestosIncluidos: true, oficial: false }],
    }, {
      id: 'hotel-sim-2', nombre: 'Hostal Getsemaní Colonial (simulado)', tipoAlojamiento: 'Hostal', estrellas: 3, valoracion: 4.2, valoracionEscala: 5, numeroResenas: 320,
      precio: { total: null, porNoche: 82, moneda: 'EUR', disponible: true, calculado: false, impuestosIncluidos: null, fuente: 'simulado' }, habitacion: null, disponibilidad: null,
      cancelacionGratuita: null, cancelacionHasta: null, zona: 'Getsemaní', distanciaCentro: null, distanciaCentroKm: null, categoriaProveedor: null, imagen: null, enlace: null, enlaceEsAlternativo: false,
      ofertas: [{ id: 'oferta-sim-2a', proveedor: 'Hoteles.com', porNoche: 82, total: null, enlace: null, moneda: 'EUR', totalMostrado: null, porNocheMostrado: null, impuestosIncluidos: null, oficial: false }],
    }],
  }],
  actividades: [{
    ...base, tipo: 'actividades', total: 5, consulta: { destino: 'Cartagena de Indias', tipos: [] },
    opciones: [
      { id: 'act-sim-1', nombre: 'Tour a pie por el Centro Histórico y Getsemaní (simulada)', tipo: 'Tour', plataforma: 'Civitatis', precio: { importe: 18, moneda: 'EUR', esGratis: false, texto: 'Desde 18 €' }, valoracion: 4.7, numeroResenas: 1200, duracion: '2 h 30 min', cancelacionGratuita: true, ciudadProveedor: 'Cartagena de Indias', enlace: 'https://example.com/actividad-sim-1' },
      { id: 'act-sim-2', nombre: 'Excursión a las Islas del Rosario (simulada)', tipo: 'Excursión', plataforma: 'Civitatis', precio: { importe: 62, moneda: 'EUR', esGratis: false, texto: 'Desde 62 €' }, valoracion: 4.5, numeroResenas: 980, duracion: '8 h', cancelacionGratuita: null, ciudadProveedor: 'Cartagena de Indias', enlace: 'https://example.com/actividad-sim-2' },
      { id: 'act-sim-3', nombre: 'Visita al Castillo de San Felipe de Barajas (simulada)', tipo: 'Visita', plataforma: 'Civitatis', precio: { importe: 25, moneda: 'EUR', esGratis: false, texto: 'Desde 25 €' }, valoracion: 4.6, numeroResenas: 640, duracion: '2 h', cancelacionGratuita: null, ciudadProveedor: 'Cartagena de Indias', enlace: 'https://example.com/actividad-sim-3' },
      { id: 'act-sim-4', nombre: 'Paseo por la Ciudad Amurallada al atardecer (simulada)', tipo: 'Paseo', plataforma: 'Civitatis', precio: { importe: null, moneda: null, esGratis: true, texto: 'Gratis' }, valoracion: null, numeroResenas: null, duracion: null, cancelacionGratuita: null, ciudadProveedor: 'Cartagena de Indias', enlace: null },
      { id: 'act-sim-5', nombre: 'Clase de cocina caribeña (simulada)', tipo: 'Taller', plataforma: 'Civitatis', precio: { importe: null, moneda: null, esGratis: false, texto: null }, valoracion: null, numeroResenas: null, duracion: '3 h', cancelacionGratuita: null, ciudadProveedor: 'Cartagena de Indias', enlace: null },
    ],
  }],
} as unknown as ResultadosChat;

export const INDICE_BCN_CTG = indexarResultados(RESULTADOS_BCN_CTG);

/** Instantánea que enviaría el navegador. Lleva importes y totales ADREDE inventados/manipulables en las pruebas: el servidor los ignora. */
export function instantaneaBcnCtg(extra: Record<string, unknown> = {}) {
  return {
    version: 1, sessionId: 'sesion-muestra',
    viaje: { origen: 'Barcelona', destino: 'Cartagena de Indias', fechaIda: '2027-03-10', fechaVuelta: '2027-03-17', viajeros: 2 },
    seleccion: [
      { kind: 'flight', id: 'flight:vuelo-sim-1', name: 'Iberia + Avianca', price: { value: 1, currency: 'EUR' } },
      { kind: 'hotel', id: 'hotel:hotel-sim-1', offerId: 'oferta-sim-1a', name: 'Hotel Casa del Arzobispado (simulado)', price: { value: 1, currency: 'EUR' } },
      { kind: 'activity', id: 'activity:act-sim-1', name: 'Tour a pie', price: { value: 1, currency: 'EUR' } },
      { kind: 'activity', id: 'activity:act-sim-2', name: 'Islas del Rosario' },
      { kind: 'activity', id: 'activity:act-sim-3', name: 'Castillo San Felipe' },
      { kind: 'activity', id: 'activity:act-sim-4', name: 'Paseo atardecer' },
      { kind: 'activity', id: 'activity:act-sim-5', name: 'Clase de cocina' },
    ],
    ...extra,
  };
}
