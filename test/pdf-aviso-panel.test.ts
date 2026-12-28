// Aviso visual del PDF dentro del panel «Tu selección» (Chromium real, API simulada, sin red ni créditos).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { respuestaInicial } from './utils/ruta-colombia.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
console.info = () => {};
const PDF = Buffer.from('%PDF-1.4\n%simulado-aviso\n');
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mas = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const IDA = mas(60), VUELTA = mas(73), IDA2 = mas(90), VUELTA2 = mas(101);
const IDEA = 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero para 2 personas';
const SHOTS = process.env.MOGAVEL_SHOTS || '';

/** Pulsa un día del calendario real del buscador, avanzando de mes hasta que esté en pantalla. */
async function elegirDia(p: any, fecha: string) {
  for (let i = 0; i < 30; i++) {
    const dia = p.locator(`.cal-dia[data-fecha="${fecha}"]`);
    if (await dia.count()) { await dia.click(); return; }
    await p.click('.cal-flecha:last-child');
  }
  throw new Error('No se encontró el día ' + fecha);
}

async function entorno(viewport: { width: number; height: number }) {
  const inicial = await respuestaInicial();
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport, acceptDownloads: true });
  const p = await ctx.newPage();
  const errores: string[] = [];
  p.on('pageerror', (e: Error) => errores.push(e.message));
  await p.addInitScript('window.__name = (f) => f;');
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  await p.route('**/api/chat', (r: any) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'Ruta lista.', resultados: inicial }) }));
  const pdf = { llamadas: 0, cuerpos: [] as any[] };
  await p.route('**/api/pdf', (r: any) => { pdf.llamadas++; pdf.cuerpos.push(JSON.parse(r.request().postData() ?? '{}')); r.fulfill({ status: 200, contentType: 'application/pdf', body: PDF }); });
  /** Búsqueda con el formulario REAL de la portada: idea + (opcional) fechas elegidas en el calendario + botón «Crear mi viaje». */
  const buscar = async (fechas?: { ida: string; vuelta: string }) => {
    if (!p.url().startsWith(base)) await p.goto(base + '/');
    else if (!p.url().includes('resultados')) await p.goto(base + '/');
    await p.fill('#ideaViaje', IDEA);
    if (fechas) {
      await p.click('#ida'); await elegirDia(p, fechas.ida); await elegirDia(p, fechas.vuelta);
      assert.equal(await p.inputValue('#ida'), fechas.ida); assert.equal(await p.inputValue('#vuelta'), fechas.vuelta);
    }
    await Promise.all([p.waitForURL('**/resultados.html**'), p.click('button.primary:has-text("Crear mi viaje")')]);
    await p.waitForSelector('#conversacion .rsb-card');
  };
  const portada = async () => { await p.goto(base + '/'); };
  const elegir = async () => {
    await p.click('#tab-vuelos').catch(() => {});
    await p.click('#panel-vuelos .flight-card .mtb-select >> nth=0');
    await p.click('#tab-hoteles'); await p.click('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select >> nth=0');
    await p.click('#tab-actividades'); await p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=0');
  };
  const continuar = async () => { await p.evaluate(() => (document.querySelector('#mogavel-trip-builder .mtb-continue') as HTMLElement).click()); await p.waitForSelector('#conversacion .conv-propuesta'); };
  const aviso = '#mogavel-trip-builder .mtb-pdf';
  const hayAviso = async () => (await p.$(aviso)) !== null && await p.isVisible(aviso);
  const esperar = (ms = 700) => p.waitForTimeout(ms);
  const foto = async (nombre: string) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, nombre + '.png') }); };
  const fin = async () => { await b.close(); await cerrar(); };
  return { p, base, pdf, errores, buscar, portada, elegir, continuar, aviso, hayAviso, esperar, foto, fin };
}

