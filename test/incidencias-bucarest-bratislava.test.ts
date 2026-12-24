// Incidencias del Preview (Bucarest, Bratislava): consulta de actividades con el nombre español, motivos visibles de «sin resultados»,
// vuelos de un solo sentido identificados como tales, evidencia del actor en el bloque y categorías de hotel explicadas.
// Todo con datos simulados con la forma de los proveedores; no se ejecuta ningún actor ni se gasta nada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { consultasActividadesParaDestino, evaluarUbicacionActividad, nombreEspanolActividades } from '../src/services/actividades-ciudad.ts';
import { buscarActividadesDestino } from '../src/services/actividades-busqueda.ts';
import { bloqueHoteles, bloqueVuelos, bloqueActividades, agruparBloques, conColectorResultados } from '../src/services/resultados-estructurados.ts';
import { buscarVuelosApify, muestraDelActor } from '../src/services/apify-flights.ts';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

/* ---------- Bucarest: actividades ---------- */

test('Bucarest: el actor de Civitatis recibe también el nombre español (antes solo «Bucharest»)', () => {
  assert.deepEqual(consultasActividadesParaDestino('Bucharest'), ['Bucharest', 'Bucarest']);
  assert.deepEqual(consultasActividadesParaDestino('Bucarest'), ['Bucarest', 'Bucharest']);
  assert.ok(consultasActividadesParaDestino('Bucharest, Rumanía').includes('Bucarest'));
  assert.equal(nombreEspanolActividades('București'), 'Bucarest');
  assert.equal(nombreEspanolActividades('Bratislava'), null, 'sin entrada: no cambia nada');
  assert.deepEqual(consultasActividadesParaDestino('Bratislava'), ['Bratislava'], 'Bratislava no cambia');
});

test('Bucarest: una actividad etiquetada «Bucarest» o «Bucharest» se acepta con el destino en cualquiera de las dos formas', () => {
  for (const destino of ['Bucharest', 'Bucarest', 'Bucharest, Rumanía']) for (const city of ['Bucarest', 'Bucharest', 'Bucarest, Rumanía']) {
    const ev = evaluarUbicacionActividad({ city, title: 'Free tour', latitude: 44.43, longitude: 26.10 }, destino);
    assert.equal(ev.ok, true, `${destino} ← ${city}`);
  }
  assert.equal(evaluarUbicacionActividad({ city: 'Budapest', title: 'Tour', latitude: 47.5, longitude: 19.04 }, 'Bucharest').ok, false, 'otra ciudad sigue descartándose');
});

test('actividades: la herramienta envía las dos consultas al actor y las deja visibles en el bloque', async () => {
  const enviadas: string[][] = [];
  const buscar = async (p: { destino: string }) => {
    const consultas = consultasActividadesParaDestino(p.destino);
    enviadas.push(consultas);
    return { items: [], status: 'SUCCEEDED', runId: 'run1', datasetId: 'd1', consultas, completa: true } as any;
  };
  const { resultados } = await (async () => {
    let salida: any;
    const r = await conColectorResultados(async () => { salida = await buscarActividadesDestino({ destino: 'Bucharest', tipos: ['cultura'] }, buscar); return salida; });
    return { resultados: r.resultados, salida };
  })();
  assert.deepEqual(enviadas, [['Bucharest', 'Bucarest']]);
  const b = resultados.actividades[0]!;
  assert.equal(b.estado, 'sin_resultados');
  assert.doesNotMatch(b.avisos.join(' '), /consultas enviadas|Detalles de la búsqueda/, 'el viajero no ve parámetros internos');
  assert.deepEqual((b.diagnostico as any).proveedor.consultas, ['Bucharest', 'Bucarest']);
});

/* ---------- Bucarest: hoteles sin resultados con motivo ---------- */

