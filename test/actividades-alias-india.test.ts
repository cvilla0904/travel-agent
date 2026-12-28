import test from 'node:test';
import assert from 'node:assert/strict';
import { consultasActividadesParaDestino, nombreEspanolActividades, urlsDirectasActividades, URLS_CIVITATIS_VERIFICADAS, actividadEsDeCiudad } from '../src/services/actividades-ciudad.js';

const CASOS: Array<[string, string, string]> = [
  ['Mumbai', 'Bombay', 'Mumbai'], ['Kolkata', 'Calcuta', 'Kolkata'], ['Kochi', 'Cochin', 'Kochi'], ['Bengaluru', 'Bangalore', 'Bengaluru'],
];

for (const [nombre, civitatis, orig] of CASOS) {
  test(`alias: ${nombre} envía también «${civitatis}»`, () => {
    const q = consultasActividadesParaDestino(nombre);
    assert.equal(q[0], civitatis, 'el nombre de la página de Civitatis va primero: los nombres comparten el máximo de resultados');
    assert.ok(q.includes(orig));
    assert.equal(new Set(q.map((x) => x.toLowerCase())).size, q.length, 'sin duplicados');
  });
  test(`alias: escribir «${civitatis}» también envía «${orig}»`, () => {
    const q = consultasActividadesParaDestino(civitatis);
    assert.equal(q[0], civitatis);
    assert.ok(q.includes(orig));
  });
}

test('alias: nombreEspanolActividades devuelve el nombre Civitatis', () => {
  assert.equal(nombreEspanolActividades('Mumbai'), 'Bombay');
  assert.equal(nombreEspanolActividades('Kolkata, India'), 'Calcuta');
  assert.equal(nombreEspanolActividades('Kochi'), 'Cochin');
  assert.equal(nombreEspanolActividades('Bengaluru'), 'Bangalore');
});

test('alias: el filtro de ubicación sigue aceptando el nombre Civitatis y rechazando otra ciudad', () => {
  assert.equal(actividadEsDeCiudad({ title: 'Tour', city: 'Bombay', location: 'Bombay' }, 'Mumbai'), true);
  assert.equal(actividadEsDeCiudad({ title: 'Tour', city: 'Delhi', location: 'Delhi' }, 'Mumbai'), false);
});

test('alias: otras ciudades no cambian', () => {
  assert.deepEqual(consultasActividadesParaDestino('Madrid'), ['Madrid']);
  assert.deepEqual(consultasActividadesParaDestino('Roma'), ['Roma', 'Rome']);
  assert.deepEqual(consultasActividadesParaDestino('Munich'), ['Múnich', 'Munich']);
  assert.deepEqual(consultasActividadesParaDestino('Bucharest'), ['Bucarest', 'Bucharest']);
  assert.deepEqual(consultasActividadesParaDestino('Chennai'), ['Chennai']);
  assert.deepEqual(consultasActividadesParaDestino('Delhi'), ['Delhi']);
  assert.equal(nombreEspanolActividades('Madrid'), null);
});

test('alias: no se añaden URLs directas nuevas (solo las verificadas)', () => {
  assert.deepEqual(Object.keys(URLS_CIVITATIS_VERIFICADAS).sort(), ['jodhpur', 'udaipur']);
  for (const d of ['Mumbai', 'Bombay', 'Kolkata', 'Kochi', 'Bengaluru']) assert.deepEqual(urlsDirectasActividades(d), []);
});
