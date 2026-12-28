// «Solo ida» / «Ida y vuelta»: validación en el servidor, mensaje al agente y propagación real hasta la petición al proveedor.
// TODO con proveedor y cliente de Apify FALSOS: no se ejecuta ningún actor ni se gasta nada. Demuestran que Mogavel construye la
// petición correcta (una sola ejecución, sin fecha de vuelta); que el actor real responda con vuelos de solo ida solo puede
// comprobarse con una búsqueda real (ver informe).
import test from 'node:test';
import assert from 'node:assert/strict';
import { conTipoViaje, mensajeConTipoViaje, tipoViajeActual, validarTipoViaje } from '../src/services/tipo-viaje.ts';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { buscarVuelosApify } from '../src/services/apify-flights.ts';
import { bloqueVuelos } from '../src/services/resultados-estructurados.ts';
import { turnoChat } from '../src/services/chat-contrato.ts';

const fila = (de: string, a: string, precio: number, extra: Record<string, unknown> = {}) => ({
  price: precio, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 1, duration: '5 h 10 min', flight_number: 'XX 1',
  departure_airport: de, arrival_airport: a, departs: `${de === 'MAD' ? '2027-02-16' : '2027-02-19'} 08:00`, arrives: `${de === 'MAD' ? '2027-02-16' : '2027-02-19'} 13:10`, ...extra,
});
function proveedor() {
  const llamadas: any[] = [];
  return { llamadas, buscar: async (p: any) => { llamadas.push(p); return p.destino === 'MAD' ? [fila('BTS', 'MAD', 320)] : [fila('MAD', 'BTS', 600)]; } };
}
const P = { origen: 'Madrid', destino: 'Bratislava (BTS)', fechaIda: '2027-02-16', pasajeros: 2 };

/* ---------- Validación y mensaje ---------- */

test('validarTipoViaje: ausente = no indicado; solo «ida_vuelta» y «solo_ida»; cualquier otra cosa es un 400', () => {
  assert.deepEqual(validarTipoViaje(undefined), { ok: true, tipoViaje: null });
  assert.deepEqual(validarTipoViaje(null), { ok: true, tipoViaje: null });
  assert.deepEqual(validarTipoViaje('solo_ida'), { ok: true, tipoViaje: 'solo_ida' });
  assert.deepEqual(validarTipoViaje('ida_vuelta'), { ok: true, tipoViaje: 'ida_vuelta' });
  for (const malo of ['', 'ida', 'SOLO_IDA', 'multidestino', 1, true, {}, []]) {
    const v = validarTipoViaje(malo);
    assert.equal(v.ok, false, String(malo));
    if (!v.ok) assert.equal(v.status, 400);
  }
});

test('mensaje al agente: «Solo ida» añade la instrucción; «Ida y vuelta» y sin tipo no cambian el mensaje de siempre', () => {
  const m = 'Quiero viajar de Madrid a Bratislava';
  assert.equal(mensajeConTipoViaje(m, null), m);
  assert.equal(mensajeConTipoViaje(m, 'ida_vuelta'), m);
  const solo = mensajeConTipoViaje(m, 'solo_ida');
  assert.ok(solo.startsWith(m));
  assert.match(solo, /SOLO IDA/);
  assert.match(solo, /SIN fechaVuelta/);
  assert.match(solo, /no pidas fecha de vuelta/i);
  assert.match(solo, /noches/);
});

test('contexto del tipo de viaje: viaja por awaits anidados y no se filtra a otras peticiones', async () => {
  assert.equal(tipoViajeActual(), undefined);
  const dentro = await conTipoViaje('solo_ida', async () => { await new Promise((r) => setTimeout(r, 5)); return tipoViajeActual(); });
  assert.equal(dentro, 'solo_ida');
  assert.equal(tipoViajeActual(), undefined);
  const [a, b] = await Promise.all([
    conTipoViaje('solo_ida', async () => { await new Promise((r) => setTimeout(r, 10)); return tipoViajeActual(); }),
    conTipoViaje('ida_vuelta', async () => { await new Promise((r) => setTimeout(r, 1)); return tipoViajeActual(); }),
  ]);
  assert.deepEqual([a, b], ['solo_ida', 'ida_vuelta']);
  assert.equal(conTipoViaje(null, () => tipoViajeActual()), undefined);
});

/* ---------- Propagación al proveedor ---------- */

