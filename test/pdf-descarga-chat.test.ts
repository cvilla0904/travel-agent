// Descarga del PDF desde la propuesta final y desde el chat: UN solo mecanismo (public/pdf-viaje.js → POST /api/pdf → atenderPdf).
// Chromium real; /api/chat y /api/pdf usan la lógica REAL del servidor (peticion-pdf.ts, atenderPdf) con un almacén en memoria. Sin OpenAI ni Apify.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { respuestaInicial, RUTA } from './utils/ruta-colombia.ts';
import { RESULTADOS_BCN_CTG, instantaneaBcnCtg } from './utils/muestra-barcelona-cartagena.ts';
import { esPeticionPdf, respuestaPeticionPdf } from '../src/services/peticion-pdf.ts';
import { atenderPdf, cabecerasPdf } from '../src/services/pdf-endpoint.ts';
import { guardarResultados } from '../src/services/resultados-verificables.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
console.info = () => {};
const clonar = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const memoria = () => { const m = new Map<string, unknown>(); return { m, a: { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: unknown) => { m.set(k, v); } } }; };
const textoPdf = (buf: Buffer) => { const f = path.join(os.tmpdir(), `dl-${process.pid}-${Date.now()}.pdf`); fs.writeFileSync(f, buf); try { return execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' '); } finally { fs.rmSync(f, { force: true }); } };

// ---------- Detección de la petición (determinista, sin IA) ----------
test('CHAT: frases de descarga del PDF se reconocen; las que no lo piden, no', () => {
  for (const t of ['Quiero descargar mi viaje en PDF', 'Prepárame un documento con todo el viaje', 'Genera un PDF con el itinerario, los vuelos, los hoteles y el presupuesto',
    'dame el pdf del viaje', 'puedes crear un PDF de mi propuesta?', 'Descargar mi viaje', 'Exporta el itinerario en pdf', 'quiero un documento con el itinerario y el presupuesto'])
    assert.equal(esPeticionPdf(t), true, t);
  for (const t of ['Busca vuelos de Madrid a Bogotá', 'No quiero un PDF', 'sin pdf, gracias', 'Cámbiame el hotel de Medellín', 'qué es un PDF', 'Busca actividades en Cartagena', '', 'documento de identidad necesario para Colombia?'])
    assert.equal(esPeticionPdf(t), false, t);
  assert.equal(esPeticionPdf(undefined), false);
  // La web añade el contexto de la selección al mensaje (trip-builder.js contexto): no debe impedir ni provocar la detección.
  const ctx = '\n\n[Selección actual del viaje en la web; úsala como contexto. Si pido cambiar o quitar un elemento, actualiza la propuesta. No inventes precios]\n- Hotel PDF documento';
  assert.equal(esPeticionPdf('Quiero descargar mi viaje en PDF' + ctx), true);
  assert.equal(esPeticionPdf('Cámbiame el hotel de Medellín' + ctx), false);
  const r = respuestaPeticionPdf();
  assert.deepEqual(r.resultados.documentos, [{ tipo: 'pdf' }]);
  assert.ok(!/ya (he|está) (generado|listo)/i.test(r.response), 'el texto no afirma que el PDF ya exista: lo confirma la web con el resultado real');
});

