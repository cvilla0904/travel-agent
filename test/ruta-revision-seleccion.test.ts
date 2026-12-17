// Modificar una ruta NO pierde lo elegido en las paradas que se mantienen.
//  - Parte 1: estado del navegador (estado-busqueda.js) sin DOM: migración de resultados y de selecciones.
//  - Parte 2: flujo completo en /resultados.html (Chromium) con respuestas SIMULADAS: elige hoteles, actividades y vuelo, el chat
//    revisa la ruta y se comprueba qué queda en «Tu selección». Sin OpenAI ni Apify.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { respuestaInicial } from './utils/ruta-colombia.ts';
import { revisarRuta, rutaRevisada } from '../src/services/ruta-planificacion.ts';

/* ================= Parte 1: estado sin DOM ================= */

const codigo = fs.readFileSync(new URL('../public/estado-busqueda.js', import.meta.url), 'utf8');
function cargar() {
  const ctx: any = { window: undefined };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx);
  return ctx.MogavelEstado;
}
function almacenMemoria() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}
const json = (x: unknown) => JSON.parse(JSON.stringify(x));

const ORIGINAL = [
  { orden: 1, ciudad: 'Bogotá', dias: 4 }, { orden: 2, ciudad: 'Medellín', dias: 4 },
  { orden: 3, ciudad: 'Cartagena de Indias', dias: 4 }, { orden: 4, ciudad: 'Eje Cafetero', dias: 2 },
];
const bloque = (tipo: 'hoteles' | 'actividades', rutaId: string, orden: number, ciudad: string) =>
  ({ tipo, estado: 'ok', tramo: { id: `${rutaId}:${orden}`, rutaId, orden, ciudad, noches: 3 }, opciones: [{ id: `${tipo}-${ciudad}`, nombre: `${tipo} ${ciudad}` }] });
const estadoConResultados = () => {
  const E = cargar().crear(almacenMemoria());
  E.iniciar({ sessionId: 's', mensaje: 'Colombia', modo: 'complete', formulario: {} });
  E.agregarRespuesta('Ruta inicial', {
    version: 1, vuelos: [],
    hoteles: ORIGINAL.map((p) => bloque('hoteles', 'r1', p.orden, p.ciudad)),
    actividades: ORIGINAL.map((p) => bloque('actividades', 'r1', p.orden, p.ciudad)),
  });
  return E;
};
function revision(ops: any[], nuevoId = 'r2') {
  const r = revisarRuta(ORIGINAL, 16, ops);
  assert.ok(r.ok);
  return rutaRevisada(nuevoId, 'r1', r.ruta, r.equivalencias, r.vueloAfectado);
}

test('estado: «añade Barranquilla y Cali» conserva los resultados de las cuatro paradas con su nuevo id y orden', () => {
  const E = estadoConResultados();
  const rev = revision([{ accion: 'anadir', ciudad: 'Barranquilla', dias: 2, despuesDeOrden: 3 }, { accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 }]);
  E.agregarRespuesta('Ruta actualizada', { version: 1, vuelos: [], hoteles: [], actividades: [], ruta: [rev] });
  const s = json(E.leer());
  for (const tipo of ['hoteles', 'actividades']) {
    assert.deepEqual(s.ultimos[tipo].map((b: any) => [b.tramo.id, b.tramo.ciudad, b.tramo.rutaId]),
      [['r2:1', 'Bogotá', 'r2'], ['r2:2', 'Medellín', 'r2'], ['r2:4', 'Cartagena de Indias', 'r2'], ['r2:6', 'Eje Cafetero', 'r2']]);
  }
  // Fechas: Bogotá y Medellín no se mueven; Cartagena y Eje Cafetero sí (Cali se coló antes).
  assert.deepEqual(s.ultimos.hoteles.map((b: any) => !!b.fechasCambiadas), [false, false, true, true]);
});

test('estado: después de revisar, la búsqueda de las ciudades nuevas se SUMA a lo conservado (no lo reemplaza ni lo borra)', () => {
  const E = estadoConResultados();
  const rev = revision([{ accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 }]);
  E.agregarRespuesta('Ruta actualizada', { version: 1, vuelos: [], hoteles: [], actividades: [], ruta: [rev] });
  E.agregarRespuesta('Cali', { version: 1, vuelos: [], hoteles: [bloque('hoteles', 'r2', 3, 'Cali')], actividades: [] });
  const s = json(E.leer());
  assert.deepEqual(s.ultimos.hoteles.map((b: any) => b.tramo.ciudad), ['Bogotá', 'Medellín', 'Cali', 'Cartagena de Indias', 'Eje Cafetero']);
});

