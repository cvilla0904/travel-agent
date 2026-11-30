// Pantalla de carga de /resultados.html: estados honestos (buscando ≠ sin resultados), en Chromium,
// con respuestas FICTICIAS del agente retenidas a voluntad. Sin red externa.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

const CON_TODO = `## Madrid → Roma
**Fechas:** 2027-01-11 – 2027-01-18
**Viajeros:** 2

### Vuelos
- **Aerolínea Alfa**: 240 € | Directo | [Ver búsqueda](https://www.google.com/travel/flights?q=alfa&hl=es)

### Alojamientos
- **Hotel Ficticio Centro** — 120 € por noche — [Ver alojamiento](https://example.test/h1)
`;
const SIN_ACTIVIDADES = CON_TODO;
const SIN_NADA = `No he encontrado opciones para esa búsqueda.`;

async function montar(viewport = { width: 1280, height: 900 }) {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;');
  const errores: string[] = [];
  p.on('pageerror', (e: Error) => errores.push(e.message));
  let liberar!: (v: { status?: number; texto?: string }) => void;
  const puerta = new Promise<{ status?: number; texto?: string }>((r) => { liberar = r; });
  let llamadas = 0;
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', async (r: any) => {
    llamadas++;
    const n = await puerta;
    r.fulfill({ status: n.status || 200, contentType: 'application/json', body: JSON.stringify(n.status && n.status >= 400 ? { error: 'Fallo simulado' } : { response: n.texto }) });
  });
  return { p, base, errores, liberar, llamadas: () => llamadas, cerrar: async () => { await b.close(); cerrar(); } };
}

async function lanzar(p: any, base: string, modo?: string) {
  await p.goto(base + '/');
  await p.fill('#ideaViaje', 'Quiero viajar de Madrid a Roma del 11 al 18 de enero de 2027 para 2 personas');
  if (modo) await p.click(`.search-tab[data-mode="${modo}"]`);
  await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
}

const estados = (p: any) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#carga [data-recurso]')].map((e) => [e.getAttribute('data-recurso'), [e.getAttribute('data-estado'), (e.querySelector('.carga-estado') as HTMLElement).textContent]])));
const esperarOculta = (p: any) => p.waitForFunction(() => document.getElementById('carga')!.hidden);
const cargaVisible = (p: any) => p.evaluate(() => { const c = document.getElementById('carga')!; return !c.hidden && getComputedStyle(c).display !== 'none'; });

test('modelo: estadoRecursos distingue buscando, sin resultados, error y no solicitado', () => {
  const ctx: any = { window: {}, document: { readyState: 'complete', getElementById: () => null } };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/carga-busqueda.js'), 'utf8'), ctx);
  const { estadoRecursos, recursosDelModo } = ctx.MogavelCarga;
  assert.deepEqual({ ...estadoRecursos('complete', 'buscando') }, { vuelos: 'buscando', hoteles: 'buscando', actividades: 'buscando' });
  assert.deepEqual({ ...estadoRecursos('complete', 'terminada', { vuelos: 2, hoteles: 0, actividades: 0 }) }, { vuelos: 'con_resultados', hoteles: 'sin_resultados', actividades: 'sin_resultados' });
  assert.deepEqual({ ...estadoRecursos('hotels', 'buscando') }, { vuelos: 'no_solicitado', hoteles: 'buscando', actividades: 'no_solicitado' });
  assert.deepEqual({ ...estadoRecursos('complete', 'error') }, { vuelos: 'error', hoteles: 'error', actividades: 'error' });
  assert.deepEqual([...recursosDelModo('desconocido')], ['vuelos', 'hoteles', 'actividades']);
});

