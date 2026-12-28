// Multidestino de Colombia (Bogotá, Medellín, Cartagena, Eje Cafetero): un viaje, varios tramos, resultados por tramo.
// Proveedores simulados (cliente de Apify falso con filas reales guardadas): no se llama a OpenAI ni a Apify.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buscarRecursosMultidestino, type RutaGuardada } from '../src/services/recursos-multidestino.ts';
import { conColectorResultados } from '../src/services/resultados-estructurados.ts';
import { actividadesDeTramo } from '../src/services/actividades-multidestino.ts';

const COLOMBIA = JSON.parse(readFileSync(new URL('./fixtures/hoteles-apify-colombia.json', import.meta.url), 'utf8')) as any[];
const RUTA: RutaGuardada = {
  pais: 'Colombia', duracionDias: 13,
  ruta: [
    { orden: 1, ciudad: 'Bogotá', dias: 3, diaInicio: 1, diaFin: 3 },
    { orden: 2, ciudad: 'Medellín', dias: 3, diaInicio: 4, diaFin: 6 },
    { orden: 3, ciudad: 'Cartagena', dias: 4, diaInicio: 7, diaFin: 10 },
    { orden: 4, ciudad: 'Eje Cafetero', dias: 3, diaInicio: 11, diaFin: 13 },
  ],
};
const PEDIDO = { rutaId: 'r-col', ruta: RUTA, fechaIda: '2027-03-10', fechaVuelta: '2027-03-23', adultos: 2, tipos: [] as string[] };

function clienteHoteles() {
  const llamadas: any[] = [];
  let ultimo: any[] = [];
  const c = {
    actor: () => ({ call: async (input: any) => {
      llamadas.push(input);
      const q = String(input.searchQueries[0]).toLowerCase();
      const clave = q.includes('bogot') ? 'bogot' : q.includes('medell') ? 'medell' : q.includes('cartagena') ? 'cartagena' : 'salento';
      ultimo = COLOMBIA.filter((f) => String(f.searchQuery).toLowerCase().includes(clave))
        .map((f) => ({ ...f, checkInDate: input.checkInDate, checkOutDate: input.checkOutDate }));
      return { id: `h${llamadas.length}`, status: 'SUCCEEDED', defaultDatasetId: 'd', usageTotalUsd: 0.01 };
    } }),
    dataset: () => ({ listItems: async () => ({ items: ultimo }) }),
    run: () => ({ abort: async () => {} }),
  };
  return { llamadas, deps: { apify: { crearCliente: () => c as any, token: 't', registrar: () => {}, env: {} } } };
}

const civ = (title: string, city: string, extra: Record<string, unknown> = {}) => ({ title, city, url: `https://www.civitatis.com/${encodeURIComponent(title)}`, platform: 'civitatis', price: 20, currency: 'EUR', ...extra });
function actividadesSimuladas(items: any[], extra: Record<string, unknown> = {}) {
  const llamadas: string[][] = [];
  return { llamadas, buscarActividades: async (ciudades: string[]) => { llamadas.push(ciudades); return { items, status: 'SUCCEEDED', runId: 'run-act-1', completa: true, ...extra }; } };
}

