// Presupuesto del viaje: una sola fuente, sin duplicar importes, sin saldo, sin mezclar monedas ni «por noche» con totales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { respuestaInicial } from './utils/ruta-colombia.ts';

const require = createRequire(import.meta.url);
await import('../public/presupuesto-viaje.js');
const P = (globalThis as any).MogavelPresupuesto;
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
console.info = () => {};

const vuelo = { kind: 'flight', name: 'Iberia', price: { value: 1200, currency: 'EUR', basis: 'total' } };
const hotelBogota = { kind: 'hotel', ciudad: 'Bogotá', name: 'Hotel Centro', price: { value: 90, currency: 'EUR', basis: 'noche' }, precioNoche: 90, precioTotal: 360, moneda: 'EUR', entrada: '2027-02-08', salida: '2027-02-12', impuestosIncluidos: true };
const hotelCartagena = { kind: 'hotel', ciudad: 'Cartagena', name: 'Hotel Muralla', price: { value: 100, currency: 'EUR', basis: 'noche' }, precioNoche: 100, precioTotal: null, moneda: 'EUR', entrada: '2027-02-12', salida: '2027-02-20' };
const tour = { kind: 'activity', ciudad: 'Bogotá', name: 'Tour La Candelaria', price: { value: 25, currency: 'EUR', basis: 'desde' } };
const gratis = { kind: 'activity', ciudad: 'Bogotá', name: 'Monserrate', price: { value: 0, currency: null, basis: 'gratuita', free: true } };
const sinPrecio = { kind: 'activity', ciudad: 'Cartagena', name: 'Isla privada', price: null };

test('cada importe se cuenta una vez: total de estancia (no noche + total), estimaciones aparte, gratuitas y pendientes identificadas', () => {
  const r = P.calcular([vuelo, hotelBogota, hotelCartagena, tour, gratis, sinPrecio]);
  assert.deepEqual(r.alojamientos.map((a: any) => [a.ciudad, a.noches, a.total, a.clase]), [['Bogotá', 4, 360, 'confirmado'], ['Cartagena', 8, 800, 'estimado']]);
  assert.equal(r.total.confirmado, 1560); // vuelo 1200 + estancia Bogotá 360
  assert.equal(r.total.estimado, 825);    // Cartagena 8 × 100 + actividad «desde» 25
  assert.equal(r.total.valor, 2385);
  assert.deepEqual(r.actividades.map((a: any) => a.clase), ['estimado', 'gratis', 'pendiente']);
  assert.deepEqual(r.pendientes.map((p: any) => p.nombre), ['Isla privada']);
  assert.ok(r.noIncluido.some((c: string) => /Transporte entre ciudades/.test(c)) && r.noIncluido.some((c: string) => /Comidas/.test(c)) && r.noIncluido.some((c: string) => /Otros gastos/.test(c)));
});

test('monedas distintas o sin confirmar: no hay total conjunto, solo subtotales por moneda', () => {
  const usd = { ...tour, price: { value: 30, currency: 'USD', basis: 'desde' } };
  const r = P.calcular([vuelo, usd]);
  assert.equal(r.total, null);
  assert.deepEqual(r.monedas.sort(), ['EUR', 'USD']);
  const sinMoneda = P.calcular([vuelo, { ...tour, price: { value: 30, currency: null, basis: 'desde' } }]);
  assert.equal(sinMoneda.total, null); assert.equal(sinMoneda.monedaSinConfirmar, true);
});

test('hotel sin total ni fechas: pendiente, nunca se multiplica a ciegas', () => {
  const r = P.calcular([{ ...hotelCartagena, entrada: '', salida: '' }]);
  assert.equal(r.alojamientos[0].total, null); assert.equal(r.total, null);
});

async function propuesta() {
  const inicial = await respuestaInicial();
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await (await b.newContext({ viewport: { width: 1280, height: 1000 } })).newPage();
  await p.addInitScript('window.__name = (f) => f;'); // tsx/esbuild (keepNames) inyecta __name en las funciones que se pasan a evaluate
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'Ruta lista.', resultados: inicial }) }));
  await p.goto(base + '/');
  await p.fill('#ideaViaje', 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero del 10 al 23 de marzo de 2027 para 2 personas');
  await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
  await p.waitForSelector('#conversacion .rsb-card');
  await p.click('#panel-vuelos .flight-card .mtb-select >> nth=0');
  await p.click('#tab-hoteles'); await p.click('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select >> nth=0');
  await p.click('#tab-actividades'); await p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=0');
  await p.click('#mogavel-trip-builder .mtb-continue');
  await p.waitForSelector('#conversacion .conv-propuesta .pv-presu');
  return { p, cerrar: async () => { await b.close(); cerrar(); } };
}

test('propuesta en el navegador: un solo bloque de presupuesto, con total conocido, no incluido y sin saldo disponible', { skip: omitir }, async () => {
  const t = await propuesta();
  try {
    assert.equal(await t.p.locator('#conversacion .pv-presu').count(), 1, 'sin duplicar el presupuesto');
    const txt = await t.p.innerText('#conversacion .conv-propuesta .pv-presu');
    assert.match(txt, /vuelos/i); assert.match(txt, /alojamiento por destino/i); assert.match(txt, /actividades seleccionadas/i);
    assert.match(txt, /No incluido[\s\S]*Transporte entre ciudades[\s\S]*Comidas[\s\S]*Otros gastos/);
    assert.match(txt, /no el coste final/);
    assert.doesNotMatch(txt, /saldo|restante|te quedan|presupuesto disponible/i);
    // El total del bloque coincide con lo que dicen sus filas (cada importe una vez).
    const cuenta = await t.p.evaluate(() => {
      const n = (s: string) => Number(s.replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
      const filas = [...document.querySelectorAll('.conv-propuesta .pv-grupo .pv-fila:not(.pv-gratis):not(.pv-pendiente) .pv-valor')].map((e: any) => n(e.textContent));
      const tot = document.querySelector('.conv-propuesta .pv-total-valor') as any;
      return { suma: Math.round(filas.reduce((a: number, b: number) => a + b, 0) * 100) / 100, total: tot ? n(tot.textContent) : null };
    });
    if (cuenta.total !== null) assert.equal(cuenta.suma, cuenta.total);
  } finally { await t.cerrar(); }
});