test('hoteles sin resultados: el bloque dice qué consulta se envió y qué devolvió el proveedor', () => {
  const b = bloqueHoteles({
    destino: 'Bucharest, Rumanía', fechaEntrada: '2027-01-11', fechaSalida: '2027-01-16', adultos: 2, estado: 'sin_resultados', error: null, hoteles: [],
    diagnostico: { destinoResuelto: 'hotels in Bucharest, Rumanía', propiedadesProveedor: 0, devueltos: 0, conPrecio: 0, sinPrecio: 0, conEnlace: 0 },
    diagnosticoApify: { filasHotel: 0, descartadasPaisOUbicacion: 0 },
  });
  assert.equal(b.estado, 'sin_resultados');
  assert.match(b.avisos.join(' '), /El proveedor no ha devuelto alojamientos para estas fechas y este destino/);
  assert.doesNotMatch(b.avisos.join(' '), /consulta enviada|recibidos del proveedor/, 'el detalle técnico no es texto del viajero');
  assert.match(String((b.diagnostico as any)?.detalleBusqueda ?? ''), /consulta enviada: «hotels in Bucharest, Rumanía»; alojamientos recibidos del proveedor: 0/, 'queda en los datos internos');
  const conDescartes = bloqueHoteles({
    destino: 'Bucharest', fechaEntrada: '2027-01-11', fechaSalida: '2027-01-16', adultos: 2, estado: 'sin_resultados', error: null, hoteles: [],
    diagnostico: { destinoResuelto: 'hotels in Bucharest', propiedadesProveedor: 7 }, diagnosticoApify: { descartadasPaisOUbicacion: 7 },
  });
  assert.match(conDescartes.avisos.join(' '), /ninguno se pudo confirmar como del destino/);
  assert.match(String((conDescartes.diagnostico as any)?.detalleBusqueda ?? ''), /recibidos del proveedor: 7; descartados por país o ubicación: 7/, 'el detalle queda en los datos internos');
});

/* ---------- Bratislava: vuelos ---------- */

test('vuelos: el actor deja evidencia (adultos enviados, precio, moneda, duración, escalas) asociada a lo que devuelve', async () => {
  process.env.APIFY_API_TOKEN = 'token-de-prueba';
  const registros = [{ price: 97, currency: 'EUR', airlines: 'Ryanair', duration: '3 h 20 min', stops: 0, departure_airport: { id: 'MAD', time: '2027-01-18 08:00' }, arrival_airport: { id: 'BTS', time: '2027-01-18 11:20' } }];
  let entrada: any = null;
  const cliente: any = {
    actor: () => ({ call: async (input: any) => { entrada = input; return { id: 'r1', status: 'SUCCEEDED', defaultDatasetId: 'ds1' }; } }),
    dataset: () => ({ listItems: async () => ({ items: registros }) }),
  };
  const r = await buscarVuelosApify({ origen: 'MAD', destino: 'BTS', fechaIda: '2027-01-18', pasajeros: 2 }, { crearCliente: () => cliente });
  assert.equal(entrada.adults, 2);
  assert.equal(entrada.return_date, undefined, 'cada ejecución es de un solo sentido');
  const m: any = muestraDelActor(r);
  assert.equal(m.adultosEnviados, 2);
  assert.equal(m.muestra[0].price, 97);
  assert.equal(m.muestra[0].currency, 'EUR');
  assert.equal(m.muestra[0].duration, '3 h 20 min');
  assert.equal(muestraDelActor([]), null);
});

test('vuelos: la evidencia del actor llega al bloque estructurado', async () => {
  const mk = (id: string, origen: string, destino: string, precio: number, fecha: string) => {
    const arr: any[] = [{ price: precio, currency: 'EUR', airlines: 'X', duration: '3 h', stops: 0, departure_airport: { id: origen, time: `${fecha} 08:00` }, arrival_airport: { id: destino, time: `${fecha} 11:00` }, flight_number: 'XX 1' }];
    return arr;
  };
  const r = await buscarVuelosConEstado({ origen: 'MAD', destino: 'BTS', fechaIda: '2027-01-18', fechaVuelta: '2027-01-22', pasajeros: 2 }, {
    buscar: async (p: any) => (p.origen === 'MAD' ? mk('a', 'MAD', 'BTS', 100, '2027-01-18') : mk('b', 'BTS', 'MAD', 90, '2027-01-22')),
  });
  assert.equal(r.estado, 'ok');
  const b = bloqueVuelos(r);
  assert.ok('actor' in (b.diagnostico as any), 'el diagnóstico incluye el apartado del actor');
  assert.equal(b.opciones[0]!.esIdaVuelta, true);
  assert.equal(b.opciones[0]!.precio.importe, 190, 'total = ida + vuelta');
  assert.equal(b.opciones[0]!.precio.porPersona, 95);
});

async function nueva(viewport?: { width: number; height: number }) {
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await b.newPage(viewport ? { viewport } : {});
  await p.setContent('<div id="res"></div>');
  await p.addScriptTag({ content: 'window.__name = (f) => f;' });
  await p.addScriptTag({ path: path.join(root, 'public/render-datos.js') });
  await p.addStyleTag({ path: path.join(root, 'public/resultados.css') });
  return { b, p };
}

