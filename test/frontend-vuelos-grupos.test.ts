// Presentación de los vuelos en Chromium REAL: itinerarios completos vs información parcial, y grupos por aeropuerto
// (el solicitado primero, las alternativas cercanas después y siempre identificadas). Los bloques salen de las MISMAS funciones del
// servidor (buscarVuelosConEstado → bloqueVuelos) con un proveedor FALSO: se prueba la lógica y la pantalla de Mogavel, no a Apify.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { bloqueVuelos, agruparBloques } from '../src/services/resultados-estructurados.ts';
import { conTipoViaje } from '../src/services/tipo-viaje.ts';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

const fila = (de: string, a: string, precio: number, duracion = '5 h 10 min', extra: Record<string, unknown> = {}) => ({
  price: precio, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 1, duration: duracion, flight_number: 'XX 1',
  departure_airport: de, arrival_airport: a, departs: `${de === 'MAD' ? '2027-02-16' : '2027-02-19'} 08:00`, arrives: `${de === 'MAD' ? '2027-02-16' : '2027-02-19'} 13:10`, ...extra,
});
const P = { origen: 'Madrid', fechaIda: '2027-02-16', fechaVuelta: '2027-02-19', pasajeros: 2 };
async function datos(destino: string, ida: any[], vuelta: any[], extra: Record<string, unknown> = {}, tipo: 'solo_ida' | 'ida_vuelta' | null = null) {
  const r = await conTipoViaje(tipo, () => buscarVuelosConEstado({ ...P, destino, ...extra }, { buscar: async (p: any) => (p.destino === 'MAD' ? vuelta : ida) }));
  return agruparBloques([bloqueVuelos(r)]);
}

async function nueva() {
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await b.newPage();
  await p.setContent('<div id="res"></div>');
  await p.addScriptTag({ content: 'window.__name = (f) => f;' });
  await p.addScriptTag({ path: path.join(root, 'public/render-datos.js') });
  return { b, p };
}
const pinta = (p: any, d: unknown) => p.evaluate((x: any) => {
  const t = document.getElementById('res')!; (globalThis as any).MogavelDatos.renderizar(x, t);
  const txt = (e: Element | null) => (e?.textContent || '').replace(/\s+/g, ' ').trim();
  const tarjeta = (c: any) => ({ aeropuerto: c.dataset.aeropuerto || null, parcial: c.dataset.parcial === 'true', seleccionable: !!c.dataset.kind, texto: txt(c), chip: txt(c.querySelector('.flight-alt-airport')) });
  return {
    grupos: [...t.querySelectorAll('.flight-group')].map((g: any) => ({ clave: g.dataset.grupo, aeropuerto: g.dataset.aeropuerto || null, titulo: txt(g.querySelector('.flight-group-title')), meta: txt(g.querySelector('.flight-group-meta')), tarjetas: [...g.querySelectorAll('.flight-card')].map(tarjeta) })),
    parciales: (() => { const d = t.querySelector('details.flight-parciales') as HTMLDetailsElement | null; return d ? { abierto: d.open, resumen: txt(d.querySelector('summary')), tarjetas: [...d.querySelectorAll('.flight-card')].map(tarjeta) } : null; })(),
    todas: [...t.querySelectorAll('.flight-card')].map(tarjeta),
    notas: [...t.querySelectorAll('.estado-bloque')].map((n: any) => ({ estado: n.dataset.estado, texto: txt(n) })),
    consulta: txt(t.querySelector('.bloque-consulta')),
    seccion: (t.querySelector('section[data-bloque="vuelos"]') as HTMLElement | null)?.dataset.tipoViaje || null,
  };
}, d);

