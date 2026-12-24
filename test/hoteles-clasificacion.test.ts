// Clasificación de alojamientos (Recomendados / Económicos / Especiales / Todos) a partir de UNA sola búsqueda.
// Datos del proveedor simulados: no se ejecuta ningún actor. Interfaz comprobada en Chromium (escritorio y móvil).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bloqueHoteles, agruparBloques } from '../src/services/resultados-estructurados.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

const H = (nombre: string, extra: Record<string, unknown> = {}) => ({
  nombre, estrellas: 3, valoracion: 8.4, valoracionEscala: 10, numeroResenas: 500, precioTotal: 400, precioPorNoche: 100, moneda: 'EUR', precioDisponible: true,
  precioCalculado: false, impuestosIncluidos: true, distanciaCentroKm: 2, url: 'https://www.booking.com/hotel/' + encodeURIComponent(nombre), ...extra,
});
const raw = (hoteles: any[]) => ({ destino: 'Bruselas', fechaEntrada: '2027-03-10', fechaSalida: '2027-03-14', adultos: 2, estado: 'ok', error: null, hoteles, diagnostico: { sinPrecio: 0 } });
const bloque = (hoteles: any[]) => bloqueHoteles(raw(hoteles));

const CATALOGO = [
  H('Central Excelente', { valoracion: 9.3, numeroResenas: 2400, precioPorNoche: 110, precioTotal: 440, distanciaCentroKm: 0.3, estrellas: 4 }),
  H('Barato Correcto', { valoracion: 7.9, numeroResenas: 300, precioPorNoche: 45, precioTotal: 180, distanciaCentroKm: 4 }),
  H('Barato Malo', { valoracion: 5.1, numeroResenas: 60, precioPorNoche: 30, precioTotal: 120, distanciaCentroKm: 6, estrellas: 2 }),
  H('Palace Real', { valoracion: 9.1, numeroResenas: 900, precioPorNoche: 380, precioTotal: 1520, estrellas: 5, distanciaCentroKm: 0.4 }),
  H('Boutique Marolles', { valoracion: 8.8, numeroResenas: 210, precioPorNoche: 140, precioTotal: 560, tipoAlojamiento: 'hotel', categoriaOriginal: 'Boutique hotel', distanciaCentroKm: 1.1 }),
  H('Hotel Sin Valorar', { valoracion: null, numeroResenas: null, estrellas: null, precioPorNoche: 35, precioTotal: 140 }),
  H('Hotel Sin Precio', { precioDisponible: false, precioPorNoche: null, precioTotal: null, valoracion: 8.9, numeroResenas: 700 }),
  H('Hotel en Dólares', { moneda: 'USD', precioPorNoche: 20, precioTotal: 80, valoracion: 8.5, numeroResenas: 400 }),
  H('Hotel Pocas Reseñas', { valoracion: 9.8, numeroResenas: 3, precioPorNoche: 60, precioTotal: 240 }),
];

async function nueva(viewport?: { width: number; height: number }) {
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await b.newPage(viewport ? { viewport } : {});
  await p.setContent('<div id="res"></div>');
  await p.addScriptTag({ content: 'window.__name = (f) => f;' });
  await p.addScriptTag({ path: path.join(root, 'public/render-datos.js') });
  await p.addStyleTag({ path: path.join(root, 'public/resultados.css') });
  return { b, p };
}
const clasificar = (p: any, bl: any) => p.evaluate((x: any) => {
  const c = (globalThis as any).MogavelDatos.clasificarHoteles(x.opciones, x);
  const n = (a: any[]) => a.map((e) => e.hotel.nombre);
  return { rec: n(c.recomendados), eco: n(c.economicos), esp: n(c.especiales), motivos: Object.fromEntries([...c.recomendados, ...c.economicos, ...c.especiales].map((e: any) => [e.hotel.nombre + '|' + (c.recomendados.includes(e) ? 'r' : c.economicos.includes(e) ? 'e' : 's'), e.motivos])), moneda: c.monedaComparada };
}, bl);

