// Actividades (caso Madrid–Bratislava): las categorías orientan pero no filtran, nada se pierde en silencio, solo Civitatis,
// y cada actividad conserva su enlace real (en tarjetas y en el chat). Proveedor simulado; sin red ni créditos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { buscarActividadesDestino } from '../src/services/actividades-busqueda.ts';
import { bloqueActividades } from '../src/services/resultados-estructurados.ts';
import type { EjecucionActor } from '../src/services/apify.ts';
import { servirFrontend } from './servidor-frontend.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

const BTS = { latitude: 48.1486, longitude: 17.1077 };
const VIE = { latitude: 48.2082, longitude: 16.3738 };
let n = 0;
const item = (extra: Record<string, unknown>) =>
  ({ title: `Actividad ${++n}`, url: `https://www.civitatis.com/es/bratislava/a${n}/`, platform: 'civitatis', city: 'Bratislava', priceFrom: 20, ...BTS, ...extra });
const ejec = (items: any[], status = 'SUCCEEDED'): EjecucionActor => ({ items, status, runId: 'r1', datasetId: 'd1', consultas: [] });
const quien = (e: EjecucionActor | Error) => async () => { if (e instanceof Error) throw e; return e; };

const DIEZ = [
  item({ title: 'Free tour por Bratislava', categories: ['Tours'], priceFrom: 0 }),
  item({ title: 'Cata de vinos eslovacos', categories: ['Gastronomía'] }),
  item({ title: 'Paseo en barco por el Danubio', categories: ['Naturaleza'] }),
  item({ title: 'Ruta por los castillos', categories: ['Cultura'] }),
  item({ title: 'Kayak en el Danubio', categories: ['Aventura'] }),
  item({ title: 'Visita al castillo de Devín', categories: ['Cultura'] }),
];

test('«Cualquier tipo» y una sola categoría devuelven las MISMAS actividades: la categoría ordena, no filtra', async () => {
  const todas = await buscarActividadesDestino({ destino: 'Bratislava', tipos: ['cultura', 'gastronomía', 'naturaleza', 'aventura'] }, quien(ejec(DIEZ)));
  const una = await buscarActividadesDestino({ destino: 'Bratislava', tipos: ['aventura'] }, quien(ejec(DIEZ)));
  assert.equal(todas.estado, 'ok');
  assert.equal(todas.actividades.length, 6);
  assert.equal(una.actividades.length, 6, 'pedir «aventura» no elimina actividades válidas de otras categorías');
  assert.deepEqual(new Set(una.actividades.map((a) => a.nombre)), new Set(todas.actividades.map((a) => a.nombre)));
});

test('cada actividad conserva su enlace real de Civitatis y el bloque lo expone', async () => {
  const r = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] }, quien(ejec(DIEZ)));
  const b = bloqueActividades({ ...r, tipos: [] });
  assert.equal(b.opciones.length, 6);
  for (const o of b.opciones) { assert.match(o.enlace!, /^https:\/\/www\.civitatis\.com\//); assert.equal(o.plataforma, 'civitatis'); }
  assert.equal(b.proveedor.id, 'apify-civitatis');
});

test('solo Civitatis: un resultado de otra plataforma (p. ej. Tiqets) se descarta', async () => {
  const r = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] }, quien(ejec([...DIEZ, item({ title: 'Entrada Tiqets', platform: 'tiqets', url: 'https://www.tiqets.com/x' })])));
  assert.equal(r.actividades.length, 6);
  assert.ok(r.actividades.every((a) => !/tiqets/i.test(a.url)));
});

test('deduplicación: la misma URL se muestra una vez; dos actividades distintas con el mismo título pero URL distinta se conservan', async () => {
  const dup = item({ title: 'Free tour', url: 'https://www.civitatis.com/es/bratislava/free-tour/' });
  const r = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] }, quien(ejec([dup, { ...dup }, item({ title: 'Free tour' })])));
  assert.equal(r.actividades.length, 2);
});

test('lo que el proveedor devuelve y no se muestra se AVISA: 10 recibidos, 3 de Viena sin verificar → aviso con las cifras', async () => {
  const datos = [...DIEZ, ...Array.from({ length: 3 }, (_, i) => item({ title: `Excursión Viena ${i}`, city: 'Viena', ...VIE })), item({ title: 'Otra' })];
  const r = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] }, quien(ejec(datos)));
  const b = bloqueActividades({ ...r, tipos: [] });
  assert.equal(r.diagnosticoBusqueda.resultadosProveedor, 10);
  assert.equal(b.opciones.length, 7);
  assert.ok(b.avisos.some((a) => /devolvió 10 resultados; 3 no se muestran/.test(a)), JSON.stringify(b.avisos));
});

