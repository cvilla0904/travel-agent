// Auditoría del 17-dic-2026 (prueba real Madrid–India en la Preview): ampliación de ruta, vuelos con regreso desde otra ciudad y
// actividades de Udaipur/Jodhpur. Todo con proveedores simulados: no se llama a OpenAI ni a Apify y no se gasta nada.
import test from 'node:test';
import assert from 'node:assert/strict';
import { revisarRuta } from '../src/services/ruta-planificacion.ts';
import { buscarRecursosMultidestino, type RutaGuardada } from '../src/services/recursos-multidestino.ts';
import { evaluarRegreso } from '../src/services/vuelos-regreso.ts';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { resolverAeropuertoVuelo } from '../src/services/aeropuertos-vuelos.ts';
import { urlsDirectasActividades, URLS_CIVITATIS_VERIFICADAS } from '../src/services/actividades-ciudad.ts';
import { buscarActividadesApifyDetallado, establecerClienteApify, inputActor } from '../src/services/apify.ts';
import { buscarActividadesDestino } from '../src/services/actividades-busqueda.ts';
import { conColectorResultados } from '../src/services/resultados-estructurados.ts';

/* ───────────── A) Ampliación de ruta ───────────── */

const ORIGINAL = [['Delhi', 3], ['Agra', 2], ['Jaipur', 3], ['Varanasi', 3], ['Mumbai', 3]].map(([c, d], i) => ({ orden: i + 1, ciudad: c as string, dias: d as number }));
const OPS = [
  { accion: 'anadir' as const, ciudad: 'Udaipur', dias: 2, despuesDeOrden: 3 }, { accion: 'anadir' as const, ciudad: 'Jodhpur', dias: 2, despuesDeOrden: 4 },
  { accion: 'cambiar_dias' as const, orden: 1, dias: 2 }, { accion: 'cambiar_dias' as const, orden: 3, dias: 2 },
  { accion: 'cambiar_dias' as const, orden: 4, dias: 2 }, { accion: 'cambiar_dias' as const, orden: 5, dias: 2 },
];

test('A: la ruta modificada conserva orden y siete ciudades (14 días) y marca las siete paradas como nuevas o con fechas cambiadas', () => {
  const r = revisarRuta(ORIGINAL, 14, OPS);
  assert.ok(r.ok);
  assert.deepEqual(r.ruta.map((p) => `${p.ciudad}:${p.dias}`), ['Delhi:2', 'Agra:2', 'Jaipur:2', 'Udaipur:2', 'Varanasi:2', 'Jodhpur:2', 'Mumbai:2']);
  assert.equal(r.diasAsignados, 14); assert.equal(r.requiereConfirmacion, false);
  assert.deepEqual(r.paradasNuevas, [4, 6]);
  // Quitar un día a Delhi desplaza TODAS las fechas siguientes: ninguna parada conservada sigue con sus fechas antiguas.
  assert.ok(r.equivalencias.every((e) => e.fechasCambiadas), 'todas las paradas antiguas tienen fechas nuevas');
});

const RUTA_INDIA: RutaGuardada = {
  pais: 'India', duracionDias: 14,
  ruta: ['Delhi', 'Agra', 'Jaipur', 'Udaipur', 'Varanasi', 'Jodhpur', 'Mumbai'].map((c, i) => ({ orden: i + 1, ciudad: c, dias: 2, diaInicio: i * 2 + 1, diaFin: i * 2 + 2 })),
};
const PEDIDO = { rutaId: 'r-in', ruta: RUTA_INDIA, fechaIda: '2027-02-15', fechaVuelta: '2027-02-28', adultos: 2, tipos: [] as string[], incluir: ['actividades' as const] };
const act = (ciudad: string) => ({ items: [{ title: `Tour ${ciudad}`, city: ciudad, url: `https://www.civitatis.com/es/${ciudad.toLowerCase()}/tour/`, platform: 'civitatis', price: 20, currency: 'EUR' }], status: 'SUCCEEDED', runId: `run-${ciudad}`, completa: true });

