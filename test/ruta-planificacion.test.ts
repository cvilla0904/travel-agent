import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_CIUDADES_RUTA, planificarRutaPura, revisarRuta, equivalenciasPorCiudad, type ParadaGuardada } from '../src/services/ruta-planificacion.ts';

const c = (ciudad: string, dias: number) => ({ ciudad, dias });
const guardada = (lista: Array<[string, number]>): ParadaGuardada[] => lista.map(([ciudad, dias], i) => ({ orden: i + 1, ciudad, dias }));

/* ---------- Rutas de 4, 6, 8 y 10 ciudades ---------- */

const NOMBRES = ['Bogotá', 'Medellín', 'Cartagena de Indias', 'Barranquilla', 'Santa Marta', 'Cali', 'Eje Cafetero', 'Villa de Leyva', 'San Andrés', 'Leticia'];

for (const n of [4, 6, 8, 10]) {
  test(`ruta de ${n} ciudades: se conservan todas, en orden y con los días pedidos`, () => {
    const pedido = NOMBRES.slice(0, n).map((x, i) => c(x, 2 + (i % 2)));
    const total = pedido.reduce((s, p) => s + p.dias, 0);
    const plan = planificarRutaPura(pedido, total);
    assert.deepEqual(plan.ruta.map((p) => p.ciudad), NOMBRES.slice(0, n));
    assert.deepEqual(plan.ruta.map((p) => p.dias), pedido.map((p) => p.dias));
    assert.equal(plan.diferenciaDias, 0);
    assert.equal(plan.requiereConfirmacion, false);
    assert.deepEqual(plan.avisos, []);
    // Días consecutivos sin huecos ni solapes.
    plan.ruta.forEach((p, i) => {
      assert.equal(p.orden, i + 1);
      assert.equal(p.diaInicio, i === 0 ? 1 : plan.ruta[i - 1]!.diaFin + 1);
      assert.equal(p.diaFin, p.diaInicio + p.dias - 1);
    });
  });
}

test('ruta que empieza y termina en la misma ciudad: Bogotá se conserva DOS veces, cada una con sus días', () => {
  const plan = planificarRutaPura([c('Bogotá', 1), c('Medellín', 3), c('Cartagena de Indias', 3), c('Barranquilla', 2), c('Santa Marta', 2), c('Cali', 2), c('Bogotá', 1)], 14);
  assert.equal(plan.ruta.length, 7);
  assert.equal(plan.ruta[0]!.ciudad, 'Bogotá');
  assert.equal(plan.ruta[6]!.ciudad, 'Bogotá');
  assert.equal(plan.ruta[0]!.dias, 1);
  assert.equal(plan.ruta[6]!.dias, 1);
  assert.equal(plan.diferenciaDias, 0);
  assert.equal(plan.requiereConfirmacion, false);
});

test('el caso real de la prueba: 7 paradas en 13 días no se reducen a 4 ni se inflan hacia la última', () => {
  const plan = planificarRutaPura([c('Bogotá', 1), c('Medellín', 2), c('Cartagena de Indias', 2), c('Barranquilla', 2), c('Santa Marta', 2), c('Cali', 2), c('Bogotá', 2)], 13);
  assert.equal(plan.ruta.length, 7);
  assert.equal(plan.ruta[3]!.dias, 2, 'Barranquilla conserva sus 2 días (antes pasaba a 8)');
  assert.equal(plan.diasAsignados, 13);
  assert.equal(plan.diferenciaDias, 0);
});

/* ---------- Límite ---------- */

test(`el tope es ${MAX_CIUDADES_RUTA} paradas: las que no caben se listan, nunca se pierden en silencio`, () => {
  const pedido = Array.from({ length: 14 }, (_, i) => c(`Ciudad ${i + 1}`, 1));
  const plan = planificarRutaPura(pedido, 14);
  assert.equal(plan.ruta.length, MAX_CIUDADES_RUTA);
  assert.deepEqual(plan.ciudadesNoIncluidas, ['Ciudad 13', 'Ciudad 14']);
  assert.equal(plan.requiereConfirmacion, true);
  assert.match(plan.avisos.join(' '), /máximo 12 paradas[\s\S]*Ciudad 13[\s\S]*Ciudad 14/);
});

test('exactamente 12 paradas se aceptan sin aviso', () => {
  const plan = planificarRutaPura(Array.from({ length: 12 }, (_, i) => c(`C${i}`, 1)), 12);
  assert.equal(plan.ruta.length, 12);
  assert.deepEqual(plan.ciudadesNoIncluidas, []);
  assert.equal(plan.requiereConfirmacion, false);
});

/* ---------- Días: sin redistribución arbitraria ---------- */

