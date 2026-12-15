import test from 'node:test';
import assert from 'node:assert/strict';
import { itinerarioDeRuta, construirItinerario, type ElementoItinerario } from '../src/services/itinerario-ruta.ts';

const RUTA = [{ ciudad: 'Bogotá', dias: 3 }, { ciudad: 'Medellín', dias: 3 }, { ciudad: 'Cartagena', dias: 4 }];
const base = { rutaId: 'r1', ruta: RUTA, fechaIda: '2027-03-10', fechaVuelta: '2027-03-20', origen: 'Madrid' };
const act = (nombre: string, tramo: number, extra: Partial<ElementoItinerario> = {}): ElementoItinerario => ({ nombre, tramo, ...extra });
const tipos = (d: any) => d.bloques.map((b: any) => b.tipo);

test('cada fecha pertenece a un solo tramo; llegada el primer día, traslados al cambiar de ciudad y salida el último', () => {
  const it = itinerarioDeRuta({ ...base, elementos: [] });
  assert.equal(it.dias.length, 11);
  assert.deepEqual(it.dias.map((d) => d.ciudad), ['Bogotá', 'Bogotá', 'Bogotá', 'Medellín', 'Medellín', 'Medellín', 'Cartagena', 'Cartagena', 'Cartagena', 'Cartagena', 'Cartagena']);
  assert.equal(it.dias[0]!.bloques[0]!.tipo, 'llegada');
  assert.match(it.dias[0]!.bloques[0]!.nombre, /desde Madrid/);
  assert.equal(it.dias[3]!.bloques[0]!.tipo, 'traslado');
  assert.match(it.dias[3]!.bloques[0]!.nombre, /Bogotá a Medellín/);
  assert.equal(it.dias[6]!.bloques[0]!.tipo, 'traslado');
  assert.equal(it.dias[10]!.bloques.at(-1)!.tipo, 'salida');
  assert.equal(it.dias.flatMap((d) => d.bloques).filter((b) => b.tipo === 'traslado').length, 2);
});

test('sin nada elegido: tiempo libre cada día, sin actividades inventadas', () => {
  const it = itinerarioDeRuta({ ...base, elementos: [] });
  assert.ok(it.dias.every((d) => tipos(d).includes('tiempo_libre')));
  assert.ok(!it.dias.some((d) => tipos(d).some((t: string) => t.startsWith('actividad') || t.startsWith('lugar'))));
});

test('las actividades van al día de SU ciudad, repartidas sin amontonarlas, y solo existen las elegidas', () => {
  const it = itinerarioDeRuta({ ...base, elementos: [act('Monserrate', 1), act('Museo del Oro', 1), act('Comuna 13', 2), act('Islas del Rosario', 3)] });
  const dePorCiudad = (c: string) => it.dias.filter((d) => d.ciudad === c).flatMap((d) => d.bloques).filter((b) => b.tipo === 'actividad_proveedor').map((b) => b.nombre);
  assert.deepEqual(dePorCiudad('Bogotá').sort(), ['Monserrate', 'Museo del Oro']);
  assert.deepEqual(dePorCiudad('Medellín'), ['Comuna 13']);
  assert.deepEqual(dePorCiudad('Cartagena'), ['Islas del Rosario']);
  const bog = it.dias.filter((d) => d.ciudad === 'Bogotá').map((d) => d.bloques.filter((b) => b.tipo === 'actividad_proveedor').length);
  assert.ok(Math.max(...bog) <= 1, 'dos actividades en tres días: una por día');
  assert.equal(it.avisos.length, 0);
});

test('ciudad repetida en la ruta (circular): cada visita tiene sus propias actividades', () => {
  const it = itinerarioDeRuta({ rutaId: 'c', ruta: [{ ciudad: 'Bogotá', dias: 2 }, { ciudad: 'Medellín', dias: 2 }, { ciudad: 'Bogotá', dias: 2 }], fechaIda: '2027-03-10', fechaVuelta: '2027-03-16', elementos: [act('Monserrate', 1), act('Candelaria', 3)] });
  const dia = (n: string) => it.dias.find((d) => d.bloques.some((b) => b.nombre === n))!;
  assert.equal(dia('Monserrate').tramo, 1);
  assert.equal(dia('Candelaria').tramo, 3);
});

