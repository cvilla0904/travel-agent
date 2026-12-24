// Ciudad de regreso del vuelo (decisión del 15-dic-2026): la decide la persona.
// Sin red ni Apify: proveedor de vuelos SIMULADO que registra qué trayectos se piden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { evaluarRegreso } from '../src/services/vuelos-regreso.ts';
console.info = () => {}; console.warn = () => {};

const registro = (p: any, precio: number) => ({
  price: precio, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 0, duration: '10 h 0 min', flight_number: 'XX 1',
  departure_airport: p.origen, arrival_airport: p.destino, departs: `${p.fechaIda} 08:00`, arrives: `${p.fechaIda} 18:00`,
});
/** Proveedor falso: responde cada trayecto salvo los que se declaren vacíos o con fallo. Registra origen→destino de cada llamada. */
function proveedor(opts: { sinResultados?: string[]; falla?: string[] } = {}) {
  const llamadas: string[] = [];
  const buscar = async (p: any) => {
    const clave = `${p.origen}>${p.destino}`;
    llamadas.push(clave);
    if (opts.falla?.some((f) => clave.startsWith(f))) throw new Error('Apify no respondió');
    if (opts.sinResultados?.some((f) => clave.startsWith(f))) return [];
    return [registro(p, 400)];
  };
  return { buscar, llamadas };
}
const P = { origen: 'Madrid', destino: 'Bogotá', fechaIda: '2027-02-08', fechaVuelta: '2027-02-21', pasajeros: 2 };
const trayectos = (l: string[]) => l.map((x) => x.replace(/\s+/g, ' ')).sort();

/* ---------- Regla de decisión (pura) ---------- */

test('sin ciudad de regreso, o la misma que la de llegada: ida y vuelta cerrada, sin preguntar', () => {
  assert.deepEqual(evaluarRegreso({ destino: 'Bogotá' }), { ok: true, tipo: 'misma_ciudad', destinoRegreso: undefined });
  assert.deepEqual(evaluarRegreso({ destino: 'Bogotá', destinoRegreso: 'bogota' }), { ok: true, tipo: 'misma_ciudad', destinoRegreso: undefined });
});

test('otra ciudad de regreso NO indicada por la persona: se pregunta (no se asume la última ciudad de la ruta)', () => {
  const r = evaluarRegreso({ destino: 'Bogotá', destinoRegreso: 'Eje Cafetero', primeraCiudad: 'Bogotá', ultimaCiudad: 'Eje Cafetero' });
  assert.equal(r.ok, false);
  const msg = (r as { pregunta: string }).pregunta;
  assert.match(msg, /desde qué ciudad quiere volver/);
  assert.match(msg, /«Bogotá»[\s\S]*«Eje Cafetero»/);
  assert.match(msg, /no asumas ni la ciudad de llegada ni la última ciudad de la ruta/);
});

test('otra ciudad de regreso indicada por la persona: se acepta tal cual', () => {
  const r = evaluarRegreso({ destino: 'Bogotá', destinoRegreso: 'Cali', indicadoPorUsuario: true });
  assert.deepEqual(r, { ok: true, tipo: 'otra_ciudad', destinoRegreso: 'Cali' });
});

/* ---------- Búsquedas de ida y vuelta ---------- */

test('«ida y vuelta Madrid–Bogotá» desde la misma ciudad: ida MAD→BOG y vuelta BOG→MAD', async () => {
  const pv = proveedor();
  const r = await buscarVuelosConEstado(P, { buscar: pv.buscar });
  assert.deepEqual(trayectos(pv.llamadas), ['BOG>MAD', 'MAD>BOG']);
  assert.equal(r.estado, 'ok');
  assert.equal(r.vuelos[0].tipo, 'Ida y vuelta');
  assert.equal(r.vuelos[0].precioTotal, 800);
});

test('la ruta multidestino termina en el Eje Cafetero pero se pidió Madrid–Bogotá ida y vuelta: la vuelta sale de BOGOTÁ, nunca de PEI/AXM', async () => {
  const pv = proveedor();
  // El agente, siguiendo la regla, NO envía destinoRegreso: la ruta (Bogotá … Eje Cafetero) no manda.
  await buscarVuelosConEstado(P, { buscar: pv.buscar });
  assert.ok(!pv.llamadas.some((c) => /PEI|AXM|Pereira|Armenia/.test(c)));
  assert.ok(pv.llamadas.includes('BOG>MAD'));
});

