// Fase 4: sin desplazamiento horizontal ni elementos cortados en escritorio, tablet y móvil, con URLs de Booking muy largas.
// Chromium real contra el frontend real; /api/chat y /api/pdf se interceptan (sin OpenAI, sin Apify). Etapas: resultados, «Tu selección»,
// propuesta final + presupuesto + bloque PDF, chat con enlaces largos y tarjeta de PDF con avisos.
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
const LARGA = 'https://www.booking.com/hotel/co/nh-collection-bogota-teleport-royal.es.html?aid=304142&label=' + 'gen173nr-1FCAEoggI46AdIM1gEaK4BiAEBmAEeuAEXyAEM2AEB6AEB-AEMiAIBqAIDuALp'.repeat(9) + '&checkin=2027-03-10&checkout=2027-03-13&group_adults=2&selected_currency=EUR';
const ANCHOS: Array<[number, boolean]> = [[320, true], [360, true], [390, true], [768, false], [1024, false], [1280, false], [1440, false]];

/** Elementos visibles cuyo borde derecho pasa del viewport y que NO están dentro de un contenedor con scroll propio (p. ej. las fichas de ruta). */
const medir = (p: any) => p.evaluate(() => {
  const vw = document.documentElement.clientWidth;
  const conScroll = (e: Element | null) => { for (let n = e?.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if ((o === 'auto' || o === 'scroll' || o === 'hidden') && n.scrollWidth > n.clientWidth) return true; } return false; };
  const fuera: string[] = [];
  document.querySelectorAll('body *').forEach((e: any) => {
    const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    if (r.width <= 0 || r.right <= vw + 1 || cs.visibility === 'hidden' || cs.display === 'none' || e.closest('[hidden]') || conScroll(e)) return;
    if (cs.position === 'fixed' && r.left >= vw) return;
    fuera.push(`${e.tagName.toLowerCase()}.${String(e.className).slice(0, 30)} right=${Math.round(r.right)}`);
  });
  const urlVisible = [...document.querySelectorAll('a')].filter((a: any) => a.offsetParent && /https?:\/\//.test(a.textContent || '')).map((a: any) => a.textContent.slice(0, 50));
  return { vw, scrollW: document.documentElement.scrollWidth, bodyW: document.body.scrollWidth, fuera: fuera.slice(0, 6), urlVisible };
});

async function sesion(ancho: number, movil: boolean, soloTexto = false) {
  const inicial: any = await respuestaInicial();
  for (const bl of inicial.hoteles) for (const o of bl.opciones) { o.enlace = LARGA; for (const of of o.ofertas) of.enlace = LARGA; }
  for (const bl of inicial.actividades) for (const o of bl.opciones) o.enlace = LARGA.replace('booking.com', 'civitatis.com');
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport: { width: ancho, height: 900 }, isMobile: movil, hasTouch: movil, acceptDownloads: true });
  const p = await ctx.newPage(); await p.addInitScript('window.__name = (f) => f;');
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  const texto = 'Ruta lista. Reserva aquí: ' + LARGA + ' o en [' + LARGA + '](' + LARGA + ').\n\n- Hotel NH: [' + LARGA + '](' + LARGA + ')';
  await p.route('**/api/chat', (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(soloTexto ? { response: texto } : { response: 'Ruta lista.', resultados: inicial }) }));
  await p.route('**/api/pdf', (r: any) => r.fulfill({ status: 200, headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="x.pdf"', 'X-Mogavel-Resumen': encodeURIComponent(JSON.stringify({ pendientes: [{ tipo: 'alojamiento', nombre: 'Cartagena · ' + 'Hotel con un nombre larguísimo '.repeat(4), motivo: 'El precio publicado era para otras fechas (' + LARGA.slice(0, 120) + ').' }], noVerificados: [], excluidos: [], avisos: [], total: { moneda: 'EUR', valor: 2814 } })), 'Access-Control-Expose-Headers': 'X-Mogavel-Resumen' }, body: Buffer.from('%PDF-1.4 prueba') }));
  await p.goto(base + '/');
  await p.fill('#ideaViaje', 'Quiero recorrer Colombia del 10 al 23 de marzo de 2027 para 2 personas');
  await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
  await p.waitForSelector(soloTexto ? '#conversacion .conv-agente' : '#conversacion .rsb-card');
  return { p, cerrar: async () => { await b.close(); cerrar(); } };
}
const sinDesborde = (m: any, etapa: string, w: number) => {
  assert.ok(m.scrollW <= m.vw, `${w}px · ${etapa}: la página se desplaza horizontalmente (scrollWidth ${m.scrollW} > ${m.vw}); fuera: ${m.fuera.join(' | ')}`);
  assert.deepEqual(m.fuera, [], `${w}px · ${etapa}: elementos fuera del ancho visible`);
  assert.deepEqual(m.urlVisible, [], `${w}px · ${etapa}: una URL se muestra como texto de enlace`);
};

for (const [w, movil] of ANCHOS) {
  test(`${movil ? 'móvil' : 'escritorio/tablet'} ${w}px · resultados, «Tu selección», propuesta, presupuesto y bloque PDF sin desplazamiento horizontal (URLs largas de Booking)`, { skip: omitir }, async () => {
    const { p, cerrar } = await sesion(w, movil);
    try {
      sinDesborde(await medir(p), 'resultados', w);
      for (const t of ['vuelos', 'hoteles', 'actividades']) { await p.click('#tab-' + t); sinDesborde(await medir(p), 'pestaña ' + t, w); }
      await p.click('#tab-vuelos'); await p.click('#panel-vuelos .flight-card .mtb-select >> nth=0');
      await p.click('#tab-hoteles'); await p.click('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select >> nth=0');
      await p.click('#tab-actividades'); await p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=0');
      sinDesborde(await medir(p), 'panel «Tu selección» (plegado o abierto)', w);
      if (await p.locator('#mogavel-trip-builder.mtb-collapsed').count()) await p.click('#mogavel-trip-builder .mtb-close');
      sinDesborde(await medir(p), 'panel «Tu selección» abierto', w);
      await p.click('#mogavel-trip-builder .mtb-continue');
      await p.waitForSelector('#conversacion .conv-propuesta .mpdf');
      assert.equal(await p.locator('#mogavel-trip-builder.mtb-collapsed').count(), 1, 'el panel flotante se pliega al pasar a la propuesta (no tapa presupuesto ni bloque PDF)');
      sinDesborde(await medir(p), 'propuesta final con presupuesto y bloque PDF', w);
      await p.evaluate(() => { const f = JSON.parse(sessionStorage.getItem('mogavel:search:v1')!); f.formulario = { ...f.formulario, ida: '2027-03-10', vuelta: '2027-03-23', viajeros: '2', origen: 'Madrid' }; sessionStorage.setItem('mogavel:search:v1', JSON.stringify(f)); });
      await p.click('.mpdf-btn'); await p.waitForSelector('.conv-propuesta a.mpdf-descarga');
      sinDesborde(await medir(p), 'tarjeta de PDF con pendientes y avisos largos', w);
      // El botón y el enlace caben y se pueden pulsar (no quedan fuera de la pantalla ni tapados por el panel).
      const caja = await p.locator('.conv-propuesta .mpdf-btn').boundingBox();
      assert.ok(caja && caja.x >= 0 && caja.x + caja.width <= w + 1, 'el botón «Descargar mi viaje en PDF» cabe en pantalla');
    } finally { await cerrar(); }
  });
}

for (const [w, movil] of [[320, true], [390, true], [768, false], [1280, false]] as Array<[number, boolean]>) {
  test(`${w}px · chat con texto del modelo que trae URLs enormes (como texto, entre corchetes o como etiqueta): se muestra el proveedor, no la URL, y no hay desplazamiento`, { skip: omitir }, async () => {
    const { p, cerrar } = await sesion(w, movil, true);
    try {
      const m = await medir(p); sinDesborde(m, 'chat con URLs largas', w);
      const enlaces = await p.evaluate(() => [...document.querySelectorAll('#conversacion a')].map((a: any) => ({ t: a.textContent.trim(), h: a.getAttribute('href') })));
      assert.ok(enlaces.length >= 2 && enlaces.every((e: any) => /^https:\/\/www\.booking\.com\/.+checkin=2027-03-10/.test(e.h)), 'los enlaces siguen funcionando con su URL completa');
      assert.ok(enlaces.every((e: any) => /Booking|enlace|oferta/i.test(e.t) && e.t.length < 40), 'etiqueta descriptiva: ' + JSON.stringify(enlaces.map((e: any) => e.t)));
    } finally { await cerrar(); }
  });
}