test('tres situaciones distintas: error del proveedor, búsqueda sin resultados y actividades válidas', async () => {
  const error = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] }, quien(new Error('Apify caído')));
  assert.equal(bloqueActividades({ ...error, tipos: [] }).estado, 'error_proveedor');
  const vacio = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] }, quien(ejec([])));
  const bv = bloqueActividades({ ...vacio, tipos: [] });
  assert.equal(bv.estado, 'sin_resultados');
  assert.equal(bv.error, null);
  const ok = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] }, quien(ejec(DIEZ)));
  assert.equal(bloqueActividades({ ...ok, tipos: [] }).estado, 'ok');
});

/* ---------- Enlaces en las respuestas del chat ---------- */

function cargarConversacion() {
  const ctx: any = { window: {}, document: {} };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public/render-conversacion.js'), 'utf8'), ctx);
  return ctx.MogavelConversacion;
}
const ULTIMOS = { actividades: [{ opciones: [
  { nombre: 'Free tour por Bratislava', enlace: 'https://www.civitatis.com/es/bratislava/free-tour/' },
  { nombre: 'Cata de vinos eslovacos', enlace: null },
  { nombre: 'Kayak en el Danubio', enlace: 'https://www.civitatis.com/es/bratislava/kayak/' },
] }] };

test('enlazarNombres: enlaza con la URL real las menciones sin enlace; no toca lo ya enlazado ni opciones sin URL', () => {
  const c = cargarConversacion();
  const t = c.enlazarNombres('Te recomiendo el free tour por bratislava y la Cata de vinos eslovacos. Para remar: [Kayak en el Danubio](https://www.civitatis.com/es/bratislava/kayak/).', ULTIMOS);
  assert.match(t, /\[free tour por bratislava\]\(https:\/\/www\.civitatis\.com\/es\/bratislava\/free-tour\/\)/);
  assert.ok(t.includes('la Cata de vinos eslovacos.'), 'sin URL del proveedor no se inventa enlace');
  assert.equal((t.match(/Kayak en el Danubio/g) || []).length, 1);
  assert.equal(t.match(/\]\(/g)!.length, 2, 'no duplica el enlace existente');
  assert.equal(c.enlazarNombres('texto', null), 'texto');
  assert.equal(c.enlazarNombres('Free tour por Bratislava', { actividades: [{ opciones: [{ nombre: 'Free tour por Bratislava', enlace: 'javascript:alert(1)' }] }] }), 'Free tour por Bratislava');
});

test('chat en navegador: nombres y URLs del texto del agente son enlaces pulsables (http/https, rel noopener)', { skip: omitir }, async () => {
  const bloque = bloqueActividades({ estado: 'ok', destino: 'Bratislava', tipos: [], actividades: [
    { nombre: 'Free tour por Bratislava', url: 'https://www.civitatis.com/es/bratislava/free-tour/', plataforma: 'civitatis', precio: null, esGratis: false },
    { nombre: 'Kayak en el Danubio', url: 'https://www.civitatis.com/es/bratislava/kayak/', plataforma: 'civitatis', precio: 35, moneda: 'EUR' },
  ] });
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  try {
    const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    await p.addInitScript('window.__name = (f) => f;');
    await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    await p.route('**/api/chat', (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
      response: 'Te recomiendo el Free tour por Bratislava. También: https://www.civitatis.com/es/bratislava/otra/ y [Kayak en el Danubio](https://www.civitatis.com/es/bratislava/kayak/).',
      resultados: { version: 1, vuelos: [], hoteles: [], actividades: [bloque] },
    }) }));
    await p.goto(base + '/');
    await p.fill('#ideaViaje', 'Quiero ir a Bratislava del 18 al 22 de enero de 2027');
    await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
    await p.waitForSelector('.conv-agente a');
    const enlaces = await p.evaluate(() => [...document.querySelectorAll('.conv-agente a')].map((a) => ({ t: a.textContent, h: (a as HTMLAnchorElement).href, rel: a.getAttribute('rel'), tg: a.getAttribute('target') })));
    const hrefs = enlaces.map((e: any) => e.h);
    assert.ok(hrefs.includes('https://www.civitatis.com/es/bratislava/free-tour/'), 'el nombre mencionado sin enlace se enlaza con la URL real');
    assert.ok(hrefs.includes('https://www.civitatis.com/es/bratislava/otra/'), 'la URL suelta es pulsable');
    assert.ok(hrefs.includes('https://www.civitatis.com/es/bratislava/kayak/'));
    for (const e of enlaces) { assert.match(e.rel || '', /noopener/); assert.equal(e.tg, '_blank'); }
    // Las tarjetas siguen teniendo su «Ver actividad».
    assert.equal(await p.locator('#panel-actividades a.activity-link').count(), 2);
  } finally { await b.close(); cerrar(); }
});
