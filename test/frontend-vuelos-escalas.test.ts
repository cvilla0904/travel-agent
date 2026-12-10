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

test('filtro por escalas: sobre las opciones recibidas, con recuentos y sin duplicar resultados', { skip: omitir }, async () => {
  const ida = [v('MAD', 'BOG', 500, 0, '2027-02-08'), v('MAD', 'BOG', 420, 1, '2027-02-08'), v('MAD', 'BOG', 380, 2, '2027-02-08')];
  const vuelta = [v('BOG', 'MAD', 450, 0, '2027-02-20'), v('BOG', 'MAD', 400, 1, '2027-02-20'), v('BOG', 'MAD', 350, 2, '2027-02-20')];
  const { b, p } = await pintar(async (x) => (x.origen === 'MAD' ? ida : vuelta));
  try {
    const total = await visibles(p);
    assert.ok(total >= 3);
    assert.deepEqual(await p.evaluate(() => [...document.querySelectorAll('.flight-filtro')].map((x) => x.textContent!.replace(/\s+/g, ' '))).then((a: string[]) => a.map((t) => t.replace(/\(\d+\)/, '').trim())), ['Todos', 'Directos', '1 escala', '2 o más escalas']);
    await p.click('.flight-filtro[data-filtro="0"]');
    const directos = await visibles(p);
    assert.ok(directos > 0 && directos < total);
    assert.equal(await p.evaluate(() => [...document.querySelectorAll('[data-escalas]')].filter((t: any) => !t.hidden).every((t: any) => t.dataset.escalas === '0')), true);
    await p.click('.flight-filtro[data-filtro="2"]');
    assert.equal(await p.evaluate(() => [...document.querySelectorAll('[data-escalas]')].filter((t: any) => !t.hidden).every((t: any) => Number(t.dataset.escalas) >= 2)), true);
    await p.click('.flight-filtro[data-filtro="todos"]');
    assert.equal(await visibles(p), total);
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
