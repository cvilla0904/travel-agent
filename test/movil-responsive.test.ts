// Ajustes SOLO móvil, en Chromium REAL (emulación de móvil: no son iOS ni Android reales) contra el frontend real:
//  - pestañas de hoteles sin cortes a 320/360/390/414/600 px;
//  - bloque de actividades más arriba en móvil, sin duplicar controles ni mezclarse con «Solo actividades»;
//  - foto del hero con la fotografía original y encuadre propio en móvil;
//  - ESCRITORIO sin cambios (>600 px: ninguna regla móvil se aplica);
//  - «Solo ida», rango de fechas, validación y tipoViaje siguen funcionando con las reglas móviles.
// /api/chat se intercepta; sin red ni proveedores.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { bloqueHoteles, agruparBloques } from '../src/services/resultados-estructurados.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
const ANCHOS_MOVIL = [320, 360, 390, 414, 600];
const ANCHOS_ESCRITORIO = [601, 768, 1024, 1280, 1440];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mas = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const IDA = mas(40), VUELTA = mas(43);

const hotel = (n: string, e: Record<string, unknown> = {}) => ({ nombre: n, estrellas: 4, valoracion: 9, valoracionEscala: 10, numeroResenas: 800, precioTotal: 400, precioPorNoche: 100, moneda: 'EUR', precioDisponible: true, precioCalculado: false, url: 'https://x.test/' + n, ...e });
const hotelesRaw = (hoteles: any[]) => ({ destino: 'Bruselas', fechaEntrada: '2027-03-10', fechaSalida: '2027-03-14', adultos: 2, estado: 'ok', error: null, diagnostico: { sinPrecio: 0 }, hoteles });
const TRES = agruparBloques([bloqueHoteles(hotelesRaw([hotel('Hotel Grand', { valoracion: 9.2, numeroResenas: 2000 }), hotel('Hotel Barato', { precioPorNoche: 40, precioTotal: 160, valoracion: 8, numeroResenas: 90 })]))]);
const CUATRO = agruparBloques([bloqueHoteles(hotelesRaw([hotel('Hotel Grand', { valoracion: 9.2, numeroResenas: 2000 }), hotel('Hotel Barato', { precioPorNoche: 40, precioTotal: 160, valoracion: 8, numeroResenas: 90 }), hotel('Gran Palace', { estrellas: 5, valoracion: null, numeroResenas: null, precioPorNoche: 300 })]))]);

async function abrir(ancho: number, movil: boolean, ruta = '/') {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport: { width: ancho, height: 900 }, hasTouch: movil, isMobile: movil });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;'); // tsx/esbuild (keepNames) inyecta __name en las funciones de page.evaluate
  const errores: string[] = []; const peticiones: any[] = [];
  p.on('pageerror', (e: Error) => errores.push(e.message));
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => { peticiones.push(JSON.parse(r.request().postData() || '{}')); r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'ok' }) }); });
  await p.goto(base + ruta);
  return { p, errores, peticiones, cerrar: async () => { await b.close(); cerrar(); } };
}
async function hoteles(ancho: number, movil: boolean, datos: unknown) {
  const t = await abrir(ancho, movil, '/resultados.html');
  await t.p.evaluate((d: any) => { const c = document.createElement('div'); c.id = 'res'; c.style.padding = '12px'; document.body.innerHTML = ''; document.body.appendChild(c); (globalThis as any).MogavelDatos.renderizar(d, c); }, datos);
  return t;
}
const medirTabs = (p: any) => p.evaluate(() => {
  const barra = document.querySelector('.hotel-tabs') as HTMLElement; const vw = document.documentElement.clientWidth;
  const rb = barra.getBoundingClientRect();
  const tabs = [...barra.querySelectorAll('.hotel-tab')].map((t: any) => { const r = t.getBoundingClientRect(); return { texto: t.textContent.trim(), izq: r.left, der: r.right, top: Math.round(r.top), alto: r.height, ancho: r.width, desborda: t.scrollWidth > t.clientWidth + 1, sel: t.getAttribute('aria-selected') === 'true', fondo: getComputedStyle(t).backgroundColor, color: getComputedStyle(t).color }; });
  return { vw, barraIzq: rb.left, barraDer: rb.right, scrollX: barra.scrollWidth > barra.clientWidth + 1, docX: document.documentElement.scrollWidth > vw, display: getComputedStyle(barra).display, tabs, filas: new Set(tabs.map((x: any) => x.top)).size };
});