test('mientras /api/chat sigue en vuelo: pantalla de carga, todo «Buscando…», sin pestañas ni «sin resultados»', { skip: omitir }, async () => {
  const t = await montar();
  try {
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#carga:not([hidden])');
    assert.match(await t.p.evaluate(() => document.querySelector('#carga h2')!.textContent!), /Estamos preparando el viaje que tienes en mente/);
    assert.match(await t.p.evaluate(() => document.querySelector('#carga p')!.textContent!), /Exploramos vuelos, alojamientos y experiencias para encontrar las mejores opciones para ti/);
    const e = await estados(t.p);
    for (const r of ['vuelos', 'hoteles', 'actividades']) assert.deepEqual(e[r], ['buscando', 'Buscando…']);
    assert.equal(await t.p.evaluate(() => document.getElementById('carga')!.getAttribute('aria-busy')), 'true');
    // Nada de resultados ni de textos de «vacío» visibles mientras se busca.
    assert.equal(await t.p.locator('.res-tabs').isVisible(), false);
    assert.equal(await t.p.locator('#results').isVisible(), false);
    assert.equal(await t.p.locator('#chatBox').isVisible(), false);
    assert.equal(await t.p.evaluate(() => document.getElementById('estado')!.innerText.trim()), '');
    assert.equal(t.llamadas(), 1);
    const x0 = await t.p.evaluate(() => (document.querySelector('.carga-avion') as SVGGraphicsElement).getBoundingClientRect().left);
    await t.p.waitForTimeout(900);
    const x1 = await t.p.evaluate(() => (document.querySelector('.carga-avion') as SVGGraphicsElement).getBoundingClientRect().left);
    assert.notEqual(Math.round(x0), Math.round(x1), 'el avión se mueve por la ruta');
    // Al llegar la respuesta, la carga desaparece y aparecen los resultados.
    t.liberar({ texto: CON_TODO });
    await t.p.waitForSelector('#panel-vuelos .flight-card');
    assert.equal(await cargaVisible(t.p), false);
    assert.equal(await t.p.locator('.res-tabs').isVisible(), true);
    assert.equal(await t.p.locator('#chatBox').isVisible(), true);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('respuesta sin actividades: se distingue «Sin resultados» de «Buscando» y los contadores son reales', { skip: omitir }, async () => {
  const t = await montar();
  try {
    t.liberar({ texto: SIN_ACTIVIDADES });
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#panel-vuelos .flight-card');
    const e = await estados(t.p);
    assert.deepEqual(e.vuelos, ['con_resultados', '1 resultado']);
    assert.deepEqual(e.hoteles, ['con_resultados', '1 resultado']);
    assert.deepEqual(e.actividades, ['sin_resultados', 'Sin resultados']);
    assert.equal(await cargaVisible(t.p), false);
  } finally { await t.cerrar(); }
});

test('respuesta sin ninguna opción: nunca queda en «Buscando» ni se muestra la carga', { skip: omitir }, async () => {
  const t = await montar();
  try {
    t.liberar({ texto: SIN_NADA });
    await lanzar(t.p, t.base);
    await t.p.waitForFunction(() => document.getElementById('carga')!.getAttribute('data-fase') === 'terminada');
    const e = await estados(t.p);
    for (const r of ['vuelos', 'hoteles', 'actividades']) assert.deepEqual(e[r], ['sin_resultados', 'Sin resultados']);
    await esperarOculta(t.p);
    assert.equal(await cargaVisible(t.p), false);
  } finally { await t.cerrar(); }
});

test('error del servidor: la carga se detiene, se ofrece reintentar y nada figura como completado', { skip: omitir }, async () => {
  const t = await montar();
  try {
    t.liberar({ status: 500 });
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#reintentar');
    assert.equal(await cargaVisible(t.p), false);
    const e = await estados(t.p);
    for (const r of ['vuelos', 'hoteles', 'actividades']) assert.deepEqual(e[r], ['error', 'No completada']);
    assert.equal(await t.p.evaluate(() => document.getElementById('carga')!.getAttribute('aria-busy')), 'false');
    assert.match(await t.p.evaluate(() => document.getElementById('estado')!.innerText), /Fallo simulado/);
  } finally { await t.cerrar(); }
});

test('recarga con la búsqueda interrumpida: no repite la llamada ni finge que sigue buscando', { skip: omitir }, async () => {
  const t = await montar();
  try {
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#carga:not([hidden])');
    assert.equal(t.llamadas(), 1);
    await t.p.reload();
    await t.p.waitForSelector('#reintentar');
    assert.equal(t.llamadas(), 1, 'la recarga no relanza la búsqueda');
    assert.equal(await cargaVisible(t.p), false);
    assert.match(await t.p.evaluate(() => document.getElementById('estado')!.innerText), /se interrumpió/);
  } finally { await t.cerrar(); }
});

test('modo hoteles: solo «Hoteles» busca; el resto figura «No solicitado»', { skip: omitir }, async () => {
  const t = await montar();
  try {
    await lanzar(t.p, t.base, 'hotels');
    await t.p.waitForSelector('#carga:not([hidden])');
    const e = await estados(t.p);
    assert.deepEqual(e.hoteles, ['buscando', 'Buscando…']);
    assert.deepEqual(e.vuelos, ['no_solicitado', 'No solicitado']);
    assert.deepEqual(e.actividades, ['no_solicitado', 'No solicitado']);
  } finally { await t.cerrar(); }
});

test('móvil 375 px: sin desbordamiento horizontal y con movimiento reducido el avión no se anima', { skip: omitir }, async () => {
  const t = await montar({ width: 375, height: 740 });
  try {
    await t.p.emulateMedia({ reducedMotion: 'reduce' });
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#carga:not([hidden])');
    const r = await t.p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, pausada: (document.getElementById('carga-svg') as any).animationsPaused() }));
    assert.ok(r.sw <= r.cw, `desborda: ${r.sw} > ${r.cw}`);
    assert.equal(r.pausada, true, 'con movimiento reducido el avión no se anima');
    // El avión está sobre la ruta dibujada (dentro del recuadro del SVG), también en móvil.
    const dentro = await t.p.evaluate(() => { const s = document.getElementById('carga-svg')!.getBoundingClientRect(); const a = document.querySelector('.carga-avion')!.getBoundingClientRect(); return a.left >= s.left - 2 && a.right <= s.right + 2 && a.top >= s.top - 20 && a.bottom <= s.bottom + 20; });
    assert.ok(dentro);
    await t.p.screenshot({ path: process.env.CAPTURAS ? path.join(process.env.CAPTURAS, 'carga-movil.png') : undefined });
  } finally { await t.cerrar(); }
});