test('A: pedir solo las ciudades nuevas tras modificar la ruta busca TAMBIÉN las de fechas cambiadas y lo avisa (antes dejaba la revisión a medias)', async () => {
  const buscadas: string[] = [];
  const deps = { buscarActividadesCiudad: async (c: string) => { buscadas.push(c); return act(c); } };
  const pendientes = { hoteles: [1, 2, 3, 4, 5, 6, 7], actividades: [1, 2, 3, 4, 5, 6, 7] };
  const r = await conColectorResultados(() => buscarRecursosMultidestino({ ...PEDIDO, soloCiudades: ['Udaipur', 'Jodhpur'], pendientes }, deps));
  assert.ok(r.ok);
  assert.deepEqual([...buscadas].sort(), ['Agra', 'Delhi', 'Jaipur', 'Jodhpur', 'Mumbai', 'Udaipur', 'Varanasi']);
  assert.deepEqual(r.valor.ciudades.map((c: any) => c.ciudad), ['Delhi', 'Agra', 'Jaipur', 'Udaipur', 'Varanasi', 'Jodhpur', 'Mumbai'], 'orden de la ruta');
  assert.match((r.valor.avisos ?? []).join(' '), /cambiaron las fechas.*Delhi.*Agra.*Jaipur.*Varanasi.*Mumbai/);
  assert.deepEqual(r.valor.buscados.actividades, [1, 2, 3, 4, 5, 6, 7], 'todas quedan buscadas: ya no hay pendientes');
  // Sin pendientes (o sin revisión) el comportamiento anterior no cambia: solo lo pedido.
  const b2: string[] = [];
  await conColectorResultados(() => buscarRecursosMultidestino({ ...PEDIDO, soloCiudades: ['Udaipur'] }, { buscarActividadesCiudad: async (c) => { b2.push(c); return act(c); } }));
  assert.deepEqual(b2, ['Udaipur']);
});

test('A: lo que no se pudo lanzar por tiempo sigue pendiente (no se da por actualizado) y se dice', async () => {
  let t = 0;
  const r = await conColectorResultados(() => buscarRecursosMultidestino(
    { ...PEDIDO, pendientes: { actividades: [1, 2, 3, 4, 5, 6, 7] } },
    { buscarActividadesCiudad: async (c) => { t += 60_000; return act(c); }, ahora: () => t, inicioMaximoMs: 100_000 },
  ));
  assert.ok(r.ok);
  assert.ok(r.valor.buscados.actividades.length < 7, 'no todas se lanzaron');
  assert.match((r.valor.avisos ?? []).join(' '), /no se han lanzado/);
  const sinLanzar = r.valor.ciudades.filter((c: any) => !r.valor.buscados.actividades.includes(c.tramo.orden));
  assert.ok(sinLanzar.length > 0 && sinLanzar.every((c: any) => (c.errores.actividades ?? null) === null), 'no es un error ni «cero actividades»');
});

/* ───────────── B) Vuelos: ida a Delhi, vuelta desde Mumbai ───────────── */

const BASE = { fechaIda: '2027-02-15', fechaVuelta: '2027-02-28', pasajeros: 2 };
const fila = (p: any, precio = 450) => ({ price: precio, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 1, duration: '9 h 10 min', flight_number: 'XX 1', departure_airport: String(p.origen), arrival_airport: String(p.destino), departs: `${p.fechaIda} 08:00`, arrives: `${p.fechaIda} 20:00` });
function proveedor(filas: (p: any) => any[] = (p) => [fila(p)]) {
  const llamadas: any[] = [];
  return { llamadas, buscar: async (p: any) => { llamadas.push(p); return filas(p); } };
}

test('B: «Delhi», «Nueva Delhi» y «New Delhi» son DEL; Mumbai y Bombay son BOM (no hay confusión de nombres)', () => {
  for (const n of ['Delhi', 'Nueva Delhi', 'New Delhi', 'Delhi, India', 'DEL']) assert.equal(resolverAeropuertoVuelo(n, 'destino').iata, 'DEL', n);
  for (const n of ['Mumbai', 'Bombay', 'Mumbai, India']) assert.equal(resolverAeropuertoVuelo(n, 'destino').iata, 'BOM', n);
});

test('B: con Mumbai como regreso indicado se buscan DOS trayectos independientes: MAD→DEL (15 feb) y BOM→MAD (28 feb)', async () => {
  const prov = proveedor();
  const r = await buscarVuelosConEstado({ ...BASE, origen: 'Madrid', destino: 'Delhi', destinoRegreso: 'Mumbai' }, { buscar: prov.buscar });
  assert.equal(r.estado, 'ok');
  assert.deepEqual(prov.llamadas.map((l) => [l.origen, l.destino, l.fechaIda, l.fechaVuelta || null]).sort(), [['BOM', 'MAD', '2027-02-28', null], ['MAD', 'DEL', '2027-02-15', null]]);
  assert.equal(r.vuelos[0]!.tipo, 'Itinerario abierto / multidestino');
  assert.equal(r.vuelos[0]!.ida.segmentos[0]!.codigoSalida, 'MAD'); assert.equal(r.vuelos[0]!.ida.segmentos.at(-1)!.codigoLlegada, 'DEL');
  assert.equal(r.vuelos[0]!.vuelta.segmentos[0]!.codigoSalida, 'BOM'); assert.equal(r.vuelos[0]!.vuelta.segmentos.at(-1)!.codigoLlegada, 'MAD');
});