test('BTS y VIE: dos grupos, el solicitado primero; el de Viena identificado como alternativa, con aeropuerto y distancia; nada de Viena bajo Bratislava', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const d = await datos('Bratislava',
      [fila('MAD', 'VIE', 200), fila('MAD', 'BTS', 700, '7 h 0 min', { stops: 2 })],
      [fila('VIE', 'MAD', 190), fila('BTS', 'MAD', 690, '7 h 0 min', { stops: 2 })]);
    const r = await pinta(p, d);
    assert.deepEqual(r.grupos.map((g: any) => g.clave), ['solicitado', 'alternativa']);
    const [bts, vie] = r.grupos;
    assert.equal(bts.titulo, 'Vuelos a Bratislava');
    assert.ok(bts.tarjetas.length > 0 && bts.tarjetas.every((t: any) => t.aeropuerto === 'BTS'));
    assert.match(vie.titulo, /^Alternativa: vuelos a .*\(VIE\)$/);
    assert.match(vie.meta, /otra ciudad/i);
    assert.match(vie.meta, /a unos \d+ km de Bratislava/);
    assert.match(vie.meta, /No son vuelos a Bratislava/);
    assert.match(vie.meta, /desde 390/);
    assert.ok(vie.tarjetas.length > 0 && vie.tarjetas.every((t: any) => t.aeropuerto === 'VIE' && /\(VIE\)/.test(t.chip) && /km/.test(t.chip)));
    assert.ok(bts.tarjetas.every((t: any) => t.chip === ''), 'los de BTS no llevan el aviso de aeropuerto alternativo');
    assert.ok(r.todas.every((t: any) => t.seleccionable), 'itinerarios completos: se pueden añadir al viaje');
    assert.equal(r.parciales, null);
    assert.ok(!r.notas.some((n: any) => n.estado === 'alternativas'));
    assert.match(r.consulta, /2027-02-16 → 2027-02-19/);
  } finally { await b.close(); }
});

test('solo hay Viena: se explica que no hay vuelos válidos al aeropuerto solicitado y todo queda como alternativa', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const d = await datos('Bratislava', [fila('MAD', 'VIE', 200)], [fila('VIE', 'MAD', 190)]);
    const r = await pinta(p, d);
    assert.deepEqual(r.grupos.map((g: any) => g.clave), ['alternativa']);
    const aviso = r.notas.find((n: any) => n.estado === 'alternativas');
    assert.ok(aviso, 'hay un aviso');
    assert.match(aviso.texto, /No hay vuelos válidos al aeropuerto solicitado \(BTS\)/);
    assert.match(aviso.texto, /alternativas en otros aeropuertos cercanos/);
  } finally { await b.close(); }
});

test('un único aeropuerto: sin grupos ni títulos (la presentación de siempre)', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const d = await datos('Praga', [fila('MAD', 'PRG', 200), fila('MAD', 'PRG', 300)], [fila('PRG', 'MAD', 150)]);
    const r = await pinta(p, d);
    assert.equal(r.grupos.length, 1);
    assert.equal(r.grupos[0].titulo, '');
    assert.equal(r.grupos[0].meta, '');
    assert.ok(r.todas.length > 0 && r.todas.every((t: any) => !t.chip && t.seleccionable));
  } finally { await b.close(); }
});

test('solo hay vuelo de ida: información parcial, NO seleccionable, explicada y nunca como oferta de ida y vuelta', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const d = await datos('Bratislava (BTS)', [fila('MAD', 'BTS', 300)], []);
    const r = await pinta(p, d);
    assert.equal(r.grupos.length, 0, 'ninguna opción completa');
    assert.ok(r.parciales, 'hay un bloque de información parcial');
    assert.equal(r.parciales.abierto, true, 'sin itinerarios completos se muestra abierto');
    assert.match(r.parciales.resumen, /Información parcial: solo ida/);
    assert.match(r.parciales.resumen, /no es un viaje de ida y vuelta/);
    assert.ok(r.parciales.tarjetas.length > 0 && r.parciales.tarjetas.every((t: any) => t.parcial && !t.seleccionable));
    assert.match(r.parciales.tarjetas[0].texto, /Información parcial · solo ida/);
    assert.match(r.parciales.tarjetas[0].texto, /no incluye el otro sentido/);
    const aviso = r.notas.find((n: any) => n.estado === 'parcial' && /Más abajo|Además de los itinerarios/.test(n.texto));
    assert.match(aviso.texto, /No se ha obtenido ningún itinerario completo de ida y vuelta/);
    assert.match(aviso.texto, /no hay vuelos de vuelta en la fecha pedida/);
    assert.match(aviso.texto, /no es una opción de viaje completa/);
  } finally { await b.close(); }
});

