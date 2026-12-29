// Cobertura de Civitatis: 15 actividades cuando el proveedor las tiene, sin pagar dos veces la misma ciudad. Sin red ni créditos.
// test/fixtures/actividades-bratislava.json: recogida real del 28-dic-2026 sin fichas de detalle (campos que usa Mogavel).
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buscarActividadesApifyDetallado, buscarActividadesApifyMultidestinoDetallado, establecerClienteApify, inputActor, MAX_RESULTS_PER_QUERY } from '../src/services/apify.js';
import { claveCacheActividades, conMemoriaActividades, establecerAlmacenActividades, TTL_ACTIVIDADES_SECS } from '../src/services/actividades-cache.js';
import { claveActividadProveedor, seleccionarActividades, sinRepetidas } from '../src/services/actividades-seleccion.js';
import { consultasActividadesParaDestino } from '../src/services/actividades-ciudad.js';
import { buscarActividadesDestino } from '../src/services/actividades-busqueda.js';
import { buscarRecursosMultidestino } from '../src/services/recursos-multidestino.js';
import { conColectorResultados } from '../src/services/resultados-estructurados.js';

const BRATISLAVA: any[] = JSON.parse(readFileSync(new URL('./fixtures/actividades-bratislava.json', import.meta.url), 'utf8'));
const LOG_OK = 'INFO  Done. 20 activities across [civitatis].';
const LOG_PARADA = 'INFO [Status message]: Stopped early to stay within the run time limit; whatever was collected is in the dataset.';

let llamadas: any[] = [];
function cliente(items: any[], log = LOG_OK) {
  establecerClienteApify(() => ({
    actor: () => ({ call: async (input: any, opciones: any) => { llamadas.push({ input, opciones }); return { id: `run-${llamadas.length}`, status: 'SUCCEEDED', defaultDatasetId: 'd' }; } }),
    dataset: () => ({ listItems: async () => ({ items }) }),
    run: () => ({ log: () => ({ get: async () => log }) }),
  }));
}
function redisFalso() {
  const datos = new Map<string, any>(); const ttl: number[] = [];
  return { datos, ttl, get: async (k: string) => structuredClone(datos.get(k) ?? null), set: async (k: string, v: any, o: { ex: number }) => { datos.set(k, structuredClone(v)); ttl.push(o.ex); return 'OK'; } };
}
const previo = { info: console.info, warn: console.warn, token: process.env.APIFY_API_TOKEN };
beforeEach(() => { llamadas = []; console.info = () => {}; console.warn = () => {}; process.env.APIFY_API_TOKEN = 'token-de-prueba-no-real'; });
afterEach(() => {
  establecerClienteApify(); establecerAlmacenActividades(null); console.info = previo.info; console.warn = previo.warn;
  if (previo.token === undefined) delete process.env.APIFY_API_TOKEN; else process.env.APIFY_API_TOKEN = previo.token;
});

test('Bratislava con la recogida real: 15 actividades, completas, con enlace y sin repetir', async () => {
  cliente(BRATISLAVA);
  const r = await buscarActividadesDestino({ destino: 'Bratislava, Eslovaquia', tipos: ['cultura'] });
  assert.equal(r.estado, 'ok');
  assert.equal(r.diagnosticoBusqueda.resultadosProveedor, 20);
  assert.equal(r.diagnosticoBusqueda.descartadasPorCiudad, 0);
  assert.equal(r.actividades.length, 15);
  assert.equal(new Set(r.actividades.map((a) => a.url)).size, 15);
  assert.ok(r.actividades.every((a) => a.url.startsWith('https://www.civitatis.com/es/bratislava/')));
});

test('ruta multidestino: el mismo máximo de 15 por ciudad que un destino único', async () => {
  cliente(BRATISLAVA);
  const { resultados } = await conColectorResultados(() => buscarRecursosMultidestino(
    { rutaId: 'r', ruta: { pais: 'Eslovaquia', duracionDias: 3, ruta: [{ orden: 1, ciudad: 'Bratislava', dias: 3 }] }, fechaIda: '2027-01-18', fechaVuelta: '2027-01-21', adultos: 2, tipos: ['cultura'], incluir: ['actividades'] },
    { buscarActividadesCiudad: (ciudad) => buscarActividadesApifyDetallado({ destino: ciudad }) },
  ));
  assert.equal(resultados.actividades[0]!.total, 15);
});

test('coste: el máximo pedido por ciudad cabe en el tope de 0,10 USD con la tarifa más cara, tenga uno o varios nombres', () => {
  assert.ok(MAX_RESULTS_PER_QUERY * 0.004 < 0.1);
  for (const d of ['Bratislava', 'Bratislava, Eslovaquia', 'Roma', 'Cartagena']) assert.equal(inputActor(consultasActividadesParaDestino(d)).maxResults, MAX_RESULTS_PER_QUERY);
});

test('una ejecución compartida por varias ciudades pide el máximo por cada una', async () => {
  cliente([]);
  await buscarActividadesApifyMultidestinoDetallado(['Roma', 'Viena']);
  assert.equal(llamadas[0].input.maxResults, 2 * MAX_RESULTS_PER_QUERY);
});

test('tiempo: al actor le queda toda la espera después de los 60 s que se reserva', async () => {
  cliente(BRATISLAVA);
  await buscarActividadesApifyDetallado({ destino: 'Bratislava' });
  assert.ok(llamadas[0].opciones.timeout - 60 >= 45);
});

test('orden de nombres: el exacto antes que el genérico, y el país se conserva para distinguir homónimos', () => {
  assert.deepEqual(consultasActividadesParaDestino('Cartagena'), ['Cartagena de Indias', 'Cartagena']);
  assert.deepEqual(consultasActividadesParaDestino('Cartagena, Colombia'), ['Cartagena, Colombia', 'Cartagena de Indias']);
  assert.deepEqual(consultasActividadesParaDestino('Santiago, Chile'), ['Santiago, Chile', 'Santiago']);
});