test('ESCRITORIO 1280: con selección + fechas del buscador + itinerario aparece; sin PDF hasta pulsar; una sola petición correcta; sin recordatorio textual', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar({ ida: IDA, vuelta: VUELTA });
    await e.esperar();
    assert.equal(await e.hayAviso(), false, 'sin selección no hay aviso');
    await e.elegir(); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'con selección y fechas pero SIN itinerario generado no hay aviso');
    await e.continuar(); await e.esperar();
    assert.equal(await e.hayAviso(), true, 'selección + fechas + itinerario: aparece');
    assert.equal((await e.p.textContent(e.aviso + ' .mtb-pdf-titulo'))?.trim(), 'Tu itinerario completo en PDF');
    assert.match(await e.p.textContent(e.aviso + ' .mtb-pdf-texto') ?? '', /vuelos, alojamientos, actividades y presupuesto/);
    assert.equal((await e.p.textContent(e.aviso + ' .mtb-pdf-btn'))?.trim(), 'Descargar mi viaje en PDF');
    assert.equal(await e.p.locator('.mpdf-recordatorio').count(), 0, 'el recordatorio textual ya no existe');
    assert.equal(await e.p.locator(e.aviso).count(), 1, 'una sola tarjeta');
    const caja = await e.p.locator(e.aviso).boundingBox(); const panel = await e.p.locator('#mogavel-trip-builder').boundingBox();
    assert.ok(caja && panel && caja.x >= panel.x - 1 && caja.x + caja.width <= panel.x + panel.width + 1 && caja.y >= panel.y - 1 && caja.y + caja.height <= panel.y + panel.height + 1, 'queda dentro del panel');
    await e.foto('escritorio-1280-aviso');
    assert.equal(e.pdf.llamadas, 0, 'ninguna petición a /api/pdf antes de pulsar');
    const seleccion = await e.p.evaluate(() => (window as any).MogavelTripBuilder.seleccionPdf());
    const [descarga] = await Promise.all([e.p.waitForEvent('download'), e.p.click(e.aviso + ' .mtb-pdf-btn')]);
    assert.match(descarga.suggestedFilename(), /\.pdf$/);
    const bytes = fs.readFileSync(await descarga.path());
    assert.equal(bytes.toString('latin1'), PDF.toString('latin1'), 'se descarga exactamente el PDF recibido del servidor');
    await e.esperar();
    assert.equal(e.pdf.llamadas, 1, 'exactamente una petición');
    const c = e.pdf.cuerpos[0];
    assert.equal(c.viaje.fechaIda, IDA); assert.equal(c.viaje.fechaVuelta, VUELTA);
    assert.deepEqual(c.seleccion.map((x: any) => x.id).sort(), seleccion.items.map((x: any) => x.id).sort(), 'el PDF pedido corresponde a la selección mostrada');
    assert.ok(!/"price"|"importe"|"total"/i.test(JSON.stringify(c)), 'sin importes en la petición');
    await e.esperar(400);
    assert.equal(await e.hayAviso(), true, 'tras descargar, la tarjeta sigue mostrando el enlace del resultado');
    assert.deepEqual(e.errores, []);
  } finally { await e.fin(); }
});

test('no aparece si faltan fechas, selección o itinerario (fechas vacías en el formulario real)', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar();   // sin tocar las fechas del buscador
    await e.elegir(); await e.continuar(); await e.esperar();
    assert.equal(await e.p.evaluate(() => (window as any).MogavelPdf.itinerarioListo()), true, 'hay itinerario');
    assert.equal(await e.hayAviso(), false, 'sin fechas no hay aviso');
    await e.p.evaluate(() => (window as any).MogavelTripBuilder.reset()); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'sin selección tampoco');
    assert.equal(e.pdf.llamadas, 0);
  } finally { await e.fin(); }
});

test('cierre: queda oculto para esa selección y fechas, persiste al recargar y NO hay límite de cierres', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar({ ida: IDA, vuelta: VUELTA }); await e.elegir(); await e.continuar(); await e.esperar();
    assert.equal(await e.hayAviso(), true);
    await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
    assert.equal(await e.hayAviso(), false, 'se cierra');
    await e.p.evaluate(() => document.dispatchEvent(new CustomEvent('mogavel:seleccion'))); await e.esperar();
    assert.equal(await e.hayAviso(), false, 'no insiste mientras el viaje sigue igual');
    await e.p.reload(); await e.p.waitForSelector('#conversacion .conv-propuesta'); await e.esperar(900);
    assert.equal(await e.hayAviso(), false, 'el cierre persiste tras recargar la página');
    // Cambios reales de selección (quitar y volver a añadir la actividad desde las tarjetas). Cada cambio hace reaparecer el aviso y
    // cada cierre vuelve a ocultarlo: tres ciclos completos, sin tope de cierres.
    const quitar = () => e.p.evaluate(() => { const b = document.querySelector('#mogavel-trip-builder .mtb-item[data-kind="activity"] .mtb-remove') as HTMLElement | null; if (!b) throw new Error('sin actividad que quitar'); b.click(); });
    const poner = async () => { await e.p.click('#tab-actividades'); await e.p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=0'); };
    for (let ciclo = 1; ciclo <= 3; ciclo++) {
      await quitar(); await e.esperar(900);
      assert.equal(await e.hayAviso(), true, `ciclo ${ciclo}: reaparece al quitar la actividad`);
      await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
      assert.equal(await e.hayAviso(), false, `ciclo ${ciclo}: cerrado`);
      await poner(); await e.esperar(900);
      assert.equal(await e.hayAviso(), true, `ciclo ${ciclo}: reaparece al volver a añadirla`);
      await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
      assert.equal(await e.hayAviso(), false, `ciclo ${ciclo}: cerrado otra vez`);
    }
    assert.equal(e.pdf.llamadas, 0);
  } finally { await e.fin(); }
});