test('estado: quitar una parada elimina SUS resultados y conserva los demás', () => {
  const E = estadoConResultados();
  E.agregarRespuesta('Ruta actualizada', { version: 1, vuelos: [], hoteles: [], actividades: [], ruta: [revision([{ accion: 'quitar', ciudad: 'Medellín' }])] });
  const s = json(E.leer());
  assert.deepEqual(s.ultimos.hoteles.map((b: any) => b.tramo.ciudad), ['Bogotá', 'Cartagena de Indias', 'Eje Cafetero']);
  assert.deepEqual(s.ultimos.actividades.map((b: any) => b.tramo.id), ['r2:1', 'r2:2', 'r2:3']);
});

test('estado: una ruta nueva SIN revisión sigue siendo otro viaje y descarta lo anterior (comportamiento de siempre)', () => {
  const E = estadoConResultados();
  E.agregarRespuesta('Otro viaje', { version: 1, vuelos: [], hoteles: [bloque('hoteles', 'otra', 1, 'Roma')], actividades: [] });
  const s = json(E.leer());
  assert.deepEqual(s.ultimos.hoteles.map((b: any) => b.tramo.ciudad), ['Roma']);
  assert.equal(s.ultimos.actividades, undefined);
});

test('estado: la parada activa y las revisadas siguen a su parada tras revisar', () => {
  const E = estadoConResultados();
  E.fijarTramoActivo('r1:3');
  E.agregarRespuesta('Ruta actualizada', { version: 1, vuelos: [], hoteles: [], actividades: [], ruta: [revision([{ accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 }])] });
  const s = json(E.leer());
  assert.equal(s.tramoActivo, 'r2:4');
  assert.deepEqual(Object.keys(s.revisadas).sort(), ['r2:4']);
});

test('migrarItem: hotel de parada intacta → solo cambia de ruta; fechas cambiadas → aviso; parada quitada → null', () => {
  const E = cargar();
  const rev = revision([{ accion: 'quitar', ciudad: 'Eje Cafetero' }, { accion: 'cambiar_dias', ciudad: 'Medellín', dias: 3 }, { accion: 'quitar', orden: 4 }].slice(0, 2));
  const migs = [{ de: 'r1', a: 'r2', equivalencias: rev.equivalencias, vueloAfectado: rev.vueloAfectado }];
  const hotel = (orden: number, ciudad: string) => ({ kind: 'hotel', id: 'h', tramo: `r1:${orden}`, orden, ciudad, rutaId: 'r1' });
  const bogota = json(E.migrarItem(hotel(1, 'Bogotá'), migs));
  assert.deepEqual([bogota.tramo, bogota.rutaId, bogota.aviso], ['r2:1', 'r2', undefined]);
  const medellin = json(E.migrarItem(hotel(2, 'Medellín'), migs));
  assert.equal(medellin.tramo, 'r2:2');
  assert.match(medellin.aviso, /fechas de este destino han cambiado/);
  const nulo = E.migrarItem(hotel(4, 'Eje Cafetero'), [{ de: 'r1', a: 'r2', equivalencias: revision([{ accion: 'quitar', ciudad: 'Eje Cafetero' }]).equivalencias, vueloAfectado: true }]);
  assert.equal(nulo, null);
  // Un ítem que no pertenece a la ruta revisada no se toca (mismo objeto).
  const ajeno = { kind: 'hotel', tramo: 'x:1', rutaId: 'x' };
  assert.equal(E.migrarItem(ajeno, migs), ajeno);
});

test('migrarItem: el vuelo sigue la ruta y avisa solo si cambió la primera o la última ciudad', () => {
  const E = cargar();
  const vuelo = { kind: 'flight', id: 'v1', rutaId: 'r1' };
  const alFinal = revision([{ accion: 'anadir', ciudad: 'Cali', dias: 2 }]);
  const a = json(E.migrarItem(vuelo, [{ de: 'r1', a: 'r2', equivalencias: alFinal.equivalencias, vueloAfectado: alFinal.vueloAfectado }]));
  assert.equal(a.rutaId, 'r2');
  assert.match(a.aviso, /llegada o de regreso/);
  const enMedio = revision([{ accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 }]);
  const b = json(E.migrarItem(vuelo, [{ de: 'r1', a: 'r2', equivalencias: enMedio.equivalencias, vueloAfectado: enMedio.vueloAfectado }]));
  assert.equal(b.rutaId, 'r2');
  assert.equal(b.aviso, undefined, 'primera y última ciudad intactas: el vuelo sigue valiendo');
});

