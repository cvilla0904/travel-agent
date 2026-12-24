// Selector de fechas del buscador en Chromium REAL contra el frontend real: calendario de rango, campos editables a mano y
// «Solo ida» propagado a /api/chat. /api/chat se intercepta (sin red ni proveedores): comprueba lo que Mogavel ENVÍA, no lo que
// respondería Apify.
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

// Fechas relativas a hoy (el calendario no admite días pasados): el test no caduca.
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mas = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const IDA = mas(40), VUELTA = mas(43), ANTES = mas(30);

async function preparar(contexto: Record<string, unknown> = { viewport: { width: 1280, height: 900 } }) {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext(contexto);
  const p = await ctx.newPage();
  const errores: string[] = [];
  p.on('pageerror', (e: Error) => errores.push(e.message));
  const peticiones: any[] = [];
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => {
    peticiones.push(JSON.parse(r.request().postData() || '{}'));
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'Respuesta ficticia' }) });
  });
  await p.goto(base + '/');
  return { p, base, peticiones, errores, cerrar: async () => { await b.close(); cerrar(); } };
}

/** Pulsa un día del calendario, avanzando de mes hasta que esté en pantalla. */
async function elegirDia(p: any, fecha: string) {
  for (let i = 0; i < 30; i++) {
    const dia = p.locator(`.cal-dia[data-fecha="${fecha}"]`);
    if (await dia.count()) { await dia.click(); return; }
    await p.click('.cal-flecha:last-child');
  }
  throw new Error('No se encontró el día ' + fecha);
}
const abierto = (p: any) => p.locator('.cal-rango').isVisible();
const titulo = (p: any) => p.locator('.cal-titulo').innerText();
const visible = (p: any, id: string) => p.locator(`label:has(#${id})`).isVisible();

async function buscarYEsperar(t: any) {
  await Promise.all([t.p.waitForURL('**/resultados.html**'), t.p.evaluate(() => (globalThis as any).buscarViaje())]);
  await t.p.waitForSelector('#conversacion .conv-msg');
}

test('estado inicial: ida y vuelta por defecto, casilla «Solo ida» visible y desmarcada, calendario cerrado, dos campos visibles', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    assert.equal(await t.p.isChecked('#soloIda'), false);
    assert.equal(await t.p.locator('label.solo-ida').innerText(), 'Solo ida');
    assert.equal(await visible(t.p, 'ida'), true);
    assert.equal(await visible(t.p, 'vuelta'), true);
    assert.equal(await abierto(t.p), false);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('1–2) un mismo calendario: al elegir la ida pasa solo a la vuelta, muestra el intervalo y rellena los dos campos visibles', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.click('#ida');
    assert.equal(await abierto(t.p), true);
    assert.match(await titulo(t.p), /fecha de ida/);
    await elegirDia(t.p, IDA);
    assert.equal(await t.p.inputValue('#ida'), IDA);
    assert.equal(await abierto(t.p), true, 'sigue abierto: ahora toca la vuelta');
    assert.match(await titulo(t.p), /fecha de vuelta/);
    // Los días anteriores a la ida no se pueden elegir como vuelta.
    assert.equal(await t.p.locator(`.cal-dia[data-fecha="${ANTES}"]`).count() ? await t.p.locator(`.cal-dia[data-fecha="${ANTES}"]`).isDisabled() : true, true);
    await elegirDia(t.p, VUELTA);
    assert.equal(await t.p.inputValue('#vuelta'), VUELTA);
    assert.equal(await abierto(t.p), false, 'se cierra al completar el rango');
    // Reabrir: el intervalo completo está marcado (3 noches → 2 días intermedios).
    await t.p.click('#ida');
    await t.p.waitForSelector('.cal-dia.is-inicio');
    assert.equal(await t.p.locator('.cal-dia.is-inicio').count(), 1);
    assert.equal(await t.p.locator('.cal-dia.is-fin').count(), 1);
    assert.equal(await t.p.locator('.cal-dia.is-rango').count(), 2);
    assert.match(await t.p.locator('.cal-resumen').innerText(), /3 noches/);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('en la fase de vuelta los días anteriores a la ida están deshabilitados y no se pueden pulsar', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.click('#ida');
    await elegirDia(t.p, IDA);
    const anterior = t.p.locator(`.cal-dia[data-fecha="${mas(39)}"]`);
    await anterior.waitFor({ state: 'attached' }).catch(() => {});
    if (await anterior.count()) { assert.equal(await anterior.isDisabled(), true); await anterior.click({ force: true }).catch(() => {}); }
    assert.equal(await t.p.inputValue('#vuelta'), '', 'no se ha fijado ninguna vuelta');
    assert.equal(await t.p.locator(`.cal-dia[data-fecha="${IDA}"]`).isDisabled(), false);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('3) modificar la ida con el calendario: si la vuelta queda antes de la nueva ida se borra y se vuelve a pedir', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.fill('#ida', IDA); await t.p.fill('#vuelta', VUELTA);
    await t.p.click('#ida');
    await elegirDia(t.p, mas(50));
    assert.equal(await t.p.inputValue('#ida'), mas(50));
    assert.equal(await t.p.inputValue('#vuelta'), '', 'nunca queda una vuelta anterior a la ida');
    assert.match(await titulo(t.p), /fecha de vuelta/);
    await elegirDia(t.p, mas(52));
    assert.equal(await t.p.inputValue('#vuelta'), mas(52));
  } finally { await t.cerrar(); }
});

test('4) modificar la vuelta con el calendario sin tocar la ida', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.fill('#ida', IDA); await t.p.fill('#vuelta', VUELTA);
    await t.p.click('#vuelta');
    assert.match(await titulo(t.p), /fecha de vuelta/);
    await elegirDia(t.p, mas(46));
    assert.equal(await t.p.inputValue('#ida'), IDA);
    assert.equal(await t.p.inputValue('#vuelta'), mas(46));
  } finally { await t.cerrar(); }
});

