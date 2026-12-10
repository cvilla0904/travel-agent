// Tarjetas de resumen de búsqueda en la conversación (vuelos, alojamientos, actividades): visuales, sin datos técnicos.
// Chromium real con respuestas SIMULADAS del contrato (sin Apify ni OpenAI).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { respuestaInicial } from './utils/ruta-colombia.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
console.info = () => {};

async function abrir(viewport = { width: 1280, height: 1000 }) {
  const inicial = await respuestaInicial();
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await (await b.newContext({ viewport })).newPage();
  await p.addInitScript('window.__name = (f) => f;'); // tsx/esbuild (keepNames) inyecta __name en las funciones que se pasan a evaluate
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'Aquí tienes tu ruta por Colombia.', resultados: inicial }) }));
  await p.goto(base + '/');
  await p.fill('#ideaViaje', 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero del 10 al 23 de marzo de 2027 para 2 personas');
  await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
  await p.waitForSelector('#conversacion .rsb-card');
  return { p, inicial, cerrar: async () => { await b.close(); cerrar(); } };
}

test('el resumen de la búsqueda se presenta en tarjetas: vuelos, alojamientos y actividades con sus datos, sin tecnicismos', { skip: omitir }, async () => {
  const t = await abrir();
  try {
    const tarjetas = await t.p.evaluate(() => [...document.querySelectorAll('#conversacion .rsb-card')].map((c: any) => ({ tipo: c.dataset.tipo, texto: c.innerText.replace(/\s+/g, ' ') })));
    const tipos = tarjetas.map((c: any) => c.tipo);
    assert.ok(tipos.includes('vuelos') && tipos.includes('hoteles') && tipos.includes('actividades'), `tarjetas: ${tipos}`);
    const vuelos = tarjetas.find((c: any) => c.tipo === 'vuelos')!;
    assert.match(vuelos.texto, /Vuelos/); assert.match(vuelos.texto, /Viajeros\s*2/); assert.match(vuelos.texto, /Fechas/);
    assert.match(vuelos.texto, /Ver vuelos/);
    const hoteles = tarjetas.filter((c: any) => c.tipo === 'hoteles');
    assert.ok(hoteles.length >= 1); assert.match(hoteles[0].texto, /Alojamientos encontrados\s*\d+/);
    const acts = tarjetas.filter((c: any) => c.tipo === 'actividades');
    assert.ok(acts.length >= 1); assert.match(acts[0].texto, /Actividades encontradas\s*\d+/);
    // Nada técnico para el viajero.
    const todo = tarjetas.map((c: any) => c.texto).join(' ');
    assert.doesNotMatch(todo, /runId|datasetId|apify|diagn[oó]stico|actor|\bHTTP\b/i);
  } finally { await t.cerrar(); }
});

test('«Ver …» abre la pestaña correspondiente y la selección del viaje aparece en la tarjeta', { skip: omitir }, async () => {
  const t = await abrir();
  try {
    await t.p.click('#conversacion .rsb-card[data-tipo="hoteles"] .rsb-ver');
    assert.equal(await t.p.getAttribute('#tab-hoteles', 'aria-selected'), 'true');
    await t.p.click('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select >> nth=0');
    await t.p.reload();
    await t.p.waitForSelector('#conversacion .rsb-card');
    const txt = await t.p.evaluate(() => (document.querySelector('#conversacion .rsb-card[data-tipo="hoteles"]') as HTMLElement).innerText);
    assert.match(txt, /Seleccionados/);
  } finally { await t.cerrar(); }
});

test('móvil 390 px: las tarjetas de resumen no desbordan', { skip: omitir }, async () => {
  const t = await abrir({ width: 390, height: 844 });
  try {
    assert.equal(await t.p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
  } finally { await t.cerrar(); }
});
