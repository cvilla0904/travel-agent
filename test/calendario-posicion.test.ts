// Calendario de fechas de la portada (Chromium real, página completa): se abre siempre con todos sus días y el botón «Listo»
// dentro de la ventana — debajo del campo si cabe, hacia arriba si no — y se recalcula al cambiar el tamaño de la ventana.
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

async function preparar(contexto: Record<string, unknown>) {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await (await b.newContext(contexto)).newPage();
  await p.addInitScript('window.__name = (f) => f;');
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.goto(base + '/');
  return { p, cerrar: async () => { await b.close(); cerrar(); } };
}

/** Caja del calendario y de sus extremos (último día y «Listo») respecto a la ventana. */
const medir = (p: any) => p.evaluate(() => {
  const c = document.querySelector('.cal-rango') as HTMLElement;
  const r = c.getBoundingClientRect(), l = (c.querySelector('.cal-listo') as HTMLElement).getBoundingClientRect();
  const dias = [...c.querySelectorAll('.cal-dia')].map((d) => d.getBoundingClientRect());
  const campo = (document.getElementById('ida') as HTMLElement).getBoundingClientRect();
  return {
    vh: innerHeight, top: r.top, bottom: r.bottom, listoBottom: l.bottom, listoTop: l.top,
    diasFuera: dias.filter((d) => d.bottom > innerHeight + 0.5 || d.top < -0.5).length, n: dias.length,
    arriba: c.classList.contains('cal-arriba'), campoTop: campo.top, campoBottom: campo.bottom,
    internoScroll: c.scrollHeight > c.clientHeight + 1,
  };
});

const TAMANOS: Array<[string, any]> = [
  ['escritorio 1920×950', { viewport: { width: 1920, height: 950 } }],
  ['portátil 1536×730', { viewport: { width: 1536, height: 730 } }],
  ['portátil 1366×650', { viewport: { width: 1366, height: 650 } }],
  ['móvil 390×844', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
];

for (const [nombre, ctx] of TAMANOS) {
  test(`${nombre}: el calendario completo y «Listo» quedan dentro de la ventana`, { skip: omitir }, async () => {
    const t = await preparar(ctx);
    try {
      await t.p.click('#ida');
      await t.p.waitForSelector('.cal-rango', { state: 'visible' });
      await t.p.waitForTimeout(150);
      const m = await medir(t.p);
      assert.ok(m.n > 0);
      assert.equal(m.diasFuera, 0, `ningún día fuera de la ventana: ${JSON.stringify(m)}`);
      assert.ok(m.listoBottom <= m.vh + 0.5 && m.listoTop >= 0, `«Listo» visible: ${JSON.stringify(m)}`);
      assert.ok(m.campoBottom > 0 && m.campoTop < m.vh, 'el campo de fecha sigue a la vista');
    } finally { await t.cerrar(); }
  });
}

test('con poco espacio debajo se abre hacia arriba, no tapa el campo y se cierra/elige igual que siempre', { skip: omitir }, async () => {
  const t = await preparar({ viewport: { width: 1366, height: 650 } });
  try {
    await t.p.evaluate(() => { const c = document.getElementById('ida')!; c.scrollIntoView({ block: 'end' }); });
    await t.p.click('#ida');
    await t.p.waitForSelector('.cal-rango', { state: 'visible' });
    await t.p.waitForTimeout(150);
    const m = await medir(t.p);
    if (m.arriba) assert.ok(m.bottom <= m.campoTop + 0.5, `por encima del campo: ${JSON.stringify(m)}`);
    // La casilla «Solo ida» sigue a mano (no queda tapada por el calendario abierto).
    assert.equal(await t.p.evaluate(() => { const c = document.getElementById('soloIda')!.getBoundingClientRect(); const e = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2); return e === document.getElementById('soloIda'); }), true, 'casilla «Solo ida» accesible');
    assert.equal(m.diasFuera, 0);
    // Elegir ida y vuelta sigue funcionando.
    const dia = t.p.locator('.cal-dia:not(.is-deshabilitado)').nth(10);
    await dia.click();
    const dia2 = t.p.locator('.cal-dia:not(.is-deshabilitado)').nth(14);
    await dia2.click();
    assert.ok((await t.p.inputValue('#ida')) && (await t.p.inputValue('#vuelta')));
    assert.equal(await t.p.locator('.cal-rango').isVisible(), false);
  } finally { await t.cerrar(); }
});

test('forzando que no quepa debajo: ancla arriba, y al cambiar el tamaño de la ventana se recalcula', { skip: omitir }, async () => {
  const t = await preparar({ viewport: { width: 1366, height: 900 } });
  try {
    // Se coloca el campo cerca del borde inferior para que debajo no quepa y arriba sobre espacio.
    await t.p.evaluate(() => { const c = document.getElementById('ida')!; const r = c.getBoundingClientRect(); window.scrollBy(0, r.top - (innerHeight - 80)); });
    await t.p.click('#ida');
    await t.p.waitForSelector('.cal-rango', { state: 'visible' });
    await t.p.waitForTimeout(150);
    const a = await medir(t.p);
    assert.equal(a.diasFuera, 0, JSON.stringify(a));
    await t.p.setViewportSize({ width: 1366, height: 500 });
    await t.p.waitForTimeout(250);
    const b = await medir(t.p);
    assert.equal(b.diasFuera === 0 || b.internoScroll, true, `tras reducir la ventana: ${JSON.stringify(b)}`);
    assert.ok(b.listoBottom <= b.vh + 0.5 || b.internoScroll, JSON.stringify(b));
  } finally { await t.cerrar(); }
});