test('clasificación: recomendados por calidad/ubicación/valor, económicos por coste comparable, especiales solo por hechos del proveedor', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const bl = bloque(CATALOGO);
    assert.equal(bl.opciones.length, 9);
    const r = await clasificar(p, bl);
    // Recomendados: buena valoración con reseñas suficientes; nunca el barato malo, el de pocas reseñas ni el sin valoración de 3★
    assert.ok(r.rec.includes('Central Excelente'));
    assert.ok(r.rec.includes('Palace Real'));
    for (const malo of ['Barato Malo', 'Hotel Pocas Reseñas', 'Hotel Sin Valorar']) assert.ok(!r.rec.includes(malo), `${malo} no es recomendado`);
    assert.equal(r.rec[0], 'Central Excelente', 'el mejor equilibrio calidad/ubicación/precio va primero');
    // Económicos: menor coste en la misma moneda; el de USD no se mezcla con EUR; el sin precio queda fuera
    assert.equal(r.moneda, 'EUR');
    assert.deepEqual(r.eco.slice(0, 3), ['Barato Malo', 'Hotel Sin Valorar', 'Barato Correcto'], 'orden por coste real ascendente');
    assert.ok(!r.eco.includes('Hotel en Dólares'), 'otra moneda no se compara');
    assert.ok(!r.eco.includes('Hotel Sin Precio'));
    // Especiales: hechos del proveedor
    assert.ok(r.esp.includes('Palace Real'), '5 estrellas / palacio');
    assert.ok(r.esp.includes('Boutique Marolles'), 'categoría boutique del proveedor');
    assert.ok(!r.esp.includes('Barato Correcto') && !r.esp.includes('Hotel Sin Valorar'));
    // Un hotel puede estar en varias categorías
    assert.ok(r.rec.includes('Palace Real') && r.esp.includes('Palace Real'));
    // Sin duplicados dentro de cada categoría
    for (const lista of [r.rec, r.eco, r.esp]) assert.equal(new Set(lista).size, lista.length);
  } finally { await b.close(); }
});

test('clasificación: si una categoría no tiene hoteles que la cumplan, no se rellena y no hay pestaña', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const flojos = [H('A', { valoracion: 6, numeroResenas: 40, precioPorNoche: 50 }), H('B', { valoracion: 6.5, numeroResenas: 90, precioPorNoche: 60 })];
    const r = await clasificar(p, bloque(flojos));
    assert.deepEqual(r.rec, [], 'ninguno alcanza la calidad mínima');
    assert.deepEqual(r.esp, []);
    assert.equal(r.eco.length, 2);
    const res = await p.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      return [...t.querySelectorAll('.hotel-tab')].map((x: any) => x.dataset.tab);
    }, agruparBloques([bloque(flojos)]));
    assert.deepEqual(res, ['economicos', 'todos']);
  } finally { await b.close(); }
});

test('interfaz: pestañas filtran sin duplicar tarjetas, conservan ofertas y datos para Trip Builder; móvil sin desbordes', { skip: omitir }, async () => {
  for (const vp of [{ width: 1100, height: 900 }, { width: 390, height: 844 }]) {
    const { b, p } = await nueva(vp);
    try {
      const datos = agruparBloques([bloque(CATALOGO)]);
      const est = await p.evaluate((d: any) => {
        const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
        const vis = () => [...t.querySelectorAll('.hotel-card')].filter((c: any) => !c.hidden).sort((a: any, b: any) => Number(a.style.order) - Number(b.style.order)).map((c: any) => c.querySelector('.hotel-name').textContent);
        const tabs = [...t.querySelectorAll('.hotel-tab')].map((x: any) => x.dataset.tab);
        const out: any = { tabs, total: t.querySelectorAll('.hotel-card').length, inicial: vis(), seleccionada: t.querySelector('[aria-selected="true"]')!.getAttribute('data-tab') };
        for (const id of tabs) { (t.querySelector('[data-tab="' + id + '"]') as HTMLElement).click(); out['v_' + id] = vis(); }
        (t.querySelector('[data-tab="todos"]') as HTMLElement).click();
        out.ofertasFila = t.querySelectorAll('.hotel-offer').length;
        out.motivosVisibles = [...t.querySelectorAll('.hotel-motivos')].filter((u: any) => u.offsetParent !== null).length;
        out.anchoDoc = document.documentElement.scrollWidth; out.anchoVista = window.innerWidth;
        return out;
      }, datos);
      assert.equal(est.total, 9, 'una tarjeta por hotel (sin duplicados en el DOM)');
      assert.deepEqual(est.tabs, ['recomendados', 'economicos', 'especiales', 'todos']);
      assert.equal(est.seleccionada, 'recomendados', 'se abre en la primera pestaña con resultados');
      assert.equal(est.v_todos.length, 9, 'Todos muestra todo, nada queda oculto');
      assert.ok(est.v_recomendados.includes('Central Excelente') && !est.v_recomendados.includes('Barato Malo'));
      assert.ok(est.v_economicos[0] === 'Barato Malo');
      assert.ok(est.v_especiales.includes('Boutique Marolles'));
      assert.equal(est.ofertasFila, 0, 'hoteles de prueba sin ofertas por proveedor: enlace de respaldo');
      assert.ok(est.anchoDoc <= est.anchoVista + 1, `sin desbordamiento horizontal a ${vp.width}px`);
      await p.screenshot({ path: path.join(process.env.SHOTS_DIR || '/tmp', `hoteles-tabs-${vp.width}.png`), fullPage: true });
    } finally { await b.close(); }
  }
});

