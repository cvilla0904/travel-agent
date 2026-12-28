// Calidad de los resultados de vuelos (caso Madrid–Bratislava): selección, coherencia, duración, precios y orden.
// Todo con registros simulados con la forma real del actor; sin red ni créditos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarVuelosConEstado, parsearDuracionMinutos } from '../src/services/vuelos.ts';
import { domina, duracionDeclaradaMinutos, evaluarCoherencia, ordenarPorValor, resumenNumeros } from '../src/services/vuelos-calidad.ts';
import { bloqueVuelos } from '../src/services/resultados-estructurados.ts';

const reg = (price: number, extra: Record<string, unknown> = {}) => ({
  price, currency: 'EUR', airlines: 'Aerolínea Ficticia',
  departure_airport: { name: 'Madrid', id: 'MAD', time: '2027-01-18 08:00' },
  arrival_airport: { name: 'Bratislava', id: 'BTS', time: '2027-01-18 12:00' },
  duration: '4 h 10 min', stops: 1, flight_number: 'XX 100', ...extra,
});
const regVuelta = (price: number, extra: Record<string, unknown> = {}) => reg(price, {
  departure_airport: { name: 'Bratislava', id: 'BTS', time: '2027-01-22 08:00' },
  arrival_airport: { name: 'Madrid', id: 'MAD', time: '2027-01-22 12:00' }, ...extra,
});
const P = { origen: 'MAD', destino: 'BTS', fechaIda: '2027-01-18', fechaVuelta: '2027-01-22', pasajeros: 2 };
const porDireccion = (ida: any[], vuelta: any[]) => async (params: any) => (params.origen === 'MAD' ? ida : vuelta);

test('duración: texto, minutos y días se interpretan sin perder tiempo', () => {
  assert.equal(parsearDuracionMinutos('5h 30m'), 330);
  assert.equal(parsearDuracionMinutos('96 h 45 min'), 5805);
  assert.equal(parsearDuracionMinutos('1 day 2 hr 5 min'), 1440 + 125);
  assert.equal(parsearDuracionMinutos('2 d 3 h'), 2 * 1440 + 180);
  assert.equal(parsearDuracionMinutos(330), 330);
  assert.equal(parsearDuracionMinutos('330'), 330);
  assert.equal(parsearDuracionMinutos('sin dato'), 0);
  assert.equal(duracionDeclaradaMinutos({ total_duration: 330, duration: '1 h' }), 330, 'total_duration (con esperas) manda sobre duration');
});

test('un itinerario de 96 h 45 min con 3 escalas NO se presenta como opción normal (sin mirar su precio)', () => {
  const normales = [reg(97, { duration: '4 h 10 min' }), reg(118, { duration: '5 h 20 min' }), reg(145, { duration: '3 h 45 min' })];
  const raro = reg(2838, { duration: '96 h 45 min', stops: 3 });
  const { coherentes, descartados } = evaluarCoherencia([raro, ...normales]);
  assert.equal(coherentes.length, 3);
  assert.equal(descartados.length, 1);
  assert.equal(descartados[0]!.motivo, 'duracion_imposible', '96 h 45 min supera el máximo admitido para un tramo (72 h)');
  // Regla relativa: 40 h no es imposible, pero sí anómalo frente a alternativas de 4 h en la misma búsqueda.
  const medio = evaluarCoherencia([reg(300, { duration: '40 h' }), ...normales]);
  assert.equal(medio.descartados[0]!.motivo, 'duracion_anomala_frente_a_alternativas');
  // La regla no depende del precio: un vuelo caro pero con duración normal se conserva.
  assert.equal(evaluarCoherencia([reg(5675, { duration: '4 h' }), reg(97)]).coherentes.length, 2);
  // Ni de la duración sola: en una ruta larga donde TODOS duran mucho, 30 h no es anómalo.
  assert.equal(evaluarCoherencia([reg(900, { duration: '30 h' }), reg(950, { duration: '28 h' })]).coherentes.length, 2);
  // Duración imposible (> 72 h) se descarta aunque no haya alternativas.
  assert.equal(evaluarCoherencia([reg(500, { duration: '80 h' })]).descartados[0]!.motivo, 'duracion_imposible');
  // Escala de más de 24 h.
  assert.equal(evaluarCoherencia([reg(500, { duration: '30 h', layovers: [{ duration: 1700 }] })]).descartados[0]!.motivo, 'escala_superior_24h');
});

test('selección por valor, no por posición: la alternativa barata que el actor devuelve en el puesto 25 llega al resultado', async () => {
  // El actor ordena por relevancia de Google: las mejores «recomendadas» van delante y pueden ser caras.
  const caros = Array.from({ length: 24 }, (_, i) => reg(900 + i * 10, { duration: '6 h' }));
  const ida = [...caros, reg(97, { duration: '4 h 10 min' }), reg(118, { duration: '5 h' })];
  const vuelta = [...caros.map((c) => regVuelta(c.price)), regVuelta(45, { duration: '4 h' })];
  const r = await buscarVuelosConEstado(P, { buscar: porDireccion(ida, vuelta) });
  assert.equal(r.estado, 'ok');
  assert.equal(r.vuelos[0].precioTotal, 97 + 45, 'la combinación más barata disponible va primero (antes se perdía por quedarse con los primeros registros)');
  assert.ok(r.vuelos.every((v: any) => v.precioTotal >= 97 + 45));
});

