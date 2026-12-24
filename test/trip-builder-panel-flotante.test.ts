// Panel flotante «Tu selección»: el control de plegar/desplegar permanece visible durante TODO el desplazamiento (de la página y del
// propio panel), en escritorio y móvil; no tapa el final de la página; plegado se puede volver a abrir. Chromium real, sin red.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bloqueActividades, agruparBloques } from '../src/services/resultados-estructurados.ts';
const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

const TAMANOS: Array<[string, number, number, boolean]> = [['móvil 360×640', 360, 640, true], ['móvil 414×800', 414, 800, true], ['tableta 768×900', 768, 900, false], ['escritorio 1280×800', 1280, 800, false], ['escritorio 1440×900', 1440, 900, false]];

async function abrir(w: number, h: number, movil: boolean) {
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport: { width: w, height: h }, hasTouch: movil, isMobile: movil });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;');
  await p.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><input id="chatMessage"><div id="results"></div>');
  await p.addScriptTag({ path: path.join(root, 'public/render-datos.js') });
  await p.addScriptTag({ path: path.join(root, 'public/trip-builder.js') });
  const acts = Array.from({ length: 14 }, (_, i) => ({ nombre: `Actividad ${i}`, precio: 10 + i, moneda: 'EUR', esGratis: false, plataforma: 'civitatis', url: `https://www.civitatis.com/es/bruselas/a${i}/`, duracion: '2 h' }));
  const datos = agruparBloques([bloqueActividades({ destino: 'Bruselas', tipos: [], estado: 'ok', mensaje: null, actividades: acts })]);
  await p.evaluate((d: any) => (globalThis as any).MogavelDatos.renderizar(d, document.getElementById('results')), datos);
  await p.waitForSelector('#results .mtb-select');
  // Se eligen todas (el panel acumula) y se alarga la página con un último botón al final.
  const n = await p.locator('#results .mtb-select').count();
  for (let i = 0; i < n; i++) await p.locator('#results .mtb-select').nth(i).click();
  await p.evaluate(() => { const r = document.getElementById('results')!; r.insertAdjacentHTML('beforeend', '<div style="height:600px"></div><button id="ultimo" style="min-height:44px;display:block">Último botón</button>'); });
  return { b, p };
}

for (const [nombre, w, h, movil] of TAMANOS) {
  test(`${nombre}: el control de plegar/desplegar sigue visible tras desplazar la página y el contenido del panel`, { skip: omitir }, async () => {
    const { b, p } = await abrir(w, h, movil);
    try {
      await p.waitForSelector('#mogavel-trip-builder:not([hidden])');
      // Expandido (en móvil empieza plegado).
      if (await p.evaluate(() => document.getElementById('mogavel-trip-builder')!.classList.contains('mtb-collapsed'))) await p.click('#mogavel-trip-builder .mtb-close');
      const medir = () => p.evaluate(() => {
        const panel = document.getElementById('mogavel-trip-builder')!, btn = panel.querySelector('.mtb-close') as HTMLElement;
        const r = btn.getBoundingClientRect(), pr = panel.getBoundingClientRect();
        const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { visible: r.top >= pr.top - 1 && r.bottom <= pr.bottom + 1 && r.top >= 0 && r.bottom <= innerHeight, tocable: el === btn || btn.contains(el), alto: Math.round(r.height), ancho: Math.round(r.width), scrollPanel: panel.scrollTop, desborda: panel.scrollHeight > panel.clientHeight };
      });
      const inicial = await medir();
      assert.equal(inicial.visible && inicial.tocable, true, JSON.stringify(inicial));
      // Se desplaza la página y el interior del panel hasta el final.
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await p.evaluate(() => { const e = document.getElementById('mogavel-trip-builder')!; e.scrollTop = e.scrollHeight; });
      const tras = await medir();
      assert.equal(tras.desborda, true, 'el panel tiene más contenido que alto: hay scroll interno que probar');
      assert.ok(tras.scrollPanel > 0);
      assert.equal(tras.visible && tras.tocable, true, JSON.stringify(tras));
      if (movil) assert.ok(tras.alto >= 40 && tras.ancho >= 40, 'objetivo táctil suficiente: ' + JSON.stringify(tras));
      // Plegar y volver a abrir tras el desplazamiento.
      await p.click('#mogavel-trip-builder .mtb-close');
      assert.equal(await p.evaluate(() => document.getElementById('mogavel-trip-builder')!.classList.contains('mtb-collapsed')), true);
      const plegado = await medir();
      assert.equal(plegado.visible && plegado.tocable, true, 'plegado, el control sigue a la vista: ' + JSON.stringify(plegado));
      await p.click('#mogavel-trip-builder .mtb-close');
      assert.equal(await p.evaluate(() => document.getElementById('mogavel-trip-builder')!.classList.contains('mtb-collapsed')), false);
      await p.waitForTimeout(150); // el espacio reservado se actualiza con el ResizeObserver
      // El panel no deja el último botón inalcanzable: la página reserva su altura y el botón queda por encima del panel.
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const solape = await p.evaluate(() => {
        const u = document.getElementById('ultimo')!.getBoundingClientRect(), pr = document.getElementById('mogavel-trip-builder')!.getBoundingClientRect();
        const horizontal = u.left < pr.right && u.right > pr.left;
        return { tapado: horizontal && u.bottom > pr.top && u.top < pr.bottom, ultimoBottom: Math.round(u.bottom), panelTop: Math.round(pr.top) };
      });
      assert.equal(solape.tapado, false, 'el último botón no queda tapado por el panel: ' + JSON.stringify(solape));
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'sin desbordamiento horizontal');
    } finally { await b.close(); }
  });
}
