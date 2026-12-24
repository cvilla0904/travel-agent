// Actividades de una ruta multidestino: una ejecución del actor POR ciudad (proveedor simulado, sin Apify ni créditos).
// Reproduce Bogotá · Medellín · Cartagena · Eje Cafetero con resultados distintos en cada una.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarRecursosMultidestino, CONCURRENCIA_ACTIVIDADES } from '../src/services/recursos-multidestino.ts';
import { conColectorResultados } from '../src/services/resultados-estructurados.ts';
console.info = () => {}; console.warn = () => {};

const RUTA = { pais: 'Colombia', duracionDias: 12, ruta: [{ ciudad: 'Bogotá', dias: 3 }, { ciudad: 'Medellín', dias: 3 }, { ciudad: 'Cartagena', dias: 3 }, { ciudad: 'Eje Cafetero', dias: 3 }] } as any;
const PEDIDO = { rutaId: 'r-col', ruta: RUTA, fechaIda: '2027-02-01', fechaVuelta: '2027-02-13', adultos: 2, tipos: [], incluir: ['actividades' as const] };
const COORD: Record<string, [number, number]> = { 'Bogotá': [4.61, -74.08], 'Medellín': [6.25, -75.56], 'Cartagena': [10.4, -75.51], 'Eje Cafetero': [4.81, -75.69] };
const reg = (ciudad: string, titulo: string, extra: Record<string, unknown> = {}) => ({ title: titulo, url: `https://www.civitatis.com/es/${ciudad.toLowerCase().replace(/\s/g, '-')}/${titulo.toLowerCase().replace(/[^a-z]+/g, '-')}/`, platform: 'civitatis', city: ciudad, latitude: COORD[ciudad]![0], longitude: COORD[ciudad]![1], ...extra });
const ok = (items: any[], extra: Record<string, unknown> = {}) => ({ items, status: 'SUCCEEDED', completa: true, runId: 'run-' + items.length, ...extra });

const DATOS: Record<string, any> = {
  'Bogotá': ok([reg('Bogotá', 'Free tour centro histórico'), reg('Bogotá', 'Museo del Oro'), reg('Bogotá', 'Catedral de Sal de Zipaquirá', { latitude: 5.02, longitude: -74.0 }), reg('Bogotá', 'Excursión a Villa de Leyva', { latitude: 5.63, longitude: -73.52 }), reg('Bogotá', 'Tour de 4 días por Boyacá', { latitude: 5.54, longitude: -72.9 })]),
  'Medellín': ok([reg('Medellín', 'Comuna 13'), reg('Medellín', 'Excursión a Guatapé', { latitude: 6.23, longitude: -75.16 })]),
  // Cartagena se consulta con dos nombres: el actor devuelve la misma actividad dos veces. Y se cuela una actividad de Bogotá.
  'Cartagena': ok([reg('Cartagena', 'Islas del Rosario'), reg('Cartagena', 'Islas del Rosario'), reg('Cartagena', 'Ciudad amurallada'), reg('Bogotá', 'Free tour centro histórico')]),
  'Eje Cafetero': ok([]),
};

function dep(llamadas: string[], sobre: Record<string, any> = {}) {
  return { buscarActividadesCiudad: async (ciudad: string) => { llamadas.push(ciudad); const r = { ...DATOS, ...sobre }[ciudad]; if (r instanceof Error) throw r; return r; } };
}
const correr = async (deps: any, pedido: any = PEDIDO) => { let salida: any; const c = await conColectorResultados(async () => { salida = await buscarRecursosMultidestino(pedido, deps); }); return { salida, bloques: c.resultados.actividades }; };
const titulos = (b: any) => b.opciones.map((o: any) => o.nombre);

test('una consulta independiente por destino, con el nombre exacto de cada ciudad', async () => {
  const llamadas: string[] = [];
  await correr(dep(llamadas));
  assert.deepEqual([...llamadas].sort(), ['Bogotá', 'Cartagena', 'Eje Cafetero', 'Medellín']);
  assert.ok(CONCURRENCIA_ACTIVIDADES >= 4);
});

test('cada ciudad conserva SUS actividades: no se pierden, no se duplican y no acaban en otra ciudad', async () => {
  const { bloques } = await correr(dep([]));
  const por = Object.fromEntries(bloques.map((b: any) => [b.tramo.ciudad, b]));
  assert.deepEqual(titulos(por['Bogotá']), ['Free tour centro histórico', 'Museo del Oro', 'Catedral de Sal de Zipaquirá', 'Excursión a Villa de Leyva'], 'excursiones cercanas válidas incluidas; el viaje de varios días a Boyacá (160 km) queda fuera');
  assert.deepEqual(titulos(por['Medellín']), ['Comuna 13', 'Excursión a Guatapé']);
  assert.deepEqual(titulos(por['Cartagena']), ['Islas del Rosario', 'Ciudad amurallada'], 'la actividad repetida por las dos consultas se muestra UNA vez y la de Bogotá no se cuela');
  assert.equal(por['Eje Cafetero'].opciones.length, 0);
  // Ninguna actividad aparece en dos ciudades.
  const todas = bloques.flatMap((b: any) => b.opciones.map((o: any) => o.enlace));
  assert.equal(new Set(todas).size, todas.length);
  // Cada bloque va a su tramo.
  assert.deepEqual(bloques.map((b: any) => b.tramo.id), ['r-col:1', 'r-col:2', 'r-col:3', 'r-col:4']);
});

