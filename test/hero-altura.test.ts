// Portada al 100 %: el buscador completo (con el bloque de actividades y «Crear mi viaje») se ve y se puede usar entero.
// Chromium real, sin red externa. Los campos conservan su tamaño: solo se recortan espacios verticales.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

async function abrir(w: number, h: number, movil = false) {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport: { width: w, height: h }, ...(movil ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;'); // tsx/esbuild (keepNames) inyecta __name en las funciones que se pasan a evaluate
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.goto(base + '/'); await p.waitForTimeout(300);
  return { p, cerrar: async () => { await b.close(); cerrar(); } };
}
const medir = (p: any) => p.evaluate(() => {
  const r = (s: string) => (document.querySelector(s) as HTMLElement).getBoundingClientRect();
  const hero = r('.hero-redesign'), planner = r('.hero-redesign .planner'), boton = r('.planner-bottom .primary'), acts = r('#actividadesForm');
  const campos = ['#origen', '#destino', '#ida', '#vuelta', '#viajeros', '#presupuesto', '#soloIda'].map((s) => !!document.querySelector(s));
  return {
    heroBottom: hero.bottom + scrollY, plannerBottom: planner.bottom + scrollY, botonBottom: boton.bottom + scrollY, actsBottom: acts.bottom + scrollY, botonH: boton.height,
    campos, checks: document.querySelectorAll('#actividadesForm input[type=checkbox]').length, inputH: (document.querySelector('#origen') as HTMLElement).getBoundingClientRect().height,
    clip: getComputedStyle(document.querySelector('.hero-redesign')!).overflowY, scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
  };
});

for (const [w, h] of [[1920, 950], [1600, 800], [1440, 900]] as const) {
  test(`escritorio ${w}×${h} (100 %): campos, actividades y «Crear mi viaje» caben en pantalla sin recortes`, { skip: omitir }, async () => {
    const t = await abrir(w, h);
    try {
      const m = await medir(t.p);
      assert.deepEqual(m.campos, [true, true, true, true, true, true, true], 'no se ha quitado ningún campo');
      assert.equal(m.checks, 5, 'las 5 preferencias de actividades siguen');
      assert.ok(m.inputH >= 38, `los campos conservan su tamaño (${m.inputH}px)`);
      assert.ok(m.botonH >= 36, `el botón conserva su tamaño (${m.botonH}px)`);
      assert.ok(m.botonBottom + 12 <= h, `«Crear mi viaje» termina en ${Math.round(m.botonBottom)}px y la ventana mide ${h}px`);
      assert.ok(m.actsBottom <= m.botonBottom);
      assert.ok(m.plannerBottom <= m.heroBottom, 'el hero no recorta el buscador');
      assert.notEqual(m.clip, 'hidden');
    } finally { await t.cerrar(); }
  });
}

for (const [w, h] of [[1366, 650], [1536, 730], [1280, 600]] as const) {
  test(`portátil ${w}×${h}: el buscador no se recorta y se llega a «Crear mi viaje» desplazando la página`, { skip: omitir }, async () => {
    const t = await abrir(w, h);
    try {
      const m = await medir(t.p);
      assert.ok(m.plannerBottom <= m.heroBottom, 'el hero no recorta el buscador');
      await t.p.locator('.planner-bottom .primary').scrollIntoViewIfNeeded();
      const dentro = await t.p.evaluate(() => { const b = (document.querySelector('.planner-bottom .primary') as HTMLElement).getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; });
      assert.equal(dentro, true);
      // El botón es pulsable (nada lo tapa).
      const tapado = await t.p.evaluate(() => { const b = document.querySelector('.planner-bottom .primary') as HTMLElement; const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !(e === b || b.contains(e)); });
      assert.equal(tapado, false);
    } finally { await t.cerrar(); }
  });
}

for (const [w, h] of [[390, 844], [360, 740]] as const) {
  test(`móvil ${w}×${h}: sin recortes ni desbordamiento; actividades y botón alcanzables`, { skip: omitir }, async () => {
    const t = await abrir(w, h, true);
    try {
      const m = await medir(t.p);
      assert.ok(m.plannerBottom <= m.heroBottom, 'el hero no recorta el buscador');
      assert.ok(m.scrollW <= m.clientW + 1, 'sin desbordamiento horizontal');
      assert.deepEqual(m.campos, [true, true, true, true, true, true, true]);
      await t.p.locator('#actividadesForm').scrollIntoViewIfNeeded();
      await t.p.locator('.planner-bottom .primary').scrollIntoViewIfNeeded();
      const ok = await t.p.evaluate(() => { const b = (document.querySelector('.planner-bottom .primary') as HTMLElement).getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; });
      assert.equal(ok, true);
    } finally { await t.cerrar(); }
  });
}
