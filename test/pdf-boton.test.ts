// El navegador envía SOLO qué se eligió (ids) y el contexto del viaje: nunca importes ni totales. Chromium real, API simulada.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { respuestaInicial, RUTA } from './utils/ruta-colombia.ts';
import { indexarResultados } from '../src/services/resultados-verificables.ts';
import { validarInstantanea } from '../src/services/pdf-viaje-validacion.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
console.info = () => {};

test('NAVEGADOR: «Descargar propuesta en PDF» envía ids y contexto, sin importes ni totales, y descarga el PDF recibido', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  try {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
    const p = await ctx.newPage();
    await p.addInitScript('window.__name = (f) => f;');
    await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    await p.route('**/api/chat', (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'Ruta lista.', resultados: inicial }) }));
    let cuerpo = null as any;
    await p.route('**/api/pdf', (r: any) => { cuerpo = JSON.parse(r.request().postData() ?? '{}'); r.fulfill({ status: 200, contentType: 'application/pdf', body: Buffer.from('%PDF-1.4\n%simulado\n') }); });
    await p.goto(base + '/');
    await p.fill('#ideaViaje', 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero del 10 al 23 de marzo de 2027 para 2 personas');
    await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
    await p.waitForSelector('#conversacion .rsb-card');
    await p.click('#panel-vuelos .flight-card .mtb-select >> nth=0');
    await p.click('#tab-hoteles'); await p.click('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select >> nth=0');
    await p.click('#tab-actividades'); await p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=0');
    await p.click('#mogavel-trip-builder .mtb-continue');
    await p.waitForSelector('#conversacion .conv-propuesta .mtr-pdf-btn');
    // Sin fechas en el formulario guardado: el botón lo dice y NO llama al servidor.
    const fijar = (f: any) => p.evaluate((f2: any) => { const d = JSON.parse(sessionStorage.getItem('mogavel:search:v1')!); d.formulario = { ...(d.formulario || {}), ...f2 }; sessionStorage.setItem('mogavel:search:v1', JSON.stringify(d)); }, f);
    await fijar({ ida: '', vuelta: '' });
    await p.click('.mtr-pdf-btn');
    assert.match(await p.textContent('.mtr-pdf-msg') ?? '', /fechas de ida y de vuelta/);
    assert.equal(cuerpo, null);
    // Con fechas: se envía.
    await fijar({ ida: '2027-03-10', vuelta: '2027-03-23', viajeros: '2', origen: 'Madrid' });
    const [descarga] = await Promise.all([p.waitForEvent('download'), p.click('.mtr-pdf-btn')]);
    assert.match(descarga.suggestedFilename(), /\.pdf$/);
    assert.ok(cuerpo, 'se llamó a /api/pdf');
    const cu: any = cuerpo;
    const plano = JSON.stringify(cu);
    assert.ok(!/"price"|"importe"|"total|precioNoche|precioTotal|"value"|presupuesto/i.test(plano), 'el cuerpo no lleva importes ni totales: ' + plano.slice(0, 300));
    assert.equal(cu.viaje.fechaIda, '2027-03-10'); assert.equal(cu.viaje.fechaVuelta, '2027-03-23'); assert.equal(cu.viaje.viajeros, 2); assert.equal(cu.viaje.origen, 'Madrid');
    assert.ok(cu.sessionId); assert.ok(cu.viaje.rutaId, 'lleva el rutaId para validar contra la ruta guardada');
    const kinds = cu.seleccion.map((x: any) => x.kind).sort();
    assert.deepEqual(kinds, ['activity', 'flight', 'hotel']);
    for (const x of cu.seleccion) assert.ok(x.id, 'cada elemento lleva su id de servidor');
    assert.ok(cu.seleccion.find((x: any) => x.kind === 'hotel').offerId, 'el hotel lleva la oferta elegida');
    assert.ok(cu.seleccion.filter((x: any) => x.kind !== 'flight').every((x: any) => /:\d+$/.test(x.tramo)), 'hoteles y actividades llevan su tramo');
    // Extremo a extremo: lo que envía el navegador (ids reales del contrato) se verifica contra el índice del servidor.
    const r = validarInstantanea(cu, { indice: indexarResultados(inicial), ruta: RUTA });
    assert.equal(r.ok, true, (r as any).error);
    const v = (r as any).viaje;
    assert.deepEqual(v.noVerificados, [], 'todo lo elegido en el navegador se reconoce en el servidor');
    assert.ok(v.vuelo && v.hoteles.length === 1 && v.actividades.length === 1);
    assert.ok(v.presupuesto.total, 'hay total con datos validados');
  } finally { await b.close(); cerrar(); }
});