test('B: si solo se encuentra la ida (o la vuelta) es un resultado PARCIAL, sin presentarlo como viaje completo ni inventar el otro precio', async () => {
  const soloIda = proveedor((p) => (p.origen === 'MAD' ? [fila(p)] : []));
  const r = await buscarVuelosConEstado({ ...BASE, origen: 'Madrid', destino: 'Delhi', destinoRegreso: 'Mumbai' }, { buscar: soloIda.buscar });
  assert.equal(r.estado, 'parcial');
  assert.ok(r.vuelos.length > 0 && r.vuelos.every((v) => v.esIdaVuelta === false), 'ninguno es un ida y vuelta completo');
  assert.ok(r.vuelos.every((v) => v.precioTotal === 450 || v.precioTotal === 450 * 1), 'sin precios inventados ni sumados');
  assert.match(r.resumen ?? '', /solo ida|Solo ida|ida/i);
});

test('B: la ruta termina en Mumbai y la persona no dijo desde dónde vuelve → se PREGUNTA (ni Delhi ni Mumbai por suposición) y no se llama al proveedor', async () => {
  const ev = evaluarRegreso({ destino: 'Delhi', primeraCiudad: 'Delhi', ultimaCiudad: 'Mumbai' });
  assert.equal(ev.ok, false);
  assert.match((ev as any).pregunta, /Delhi.*Mumbai|Mumbai.*Delhi/);
  assert.match((ev as any).pregunta, /no asumas/);
});

test('B: lo que la persona indica manda: Mumbai → abierto; «vuelvo desde Delhi» → ida y vuelta cerrada Madrid–Delhi', () => {
  const abierto = evaluarRegreso({ destino: 'Delhi', destinoRegreso: 'Mumbai', indicadoPorUsuario: true, primeraCiudad: 'Delhi', ultimaCiudad: 'Mumbai' });
  assert.deepEqual(abierto, { ok: true, tipo: 'otra_ciudad', destinoRegreso: 'Mumbai' });
  const cerrado = evaluarRegreso({ destino: 'Delhi', vueltaDesdeLlegadaIndicada: true, primeraCiudad: 'Delhi', ultimaCiudad: 'Mumbai' });
  assert.deepEqual(cerrado, { ok: true, tipo: 'misma_ciudad', destinoRegreso: undefined });
});

test('B: los viajes tradicionales no cambian: destino único, o ruta circular (empieza y acaba en la misma ciudad), siguen siendo ida y vuelta sin preguntar', async () => {
  assert.deepEqual(evaluarRegreso({ destino: 'Roma' }), { ok: true, tipo: 'misma_ciudad', destinoRegreso: undefined });
  assert.deepEqual(evaluarRegreso({ destino: 'Bogotá', primeraCiudad: 'Bogotá', ultimaCiudad: 'Bogotá' }), { ok: true, tipo: 'misma_ciudad', destinoRegreso: undefined });
  const prov = proveedor();
  const r = await buscarVuelosConEstado({ ...BASE, origen: 'Madrid', destino: 'Roma' }, { buscar: prov.buscar });
  assert.equal(r.estado, 'ok');
  assert.deepEqual(prov.llamadas.map((l) => [l.origen, l.destino, l.fechaIda]).sort(), [['FCO', 'MAD', '2027-02-28'], ['MAD', 'FCO', '2027-02-15']]);
  assert.equal(r.vuelos[0]!.tipo, 'Ida y vuelta');
});

test('B: las instrucciones y el parámetro nuevo de buscar_vuelos están en su sitio (la guarda en código actúa cuando llega el rutaId; con el rutaId no enviado depende del agente)', async () => {
  const fuente = (await import('node:fs')).readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  assert.match(fuente, /vueltaDesdeLlegadaIndicada/);
  assert.match(fuente, /Pásalo SIEMPRE que exista/);
  assert.match(fuente, /Búscalo como DOS trayectos independientes/);
  assert.doesNotMatch(fuente, /destinoRegreso = última ciudad/);
});

