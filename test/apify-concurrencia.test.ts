// Un turno del agente pide a la vez vuelos (2 ejecuciones), y actividades por ciudad: sin cupo común, la cuenta de Apify (límite de
// 5 simultáneas) rechazaba las últimas. Cliente de Apify FALSO que cuenta las ejecuciones simultáneas y rechaza la 6.ª como Apify.
import test from 'node:test';
import assert from 'node:assert/strict';
import { conCupoApify, estadoCupoApify, reiniciarPicoApify, maxEjecucionesSimultaneas } from '../src/services/apify-concurrencia.ts';
import { buscarVuelosApify } from '../src/services/apify-flights.ts';
import { buscarActividadesApifyDetallado, establecerClienteApify } from '../src/services/apify.ts';
console.info = () => {}; console.warn = () => {};
process.env.APIFY_API_TOKEN = 'token-de-prueba-no-real';
const LIMITE_APIFY = 5;

function contador() {
  let vivas = 0, pico = 0, rechazadas = 0;
  const ejecutar = async (items: unknown[]) => {
    vivas += 1; pico = Math.max(pico, vivas);
    try {
      if (vivas > LIMITE_APIFY) { rechazadas += 1; throw new Error('You have reached the limit of 5 concurrent runs'); }
      await new Promise((r) => setTimeout(r, 15));
      return { id: 'run', status: 'SUCCEEDED', defaultDatasetId: 'ds', _items: items };
    } finally { vivas -= 1; }
  };
  return { ejecutar, get pico() { return pico; }, get rechazadas() { return rechazadas; } };
}
const vuelo = { price: 400, currency: 'EUR', airlines: 'X', departure_airport: { id: 'MAD', time: '2027-02-08 10:00' }, arrival_airport: { id: 'BOG', time: '2027-02-08 14:00' }, duration: '10 h', stops: 0, flight_number: 'XX 1' };

async function turno(c: ReturnType<typeof contador>) {
  const clienteVuelos = { actor: () => ({ call: async () => c.ejecutar([vuelo]) }), dataset: () => ({ listItems: async () => ({ items: [vuelo] }) }) };
  establecerClienteApify(() => ({ actor: () => ({ call: async () => c.ejecutar([]) }), dataset: () => ({ listItems: async () => ({ items: [] }) }) }));
  const vuelos = ['ida', 'vuelta'].map(() => buscarVuelosApify({ origen: 'MAD', destino: 'BOG', fechaIda: '2027-02-08', pasajeros: 2 }, { crearCliente: () => clienteVuelos as any }));
  const act = ['Bogotá', 'Medellín', 'Cartagena', 'Cali', 'Pereira', 'Santa Marta'].map((d) => buscarActividadesApifyDetallado({ destino: d }));
  return Promise.allSettled([...vuelos, ...act]);
}

test('SIN cupo (límite subido artificialmente): 8 ejecuciones simultáneas superan las 5 de Apify y las últimas se rechazan (demuestra la causa)', async () => {
  process.env.APIFY_MAX_EJECUCIONES_SIMULTANEAS = '20';
  const c = contador(); const r = await turno(c);
  delete process.env.APIFY_MAX_EJECUCIONES_SIMULTANEAS;
  assert.ok(c.pico > LIMITE_APIFY && c.rechazadas > 0, `pico ${c.pico}, rechazadas ${c.rechazadas}`);
  assert.ok(r.some((x) => x.status === 'rejected'));
});

test('CON cupo común (por defecto): nunca más de 4 simultáneas, ninguna rechazada y todas terminan', async () => {
  assert.equal(maxEjecucionesSimultaneas(), 4);
  reiniciarPicoApify();
  const c = contador(); const r = await turno(c);
  assert.ok(c.pico <= 4, `pico ${c.pico}`);
  assert.equal(c.rechazadas, 0);
  assert.equal(r.filter((x) => x.status === 'rejected').length, 0, JSON.stringify(r.filter((x) => x.status === 'rejected')).slice(0, 200));
  assert.deepEqual([estadoCupoApify().activas, estadoCupoApify().enCola], [0, 0], 'el cupo se libera siempre');
});

test('un fallo dentro de una ejecución libera el cupo (no bloquea la cola)', async () => {
  await assert.rejects(conCupoApify(async () => { throw new Error('boom'); }), /boom/);
  assert.equal(estadoCupoApify().activas, 0);
  assert.equal(await conCupoApify(async () => 7), 7);
});