test('si la suma de días supera la duración, no se recorta nada: se informa de la diferencia y se pide confirmar', () => {
  const plan = planificarRutaPura([c('Bogotá', 4), c('Medellín', 4), c('Cartagena de Indias', 4)], 10);
  assert.deepEqual(plan.ruta.map((p) => p.dias), [4, 4, 4]);
  assert.equal(plan.diferenciaDias, 2);
  assert.equal(plan.requiereConfirmacion, true);
  assert.match(plan.avisos[0]!, /supera en 2/);
});

test('si sobran días, NO se suman a la última ciudad: se informa y se pide confirmar', () => {
  const plan = planificarRutaPura([c('Bogotá', 1), c('Medellín', 2), c('Cartagena de Indias', 2)], 13);
  assert.deepEqual(plan.ruta.map((p) => p.dias), [1, 2, 2]);
  assert.equal(plan.diasAsignados, 5);
  assert.equal(plan.diferenciaDias, -8);
  assert.equal(plan.requiereConfirmacion, true);
  assert.match(plan.avisos[0]!, /8 sin asignar/);
});

/* ---------- Duplicados ---------- */

test('solo se une la repetición CONSECUTIVA; la no consecutiva se conserva', () => {
  const plan = planificarRutaPura([c('Bogotá', 1), c('Bogotá', 2), c('Medellín', 2), c('Bogotá', 1)], 6);
  assert.deepEqual(plan.ruta.map((p) => `${p.ciudad}:${p.dias}`), ['Bogotá:3', 'Medellín:2', 'Bogotá:1']);
  assert.match(plan.avisos.join(' '), /dos veces seguidas/);
});

test('«Bogotá», «bogota» y «Bogotá, Colombia» son la misma ciudad; «Salento, Quindío» y «Salento, Apulia» no', () => {
  const a = planificarRutaPura([c('Bogotá', 1), c('bogota', 1)], 2);
  assert.equal(a.ruta.length, 1);
  const b = planificarRutaPura([c('Salento, Quindío', 1), c('Salento, Apulia', 1)], 2);
  assert.equal(b.ruta.length, 2);
});

test('entradas inválidas se ignoran; sin ninguna válida la ruta queda vacía', () => {
  assert.equal(planificarRutaPura([c('', 2), c('X', 0), null, { ciudad: 5 }], 5).ruta.length, 0);
  assert.equal(planificarRutaPura('no es una lista', 5).ruta.length, 0);
});

/* ---------- Revisión de ruta ---------- */

const BASE = guardada([['Bogotá', 4], ['Medellín', 4], ['Cartagena de Indias', 4], ['Eje Cafetero', 2]]);