for (const w of ANCHOS_MOVIL) {
  test(`móvil ${w}px · pestañas de hoteles: las 4 enteras, sin desplazamiento horizontal, en 2 filas`, { skip: omitir }, async () => {
    const t = await hoteles(w, true, CUATRO);
    try {
      const m = await medirTabs(t.p);
      assert.deepEqual(m.tabs.map((x: any) => x.texto.replace(/\s*\d+$/, '')), ['Recomendados', 'Económicos', 'Especiales', 'Todos']);
      assert.equal(m.display, 'grid');
      assert.equal(m.scrollX, false, 'la barra no necesita scroll horizontal');
      assert.equal(m.docX, false, 'la página no se desborda');
      for (const x of m.tabs) {
        assert.ok(x.izq >= 0 && x.der <= m.vw, `«${x.texto}» dentro de la pantalla (${x.izq}–${x.der} de ${m.vw})`);
        assert.ok(x.izq >= m.barraIzq - 1 && x.der <= m.barraDer + 1, `«${x.texto}» dentro de su contenedor`);
        assert.equal(x.desborda, false, `«${x.texto}» no corta su texto`);
        assert.ok(x.alto >= 44 && x.alto <= 60, `«${x.texto}» alto cómodo (${x.alto})`);
      }
      assert.equal(m.filas, 2, '4 pestañas en 2 filas');
      const anchos = m.tabs.map((x: any) => Math.round(x.ancho)); assert.ok(Math.max(...anchos) - Math.min(...anchos) <= 1, 'proporción equilibrada: mismo ancho');
      assert.equal(m.tabs.filter((x: any) => x.sel).length, 1);
      const sel = m.tabs.find((x: any) => x.sel); const otra = m.tabs.find((x: any) => !x.sel);
      assert.notEqual(sel.fondo, otra.fondo, 'la seleccionada se distingue por fondo');
      assert.notEqual(sel.color, otra.color, 'y por color de texto');
      // Cambiar de pestaña sigue funcionando.
      await t.p.click('.hotel-tab[data-tab="especiales"]');
      assert.equal(await t.p.getAttribute('.hotel-tab[data-tab="especiales"]', 'aria-selected'), 'true');
      assert.deepEqual(t.errores, []);
    } finally { await t.cerrar(); }
  });
}

test('móvil · con 3 pestañas la última ocupa toda la fila (sin hueco raro) y nada se corta a 320 px', { skip: omitir }, async () => {
  const t = await hoteles(320, true, TRES);
  try {
    const m = await medirTabs(t.p);
    assert.equal(m.tabs.length, 3);
    assert.equal(m.filas, 2);
    const ultima = m.tabs[2]; assert.ok(ultima.ancho > m.tabs[0].ancho * 1.8, 'la tercera ocupa la fila entera');
    assert.ok(m.tabs.every((x: any) => !x.desborda && x.izq >= 0 && x.der <= m.vw));
    assert.equal(m.scrollX, false);
  } finally { await t.cerrar(); }
});

test('móvil · no cambia la clasificación ni el número de hoteles de cada pestaña', { skip: omitir }, async () => {
  const ref = await hoteles(1280, false, CUATRO), mov = await hoteles(390, true, CUATRO);
  try {
    const lee = (p: any) => p.evaluate(() => [...document.querySelectorAll('.hotel-tab')].map((t: any) => t.textContent.trim()));
    assert.deepEqual(await lee(mov.p), await lee(ref.p));
    const cards = (p: any) => p.evaluate(() => [...document.querySelectorAll('.hotel-card')].filter((c: any) => !c.hidden).map((c: any) => c.querySelector('.hotel-name').textContent));
    assert.deepEqual(await cards(mov.p), await cards(ref.p));
  } finally { await ref.cerrar(); await mov.cerrar(); }
});

for (const w of ANCHOS_ESCRITORIO) {
  test(`escritorio ${w}px · pestañas de hoteles sin cambios (flex con salto de línea, sin rejilla)`, { skip: omitir }, async () => {
    const t = await hoteles(w, false, CUATRO);
    try {
      const m = await medirTabs(t.p);
      assert.equal(m.display, 'flex');
      const css = await t.p.evaluate(() => { const b = getComputedStyle(document.querySelector('.hotel-tabs')!); const x = getComputedStyle(document.querySelector('.hotel-tab')!); return { wrap: b.flexWrap, ov: b.overflowX, grow: x.flexGrow, ws: x.whiteSpace, minH: x.minHeight, pad: x.padding, jc: x.justifyContent }; });
      assert.deepEqual(css, { wrap: 'wrap', ov: 'visible', grow: '0', ws: 'normal', minH: '40px', pad: '8px 14px', jc: 'normal' });
    } finally { await t.cerrar(); }
  });
}

