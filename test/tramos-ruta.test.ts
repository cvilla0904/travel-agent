import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularTramos, claveCiudad, mismaCiudad, resolverTramo, idTramo } from '../src/services/tramos-ruta.ts';

const RUTA = [{ ciudad: 'Bogotá', dias: 3 }, { ciudad: 'Medellín', dias: 3 }, { ciudad: 'Cartagena', dias: 4 }, { ciudad: 'Eje Cafetero', dias: 3 }];

test('cuatro destinos: fechas encadenadas, noches por tramo y el último sale el día de vuelta', () => {
  const { tramos, avisos } = calcularTramos('r1', '2027-03-10', '2027-03-23', RUTA);
  assert.deepEqual(tramos.map((t) => [t.id, t.fechaEntrada, t.fechaSalida, t.noches]), [
    ['r1:1', '2027-03-10', '2027-03-13', 3],
    ['r1:2', '2027-03-13', '2027-03-16', 3],
    ['r1:3', '2027-03-16', '2027-03-20', 4],
    ['r1:4', '2027-03-20', '2027-03-23', 3],
  ]);
  assert.equal(tramos.at(-1)!.esUltimo, true);
  assert.deepEqual(avisos, []);
  for (let i = 1; i < tramos.length; i++) assert.equal(tramos[i]!.fechaEntrada, tramos[i - 1]!.fechaSalida, 'sin huecos ni solapes');
});

test('último destino: ocupa el tiempo restante (13 días / 12 noches de suma de ruta → sin noche sin alojamiento) y avisa si no encaja', () => {
  // La suma de días de la ruta (12) es una noche menos que el viaje (13): el último destino absorbe la noche restante.
  const r = calcularTramos('r2', '2027-03-10', '2027-03-23', RUTA.map((t, i) => (i === 3 ? { ...t, dias: 2 } : t)));
  assert.equal(r.tramos.at(-1)!.fechaSalida, '2027-03-23');
  assert.equal(r.tramos.at(-1)!.noches, 3);
  const incoherente = calcularTramos('r3', '2027-03-10', '2027-03-23', RUTA.map((t) => ({ ...t, dias: 1 })));
  assert.ok(incoherente.avisos.some((a) => /no coinciden/.test(a)), 'la discrepancia se avisa, no se oculta');
  assert.equal(incoherente.tramos.at(-1)!.fechaSalida, '2027-03-23');
});

test('tramo con menos de una noche se avisa', () => {
  const r = calcularTramos('r4', '2027-03-10', '2027-03-12', [{ ciudad: 'A', dias: 2 }, { ciudad: 'B', dias: 1 }]);
  assert.ok(r.avisos.some((a) => /B:.*0 noches/.test(a)));
});

test('claves canónicas: acentos, mayúsculas, país; homónimos distintos', () => {
  assert.equal(claveCiudad('Bogotá'), claveCiudad('  BOGOTA '));
  assert.ok(mismaCiudad('Bogotá', 'Bogotá, Colombia'));
  assert.ok(mismaCiudad('Salento', 'Salento, Quindío'));
  assert.ok(!mismaCiudad('Salento, Quindío, Colombia', 'Salento, Apulia, Italia'));
  assert.ok(!mismaCiudad('Cartagena, Colombia', 'Cartagena, España'));
  assert.ok(mismaCiudad('Cartagena de Indias'.split(' ')[0]!, 'Cartagena'));
});

test('resolverTramo: encuentra el tramo por nombre normalizado, distingue ambiguos y desconocidos', () => {
  const tramos = RUTA.map((t, i) => ({ id: idTramo('r1', i + 1), ciudad: t.ciudad }));
  assert.equal(resolverTramo(tramos, 'medellin'), 'r1:2');
  assert.equal(resolverTramo(tramos, 'Eje Cafetero, Colombia'), 'r1:4');
  assert.equal(resolverTramo(tramos, 'Cali'), null);
  const dup = [{ id: 'x:1', ciudad: 'Salento, Quindío' }, { id: 'x:2', ciudad: 'Salento, Apulia' }];
  assert.equal(resolverTramo(dup, 'Salento, Apulia'), 'x:2');
  assert.equal(resolverTramo(dup, 'Salento'), 'ambigua');
});