// ---------- Navegador: botón y chat con el mismo mecanismo ----------
async function preparar(b: any, base: string, inicial: any, mem: ReturnType<typeof memoria>) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;');
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  const llamadas = { chat: [] as any[], pdf: [] as any[] };
  await mem.a.set('travel:route:r-col', RUTA);
  await p.route('**/api/chat', async (r: any) => {
    const cu = JSON.parse(r.request().postData() ?? '{}'); llamadas.chat.push(cu);
    if (esPeticionPdf(cu.message)) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(respuestaPeticionPdf()) });
    await guardarResultados(mem.a, cu.sessionId, inicial);
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ response: 'Ruta lista.', resultados: inicial }) });
  });
  await p.route('**/api/pdf', async (r: any) => {
    const cu = JSON.parse(r.request().postData() ?? '{}'); llamadas.pdf.push(cu);
    const res: any = await atenderPdf(cu, mem.a);
    if (res.status !== 200) return r.fulfill({ status: res.status, contentType: 'application/json', body: JSON.stringify({ error: res.error }) });
    return r.fulfill({ status: 200, headers: cabecerasPdf(res), body: res.pdf });
  });
  await p.goto(base + '/');
  await p.fill('#ideaViaje', 'Quiero recorrer Colombia: Bogotá, Medellín, Cartagena y el Eje Cafetero del 10 al 23 de marzo de 2027 para 2 personas');
  await Promise.all([p.waitForURL('**/resultados.html**'), p.evaluate(() => (globalThis as any).buscarViaje())]);
  await p.waitForSelector('#conversacion .rsb-card');
  const fijar = (f: any) => p.evaluate((f2: any) => { const d = JSON.parse(sessionStorage.getItem('mogavel:search:v1')!); d.formulario = { ...(d.formulario || {}), ...f2 }; sessionStorage.setItem('mogavel:search:v1', JSON.stringify(d)); }, f);
  return { p, llamadas, fijar };
}
async function elegirTodo(p: any) {
  await p.click('#panel-vuelos .flight-card .mtb-select >> nth=0');
  await p.click('#tab-hoteles'); await p.click('#panel-hoteles .multicity-section:not([hidden]) .hotel-offer .mtb-select >> nth=0');
  await p.click('#tab-actividades'); await p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=0');
}
const enviarChat = async (p: any, t: string) => { await p.fill('#chatMessage', t); await p.click('#enviarSeguimiento'); };

test('NAVEGADOR: bloque «¿Quieres descargar tu viaje en PDF?» → botón → descarga real (PDF válido con datos verificados) y chat → mismo cuerpo y descarga real', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  try {
    const mem = memoria();
    const { p, llamadas, fijar } = await preparar(b, base, inicial, mem);
    // El chat pide el PDF SIN selección ni fechas: no se llama al servidor y se explica por qué.
    await fijar({ ida: '2027-03-10', vuelta: '2027-03-23', viajeros: '2', origen: 'Madrid' });
    await enviarChat(p, 'Quiero descargar mi viaje en PDF');
    await p.waitForSelector('.mpdf-chat .mpdf-estado[data-tipo=error]');
    assert.match(await p.textContent('.mpdf-chat .mpdf-estado[data-tipo=error]') ?? '', /Todavía no has elegido nada/);
    assert.equal(llamadas.pdf.length, 0, 'sin datos esenciales no se genera nada');
    // Con selección: propuesta final.
    await elegirTodo(p);
    await p.click('#mogavel-trip-builder .mtb-continue');
    await p.waitForSelector('#conversacion .conv-propuesta .mpdf');
    assert.equal((await p.textContent('#conversacion .conv-propuesta .mpdf h4'))?.trim(), '¿Quieres descargar tu viaje en PDF?');
    assert.equal((await p.textContent('#conversacion .conv-propuesta .mpdf-btn'))?.trim(), 'Descargar mi viaje en PDF');
    // Fechas ausentes → no genera.
    await fijar({ ida: '', vuelta: '' });
    await p.click('.mpdf-btn');
    assert.match(await p.textContent('.conv-propuesta .mpdf-estado[data-tipo=error]') ?? '', /fechas de ida y de vuelta/);
    assert.equal(llamadas.pdf.length, 0);
    await fijar({ ida: '2027-03-10', vuelta: '2027-03-23' });
    // (1) Botón: descarga real.
    const [d1] = await Promise.all([p.waitForEvent('download'), p.click('.mpdf-btn')]);
    const f1 = path.join(os.tmpdir(), `btn-${process.pid}.pdf`); await d1.saveAs(f1);
    const b1 = fs.readFileSync(f1); fs.rmSync(f1, { force: true });
    assert.equal(b1.subarray(0, 5).toString(), '%PDF-'); assert.ok(b1.length > 20000, 'PDF real, no un marcador');
    assert.match(d1.suggestedFilename(), /^mogavel-.+\.pdf$/);
    const t1 = textoPdf(b1);
    assert.match(t1, /Resumen del viaje/); assert.match(t1, /Presupuesto desglosado/); assert.match(t1, /TOTAL CONOCIDO/i);
    assert.equal(llamadas.pdf.length, 1);
    await p.waitForSelector('.conv-propuesta .mpdf-descarga');
    // (2) Chat: misma petición → mismo cuerpo, y un enlace de descarga que funciona dentro de la conversación.
    await enviarChat(p, 'Genera un PDF con el itinerario, los vuelos, los hoteles y el presupuesto');
    await p.waitForSelector('.mpdf-chat a.mpdf-descarga');
    assert.equal(llamadas.pdf.length, 2);
    assert.deepEqual(llamadas.pdf[1], llamadas.pdf[0], 'botón y chat envían exactamente lo mismo');
    assert.equal(llamadas.chat.filter((c) => esPeticionPdf(c.message)).length, 2, 'las peticiones de PDF llegan al chat del servidor');
    const [d2] = await Promise.all([p.waitForEvent('download'), p.click('.mpdf-chat a.mpdf-descarga')]);
    const f2 = path.join(os.tmpdir(), `chat-${process.pid}.pdf`); await d2.saveAs(f2);
    const b2 = fs.readFileSync(f2); fs.rmSync(f2, { force: true });
    assert.equal(b2.subarray(0, 5).toString(), '%PDF-');
    assert.equal(textoPdf(b2).match(/TOTAL CONOCIDO[^€]*?([\d.,]+) €/i)?.[1], t1.match(/TOTAL CONOCIDO[^€]*?([\d.,]+) €/i)?.[1], 'mismo total desde el botón que desde el chat');
    // (6) Selección cambiada → el PDF nuevo usa la ÚLTIMA selección (otro hotel/actividad), no la anterior.
    await p.click('#tab-actividades'); await p.click('#panel-actividades .multicity-section:not([hidden]) .activity-card .mtb-select >> nth=1');
    await enviarChat(p, 'Prepárame un documento con todo el viaje');
    await p.waitForFunction(() => document.querySelectorAll('.mpdf-chat a.mpdf-descarga').length >= 2);
    assert.equal(llamadas.pdf.length, 3);
    assert.equal(llamadas.pdf[2].seleccion.length, llamadas.pdf[0].seleccion.length + 1, 'incluye la actividad añadida después');
    assert.ok(llamadas.pdf[2].seleccion.some((x: any) => x.kind === 'activity' && !llamadas.pdf[0].seleccion.some((y: any) => y.id === x.id)));
  } finally { await b.close(); cerrar(); }
});

