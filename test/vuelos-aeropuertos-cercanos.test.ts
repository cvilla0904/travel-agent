// Ciudad elegida vs aeropuerto elegido vs aeropuertos cercanos (Bratislava ↔ Viena como caso de prueba, sin reglas por ciudad).
// TODO con datos simulados con la forma del actor: no se ejecuta ningún actor ni se gasta nada. Que el actor devuelva de verdad
// vuelos a varios aeropuertos con códigos por vuelo solo puede demostrarse con una búsqueda real (ver informe).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { catalogoGeoActual } from '../src/services/ciudades.ts';
import { distanciaKm } from '../src/geo/normalizar.ts';
import { resolverAeropuertoVuelo, aeropuertoDeDestinoSeleccionado } from '../src/services/aeropuertos-vuelos.ts';
import { planAeropuertos, codigosDelPlan, MAX_ALTERNATIVOS, RADIO_ALTERNATIVOS_KM } from '../src/services/aeropuertos-cercanos.ts';
import { buscarVuelosApify, codigosParaActor } from '../src/services/apify-flights.ts';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { bloqueVuelos, agruparBloques } from '../src/services/resultados-estructurados.ts';

const plan = (texto: string) => planAeropuertos(resolverAeropuertoVuelo(texto, 'destino'), texto);
const codigos = (texto: string) => codigosDelPlan(plan(texto));

/* ---------- Reglas generales ---------- */

test('ciudad elegida: aeropuerto principal + los comerciales a ≤ 60 km de su centro, también de otro país (Bratislava → Viena)', () => {
  const p = plan('Bratislava');
  assert.equal(p.alcance, 'ciudad');
  assert.deepEqual(codigosDelPlan(p), ['BTS', 'VIE']);
  const [bts, vie] = p.aeropuertos;
  assert.equal(bts!.relacion, 'solicitado');
  assert.equal(vie!.relacion, 'cercano', 'VIE es de otra ciudad');
  // La distancia sale de las coordenadas del catálogo (centro de la ciudad → aeropuerto), no de un valor escrito a mano.
  const cat = catalogoGeoActual();
  const r = resolverAeropuertoVuelo('Bratislava', 'destino');
  const ciudad = cat.ciudad(r.ciudad!.id, r.ciudad!.pais)!;
  assert.equal(vie!.distanciaKm, Math.round(distanciaKm(ciudad, cat.aeropuertoPorIata('VIE')!)));
  assert.ok(vie!.distanciaKm! > 30 && vie!.distanciaKm! <= RADIO_ALTERNATIVOS_KM);
});

test('aeropuerto elegido expresamente: se respeta ese aeropuerto y no se amplía (código IATA, «(BTS)», «Bratislava Airport», aeropuerto del autocompletado)', () => {
  for (const t of ['BTS', 'Bratislava (BTS)', 'Bratislava Airport']) assert.deepEqual(codigos(t), ['BTS'], t);
  const sel = aeropuertoDeDestinoSeleccionado({ nombre: 'Bratislava Airport', id: 'iata:BTS', tipo: 'aeropuerto' })!;
  assert.equal(sel.alcance, 'aeropuerto');
  assert.deepEqual(codigosDelPlan(planAeropuertos(sel, 'Bratislava Airport')), ['BTS']);
  // La ciudad elegida en el autocompletado sí es una ciudad.
  const ciudad = aeropuertoDeDestinoSeleccionado({ nombre: 'Bratislava', pais: 'Eslovaquia', codigoPais: 'SK', id: 'gn:3060972', tipo: 'ciudad' })!;
  assert.equal(ciudad.alcance, 'ciudad');
  assert.deepEqual(codigosDelPlan(planAeropuertos(ciudad, 'Bratislava')), ['BTS', 'VIE']);
});

test('misma regla para todas las ciudades: sin aeropuertos en la zona nada cambia; con varios, el principal va primero y hay un tope', () => {
  for (const t of ['Madrid', 'Barcelona', 'Sevilla', 'Lisboa', 'Praga', 'Cracovia']) assert.equal(codigos(t).length, 1, `${t}: sin alternativas, se envía solo su aeropuerto`);
  assert.equal(codigos('Madrid')[0], 'MAD');
  assert.equal(codigos('París')[0], 'CDG');
  for (const t of ['París', 'Londres', 'Milán', 'Bruselas', 'Nueva York', 'Bratislava']) {
    const c = codigos(t);
    assert.ok(c.length <= 1 + MAX_ALTERNATIVOS, `${t}: tope de aeropuertos`);
    assert.equal(c[0], resolverAeropuertoVuelo(t, 'destino').iata, `${t}: el principal primero`);
  }
});

test('código para el actor: solo IATA válidos, sin repetidos, máximo 4 y por defecto el único aeropuerto', () => {
  assert.equal(codigosParaActor(['BTS', 'vie', 'VIE', 'XX', 'BTS1'], 'BTS'), 'BTS,VIE');
  assert.equal(codigosParaActor(undefined, 'MAD'), 'MAD');
  assert.equal(codigosParaActor(['AAA', 'BBB', 'CCC', 'DDD', 'EEE'], 'AAA'), 'AAA,BBB,CCC,DDD');
});