test('cuatro destinos: un bloque de hoteles y uno de actividades por tramo, con su clave canónica, fechas y noches', async () => {
  const h = clienteHoteles();
  const a = actividadesSimuladas([civ('Monserrate', 'Bogotá'), civ('Comuna 13', 'Medellín'), civ('Ciudad amurallada', 'Cartagena de Indias')]);
  const r = await conColectorResultados(() => buscarRecursosMultidestino(PEDIDO, { buscarActividades: a.buscarActividades, hoteles: h.deps }));
  assert.ok(r.ok);
  assert.equal(a.llamadas.length, 1, 'una sola ejecución del actor para todas las ciudades');
  assert.deepEqual(a.llamadas[0], ['Bogotá', 'Medellín', 'Cartagena', 'Eje Cafetero']);
  assert.deepEqual(r.valor.ciudades.map((c: any) => [c.tramo.id, c.ciudad, c.fechaEntrada, c.fechaSalida, c.noches]), [
    ['r-col:1', 'Bogotá', '2027-03-10', '2027-03-13', 3],
    ['r-col:2', 'Medellín', '2027-03-13', '2027-03-16', 3],
    ['r-col:3', 'Cartagena', '2027-03-16', '2027-03-20', 4],
    ['r-col:4', 'Eje Cafetero', '2027-03-20', '2027-03-23', 3],
  ]);
  const { hoteles, actividades } = r.resultados;
  assert.deepEqual(hoteles.map((b) => b.tramo?.id), ['r-col:1', 'r-col:2', 'r-col:3', 'r-col:4']);
  assert.deepEqual(actividades.map((b) => b.tramo?.id), ['r-col:1', 'r-col:2', 'r-col:3', 'r-col:4']);
  // Cada tramo busca con SUS fechas.
  assert.deepEqual(h.llamadas.map((i) => [i.checkInDate, i.checkOutDate]), [
    ['2027-03-10', '2027-03-13'], ['2027-03-13', '2027-03-16'], ['2027-03-16', '2027-03-20'], ['2027-03-20', '2027-03-23'],
  ]);
  // Último destino: sale el día de vuelta.
  assert.equal(hoteles.at(-1)!.consulta.fechaSalida, '2027-03-23');
});

test('resultados en la ciudad correcta: ninguna actividad de Medellín aparece en Bogotá, y las de otra ciudad de la ruta no cuentan como descarte', async () => {
  const h = clienteHoteles();
  const a = actividadesSimuladas([civ('Monserrate', 'Bogotá'), civ('Comuna 13', 'Medellín'), civ('Ciudad amurallada', 'Cartagena de Indias')]);
  const r = await conColectorResultados(() => buscarRecursosMultidestino(PEDIDO, { buscarActividades: a.buscarActividades, hoteles: h.deps }));
  const porCiudad = new Map(r.resultados.actividades.map((b) => [b.consulta.destino, b]));
  assert.deepEqual(porCiudad.get('Bogotá')!.opciones.map((o) => o.nombre), ['Monserrate']);
  assert.deepEqual(porCiudad.get('Medellín')!.opciones.map((o) => o.nombre), ['Comuna 13']);
  assert.deepEqual(porCiudad.get('Cartagena')!.opciones.map((o) => o.nombre), ['Ciudad amurallada']);
  const obs = (porCiudad.get('Bogotá')!.diagnostico as any).multidestino;
  assert.equal(obs.aceptadas, 1);
  assert.equal(obs.deOtrasCiudadesDeLaRuta, 2, 'las de Medellín y Cartagena son de otro tramo, no un descarte');
  assert.equal(obs.descartes.porUbicacion, 0);
  assert.equal(obs.runId, 'run-act-1');
  assert.ok(obs.consultas.includes('Bogotá'));
});

test('Eje Cafetero sin actividades del proveedor: «proveedor sin resultados», con consultas y run, no un fallo ni un descarte', async () => {
  const a = actividadesSimuladas([civ('Monserrate', 'Bogotá')]);
  const r = await conColectorResultados(() => buscarRecursosMultidestino({ ...PEDIDO, incluir: ['actividades'] }, { buscarActividades: a.buscarActividades }));
  const eje = r.resultados.actividades.find((b) => b.tramo?.id === 'r-col:4')!;
  assert.equal(eje.estado, 'sin_resultados');
  assert.equal((eje.diagnostico as any).caso, 'proveedor_vacio');
  assert.equal((eje.diagnostico as any).motivo, 'proveedor_sin_resultados');
  assert.match(eje.avisos.join(' '), /respondió sin actividades para Eje Cafetero/);
});