test('NAVEGADOR: errores del servidor se comunican tal cual (sin sesión indexada → 422) y no se ofrece una descarga falsa', { skip: omitir }, async () => {
  const inicial = await respuestaInicial();
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  try {
    const mem = memoria();
    const { p, llamadas, fijar } = await preparar(b, base, inicial, mem);
    await fijar({ ida: '2027-03-10', vuelta: '2027-03-23', viajeros: '2', origen: 'Madrid' });
    await elegirTodo(p);
    mem.m.delete(`travel:resultados:${(await p.evaluate(() => JSON.parse(sessionStorage.getItem('mogavel:search:v1')!).sessionId))}`);
    await enviarChat(p, 'Quiero descargar mi viaje en PDF');
    await p.waitForSelector('.mpdf-chat .mpdf-estado[data-tipo=error]');
    assert.ok((await p.textContent('.mpdf-chat .mpdf-estado[data-tipo=error]'))!.length > 10);
    assert.equal(await p.locator('.mpdf-chat a.mpdf-descarga').count(), 0);
    assert.equal(llamadas.pdf.length, 1);
  } finally { await b.close(); cerrar(); }
});

// ---------- Servidor: tipos de viaje ----------
test('SERVIDOR: viaje de una ciudad (Barcelona–Cartagena): PDF 200, cabeceras y resumen con estimaciones', async () => {
  const mem = memoria(); await guardarResultados(mem.a, 'sesion-muestra', RESULTADOS_BCN_CTG);
  const r: any = await atenderPdf(instantaneaBcnCtg(), mem.a);
  assert.equal(r.status, 200);
  const h = cabecerasPdf(r);
  assert.equal(h['Content-Type'], 'application/pdf'); assert.match(h['Content-Disposition']!, /filename="mogavel-cartagena-de-indias-2027-03-10\.pdf"/);
  const res = JSON.parse(decodeURIComponent(h['X-Mogavel-Resumen']!));
  assert.equal(res.total.moneda, 'EUR'); assert.equal(res.total.valor, 2814);
  assert.ok(res.pendientes.some((x: any) => x.tipo === 'actividad'), 'la actividad sin precio figura como pendiente en el resumen');
  assert.match(textoPdf(r.pdf), /Cartagena de Indias/);
});