/* ---------- Petición real al actor (cliente falso) ---------- */

const P = { origen: 'Madrid', fechaIda: '2027-01-25', fechaVuelta: '2027-01-29', pasajeros: 2 };
/** Actor falso: devuelve las filas indicadas por dirección y registra el input que recibiría el actor. */
function actorFalso(filasPor: (entrada: any) => any[]) {
  const entradas: any[] = [];
  const cliente = {
    actor: () => ({ call: async (input: any) => { entradas.push(input); return { id: 'r', status: 'SUCCEEDED', defaultDatasetId: String(entradas.length - 1) }; } }),
    dataset: (id: string) => ({ listItems: async () => ({ items: filasPor(entradas[Number(id)]) }) }),
  };
  process.env.APIFY_API_TOKEN = 'x';
  console.info = () => {};
  return { entradas, buscar: (p: any) => buscarVuelosApify(p, { crearCliente: () => cliente as any }) };
}
const fila = (de: string, a: string, extra: Record<string, unknown> = {}) => ({
  price: 400, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 1, duration: '5 h 10 min', flight_number: 'XX 1',
  departure_airport: de, arrival_airport: a, departs: `${de === 'MAD' ? '2027-01-25' : '2027-01-29'} 08:00`, arrives: `${de === 'MAD' ? '2027-01-25' : '2027-01-29'} 13:10`, ...extra,
});

test('ciudad: UNA ejecución por sentido con «BTS,VIE» (mismo número de llamadas que antes); aeropuerto: solo «BTS»', async () => {
  const ciudad = actorFalso((e) => [fila(String(e.departure_id).split(',')[0]!, String(e.arrival_id).split(',')[0]!)]);
  await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar: ciudad.buscar });
  assert.equal(ciudad.entradas.length, 2);
  const ida = ciudad.entradas.find((e) => e.departure_id === 'MAD')!;
  const vuelta = ciudad.entradas.find((e) => e.arrival_id === 'MAD')!;
  assert.deepEqual([ida.arrival_id, ida.outbound_date, ida.adults, ida.currency], ['BTS,VIE', '2027-01-25', 2, 'EUR']);
  assert.deepEqual([vuelta.departure_id, vuelta.outbound_date, vuelta.adults], ['BTS,VIE', '2027-01-29', 2]);
  assert.equal(ida.return_date, undefined, 'sigue siendo un sentido por ejecución');

  const aero = actorFalso((e) => [fila(String(e.departure_id), String(e.arrival_id))]);
  await buscarVuelosConEstado({ ...P, destino: 'BTS' }, { buscar: aero.buscar });
  assert.equal(aero.entradas.length, 2);
  assert.deepEqual(aero.entradas.map((e) => `${e.departure_id}>${e.arrival_id}`).sort(), ['BTS>MAD', 'MAD>BTS']);
});

/* ---------- Identificación del aeropuerto real y honestidad ---------- */

test('un vuelo que llega a Viena se identifica como Viena (VIE), a su distancia, y nunca como Bratislava; los precios no se tocan', async () => {
  const filas = (e: any) => String(e.arrival_id).includes('VIE')
    ? [fila('MAD', 'VIE', { price: 180 }), fila('MAD', 'BTS', { price: 1200, stops: 2, duration: '8 h 0 min' })]
    : [fila('VIE', 'MAD', { price: 170 }), fila('BTS', 'MAD', { price: 1100, stops: 2, duration: '8 h 0 min' })];
  const { buscar } = actorFalso(filas);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  const b = bloqueVuelos(r);
  assert.equal(b.estado, 'ok');
  const viena = b.opciones.find((o) => o.aeropuertoDestino?.codigo === 'VIE')!;
  assert.ok(viena, 'hay una opción con llegada real VIE');
  assert.equal(viena.aeropuertoDestino!.relacion, 'cercano');
  assert.ok(viena.aeropuertoDestino!.distanciaKm! > 30 && viena.aeropuertoDestino!.distanciaKm! <= 60);
  assert.equal(viena.ida!.segmentos.at(-1)!.llegada.codigo, 'VIE', 'el aeropuerto de llegada mostrado es el del proveedor');
  assert.equal(viena.vuelta!.segmentos[0]!.salida.codigo, 'VIE');
  assert.equal(viena.precio.importe, 350, '180 + 170, tal cual');
  assert.equal(viena.precio.porPersona, 175);
  const bts = b.opciones.find((o) => o.aeropuertoDestino?.codigo === 'BTS')!;
  assert.equal(bts.aeropuertoDestino!.relacion, 'solicitado');
  assert.equal(bts.precio.importe, 2300);
  assert.ok(!b.opciones.some((o) => o.aeropuertoDestino?.codigo === 'BTS' && o.ida!.segmentos.at(-1)!.llegada.codigo === 'VIE'), 'ningún vuelo a VIE queda etiquetado como BTS');
  assert.ok(r.avisos.some((a) => /VIE/.test(a) && /Viena|Vienna/.test(a) && /km/.test(a)), 'el aviso explica la alternativa y su distancia aproximada');
});