test('observabilidad por ciudad: la actividad de Bogotá encontrada en la ejecución de Cartagena se cuenta como «de otra ciudad de la ruta», no como descarte', async () => {
  const { salida } = await correr(dep([]));
  const cart = salida.ciudades.find((c: any) => c.ciudad === 'Cartagena').observabilidadActividades;
  assert.equal(cart.deOtrasCiudadesDeLaRuta, 1);
  assert.equal(cart.aceptadas, 2);
  const eje = salida.ciudades.find((c: any) => c.ciudad === 'Eje Cafetero').observabilidadActividades;
  assert.equal(eje.caso, 'proveedor_vacio');
});

test('aislamiento de fallos: si falla Medellín, solo Medellín muestra el error; y un resultado parcial solo afecta a su ciudad', async () => {
  const { bloques } = await correr(dep([], { 'Medellín': new Error('timeout'), 'Cartagena': { ...DATOS['Cartagena'], status: 'RUNNING', completa: false } }));
  const por = Object.fromEntries(bloques.map((b: any) => [b.tramo.ciudad, b]));
  assert.equal(por['Medellín'].estado, 'error_proveedor');
  assert.equal(por['Cartagena'].estado, 'parcial');
  assert.equal(por['Bogotá'].estado, 'ok');
  assert.equal(por['Bogotá'].opciones.length, 4);
});

test('«Añade actividades en Cartagena»: solo se consulta Cartagena (soloCiudades) y las demás ciudades no se tocan', async () => {
  const llamadas: string[] = [];
  const { bloques } = await correr(dep(llamadas), { ...PEDIDO, soloCiudades: ['Cartagena'] });
  assert.deepEqual(llamadas, ['Cartagena']);
  assert.deepEqual(bloques.map((b: any) => b.tramo.ciudad), ['Cartagena']);
});

test('sin proveedor por ciudad, la alternativa compartida sigue funcionando (compatibilidad)', async () => {
  let n = 0;
  const { bloques } = await correr({ buscarActividades: async () => { n++; return ok(Object.values(DATOS).flatMap((d: any) => d.items)); } });
  assert.equal(n, 1);
  assert.equal(bloques.length, 4);
});

test('con el cliente de Apify FALSO (sin red ni créditos): 4 ejecuciones, una por ciudad, cada una con SU consulta y la configuración de la búsqueda individual', async () => {
  const { buscarActividadesApifyDetallado, establecerClienteApify, ACTOR_ID } = await import('../src/services/apify.ts');
  const llamadas: Array<{ actor: string; input: any; opciones: any }> = [];
  const cliente = {
    actor: (actor: string) => ({
      call: async (input: any, opciones: any) => {
        llamadas.push({ actor, input, opciones });
        const ciudad = input.searchQueries[0] === 'Cartagena' ? 'Cartagena' : input.searchQueries[0];
        return { id: 'run-' + llamadas.length, status: 'SUCCEEDED', defaultDatasetId: 'ds-' + ciudad };
      },
    }),
    dataset: (id: string) => ({ listItems: async () => ({ items: DATOS[id.replace('ds-', '')]?.items ?? [] }) }),
  };
  const previo = process.env.APIFY_API_TOKEN;
  process.env.APIFY_API_TOKEN = 'token-de-prueba-no-real';
  establecerClienteApify(() => cliente);
  try {
    const { bloques } = await correr({ buscarActividadesCiudad: (ciudad: string) => buscarActividadesApifyDetallado({ destino: ciudad }) });
    assert.equal(llamadas.length, 4, 'una ejecución por destino');
    assert.deepEqual(llamadas.map((l) => l.input.searchQueries.join('+')).sort(), ['Bogotá', 'Cartagena+Cartagena de Indias', 'Eje Cafetero', 'Medellín']);
    for (const l of llamadas) {
      assert.equal(l.actor, ACTOR_ID);
      assert.deepEqual(l.input.platforms, ['civitatis']);
      assert.equal(l.input.maxResultsPerQuery, 10, 'el límite de 10 resultados por consulta no cambia');
      assert.equal(l.input.maxResults, l.input.searchQueries.length * 10);
      assert.deepEqual(l.opciones, { waitSecs: 20, maxTotalChargeUsd: 0.1, timeout: 75 }, 'cada ciudad tiene su propia espera y su propio tope, como la búsqueda individual');
    }
    assert.deepEqual(bloques.map((b: any) => b.opciones.length), [4, 2, 2, 0]);
  } finally {
    establecerClienteApify(undefined);
    if (previo === undefined) delete process.env.APIFY_API_TOKEN; else process.env.APIFY_API_TOKEN = previo;
  }
});

test('el servidor inyecta el proveedor por ciudad (no la ejecución compartida)', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  assert.match(src, /buscarActividadesCiudad: \(ciudad\) => buscarActividadesApifyDetallado\(\{ destino: ciudad \}\)/);
  assert.doesNotMatch(src, /buscarActividades: \(ciudades\)/);
});