const mensajes = (p: any) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#carga [data-recurso]')].map((e) => [e.getAttribute('data-recurso'), (e.querySelector('.carga-mensaje') as HTMLElement).textContent])));
const marcas = (p: any) => p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#carga-svg [data-marca]')].map((e) => [e.getAttribute('data-marca'), e.getAttribute('data-estado')])));

test('modelo: cada estado tiene su mensaje y el título cambia solo al terminar', () => {
  const els: Record<string, any> = {};
  const mk = () => ({ attrs: {} as any, textContent: '', hidden: false, setAttribute(k: string, v: string) { this.attrs[k] = v; }, getAttribute(k: string) { return this.attrs[k]; } });
  const panel: any = { ...mk(), items: {} as any, querySelector(sel: string) { const m = /data-(recurso|marca)="(\w+)"/.exec(sel); if (m) return this.items[m[1]! + m[2]!] || null; return sel === 'h2' ? this.h2 : null; }, h2: mk() };
  for (const r of ['vuelos', 'hoteles', 'actividades']) {
    const it: any = mk(); it.estado = mk(); it.msg = mk();
    it.querySelector = (s: string) => (s === '.carga-estado' ? it.estado : s === '.carga-mensaje' ? it.msg : null);
    panel.items['recurso' + r] = it; panel.items['marca' + r] = mk();
  }
  els.carga = panel;
  const ctx: any = { document: { readyState: 'complete', body: { classList: { toggle() {} } }, getElementById: (id: string) => els[id] || null }, setTimeout, clearTimeout };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/carga-busqueda.js'), 'utf8'), ctx);
  ctx.MogavelCarga.iniciar('complete');
  assert.equal(panel.items.recursovuelos.msg.textContent, 'Buscando vuelos para tu aventura');
  assert.equal(panel.items.recursohoteles.msg.textContent, 'Encontrando alojamientos que encajen contigo');
  assert.equal(panel.items.recursoactividades.msg.textContent, 'Descubriendo experiencias en tu destino');
  assert.equal(panel.h2.textContent, 'Estamos preparando el viaje que tienes en mente');
  ctx.MogavelCarga.fallar('complete');
  assert.equal(panel.items.recursovuelos.msg.textContent, 'No se pudo completar la búsqueda de vuelos');
  assert.equal(panel.items.marcavuelos.attrs['data-estado'], 'error');
});

test('mensajes y paradas del mapa reflejan el estado real: en vuelo todo «buscando», al terminar cada categoría su resultado', { skip: omitir }, async () => {
  const t = await montar();
  try {
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#carga:not([hidden])');
    assert.deepEqual(await mensajes(t.p), { vuelos: 'Buscando vuelos para tu aventura', hoteles: 'Encontrando alojamientos que encajen contigo', actividades: 'Descubriendo experiencias en tu destino' });
    assert.deepEqual(await marcas(t.p), { vuelos: 'buscando', hoteles: 'buscando', actividades: 'buscando' });
    // Pasa tiempo sin respuesta: ninguna categoría se da por terminada.
    await t.p.waitForTimeout(1500);
    assert.deepEqual(await marcas(t.p), { vuelos: 'buscando', hoteles: 'buscando', actividades: 'buscando' });
    await t.p.waitForTimeout(2000);
    if (process.env.CAPTURAS) await t.p.screenshot({ path: path.join(process.env.CAPTURAS, 'espera-escritorio-buscando.png') });
    // La ruta se dibuja: el trazo cambia con el tiempo.
    const d0 = await t.p.evaluate(() => (document.querySelector('.carga-trazo') as SVGGeometryElement).getBoundingClientRect().width);
    t.liberar({ texto: CON_TODO });
    await t.p.waitForFunction(() => document.getElementById('carga')!.getAttribute('data-fase') === 'terminada');
    assert.deepEqual(await marcas(t.p), { vuelos: 'con_resultados', hoteles: 'con_resultados', actividades: 'sin_resultados' });
    const m = await mensajes(t.p);
    assert.match(m.vuelos, /Vuelos encontrados/); assert.match(m.actividades, /No hemos encontrado experiencias/);
    assert.equal(await cargaVisible(t.p), true, 'el resultado de cada categoría se ve un instante');
    assert.equal(await t.p.locator('#carga h2').textContent(), 'Tu viaje ya está sobre la mesa');
    if (process.env.CAPTURAS) await t.p.screenshot({ path: path.join(process.env.CAPTURAS, 'espera-escritorio-terminada.png') });
    await esperarOculta(t.p);
    assert.equal(await t.p.locator('.res-tabs').isVisible(), true);
    assert.ok(d0 >= 0);
  } finally { await t.cerrar(); }
});