test('FECHAS REALES: se cambian en el calendario de la portada, se busca de nuevo y el aviso se actualiza con las fechas nuevas (navegador, sin eventos manuales)', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar({ ida: IDA, vuelta: VUELTA }); await e.elegir(); await e.continuar(); await e.esperar();
    assert.equal(await e.hayAviso(), true, 'primer viaje: aparece');
    const sesion1 = await e.p.evaluate(() => (window as any).MogavelEstado.leer().sessionId);
    await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
    assert.equal(await e.hayAviso(), false);
    // El usuario vuelve a la portada, cambia las fechas EN EL CALENDARIO y vuelve a buscar.
    await e.portada();
    await e.p.fill('#ideaViaje', IDEA);
    await e.p.click('#ida'); await elegirDia(e.p, IDA2); await elegirDia(e.p, VUELTA2);
    assert.equal(await e.p.inputValue('#ida'), IDA2);
    await Promise.all([e.p.waitForURL('**/resultados.html**'), e.p.click('button.primary:has-text("Crear mi viaje")')]);
    await e.p.waitForSelector('#conversacion .rsb-card');
    const est = await e.p.evaluate(() => (window as any).MogavelEstado.leer());
    assert.notEqual(est.sessionId, sesion1, 'es una búsqueda nueva');
    assert.equal(est.formulario.ida, IDA2); assert.equal(est.formulario.vuelta, VUELTA2);
    await e.elegir(); await e.continuar(); await e.esperar(900);
    assert.equal(await e.hayAviso(), true, 'con otras fechas el aviso vuelve a aparecer');
    const [d] = await Promise.all([e.p.waitForEvent('download'), e.p.click(e.aviso + ' .mtb-pdf-btn')]);
    assert.match(d.suggestedFilename(), /\.pdf$/);
    assert.equal(e.pdf.llamadas, 1);
    assert.equal(e.pdf.cuerpos[0].viaje.fechaIda, IDA2); assert.equal(e.pdf.cuerpos[0].viaje.fechaVuelta, VUELTA2, 'el PDF usa las fechas nuevas');
  } finally { await e.fin(); }
});

test('FECHAS REALES (misma sesión): un cambio del formulario guardado emite el evento real de estado y reaparece el aviso cerrado', { skip: omitir }, async () => {
  const e = await entorno({ width: 1280, height: 900 });
  try {
    await e.buscar({ ida: IDA, vuelta: VUELTA }); await e.elegir(); await e.continuar(); await e.esperar();
    await e.p.click(e.aviso + ' .mtb-pdf-cerrar'); await e.esperar(300);
    assert.equal(await e.hayAviso(), false);
    // Escritura real por la API pública de MogavelEstado (la misma que usa la portada), con la MISMA sesión y fechas distintas.
    await e.p.evaluate((f: any) => {
      const E = (window as any).MogavelEstado; const d = E.leer();
      E.iniciar({ sessionId: d.sessionId, mensaje: d.mensaje, modo: d.modo, formulario: { ...d.formulario, ida: f.ida, vuelta: f.vuelta } });
    }, { ida: IDA2, vuelta: VUELTA2 });
    await e.esperar(900);
    assert.equal(await e.hayAviso(), true, 'fechas nuevas → combinación nueva → vuelve');
  } finally { await e.fin(); }
});