test('tipos distintos se distinguen y no se mezclan: proveedor, lugar pedido y sugerencia (esta última marcada como tal)', () => {
  const it = itinerarioDeRuta({ ...base, elementos: [act('Tour', 1, { duracion: '3 h', url: 'https://x.test/t', plataforma: 'Civitatis' }), act('Plaza de Bolívar', 1, { tipo: 'lugar_usuario' }), act('Café del barrio', 1, { tipo: 'lugar_sugerido' })] });
  const bl = it.dias.flatMap((d) => d.bloques);
  const tour = bl.find((b) => b.nombre === 'Tour')!;
  assert.deepEqual([tour.tipo, tour.duracion, tour.plataforma, tour.url], ['actividad_proveedor', '3 h', 'Civitatis', 'https://x.test/t']);
  assert.equal(bl.find((b) => b.nombre === 'Plaza de Bolívar')!.tipo, 'lugar_usuario');
  const sug = bl.find((b) => b.nombre === 'Café del barrio')!;
  assert.equal(sug.tipo, 'lugar_sugerido');
  assert.match(sug.nota!, /Sugerencia de Mogavel/);
  assert.ok(!bl.some((b) => b.tipo !== 'actividad_proveedor' && b.duracion), 'no se inventa duración fuera de lo publicado');
});

test('nunca se inventan horarios ni duraciones', () => {
  const it = itinerarioDeRuta({ ...base, elementos: [act('Tour', 1)] });
  const bl = it.dias.flatMap((d) => d.bloques);
  assert.ok(bl.every((b) => b.desde === undefined && b.hasta === undefined && b.duracion === undefined));
});

test('actividad de un destino que ya no está en la ruta: no se coloca y se avisa', () => {
  const it = itinerarioDeRuta({ ...base, elementos: [act('Tayrona', 9)] });
  assert.equal(it.noColocados.length, 1);
  assert.match(it.avisos.join(' '), /Tayrona.*ya no está en la ruta/);
  assert.ok(!it.dias.flatMap((d) => d.bloques).some((b) => b.nombre === 'Tayrona'));
});

test('fecha pedida: respeta el día; si no cae en el destino, no se mueve en silencio', () => {
  const ok = itinerarioDeRuta({ ...base, elementos: [act('Monserrate', 1, { fecha: '2027-03-12' })] });
  assert.equal(ok.dias.find((d) => d.bloques.some((b) => b.nombre === 'Monserrate'))!.fecha, '2027-03-12');
  const mal = itinerarioDeRuta({ ...base, elementos: [act('Monserrate', 1, { fecha: '2027-03-18' })] });
  assert.equal(mal.noColocados.length, 1);
  assert.match(mal.avisos.join(' '), /no cae en Bogotá/);
});

test('repetidas en el mismo destino se incluyen una vez (y se avisa); el mismo nombre en otro destino es otra actividad', () => {
  const it = itinerarioDeRuta({ ...base, elementos: [act('Free tour', 1), act('Free tour', 1), act('Free tour', 2)] });
  assert.equal(it.dias.flatMap((d) => d.bloques).filter((b) => b.nombre === 'Free tour').length, 2);
  assert.match(it.avisos.join(' '), /repetida/);
});

test('día sobrecargado: se avisa, no se recorta nada', () => {
  const it = construirItinerario({ tramos: [{ id: 'r:1', rutaId: 'r', orden: 1, ciudad: 'Roma', dias: 1, noches: 1, fechaEntrada: '2027-05-01', fechaSalida: '2027-05-02', esUltimo: true }], fechaIda: '2027-05-01', fechaVuelta: '2027-05-02', elementos: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map((n) => act(n, 1)) });
  assert.equal(it.dias.flatMap((d) => d.bloques).filter((b) => b.tipo === 'actividad_proveedor').length, 8);
  assert.match(it.avisos.join(' '), /demasiado para un solo día/);
});

test('determinista: mismo input, mismo itinerario', () => {
  const els = [act('A', 1), act('B', 1), act('C', 2), act('D', 3), act('E', 3)];
  assert.deepEqual(itinerarioDeRuta({ ...base, elementos: els }), itinerarioDeRuta({ ...base, elementos: els }));
});

test('12 ciudades: todas aparecen, en orden, con 11 traslados', () => {
  const ruta = Array.from({ length: 12 }, (_, i) => ({ ciudad: `Ciudad${i + 1}`, dias: 2 }));
  const it = itinerarioDeRuta({ rutaId: 'g', ruta, fechaIda: '2027-06-01', fechaVuelta: '2027-06-25', elementos: [] });
  assert.equal(new Set(it.dias.map((d) => d.ciudad)).size, 12);
  assert.equal(it.dias.flatMap((d) => d.bloques).filter((b) => b.tipo === 'traslado').length, 11);
});

import fs from 'node:fs';
test('la herramienta crear_itinerario usa el constructor por tramos (no el reparto «actividad i → día i»)', () => {
  const src = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  assert.match(src, /construirItinerario\(\{ tramos: plan\.tramos/);
  assert.doesNotMatch(src, /actividadesUnicas\[i\]/);
  assert.match(src, /lugar_sugerido/);
});
