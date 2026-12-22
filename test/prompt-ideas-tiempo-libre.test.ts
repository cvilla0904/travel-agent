import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { itinerarioDeRuta } from '../src/services/itinerario-ruta.ts';

const src = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const inicio = src.indexOf('IDEAS PARA EL TIEMPO LIBRE');
const bloque = inicio >= 0 ? src.slice(inicio, src.indexOf('REGLA CRITICA DE PRECIOS DE ACTIVIDADES', inicio)) : '';

test('prompt: existe el bloque de ideas para el tiempo libre y una sola vez', () => {
  assert.ok(inicio > 0);
  assert.equal(src.split('IDEAS PARA EL TIEMPO LIBRE (sugerencias').length, 2);
});

test('prompt: un estado parcial o sin resultados no impide ofrecer ideas', () => {
  assert.match(src, /"parcial" \(o\s+"sin_resultados"\) NUNCA te impide ofrecer ideas/);
  assert.match(bloque, /aunque la búsqueda de actividades haya sido parcial/);
});

test('prompt: las ideas se separan de los proveedores y se declaran sin precio ni reserva', () => {
  assert.match(bloque, /no son ofertas de proveedor/);
  assert.match(bloque, /SIN precio, disponibilidad,\s+horario ni reserva/);
  assert.match(bloque, /No las mezcles con las tarjetas ni con el presupuesto/);
});

test('prompt: prohíbe inventar precios, horarios, disponibilidad y enlaces', () => {
  assert.match(bloque, /NO inventes precios, disponibilidad, horarios, duraciones ni enlaces/);
  assert.match(bloque, /No pongas URL/);
});

test('prompt: el usuario elige y se usa lugar_sugerido; nunca se añaden solas', () => {
  assert.match(bloque, /NUNCA las añadas por tu cuenta/);
  assert.match(bloque, /"lugar_sugerido"/);
  assert.match(bloque, /No las sumes al presupuesto/);
});

test('prompt: el bloque no usa plantillas ni backticks que rompan el literal', () => {
  assert.doesNotMatch(bloque, /[`]|\$\{/);
});

test('lugar_sugerido: sin precio, sin URL y marcado como sugerencia; no sustituye a la actividad de proveedor', () => {
  const it = itinerarioDeRuta({
    rutaId: 'u', ruta: [{ ciudad: 'Dubrovnik', dias: 3 }], fechaIda: '2027-05-01', fechaVuelta: '2027-05-04', origen: 'Barcelona',
    elementos: [{ nombre: 'Murallas de Dubrovnik', tramo: 1, tipo: 'lugar_sugerido' }, { nombre: 'Tour', tramo: 1, tipo: 'actividad_proveedor', url: 'https://x.test/t', plataforma: 'Civitatis' }],
  });
  const bl = it.dias.flatMap((d) => d.bloques);
  const sug = bl.find((b) => b.nombre === 'Murallas de Dubrovnik')!;
  assert.equal(sug.tipo, 'lugar_sugerido');
  assert.match(sug.nota!, /sin precio ni reserva/);
  assert.ok(!sug.url && !sug.duracion && !(sug as any).precio);
  assert.equal(bl.find((b) => b.nombre === 'Tour')!.tipo, 'actividad_proveedor');
});
