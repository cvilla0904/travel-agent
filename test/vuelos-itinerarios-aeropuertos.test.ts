// Itinerarios completos y parciales, y grupos de aeropuerto (solicitado primero, alternativas cercanas después).
// TODO con datos SIMULADOS con la forma del actor: no se ejecuta ningún actor ni se gasta nada. Comprueban la lógica de Mogavel,
// NO que Apify devuelva esos datos; eso solo puede demostrarse con una búsqueda real (ver informe).
// Bratislava/Viena es el caso de prueba; la regla es general (ver el test de «un único aeropuerto» y el de otras ciudades).
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { bloqueVuelos } from '../src/services/resultados-estructurados.ts';
import { evaluarCoherenciaPorAeropuerto, ordenarPorGrupoAeropuerto } from '../src/services/vuelos-calidad.ts';

const P = { origen: 'Madrid', fechaIda: '2027-02-16', fechaVuelta: '2027-02-19', pasajeros: 2 };

type Fila = Record<string, unknown>;
/** Fila con la forma plana del actor (códigos IATA como cadena, precio del grupo de pasajeros). */
const fila = (de: string, a: string, precio: number, duracion = '5 h 10 min', extra: Fila = {}): Fila => ({
  price: precio, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 1, duration: duracion, flight_number: 'XX 1',
  departure_airport: de, arrival_airport: a, departs: `${de === 'MAD' ? '2027-02-16' : '2027-02-19'} 08:00`, arrives: `${de === 'MAD' ? '2027-02-16' : '2027-02-19'} 13:10`, ...extra,
});

/** Proveedor falso: filas distintas para la ida (hacia el destino) y para la vuelta (desde el destino). */
function proveedor(ida: Fila[], vuelta: Fila[]) {
  const llamadas: any[] = [];
  return {
    llamadas,
    buscar: async (p: any) => { llamadas.push(p); return p.destino === 'MAD' ? vuelta : ida; },
  };
}
const aeropuertos = (r: any) => r.vuelos.map((v: any) => v.aeropuertoDestino?.iata);

/* ---------- 1–3. Completos y parciales ---------- */

test('1) Madrid → Bratislava con itinerario completo: solo ida y vuelta por BTS, todo completo', async () => {
  const { buscar } = proveedor([fila('MAD', 'BTS', 300)], [fila('BTS', 'MAD', 320)]);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava (BTS)' }, { buscar });
  assert.equal(r.estado, 'ok');
  assert.equal(r.tipoViaje, 'ida_vuelta');
  assert.equal(r.vuelos.length, 1);
  assert.equal(r.vuelos[0].esIdaVuelta, true);
  assert.equal(r.vuelos[0].precioTotal, 620, 'ida + vuelta, tal cual lo da el proveedor');
  assert.equal(r.vuelos[0].ida.segmentos.at(-1).codigoLlegada, 'BTS');
  assert.equal(r.vuelos[0].vuelta.segmentos[0].codigoSalida, 'BTS');
});

test('2) solo existe vuelo de ida: ninguna opción se presenta como ida y vuelta; el bloque lo dice y marca el tramo', async () => {
  const { buscar } = proveedor([fila('MAD', 'BTS', 300)], []);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava (BTS)' }, { buscar });
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.length > 0 && r.vuelos.every((v: any) => v.esIdaVuelta === false && v.tipo === 'Solo ida'));
  assert.ok(r.avisos.some((a) => /no hay itinerario completo de ida y vuelta/.test(a)));
  const b = bloqueVuelos(r);
  assert.equal(b.consulta.tipoViaje, 'ida_vuelta', 'se pidió ida y vuelta: un tramo suelto es información parcial');
  assert.ok(b.opciones.every((o) => o.esIdaVuelta === false));
});

test('3) solo existe vuelo de vuelta: igual, marcado como «Solo vuelta»', async () => {
  const { buscar } = proveedor([], [fila('BTS', 'MAD', 320)]);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava (BTS)' }, { buscar });
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.length > 0 && r.vuelos.every((v: any) => v.esIdaVuelta === false && v.tipo === 'Solo vuelta'));
});

/* ---------- 4–7. BTS y VIE ---------- */