test('memoria: la segunda búsqueda no llama al proveedor, conserva los resultados y dice cuándo se consultaron', async () => {
  const redis = redisFalso(); establecerAlmacenActividades(redis); cliente(BRATISLAVA.map((a) => ({ ...a, description: 'x', images: ['y'] })));
  const uno = await conColectorResultados(() => buscarActividadesDestino({ destino: 'Bratislava', tipos: ['cultura'] }));
  const dos = await conColectorResultados(() => buscarActividadesDestino({ destino: 'Bratislava', tipos: ['cultura'] }));
  assert.equal(llamadas.length, 1);
  assert.deepEqual(redis.ttl, [TTL_ACTIVIDADES_SECS]);
  const [a, b] = [uno.resultados.actividades[0]!, dos.resultados.actividades[0]!];
  assert.deepEqual(b.opciones, a.opciones, 'mismas opciones y mismos id: la selección y el PDF siguen funcionando');
  assert.equal(b.estado, 'ok');
  assert.deepEqual(a.avisos, []);
  assert.match(b.avisos.join(' '), /^Precios consultados el .+ \(hora de España\)\. Confírmalos en Civitatis/);
  const guardado = [...redis.datos.values()][0];
  assert.equal('description' in guardado.ejecucion.items[0] || 'images' in guardado.ejecucion.items[0], false);
});

test('memoria: el filtro de ciudad se aplica también a lo reutilizado y otro destino no comparte la entrada', async () => {
  establecerAlmacenActividades(redisFalso());
  cliente([...BRATISLAVA, { ...BRATISLAVA[0], title: 'Tour por Viena', url: 'https://www.civitatis.com/es/viena/tour/', city: 'Viena', latitude: 48.2, longitude: 16.37 }]);
  await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] });
  const r = await buscarActividadesDestino({ destino: 'Bratislava', tipos: [] });
  assert.equal(r.diagnosticoBusqueda.descartadasPorCiudad, 1);
  assert.notEqual(claveCacheActividades(inputActor(['Bratislava'])), claveCacheActividades(inputActor(['Budapest'])));
});

test('memoria: una recogida parada antes de tiempo, vacía o de cobertura desconocida no se guarda', async () => {
  for (const [items, log] of [[BRATISLAVA.slice(0, 5), LOG_PARADA], [[], LOG_OK], [BRATISLAVA, '']] as Array<[any[], string]>) {
    const redis = redisFalso(); establecerAlmacenActividades(redis); cliente(items, log);
    await buscarActividadesApifyDetallado({ destino: 'Bratislava' });
    assert.equal(redis.datos.size, 0);
  }
});

test('memoria: caduca a las 24 h aunque el almacén aún la tenga', async () => {
  establecerAlmacenActividades(redisFalso());
  let consultas = 0;
  const consultar = async () => { consultas++; return { items: BRATISLAVA, status: 'SUCCEEDED', runId: 'r', datasetId: 'd', consultas: [], completa: true, coberturaLog: 'sin_aviso' as const }; };
  const t0 = Date.parse('2026-12-28T18:00:00Z');
  await conMemoriaActividades({ a: 1 }, consultar, () => t0);
  assert.equal((await conMemoriaActividades({ a: 1 }, consultar, () => t0 + 23 * 3600e3)).reutilizadaDe, '2026-12-28T18:00:00.000Z');
  assert.equal(consultas, 1);
  assert.equal((await conMemoriaActividades({ a: 1 }, consultar, () => t0 + 24 * 3600e3)).reutilizadaDe, undefined);
  assert.equal(consultas, 2);
});

test('memoria: si Redis falla, no responde o devuelve algo dañado, se busca igualmente', async () => {
  cliente(BRATISLAVA);
  const almacenes: any[] = [
    { get: async () => { throw new Error('caído'); }, set: async () => { throw new Error('caído'); } },
    { get: () => new Promise(() => {}), set: () => new Promise(() => {}) },
    { get: async () => ({ v: 1, consultadaEn: 'ayer', ejecucion: { items: 'no' } }), set: async () => 'OK' },
  ];
  for (const a of almacenes) { establecerAlmacenActividades(a); assert.equal((await buscarActividadesApifyDetallado({ destino: 'Bratislava' })).items.length, 20); }
  assert.equal(llamadas.length, 3);
});

test('selección: primero el tipo pedido, luego el orden del proveedor; nunca se rellena', () => {
  const g = seleccionarActividades(BRATISLAVA, ['gastronomía']).map((a) => a.title);
  assert.deepEqual(g.slice(0, 5), ['Cata de vinos en Bratislava', 'Ruta del vino y castillo Červený Kameň', 'Degustación de pasteles eslovacos en Bratislava', 'Cata de cerveza artesanal en Bratislava', 'Comida tradicional eslovaca en el Zylinder Cafe']);
  assert.equal(g[5], 'Free tour por Bratislava');
  assert.equal(seleccionarActividades(BRATISLAVA.slice(0, 7), ['cultura']).length, 7);
});

test('repetidas: la misma página con parámetros, barra final o sin www cuenta una vez', () => {
  const u = (url: string, title = 'A') => ({ url, title });
  assert.equal(sinRepetidas([u('https://www.civitatis.com/es/roma/coliseo/'), u('https://civitatis.com/es/roma/coliseo?aid=1'), u('https://www.civitatis.com/es/roma/vaticano/')]).length, 2);
  assert.notEqual(claveActividadProveedor(u('', 'Tour A')), claveActividadProveedor(u('', 'Tour B')));
});