test('interfaz: un vuelo de un solo sentido no se presenta como «Precio total» de un viaje de ida y vuelta', { skip: omitir }, async () => {
  const solo = [{ price: 500, currency: 'EUR', airlines: 'X', duration: '17 h 5 min', stops: 2, departure_airport: { id: 'BTS', time: '2027-01-22 08:00' }, arrival_airport: { id: 'MAD', time: '2027-01-23 01:05' }, flight_number: 'XX 9' }];
  const r = await buscarVuelosConEstado({ origen: 'MAD', destino: 'BTS', fechaIda: '2027-01-18', fechaVuelta: '2027-01-22', pasajeros: 2 }, {
    buscar: async (p: any) => (p.origen === 'MAD' ? [] : solo),
  });
  assert.equal(r.estado, 'parcial');
  const datos = agruparBloques([bloqueVuelos(r)]);
  const { b, p } = await nueva();
  try {
    const s = await p.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      const c = t.querySelector('.flight-card') as HTMLElement;
      return { precio: c.querySelector('.flight-price')!.textContent, tramo: c.dataset.tramo, titulo: c.dataset.titulo, parcial: c.classList.contains('flight-parcial'), nota: [...t.querySelectorAll('.estado-parcial')].map((n) => n.textContent).join(' | '), detalles: !!t.querySelector('details.detalles-busqueda pre') };
    }, datos);
    assert.doesNotMatch(s.precio!, /Precio total/);
    assert.match(s.precio!, /Solo vuelta · no incluye el otro sentido/);
    assert.equal(s.tramo, 'vuelta');
    // Cambio deliberado (bloque A): en una búsqueda de ida y vuelta un trayecto aislado ya NO se ofrece al Trip Builder como opción válida.
    assert.equal(s.titulo, undefined, 'el trayecto aislado no se puede añadir al viaje');
    assert.equal(s.parcial, true);
    assert.match(s.nota, /ningún itinerario completo de ida y vuelta/);
    assert.equal(s.detalles, false, 'ya no hay apartado de detalles técnicos en la interfaz');
  } finally { await b.close(); }
});

test('interfaz: un viaje de ida y vuelta completo conserva «Precio total» y sin aviso de un solo sentido', { skip: omitir }, async () => {
  const mk = (origen: string, destino: string, precio: number, fecha: string) => [{ price: precio, currency: 'EUR', airlines: 'X', duration: '3 h', stops: 0, departure_airport: { id: origen, time: `${fecha} 08:00` }, arrival_airport: { id: destino, time: `${fecha} 11:00` }, flight_number: 'XX 1' }];
  const r = await buscarVuelosConEstado({ origen: 'MAD', destino: 'BTS', fechaIda: '2027-01-18', fechaVuelta: '2027-01-22', pasajeros: 2 }, {
    buscar: async (p: any) => (p.origen === 'MAD' ? mk('MAD', 'BTS', 100, '2027-01-18') : mk('BTS', 'MAD', 90, '2027-01-22')),
  });
  const { b, p } = await nueva();
  try {
    const s = await p.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      const c = t.querySelector('.flight-card') as HTMLElement;
      return { precio: c.querySelector('.flight-price')!.textContent, parcial: c.classList.contains('flight-parcial'), notas: t.querySelectorAll('.estado-parcial').length };
    }, agruparBloques([bloqueVuelos(r)]));
    assert.match(s.precio!, /Precio total/);
    assert.equal(s.parcial, false);
    assert.equal(s.notas, 0);
  } finally { await b.close(); }
});

/* ---------- Hoteles: categoría ausente explicada ---------- */

const H = (nombre: string, extra: Record<string, unknown> = {}) => ({
  nombre, estrellas: 3, valoracion: 8.4, valoracionEscala: 10, numeroResenas: 500, precioTotal: null, precioPorNoche: null, moneda: 'EUR', precioDisponible: false,
  precioCalculado: false, url: 'https://www.booking.com/hotel/' + encodeURIComponent(nombre), ...extra,
});

test('interfaz: sin precios publicados no hay pestaña de económicos y la pantalla explica por qué (no desaparece sin motivo)', { skip: omitir }, async () => {
  const bl = bloqueHoteles({ destino: 'Bratislava', fechaEntrada: '2027-01-18', fechaSalida: '2027-01-22', adultos: 2, estado: 'ok', error: null, hoteles: [H('Hotel A'), H('Hotel B', { valoracion: 9, numeroResenas: 800 })], diagnostico: { sinPrecio: 2 } });
  const { b, p } = await nueva();
  try {
    const s = await p.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      return { tabs: [...t.querySelectorAll('.hotel-tab')].map((x: any) => x.dataset.tab), ausentes: t.querySelector('.hotel-tab-ausentes')?.textContent ?? '' };
    }, agruparBloques([bl]));
    assert.ok(!s.tabs.includes('economicos'));
    assert.match(s.ausentes, /Económicos: ningún alojamiento tiene precio publicado/);
  } finally { await b.close(); }
});