test('«Solo ida»: una sola búsqueda (la de ida), sin fecha de vuelta ni sentido de vuelta, aunque el modelo envíe fechaVuelta y destinoRegreso', async () => {
  const { buscar, llamadas } = proveedor();
  const r = await conTipoViaje('solo_ida', () => buscarVuelosConEstado(
    { ...P, fechaVuelta: '2027-02-19', destinoRegreso: 'Viena' }, { buscar }));
  assert.equal(llamadas.length, 1, 'no se consulta el sentido de vuelta');
  assert.equal(llamadas[0].origen, 'MAD');
  assert.equal(llamadas[0].destino, 'BTS');
  assert.equal(llamadas[0].fechaIda, '2027-02-16');
  assert.equal(r.estado, 'ok');
  assert.equal(r.tipoViaje, 'solo_ida');
  assert.equal(r.fechaVuelta, '');
  assert.equal(r.destinoRegreso, undefined, 'tampoco se arma un itinerario abierto');
  assert.ok(r.vuelos.length > 0 && r.vuelos.every((v: any) => v.esIdaVuelta === false && v.tipo === 'Solo ida'));
  assert.equal(r.vuelos[0].precioTotal, 600);
  assert.equal(r.vuelos[0].precioPorPersona, 300, 'total del grupo entre 2 pasajeros');
  assert.ok(!r.avisos.some((a) => /itinerario completo|vuelta/i.test(a)), 'en solo ida no se avisa de falta de vuelta');
  const b = bloqueVuelos(r);
  assert.equal(b.consulta.tipoViaje, 'solo_ida');
  assert.equal(b.consulta.fechaVuelta, null);
  assert.equal(b.estado, 'ok');
});

test('«Ida y vuelta»: ambas direcciones, y con el tipo elegido expresamente sin fecha de vuelta no se busca nada ni se degrada a solo ida', async () => {
  const completa = proveedor();
  const r = await conTipoViaje('ida_vuelta', () => buscarVuelosConEstado({ ...P, fechaVuelta: '2027-02-19' }, { buscar: completa.buscar }));
  assert.equal(completa.llamadas.length, 2);
  assert.equal(r.estado, 'ok');
  assert.equal(r.tipoViaje, 'ida_vuelta');
  assert.ok(r.vuelos.every((v: any) => v.esIdaVuelta === true));

  const sinVuelta = proveedor();
  const e = await conTipoViaje('ida_vuelta', () => buscarVuelosConEstado({ ...P, fechaVuelta: '' }, { buscar: sinVuelta.buscar }));
  assert.equal(sinVuelta.llamadas.length, 0, 'no se gastan llamadas');
  assert.equal(e.estado, 'error_parametros');
  assert.match(e.error!, /falta la fecha de vuelta/);
  assert.deepEqual(e.vuelos, []);
});

test('sin tipo fijado (clientes anteriores, tests): el comportamiento no cambia (sin fecha de vuelta = solo ida; con ella, ida y vuelta)', async () => {
  const a = proveedor();
  const soloIda = await buscarVuelosConEstado({ ...P, fechaVuelta: '' }, { buscar: a.buscar });
  assert.equal(a.llamadas.length, 1);
  assert.equal(soloIda.tipoViaje, 'solo_ida');
  const b = proveedor();
  const ida_vuelta = await buscarVuelosConEstado({ ...P, fechaVuelta: '2027-02-19' }, { buscar: b.buscar });
  assert.equal(b.llamadas.length, 2);
  assert.equal(ida_vuelta.tipoViaje, 'ida_vuelta');
});

test('petición al actor en «Solo ida» (contrato): una única ejecución, un sentido, sin return_date, con los adultos y varios aeropuertos de la ciudad', async () => {
  const entradas: any[] = [];
  const cliente = {
    actor: () => ({ call: async (input: any) => { entradas.push(input); return { id: 'r', status: 'SUCCEEDED', defaultDatasetId: 'd' }; } }),
    dataset: () => ({ listItems: async () => ({ items: [fila('MAD', 'BTS', 600)] }) }),
  };
  process.env.APIFY_API_TOKEN = 'x';
  console.info = () => {};
  const buscar = (p: any) => buscarVuelosApify(p, { crearCliente: () => cliente as any });
  await conTipoViaje('solo_ida', () => buscarVuelosConEstado({ ...P, destino: 'Bratislava', fechaVuelta: '2027-02-19' }, { buscar }));
  assert.equal(entradas.length, 1, 'una ejecución del actor');
  assert.equal(entradas[0].departure_id, 'MAD');
  assert.equal(entradas[0].arrival_id, 'BTS,VIE');
  assert.equal(entradas[0].outbound_date, '2027-02-16');
  assert.equal(entradas[0].adults, 2);
  assert.equal(entradas[0].return_date, undefined);
  assert.ok(!Object.keys(entradas[0]).some((k) => /return|inbound/i.test(k)));
});

test('extremo a extremo del servidor: conTipoViaje + turnoChat + herramienta de vuelos → bloque estructurado de solo ida', async () => {
  const { buscar, llamadas } = proveedor();
  const turno = await conTipoViaje('solo_ida', () => turnoChat(undefined, async () => {
    // El «modelo» llama a la herramienta con una fecha de vuelta de más.
    await buscarVuelosConEstado({ ...P, fechaVuelta: '2027-02-19' }, { buscar });
    return { finalOutput: 'Vuelos de solo ida a Bratislava.' };
  }));
  assert.equal(turno.status, 200);
  assert.equal(llamadas.length, 1);
  if (turno.status !== 200) return;
  const bloque = turno.body.resultados.vuelos[0]!;
  assert.equal(bloque.consulta.tipoViaje, 'solo_ida');
  assert.equal(bloque.consulta.fechaVuelta, null);
  assert.ok(bloque.opciones.every((o) => o.esIdaVuelta === false && o.vuelta === null));
});