test('con ofertas por proveedor: la comparación, los enlaces «Ver oferta» y los datos de cada oferta se conservan en cualquier pestaña', { skip: omitir }, async () => {
  const { normalizarFilasApify } = await import('../src/services/hoteles-apify-normalizar.ts');
  const of = (provider: string, noche: number) => ({ provider, nightlyPrice: noche, totalStayPrice: noche * 4, bookingUrl: `https://www.${provider.toLowerCase().replace(/\W/g, '')}.com/h` });
  const fila = (name: string, ofertas: unknown[], extra: Record<string, unknown> = {}) => ({ recordType: 'hotel', name, currency: 'EUR', category: 'Hotel', rating: 4.5, reviewsCount: 1200, hotelClass: 4, latitude: 50.84, longitude: 4.38, address: 'Bruselas', hotelId: 'id-' + name, bookingOptions: ofertas, ...extra });
  const n = normalizarFilasApify([fila('Hotel Uno', [of('Booking.com', 80), of('Agoda', 76)]), fila('Hotel Dos', [of('Expedia', 150)])], { noches: 4 });
  const bl = bloqueHoteles({ ...raw([]), hoteles: n.hoteles });
  const { b, p } = await nueva();
  try {
    const r = await p.evaluate((d: any) => {
      const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(d, t);
      const out: any = {};
      for (const id of [...t.querySelectorAll('.hotel-tab')].map((x: any) => x.dataset.tab)) {
        (t.querySelector('[data-tab="' + id + '"]') as HTMLElement).click();
        out[id] = [...t.querySelectorAll('.hotel-card')].filter((c: any) => !c.hidden).map((c: any) => ({ n: c.querySelector('.hotel-name').textContent, ofertas: [...c.querySelectorAll('.hotel-offer')].map((o: any) => ({ prov: o.dataset.proveedor, url: o.dataset.url, noche: o.dataset.porNoche, total: o.dataset.total, moneda: o.dataset.moneda, enlace: !!o.querySelector('a.hotel-offer-link') })) }));
      }
      return out;
    }, agruparBloques([bl]));
    const todos = r.todos.find((h: any) => h.n === 'Hotel Uno');
    assert.deepEqual(todos.ofertas.map((o: any) => o.prov).sort(), ['Agoda', 'Booking.com']);
    assert.ok(todos.ofertas.every((o: any) => o.url?.startsWith('https://www.') && o.enlace && o.moneda === 'EUR' && o.total));
    for (const [tab, hoteles] of Object.entries<any>(r)) for (const h of hoteles) {
      const ref = r.todos.find((x: any) => x.n === h.n);
      assert.deepEqual(h.ofertas, ref.ofertas, `${h.n} conserva sus ofertas en la pestaña ${tab}`);
    }
  } finally { await b.close(); }
});
