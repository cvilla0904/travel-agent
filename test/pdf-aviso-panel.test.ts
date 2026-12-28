// Aviso visual del PDF dentro del panel «Tu selección» (Chromium real, API simulada, sin red ni créditos).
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
const PDF = Buffer.from('%PDF-1.4\n%simulado\n');
const FECHAS = { ida: '2027-03-10', vuelta: '2027-03-23', viajeros: '2', origen: 'Madrid' };

async function entorno(viewport: { width: number; height: number }) {
  const inicial = await respuestaInicial();
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport, acceptDownloads: true });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;');
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'Ruta lista.', resultados: inicial }) }));
  const pdf = { llamadas: 0 };
  await p.route('**/api/pdf', (r: any) => { pdf.llamadas++; r.fulfill({ status: 200, contentType: 'application/pdf', body: PDF }); });
  const fijar = (f: any) => p.evaluate((f2: any) => {
    const d = JSON.parse(sessionStorage.getItem('mogavel:search:v1')!); d.formulario = { ...(d.formulario || {}), ...f2 };
    sessionStorage.setItem('mogavel:search:v1', JSON.stringify(d)); document.dispatchEvent(new CustomEvent('mogavel:fechas'));
  }, f);
  const buscar = async () => {
    await p.goto(base + '/');
    await p.fill('#ideaViaje', 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero del 10 al 23 de marzo de 2027 para 2 personas');
    await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
    await p.waitForSelector('#conversacion .rsb-card');
  };
  const elegir = async () => {
    await p.click('#panel-vuelos .flight-card .mtb-select >> nth=0');
    await p.click('#tab-hoteles'); await p.click('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select >> nth=0');
    await p.click('#tab-actividades'); await p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=0');
  };
  const continuar = async () => { await p.evaluate(() => (document.querySelector('#mogavel-trip-builder .mtb-continue') as HTMLElement).click()); await p.waitForSelector('#conversacion .conv-propuesta'); };
  const aviso = '#mogavel-trip-builder .mtb-pdf';
  const hayAviso = async () => (await p.$(aviso)) !== null && await p.isVisible(aviso);
  const esperar = (ms = 700) => p.waitForTimeout(ms);
  const fin = async () => { await b.close(); await cerrar(); };
  return { p, pdf, fijar, buscar, elegir, continuar, aviso, hayAviso, esperar, fin };
}

test('ESCRITORIO 1280: aparece en el panel con selección + fechas + itinerario; sin PDF ni petición hasta pulsar; sin recordatorio textual', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar();
    await e.fijar(FECHAS);
    await e.esperar();
    assert.equal(await e.hayAviso(), false, 'sin selección no hay aviso');
    await e.elegir(); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'con selección y fechas pero SIN itinerario generado no hay aviso');
    await e.continuar(); await e.esperar();
    assert.equal(await e.hayAviso(), true, 'selección + fechas + itinerario: aparece');
    assert.equal((await e.p.textContent(e.aviso + ' .mtb-pdf-titulo'))?.trim(), 'Tu itinerario completo en PDF');
    assert.match(await e.p.textContent(e.aviso + ' .mtb-pdf-texto') ?? '', /vuelos, alojamientos, actividades y presupuesto/);
    assert.equal((await e.p.textContent(e.aviso + ' .mtb-pdf-btn'))?.trim(), 'Descargar mi viaje en PDF');
    assert.equal(await e.p.locator('.mpdf-recordatorio').count(), 0, 'el recordatorio textual ya no existe');
    assert.equal(await e.p.locator('#mogavel-trip-builder .mtb-pdf').count(), 1, 'una sola tarjeta');
    const caja = await e.p.locator(e.aviso).boundingBox(); const panel = await e.p.locator('#mogavel-trip-builder').boundingBox();
    assert.ok(caja && panel && caja.x >= panel.x - 1 && caja.x + caja.width <= panel.x + panel.width + 1, 'queda dentro del panel');
    assert.equal(e.pdf.llamadas, 0, 'ninguna petición a /api/pdf antes de pulsar');
    // Una sola petición al pulsar.
    const [descarga] = await Promise.all([e.p.waitForEvent('download'), e.p.click(e.aviso + ' .mtb-pdf-btn')]);
    assert.match(descarga.suggestedFilename(), /\.pdf$/);
    assert.equal(e.pdf.llamadas, 1, 'exactamente una petición');
    await e.esperar();
    assert.equal(e.pdf.llamadas, 1, 'sin peticiones adicionales');
  } finally { await e.fin(); }
});

test('ESCRITORIO: no aparece si faltan fechas, selección o itinerario', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar(); await e.elegir(); await e.continuar();
    await e.fijar({ ida: '', vuelta: '' }); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'sin fechas');
    await e.fijar({ ida: FECHAS.ida, vuelta: '' }); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'sin fecha de vuelta');
    await e.fijar(FECHAS); await e.esperar();
    assert.equal(await e.hayAviso(), true, 'con fechas completas aparece');
    await e.p.evaluate(() => (window as any).MogavelTripBuilder.reset()); await e.p.evaluate(() => document.dispatchEvent(new CustomEvent('mogavel:seleccion'))); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'sin selección');
    assert.equal(e.pdf.llamadas, 0);
  } finally { await e.fin(); }
});

