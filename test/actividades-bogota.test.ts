// Civitatis · Bogotá. Sin red, sin Apify, sin créditos: datos SIMULADOS con títulos reales de la página pública de Civitatis
// (consultada solo como texto) y las etiquetas/coordenadas que el actor podría devolver. NO son una respuesta real del actor:
// documentan qué hace Mogavel con cada forma posible, para que una ejecución real autorizada se interprete sin dudas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarActividadesDestino } from '../src/services/actividades-busqueda.ts';
import { actividadesDeTramo } from '../src/services/actividades-multidestino.ts';
import { consultasActividadesParaDestino } from '../src/services/actividades-ciudad.ts';
import { inputActor, maxPorConsulta } from '../src/services/apify.ts';
console.info = () => {}; console.warn = () => {};

const BOG = { latitude: 4.6, longitude: -74.07 };
const url = (t: string) => `https://www.civitatis.com/es/bogota/${t.toLowerCase().replace(/[^a-z]+/g, '-')}/`;
const act = (title: string, extra: Record<string, unknown> = {}) => ({ title, url: url(title), platform: 'civitatis', city: 'Bogotá', ...BOG, ...extra });
const ej = (items: any[]) => ({ items, status: 'SUCCEEDED', runId: 'run-b', datasetId: 'ds-b', consultas: ['Bogotá'], completa: true });

test('lo que Mogavel envía al actor para Bogotá: UNA consulta «Bogotá», solo Civitatis, español, 10 resultados por consulta', () => {
  assert.deepEqual(consultasActividadesParaDestino('Bogotá'), ['Bogotá']);
  const input = inputActor(consultasActividadesParaDestino('Bogotá'));
  assert.deepEqual(input.platforms, ['civitatis']);
  assert.equal(input.language, 'es');
  assert.equal(input.maxResultsPerQuery, 10, 'el actor tiene 60 por defecto y Civitatis lista ~106 en Bogotá: Mogavel pide solo 10');
  assert.equal(input.maxResults, 10);
  assert.equal(input.includeActivityDetails, true);
  assert.equal('startUrls' in input, false, 'no se pasa URL de ciudad: el actor resuelve «Bogotá» por su cuenta');
});

test('APIFY_ACTIVIDADES_MAX_POR_CONSULTA: por defecto 10 (sin cambios); vacío/ inválido → 10; se acota a 1–60', () => {
  assert.equal(maxPorConsulta({}), 10);
  assert.equal(maxPorConsulta({ APIFY_ACTIVIDADES_MAX_POR_CONSULTA: 'abc' }), 10);
  assert.equal(maxPorConsulta({ APIFY_ACTIVIDADES_MAX_POR_CONSULTA: '30' }), 30);
  assert.equal(maxPorConsulta({ APIFY_ACTIVIDADES_MAX_POR_CONSULTA: '500' }), 60);
  assert.equal(inputActor(['Bogotá'], ['civitatis'], 30).maxResults, 30);
});

test('Bogotá, una respuesta con la forma esperada: se aceptan las de la ciudad; los descartes se cuentan por motivo', async () => {
  const items = [
    act('Free tour por el centro histórico de Bogotá'),
    act('Visita guiada por el Museo del Oro'),
    act('Tour por el cerro de Monserrate'),
    act('Excursión al Parque Natural Chicaque', { latitude: 4.57, longitude: -74.3 }),            // ~25 km: excursión cercana
    act('Excursión a la Catedral de Sal de Zipaquirá', { city: 'Zipaquirá', latitude: 5.02, longitude: -74.0 }), // etiqueta propia
    act('Excursión a Villa de Leyva', { latitude: 5.63, longitude: -73.52 }),                       // etiqueta Bogotá, a ~119 km: excursión de un día
    act('Tour de 4 días por Boyacá', { latitude: 5.54, longitude: -72.9 }),                         // etiqueta Bogotá, a ~160 km: viaje de varios días, fuera del radio
    act('Atracción sin ciudad ni coordenadas', { city: undefined, latitude: undefined, longitude: undefined }),
  ];
  const r = await buscarActividadesDestino({ destino: 'Bogotá', tipos: [] }, async () => ej(items));
  assert.equal(r.estado, 'ok');
  assert.equal(r.diagnosticoBusqueda.resultadosProveedor, 8);
  assert.equal(r.actividades.length, 6, 'recibidas 8 → mostradas 6: la excursión a Villa de Leyva (~119 km, etiqueta Bogotá) se acepta como excursión y la actividad sin ciudad ni coordenadas se verifica por su página de ciudad en Civitatis (/es/bogota/)');
  assert.equal(r.actividades.find((a) => /sin ciudad ni coordenadas/.test(a.nombre))?.verificacionUbicacion, 'url');
  assert.equal(r.actividades.find((a) => /Villa de Leyva/.test(a.nombre))?.verificacionUbicacion, 'excursion');
  assert.deepEqual(r.diagnosticoBusqueda.descartesPorMotivo, {
    ciudad_distinta_y_coordenadas_lejos: 1,
    coordenadas_contradicen_etiqueta: 1,
  } as any);
});