/* ───────────── C) Actividades de Udaipur y Jodhpur ───────────── */

test('C: Udaipur y Jodhpur envían además su página de ciudad de Civitatis (verificada) como entrada directa; el resto de ciudades no cambia', () => {
  assert.deepEqual(urlsDirectasActividades('Udaipur'), ['https://www.civitatis.com/es/udaipur/']);
  assert.deepEqual(urlsDirectasActividades('Jodhpur'), ['https://www.civitatis.com/es/jodhpur/']);
  assert.deepEqual(urlsDirectasActividades('Jaipur'), [], 'sin URL verificada no se construye ninguna');
  assert.deepEqual(Object.keys(URLS_CIVITATIS_VERIFICADAS).sort(), ['jodhpur', 'udaipur']);
  const conUrl = inputActor(['Udaipur'], undefined, undefined, urlsDirectasActividades('Udaipur'));
  assert.deepEqual(conUrl.searchQueries, ['Udaipur']);
  assert.deepEqual((conUrl as any).startUrls, ['https://www.civitatis.com/es/udaipur/']);
  assert.equal(conUrl.language, 'es'); assert.equal(conUrl.currency, 'EUR'); assert.deepEqual(conUrl.platforms, ['civitatis']);
  const sinUrl = inputActor(['Jaipur']);
  assert.equal('startUrls' in sinUrl, false, 'el input de las demás ciudades es idéntico al anterior');
});

test('C: la ejecución real (cliente falso) manda searchQueries + startUrls para Udaipur y solo searchQueries para Jaipur', async () => {
  const llamadas: any[] = [];
  const previo = process.env.APIFY_API_TOKEN; process.env.APIFY_API_TOKEN = 'token-falso';
  establecerClienteApify(() => ({ actor: () => ({ call: async (input: any) => { llamadas.push(input); return { status: 'SUCCEEDED', id: 'r', defaultDatasetId: 'd' }; } }), dataset: () => ({ listItems: async () => ({ items: [] }) }) }));
  try {
    const u = await buscarActividadesApifyDetallado({ destino: 'Udaipur' });
    await buscarActividadesApifyDetallado({ destino: 'Jaipur' });
    assert.deepEqual(llamadas[0].searchQueries, ['Udaipur']); assert.deepEqual(llamadas[0].startUrls, ['https://www.civitatis.com/es/udaipur/']);
    assert.deepEqual(llamadas[1].searchQueries, ['Jaipur']); assert.equal('startUrls' in llamadas[1], false);
    assert.deepEqual(u.urlsDirectas, ['https://www.civitatis.com/es/udaipur/'], 'queda constancia de la URL enviada');
  } finally { establecerClienteApify(undefined); if (previo === undefined) delete process.env.APIFY_API_TOKEN; else process.env.APIFY_API_TOKEN = previo; }
});

test('C: «no se encontraron actividades» y «no se pudo completar la búsqueda» son estados distintos (nunca un cero mudo)', async () => {
  const vacio = await buscarActividadesDestino({ destino: 'Udaipur', tipos: [] }, async () => ({ items: [], status: 'SUCCEEDED', runId: 'r', datasetId: 'd', consultas: ['Udaipur'], completa: true }));
  assert.equal(vacio.estado, 'sin_resultados'); assert.equal(vacio.motivo, 'proveedor_sin_resultados');
  const incompleta = await buscarActividadesDestino({ destino: 'Udaipur', tipos: [] }, async () => ({ items: [], status: 'RUNNING', runId: 'r', datasetId: 'd', consultas: ['Udaipur'], completa: false, motivoIncompleta: 'tiempo_agotado' }));
  assert.equal(incompleta.estado, 'parcial');
  const fallo = await buscarActividadesDestino({ destino: 'Udaipur', tipos: [] }, async () => { throw new Error('Apify no respondió'); });
  assert.equal(fallo.estado, 'error'); assert.match(fallo.mensaje ?? '', /No se pudo consultar/);
  const items = [{ title: 'Free tour por Udaipur', city: 'Udaipur', url: 'https://www.civitatis.com/es/udaipur/free-tour-udaipur/', platform: 'civitatis' }];
  const ok = await buscarActividadesDestino({ destino: 'Udaipur', tipos: [] }, async () => ({ items, status: 'SUCCEEDED', runId: 'r', datasetId: 'd', consultas: ['Udaipur'], completa: true }));
  assert.equal(ok.estado, 'ok'); assert.equal(ok.actividades.length, 1);
});