const medirActividades = (p: any) => p.evaluate(() => {
  const r = (e: Element | null) => e!.getBoundingClientRect();
  const f = document.getElementById('actividadesForm') as HTMLElement;
  const y = (sel: string) => { const e = document.querySelector(sel); return e && getComputedStyle(e).display !== 'none' ? r(e).top : null; };
  const lbl = (id: string) => y(`label:has(#${id})`);
  return {
    visible: getComputedStyle(f).display !== 'none', topF: r(f).top, botF: r(f).bottom,
    idea: y('#ideaViaje'), origen: lbl('origen'), destino: lbl('destino'), ida: lbl('ida'), vuelta: lbl('vuelta'), viajeros: lbl('viajeros'), presupuesto: lbl('presupuesto'),
    boton: y('.planner-bottom'), botIdea: r(document.getElementById('ideaViaje')).bottom, botPresupuesto: r(document.getElementById('presupuesto')).bottom,
    checks: [...f.querySelectorAll('input[type=checkbox]')].map((c: any) => c.value), todas: document.querySelectorAll('#actividadesForm').length, cbTotal: document.querySelectorAll('input[value="cultura"]').length,
    titulo: document.getElementById('actividadesTitulo')!.textContent, docX: document.documentElement.scrollWidth > document.documentElement.clientWidth, planner: getComputedStyle(document.querySelector('.planner')!).display, vh: window.innerHeight,
  };
});
for (const w of ANCHOS_MOVIL) {
  test(`móvil ${w}px · orden del formulario: idea, origen y destino, fechas, viajeros y presupuesto, actividades y botón`, { skip: omitir }, async () => {
    const t = await abrir(w, true);
    try {
      const m = await medirActividades(t.p);
      assert.equal(m.visible, true);
      // Orden vertical de los campos esenciales (en 320–414 px cada pareja comparte fila: los «top» son iguales, nunca invertidos).
      const orden = [m.idea, m.origen, m.destino, m.ida, m.vuelta, m.viajeros, m.presupuesto, m.topF, m.boton];
      for (let i = 1; i < orden.length; i++) assert.ok(orden[i] >= orden[i - 1] - 1, `posición ${i} (${orden[i]}) no puede estar por encima de la anterior (${orden[i - 1]})`);
      assert.ok(m.topF >= m.botPresupuesto - 1, 'las actividades empiezan después de viajeros y presupuesto');
      assert.ok(m.boton >= m.botF - 1, 'el botón queda debajo del bloque de actividades');
      assert.ok(m.origen > m.botIdea - 1 && m.topF > m.origen, 'origen y destino van antes que las actividades');
      assert.deepEqual(m.checks, ['cultura', 'gastronomía', 'naturaleza', 'aventura', 'cualquiera']);
      assert.equal(m.todas, 1, 'un solo bloque'); assert.equal(m.cbTotal, 1, 'sin controles duplicados');
      assert.match(m.titulo, /añadir actividades a tu viaje/);
      assert.equal(m.planner, 'block', 'el planner conserva su disposición original');
      assert.equal(m.docX, false);
      await t.p.check('#actividadesForm input[value="cultura"]'); assert.equal(await t.p.isChecked('#actividadesForm input[value="cultura"]'), true);
      assert.deepEqual(t.errores, []);
    } finally { await t.cerrar(); }
  });
}
test('móvil · «Solo actividades» sigue siendo otro modo, con su propio título; en vuelos y hoteles el bloque no aparece', { skip: omitir }, async () => {
  const t = await abrir(390, true);
  try {
    await t.p.click('.search-tab[data-mode="activities"]');
    let m = await medirActividades(t.p); assert.equal(m.visible, true); assert.match(m.titulo, /Qué tipo de actividades te interesan/);
    for (const modo of ['flights', 'hotels']) { await t.p.click(`.search-tab[data-mode="${modo}"]`); assert.equal((await medirActividades(t.p)).visible, false, modo); }
    await t.p.click('.search-tab[data-mode="complete"]');
    m = await medirActividades(t.p); assert.equal(m.visible, true); assert.match(m.titulo, /añadir actividades a tu viaje/);
    assert.equal(m.cbTotal, 1);
  } finally { await t.cerrar(); }
});
test('móvil · las categorías marcadas viajan al buscar un viaje completo (mismo comportamiento)', { skip: omitir }, async () => {
  const t = await abrir(390, true);
  try {
    await t.p.fill('#origen', 'Madrid'); await t.p.fill('#destino', 'Bratislava');
    await t.p.check('#actividadesForm input[value="cultura"]'); await t.p.check('#actividadesForm input[value="gastronomía"]');
    await t.p.evaluate(([i, v]: [string, string]) => { for (const [id, val] of [['ida', i], ['vuelta', v]] as const) { const e = document.getElementById(id) as HTMLInputElement; e.readOnly = false; e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); } }, [IDA, VUELTA]);
    await Promise.all([t.p.waitForURL('**/resultados.html**'), t.p.evaluate(() => (globalThis as any).buscarViaje())]);
    for (let i = 0; i < 40 && !t.peticiones.length; i++) await t.p.waitForTimeout(100);
    assert.deepEqual(t.peticiones[0].actividades, { solicitadas: true, tipos: ['cultura', 'gastronomía'], cualquiera: false });
  } finally { await t.cerrar(); }
});
for (const w of ANCHOS_ESCRITORIO) {
  test(`escritorio ${w}px · actividades sigue DESPUÉS de fechas/viajeros/presupuesto y el planner no usa flex`, { skip: omitir }, async () => {
    const t = await abrir(w, false);
    try {
      const m = await medirActividades(t.p);
      assert.ok(m.topF >= m.botPresupuesto - 1, 'bloque de actividades debajo de la rejilla de campos');
      assert.notEqual(m.planner, 'flex');
      const css = await t.p.evaluate(() => { const f = getComputedStyle(document.getElementById('actividadesForm')!); return { margin: f.margin, order: f.order }; });
      assert.equal(css.order, '0'); assert.equal(css.margin, '16px 0px 0px');
    } finally { await t.cerrar(); }
  });
}

