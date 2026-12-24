// Vuelos de un viaje multidestino por Colombia: región sin aeropuerto propio (Eje Cafetero), rechazo del mismo aeropuerto en
// ambos extremos ANTES de llamar al proveedor y distinción entre aeropuerto pedido y alternativo. Proveedor simulado: no se
// ejecuta ningún actor ni se gasta nada.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolverAeropuertoVuelo } from '../src/services/aeropuertos-vuelos.ts';
import { planAeropuertos, codigosDelPlan } from '../src/services/aeropuertos-cercanos.ts';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { bloqueVuelos } from '../src/services/resultados-estructurados.ts';

const BASE = { fechaIda: '2027-03-10', fechaVuelta: '2027-03-23', pasajeros: 2 };
function proveedor(filas: (p: any) => any[] = () => []) {
  const llamadas: any[] = [];
  return { llamadas, buscar: async (p: any) => { llamadas.push(p); return filas(p); } };
}
const fila = (de: string, a: string) => ({
  price: 300, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 1, duration: '5 h 10 min', flight_number: 'XX 1',
  departure_airport: de, arrival_airport: a, departs: '2027-03-10 08:00', arrives: '2027-03-10 13:10',
});

test('Eje Cafetero se resuelve a Pereira (PEI) con Armenia (AXM) como alternativa, sin inventar un aeropuerto', () => {
  const ap = resolverAeropuertoVuelo('Eje Cafetero', 'destino');
  assert.equal(ap.iata, 'PEI');
  assert.match(ap.aviso ?? '', /Eje Cafetero/);
  assert.match(ap.aviso ?? '', /PEI/);
  assert.match(ap.aviso ?? '', /AXM/);
  assert.deepEqual(codigosDelPlan(planAeropuertos(ap, 'Eje Cafetero')), ['PEI', 'AXM']);
  const conPais = resolverAeropuertoVuelo('Eje Cafetero, Colombia', 'destino');
  assert.equal(conPais.iata, 'PEI');
});

test('las ciudades con aeropuerto propio no cambian: Bogotá BOG, Medellín MDE, Cartagena CTG', () => {
  assert.equal(resolverAeropuertoVuelo('Bogotá', 'destino').iata, 'BOG');
  assert.equal(resolverAeropuertoVuelo('Medellín', 'destino').iata, 'MDE');
  assert.equal(resolverAeropuertoVuelo('Cartagena', 'destino').iata, 'CTG');
});

test('BOG→BOG se rechaza antes de llamar al proveedor, con un mensaje que dice qué corregir', async () => {
  const prov = proveedor();
  const r = await buscarVuelosConEstado({ ...BASE, origen: 'Bogotá', destino: 'Bogotá' }, { buscar: prov.buscar });
  assert.equal(prov.llamadas.length, 0, 'no se llama al proveedor');
  assert.equal(r.estado, 'error_parametros');
  assert.match(r.error ?? '', /mismo aeropuerto \(BOG\)/);
  const r2 = await buscarVuelosConEstado({ ...BASE, origen: 'BOG', destino: 'Bogotá (BOG)' }, { buscar: prov.buscar });
  assert.equal(r2.estado, 'error_parametros');
  assert.equal(prov.llamadas.length, 0);
});

test('abierto con origen = destino de regreso (BOG→Bogotá…Cartagena→BOG) se rechaza; origen = primera ciudad también', async () => {
  const prov = proveedor();
  const r = await buscarVuelosConEstado({ ...BASE, origen: 'Bogotá', destino: 'Medellín', destinoRegreso: 'Bogotá' }, { buscar: prov.buscar });
  assert.equal(r.estado, 'error_parametros');
  assert.equal(prov.llamadas.length, 0);
  const r2 = await buscarVuelosConEstado({ ...BASE, origen: 'Bogotá', destino: 'Bogotá', destinoRegreso: 'Cartagena' }, { buscar: prov.buscar });
  assert.equal(r2.estado, 'error_parametros');
  assert.equal(prov.llamadas.length, 0);
});

test('multidestino abierto Madrid → Bogotá … Eje Cafetero → Madrid: se llama al proveedor con los aeropuertos correctos y se muestra el usado', async () => {
  const prov = proveedor((p) => [fila(String(p.origen), String(p.destino))]);
  const r = await buscarVuelosConEstado({ ...BASE, origen: 'Madrid', destino: 'Bogotá', destinoRegreso: 'Eje Cafetero' }, { buscar: prov.buscar });
  assert.equal(prov.llamadas.length, 2, 'una búsqueda de ida y otra de vuelta');
  const ida = prov.llamadas.find((p) => p.origen === 'MAD')!;
  const vuelta = prov.llamadas.find((p) => p.destino === 'MAD')!;
  assert.equal(ida.destino, 'BOG');
  assert.equal(vuelta.origen, 'PEI');
  assert.deepEqual(vuelta.aeropuertosOrigen, ['PEI', 'AXM'], 'el alternativo AXM viaja como alternativo, no como el destino pedido');
  assert.ok(r.avisos.some((a) => /Eje Cafetero/.test(a) && /PEI/.test(a) && /AXM/.test(a)), 'el aviso dice qué aeropuerto se usa y cuál es alternativo');
  assert.equal(bloqueVuelos(r).consulta.destinoRegreso, 'Eje Cafetero');
});

test('un vuelo que llega a AXM se marca como alternativo (cercano), no como el solicitado PEI', async () => {
  const prov = proveedor((p) => String(p.destino ?? '') === 'MAD'
    ? [fila('PEI', 'MAD'), fila('AXM', 'MAD')]
    : [fila('MAD', 'PEI'), fila('MAD', 'AXM')]);
  const r = await buscarVuelosConEstado({ ...BASE, origen: 'Madrid', destino: 'Eje Cafetero' }, { buscar: prov.buscar });
  const b = bloqueVuelos(r);
  const porCodigo = new Map(b.opciones.map((o) => [o.aeropuertoDestino?.codigo, o.aeropuertoDestino?.relacion]));
  assert.equal(porCodigo.get('PEI'), 'solicitado');
  assert.equal(porCodigo.get('AXM'), 'cercano');
});