test('observabilidad: cuatro casos distintos para la persona (proveedor vacío, descartadas, error, no ejecutada)', () => {
  const ruta = ['Bogotá', 'Medellín'];
  const vacio = actividadesDeTramo({ ciudad: 'Bogotá', ciudadesRuta: ruta, error: null, ejecucion: { items: [], status: 'SUCCEEDED', runId: 'r1', completa: true } });
  assert.equal(vacio.observabilidad.caso, 'proveedor_vacio');
  assert.match(vacio.mensaje!, /respondió sin actividades/);

  const descartadas = actividadesDeTramo({
    ciudad: 'Bogotá', ciudadesRuta: ruta, error: null,
    ejecucion: { items: [civ('Tour raro', 'Lima'), civ('Otra plataforma', 'Bogotá', { platform: 'viator' }), { title: 'Sin url', city: 'Bogotá', platform: 'civitatis' }], status: 'SUCCEEDED', runId: 'r2', completa: true },
  });
  assert.equal(descartadas.observabilidad.caso, 'descartadas');
  assert.deepEqual([descartadas.observabilidad.descartes.porUbicacion, descartadas.observabilidad.descartes.porPlataforma, descartadas.observabilidad.descartes.sinTituloOUrl], [1, 1, 1]);
  assert.equal(descartadas.observabilidad.resultadosEjecucion, 3);
  assert.match(descartadas.mensaje!, /devolvió 3 resultados.*ninguno se pudo aceptar/);

  const error = actividadesDeTramo({ ciudad: 'Bogotá', ciudadesRuta: ruta, error: 'tiempo agotado', ejecucion: null });
  assert.equal(error.observabilidad.caso, 'error');
  assert.equal(error.estado, 'error');
  assert.match(error.mensaje!, /no significa que no existan/);

  const noEjecutada = actividadesDeTramo({ ciudad: 'Bogotá', ciudadesRuta: ruta, error: null, ejecucion: null });
  assert.equal(noEjecutada.observabilidad.caso, 'no_ejecutada');
  assert.match(noEjecutada.mensaje!, /no se ha ejecutado/);

  const incompleta = actividadesDeTramo({ ciudad: 'Bogotá', ciudadesRuta: ruta, error: null, ejecucion: { items: [], status: 'RUNNING', runId: 'r3', completa: false, motivoIncompleta: 'tiempo_agotado' } });
  assert.equal(incompleta.observabilidad.caso, 'incompleta');
  assert.equal(incompleta.estado, 'parcial');
});

test('soloCiudades + incluir: buscar solo actividades de Cartagena no toca hoteles ni las demás ciudades', async () => {
  const h = clienteHoteles();
  const a = actividadesSimuladas([civ('Ciudad amurallada', 'Cartagena de Indias')]);
  const r = await conColectorResultados(() => buscarRecursosMultidestino({ ...PEDIDO, soloCiudades: ['cartagena'], incluir: ['actividades'] }, { buscarActividades: a.buscarActividades, hoteles: h.deps }));
  assert.equal(h.llamadas.length, 0, 'no se buscan hoteles');
  assert.deepEqual(a.llamadas, [['Cartagena']]);
  assert.deepEqual(r.resultados.hoteles, []);
  assert.deepEqual(r.resultados.actividades.map((b) => b.tramo?.id), ['r-col:3']);
  assert.equal(r.resultados.actividades[0]!.opciones.length, 1);
});

test('soloCiudades: una ciudad que no está en la ruta se dice y no se busca; «Eje Cafetero, Colombia» coincide con el tramo', async () => {
  const h = clienteHoteles();
  const a = actividadesSimuladas([]);
  const r = await conColectorResultados(() => buscarRecursosMultidestino({ ...PEDIDO, soloCiudades: ['Cali', 'Eje Cafetero, Colombia'], incluir: ['hoteles'] }, { buscarActividades: a.buscarActividades, hoteles: h.deps }));
  assert.ok(r.ok);
  assert.ok(r.valor.avisos!.some((x: string) => /«Cali» no es una ciudad de la ruta/.test(x)));
  assert.deepEqual(r.resultados.hoteles.map((b) => b.tramo?.id), ['r-col:4']);
  assert.equal(a.llamadas.length, 0);
});

test('un fallo del proveedor de actividades no oculta los hoteles ni se convierte en «sin actividades»', async () => {
  const h = clienteHoteles();
  const r = await conColectorResultados(() => buscarRecursosMultidestino(PEDIDO, { buscarActividades: async () => { throw new Error('actor caído'); }, hoteles: h.deps }));
  assert.equal(r.resultados.hoteles.length, 4);
  assert.deepEqual(r.resultados.actividades.map((b) => b.estado), ['error_proveedor', 'error_proveedor', 'error_proveedor', 'error_proveedor']);
  assert.ok(r.resultados.actividades.every((b) => /actor caído/.test(b.error ?? '')));
});