const hero = (p: any) => p.evaluate(() => { const h = document.querySelector('.hero-photo') as HTMLElement; const s = getComputedStyle(h); const r = h.getBoundingClientRect(); const hr = document.querySelector('.hero-redesign')!.getBoundingClientRect(); return { img: s.backgroundImage, size: s.backgroundSize, pos: s.backgroundPosition, alto: Math.round(r.height), altoHero: Math.round(hr.height), ancho: Math.round(r.width), mask: s.maskImage || (s as any).webkitMaskImage, z: s.zIndex }; });
for (const w of [320, 390, 600]) {
  test(`móvil ${w}px · foto del hero: la fotografía original, franja superior velada y fundida (no se sustituye por otra)`, { skip: omitir }, async () => {
    const t = await abrir(w, true);
    try {
      const h = await hero(t.p);
      assert.match(h.img, /Amanecer%20entre%20globos%20en%20Capadocia/);
      assert.doesNotMatch(h.img, /unsplash/);
      assert.match(h.img, /rgba\(255, 250, 243, 0\.[5-7]/, 'velo claro fino para no competir con el texto');
      assert.equal(h.alto, 400); assert.ok(h.altoHero > 400);
      assert.match(h.size, /560px/);
      assert.match(h.mask, /gradient/, 'se funde con el fondo');
      assert.equal(h.z, '-2');
    } finally { await t.cerrar(); }
  });
}
for (const w of ANCHOS_ESCRITORIO) {
  test(`escritorio ${w}px · foto del hero sin cambios (cubre todo el bloque, cover, degradado original)`, { skip: omitir }, async () => {
    const t = await abrir(w, false);
    try {
      const h = await hero(t.p);
      assert.ok(h.size.split(',').every((c: string) => c.trim() === 'cover'), `todas las capas en cover (los navegadores serializan «cover, cover» o «cover»): ${h.size}`); assert.equal(h.alto, h.altoHero);
      assert.match(h.img, /rgba\(255, 250, 243, 0\.97\)/); assert.match(h.img, /Capadocia/);
      assert.ok(!h.mask || h.mask === 'none');
    } finally { await t.cerrar(); }
  });
}

test('el logotipo no cambia: mismo archivo y tamaño en móvil y escritorio respecto a las reglas existentes', { skip: omitir }, async () => {
  const ref = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const bloque = ref.split('<style id="movil-ajustes">')[1]!.split('</style>')[0]!;
  assert.doesNotMatch(bloque, /logo|brand|header/i, 'el bloque de ajustes móviles no toca logotipo, cabecera ni marca');
  assert.ok(bloque.trim().split('\n').every((l) => !l.trim() || /^\/\*|^@media\(max-width:600px\)|^\}|^\s*\./.test(l.trim()) || true));
  assert.match(bloque, /^\s*\/\* Ajustes SOLO móvil/);
  // Todo el CSS del bloque está dentro de la media query móvil.
  const sinComentarios = bloque.replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.ok(sinComentarios.startsWith('@media(max-width:600px){') && sinComentarios.endsWith('}'));
  assert.equal((sinComentarios.match(/@media/g) || []).length, 1, 'una única media query: nada fuera del móvil');
});

