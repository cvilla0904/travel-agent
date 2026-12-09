import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
new Function(fs.readFileSync(new URL('../public/viaje-indicador.js', import.meta.url), 'utf8'))();
const I = (globalThis as any).MogavelViajeIndicador;
const alm = (o: Record<string, string>) => ({ getItem: (k: string) => o[k] ?? null, setItem() {}, removeItem(k: string) { delete o[k]; } });

test('el indicador cuenta la selección v2 (varios hoteles y actividades) y la v1, y nunca cero cuando hay elementos', () => {
  const v2 = alm({ 'mogavel:trip-selection:v2': JSON.stringify({ v: 2, flight: { id: 'f' }, hoteles: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }], activities: [{ id: '1' }, { id: '2' }] }) });
  assert.equal(I.leer(v2).elementos, 7);
  const v1 = alm({ 'mogavel:trip-selection:v1': JSON.stringify({ flight: null, hotel: { id: 'h' }, activities: [{ id: '1' }] }) });
  assert.equal(I.leer(v1).elementos, 2);
  // Si existen las dos, manda v2 (más reciente) y no se suman.
  const ambas = alm({ 'mogavel:trip-selection:v2': JSON.stringify({ v: 2, hoteles: [{ id: 'a' }], activities: [] }), 'mogavel:trip-selection:v1': JSON.stringify({ hotel: { id: 'h' }, activities: [{ id: '1' }, { id: '2' }] }) });
  assert.equal(I.leer(ambas).elementos, 1);
  assert.equal(I.leer(alm({})).elementos, 0);
});

test('empezar un viaje nuevo borra la selección v2 y la v1', () => {
  const o: Record<string, string> = { 'mogavel:trip-selection:v2': '{}', 'mogavel:trip-selection:v1': '{}', 'mogavel:search:v1': '{}' };
  I.nuevoViaje(alm(o));
  assert.deepEqual(Object.keys(o), []);
});