test('solo hay vuelo de vuelta: igual, marcado como «solo vuelta»', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const r = await pinta(p, await datos('Bratislava (BTS)', [], [fila('BTS', 'MAD', 320)]));
    assert.match(r.parciales.resumen, /solo vuelta/);
    assert.ok(r.parciales.tarjetas.every((t: any) => t.parcial && !t.seleccionable));
    assert.match(r.notas.find((n: any) => n.estado === 'parcial' && /Más abajo|Además de los itinerarios/.test(n.texto)).texto, /no hay vuelos de ida en la fecha pedida/);
  } finally { await b.close(); }
});

test('aeropuertos distintos en ida y vuelta: nada se presenta como viaje de ida y vuelta; todo es información parcial', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const r = await pinta(p, await datos('Bratislava', [fila('MAD', 'BTS', 300)], [fila('VIE', 'MAD', 200)]));
    assert.equal(r.grupos.length, 0);
    assert.ok(r.parciales.tarjetas.length === 2 && r.parciales.tarjetas.every((t: any) => t.parcial && !t.seleccionable));
    assert.ok(r.todas.every((t: any) => !/Ida y vuelta/.test(t.texto)));
  } finally { await b.close(); }
});

test('«Solo ida» pedido: los vuelos de un solo sentido SON el resultado completo (seleccionables, sin avisos de falta de vuelta)', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const d = await datos('Bratislava (BTS)', [fila('MAD', 'BTS', 600)], [fila('BTS', 'MAD', 320)], { fechaVuelta: '' }, 'solo_ida');
    const r = await pinta(p, d);
    assert.equal(r.seccion, 'solo_ida');
    assert.equal(r.parciales, null);
    assert.equal(r.grupos.length, 1);
    assert.equal(r.todas.length, 1);
    assert.equal(r.todas[0].seleccionable, true);
    assert.equal(r.todas[0].parcial, false);
    assert.doesNotMatch(r.todas[0].texto, /Información parcial|no incluye el otro sentido/);
    assert.match(r.todas[0].texto, /Solo ida/);
    assert.equal(r.notas.filter((n: any) => /itinerario completo|solo un sentido|otro sentido/.test(n.texto)).length, 0, 'ningún aviso de itinerario incompleto');
    assert.match(r.consulta, /2027-02-16 · solo ida$/);
    assert.doesNotMatch(r.consulta, /→ 2027/);
  } finally { await b.close(); }
});

test('«Solo ida» con ciudad de aeropuertos cercanos: grupos BTS y VIE igual que en ida y vuelta, todo seleccionable', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    const d = await datos('Bratislava', [fila('MAD', 'VIE', 150), fila('MAD', 'BTS', 600, '8 h 0 min', { stops: 2 })], [], { fechaVuelta: '' }, 'solo_ida');
    const r = await pinta(p, d);
    assert.deepEqual(r.grupos.map((g: any) => g.clave), ['solicitado', 'alternativa']);
    assert.equal(r.grupos[0].tarjetas[0].aeropuerto, 'BTS');
    assert.equal(r.grupos[1].tarjetas[0].aeropuerto, 'VIE');
    assert.ok(r.todas.every((t: any) => t.seleccionable && !t.parcial));
  } finally { await b.close(); }
});

test('itinerarios completos + información parcial a la vez: lo parcial queda plegado y separado', { skip: omitir }, async () => {
  const { b, p } = await nueva();
  try {
    // Forzamos un bloque con una opción completa y otra de un solo sentido (forma que puede devolver el servidor).
    const d = await datos('Bratislava (BTS)', [fila('MAD', 'BTS', 300)], [fila('BTS', 'MAD', 320)]);
    const bloque = d.vuelos[0]!;
    const parcial = { ...structuredClone(bloque.opciones[0]!), id: 'vu-parcial', esIdaVuelta: false, tipo: 'Solo ida', vuelta: null };
    const mezclado = { ...d, vuelos: [{ ...bloque, opciones: [...bloque.opciones, parcial], total: 2 }] };
    const r = await pinta(p, mezclado);
    assert.equal(r.grupos.length, 1);
    assert.equal(r.grupos[0].tarjetas.length, 1);
    assert.equal(r.parciales.abierto, false, 'con itinerarios completos la información parcial está plegada');
    assert.equal(r.parciales.tarjetas.length, 1);
    assert.match(r.notas.find((n: any) => n.estado === 'parcial' && /Más abajo|Además de los itinerarios/.test(n.texto)).texto, /Además de los itinerarios completos/);
  } finally { await b.close(); }
});