for (const [nombre, vp] of [['ESCRITORIO 1280', { width: 1280, height: 900 }], ['MÓVIL 390', { width: 390, height: 800 }]] as const) {
  test(`${nombre}: panel plegado y desplegado, sin tapar conversación, resultados ni botones; descarga el PDF correcto con una sola petición`, { skip: omitir }, async () => {
    const e = await entorno(vp);
    const movil = vp.width <= 700;
    try {
      await e.buscar({ ida: IDA, vuelta: VUELTA }); await e.elegir(); await e.continuar(); await e.esperar(900);
      const panel = e.p.locator('#mogavel-trip-builder');
      const plegado = async () => ((await panel.getAttribute('class')) ?? '').includes('mtb-collapsed');
      const rect = async (sel: string) => e.p.locator(sel).first().boundingBox();
      const solapa = (a: any, b: any) => !!a && !!b && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      const sinDesborde = async () => e.p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

      // PLEGADO
      if (!(await plegado())) await e.p.click('#mogavel-trip-builder .mtb-head');
      await e.esperar(300);
      assert.equal(await plegado(), true);
      if (movil) { assert.equal(await e.p.isVisible(e.aviso), false, 'móvil plegado: solo la marca'); assert.equal(await e.p.isVisible('#mogavel-trip-builder .mtb-pdf-pill'), true); }
      else { assert.equal(await e.hayAviso(), true, 'escritorio plegado: la tarjeta sigue a la vista'); assert.equal(await e.p.isVisible('#mogavel-trip-builder .mtb-pdf-pill'), false); }
      await e.foto(nombre.toLowerCase().replace(/ /g, '-') + '-plegado');
      assert.ok(await sinDesborde(), 'sin desplazamiento horizontal (plegado)');

      // Al final de la página, el panel no debe tapar la entrada del chat ni su botón de enviar.
      await e.p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await e.esperar(300);
      const pb1 = await rect('#mogavel-trip-builder');
      for (const sel of ['#chatMessage', '.chat-input button']) {
        assert.ok(await e.p.locator(sel).count(), `existe ${sel}`);
        const r = await rect(sel); assert.ok(r, `${sel} tiene caja`);
        assert.ok(!solapa(pb1, r), `plegado: el panel no tapa ${sel}`);
      }

      // DESPLEGADO
      if (await plegado()) await e.p.click('#mogavel-trip-builder .mtb-head');
      await e.esperar(400);
      assert.equal(await plegado(), false);
      assert.equal(await e.hayAviso(), true, 'desplegado se ve la tarjeta');
      assert.equal(await e.p.isVisible('#mogavel-trip-builder .mtb-pdf-pill'), false);
      await e.foto(nombre.toLowerCase().replace(/ /g, '-') + '-desplegado');
      const caja = await rect(e.aviso); const pb = await rect('#mogavel-trip-builder');
      assert.ok(caja && pb && caja.y >= pb.y - 1 && caja.y + caja.height <= vp.height && caja.y + caja.height <= pb.y + pb.height, 'la tarjeta se ve entera, sin desplazar el panel');
      assert.ok(caja && pb && caja.x >= pb.x - 1 && caja.x + caja.width <= pb.x + pb.width + 1, 'la tarjeta cabe en el ancho del panel');
      assert.ok(pb.x >= 0 && pb.x + pb.width <= vp.width + 1 && pb.y >= 0 && pb.y + pb.height <= vp.height + 1, 'el panel no se sale de la pantalla');
      assert.ok(await sinDesborde(), 'sin desplazamiento horizontal (desplegado)');
      // El contenido del panel (selección, total, continuar) sigue siendo alcanzable: la tarjeta no se superpone a esos bloques.
      for (const sel of ['#mogavel-trip-builder .mtb-items', '#mogavel-trip-builder .mtb-total', '#mogavel-trip-builder .mtb-continue']) {
        if (await e.p.isVisible(sel)) assert.ok(!solapa(caja, await rect(sel)), `la tarjeta no se superpone a ${sel}`);
      }
      if (movil) {
        const btn = await rect(e.aviso + ' .mtb-pdf-btn'); const x = await rect(e.aviso + ' .mtb-pdf-cerrar');
        assert.ok(btn && btn.height >= 44, 'botón táctil ≥ 44 px'); assert.ok(x && x.width >= 32 && x.height >= 32, 'cierre pulsable');
      }
      assert.equal(e.pdf.llamadas, 0, 'ninguna petición antes de pulsar');

      // DESCARGA
      const [d] = await Promise.all([e.p.waitForEvent('download'), e.p.click(e.aviso + ' .mtb-pdf-btn')]);
      assert.equal(fs.readFileSync(await d.path()).toString('latin1'), PDF.toString('latin1'), 'el archivo es el PDF recibido');
      await e.esperar(500);
      assert.equal(e.pdf.llamadas, 1, 'una sola petición');
      assert.equal(e.pdf.cuerpos[0].viaje.fechaIda, IDA);
      await e.foto(nombre.toLowerCase().replace(/ /g, '-') + '-tras-descarga');
      assert.deepEqual(e.errores, []);
    } finally { await e.fin(); }
  });
}

test('el aviso no genera PDF por sí mismo, reutiliza generarEn y no tiene límite de cierres (código)', () => {
  const js = fs.readFileSync(path.join(root, 'public/pdf-viaje.js'), 'utf8');
  assert.match(js, /await generarEn\(salida, \{ descargar: true \}\)/);
  const decide = js.slice(js.indexOf('function decidirAviso'), js.indexOf('function quitarAviso'));
  assert.doesNotMatch(decide, /fetch\(|generar\(|generarEn\(/, 'decidir si se muestra no llama al servidor');
  assert.doesNotMatch(js, /RECORDATORIO_TEXTO|mpdf-recordatorio|AVISO_MAX_CIERRES|cierres|mogavel:fechas/);
  const res = fs.readFileSync(path.join(root, 'public/resultados.js'), 'utf8');
  assert.doesNotMatch(res, /MogavelPdf\.recordatorio/);
});
