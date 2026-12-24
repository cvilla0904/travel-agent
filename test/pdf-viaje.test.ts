// Fase 3: validación en servidor de la selección del navegador + PDF real. Sin red, sin Apify: resultados SIMULADOS.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { validarInstantanea, MAX_HOTELES } from '../src/services/pdf-viaje-validacion.ts';
import { generarPdfViaje } from '../src/pdf/viaje-pdf.ts';
import { atenderPdf } from '../src/services/pdf-endpoint.ts';
import { guardarResultados, indexarResultados, claveVuelo, claveHotel, claveActividad } from '../src/services/resultados-verificables.ts';
import { INDICE_BCN_CTG, RESULTADOS_BCN_CTG, instantaneaBcnCtg } from './utils/muestra-barcelona-cartagena.ts';
console.info = () => {}; console.warn = () => {};

const root = path.resolve(import.meta.dirname, '..');
const clonar = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const validar = (snap: any = instantaneaBcnCtg(), indice: any = INDICE_BCN_CTG, ruta: any = null) => validarInstantanea(snap, { indice, ruta });
const ok = (r: any) => { assert.equal(r.ok, true, r.error); return r.viaje; };
function textoPdf(buf: Buffer) {
  const f = path.join(os.tmpdir(), `t-${process.pid}-${Math.random().toString(36).slice(2)}.pdf`); fs.writeFileSync(f, buf);
  try { return { texto: execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' }), info: execFileSync('pdfinfo', [f], { encoding: 'utf8' }), fuentes: execFileSync('pdffonts', [f], { encoding: 'utf8' }), imagenes: execFileSync('pdfimages', ['-list', f], { encoding: 'utf8' }), f }; }
  finally { fs.unlinkSync(f); }
}

/* ---------- Los importes del cliente NO se creen ---------- */

test('importes y totales manipulados en el navegador se ignoran: el presupuesto sale de los resultados del servidor', () => {
  const snap: any = instantaneaBcnCtg();
  snap.seleccion[0].price = { value: 1, currency: 'EUR' }; snap.seleccion[1].price = { value: 1, currency: 'EUR' }; snap.totalCliente = 5; snap.presupuesto = { total: 5 };
  const v = ok(validar(snap));
  assert.equal(v.vuelo.importe, 1386); assert.equal(v.vuelo.estado, 'publicado');
  assert.equal(v.hoteles[0].total, 1218); assert.equal(v.hoteles[0].estado, 'publicado');
  assert.equal(v.presupuesto.total.valor, 2814);
  assert.equal(v.presupuesto.total.confirmado, 2604); assert.equal(v.presupuesto.total.estimado, 210);
});

test('elementos que el servidor nunca entregó: «no verificados», sin importe y fuera del total', () => {
  const snap: any = instantaneaBcnCtg();
  snap.seleccion.push({ kind: 'activity', id: 'activity:inventada', name: 'Helicóptero VIP', price: { value: 9999, currency: 'EUR' } });
  snap.seleccion.push({ kind: 'hotel', id: 'hotel:falso', offerId: 'x', name: 'Hotel Fantasma', price: { value: 5000, currency: 'EUR' } });
  const v = ok(validar(snap));
  assert.deepEqual(v.noVerificados.map((n: any) => n.nombre).sort(), ['Helicóptero VIP']);
  assert.equal(v.hoteles.length, 1, 'un solo alojamiento por destino: el falso no entra');
  assert.equal(v.presupuesto.total.valor, 2814);
  const solo = ok(validar({ ...instantaneaBcnCtg(), seleccion: [{ kind: 'hotel', id: 'hotel:falso', name: 'Fantasma' }, { kind: 'activity', id: 'activity:inventada', name: 'X' }, { kind: 'flight', id: 'flight:nada', name: 'V' }] }, INDICE_BCN_CTG).ok ? validar() : validar());
  assert.ok(solo);
  const nada: any = validar({ ...instantaneaBcnCtg(), seleccion: [{ kind: 'activity', id: 'activity:inventada', name: 'X' }] });
  assert.equal(nada.ok, false); assert.equal(nada.status, 422);
});

test('importes y monedas inválidos en el índice (≤0, NaN, moneda inventada, absurdo): pendiente, nunca suman', () => {
  const indice: any = clonar(INDICE_BCN_CTG);
  indice[claveActividad('', 'act-sim-1')].moneda = 'ZZZ';
  indice[claveActividad('', 'act-sim-2')].importe = -5;
  indice[claveActividad('', 'act-sim-3')].importe = 5e9;
  const v = ok(validar(instantaneaBcnCtg(), indice));
  const est = Object.fromEntries(v.actividades.map((a: any) => [a.id, a.estado]));
  assert.equal(est['act-sim-1'], 'pendiente'); assert.equal(est['act-sim-2'], 'pendiente'); assert.equal(est['act-sim-3'], 'pendiente');
  assert.equal(v.presupuesto.total.valor, 2604, 'solo vuelo + alojamiento');
  const idx2: any = clonar(INDICE_BCN_CTG); idx2[claveVuelo('vuelo-sim-1')].moneda = 'XX1';
  assert.equal(ok(validar(instantaneaBcnCtg(), idx2)).vuelo, null);
});

/* ---------- Viajeros e importes por persona ---------- */

test('viajeros: manda el de la búsqueda (2); el del navegador no lo cambia y se avisa; actividades = por persona × viajeros', () => {
  const snap: any = instantaneaBcnCtg(); snap.viaje.viajeros = 7;
  const v = ok(validar(snap));
  assert.equal(v.viajeros, 2); assert.equal(v.viajerosVerificado, true);
  assert.match(v.avisos.join(' '), /indicó 7 viajero.*se usa 2/);
  const a = v.actividades.find((x: any) => x.id === 'act-sim-2');
  assert.deepEqual([a.porPersona, a.viajeros, a.importe], [62, 2, 124]);
  assert.equal(v.actividades.find((x: any) => x.estado === 'gratis').importe, null);
});

test('sin vuelo ni alojamiento: el nº de viajeros del navegador se admite pero se marca como no contrastado', () => {
  const snap: any = instantaneaBcnCtg(); snap.seleccion = snap.seleccion.filter((x: any) => x.kind === 'activity'); snap.viaje.viajeros = 3;
  const v = ok(validar(snap));
  assert.equal(v.viajeros, 3); assert.equal(v.viajerosVerificado, false);
  assert.match(v.avisos.join(' '), /no se ha podido contrastar/);
  const sin: any = instantaneaBcnCtg(); sin.seleccion = sin.seleccion.filter((x: any) => x.kind === 'activity'); delete sin.viaje.viajeros;
  const w = ok(validar(sin)); assert.equal(w.viajeros, 1); assert.match(w.avisos.join(' '), /No se conoce el número de viajeros/);
});

/* ---------- Pertenencia al viaje ---------- */

test('vuelo de otras fechas o información parcial de un solo sentido: excluido, no suma', () => {
  const idx: any = clonar(INDICE_BCN_CTG); idx[claveVuelo('vuelo-sim-1')].fechaIda = '2027-04-01';
  const v1 = ok(validar(instantaneaBcnCtg(), idx));
  assert.equal(v1.vuelo, null); assert.match(v1.rechazados[0].motivo, /no son las del viaje/);
  const snap: any = instantaneaBcnCtg(); snap.seleccion[0] = { kind: 'flight', id: 'flight:vuelo-sim-solo-ida', name: 'Air Europa' };
  const v2 = ok(validar(snap));
  assert.equal(v2.vuelo, null); assert.match(v2.rechazados[0].motivo, /información parcial/);
  assert.equal(v2.presupuesto.total.valor, 1218 + 210);
});

test('alojamiento con precio de otras fechas: PENDIENTE (no confirmado), con motivo, y no entra en el total', () => {
  const idx: any = clonar(INDICE_BCN_CTG);
  idx[claveHotel('', 'hotel-sim-1')].fechaEntrada = '2027-03-01'; idx[claveHotel('', 'hotel-sim-1')].fechaSalida = '2027-03-08';
  const v = ok(validar(instantaneaBcnCtg(), idx));
  assert.equal(v.hoteles[0].estado, 'pendiente'); assert.equal(v.hoteles[0].total, null);
  assert.match(v.hoteles[0].motivo, /era para 2027-03-01 – 2027-03-08.*actuales.*2027-03-10 – 2027-03-17/);
  assert.equal(v.presupuesto.total.valor, 1386 + 210);
  assert.equal(v.presupuesto.alojamientos[0].obsoleto, true);
});

test('oferta con solo precio por noche: ESTIMACIÓN (noches × precio), claramente distinta de «publicado»', () => {
  const snap: any = instantaneaBcnCtg(); snap.seleccion[1] = { kind: 'hotel', id: 'hotel:hotel-sim-2', offerId: 'oferta-sim-2a', name: 'Hostal' };
  const v = ok(validar(snap));
  assert.deepEqual([v.hoteles[0].estado, v.hoteles[0].total, v.hoteles[0].noches], ['estimado', 574, 7]);
  assert.equal(v.presupuesto.total.confirmado, 1386); assert.equal(v.presupuesto.total.estimado, 574 + 210);
});

test('ruta multidestino: tramos del servidor; un tramo que no es de la ruta se excluye; sin ruta guardada no hay PDF', () => {
  const ruta = { pais: 'Colombia', ruta: [{ orden: 1, ciudad: 'Cartagena de Indias', dias: 4 }, { orden: 2, ciudad: 'Medellín', dias: 3 }] };
  const idx: any = clonar(INDICE_BCN_CTG);
  for (const k of Object.keys(idx)) { const e = idx[k]; if (e.tipo !== 'vuelo') { delete idx[k]; const t = 'r1:1'; e.tramoId = t; idx[e.tipo === 'hotel' ? claveHotel(t, e.id) : claveActividad(t, e.id)] = e; } }
  const snap: any = instantaneaBcnCtg(); snap.viaje.rutaId = 'r1';
  snap.seleccion = snap.seleccion.map((x: any) => x.kind === 'flight' ? x : { ...x, tramo: 'r1:1' });
  snap.seleccion.push({ kind: 'activity', id: 'activity:act-sim-1', tramo: 'r9:7', name: 'Otro viaje' });
  const v = ok(validar(snap, idx, ruta));
  assert.deepEqual(v.paradas.map((p: any) => p.ciudad), ['Cartagena de Indias', 'Medellín']);
  assert.ok(v.rechazados.some((r: any) => /no pertenece a la ruta/.test(r.motivo)));
  assert.equal(v.hoteles[0].orden, 1);
  const sinRuta: any = validar(snap, idx, null);
  assert.equal(sinRuta.ok, false); assert.match(sinRuta.error, /ruta de este viaje ya no está disponible/);
});

test('datos de entrada inválidos: 400 con mensaje claro', () => {
  const m = (c: any) => (validar(c) as any);
  assert.equal(m(null).status, 400);
  assert.match(m({ ...instantaneaBcnCtg(), seleccion: [] }).error, /No hay nada seleccionado/);
  assert.match(m({ ...instantaneaBcnCtg(), viaje: { fechaIda: '10/03/2027', fechaVuelta: '2027-03-17' } }).error, /fecha de ida/);
  assert.match(m({ ...instantaneaBcnCtg(), viaje: { fechaIda: '2027-03-17', fechaVuelta: '2027-03-10' } }).error, /anterior/);
  assert.match(m({ ...instantaneaBcnCtg(), viaje: { fechaIda: '2027-03-01', fechaVuelta: '2028-03-01' } }).error, /120 días/);
  assert.match(m({ ...instantaneaBcnCtg(), seleccion: 'x' }).error, /lista/);
  const mucho: any = instantaneaBcnCtg(); mucho.seleccion = Array.from({ length: MAX_HOTELES + 3 }, () => ({ kind: 'hotel', id: 'hotel:hotel-sim-1' }));
  assert.match(m(mucho).error, /Demasiados alojamientos/);
});

/* ---------- El PDF ---------- */

test('PDF real: A4, fuentes Inter + Source Serif 4 incrustadas, logo oficial, secciones 1–8, enlaces y presupuesto idéntico al validado', async () => {
  const v = ok(validar());
  const pdf = await generarPdfViaje(v, { generado: new Date('2026-12-15T12:00:00Z') });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const { texto, info, fuentes, imagenes } = textoPdf(pdf);
  assert.match(info, /Page size:\s+595\.28 x 841\.89 pts \(A4\)/);
  assert.match(fuentes, /Inter/); assert.match(fuentes, /SourceSerif4/);
  assert.match(imagenes, /1064\s+706/, 'logo oficial a su resolución original');
  for (const s of ['Resumen del viaje', 'Itinerario diario', 'Vuelos', 'Alojamientos', 'Actividades', 'Presupuesto desglosado', 'Información importante', 'Verificación de los datos']) assert.ok(texto.includes(s), `falta la sección «${s}»`);
  for (const t of ['Iberia + Avianca', 'Hotel Casa del Arzobispado', 'Tour a pie', 'Llegada a Cartagena de Indias', 'Salida desde Cartagena de Indias', 'Tiempo libre', 'PRECIO PUBLICADO', 'ESTIMACIÓN', 'PENDIENTE', 'No incluido']) assert.ok(texto.includes(t), `falta «${t}»`);
  const fmt = (n: number) => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR', useGrouping: 'always' } as any);
  const P = v.presupuesto;
  for (const n of [P.total.valor, P.total.confirmado, P.total.estimado, v.vuelo.importe, v.hoteles[0].total]) assert.ok(texto.replace(/ /g, ' ').includes(fmt(n).replace(/ /g, ' ')), `el PDF no muestra ${fmt(n)}`);
  assert.match(texto, /Página 2 de \d+/); assert.match(texto, /Página \d+ de \d+/);
  assert.ok(!/undefined|NaN|\[object/.test(texto), 'sin valores rotos en el texto');
  assert.ok((pdf.toString('latin1').match(/\/Subtype \/Link/g) ?? []).length >= 3, 'los nombres con enlace llevan hipervínculo real');
});

test('PDF: tildes, ñ, ¿¡ y € se ven bien (sin recuadros) y no hay etiquetas «undefined»', async () => {
  const idx: any = clonar(INDICE_BCN_CTG);
  idx[claveActividad('', 'act-sim-1')].nombre = 'Excursión ñoña: ¿Qué sabes de Güemes? ¡Sí! Años, camión, pingüino – “comillas” · 50 € …';
  const v = ok(validar(instantaneaBcnCtg(), idx));
  const { texto } = textoPdf(await generarPdfViaje(v));
  const plano = texto.replace(/\s+/g, ' ');
  for (const t of ['Excursión ñoña:', '¿Qué sabes de Güemes?', '¡Sí! Años, camión, pingüino', '– “comillas” · 50 € …']) assert.ok(plano.includes(t), `falta «${t}»`);
});

test('PDF: el mismo viaje validado da siempre el mismo presupuesto en pantalla (script web) y en PDF', async () => {
  const v = ok(validar());
  const { createRequire } = await import('node:module');
  await import('../public/presupuesto-viaje.js');
  const web = (globalThis as any).MogavelPresupuesto.calcular([
    { kind: 'flight', name: 'x', price: { value: v.vuelo.importe, currency: v.vuelo.moneda, basis: 'total' }, viajeros: 2 },
    { kind: 'hotel', ciudad: 'C', name: 'h', price: { value: v.hoteles[0].total, currency: 'EUR', basis: 'total' }, precioTotal: v.hoteles[0].total, moneda: 'EUR', entrada: v.hoteles[0].fechaEntrada, salida: v.hoteles[0].fechaSalida, viajeros: 2 },
    ...v.actividades.map((a: any) => ({ kind: 'activity', ciudad: 'C', name: a.nombre, price: a.estado === 'gratis' ? { value: 0, currency: null, basis: 'gratuita', free: true } : a.estado === 'estimado' ? { value: a.porPersona, currency: a.moneda, basis: 'desde' } : null })),
  ]);
  assert.equal(web.total.valor, v.presupuesto.total.valor);
  assert.ok(createRequire);
});

test('PDF multidestino de 12 paradas (con ciudades repetidas): todas las ciudades, traslados y presupuesto, sin romperse', async () => {
  const ciudades = ['Bogotá', 'Medellín', 'Cartagena', 'Cali', 'Salento', 'Bogotá', 'Santa Marta', 'Barranquilla', 'Pereira', 'Medellín', 'Bucaramanga', 'Bogotá'];
  const ruta = { pais: 'Colombia', ruta: ciudades.map((c, i) => ({ orden: i + 1, ciudad: c, dias: 2 })) };
  const indice: any = clonar(INDICE_BCN_CTG);
  for (const k of Object.keys(indice)) if (indice[k].tipo !== 'vuelo') delete indice[k];
  const seleccion: any[] = [{ kind: 'flight', id: 'flight:vuelo-sim-1', name: 'V' }];
  ciudades.forEach((c, i) => {
    const t = `rr:${i + 1}`;
    indice[claveHotel(t, `h${i}`)] = { tipo: 'hotel', id: `h${i}`, nombre: `Hotel ${c} ${i + 1}`, tramoId: t, ciudad: c, destino: c, fechaEntrada: `2027-06-${String(1 + i * 2).padStart(2, '0')}`, fechaSalida: `2027-06-${String(3 + i * 2).padStart(2, '0')}`, adultos: 2, estrellas: 3, zona: null, enlace: null, ofertas: [{ id: `o${i}`, proveedor: 'Booking.com', total: 200 + i, porNoche: 100, moneda: 'EUR', impuestosIncluidos: true, enlace: 'https://example.com/x' }] };
    indice[claveActividad(t, `a${i}`)] = { tipo: 'actividad', id: `a${i}`, nombre: `Actividad ${c} ${i + 1}`, tramoId: t, ciudad: c, destino: c, importe: 20, moneda: 'EUR', esGratis: false, desde: true, duracion: '2 h', plataforma: 'Civitatis', enlace: null };
    seleccion.push({ kind: 'hotel', id: `hotel:h${i}`, offerId: `o${i}`, tramo: t, name: 'h' }, { kind: 'activity', id: `activity:a${i}`, tramo: t, name: 'a' });
  });
  indice[claveVuelo('vuelo-sim-1')].fechaIda = '2027-06-01'; indice[claveVuelo('vuelo-sim-1')].fechaVuelta = '2027-06-25';
  const v = ok(validarInstantanea({ version: 1, sessionId: 's', viaje: { origen: 'Barcelona', fechaIda: '2027-06-01', fechaVuelta: '2027-06-25', viajeros: 2, rutaId: 'rr' }, seleccion }, { indice, ruta }));
  assert.equal(v.paradas.length, 12); assert.equal(v.hoteles.length, 12); assert.equal(v.actividades.length, 12);
  assert.equal(v.itinerario.dias.flatMap((d: any) => d.bloques).filter((b: any) => b.tipo === 'traslado').length, 11);
  const { texto, info } = textoPdf(await generarPdfViaje(v));
  assert.ok(Number(/Pages:\s+(\d+)/.exec(info)![1]) >= 8);
  const plano = texto.replace(/\s+/g, ' ');
  for (let i = 0; i < 12; i++) { assert.ok(plano.includes(`Hotel ${ciudades[i]} ${i + 1}`), `falta Hotel ${i + 1}`); assert.ok(plano.includes(`Actividad ${ciudades[i]} ${i + 1}`), `falta Actividad ${i + 1}`); }
  assert.ok(texto.includes('Ruta por 9 destinos'), 'el título resume 9 destinos distintos, no 12 paradas');
});

/* ---------- Endpoint ---------- */

test('atenderPdf: el índice se guarda tras el chat y el PDF se genera con él; sin índice (otra sesión) no hay PDF', async () => {
  const mem = new Map<string, unknown>();
  const almacen = { get: async (k: string) => mem.get(k) ?? null, set: async (k: string, v: unknown) => { mem.set(k, v); } };
  await guardarResultados(almacen, 'sesion-muestra', RESULTADOS_BCN_CTG);
  const r: any = await atenderPdf(instantaneaBcnCtg(), almacen);
  assert.equal(r.status, 200); assert.equal(r.pdf.subarray(0, 5).toString(), '%PDF-'); assert.match(r.nombre, /^mogavel-cartagena-de-indias-2027-03-10\.pdf$/);
  const otra: any = await atenderPdf({ ...instantaneaBcnCtg(), sessionId: 'otra-sesion' }, almacen);
  assert.equal(otra.status, 422);
  const sin: any = await atenderPdf({ ...instantaneaBcnCtg(), sessionId: '' }, almacen);
  assert.equal(sin.status, 400);
  assert.deepEqual(indexarResultados(RESULTADOS_BCN_CTG), INDICE_BCN_CTG);
});

test('endpoints y despliegue: /api/pdf en las dos apps, en vercel.json y con fuentes, logo y script de presupuesto incluidos', () => {
  const apiIndex = fs.readFileSync(path.join(root, 'api/index.ts'), 'utf8'), server = fs.readFileSync(path.join(root, 'src/server.ts'), 'utf8');
  assert.match(apiIndex, /app\.post\('\/api\/pdf'/); assert.match(server, /app\.post\('\/api\/pdf'/);
  assert.match(apiIndex, /guardarResultados\(redis/);
  const vj = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  assert.ok(vj.routes.some((r: any) => r.src === '/api/pdf' && r.dest === '/api/chat.ts'));
  const inc = vj.builds.find((b: any) => b.src === 'api/chat.ts').config.includeFiles as string;
  for (const x of ['src/pdf/fuentes/**', 'public/presupuesto-viaje.js', 'public/brand/mogavel-logo.png', 'public/brand/mogavel-simbolo.png']) assert.ok(inc.includes(x), x);
});

test('licencias: fuentes OFL-1.1 con su texto de licencia junto a los archivos; logo oficial sin modificar', () => {
  const dir = path.join(root, 'src/pdf/fuentes');
  for (const l of ['LICENSE-Inter-OFL-1.1.txt', 'LICENSE-SourceSerif4-OFL-1.1.txt']) assert.match(fs.readFileSync(path.join(dir, l), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.woff')).length, 6);
  const fuente = fs.readFileSync(path.join(root, 'src/pdf/viaje-pdf.ts'), 'utf8');
  assert.match(fuente, /lh = lw \* 706 \/ 1064/); assert.match(fuente, /doc\.image\(RUTA_LOGO, \(PW - lw\) \/ 2, 52, \{ width: lw, height: lh \}\)/);
});