test('ESCRITORIO: cierre persistente, reaparece al cambiar selección o fechas y deja de insistir tras dos cierres', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar(); await e.fijar(FECHAS); await e.elegir(); await e.continuar(); await e.esperar();
    assert.equal(await e.hayAviso(), true);
    await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
    assert.equal(await e.hayAviso(), false, 'se cierra');
    await e.p.evaluate(() => document.dispatchEvent(new CustomEvent('mogavel:seleccion'))); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'no vuelve con la misma selección y fechas');
    await e.p.reload(); await e.p.waitForSelector('#conversacion .conv-propuesta'); await e.esperar(900);
    assert.equal(await e.hayAviso(), false, 'el cierre persiste tras recargar la página');
    // Cambia la selección (se quita una actividad): vuelve a aparecer.
    await e.p.evaluate(() => { const b = document.querySelector('#mogavel-trip-builder .mtb-item[data-kind="activity"] .mtb-remove') as HTMLElement; b.click(); });
    await e.esperar(900);
    assert.equal(await e.hayAviso(), true, 'reaparece tras cambiar la selección');
    await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
    // Segundo cierre → ya no reaparece solo (ni al cambiar las fechas).
    await e.fijar({ ida: '2027-03-11', vuelta: '2027-03-24' }); await e.esperar(900);
    assert.equal(await e.hayAviso(), false, 'tras dos cierres no insiste');
    assert.equal(e.pdf.llamadas, 0);
  } finally { await e.fin(); }
});

test('ESCRITORIO: un cambio de fechas (tras un cierre) hace reaparecer el aviso', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar(); await e.fijar(FECHAS); await e.elegir(); await e.continuar(); await e.esperar();
    await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
    await e.fijar({ ida: '2027-03-11', vuelta: '2027-03-24' }); await e.esperar(900);
    assert.equal(await e.hayAviso(), true, 'fechas nuevas → firma nueva → vuelve');
  } finally { await e.fin(); }
});

test('MÓVIL 390: integrado en el panel plegable; marca en el encabezado, tarjeta al desplegar, sin tapar ni desbordar', { skip: omitir }, async () => {
  const e = await entorno({ width: 390, height: 800 });
  try {
    await e.buscar(); await e.fijar(FECHAS); await e.elegir(); await e.continuar(); await e.esperar(900);
    const panel = e.p.locator('#mogavel-trip-builder');
    assert.ok((await panel.getAttribute('class'))?.includes('mtb-collapsed'), 'el panel móvil está plegado');
    assert.equal(await e.p.isVisible(e.aviso), false, 'plegado no ocupa espacio');
    assert.match(await e.p.textContent('#mogavel-trip-builder .mtb-pdf-pill') ?? '', /PDF disponible/);
    assert.equal(await e.p.isVisible('#mogavel-trip-builder .mtb-pdf-pill'), true, 'la marca se ve con el panel plegado');
    await e.p.click('#mogavel-trip-builder .mtb-head');   // desplegar
    await e.esperar(300);
    assert.equal(await e.hayAviso(), true, 'desplegado se ve la tarjeta');
    assert.equal(await e.p.isVisible('#mogavel-trip-builder .mtb-pdf-pill'), false, 'la marca se oculta al desplegar');
    const btn = await e.p.locator(e.aviso + ' .mtb-pdf-btn').boundingBox(); const cerrar = await e.p.locator(e.aviso + ' .mtb-pdf-cerrar').boundingBox();
    assert.ok(btn && btn.height >= 44, 'botón táctil de al menos 44 px');
    assert.ok(cerrar && cerrar.width >= 32 && cerrar.height >= 32, 'cierre pulsable');
    const caja = await e.p.locator(e.aviso).boundingBox();
    assert.ok(caja && caja.x >= 0 && caja.x + caja.width <= 390, 'cabe en 390 px');
    const sinDesborde = await e.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.ok(sinDesborde, 'sin desplazamiento horizontal');
    const pb = await panel.boundingBox(); assert.ok(pb && pb.y + pb.height <= 800 + 1 && pb.y >= 0, 'el panel no se sale de la pantalla');
    // Plegar de nuevo y seguir navegando: la reserva de espacio mantiene accesible el final de la página.
    await e.p.click('#mogavel-trip-builder .mtb-head'); await e.esperar(300);
    assert.equal(await e.p.isVisible(e.aviso), false);
    assert.equal(e.pdf.llamadas, 0, 'ninguna petición al servidor sin pulsar');
    await e.p.click('#mogavel-trip-builder .mtb-head'); await e.esperar(300);
    const [descarga] = await Promise.all([e.p.waitForEvent('download'), e.p.click(e.aviso + ' .mtb-pdf-btn')]);
    assert.match(descarga.suggestedFilename(), /\.pdf$/);
    assert.equal(e.pdf.llamadas, 1);
  } finally { await e.fin(); }
});

test('el aviso no genera PDF por sí mismo y reutiliza generarEn (código)', () => {
  const js = fs.readFileSync(path.join(root, 'public/pdf-viaje.js'), 'utf8');
  const trozo = js.slice(js.indexOf('function decidirAviso'), js.indexOf('function reiniciarAviso'));
  assert.match(trozo, /await generarEn\(salida, \{ descargar: true \}\)/);
  const decide = js.slice(js.indexOf('function decidirAviso'), js.indexOf('function quitarAviso'));
  assert.doesNotMatch(decide, /fetch\(|generar\(|generarEn\(/, 'decidir si se muestra no llama al servidor');
  assert.doesNotMatch(js, /RECORDATORIO_TEXTO|mpdf-recordatorio/, 'sin restos del recordatorio textual');
  const res = fs.readFileSync(path.join(root, 'public/resultados.js'), 'utf8');
  assert.doesNotMatch(res, /MogavelPdf\.recordatorio/);
});
