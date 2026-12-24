// Rutas de 4 a 12 paradas: las búsquedas ya no van una detrás de otra y nunca se supera el tiempo de la función.
// Proveedores SIMULADOS con latencia (escala 1:1000 respecto a los tiempos reales: 90 s de hotel = 90 ms): sin OpenAI ni Apify.
// Ojo: estos tiempos miden el REPARTO de trabajo de Mogavel; la duración real de cada ejecución de Apify no se conoce sin medirla.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarRecursosMultidestino, CONCURRENCIA_BUSQUEDAS, type RutaGuardada } from '../src/services/recursos-multidestino.ts';
import { conColectorResultados } from '../src/services/resultados-estructurados.ts';
import { clienteHoteles, civ } from './utils/ruta-colombia.ts';
import { sumarDias } from '../src/services/tramos-ruta.ts';

console.info = () => {};
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CIUDADES = ['Bogotá', 'Medellín', 'Cartagena de Indias', 'Barranquilla', 'Santa Marta', 'Cali', 'Eje Cafetero', 'Villa de Leyva', 'San Andrés', 'Leticia', 'Popayán', 'Bucaramanga'];

function ruta(ciudades: string[]): RutaGuardada {
  let d = 1;
  return { pais: 'Colombia', duracionDias: ciudades.length, ruta: ciudades.map((ciudad, i) => { const p = { orden: i + 1, ciudad, dias: 1, diaInicio: d, diaFin: d }; d += 1; return p; }) };
}
function pedido(r: RutaGuardada, extra: Record<string, unknown> = {}) {
  return { rutaId: 'r-largo', ruta: r, fechaIda: '2027-03-10', fechaVuelta: sumarDias('2027-03-10', r.duracionDias), adultos: 2, tipos: [] as string[], ...extra };
}

/** Proveedores con latencia que cuentan las búsquedas simultáneas (hoteles + actividades a la vez). */
function proveedores(hotelMs: number, actMs: number) {
  const base = clienteHoteles();
  let vivas = 0, pico = 0, total = 0;
  const entrar = async (ms: number) => { vivas++; total++; pico = Math.max(pico, vivas); try { await dormir(ms); } finally { vivas--; } };
  const crear = base.deps.apify.crearCliente;
  const deps = {
    hoteles: { apify: { ...base.deps.apify, crearCliente: () => { const c: any = crear(); return { ...c, actor: () => ({ call: async (i: any) => { await entrar(hotelMs); return c.actor().call(i); } }) }; } } },
    buscarActividadesCiudad: async (ciudad: string) => { await entrar(actMs); return { items: [civ(`Tour ${ciudad}`, ciudad)], status: 'SUCCEEDED', runId: `run-${ciudad}`, completa: true }; },
  };
  return { deps, get pico() { return pico; }, get total() { return total; } };
}

for (const n of [4, 7, 12]) {
  test(`${n} ciudades: hoteles y actividades de TODAS, repartidos de a ${CONCURRENCIA_BUSQUEDAS}, sin dejar nada pendiente`, async () => {
    const H = 60, A = 30;
    const pv = proveedores(H, A);
    const t0 = Date.now();
    const r = await conColectorResultados(() => buscarRecursosMultidestino(pedido(ruta(CIUDADES.slice(0, n))), { ...pv.deps }));
    const ms = Date.now() - t0;
    assert.ok(r.ok);
    const v = r.valor;
    assert.equal(v.ciudades.length, n);
    assert.equal(pv.total, 2 * n, 'una búsqueda de hoteles y una de actividades por ciudad');
    assert.ok(pv.pico <= CONCURRENCIA_BUSQUEDAS, `pico de ${pv.pico} simultáneas (tope ${CONCURRENCIA_BUSQUEDAS})`);
    assert.ok(pv.pico >= Math.min(CONCURRENCIA_BUSQUEDAS, 2 * n), 'se aprovecha el paralelismo');
    assert.ok(!v.avisos?.some((a: string) => /no se han lanzado/.test(a)), 'nada pendiente por tiempo');
    // Hasta ahora: n hoteles uno tras otro + las actividades en tandas de 4 (cálculo, no medición).
    const antiguo = n * H + Math.ceil(n / 4) * A;
    const nuevo = Math.ceil((n * H + n * A) / CONCURRENCIA_BUSQUEDAS);
    console.log(`[rendimiento simulado] ${n} ciudades: antes ≈ ${antiguo} ms · ahora ≈ ${nuevo} ms (medido: ${ms} ms)`);
    if (n >= 7) assert.ok(ms < antiguo, `más rápido que en secuencia (${ms} ms frente a ≈${antiguo} ms)`);
    // Cada tramo conserva SUS resultados y orden.
    assert.deepEqual(v.ciudades.map((c: any) => c.ciudad), CIUDADES.slice(0, n));
    assert.ok(v.ciudades.every((c: any) => c.actividades.length === 1 && c.actividades[0].nombre.includes(c.ciudad)));
    assert.equal(r.resultados.hoteles.length, n);
    assert.deepEqual(r.resultados.hoteles.map((b: any) => b.tramo.orden), Array.from({ length: n }, (_, i) => i + 1), 'bloques en el orden de la ruta aunque las búsquedas terminen en otro');
    assert.equal(r.resultados.actividades.length, n);
  });
}

