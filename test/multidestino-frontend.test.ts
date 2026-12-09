// Viaje multidestino de Colombia en /resultados.html (Chromium): navegación por destinos, selección acumulativa de hoteles y
// actividades por destino, resultados que se suman en vez de reemplazarse y acciones del chat sobre la selección REAL.
// Respuestas del agente SIMULADAS con la forma real del contrato (proveedores falsos): no hay OpenAI ni Apify.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { respuestaInicial, respuestaActividadesCartagena } from './utils/ruta-colombia.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
console.info = () => {};

type Cuerpo = { response: string; resultados?: unknown };
async function preparar(respuestas: Cuerpo[], viewport = { width: 1280, height: 1000 }, antes?: (p: any) => Promise<void>) {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport });
  const p = await ctx.newPage();
  const errores: string[] = [];
  p.on('pageerror', (e: Error) => errores.push(e.message));
  const peticiones: any[] = [];
  const cola = [...respuestas];
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => {
    peticiones.push(JSON.parse(r.request().postData() || '{}'));
    const n = cola.length > 1 ? cola.shift()! : cola[0]!;
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(n) });
  });
  if (antes) await antes(p);
  return { p, base, peticiones, errores, cerrar: async () => { await b.close(); cerrar(); } };
}

async function buscar(p: any, base: string) {
  await p.goto(base + '/');
  await p.fill('#ideaViaje', 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero del 10 al 23 de marzo de 2027 para 2 personas');
  await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
  await p.waitForSelector('#destinos-ruta .dest-chip');
}
const ciudadActiva = (p: any) => p.evaluate(() => document.querySelector('#destinos-ruta .dest-chip[aria-selected="true"] .dest-nombre')?.textContent);
const chips = (p: any) => p.evaluate(() => [...document.querySelectorAll('#destinos-ruta .dest-chip .dest-nombre')].map((e) => e.textContent));
const irA = async (p: any, ciudad: string) => { await p.click(`#destinos-ruta .dest-chip:has(.dest-nombre:text-is("${ciudad}"))`); };
const visibles = (p: any, panel: string) => p.evaluate((id: string) => [...document.querySelectorAll(`#${id} .multicity-section[data-tramo-id]`)].filter((s) => !(s as HTMLElement).hidden).map((s) => (s as HTMLElement).dataset.ciudad), panel);
const itemsSeleccion = (p: any) => p.evaluate(() => [...document.querySelectorAll('#mogavel-trip-builder .mtb-item')].map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ').trim()));
const grupos = (p: any) => p.evaluate(() => [...document.querySelectorAll('#mogavel-trip-builder .mtb-grupo')].map((g) => ({ titulo: g.querySelector('.mtb-grupo-titulo')!.textContent, items: [...g.querySelectorAll('.mtb-item')].map((i) => (i as HTMLElement).dataset.kind) })));
const elegirHotel = async (p: any, indice = 0) => { await p.click('#tab-hoteles'); await p.locator('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select').nth(indice).click(); };
const elegirActividad = async (p: any, indice = 0) => { await p.click('#tab-actividades'); await p.locator('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select').nth(indice).click(); };

test('cuatro destinos: selector en el orden de la ruta, solo se ve el activo y cambiar de ciudad no pierde ni repite nada', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const t = await preparar([{ response: 'Aquí tienes tu ruta por Colombia.', resultados: inicial }]);
  try {
    await buscar(t.p, t.base);
    assert.deepEqual(await chips(t.p), ['Bogotá', 'Medellín', 'Cartagena', 'Eje Cafetero']);
    assert.equal(await ciudadActiva(t.p), 'Bogotá');
    assert.deepEqual(await visibles(t.p, 'panel-hoteles'), ['Bogotá']);
    // Todos los destinos siguen montados (con hidden): nada se destruyó.
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .multicity-section[data-tramo-id]').length), 4);
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .hotel-card').length), 40);
    await t.p.evaluate(() => { (document.querySelector('#panel-hoteles .hotel-card') as any).__marca = 'mismo-nodo'; });
    await irA(t.p, 'Cartagena');
    assert.equal(await ciudadActiva(t.p), 'Cartagena');
    assert.deepEqual(await visibles(t.p, 'panel-hoteles'), ['Cartagena']);
    assert.deepEqual(await visibles(t.p, 'panel-actividades'), ['Cartagena']);
    await irA(t.p, 'Bogotá');
    assert.equal(await t.p.evaluate(() => (document.querySelector('#panel-hoteles .hotel-card') as any).__marca), 'mismo-nodo', 'el mismo nodo: no se recreó');
    assert.equal(t.peticiones.length, 1, 'cambiar de destino no llama al agente');
    // Estado visible: revisadas y vuelo de llegada/salida (viaje abierto).
    const estado = await t.p.evaluate(() => [...document.querySelectorAll('#destinos-ruta .dest-chip')].map((c) => [(c as HTMLElement).dataset.revisada, c.querySelector('.dest-meta')?.textContent]));
    assert.deepEqual(estado.map((e: any) => e[0]), ['true', 'false', 'true', 'false']);
    assert.match(String(estado[0]![1]), /✈ llegada/);
    assert.match(String(estado[3]![1]), /✈ salida/);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('hoteles: uno por destino, los cuatro a la vez, persisten al cambiar de ciudad y «Tu selección» los agrupa con sus datos', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const t = await preparar([{ response: 'Ruta.', resultados: inicial }]);
  try {
    await buscar(t.p, t.base);
    for (const c of ['Bogotá', 'Medellín', 'Cartagena', 'Eje Cafetero']) { await irA(t.p, c); await elegirHotel(t.p, 0); }
    const gs = await grupos(t.p);
    assert.deepEqual(gs.map((g: any) => g.titulo), ['Bogotá', 'Medellín', 'Cartagena', 'Eje Cafetero']);
    assert.ok(gs.every((g: any) => g.items.length === 1 && g.items[0] === 'hotel'));
    const items = await itemsSeleccion(t.p);
    assert.equal(items.length, 4);
    assert.match(items[0]!, /Bogotá · /); assert.match(items[0]!, /Proveedor: Booking/); assert.match(items[0]!, /10\/03\/2027 → 13\/03\/2027/);
    assert.match(items[2]!, /16\/03\/2027 → 20\/03\/2027/, 'Cartagena con SUS fechas');
    assert.match(items[3]!, /20\/03\/2027 → 23\/03\/2027/, 'el último destino sale el día de vuelta');
    assert.match(items[0]!, /Ver oferta/);
    // Persisten al cambiar de ciudad: el botón de cada destino sigue pulsado.
    await irA(t.p, 'Bogotá');
    assert.equal(await t.p.locator('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select[aria-pressed="true"]').count(), 1);
    // Elegir OTRA oferta del mismo destino sustituye (no hay dos hoteles en Bogotá) y no toca los demás.
    await t.p.locator('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select:visible').nth(2).click();
    const tras = await itemsSeleccion(t.p);
    assert.equal(tras.length, 4);
    assert.notEqual(tras[0], items[0]);
    assert.equal(tras[1], items[1]); assert.equal(tras[2], items[2]); assert.equal(tras[3], items[3]);
    // Total de alojamiento: suma de los totales de estancia (misma moneda).
    const desglose = await t.p.evaluate(() => { const d = document.querySelector('#mogavel-trip-builder .mtb-desglose') as HTMLElement; return { texto: d.innerText, total: d.dataset.total, moneda: d.dataset.moneda, oculto: d.hidden }; });
    assert.equal(desglose.oculto, false);
    assert.match(desglose.texto, /Alojamiento \(4 destinos\)/);
    const esperado = await t.p.evaluate(() => [...document.querySelectorAll('#mogavel-trip-builder .mtb-item[data-kind="hotel"] .mtb-detalle')].length);
    assert.equal(esperado, 4);
    assert.ok(Number(desglose.total) > 0 && desglose.moneda);
    // Quitar uno actualiza el total.
    await t.p.locator('#mogavel-trip-builder .mtb-remove').first().click();
    assert.equal((await itemsSeleccion(t.p)).length, 3);
    assert.match(await t.p.evaluate(() => (document.querySelector('#mogavel-trip-builder .mtb-desglose') as HTMLElement).innerText), /Alojamiento \(3 destinos\)/);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('actividades: se acumulan entre ciudades, quedan agrupadas por destino con proveedor y enlace, y persisten al recargar', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const t = await preparar([{ response: 'Ruta.', resultados: inicial }]);
  try {
    await buscar(t.p, t.base);
    await irA(t.p, 'Bogotá'); await elegirActividad(t.p, 0); await elegirActividad(t.p, 1);
    await irA(t.p, 'Medellín'); await elegirActividad(t.p, 0);
    await irA(t.p, 'Cartagena'); await elegirActividad(t.p, 1);
    const gs = await grupos(t.p);
    assert.deepEqual(gs.map((g: any) => [g.titulo, g.items.length]), [['Bogotá', 2], ['Medellín', 1], ['Cartagena', 1]]);
    const items = await itemsSeleccion(t.p);
    assert.match(items[0]!, /Proveedor: Civitatis/i);
    assert.match(items[0]!, /Ver actividad/);
    // Persisten al volver a la ciudad y tras recargar.
    await irA(t.p, 'Bogotá');
    assert.equal(await t.p.locator('#panel-actividades .multicity-section:not([hidden]) .mtb-select[aria-pressed="true"]').count(), 2);
    await t.p.reload();
    await t.p.waitForSelector('#destinos-ruta .dest-chip');
    assert.equal((await itemsSeleccion(t.p)).length, 4, 'la selección sobrevive a la recarga');
    const claves = await t.p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith('mogavel:trip-selection')));
    assert.deepEqual(claves, ['mogavel:trip-selection:v2']);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('un seguimiento «Añade actividades en Cartagena» SUMA a lo que había: no borra hoteles ni actividades de otras ciudades ni la selección', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const cartagena = await respuestaActividadesCartagena();
  const t = await preparar([{ response: 'Ruta.', resultados: inicial }, { response: 'He añadido actividades en Cartagena.', resultados: cartagena }]);
  try {
    await buscar(t.p, t.base);
    await irA(t.p, 'Medellín'); await elegirHotel(t.p, 0); await elegirActividad(t.p, 0);
    const antes = await itemsSeleccion(t.p);
    await t.p.fill('#chatMessage', 'Añade actividades en Cartagena');
    await t.p.click('#enviarSeguimiento');
    await t.p.waitForFunction(() => document.querySelectorAll('.conv-agente').length >= 2);
    assert.equal(t.peticiones.length, 2);
    // Hoteles: los cuatro destinos siguen ahí.
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .multicity-section[data-tramo-id]').length), 4);
    // Actividades: Bogotá y Medellín intactas; Cartagena con las nuevas (sustituye solo SU tramo).
    const porCiudad = await t.p.evaluate(() => Object.fromEntries([...document.querySelectorAll('#panel-actividades .multicity-section[data-tramo-id]')].map((s) => [(s as HTMLElement).dataset.ciudad, [...s.querySelectorAll('.activity-name')].map((n) => n.textContent)])));
    assert.deepEqual(porCiudad['Bogotá'], ['Monserrate y centro histórico', 'Museo del Oro']);
    assert.deepEqual(porCiudad['Cartagena'], ['Castillo de San Felipe', 'Getsemaní a pie']);
    assert.ok(Array.isArray(porCiudad['Medellín']) && porCiudad['Medellín'].length === 2);
    assert.deepEqual(await itemsSeleccion(t.p), antes, 'la selección no cambia');
    assert.equal(await ciudadActiva(t.p), 'Medellín', 'seguimos en el mismo destino');
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('el chat cambia la selección REAL: quitar la actividad de Medellín se aplica; un nombre que no existe NO se da por hecho', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const accionQuitar = { version: 1, vuelos: [], hoteles: [], actividades: [], acciones: [{ accion: 'quitar', tipo: 'actividad', nombre: null, proveedor: null, tramo: { id: 'r-col:2', rutaId: 'r-col', orden: 2, ciudad: 'Medellín' } }] };
  const accionMala = { version: 1, vuelos: [], hoteles: [], actividades: [], acciones: [{ accion: 'seleccionar', tipo: 'hotel', nombre: 'Hotel que no existe', proveedor: null, tramo: { id: 'r-col:1', rutaId: 'r-col', orden: 1, ciudad: 'Bogotá' } }] };
  const t = await preparar([{ response: 'Ruta.', resultados: inicial }, { response: 'Lo he pedido.', resultados: accionQuitar }, { response: 'Lo he pedido.', resultados: accionMala }]);
  try {
    await buscar(t.p, t.base);
    await irA(t.p, 'Medellín'); await elegirActividad(t.p, 0);
    await irA(t.p, 'Bogotá'); await elegirActividad(t.p, 0);
    assert.equal((await itemsSeleccion(t.p)).length, 2);
    await t.p.fill('#chatMessage', 'Quita la actividad que elegí en Medellín');
    await t.p.click('#enviarSeguimiento');
    await t.p.waitForFunction(() => document.querySelectorAll('.mtb-acciones').length >= 1);
    const gs = await grupos(t.p);
    assert.deepEqual(gs.map((g: any) => g.titulo), ['Bogotá'], 'la actividad de Medellín salió de la selección real');
    assert.match(await t.p.evaluate(() => document.querySelector('.mtb-acciones li')!.textContent), /✓ Quitado: actividad de Medellín/);
    assert.equal(await t.p.locator('#panel-actividades .mtb-select[aria-pressed="true"]').count(), 1, 'el botón de la tarjeta de Medellín se desmarcó');
    // Resultados de otras ciudades intactos.
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .multicity-section[data-tramo-id]').length), 4);
    // Un hotel que no existe en los resultados de Bogotá: no se cambia nada y se dice.
    await t.p.fill('#chatMessage', 'Elige el hotel que no existe en Bogotá');
    await t.p.click('#enviarSeguimiento');
    await t.p.waitForFunction(() => document.querySelectorAll('.mtb-acciones').length >= 2);
    assert.match(await t.p.evaluate(() => [...document.querySelectorAll('.mtb-acciones li')].pop()!.textContent), /✗ No se ha cambiado la selección de Bogotá/);
    assert.equal((await itemsSeleccion(t.p)).length, 1);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('selección guardada por la versión anterior (v1, sin destino) se sigue leyendo y se asigna a su destino', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const act = (inicial.actividades.find((b) => b.tramo?.id === 'r-col:2')!.opciones[0])!;
  const t = await preparar([{ response: 'Ruta.', resultados: inicial }], undefined, async (p: any) => {
    await p.addInitScript((a: any) => {
      // En la página de resultados y sin selección guardada: simula una selección guardada por la versión anterior.
      if (location.pathname.endsWith('resultados.html') && !sessionStorage.getItem('mogavel:trip-selection:v1')) {
        sessionStorage.removeItem('mogavel:trip-selection:v2');
        sessionStorage.setItem('mogavel:trip-selection:v1', JSON.stringify({ flight: null, hotel: null, activities: [{ id: 'activity:' + a.id, kind: 'activity', type: 'Experiencia', name: a.nombre, price: { value: a.precio.importe, currency: a.precio.moneda, basis: 'desde' }, url: a.enlace }] }));
      }
    }, { id: act.id, nombre: act.nombre, precio: act.precio, enlace: act.enlace });
  });
  try {
    await t.p.goto(t.base + '/');
    await t.p.fill('#ideaViaje', 'Colombia del 10 al 23 de marzo de 2027 para 2 personas');
    await Promise.all([t.p.waitForURL('**/resultados.html**'), t.p.evaluate(() => (globalThis as any).buscarViaje())]);
    await t.p.waitForSelector('#destinos-ruta .dest-chip');
    assert.ok(await t.p.evaluate(() => !!sessionStorage.getItem('mogavel:trip-selection:v1')), 'había selección v1');
    const gs = await grupos(t.p);
    assert.deepEqual(gs.map((g: any) => [g.titulo, g.items]), [['Medellín', ['activity']]], 'la actividad v1 pasó a su destino (Medellín)');
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('un solo destino: sin selector, sin secciones por tramo y la selección sigue como antes (un hotel)', { skip: omitir }, async () => {
  const sin = { version: 1, vuelos: [], actividades: [], hoteles: (await respuestaInicial()).hoteles.slice(0, 1).map((b) => { const { tramo, ...resto } = b as any; return resto; }) };
  const t = await preparar([{ response: 'Hoteles en Bogotá.', resultados: sin }]);
  try {
    await t.p.goto(t.base + '/');
    await t.p.fill('#ideaViaje', 'Bogotá del 10 al 13 de marzo de 2027 para 2 personas');
    await Promise.all([t.p.waitForURL('**/resultados.html**'), t.p.evaluate(() => (globalThis as any).buscarViaje())]);
    await t.p.waitForSelector('#panel-hoteles .hotel-card', { state: 'attached' });
    assert.equal(await t.p.evaluate(() => (document.getElementById('destinos-ruta') as HTMLElement).hidden), true);
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('[data-tramo-id]').length), 0);
    await t.p.click('#tab-hoteles');
    await t.p.locator('#panel-hoteles .hotel-offer .mtb-select:visible').nth(0).click();
    await t.p.locator('#panel-hoteles .hotel-offer .mtb-select:visible').nth(2).click();
    assert.equal((await itemsSeleccion(t.p)).length, 1, 'un solo destino: un solo hotel');
    assert.equal(await grupos(t.p).then((g: any[]) => g.length), 0, 'sin encabezados de destino');
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('«Busca hoteles para los cuatro destinos» y «Enséñame vuelos desde mi origen»: cada respuesta se suma; no borra las actividades ni los hoteles que había', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  // Respuesta de solo hoteles (los cuatro tramos, ya con datos distintos) y de solo vuelos.
  const soloHoteles = { version: 1, vuelos: [], actividades: [], hoteles: inicial.hoteles.map((b) => ({ ...b, opciones: b.opciones.slice(0, 3) })) };
  const soloVuelos = { version: 1, hoteles: [], actividades: [], vuelos: inicial.vuelos };
  const sinActividadesNiVuelos = { ...inicial, vuelos: [] as any[], actividades: [] as any[] };
  const t = await preparar([
    { response: 'Ruta con actividades.', resultados: { ...inicial, hoteles: [] } },
    { response: 'Hoteles de los cuatro destinos.', resultados: soloHoteles },
    { response: 'Vuelos desde tu origen.', resultados: soloVuelos },
  ]);
  try {
    await t.p.goto(t.base + '/');
    await t.p.fill('#ideaViaje', 'Colombia del 10 al 23 de marzo de 2027 para 2 personas');
    await Promise.all([t.p.waitForURL('**/resultados.html**'), t.p.evaluate(() => (globalThis as any).buscarViaje())]);
    await t.p.waitForFunction(() => document.querySelectorAll('#panel-actividades .activity-card').length > 0, undefined, { timeout: 8000 }).catch(async () => { throw new Error('estado: ' + JSON.stringify(await t.p.evaluate(() => ({ est: document.getElementById('estado')!.innerText, url: location.href, acts: document.getElementById('panel-actividades')!.innerHTML.length, err: t.errores })))); });
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .hotel-card').length), 0, 'aún sin hoteles');
    // El destino sin búsqueda de hoteles lo dice (una sola nota, sin bucles al observar el DOM).
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles [data-sin-busqueda]').length), 1);
    assert.match(await t.p.evaluate(() => document.querySelector('#panel-hoteles [data-sin-busqueda]')!.textContent || ''), /Aún no se han buscado hoteles en Bogotá/);
    await t.p.fill('#chatMessage', 'Busca hoteles para los cuatro destinos');
    await t.p.click('#enviarSeguimiento');
    await t.p.waitForFunction(() => document.querySelectorAll('.conv-agente').length >= 2);
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .multicity-section[data-tramo-id]').length), 4);
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .hotel-card').length), 12);
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-actividades .activity-card').length), 7, 'las actividades siguen todas');
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-vuelos .flight-card').length) > 0, true, 'los vuelos de la primera respuesta siguen');
    await t.p.fill('#chatMessage', 'Enséñame vuelos desde mi ciudad de origen');
    await t.p.click('#enviarSeguimiento');
    await t.p.waitForFunction(() => document.querySelectorAll('.conv-agente').length >= 3);
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-hoteles .hotel-card').length), 12, 'los vuelos nuevos no borran los hoteles');
    assert.equal(await t.p.evaluate(() => document.querySelectorAll('#panel-actividades .activity-card').length), 7);
    void sinActividadesNiVuelos;
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

for (const ancho of [320, 390, 600]) {
  test(`móvil ${ancho}px: el selector de destinos no desborda la página, se recorre y conserva la selección`, { skip: omitir }, async () => {
    const inicial = await respuestaInicial();
    const t = await preparar([{ response: 'Ruta.', resultados: inicial }], { width: ancho, height: 800 });
    try {
      await buscar(t.p, t.base);
      const m = await t.p.evaluate(() => ({ scroll: document.documentElement.scrollWidth, ancho: window.innerWidth, nav: (document.getElementById('destinos-ruta') as HTMLElement).getBoundingClientRect().width }));
      assert.ok(m.scroll <= m.ancho, `sin desbordamiento horizontal (${m.scroll} > ${m.ancho})`);
      assert.ok(m.nav <= m.ancho);
      await irA(t.p, 'Eje Cafetero');
      assert.equal(await ciudadActiva(t.p), 'Eje Cafetero');
      assert.deepEqual(await visibles(t.p, 'panel-actividades'), ['Eje Cafetero']);
      assert.deepEqual(t.errores, []);
    } finally { await t.cerrar(); }
  });
}
