// Madrid → Bogotá, 1–12 febrero 2027, 2 adultos: parámetros que Mogavel envía al actor y qué hace con cada respuesta posible.
// Cliente de Apify FALSO: sin red, sin créditos. NO es una respuesta real del actor: sirve para comprobar el comportamiento de
// Mogavel; el motivo real por el que una dirección vino vacía en la Preview solo puede conocerse con la ejecución real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { buscarVuelosApify } from '../src/services/apify-flights.ts';
console.info = () => {}; console.warn = () => {};
process.env.APIFY_API_TOKEN = 'token-de-prueba-no-real';

const P = { origen: 'Madrid', destino: 'Bogotá', fechaIda: '2027-02-01', fechaVuelta: '2027-02-12', pasajeros: 2 };
const ida = (precio: number | undefined, extra: Record<string, unknown> = {}) => ({ ...(precio === undefined ? {} : { price: precio }), currency: 'EUR', airlines: 'Avianca', departure_airport: { name: 'Madrid', id: 'MAD', time: '2027-02-01 10:00' }, arrival_airport: { name: 'El Dorado', id: 'BOG', time: '2027-02-01 14:30' }, duration: '10 h 30 min', stops: 0, flight_number: 'AV 1', ...extra });
const vuelta = (precio: number | undefined, extra: Record<string, unknown> = {}) => ({ ...(precio === undefined ? {} : { price: precio }), currency: 'EUR', airlines: 'Iberia', departure_airport: { name: 'El Dorado', id: 'BOG', time: '2027-02-12 20:00' }, arrival_airport: { name: 'Madrid', id: 'MAD', time: '2027-02-13 12:30' }, duration: '9 h 30 min', stops: 0, flight_number: 'IB 2', ...extra });

/** Cliente falso: la dirección se identifica por departure_id (BOG = vuelta). Registra el input exacto de cada ejecución. */
function clienteFalso(datos: { ida: unknown[]; vuelta: unknown[] }, estados: { ida?: string; vuelta?: string } = {}, llamadas: any[] = []) {
  return {
    actor: () => ({
      call: async (input: any, opts: any) => {
        const dir = input.departure_id === 'BOG' ? 'vuelta' : 'ida';
        llamadas.push({ dir, input, opts });
        return { id: `run-${dir}`, status: estados[dir] ?? 'SUCCEEDED', defaultDatasetId: `ds-${dir}` };
      },
    }),
    dataset: (id: string) => ({ listItems: async () => ({ items: id === 'ds-vuelta' ? datos.vuelta : datos.ida }) }),
    run: () => ({ abort: async () => ({}) }),
  };
}
const buscarCon = (cliente: any) => buscarVuelosConEstado(P, { buscar: (p: any) => buscarVuelosApify(p, { crearCliente: () => cliente }) });

test('PARÁMETROS REALES: dos ejecuciones de SOLO IDA independientes (MAD→BOG el 1 feb y BOG→MAD el 12 feb), 2 adultos, sin return_date', async () => {
  const llamadas: any[] = [];
  await buscarCon(clienteFalso({ ida: [ida(400)], vuelta: [vuelta(450)] }, {}, llamadas));
  assert.equal(llamadas.length, 2, 'una ejecución por sentido');
  const i = llamadas.find((l) => l.dir === 'ida')!.input, v = llamadas.find((l) => l.dir === 'vuelta')!.input;
  assert.deepEqual([i.departure_id, i.arrival_id, i.outbound_date, i.adults], ['MAD', 'BOG', '2027-02-01', 2]);
  assert.deepEqual([v.departure_id, v.arrival_id, v.outbound_date, v.adults], ['BOG', 'MAD', '2027-02-12', 2]);
  for (const x of [i, v]) { assert.equal('return_date' in x, false, 'Mogavel nunca pide al actor la modalidad «ida y vuelta» de Google Flights'); assert.equal(x.currency, 'EUR'); }
});

test('con vuelos en los dos sentidos: itinerario completo y precio total = ida + vuelta (nunca un precio de un solo sentido como total)', async () => {
  const r = await buscarCon(clienteFalso({ ida: [ida(400)], vuelta: [vuelta(450)] }));
  assert.equal(r.estado, 'ok');
  assert.equal(r.vuelos.length, 1);
  assert.equal(r.vuelos[0].tipo, 'Ida y vuelta');
  assert.equal(r.vuelos[0].precioTotal, 850);
});

test('la vuelta responde SIN ningún vuelo (dataset vacío): información parcial, solo ida marcada como tal, sin total inventado', async () => {
  const r = await buscarCon(clienteFalso({ ida: [ida(400), ida(520)], vuelta: [] }));
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.length === 2 && r.vuelos.every((v: any) => v.tipo === 'Solo ida' && v.esIdaVuelta === false));
  assert.match(r.avisos.join(' '), /no devolvió vuelos con precio para la vuelta/);
  assert.deepEqual(r.direccionesConError, [], 'no es un error del proveedor: respondió vacío');
  // El diagnóstico interno identifica la ejecución vacía para buscarla en la consola de Apify.
  const d: any = r.diagnostico;
  assert.deepEqual([d.candidatos.ida, d.candidatos.vuelta], [2, 0]);
  assert.equal(d.actor.vuelta.runId, 'run-vuelta');
  assert.equal(d.actor.vuelta.datasetId, 'ds-vuelta');
  assert.equal(d.actor.ida.runId, 'run-ida');
});

test('la vuelta llega con registros pero SIN precio: no se suma nada; parcial con la causa', async () => {
  const r = await buscarCon(clienteFalso({ ida: [ida(400)], vuelta: [vuelta(undefined)] }));
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.every((v: any) => v.tipo === 'Solo ida'));
  // Registros que el extractor no reconoce como vuelo: se comunica como fallo de la vuelta (no como «no hay vuelos») y no se inventa total.
  assert.equal((r.diagnostico as any).conPrecio.vuelta, 0);
  assert.deepEqual(r.direccionesConError, ['vuelta']);
  assert.match(r.avisos.join(' '), /No se pudo consultar la vuelta/);
});

test('la ejecución de la vuelta sigue RUNNING sin resultados: se comunica como «no se pudo consultar la vuelta», no como «no hay vuelos»', async () => {
  const r = await buscarCon(clienteFalso({ ida: [ida(400)], vuelta: [] }, { vuelta: 'RUNNING' }));
  assert.equal(r.estado, 'parcial');
  assert.deepEqual(r.direccionesConError, ['vuelta']);
  assert.match(r.avisos.join(' '), /No se pudo consultar la vuelta/);
});

test('la vuelta falla (FAILED) y la ida va bien: parcial con aviso; si fallan las dos, error del proveedor', async () => {
  const parcial = await buscarCon(clienteFalso({ ida: [ida(400)], vuelta: [] }, { vuelta: 'FAILED' }));
  assert.equal(parcial.estado, 'parcial');
  assert.deepEqual(parcial.direccionesConError, ['vuelta']);
  const error = await buscarCon(clienteFalso({ ida: [ida(400)], vuelta: [] }, { ida: 'FAILED', vuelta: 'FAILED' }));
  assert.equal(error.estado, 'error_proveedor');
  assert.equal(error.vuelos.length, 0);
});

test('monedas distintas en ida y vuelta: no se suman ni se convierten', async () => {
  const r = await buscarCon(clienteFalso({ ida: [ida(400)], vuelta: [vuelta(450, { currency: 'USD' })] }));
  assert.notEqual(r.estado, 'ok');
  assert.ok(!r.vuelos.some((v: any) => v.tipo === 'Ida y vuelta'));
});