test('12 ciudades con búsquedas lentas: lo que no puede EMPEZAR a tiempo queda como pendiente, sin error y sin perder lo hecho', async () => {
  const pv = proveedores(60, 30);
  // Límite de inicio 100 ms (equivale a los 100 s reales): con 24 búsquedas de 60/30 ms a 4 a la vez no caben todas.
  const r = await conColectorResultados(() => buscarRecursosMultidestino(pedido(ruta(CIUDADES)), { ...pv.deps, inicioMaximoMs: 100 }));
  assert.ok(r.ok, 'no hay excepción por tiempo');
  const v = r.valor;
  assert.ok(pv.total < 24 && pv.total > 0, `se lanzaron ${pv.total} de 24`);
  const aviso = String(v.avisos?.join(' '));
  assert.match(aviso, /no se han lanzado[\s\S]*No es un fallo/);
  assert.match(aviso, /solo ellas/);
  // Se completan las PRIMERAS ciudades (alojamiento + actividades) y quedan pendientes las últimas, nunca «las actividades de todas».
  const completas = v.ciudades.filter((c: any) => c.errores.alojamientos === null && !(c.observabilidadActividades as any)?.caso?.startsWith('no_ejecutada'));
  const pend = v.ciudades.filter((c: any) => (c.diagnosticoErrorAlojamientos as any)?.codigoError === 'pendiente_por_tiempo');
  assert.ok(completas.length >= 1 && pend.length >= 1 && completas.length + pend.length >= 8, `completas ${completas.length}, pendientes ${pend.length}`);
  const ordenes = (l: any[]) => l.map((c) => c.tramo.orden);
  assert.ok(Math.max(...ordenes(completas)) < Math.min(...ordenes(pend)), 'las completas son las primeras de la ruta');
  assert.equal(v.ciudades[0].errores.alojamientos, null, 'la primera ciudad siempre se busca');
  // Lo pendiente es «no ejecutada» (el chat lo ofrece), no «sin actividades» ni «error».
  const noEjecutada = r.resultados.actividades.filter((b: any) => (b.diagnostico as any)?.casoObservado === 'no_ejecutada' || /no se ha ejecutado todavía/.test(JSON.stringify(b)));
  assert.ok(noEjecutada.length >= 1);
  assert.ok(r.resultados.actividades.every((b: any) => b.estado !== 'error_proveedor'));
});

test('pedir de nuevo solo las pendientes las completa (soloCiudades) sin repetir las ya hechas', async () => {
  const pv = proveedores(5, 5);
  const r = await buscarRecursosMultidestino(pedido(ruta(CIUDADES.slice(0, 7)), { soloCiudades: ['Cali', 'Eje Cafetero'] }), { ...pv.deps });
  assert.deepEqual(r.ciudades.map((c: any) => c.ciudad), ['Cali', 'Eje Cafetero']);
  assert.equal(pv.total, 4);
});

test('ruta circular (Bogotá al principio y al final): cada aparición es un tramo propio con sus fechas, y se puede pedir una por su orden', async () => {
  const circular: RutaGuardada = { pais: 'Colombia', duracionDias: 6, ruta: [
    { orden: 1, ciudad: 'Bogotá', dias: 1 }, { orden: 2, ciudad: 'Medellín', dias: 2 }, { orden: 3, ciudad: 'Cartagena de Indias', dias: 2 }, { orden: 4, ciudad: 'Bogotá', dias: 1 },
  ] };
  const pv = proveedores(1, 1);
  const todas = await conColectorResultados(() => buscarRecursosMultidestino(pedido(circular), { ...pv.deps }));
  assert.ok(todas.ok);
  const ids = todas.valor.ciudades.map((c: any) => c.tramo.id);
  assert.deepEqual(ids, ['r-largo:1', 'r-largo:2', 'r-largo:3', 'r-largo:4']);
  const [b1, , , b4] = todas.valor.ciudades as any[];
  assert.equal(b1.ciudad, 'Bogotá'); assert.equal(b4.ciudad, 'Bogotá');
  assert.notEqual(b1.fechaEntrada, b4.fechaEntrada, 'dos tramos de Bogotá con fechas distintas');
  assert.equal(todas.resultados.hoteles.length, 4, 'un bloque de hoteles por tramo, también para la ciudad repetida');
  // Pedir SOLO la segunda Bogotá por su orden.
  const pv2 = proveedores(1, 1);
  const solo = await buscarRecursosMultidestino(pedido(circular, { soloOrdenes: [4] }), { ...pv2.deps });
  assert.deepEqual(solo.ciudades.map((c: any) => c.tramo.id), ['r-largo:4']);
  // Por nombre es ambiguo y lo dice, en vez de adivinar.
  const ambigua = await buscarRecursosMultidestino(pedido(circular, { soloCiudades: ['Bogotá'] }), { ...proveedores(1, 1).deps });
  assert.equal(ambigua.ciudades.length, 0);
  assert.match(String(ambigua.avisos?.join(' ')), /varias paradas[\s\S]*nº 1, nº 4[\s\S]*número de orden/);
});
