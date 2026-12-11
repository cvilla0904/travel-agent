import test from 'node:test';
import assert from 'node:assert/strict';
import { pedirCambioSeleccion } from '../src/services/acciones-seleccion.ts';
import { conColectorResultados } from '../src/services/resultados-estructurados.ts';

const RUTA = { pais: 'Colombia', duracionDias: 13, ruta: [
  { orden: 1, ciudad: 'Bogotá', dias: 3 }, { orden: 2, ciudad: 'Medellín', dias: 3 }, { orden: 3, ciudad: 'Cartagena', dias: 4 }, { orden: 4, ciudad: 'Eje Cafetero', dias: 3 },
] };

test('quitar la actividad de Medellín: acción estructurada con el tramo canónico y mensaje que no afirma que esté hecho', async () => {
  const r = await conColectorResultados(async () => pedirCambioSeleccion({ rutaId: 'r1', accion: 'quitar', tipo: 'actividad', ciudad: 'medellin' }, RUTA));
  assert.ok(r.ok && r.valor.ok);
  assert.deepEqual(r.resultados.acciones, [{ accion: 'quitar', tipo: 'actividad', nombre: null, proveedor: null, tramo: { id: 'r1:2', rutaId: 'r1', orden: 2, ciudad: 'Medellín' } }]);
  assert.match(r.valor.mensaje, /NO afirmes que ya está hecho/);
});

test('ciudad fuera de la ruta o seleccionar sin nombre: no se registra ninguna acción', async () => {
  const r = await conColectorResultados(async () => [
    pedirCambioSeleccion({ rutaId: 'r1', accion: 'quitar', tipo: 'hotel', ciudad: 'Cali' }, RUTA),
    pedirCambioSeleccion({ rutaId: 'r1', accion: 'seleccionar', tipo: 'hotel', ciudad: 'Bogotá' }, RUTA),
    pedirCambioSeleccion({ rutaId: 'r1', accion: 'quitar', tipo: 'hotel', ciudad: 'Bogotá' }, null),
  ]);
  assert.ok(r.ok);
  assert.deepEqual(r.valor.map((x) => x.ok), [false, false, false]);
  assert.equal(r.resultados.acciones, undefined);
});