test('4) resultados de BTS y VIE a la vez: ciudad elegida → todos los de BTS primero, los de VIE después y etiquetados', async () => {
  const { buscar, llamadas } = proveedor(
    [fila('MAD', 'VIE', 200), fila('MAD', 'BTS', 700, '7 h 0 min', { stops: 2 }), fila('MAD', 'BTS', 650, '6 h 0 min', { stops: 2 })],
    [fila('VIE', 'MAD', 190), fila('BTS', 'MAD', 690, '7 h 0 min', { stops: 2 })],
  );
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  assert.equal(r.estado, 'ok');
  assert.deepEqual(llamadas.find((l) => l.aeropuertosDestino)?.aeropuertosDestino, ['BTS', 'VIE'], 'una sola llamada de ida con los dos aeropuertos');
  assert.equal(llamadas.length, 2, 'una llamada por sentido');
  const a = aeropuertos(r);
  assert.deepEqual(a.slice(0, a.lastIndexOf('BTS') + 1).filter((x: string) => x !== 'BTS'), [], 'ningún VIE entre los BTS');
  assert.ok(a.includes('VIE') && a.indexOf('VIE') > a.lastIndexOf('BTS'));
  const vie = r.vuelos.find((v: any) => v.aeropuertoDestino.iata === 'VIE');
  assert.equal(vie.aeropuertoDestino.relacion, 'cercano');
  assert.ok(vie.aeropuertoDestino.distanciaKm > 30 && vie.aeropuertoDestino.distanciaKm <= 60);
  const bts = r.vuelos.find((v: any) => v.aeropuertoDestino.iata === 'BTS');
  assert.equal(bts.aeropuertoDestino.relacion, 'solicitado');
});

test('5) BTS válido pero más caro y VIE más barato: BTS tiene prioridad (no se ordena por precio global) y VIE sigue visible como alternativa', async () => {
  const { buscar } = proveedor(
    [fila('MAD', 'VIE', 150, '4 h 0 min', { stops: 0 }), fila('MAD', 'BTS', 900, '9 h 0 min', { stops: 2 })],
    [fila('VIE', 'MAD', 150, '4 h 0 min', { stops: 0 }), fila('BTS', 'MAD', 900, '9 h 0 min', { stops: 2 })],
  );
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  assert.deepEqual(aeropuertos(r), ['BTS', 'VIE']);
  assert.equal(r.vuelos[0].precioTotal, 1800);
  assert.equal(r.vuelos[1].precioTotal, 300, 'el VIE más barato no se oculta ni se mezcla: va después y etiquetado');
});

test('6) resultados únicamente en VIE: se presentan como alternativa (cercano), nunca como vuelos a Bratislava', async () => {
  const { buscar } = proveedor([fila('MAD', 'VIE', 200)], [fila('VIE', 'MAD', 190)]);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  assert.equal(r.estado, 'ok');
  assert.ok(r.vuelos.length > 0);
  assert.ok(r.vuelos.every((v: any) => v.aeropuertoDestino.iata === 'VIE' && v.aeropuertoDestino.relacion === 'cercano'));
  assert.ok(r.avisos.some((a) => /VIE/.test(a) && /km/.test(a)));
  const b = bloqueVuelos(r);
  assert.ok(b.opciones.every((o) => o.aeropuertoDestino?.codigo === 'VIE' && o.aeropuertoDestino.relacion === 'cercano'));
});

test('7) aeropuertos distintos en ida y vuelta: no se combinan como un viaje normal (se muestran como información parcial)', async () => {
  const { buscar } = proveedor([fila('MAD', 'BTS', 300)], [fila('VIE', 'MAD', 200)]);
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.every((v: any) => v.esIdaVuelta === false), 'ninguna combinación BTS→VIE se presenta como ida y vuelta');
  assert.deepEqual(r.vuelos.map((v: any) => v.tipo).sort(), ['Solo ida', 'Solo vuelta']);
  assert.ok(r.avisos.some((a) => /mismo aeropuerto/.test(a)));
});

/* ---------- 8. Coherencia ---------- */

test('8a) un itinerario de más de 72 h sigue descartándose (límite absoluto sin cambios) y se cuenta', async () => {
  const { buscar } = proveedor(
    [fila('MAD', 'BTS', 3000, '75 h 10 min', { stops: 2 }), fila('MAD', 'BTS', 450, '6 h 0 min')],
    [fila('BTS', 'MAD', 3000, '75 h 10 min', { stops: 2 }), fila('BTS', 'MAD', 470, '6 h 10 min')],
  );
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava (BTS)' }, { buscar });
  assert.equal(r.estado, 'ok');
  assert.ok(r.vuelos.every((v: any) => v.precioTotal === 920), 'solo queda la combinación coherente');
  assert.ok(r.avisos.some((a) => /omitieron 2 itinerarios/.test(a)));
  assert.deepEqual((r.diagnostico as any).descartadosPorIncoherencia, { ida: { duracion_imposible: 1 }, vuelta: { duracion_imposible: 1 } });
});