test('regreso desde otra ciudad (la persona lo pide): la vuelta sale de esa ciudad y la ida sigue llegando a Bogotá', async () => {
  const pv = proveedor();
  const r = await buscarVuelosConEstado({ ...P, destinoRegreso: 'Medellín' }, { buscar: pv.buscar });
  assert.deepEqual(trayectos(pv.llamadas), ['MAD>BOG', 'MDE>MAD']);
  assert.equal(r.vuelos[0].tipo, 'Itinerario abierto / multidestino');
});

test('modificación posterior en el chat («mejor vuelvo desde Cali»): una búsqueda nueva con Cali como regreso, sin tocar la ida', async () => {
  const antes = proveedor(); await buscarVuelosConEstado({ ...P, destinoRegreso: 'Medellín' }, { buscar: antes.buscar });
  const despues = proveedor(); await buscarVuelosConEstado({ ...P, destinoRegreso: 'Cali' }, { buscar: despues.buscar });
  assert.deepEqual(trayectos(despues.llamadas), ['CLO>MAD', 'MAD>BOG']);
  assert.ok(!despues.llamadas.some((c) => c.startsWith('MDE')), 'la ciudad anterior ya no interviene');
});

/* ---------- Aeropuertos alternativos ---------- */

test('Eje Cafetero como regreso (la persona lo pidió): se usa el aeropuerto de la zona y se AVISA, no se presenta como si fuera Bogotá', async () => {
  const pv = proveedor();
  const r = await buscarVuelosConEstado({ ...P, destinoRegreso: 'Eje Cafetero' }, { buscar: pv.buscar });
  const salida = pv.llamadas.find((c) => c.endsWith('>MAD'))!;
  assert.match(salida, /^(PEI|AXM)>MAD$/);
  assert.match(r.avisos.join(' '), /Pereira|Armenia|Eje Cafetero|PEI|AXM/);
  assert.ok(!pv.llamadas.includes('BOG>MAD'), 'Bogotá no sustituye en silencio a la ciudad pedida');
});

/* ---------- Resultados parciales y ausencia de vuelos de ida ---------- */

test('SIN vuelos de ida (solo hay vuelta): estado parcial, se dice y NO se presenta el regreso como un viaje completo', async () => {
  const pv = proveedor({ sinResultados: ['MAD>BOG'] });
  const r = await buscarVuelosConEstado(P, { buscar: pv.buscar });
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.length > 0 && r.vuelos.every((v: any) => v.tipo === 'Solo vuelta'), 'cada opción dice que es solo vuelta');
  assert.ok(r.vuelos.every((v: any) => v.esIdaVuelta !== true));
  assert.match(String(r.resumen), /solo se han obtenido vuelos de vuelta[\s\S]*NO se han obtenido vuelos de ida[\s\S]*No hay ningún itinerario completo ni precio total/);
});

test('SIN vuelos de vuelta: parcial con «Solo ida»; con la ida fallando (error de proveedor) se distingue de «sin resultados»', async () => {
  const sinVuelta = await buscarVuelosConEstado(P, { buscar: proveedor({ sinResultados: ['BOG>MAD'] }).buscar });
  assert.equal(sinVuelta.estado, 'parcial');
  assert.ok(sinVuelta.vuelos.every((v: any) => v.tipo === 'Solo ida'));
  const falla = await buscarVuelosConEstado(P, { buscar: proveedor({ falla: ['MAD>BOG'] }).buscar });
  assert.deepEqual(falla.direccionesConError, ['ida']);
  assert.notEqual(falla.estado, 'sin_resultados');
});

/* ---------- Instrucciones del agente ---------- */

import fs from 'node:fs';
const fuente = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

test('instrucciones: preguntar la ciudad de regreso si no se dijo, nunca asumir la última; la herramienta exige confirmación', () => {
  assert.match(fuente, /Si NO ha dicho desde qué ciudad vuelve[\s\S]{0,260}NO busques todavía los vuelos[\s\S]{0,200}Nunca asumas la última ciudad/);
  assert.match(fuente, /«ida y vuelta Madrid–Bogotá, vuelvo desde Bogotá»[\s\S]{0,300}vuelve desde la ciudad de llegada/);
  assert.match(fuente, /NO dice desde dónde vuelve/);
  assert.match(fuente, /regresoIndicadoPorUsuario/);
  assert.match(fuente, /evaluarRegreso\(\{/);
});