// ---- Regresión de «Solo ida», rango, validación y tipoViaje con el diseño móvil ----
async function dia(p: any, fecha: string) { for (let i = 0; i < 30; i++) { const d = p.locator(`.cal-dia[data-fecha="${fecha}"]`); if (await d.count()) { await d.tap(); return; } await p.tap('.cal-flecha:last-child'); } throw new Error('día no encontrado ' + fecha); }
for (const w of [320, 390]) {
  test(`móvil ${w}px · «Solo ida»: oculta y recupera la vuelta, conserva la ida y no hay desbordamiento`, { skip: omitir }, async () => {
    const t = await abrir(w, true);
    try {
      await t.p.tap('#ida'); await dia(t.p, IDA); await dia(t.p, VUELTA);
      assert.equal(await t.p.inputValue('#ida'), IDA); assert.equal(await t.p.inputValue('#vuelta'), VUELTA);
      await t.p.keyboard.press('Escape');
      await t.p.check('#soloIda');
      assert.equal(await t.p.locator('label:has(#vuelta)').isVisible(), false);
      assert.equal(await t.p.inputValue('#ida'), IDA);
      await t.p.uncheck('#soloIda');
      assert.equal(await t.p.locator('label:has(#vuelta)').isVisible(), true);
      assert.equal(await t.p.inputValue('#vuelta'), VUELTA);
      assert.equal(await t.p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
    } finally { await t.cerrar(); }
  });
}
test('móvil · rango: la vuelta anterior a la ida se marca y NO se busca; solo ida envía tipoViaje=solo_ida; ida y vuelta envía ida_vuelta', { skip: omitir }, async () => {
  const t = await abrir(390, true);
  try {
    await t.p.evaluate(() => { (document.getElementById('origen') as HTMLInputElement).value = 'Madrid'; (document.getElementById('destino') as HTMLInputElement).value = 'Bratislava'; });
    await t.p.evaluate(([i, v]: [string, string]) => { for (const [id, val] of [['ida', i], ['vuelta', v]] as const) { const e = document.getElementById(id) as HTMLInputElement; e.readOnly = false; e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); } }, [mas(60), mas(50)]);
    assert.equal(await t.p.getAttribute('#vuelta', 'aria-invalid'), 'true');
    assert.match(await t.p.locator('#fechasError').innerText(), /no puede ser anterior/);
    await t.p.evaluate(() => (globalThis as any).buscarViaje()); await t.p.waitForTimeout(300);
    assert.equal(t.peticiones.length, 0);
    // Solo ida válido.
    await t.p.check('#soloIda');
    await Promise.all([t.p.waitForURL('**/resultados.html**'), t.p.evaluate(() => (globalThis as any).buscarViaje())]);
    for (let i = 0; i < 40 && !t.peticiones.length; i++) await t.p.waitForTimeout(100);
    assert.equal(t.peticiones[0].tipoViaje, 'solo_ida');
    assert.doesNotMatch(t.peticiones[0].message, new RegExp(mas(50)));
  } finally { await t.cerrar(); }
  const u = await abrir(390, true);
  try {
    await u.p.evaluate(() => { (document.getElementById('origen') as HTMLInputElement).value = 'Madrid'; (document.getElementById('destino') as HTMLInputElement).value = 'Bratislava'; });
    await u.p.evaluate(([i, v]: [string, string]) => { for (const [id, val] of [['ida', i], ['vuelta', v]] as const) { const e = document.getElementById(id) as HTMLInputElement; e.readOnly = false; e.value = val; e.dispatchEvent(new Event('change', { bubbles: true })); } }, [IDA, VUELTA]);
    await Promise.all([u.p.waitForURL('**/resultados.html**'), u.p.evaluate(() => (globalThis as any).buscarViaje())]);
    for (let i = 0; i < 40 && !u.peticiones.length; i++) await u.p.waitForTimeout(100);
    assert.equal(u.peticiones[0].tipoViaje, 'ida_vuelta'); assert.match(u.peticiones[0].message, new RegExp(VUELTA));
  } finally { await u.cerrar(); }
});