test('8b) la coherencia se evalúa por aeropuerto: un BTS de 30 h no se descarta por haber un VIE de 4 h (antes se comparaban entre sí)', async () => {
  const { buscar } = proveedor(
    [fila('MAD', 'VIE', 200, '4 h 0 min'), fila('MAD', 'BTS', 600, '30 h 0 min', { stops: 2 })],
    [fila('VIE', 'MAD', 200, '4 h 0 min'), fila('BTS', 'MAD', 600, '30 h 0 min', { stops: 2 })],
  );
  const r = await buscarVuelosConEstado({ ...P, destino: 'Bratislava' }, { buscar });
  assert.deepEqual(aeropuertos(r), ['BTS', 'VIE'], 'el BTS de 30 h se conserva y va primero (aeropuerto solicitado)');
  assert.deepEqual((r.diagnostico as any).descartadosPorIncoherencia, { ida: {}, vuelta: {} });
});

test('8c) la regla relativa (más de 24 h y más del triple de la alternativa más rápida) sigue vigente dentro de un aeropuerto', () => {
  const reg = (a: string, horas: number) => ({ a, duration: `${horas} h 0 min` });
  const ev = evaluarCoherenciaPorAeropuerto([reg('BTS', 5), reg('BTS', 40), reg('VIE', 4)], (x) => x.a);
  assert.equal(ev.descartados.length, 1);
  assert.equal(ev.descartados[0]!.motivo, 'duracion_anomala_frente_a_alternativas');
  assert.equal((ev.descartados[0]!.registro as any).a, 'BTS');
  assert.deepEqual(ev.porAeropuerto, { BTS: { candidatos: 2, descartados: 1 }, VIE: { candidatos: 1, descartados: 0 } });
});

/* ---------- 9. Un único aeropuerto: nada cambia ---------- */

test('9) destino con un único aeropuerto: sin alternativas, mismo orden por valor y mismo número de llamadas al proveedor', async () => {
  const { buscar, llamadas } = proveedor(
    [fila('MAD', 'PRG', 500, '4 h 0 min'), fila('MAD', 'PRG', 200, '6 h 0 min'), fila('MAD', 'PRG', 800, '7 h 0 min', { stops: 2 })],
    [fila('PRG', 'MAD', 150, '4 h 0 min')],
  );
  const r = await buscarVuelosConEstado({ ...P, destino: 'Praga' }, { buscar });
  assert.equal(llamadas.length, 2, 'una llamada por sentido');
  assert.ok(llamadas.every((l) => !l.aeropuertosDestino && !l.aeropuertosOrigen), 'no se envían aeropuertos adicionales');
  assert.equal(r.estado, 'ok');
  assert.ok(r.vuelos.every((v: any) => v.aeropuertoDestino.relacion === 'solicitado'));
  const precios = r.vuelos.map((v: any) => v.precioTotal);
  assert.deepEqual(precios, [...precios].sort((x: number, y: number) => x - y), 'orden por valor (precio) como antes');
  assert.ok(!r.avisos.some((a) => /Además de/.test(a)));
});

test('otra ciudad con aeropuertos cercanos (misma regla, sin listas por ciudad): el aeropuerto principal va delante de las alternativas', () => {
  const base = [
    { id: 'a', precio: 100, minutos: 120, escalas: 0, rel: 'cercano' },
    { id: 'b', precio: 400, minutos: 300, escalas: 1, rel: 'solicitado' },
    { id: 'c', precio: 90, minutos: 130, escalas: 0, rel: 'propio' },
    { id: 'd', precio: 80, minutos: 110, escalas: 0, rel: 'cercano' },
  ];
  const ord = ordenarPorGrupoAeropuerto(base, (x) => x, (x) => x.rel);
  assert.deepEqual(ord.map((x) => x.id), ['c', 'b', 'd', 'a'], 'solicitado y propio por valor; cercanos después, por valor');
});

/* ---------- Reparto de plazas ---------- */

test('las alternativas conservan plazas cuando el aeropuerto solicitado tiene muchas opciones (máximo 10 en total)', () => {
  const principales = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, precio: 100 + i, minutos: 120 + i, escalas: 0, rel: 'solicitado' }));
  const alternativas = Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, precio: 50 + i, minutos: 100 + i, escalas: 0, rel: 'cercano' }));
  const ord = ordenarPorGrupoAeropuerto([...alternativas, ...principales], (x) => x, (x) => x.rel);
  assert.equal(ord.length, 10);
  assert.equal(ord.filter((x) => x.rel === 'solicitado').length, 7);
  assert.equal(ord.filter((x) => x.rel === 'cercano').length, 3);
  assert.ok(ord.slice(0, 7).every((x) => x.rel === 'solicitado'));
  // Sin alternativas, todo el espacio es del aeropuerto solicitado.
  assert.equal(ordenarPorGrupoAeropuerto(principales, (x) => x, (x) => x.rel).length, 10);
  // Con pocas opciones solicitadas, las alternativas ocupan el resto.
  assert.equal(ordenarPorGrupoAeropuerto([...principales.slice(0, 2), ...alternativas], (x) => x, (x) => x.rel).length, 7);
});