test('CORREGIDO (caso Cartagena): sin ciudad ni coordenadas, las actividades de la página /es/bogota/ de Civitatis se verifican por su URL; sin URL de ciudad siguen descartándose', async () => {
  const sinUbicacion = ['Visita guiada por el Museo del Oro', 'Tour por el cerro de Monserrate', 'Free tour del grafiti por La Candelaria', 'Visita a la finca cafetera El Edén']
    .map((t) => act(t, { city: undefined, latitude: undefined, longitude: undefined }));
  const r = await buscarActividadesDestino({ destino: 'Bogotá', tipos: [] }, async () => ej(sinUbicacion));
  assert.equal(r.estado, 'ok');
  assert.equal(r.actividades.length, 4);
  assert.ok(r.actividades.every((a) => a.verificacionUbicacion === 'url'));
  // Sin URL de ciudad (o de otra ciudad) NO hay nada con lo que verificar: se descartan, como siempre.
  const sinNada = sinUbicacion.map((a) => ({ ...a, url: 'https://www.civitatis.com/es/medellin/' + a.title.length + '/' }));
  const r2 = await buscarActividadesDestino({ destino: 'Bogotá', tipos: [] }, async () => ej(sinNada));
  assert.equal(r2.estado, 'sin_resultados');
  assert.equal(r2.motivo, 'descartadas_por_ubicacion', 'no es «el proveedor respondió sin actividades»: respondió y Mogavel no pudo verificar la ubicación');
  assert.match(r2.mensaje ?? '', /devolvió 4 resultados/);
});

test('el actor responde con 0 elementos → «proveedor_sin_resultados»; el mensaje es llano y las consultas quedan en el diagnóstico interno', async () => {
  const r = await buscarActividadesDestino({ destino: 'Bogotá', tipos: [] }, async () => ej([]));
  assert.equal(r.motivo, 'proveedor_sin_resultados');
  assert.doesNotMatch(r.mensaje ?? '', /consultas|Apify|runId/i);
  assert.deepEqual(r.proveedor.consultas, ['Bogotá'], 'el diagnóstico interno conserva las consultas');
});

test('CORREGIDO: si TODO lo devuelto es de otra plataforma, ya no se dice que el proveedor «respondió sin actividades»', async () => {
  const r = await buscarActividadesDestino({ destino: 'Bogotá', tipos: [] }, async () => ej([act('Entrada a un museo', { platform: 'tiqets' }), act('Otra', { platform: 'otra' })]));
  assert.equal(r.estado, 'sin_resultados');
  assert.equal(r.motivo, 'descartadas_por_plataforma');
  assert.equal(r.diagnosticoBusqueda.descartadasPorPlataforma, 2);
  assert.match(r.mensaje ?? '', /devolvió 2 resultados.*plataforma activa \(Civitatis\)/);
});

test('ejecución compartida de la ruta: las actividades de Bogotá van a Bogotá y no se mezclan; «sin Bogotá» se distingue de «sin nada»', () => {
  const ruta = ['Bogotá', 'Medellín', 'Cartagena', 'Eje Cafetero'];
  const med = (t: string) => ({ title: t, url: `https://www.civitatis.com/es/medellin/${t.length}/`, platform: 'civitatis', city: 'Medellín', latitude: 6.25, longitude: -75.56 });
  const mezcla = { items: [act('Free tour Bogotá'), act('Museo del Oro'), med('Comuna 13'), med('Guatapé')], status: 'SUCCEEDED', completa: true, runId: 'r' };
  const bog = actividadesDeTramo({ ciudad: 'Bogotá', ciudadesRuta: ruta, ejecucion: mezcla, error: null });
  assert.deepEqual(bog.validas.map((a) => a.title), ['Free tour Bogotá', 'Museo del Oro']);
  assert.equal(bog.observabilidad.deOtrasCiudadesDeLaRuta, 2);
  // El actor devolvió resultados solo de OTRAS ciudades: Bogotá queda vacía y se dice cuántos eran de otras ciudades de la ruta.
  const soloOtras = actividadesDeTramo({ ciudad: 'Bogotá', ciudadesRuta: ruta, ejecucion: { ...mezcla, items: [med('Comuna 13'), med('Guatapé')] }, error: null });
  assert.equal(soloOtras.estado, 'sin_resultados');
  assert.equal(soloOtras.observabilidad.caso, 'proveedor_vacio');
  assert.equal(soloOtras.observabilidad.deOtrasCiudadesDeLaRuta, 2);
  assert.equal(soloOtras.observabilidad.resultadosEjecucion, 2);
  // Un fallo del proveedor no se disfraza de «no hay actividades».
  assert.equal(actividadesDeTramo({ ciudad: 'Bogotá', ciudadesRuta: ruta, ejecucion: null, error: 'timeout' }).estado, 'error');
});
