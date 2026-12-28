// Filtro por escalas (directos / 1 escala / 2 o más) en Chromium REAL sobre las opciones ya recibidas (sin nuevas búsquedas), y aviso
// honesto cuando una dirección FALLÓ (no «no hay vuelos»). Proveedor FALSO: se prueba la pantalla de Mogavel, no a Apify.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { bloqueVuelos, agruparBloques } from '../src/services/resultados-estructurados.ts';
console.warn = () => {}; console.info = () => {};
const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
const v = (de: string, a: string, precio: number, stops: number, dia: string) => ({ price: precio, currency: 'EUR', airlines: `Aerolínea ${stops}`, stops, duration: '10 h 0 min', flight_number: `XX ${precio}`, departure_airport: de, arrival_airport: a, departs: `${dia} 08:00`, arrives: `${dia} 18:00` });
const P = { origen: 'MAD', destino: 'BOG', fechaIda: '2027-02-08', fechaVuelta: '2027-02-20', pasajeros: 2 };

async function pintar(buscar: (p: any) => Promise<any[]>) {
  const r = await buscarVuelosConEstado(P, { buscar });
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await b.newPage();
  await p.setContent('<div id="res"></div>');
  await p.addScriptTag({ content: 'window.__name = (f) => f;' });
  await p.addScriptTag({ path: path.join(root, 'public/render-datos.js') });
  await p.evaluate((x: any) => (globalThis as any).MogavelDatos.renderizar(x, document.getElementById('res')!), agruparBloques([bloqueVuelos(r)]));
  return { b, p };
}
const visibles = (p: any) => p.evaluate(() => [...document.querySelectorAll('[data-escalas]')].filter((t: any) => !t.hidden).length);

test('cada sentido se clasifica por separado: ida directa + vuelta con escala, y al revés, no se mezclan', { skip: omitir }, async () => {
  const ida = [v('MAD', 'BOG', 500, 0, '2027-02-08'), v('MAD', 'BOG', 420, 1, '2027-02-08'), v('MAD', 'BOG', 380, 2, '2027-02-08')];
  const vuelta = [v('BOG', 'MAD', 450, 0, '2027-02-20'), v('BOG', 'MAD', 400, 1, '2027-02-20'), v('BOG', 'MAD', 350, 2, '2027-02-20')];
  const { b, p } = await pintar(async (x) => (x.origen === 'MAD' ? ida : vuelta));
  try {
    const tarjetas = await p.evaluate(() => [...document.querySelectorAll('.flight-card[data-escalas-ida]')].map((t: any) => ({
      ida: t.dataset.escalasIda, vuelta: t.dataset.escalasVuelta,
      etIda: t.querySelector('.flight-leg-stops[data-sentido="ida"]')?.textContent, etVuelta: t.querySelector('.flight-leg-stops[data-sentido="vuelta"]')?.textContent,
    })));
    assert.ok(tarjetas.length >= 3);
    const rot = ['Directo', '1 escala', '2 o más escalas'];
    for (const t of tarjetas) { assert.equal(t.etIda, rot[Number(t.ida)]); assert.equal(t.etVuelta, rot[Number(t.vuelta)]); }
    // Hay itinerarios con ida y vuelta de DISTINTA clase: ya no se esconden bajo «el peor sentido».
    assert.ok(tarjetas.some((t: any) => t.ida !== t.vuelta), 'debe haber al menos un itinerario mixto');
    const total = tarjetas.length;
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.flight-filtros-fila')].map((f: any) => f.dataset.sentido)), ['ida', 'vuelta']);
    const clic = (sentido: string, f: string) => p.click(`.flight-filtro[data-sentido="${sentido}"][data-filtro="${f}"]`);
    const vis = () => p.evaluate(() => [...document.querySelectorAll('.flight-card[data-escalas-ida]')].filter((t: any) => !t.hidden).map((t: any) => [t.dataset.escalasIda, t.dataset.escalasVuelta]));
    await clic('ida', '0');
    let r = await vis(); assert.ok(r.length > 0 && r.every((x: string[]) => x[0] === '0'));
    await clic('vuelta', '1');
    r = await vis(); assert.ok(r.every((x: string[]) => x[0] === '0' && x[1] === '1'), 'ambos sentidos a la vez');
    await clic('ida', 'todos'); r = await vis(); assert.ok(r.every((x: string[]) => x[1] === '1'));
    await clic('vuelta', 'todos'); assert.equal((await vis()).length, total);
  } finally { await b.close(); }
});

test('precio: total del itinerario para todos los viajeros y precio por persona identificado', { skip: omitir }, async () => {
  const ida = [v('MAD', 'BOG', 500, 0, '2027-02-08'), v('MAD', 'BOG', 420, 1, '2027-02-08')];
  const vuelta = [v('BOG', 'MAD', 450, 0, '2027-02-20'), v('BOG', 'MAD', 400, 1, '2027-02-20')];
  const { b, p } = await pintar(async (x) => (x.origen === 'MAD' ? ida : vuelta));
  try {
    const c = await p.evaluate(() => { const t = document.querySelector('.flight-card[data-escalas-ida]')!; return { total: t.querySelector('.flight-price')!.textContent, pp: t.querySelector('.flight-price-person')?.textContent ?? null, pp0: (t.querySelector('.flight-price-person') as any)?.dataset.porPersona }; });
    assert.match(c.total!, /Precio total · 2 viajeros/);
    assert.match(c.pp!, /por persona/);
    assert.ok(Number(c.pp0) > 0);
  } finally { await b.close(); }
});

test('ida que FALLÓ: el aviso dice que no se pudo consultar (no «no hay vuelos de ida en la fecha pedida») y no hay filtro ni tecnicismos', { skip: omitir }, async () => {
  const { b, p } = await pintar(async (x) => { if (x.origen === 'MAD') throw new Error('You have reached the limit of 5 concurrent runs'); return [v('BOG', 'MAD', 450, 0, '2027-02-20')]; });
  try {
    const txt = await p.evaluate(() => document.body.innerText);
    assert.match(txt, /no se pudo consultar la ida/i);
    assert.doesNotMatch(txt, /no hay vuelos de ida en la fecha pedida/);
    assert.doesNotMatch(txt, /concurrent|limit of|runId/i);
    assert.equal(await p.evaluate(() => document.querySelectorAll('.flight-filtro').length), 0);
  } finally { await b.close(); }
});