test('interfaz: con precios comparables la pestaña de económicos aparece y explica su criterio', { skip: omitir }, async () => {
  const conPrecio = (n: string, noche: number, extra: Record<string, unknown> = {}) => H(n, { precioDisponible: true, precioPorNoche: noche, precioTotal: noche * 4, impuestosIncluidos: true, ...extra });
  const bl = bloqueHoteles({ destino: 'Bratislava', fechaEntrada: '2027-01-18', fechaSalida: '2027-01-22', adultos: 2, estado: 'ok', error: null, hoteles: [conPrecio('Hotel A', 90), conPrecio('Hotel B', 55), conPrecio('Hotel C', 120)], diagnostico: { sinPrecio: 0 } });
  const { b, p } = await nueva();
  try {
    const s = await p.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      (t.querySelector('[data-tab="economicos"]') as HTMLElement).click();
      const vis = [...t.querySelectorAll('.hotel-card')].filter((c: any) => !c.hidden).sort((a: any, b: any) => Number(a.style.order) - Number(b.style.order)).map((c: any) => c.querySelector('.hotel-name').textContent);
      return { vis, nota: t.querySelector('.hotel-tab-nota')?.textContent };
    }, agruparBloques([bl]));
    assert.deepEqual(s.vis, ['Hotel B', 'Hotel A', 'Hotel C']);
    assert.match(s.nota!, /3 alojamientos con importes equivalentes \(EUR, por noche, misma base de impuestos\)/);
  } finally { await b.close(); }
});

test('vuelos: si todos los itinerarios de una dirección son incoherentes, el aviso lo dice y no habla de «sin vuelos con precio»', async () => {
  const r = await buscarVuelosConEstado({ origen: 'MAD', destino: 'BTS', fechaIda: '2027-01-18', fechaVuelta: '2027-01-22', pasajeros: 2 }, {
    buscar: async (p: any) => (p.origen === 'MAD'
      ? [{ price: 900, currency: 'EUR', airlines: 'X', duration: '96 h 45 min', stops: 3, departure_airport: { id: 'MAD', time: '2027-01-18 08:00' }, arrival_airport: { id: 'BTS', time: '2027-01-22 08:45' } }]
      : [{ price: 80, currency: 'EUR', airlines: 'Y', duration: '3 h', stops: 0, departure_airport: { id: 'BTS', time: '2027-01-22 08:00' }, arrival_airport: { id: 'MAD', time: '2027-01-22 11:00' } }]),
  });
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.every((v: any) => v.tipo === 'Solo vuelta'));
  assert.match(r.avisos.join(' '), /ninguno tiene datos coherentes/);
  assert.match(r.avisos.join(' '), /no hay itinerario completo de ida y vuelta/);
});

/* ---------- Bratislava 2.ª ronda: caso real MAD→BTS 25–29 ene 2027, 2 adultos ---------- */

// Forma del registro observado en la tarjeta del Preview: sin `stops`, números de vuelo unidos por comas, llegada al día siguiente.
const REGISTRO_BTS_MAD = { price: 1255, currency: 'EUR', airlines: 'Air Cairo, EgyptAir', duration: '17 h 25 min', departure_airport: 'BTS', arrival_airport: 'MAD', departs: '2027-01-29 19:00', arrives: '2027-01-30 12:25', flight_number: 'SM 552, MS 43, MS 2753' };
const PARAMS_BTS = { origen: 'MAD', destino: 'BTS', fechaIda: '2027-01-25', fechaVuelta: '2027-01-29', pasajeros: 2 };