test('3–5) edición manual: se puede teclear cada fecha, y una vuelta anterior a la ida se marca, se avisa y NO se busca', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.fill('#destino', 'Bratislava');
    await t.p.fill('#ida', IDA);
    await t.p.fill('#vuelta', VUELTA);
    assert.equal(await t.p.inputValue('#ida'), IDA);
    assert.equal(await t.p.inputValue('#vuelta'), VUELTA);
    // Ida movida detrás de la vuelta a mano.
    await t.p.fill('#ida', mas(60));
    assert.equal(await t.p.getAttribute('#vuelta', 'aria-invalid'), 'true');
    assert.match(await t.p.locator('#fechasError').innerText(), /no puede ser anterior/);
    await t.p.evaluate(() => (globalThis as any).buscarViaje());
    await t.p.waitForTimeout(300);
    assert.equal(t.peticiones.length, 0, 'no se llamó a /api/chat');
    assert.match(await t.p.locator('#results').innerText(), /no puede ser anterior a la fecha de ida/);
    // Corregida la vuelta, desaparece el aviso.
    await t.p.fill('#vuelta', mas(63));
    assert.equal(await t.p.getAttribute('#vuelta', 'aria-invalid'), null);
    assert.equal(await t.p.locator('#fechasError').isVisible(), false);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

for (const [nombre, ida, vuelta, patron] of [
  ['ida pasada', '2020-01-01', '2020-01-05', /anterior a hoy/],
  ['vuelta sin ida', '', VUELTA, /Indica la fecha de ida/],
] as const) {
  test(`5) fechas incorrectas (${nombre}): no se llama al backend y se explica`, { skip: omitir }, async () => {
    const t = await preparar();
    try {
      await t.p.fill('#destino', 'Bratislava');
      if (ida) await t.p.fill('#ida', ida);
      if (vuelta) await t.p.fill('#vuelta', vuelta);
      await t.p.evaluate(() => (globalThis as any).buscarViaje());
      await t.p.waitForTimeout(300);
      assert.equal(t.peticiones.length, 0);
      assert.match(await t.p.locator('#results').innerText(), patron);
    } finally { await t.cerrar(); }
  });
}

test('6) «Solo ida»: oculta la vuelta, conserva la ida, avisa; al desmarcar la vuelta reaparece con su valor', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.fill('#ida', IDA); await t.p.fill('#vuelta', VUELTA);
    await t.p.check('#soloIda');
    assert.equal(await visible(t.p, 'vuelta'), false);
    assert.equal(await t.p.inputValue('#ida'), IDA, 'conserva la ida');
    assert.equal(await t.p.locator('#fechasAviso').isVisible(), true);
    // El calendario pide una sola fecha y se cierra al elegirla.
    await t.p.click('#ida');
    assert.match(await titulo(t.p), /fecha de ida/);
    assert.match(await t.p.locator('.cal-resumen').innerText(), /^Solo ida/);
    await elegirDia(t.p, mas(41));
    assert.equal(await t.p.inputValue('#ida'), mas(41));
    assert.equal(await abierto(t.p), false);
    assert.equal(await t.p.locator('.cal-dia.is-rango').count(), 0);
    await t.p.uncheck('#soloIda');
    assert.equal(await visible(t.p, 'vuelta'), true);
    assert.equal(await t.p.inputValue('#ida'), mas(41));
    assert.equal(await t.p.inputValue('#vuelta'), VUELTA, 'la vuelta que había vuelve a mostrarse');
    assert.equal(await t.p.locator('#fechasAviso').isVisible(), false);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('7) «Solo ida» llega al backend: tipoViaje=solo_ida, sin fecha de vuelta, en el mensaje y en cada seguimiento', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.fill('#origen', 'Madrid');
    await t.p.fill('#destino', 'Bratislava');
    // Se sale del campo de destino: su desplegable de sugerencias (respuesta asíncrona de /api/geo) no debe quedar encima de los controles siguientes.
    await t.p.press('#destino', 'Tab');
    await t.p.waitForFunction(() => !document.querySelector('.city-suggestions.is-open, [role=listbox].is-open'));
    await t.p.fill('#ida', IDA); await t.p.fill('#vuelta', VUELTA); // la vuelta escrita antes NO debe viajar
    await t.p.check('#soloIda');
    await buscarYEsperar(t);
    assert.equal(t.peticiones.length, 1);
    const b = t.peticiones[0];
    assert.equal(b.tipoViaje, 'solo_ida');
    assert.equal(b.modo, 'complete');
    assert.match(b.message, /solo ida/i);
    assert.match(b.message, new RegExp(IDA));
    assert.doesNotMatch(b.message, new RegExp(VUELTA), 'la vuelta oculta no viaja');
    assert.doesNotMatch(b.message, /del .* al /);
    // El estado guardado para la página de resultados lo conserva.
    const estado = await t.p.evaluate(() => JSON.parse(sessionStorage.getItem('mogavel:search:v1') || '{}'));
    assert.equal(estado.formulario?.tipoViaje, 'solo_ida');
    assert.equal(estado.formulario?.vuelta, '');
    // Seguimiento desde el chat de resultados: el tipo de viaje viaja también en cada mensaje posterior.
    await t.p.waitForFunction(() => !(document.getElementById('enviarSeguimiento') as HTMLButtonElement | null)?.disabled);
    await t.p.fill('#chatMessage', 'Prefiero por la tarde');
    await t.p.click('#enviarSeguimiento');
    await t.p.waitForFunction(() => true);
    for (let i = 0; i < 40 && t.peticiones.length < 2; i++) await t.p.waitForTimeout(100);
    assert.equal(t.peticiones.length, 2);
    assert.equal(t.peticiones[1].tipoViaje, 'solo_ida');
    assert.equal(t.peticiones[1].busquedaInicial, undefined);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('7) ida y vuelta (por defecto) envía tipoViaje=ida_vuelta con ambas fechas; hoteles y actividades no envían tipo de viaje', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    await t.p.fill('#origen', 'Madrid'); await t.p.fill('#destino', 'Bratislava');
    await t.p.fill('#ida', IDA); await t.p.fill('#vuelta', VUELTA);
    await buscarYEsperar(t);
    assert.equal(t.peticiones[0].tipoViaje, 'ida_vuelta');
    assert.match(t.peticiones[0].message, new RegExp(`del ${IDA} al ${VUELTA}`));
  } finally { await t.cerrar(); }
  for (const modo of ['hotels', 'activities'] as const) {
    const u = await preparar();
    try {
      await u.p.click(`.search-tab[data-mode="${modo}"]`);
      assert.equal(await u.p.locator('#fechasCabecera').isVisible(), false, `${modo}: la casilla no aplica`);
      await u.p.fill('#destino', 'Bruselas');
      if (modo === 'hotels') { await u.p.fill('#ida', IDA); await u.p.fill('#vuelta', VUELTA); }
      await buscarYEsperar(u);
      assert.equal(u.peticiones[0].tipoViaje, undefined, `${modo}: sin tipoViaje`);
      assert.equal(u.peticiones[0].modo, modo);
      if (modo === 'hotels') assert.deepEqual(u.peticiones[0].fechas, { entrada: IDA, salida: VUELTA });
    } finally { await u.cerrar(); }
  }
});

test('8) los modos actuales siguen igual: «Solo vuelos» y «Viaje completo» muestran la casilla; «Solo hoteles» usa entrada/salida con noche mínima en el calendario', { skip: omitir }, async () => {
  const t = await preparar();
  try {
    for (const modo of ['flights', 'complete'] as const) {
      await t.p.click(`.search-tab[data-mode="${modo}"]`);
      assert.equal(await t.p.locator('#fechasCabecera').isVisible(), true, modo);
      assert.equal(await visible(t.p, 'vuelta'), true, modo);
    }
    // «Solo ida» marcado y cambio a hoteles: el modo hoteles pide salida (no se arrastra la casilla).
    await t.p.check('#soloIda');
    await t.p.click('.search-tab[data-mode="hotels"]');
    assert.equal(await visible(t.p, 'vuelta'), true, 'hoteles necesita fecha de salida');
    assert.equal(await t.p.locator('label:has(#vuelta)').evaluate((l: HTMLElement) => (l.firstChild as Text).nodeValue), 'Fecha de salida');
    // En hoteles la salida debe ser al menos un día después de la entrada.
    await t.p.click('#ida');
    await elegirDia(t.p, IDA);
    assert.equal(await t.p.locator(`.cal-dia[data-fecha="${IDA}"]`).isDisabled(), true, 'misma fecha de salida: no permitida en hoteles');
    for (let i = 0; i < 30 && !(await t.p.locator(`.cal-dia[data-fecha="${mas(41)}"]`).count()); i++) await t.p.click('.cal-flecha:last-child'); assert.equal(await t.p.locator(`.cal-dia[data-fecha="${mas(41)}"]`).isDisabled(), false);
    await t.p.click('.search-tab[data-mode="flights"]');
    assert.equal(await visible(t.p, 'vuelta'), false, 'de vuelta a vuelos, la casilla sigue marcada');
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});

test('móvil (390 px, táctil): casilla visible, calendario de un mes dentro de la pantalla y sin desbordamiento horizontal', { skip: omitir }, async () => {
  const t = await preparar({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  try {
    assert.equal(await t.p.locator('#fechasCabecera').isVisible(), true);
    await t.p.tap('#ida');
    await t.p.waitForSelector('.cal-rango', { state: 'visible' });
    assert.equal(await t.p.locator('.cal-mes').count(), 1, 'un solo mes en pantallas estrechas');
    const caja = await t.p.locator('.cal-rango').boundingBox();
    assert.ok(caja && caja.x >= 0 && caja.x + caja.width <= 390 + 1, `dentro del ancho de pantalla: ${JSON.stringify(caja)}`);
    assert.equal(await t.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, 'sin scroll horizontal');
    assert.equal(await t.p.locator('#ida').evaluate((i: HTMLInputElement) => i.readOnly), true, 'en táctil el calendario sustituye al selector nativo');
    await elegirDia(t.p, IDA);
    await elegirDia(t.p, VUELTA);
    assert.equal(await t.p.inputValue('#ida'), IDA);
    assert.equal(await t.p.inputValue('#vuelta'), VUELTA);
    await t.p.check('#soloIda');
    assert.equal(await visible(t.p, 'vuelta'), false);
    assert.deepEqual(t.errores, []);
  } finally { await t.cerrar(); }
});