test('«incorpora Barranquilla y Cali»: se añaden las dos, el resto se conserva y se identifica', () => {
  const r = revisarRuta(BASE, 14, [
    { accion: 'anadir', ciudad: 'Barranquilla', dias: 2, despuesDeOrden: 3 },
    { accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 },
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.ruta.map((p) => p.ciudad), ['Bogotá', 'Medellín', 'Cali', 'Cartagena de Indias', 'Barranquilla', 'Eje Cafetero']);
  assert.deepEqual(r.paradasNuevas.sort(), [3, 5]);
  assert.deepEqual(r.paradasQuitadas, []);
  // Las cuatro originales siguen, ahora con su nuevo orden.
  assert.deepEqual(r.equivalencias.map((e) => [e.ordenAnterior, e.ordenNuevo]), [[1, 1], [2, 2], [3, 4], [4, 6]]);
});

test('fechasCambiadas: una parada anterior a un alta conserva fechas; las posteriores las ven desplazadas', () => {
  const r = revisarRuta(BASE, 14, [{ accion: 'anadir', ciudad: 'Cali', dias: 2, despuesDeOrden: 2 }]);
  assert.ok(r.ok);
  const f = Object.fromEntries(r.equivalencias.map((e) => [e.ordenAnterior, e.fechasCambiadas]));
  assert.deepEqual(f, { 1: false, 2: false, 3: true, 4: true });
});

test('añadir al final no cambia las fechas de nada que ya estaba', () => {
  const r = revisarRuta(BASE, 16, [{ accion: 'anadir', ciudad: 'Cali', dias: 2 }]);
  assert.ok(r.ok);
  assert.ok(r.equivalencias.every((e) => !e.fechasCambiadas));
  assert.equal(r.vueloAfectado, true, 'la última ciudad cambia: afecta al vuelo de regreso');
});

test('cambiar días: la parada y las siguientes cambian de fechas; las anteriores no', () => {
  const r = revisarRuta(BASE, 14, [{ accion: 'cambiar_dias', ciudad: 'Medellín', dias: 3 }]);
  assert.ok(r.ok);
  const f = Object.fromEntries(r.equivalencias.map((e) => [e.ordenAnterior, e.fechasCambiadas]));
  assert.deepEqual(f, { 1: false, 2: true, 3: true, 4: true });
  assert.equal(r.vueloAfectado, false);
});

test('quitar: la parada no queda en las equivalencias y se declara quitada', () => {
  const r = revisarRuta(BASE, 10, [{ accion: 'quitar', ciudad: 'Medellín' }]);
  assert.ok(r.ok);
  assert.deepEqual(r.paradasQuitadas, [2]);
  assert.deepEqual(r.ruta.map((p) => p.ciudad), ['Bogotá', 'Cartagena de Indias', 'Eje Cafetero']);
});

test('mover: conserva la identidad aunque cambie de posición', () => {
  const r = revisarRuta(BASE, 14, [{ accion: 'mover', ciudad: 'Eje Cafetero', despuesDeOrden: 1 }]);
  assert.ok(r.ok);
  assert.deepEqual(r.ruta.map((p) => p.ciudad), ['Bogotá', 'Eje Cafetero', 'Medellín', 'Cartagena de Indias']);
  assert.deepEqual(r.equivalencias.find((e) => e.ordenAnterior === 4), { ordenAnterior: 4, ordenNuevo: 2, fechasCambiadas: true });
});

test('sustituir pierde la identidad: la ciudad nueva NO hereda hoteles ni actividades de la anterior', () => {
  const r = revisarRuta(BASE, 14, [{ accion: 'sustituir', ciudad: 'Eje Cafetero', por: 'Cali' }]);
  assert.ok(r.ok);
  assert.deepEqual(r.paradasNuevas, [4]);
  assert.deepEqual(r.paradasQuitadas, [4]);
});

test('una ciudad repetida exige indicar el orden y no se adivina', () => {
  const circular = guardada([['Bogotá', 1], ['Medellín', 3], ['Bogotá', 1]]);
  const ambigua = revisarRuta(circular, 5, [{ accion: 'cambiar_dias', ciudad: 'Bogotá', dias: 2 }]);
  assert.equal(ambigua.ok, false);
  assert.match((ambigua as { error: string }).error, /varias veces[\s\S]*1 y 3/);
  const concreta = revisarRuta(circular, 6, [{ accion: 'cambiar_dias', orden: 3, dias: 2 }]);
  assert.ok(concreta.ok);
  assert.deepEqual(concreta.ruta.map((p) => p.dias), [1, 3, 2]);
});

test('si una operación falla no se aplica ninguna', () => {
  const r = revisarRuta(BASE, 14, [
    { accion: 'anadir', ciudad: 'Cali', dias: 2 },
    { accion: 'quitar', ciudad: 'Leticia' },
  ]);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /«Leticia» no es una parada/);
});

test('añadir sin días falla pidiendo el dato: no se inventan', () => {
  const r = revisarRuta(BASE, 14, [{ accion: 'anadir', ciudad: 'Cali', dias: 0 }]);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /cuántos días/);
});

test('revisar con ruta de 12 + 1 nueva: se informa del tope, no se pierde la petición', () => {
  const doce = guardada(Array.from({ length: 12 }, (_, i) => [`C${i}`, 1] as [string, number]));
  const r = revisarRuta(doce, 13, [{ accion: 'anadir', ciudad: 'Extra', dias: 1, despuesDeOrden: 0 }]);
  assert.ok(r.ok);
  assert.equal(r.ruta.length, 12);
  assert.deepEqual(r.ciudadesNoIncluidas, ['C11']);
  assert.equal(r.requiereConfirmacion, true);
});

/* ---------- Equivalencias cuando la ruta se reescribe completa ---------- */

test('equivalenciasPorCiudad: la n-ésima aparición de una ciudad equivale a la n-ésima anterior (Bogotá repetida)', () => {
  const anterior = guardada([['Bogotá', 1], ['Medellín', 3], ['Bogotá', 1]]);
  const nueva = planificarRutaPura([c('Bogotá', 1), c('Cali', 2), c('Medellín', 3), c('Bogotá', 1)], 7).ruta;
  const e = equivalenciasPorCiudad(anterior, nueva);
  assert.deepEqual(e.map((x) => [x.ordenAnterior, x.ordenNuevo]), [[1, 1], [2, 3], [3, 4]]);
  assert.equal(e.find((x) => x.ordenAnterior === 1)!.fechasCambiadas, false);
  assert.equal(e.find((x) => x.ordenAnterior === 2)!.fechasCambiadas, true);
});