test('migrarItem encadena varias revisiones seguidas (r1 → r2 → r3)', () => {
  const E = cargar();
  const r2 = revision([{ accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 }], 'r2');
  const r3Base = revisarRuta(r2.ciudades, 16, [{ accion: 'anadir', ciudad: 'Leticia', dias: 1, despuesDeOrden: 5 }]);
  assert.ok(r3Base.ok);
  const r3 = rutaRevisada('r3', 'r2', r3Base.ruta, r3Base.equivalencias, r3Base.vueloAfectado);
  const migs = [r2, r3].map((r) => ({ de: r.revisionDe, a: r.rutaId, equivalencias: r.equivalencias, vueloAfectado: r.vueloAfectado }));
  const n = json(E.migrarItem({ kind: 'activity', id: 'a', tramo: 'r1:3', orden: 3, rutaId: 'r1' }, migs));
  assert.deepEqual([n.rutaId, n.tramo, n.orden], ['r3', 'r3:4', 4]);
});

/* ================= Parte 2: flujo completo en Chromium ================= */

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
console.info = () => {};

type Cuerpo = { response: string; resultados?: unknown };
async function preparar(respuestas: Cuerpo[]) {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 } });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;');
  const errores: string[] = [];
  p.on('pageerror', (e: Error) => errores.push(e.message));
  const cola = [...respuestas];
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => {
    const n = cola.length > 1 ? cola.shift()! : cola[0]!;
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(n) });
  });
  return { p, base, errores, cerrar: async () => { await b.close(); cerrar(); } };
}
async function buscar(p: any, base: string) {
  await p.goto(base + '/');
  await p.fill('#ideaViaje', 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero del 10 al 23 de marzo de 2027 para 2 personas');
  await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
  await p.waitForSelector('#destinos-ruta .dest-chip');
}
const irA = (p: any, ciudad: string) => p.click(`#destinos-ruta .dest-chip:has(.dest-nombre:text-is("${ciudad}"))`);
const elegirHotel = async (p: any) => { await p.click('#tab-hoteles'); await p.locator('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select').first().click(); };
const elegirActividad = async (p: any) => { await p.click('#tab-actividades'); await p.locator('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select').first().click(); };
const grupos = (p: any) => p.evaluate(() => [...document.querySelectorAll('#mogavel-trip-builder .mtb-grupo')].map((g) => ({
  ciudad: g.querySelector('.mtb-grupo-titulo')!.textContent,
  items: [...g.querySelectorAll('.mtb-item')].map((i) => ({ tipo: (i as HTMLElement).dataset.kind, aviso: i.querySelector('.mtb-aviso')?.textContent || null })),
})));
const chips = (p: any) => p.evaluate(() => [...document.querySelectorAll('#destinos-ruta .dest-chip .dest-nombre')].map((e) => e.textContent));
const enviar = async (p: any, texto: string) => { await p.fill('#chatMessage', texto); await p.click('#enviarSeguimiento'); };

test('Chromium: «incorpora Barranquilla y Cali» no pierde hoteles, actividades ni vuelo; las fechas desplazadas se avisan', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const base = inicial.hoteles.map((b: any) => b.tramo.rutaId)[0] as string;
  // La ruta de la simulación: Bogotá 3, Medellín 3, Cartagena 4, Eje Cafetero 3 (sus ciudades y órdenes salen de los bloques).
  const original = inicial.hoteles.map((b: any) => ({ orden: b.tramo.orden, ciudad: b.tramo.ciudad, dias: 3 }));
  const r = revisarRuta(original, 18, [{ accion: 'anadir', ciudad: 'Barranquilla', dias: 2, despuesDeOrden: 3 }, { accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 }]);
  assert.ok(r.ok);
  const rev = rutaRevisada('r-col-2', base, r.ruta, r.equivalencias, r.vueloAfectado);
  const t = await preparar([
    { response: 'Aquí tienes tu ruta.', resultados: inicial },
    { response: 'He incorporado Barranquilla y Cali.', resultados: { version: 1, vuelos: [], hoteles: [], actividades: [], ruta: [rev] } },
  ]);
  try {
    await buscar(t.p, t.base);
    // El vuelo (viaje abierto de la simulación) y un hotel en Bogotá, Medellín y Cartagena + una actividad en Medellín.
    await t.p.locator('#panel-vuelos .flight-card .mtb-select').first().click();
    for (const c of ['Bogotá', 'Medellín', 'Cartagena']) { await irA(t.p, c); await elegirHotel(t.p); }
    await irA(t.p, 'Medellín'); await elegirActividad(t.p);
    const antes = await grupos(t.p);
    assert.equal(antes.reduce((n: number, g: any) => n + g.items.length, 0), 5, 'vuelo + 3 hoteles + 1 actividad');

    await enviar(t.p, 'Incorpora Barranquilla y Cali');
    // Espera a que el turno del chat TERMINE: el botón de envío se deshabilita al hacer clic y solo vuelve a estar habilitado cuando ya se ha
    // aplicado la respuesta y la revisión de la ruta. Contar destinos no vale: antes y después de la revisión siguen siendo cuatro, así que
    // esa condición se cumplía al instante y la selección se leía antes de que llegara la respuesta (fallo intermitente en CI).
    await t.p.waitForFunction(() => {
      const boton = document.getElementById('enviarSeguimiento') as HTMLButtonElement | null;
      return !!boton && !boton.disabled && document.body.innerText.includes('He incorporado Barranquilla y Cali.');
    });

    const despues = await grupos(t.p);
    assert.equal(despues.reduce((n: number, g: any) => n + g.items.length, 0), 5, 'no se ha perdido ninguna selección');
    const porCiudad = Object.fromEntries(despues.filter((g: any) => g.ciudad).map((g: any) => [g.ciudad, g.items]));
    assert.deepEqual(porCiudad['Bogotá'].map((i: any) => [i.tipo, i.aviso]), [['hotel', null]], 'Bogotá no se movió: sin aviso');
    assert.deepEqual(porCiudad['Medellín'].map((i: any) => [i.tipo, i.aviso]), [['hotel', null], ['activity', null]].map((x: any) => x), 'Medellín tampoco');
    assert.equal(porCiudad['Cartagena'][0].tipo, 'hotel');
    assert.match(porCiudad['Cartagena'][0].aviso, /fechas de este destino han cambiado/, 'Cartagena sí se desplazó: se avisa, no se borra');
    // Sigue habiendo cuatro destinos con resultados (la ruta nueva aún no ha buscado Cali ni Barranquilla).
    assert.deepEqual(await chips(t.p), ['Bogotá', 'Medellín', 'Cartagena', 'Eje Cafetero']);
    // El vuelo se conserva: primera ciudad intacta, última intacta (se añadió en medio).
    assert.equal(await t.p.locator('#mogavel-trip-builder .mtb-item[data-kind="flight"]').count(), 1);
    assert.equal(await t.p.locator('#mogavel-trip-builder .mtb-item[data-kind="flight"] .mtb-aviso').count(), 0);
    // El destino desplazado avisa también en su sección de resultados.
    await irA(t.p, 'Cartagena'); await t.p.click('#tab-hoteles');
    assert.match(await t.p.locator('#panel-hoteles .multicity-section:not([hidden]) .estado-bloque').first().innerText(), /han cambiado las fechas de este destino/);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('Chromium: quitar una ciudad retira SU selección y conserva las demás; recargar mantiene el resultado', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const base = inicial.hoteles.map((b: any) => b.tramo.rutaId)[0] as string;
  const original = inicial.hoteles.map((b: any) => ({ orden: b.tramo.orden, ciudad: b.tramo.ciudad, dias: 3 }));
  const r = revisarRuta(original, 9, [{ accion: 'quitar', ciudad: 'Medellín' }]);
  assert.ok(r.ok);
  const rev = rutaRevisada('r-col-3', base, r.ruta, r.equivalencias, r.vueloAfectado);
  const t = await preparar([
    { response: 'Ruta.', resultados: inicial },
    { response: 'He quitado Medellín.', resultados: { version: 1, vuelos: [], hoteles: [], actividades: [], ruta: [rev] } },
  ]);
  try {
    await buscar(t.p, t.base);
    for (const c of ['Bogotá', 'Medellín', 'Eje Cafetero']) { await irA(t.p, c); await elegirHotel(t.p); }
    await enviar(t.p, 'Quita Medellín');
    await t.p.waitForFunction(() => document.querySelectorAll('#destinos-ruta .dest-chip').length === 3);
    assert.deepEqual(await chips(t.p), ['Bogotá', 'Cartagena', 'Eje Cafetero']);
    assert.deepEqual((await grupos(t.p)).map((g: any) => g.ciudad), ['Bogotá', 'Eje Cafetero']);
    // Tras recargar la página la selección migrada se conserva (sessionStorage).
    await t.p.reload();
    await t.p.waitForSelector('#destinos-ruta .dest-chip');
    assert.deepEqual((await grupos(t.p)).map((g: any) => g.ciudad), ['Bogotá', 'Eje Cafetero']);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});
