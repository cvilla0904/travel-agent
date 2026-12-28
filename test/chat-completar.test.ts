// «Viaje completo»: si en la primera búsqueda el modelo omite hoteles/actividades, el servidor los completa UNA vez; nunca en seguimientos ni en otros modos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { categoriasFaltantes, opcionesDeTurno, turnoChat } from '../src/services/chat-contrato.ts';
import { registrarBloque, bloqueVuelos, bloqueHoteles } from '../src/services/resultados-estructurados.ts';

const vuelos = () => bloqueVuelos({ estado: 'ok', vuelos: [], origen: 'MAD', destino: 'OTP' });
const hoteles = () => bloqueHoteles({ destino: 'Bucarest', fechaEntrada: '2027-01-18', fechaSalida: '2027-01-22', adultos: 2, estado: 'sin_resultados', error: null, hoteles: [], diagnostico: { sinPrecio: 0 } });
const inicial = (o: object = {}) => opcionesDeTurno({ busquedaInicial: true }, 'complete', { solicitadas: true }, async () => ({ finalOutput: '' }));

test('opcionesDeTurno: busquedaInicial solo si es booleano true', () => {
  const f = async () => ({});
  assert.equal(opcionesDeTurno({ busquedaInicial: true }, 'complete', null, f).busquedaInicial, true);
  assert.equal(opcionesDeTurno({ busquedaInicial: 'true' }, 'complete', null, f).busquedaInicial, false);
  assert.equal(opcionesDeTurno({}, 'complete', null, f).busquedaInicial, false);
  assert.equal(opcionesDeTurno(undefined, 'complete', { solicitadas: false }, f).actividadesSolicitadas, false);
});

test('categoriasFaltantes: solo complete + inicial + vuelos ejecutados; actividades solo si se solicitaron', () => {
  const r = { version: 1 as const, vuelos: [vuelos()], hoteles: [], actividades: [] };
  const base = { modo: 'complete' as const, busquedaInicial: true, actividadesSolicitadas: true };
  assert.deepEqual(categoriasFaltantes(r, base), ['hoteles', 'actividades']);
  assert.deepEqual(categoriasFaltantes(r, { ...base, actividadesSolicitadas: false }), ['hoteles']);
  assert.deepEqual(categoriasFaltantes(r, { ...base, busquedaInicial: false }), [], 'seguimiento: no se completa');
  for (const modo of ['flights', 'hotels', 'activities'] as const) assert.deepEqual(categoriasFaltantes(r, { ...base, modo }), [], `modo ${modo}: nunca`);
  assert.deepEqual(categoriasFaltantes({ ...r, vuelos: [] }, base), [], 'sin vuelos buscados no se completa');
  assert.deepEqual(categoriasFaltantes({ ...r, hoteles: [hoteles()] }, { ...base, actividadesSolicitadas: false }), [], 'hoteles ya ejecutados (aunque sin resultados) no se repiten');
});

test('turnoChat: completa una vez en el mismo colector y devuelve lo completado', async () => {
  let llamadas = 0;
  const o = { ...inicial(), completar: async (m: string) => { llamadas++; assert.match(m, /hotel_agent/); registrarBloque(hoteles()); return { finalOutput: 'Alojamiento buscado' }; } };
  const r = await turnoChat(undefined, async () => { registrarBloque(vuelos()); return { finalOutput: 'Vuelos' }; }, { ...o, actividadesSolicitadas: false });
  assert.equal(r.status, 200);
  assert.equal(llamadas, 1);
  if (r.status === 200) {
    assert.equal(r.body.resultados.hoteles.length, 1);
    assert.deepEqual(r.body.completadas, ['hoteles']);
    assert.equal(r.body.response, 'Alojamiento buscado');
    assert.equal(r.body.modo, 'complete');
  }
});

test('turnoChat: si el segundo paso falla se conserva lo obtenido y se avisa; en seguimientos no se llama', async () => {
  const o = { ...inicial(), actividadesSolicitadas: false, completar: async () => { throw new Error('boom'); } };
  const r = await turnoChat(undefined, async () => { registrarBloque(vuelos()); return { finalOutput: 'Vuelos' }; }, o);
  assert.equal(r.status, 200);
  if (r.status === 200) { assert.match(r.body.aviso ?? '', /No se pudo completar la búsqueda de alojamiento/); assert.equal(r.body.resultados.vuelos.length, 1); assert.equal(r.body.response, 'Vuelos'); }
  let llamado = false;
  const seg = { modo: 'complete' as const, busquedaInicial: false, actividadesSolicitadas: true, completar: async () => { llamado = true; return {}; } };
  await turnoChat(undefined, async () => { registrarBloque(vuelos()); return { finalOutput: 'x' }; }, seg);
  assert.equal(llamado, false);
});