test('ida y vuelta de la misma ciudad: solo se combinan si usan el mismo aeropuerto (llegar a VIE y volver desde BTS no es ida y vuelta)', async () => {
  const filas = (e: any) => String(e.arrival_id).includes('VIE') ? [fila('MAD', 'VIE', { price: 100 })] : [fila('BTS', 'MAD', { price: 100 })];
  const { buscar } = actorFalso(filas);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.every((v: any) => v.esIdaVuelta === false), 'ninguno se presenta como viaje completo');
  assert.deepEqual(r.vuelos.map((v: any) => v.tipo).sort(), ['Solo ida', 'Solo vuelta']);
  assert.ok(r.avisos.some((a) => /mismo aeropuerto/.test(a)));
});

test('vuelos a un aeropuerto que no se buscó se descartan y se avisa; sin código identificable con varios aeropuertos también', async () => {
  const filas = (e: any) => String(e.arrival_id).includes('BTS')
    ? [fila('MAD', 'BUD', { price: 50 }), fila('MAD', 'BTS', { price: 300 }), { ...fila('MAD', 'BTS'), arrival_airport: undefined, price: 60 }]
    : [fila('BTS', 'MAD', { price: 300 })];
  const { buscar } = actorFalso(filas);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  assert.equal(r.vuelos.length, 1, 'solo el vuelo a BTS');
  assert.equal(r.vuelos[0].precioTotal, 600);
  const d = (r.diagnostico as any).aeropuertos;
  assert.equal(d.descartadosPorAeropuerto.ida.aeropuerto_distinto, 1);
  assert.equal(d.descartadosPorAeropuerto.ida.aeropuerto_no_identificado, 1);
  assert.deepEqual(d.codigosInesperados, ['BUD']);
  assert.ok(r.avisos.some((a) => /aeropuerto distinto/.test(a) && /Bratislava/.test(a)));
});

test('aeropuerto elegido (BTS): un vuelo a Viena que el proveedor colara NO se presenta como vuelo a BTS', async () => {
  const { buscar } = actorFalso((e) => String(e.arrival_id) === 'BTS'
    ? [fila('MAD', 'VIE', { price: 90 }), fila('MAD', 'BTS', { price: 500 })]
    : [fila('BTS', 'MAD', { price: 400 })]);
  const r = await buscarVuelosConEstado({ ...P, destino: 'BTS' }, { buscar });
  assert.equal(r.vuelos.length, 1);
  assert.equal(r.vuelos[0].precioTotal, 900);
  assert.equal((r.diagnostico as any).aeropuertos.descartadosPorAeropuerto.ida.aeropuerto_distinto, 1);
});

test('destinos de un solo aeropuerto: sin cambios (una fila sin código de llegada sigue aceptándose porque solo pudo ser ese aeropuerto)', async () => {
  const { entradas, buscar } = actorFalso((e) => [{ ...fila(String(e.departure_id), String(e.arrival_id), { departs: `${e.outbound_date} 08:00`, arrives: `${e.outbound_date} 13:10` }), arrival_airport: undefined }]);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Madrid', origen: 'Barcelona' }, { buscar });
  assert.equal(entradas.every((e) => !String(e.departure_id).includes(',') && !String(e.arrival_id).includes(',')), true);
  assert.equal(r.estado, 'ok');
});

/* ---------- Interfaz ---------- */

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

test('interfaz: el vuelo a Viena indica «Llega a … (VIE) · aeropuerto cercano a Bratislava · a unos N km»; el de BTS no lleva aviso', { skip: omitir }, async () => {
  const { buscar } = actorFalso((e) => String(e.arrival_id).includes('VIE') || String(e.departure_id).includes('VIE')
    ? (String(e.arrival_id).includes('VIE') ? [fila('MAD', 'VIE', { price: 180 }), fila('MAD', 'BTS', { price: 220 })] : [fila('VIE', 'MAD', { price: 170 }), fila('BTS', 'MAD', { price: 210 })])
    : []);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  try {
    const pag = await b.newPage();
    await pag.setContent('<div id="res"></div>');
    await pag.addScriptTag({ content: 'window.__name = (f) => f;' });
    await pag.addScriptTag({ path: path.join(root, 'public/render-datos.js') });
    await pag.addStyleTag({ path: path.join(root, 'public/resultados.css') });
    const s = await pag.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      return [...t.querySelectorAll('.flight-card')].map((c) => ({ aeropuerto: (c as HTMLElement).dataset.aeropuerto, chip: c.querySelector('.flight-alt-airport')?.textContent ?? null }));
    }, agruparBloques([bloqueVuelos(r)]));
    const vie = s.find((c: any) => c.aeropuerto === 'VIE')!;
    const bts = s.find((c: any) => c.aeropuerto === 'BTS')!;
    assert.match(vie.chip!, /^Llega a .*\(VIE\) · aeropuerto cercano a Bratislava · a unos \d+ km \(línea recta aproximada\)$/);
    assert.equal(bts.chip, null, 'el aeropuerto solicitado no lleva aviso');
  } finally { await b.close(); }
});