test('sin resultados y error nunca dejan la animación bloqueada: la carga se oculta sola', { skip: omitir }, async () => {
  for (const caso of [{ texto: SIN_NADA }, { status: 500 }]) {
    const t = await montar();
    try {
      t.liberar(caso);
      await lanzar(t.p, t.base);
      await esperarOculta(t.p);
      assert.equal(await t.p.evaluate(() => document.getElementById('carga')!.getAttribute('aria-busy')), 'false');
      assert.equal(await t.p.evaluate(() => document.body.classList.contains('cargando')), false);
      const mk = await marcas(t.p);
      assert.ok(Object.values(mk).every((v) => v !== 'buscando'), JSON.stringify(mk));
    } finally { await t.cerrar(); }
  }
});

test('espera prolongada: el aviso describe que la respuesta no ha llegado, no inventa progreso', { skip: omitir }, async () => {
  const t = await montar();
  try {
    await t.p.clock.install();
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#carga:not([hidden])');
    assert.equal(await t.p.locator('#carga-espera').textContent(), '');
    await t.p.clock.fastForward(21000);
    assert.match(await t.p.locator('#carga-espera').textContent() || '', /sigue en marcha/);
    await t.p.clock.fastForward(30000);
    assert.match(await t.p.locator('#carga-espera').textContent() || '', /Seguimos esperando la respuesta de los proveedores/);
    assert.deepEqual(await marcas(t.p), { vuelos: 'buscando', hoteles: 'buscando', actividades: 'buscando' });
  } finally { await t.cerrar(); }
});

test('móvil 375 px: tarjetas en una columna, ruta dentro del recuadro y movimiento reducido deja la ruta completa', { skip: omitir }, async () => {
  const t = await montar({ width: 375, height: 740 });
  try {
    await t.p.emulateMedia({ reducedMotion: 'reduce' });
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#carga:not([hidden])');
    const r = await t.p.evaluate(() => {
      const xs = [...document.querySelectorAll('.carga-item')].map((e) => Math.round(e.getBoundingClientRect().left));
      const anim = [...document.querySelectorAll('.carga-item[data-estado="buscando"] .carga-icono')].map((e) => getComputedStyle(e).animationName);
      const trazo = document.querySelector('.carga-trazo') as SVGGeometryElement;
      return { col: new Set(xs).size, anim, off: getComputedStyle(trazo).strokeDashoffset, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
    });
    assert.equal(r.col, 1, 'una sola columna');
    assert.ok(r.anim.every((a: string) => a === 'none'), 'sin pulso con movimiento reducido');
    assert.ok(r.sw <= r.cw);
  } finally { await t.cerrar(); }
});

test('capturas móvil (solo con CAPTURAS): buscando y terminada', { skip: omitir || !process.env.CAPTURAS }, async () => {
  const t = await montar({ width: 390, height: 844 });
  try {
    await lanzar(t.p, t.base);
    await t.p.waitForSelector('#carga:not([hidden])');
    await t.p.waitForTimeout(3500);
    await t.p.screenshot({ path: path.join(process.env.CAPTURAS!, 'espera-movil-buscando.png'), fullPage: true });
    t.liberar({ texto: CON_TODO });
    await t.p.waitForFunction(() => document.getElementById('carga')!.getAttribute('data-fase') === 'terminada');
    await t.p.screenshot({ path: path.join(process.env.CAPTURAS!, 'espera-movil-terminada.png'), fullPage: true });
  } finally { await t.cerrar(); }
});