test('precios: el total es la suma de los importes del proveedor y el precio por persona su cociente; sin multiplicar de más', async () => {
  const r = await buscarVuelosConEstado(P, { buscar: porDireccion([reg(200)], [regVuelta(80)]) });
  const v = r.vuelos[0];
  assert.equal(v.precioTotal, 280);
  assert.equal(v.precioPorPersona, 140);
  assert.equal(v.moneda, 'EUR');
  const b = bloqueVuelos(r);
  assert.equal(b.opciones[0]!.precio.importe, 280);
  assert.equal(b.opciones[0]!.precio.porPersona, 140);
  assert.equal(b.opciones[0]!.precio.moneda, 'EUR');
});

test('duración del tramo y del viaje: se usan los datos del proveedor, incluida la espera cuando viene en total_duration', async () => {
  const r = await buscarVuelosConEstado(P, { buscar: porDireccion([reg(200, { total_duration: 335, duration: '3 h' })], [regVuelta(80, { duration: '4 h 5 min' })]) });
  assert.equal(r.vuelos[0].ida.duracionMinutos, 335);
  assert.equal(r.vuelos[0].vuelta.duracionMinutos, 245);
});

test('orden útil: una opción más cara, más larga y con más escalas no va antes que la alternativa mejor', async () => {
  const ida = [
    reg(150, { duration: '12 h', stops: 2, flight_number: 'A' }),
    reg(150, { duration: '4 h', stops: 0, flight_number: 'B' }),
    reg(100, { duration: '9 h', stops: 1, flight_number: 'C' }),
  ];
  const r = await buscarVuelosConEstado(P, { buscar: porDireccion(ida, [regVuelta(50, { duration: '3 h', stops: 0 })]) });
  const orden = r.vuelos.map((v: any) => `${v.precioTotal}/${v.ida.duracionMinutos}`);
  // 150/12h/2 escalas está superada por 150/4h/0 escalas y por 100/9h/1: va la última.
  assert.deepEqual(orden, ['150/540', '200/240', '200/720']);
  assert.ok(domina({ precio: 200, minutos: 240, escalas: 0 }, { precio: 200, minutos: 720, escalas: 2 }));
  const o = ordenarPorValor([{ p: 10, m: 600, e: 2 }, { p: 10, m: 100, e: 0 }, { p: 5, m: 700, e: 3 }], (x) => ({ precio: x.p, minutos: x.m, escalas: x.e }));
  assert.deepEqual(o.map((x) => `${x.p}/${x.m}`), ['5/700', '10/100', '10/600']);
});

test('si todos los itinerarios son incoherentes: «sin resultados» con aviso explícito y diagnóstico, no un error ni resultados falsos', async () => {
  const r = await buscarVuelosConEstado(P, { buscar: porDireccion([reg(300, { duration: '90 h' })], [regVuelta(300, { duration: '90 h' })]) });
  assert.equal(r.estado, 'sin_resultados');
  assert.equal(r.vuelos.length, 0);
  assert.ok(r.avisos.some((a) => /datos incoherentes/.test(a)));
  const b = bloqueVuelos(r);
  assert.equal(b.estado, 'sin_resultados');
  assert.equal((b.diagnostico as any).descartadosPorIncoherencia.ida.duracion_imposible, 1);
});

test('instrumentación: el bloque lleva candidatos, rango de precios del proveedor, monedas y viajeros enviados (para la próxima prueba controlada)', async () => {
  const r = await buscarVuelosConEstado(P, { buscar: porDireccion([reg(97), reg(145), reg(2838, { duration: '40 h', stops: 3 })], [regVuelta(118), regVuelta(130)]) });
  const d: any = bloqueVuelos(r).diagnostico;
  assert.equal(d.pasajerosEnviados, 2);
  assert.deepEqual(d.candidatos, { ida: 3, vuelta: 2 });
  assert.deepEqual(d.precioProveedor.ida, { n: 3, min: 97, mediana: 145, max: 2838 });
  assert.deepEqual(d.monedas, ['EUR']);
  assert.equal(d.descartadosPorIncoherencia.ida.duracion_anomala_frente_a_alternativas, 1);
  assert.deepEqual(resumenNumeros([]), { n: 0, min: null, mediana: null, max: null });
});

test('una moneda distinta en cada tramo no se suma ni se convierte', async () => {
  const r = await buscarVuelosConEstado(P, { buscar: porDireccion([reg(100)], [regVuelta(100, { currency: 'USD' })]) });
  // No se suman importes de monedas distintas: no hay ida y vuelta combinada; solo se ofrece la dirección con moneda coherente, avisando.
  assert.ok(r.vuelos.every((v: any) => v.esIdaVuelta === false));
  assert.equal(r.estado, 'parcial');
  assert.ok(r.avisos.some((a) => /monedas distintas/.test(a)));
});