test('SERVIDOR: precios pendientes y estimaciones: se informan, no suman y el PDF los distingue', async () => {
  const res = clonar(RESULTADOS_BCN_CTG) as any;
  const mem = memoria(); await guardarResultados(mem.a, 'sesion-muestra', res);
  const idx: any = mem.m.get('travel:resultados:sesion-muestra');
  const claveH = Object.keys(idx).find((k) => k.startsWith('h|'))!;
  for (const o of idx[claveH].ofertas) { o.total = null; o.porNoche = null; o.moneda = null; }
  const r: any = await atenderPdf(instantaneaBcnCtg(), mem.a);
  assert.equal(r.status, 200);
  assert.ok(r.resumen.pendientes.some((x: any) => x.tipo === 'alojamiento'), 'alojamiento sin importe = pendiente');
  assert.equal(r.resumen.total.valor, 1386 + 210, 'solo vuelo publicado + actividades estimadas; el hotel pendiente no suma');
  const t = textoPdf(r.pdf); assert.match(t, /PENDIENTE/i); assert.match(t, /ESTIMACI/i);
});

test('SERVIDOR: ruta multidestino y revisión de la ruta: tras modificarla, el PDF nuevo usa la ruta nueva y no arrastra lo de la anterior', async () => {
  // Se obtiene una selección real del navegador en el test anterior; aquí se comprueba con la ruta guardada.
  const inicial = await respuestaInicial();
  const mem = memoria(); await guardarResultados(mem.a, 's-col', inicial); await mem.a.set('travel:route:r-col', RUTA);
  const bloque: any = inicial.hoteles.find((bl: any) => bl.tramo && bl.opciones?.length);
  assert.ok(bloque, 'hay hoteles con tramo en la ruta simulada');
  const hot = { ...bloque.opciones[0], tramo: bloque.tramo, nombre: bloque.opciones[0].nombre };
  const snap = (rutaId: string, tramoHotel: string) => ({ version: 1, sessionId: 's-col', viaje: { origen: 'Madrid', fechaIda: '2027-03-10', fechaVuelta: '2027-03-23', viajeros: 2, rutaId, destino: 'Bogotá' }, seleccion: [{ kind: 'hotel', id: hot.id, offerId: hot.ofertas[0].id ?? '', tramo: tramoHotel, name: hot.nombre }] });
  const a: any = await atenderPdf(snap('r-col', hot.tramo.id), mem.a);
  assert.equal(a.status, 200);
  assert.match(textoPdf(a.pdf), /Ruta por Bogot/);
  // Ruta revisada: se quita la ciudad del hotel elegido; el hotel ya no pertenece a la ruta y no se cuenta.
  const revisada = { ...RUTA, ruta: RUTA.ruta.filter((c: any) => c.orden !== hot.tramo.orden).map((c: any, i: number) => ({ ...c, orden: i + 1 })) };
  await mem.a.set('travel:route:r-col-2', revisada);
  const b: any = await atenderPdf(snap('r-col-2', hot.tramo.id), mem.a);
  if (b.status === 200) {
    assert.ok(b.resumen.excluidos.length + b.resumen.noVerificados.length > 0, 'el hotel de una parada eliminada no se da por bueno');
    assert.ok(!b.resumen.total || !(b.resumen.total.valor > 0), 'no suma importes de la ruta anterior');
  } else assert.ok([400, 422].includes(b.status));
});