test('Bratislava: solo hay vuelta → 1 255 € es el total de 2 adultos solo de vuelta, 627,50 € por persona, nunca «Directo» ni viaje completo', async () => {
  const enviados: any[] = [];
  const r = await buscarVuelosConEstado(PARAMS_BTS, { buscar: async (p: any) => { enviados.push(p); return p.origen === 'MAD' ? [] : [REGISTRO_BTS_MAD]; } });
  assert.equal(r.estado, 'parcial');
  assert.deepEqual(enviados.map((p) => [p.origen, p.destino, p.fechaIda, p.pasajeros]), [['MAD', 'BTS', '2027-01-25', 2], ['BTS', 'MAD', '2027-01-29', 2]], 'cada sentido con sus fechas y los 2 adultos');
  const b = bloqueVuelos(r);
  assert.equal(b.opciones.length, 1);
  const v = b.opciones[0]!;
  assert.equal(v.tipo, 'Solo vuelta');
  assert.equal(v.esIdaVuelta, false);
  assert.equal(v.ida, null);
  assert.equal(v.precio.importe, 1255);
  assert.equal(v.precio.moneda, 'EUR');
  assert.equal(v.precio.porPersona, 627.5, 'una sola multiplicación/división por pasajeros');
  assert.notEqual(v.esDirecto, true, 'tres vuelos encadenados no son «Directo»');
  assert.equal(v.vuelta!.escalas, 2);
  assert.equal(v.vuelta!.diasLlegada, 1, 'llega al día siguiente (+1)');
  assert.equal(v.vuelta!.segmentos[0]!.salida.codigo, 'BTS');
  assert.equal(v.vuelta!.segmentos.at(-1)!.llegada.codigo, 'MAD');
  const url = new URL(v.enlace!);
  const q = url.searchParams.get('q')!;
  assert.match(q, /Flights from BTS to MAD on 2027-01-29/);
  assert.match(q, /one way/);
  assert.match(q, /for 2 adults/);
});

test('Bratislava: itinerario con ida y vuelta reales → total = ida + vuelta, por persona = total / 2, enlace de ida y vuelta con 2 adultos', async () => {
  const ida = { ...REGISTRO_BTS_MAD, price: 400, airlines: 'X', stops: 0, duration: '3 h', departure_airport: 'MAD', arrival_airport: 'BTS', departs: '2027-01-25 08:00', arrives: '2027-01-25 11:00', flight_number: 'XX 1' };
  const vuelta = { ...REGISTRO_BTS_MAD, price: 300, airlines: 'X', stops: 0, duration: '3 h', departure_airport: 'BTS', arrival_airport: 'MAD', departs: '2027-01-29 08:00', arrives: '2027-01-29 11:00', flight_number: 'XX 2' };
  const r = await buscarVuelosConEstado(PARAMS_BTS, { buscar: async (p: any) => (p.origen === 'MAD' ? [ida] : [vuelta]) });
  const v = bloqueVuelos(r).opciones[0]!;
  assert.equal(v.esIdaVuelta, true);
  assert.equal(v.precio.importe, 700);
  assert.equal(v.precio.porPersona, 350);
  assert.equal(v.esDirecto, true);
  assert.equal(v.ida!.diasLlegada, 0);
  const q = new URL(v.enlace!).searchParams.get('q')!;
  assert.match(q, /on 2027-01-25 through 2027-01-29/);
  assert.match(q, /for 2 adults/);
  assert.doesNotMatch(q, /one way/);
});

test('Bratislava: con 1 pasajero el enlace no añade pasajeros y las escalas desconocidas no se declaran «Directo»', async () => {
  const sinDatos = { price: 90, currency: 'EUR', airlines: 'X', duration: '3 h', departure_airport: 'BTS', arrival_airport: 'MAD', departs: '2027-01-29 08:00', arrives: '2027-01-29 11:00' };
  const r = await buscarVuelosConEstado({ ...PARAMS_BTS, pasajeros: 1 }, { buscar: async (p: any) => (p.origen === 'MAD' ? [] : [sinDatos]) });
  const v = bloqueVuelos(r).opciones[0]!;
  assert.doesNotMatch(new URL(v.enlace!).searchParams.get('q')!, /adults/);
  assert.notEqual(v.esDirecto, true, 'sin dato de escalas no se afirma que sea directo');
});

test('interfaz Bratislava: la tarjeta muestra «+1», «2 escalas», no «Directo» y el aviso nombra el sentido que falta', { skip: omitir }, async () => {
  const r = await buscarVuelosConEstado(PARAMS_BTS, { buscar: async (p: any) => (p.origen === 'MAD' ? [] : [REGISTRO_BTS_MAD]) });
  const { b, p } = await nueva();
  try {
    const s = await p.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      const c = t.querySelector('.flight-card') as HTMLElement;
      return { texto: c.textContent, nota: [...t.querySelectorAll('.estado-parcial')].map((n) => n.textContent).join(' | ') };
    }, agruparBloques([bloqueVuelos(r)]));
    assert.match(s.texto!, /\+1/);
    assert.match(s.texto!, /2 o más escalas/); // etiqueta por sentido (VUELTA: 2 o más escalas)
    assert.doesNotMatch(s.texto!, /Directo|Vuelo directo/);
    assert.match(s.texto!, /Solo vuelta · no incluye el otro sentido/);
    assert.match(s.nota, /no hay vuelos de ida en la fecha pedida/);
  } finally { await b.close(); }
});
