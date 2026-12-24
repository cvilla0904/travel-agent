/**
 * Cobertura de una ejecución SUCCEEDED según el log del actor (parada anticipada), con clientes falsos: sin red ni créditos.
 * El actor puede terminar con SUCCEEDED y aun así cortar la recogida («Stopped early to stay within the run time limit…»).
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { buscarActividadesApify, buscarActividadesApifyDetallado, clasificarLog, ESPERA_MAX_LOG_MS, establecerClienteApify } from '../src/services/apify.ts';
import { buscarActividadesDestino } from '../src/services/actividades-busqueda.ts';
import { buscarRecursosMultidestino } from '../src/services/recursos-multidestino.ts';
import { conColectorResultados } from '../src/services/resultados-estructurados.ts';

const AVISO = 'Stopped early to stay within the run time limit; whatever was collected is in the dataset (it may be empty). Raise the run timeout for a bigger run.';
const LOG_NORMAL = '2027-01-01 INFO  Actor started\n2027-01-01 INFO  Collected 2 activities\n2027-01-01 INFO  Actor finished';
const civ = (ciudad: string, titulo: string) => ({ title: titulo, city: ciudad, url: `https://www.civitatis.com/es/${ciudad.toLowerCase()}/${encodeURIComponent(titulo)}/`, platform: 'civitatis', price: 25, currency: 'EUR', rating: 4.5 });
const ITEMS = [civ('Udaipur', 'Paseo en barca'), civ('Udaipur', 'Visita al Palacio')];

type Log = { tipo: 'texto'; valor: string | undefined } | { tipo: 'error' } | { tipo: 'sin_metodo' } | { tipo: 'cuelga' };
function cliente(opts: { status?: string; items?: any[]; log?: Log }) {
  const traza = { llamadasActor: 0, consultasLog: 0, abortos: 0 };
  const log = opts.log ?? { tipo: 'texto', valor: LOG_NORMAL };
  const real = {
    actor: () => ({ call: async () => { traza.llamadasActor++; return { id: 'run1', status: opts.status ?? 'SUCCEEDED', defaultDatasetId: 'd1' }; } }),
    dataset: () => ({ listItems: async () => ({ items: opts.items ?? ITEMS }) }),
    run: () => ({
      abort: async () => { traza.abortos++; },
      waitForFinish: async () => ({ status: opts.status ?? 'SUCCEEDED' }),
      ...(log.tipo === 'sin_metodo' ? {} : {
        log: () => ({
          get: async () => {
            traza.consultasLog++;
            if (log.tipo === 'error') throw new Error('log no disponible');
            if (log.tipo === 'cuelga') return new Promise<string>(() => {});
            return log.valor;
          },
        }),
      }),
    }),
  };
  return { real, traza };
}

async function conCliente<T>(c: ReturnType<typeof cliente>, f: () => Promise<T>): Promise<T> {
  const token = process.env.APIFY_API_TOKEN; process.env.APIFY_API_TOKEN = 'token-de-prueba-no-real';
  const info = console.info, aviso = console.warn; console.info = () => {}; console.warn = () => {};
  establecerClienteApify(() => c.real);
  try { return await f(); } finally {
    console.info = info; console.warn = aviso; establecerClienteApify(undefined);
    if (token === undefined) delete process.env.APIFY_API_TOKEN; else process.env.APIFY_API_TOKEN = token;
  }
}
const buscarReal = (p: { destino: string }) => buscarActividadesApifyDetallado(p);

test('clasificarLog: aviso literal (sin distinguir mayúsculas), sin aviso, y todo lo ilegible o vacío es no_verificable', () => {
  assert.equal(clasificarLog(AVISO), 'aviso_parada_anticipada');
  assert.equal(clasificarLog(`${LOG_NORMAL}\n${AVISO.toUpperCase()}`), 'aviso_parada_anticipada');
  assert.equal(clasificarLog(LOG_NORMAL), 'sin_aviso');
  for (const raro of [undefined, null, '', '   \n', 42, {}, []]) assert.equal(clasificarLog(raro), 'no_verificable', String(raro));
});

test('A. SUCCEEDED con aviso de parada anticipada: no es completa, se conservan los resultados y se informa del motivo', async () => {
  const c = cliente({ log: { tipo: 'texto', valor: `${LOG_NORMAL}\n${AVISO}` } });
  const e = await conCliente(c, () => buscarActividadesApifyDetallado({ destino: 'Udaipur' }));
  assert.equal(e.status, 'SUCCEEDED', 'el estado técnico no se falsea');
  assert.equal(e.completa, false);
  assert.equal(e.motivoIncompleta, 'parada_anticipada_proveedor');
  assert.equal(e.coberturaLog, 'aviso_parada_anticipada');
  assert.equal(e.items.length, 2, 'los resultados obtenidos se conservan');
  assert.equal(c.traza.consultasLog, 1);
});

test('B. SUCCEEDED con log legible y sin aviso: completa, sin afirmar nada más', async () => {
  const c = cliente({});
  const e = await conCliente(c, () => buscarActividadesApifyDetallado({ destino: 'Udaipur' }));
  assert.equal(e.completa, true); assert.equal(e.coberturaLog, 'sin_aviso'); assert.equal(e.motivoIncompleta, undefined); assert.equal(e.items.length, 2);
});

test('C. SUCCEEDED con log undefined / vacío / método ausente / error / sin respuesta: no_verificable, sin perder resultados ni fallar', async () => {
  const casos: Array<[string, Log]> = [['undefined', { tipo: 'texto', valor: undefined }], ['vacío', { tipo: 'texto', valor: '' }], ['sin método log()', { tipo: 'sin_metodo' }], ['error al consultar', { tipo: 'error' }]];
  for (const [nombre, log] of casos) {
    const c = cliente({ log });
    const e = await conCliente(c, () => buscarActividadesApifyDetallado({ destino: 'Udaipur' }));
    assert.equal(e.coberturaLog, 'no_verificable', nombre);
    assert.equal(e.completa, true, `${nombre}: no se interpreta como parada anticipada`);
    assert.equal(e.motivoIncompleta, undefined, nombre);
    assert.equal(e.items.length, 2, `${nombre}: los resultados se conservan`);
  }
});

test('C. si la consulta del log no responde, se abandona a los 5 s sin bloquear la búsqueda', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const c = cliente({ log: { tipo: 'cuelga' } });
    const promesa = conCliente(c, () => buscarActividadesApifyDetallado({ destino: 'Udaipur' }));
    for (let i = 0; i < 20; i++) { await new Promise<void>((r) => setImmediate(r)); mock.timers.tick(ESPERA_MAX_LOG_MS); }
    const e = await promesa;
    assert.equal(e.coberturaLog, 'no_verificable'); assert.equal(e.items.length, 2); assert.equal(e.completa, true);
  } finally { mock.timers.reset(); }
});

test('el log NO se consulta si la ejecución no terminó con SUCCEEDED', async () => {
  for (const status of ['FAILED', 'ABORTED', 'TIMED-OUT']) {
    const c = cliente({ status, log: { tipo: 'texto', valor: AVISO } });
    const e = await conCliente(c, () => buscarActividadesApifyDetallado({ destino: 'Udaipur' }));
    assert.equal(c.traza.consultasLog, 0, status);
    assert.equal(e.coberturaLog, undefined, status);
    assert.equal(e.completa, false, status); assert.equal(e.motivoIncompleta, 'estado_final_no_exitoso', status); assert.equal(e.items.length, 2, status);
  }
});

test('una sola consulta de log por ejecución, y una sola ejecución del actor', async () => {
  const c = cliente({});
  await conCliente(c, () => buscarActividadesApifyDetallado({ destino: 'Udaipur' }));
  assert.equal(c.traza.llamadasActor, 1); assert.equal(c.traza.consultasLog, 1); assert.equal(c.traza.abortos, 0);
});

test('A → un destino: estado parcial con las actividades válidas conservadas y el motivo en el mensaje, el bloque y el diagnóstico', async () => {
  const c = cliente({ log: { tipo: 'texto', valor: AVISO } });
  const { salida, r } = await conCliente(c, async () => {
    const r = await conColectorResultados(() => buscarActividadesDestino({ destino: 'Udaipur', tipos: [] }, buscarReal));
    return { salida: r.ok ? r.valor : null, r };
  });
  assert.ok(salida);
  assert.equal(salida.estado, 'parcial'); assert.equal(salida.actividades.length, 2);
  assert.match(String(salida.mensaje), /detuvo anticipadamente la recogida/); assert.match(String(salida.mensaje), /pueden existir más actividades/);
  assert.equal(salida.proveedor.completa, false); assert.equal(salida.proveedor.coberturaLog, 'aviso_parada_anticipada'); assert.equal(salida.proveedor.motivoIncompleta, 'parada_anticipada_proveedor'); assert.equal(salida.proveedor.status, 'SUCCEEDED');
  const bloque: any = r.resultados.actividades[0];
  assert.equal(bloque.estado, 'parcial'); assert.equal(bloque.completo, false); assert.equal(bloque.opciones.length, 2);
  assert.ok(bloque.avisos.some((a: string) => /detuvo anticipadamente/.test(a)));
  assert.equal(bloque.diagnostico.proveedor.coberturaLog, 'aviso_parada_anticipada');
});

test('A sin actividades válidas: parcial (no «sin resultados») y sin decir que no existan', async () => {
  const c = cliente({ items: [], log: { tipo: 'texto', valor: AVISO } });
  const salida = await conCliente(c, () => buscarActividadesDestino({ destino: 'Udaipur', tipos: [] }, buscarReal));
  assert.equal(salida.estado, 'parcial'); assert.equal(salida.actividades.length, 0);
  assert.match(String(salida.mensaje), /detuvo anticipadamente/); assert.match(String(salida.mensaje), /pueden existir actividades/);
});

test('B y C → un destino: resultados conservados, estado ok y sin afirmar catálogo agotado; C deja constancia en el diagnóstico', async () => {
  for (const [log, esperada] of [[{ tipo: 'texto', valor: LOG_NORMAL }, 'sin_aviso'], [{ tipo: 'texto', valor: undefined }, 'no_verificable'], [{ tipo: 'error' }, 'no_verificable']] as Array<[Log, string]>) {
    const c = cliente({ log });
    const { salida, r } = await conCliente(c, async () => {
      const r = await conColectorResultados(() => buscarActividadesDestino({ destino: 'Udaipur', tipos: [] }, buscarReal));
      return { salida: r.ok ? r.valor : null, r };
    });
    assert.ok(salida);
    assert.equal(salida.estado, 'ok'); assert.equal(salida.actividades.length, 2); assert.equal(salida.mensaje, null);
    assert.equal(salida.proveedor.coberturaLog, esperada); assert.equal(salida.proveedor.completa, true);
    const bloque: any = r.resultados.actividades[0];
    assert.equal(bloque.diagnostico.proveedor.coberturaLog, esperada);
    assert.ok(!bloque.avisos.some((a: string) => /todas|agotad|completo|completa/i.test(a)), 'no se afirma que el catálogo esté completo');
  }
});

test('A → multidestino: el tramo queda parcial con sus actividades y el motivo; la cobertura viaja en el bloque y la observabilidad', async () => {
  const c = cliente({ items: [civ('Udaipur', 'Paseo en barca'), civ('Udaipur', 'Visita al Palacio')], log: { tipo: 'texto', valor: AVISO } });
  const pedido = { rutaId: 'cob-1', ruta: { pais: 'India', duracionDias: 2, ruta: [{ orden: 1, ciudad: 'Udaipur', dias: 2, diaInicio: 1, diaFin: 2 }] }, fechaIda: '2027-02-15', fechaVuelta: '2027-02-17', adultos: 2, tipos: [] as string[], incluir: ['actividades' as const] };
  const r = await conCliente(c, () => conColectorResultados(() => buscarRecursosMultidestino(pedido as any, { buscarActividadesCiudad: (ciudad: string) => buscarActividadesApifyDetallado({ destino: ciudad }) } as any)));
  assert.equal(r.ok, true);
  const bloque: any = r.resultados.actividades.find((b: any) => b.tramo?.ciudad === 'Udaipur');
  assert.ok(bloque);
  assert.equal(bloque.estado, 'parcial'); assert.equal(bloque.completo, false); assert.equal(bloque.opciones.length, 2);
  assert.ok(bloque.avisos.some((a: string) => /detuvo anticipadamente/.test(a)));
  assert.equal(bloque.diagnostico.proveedor.coberturaLog, 'aviso_parada_anticipada');
  assert.equal(bloque.diagnostico.multidestino.coberturaLog, 'aviso_parada_anticipada'); assert.equal(bloque.diagnostico.multidestino.caso, 'incompleta');
});

test('ruta antigua buscarActividadesApify: parada anticipada sin resultados no se presenta como «sigue buscando»', async () => {
  const c = cliente({ items: [], log: { tipo: 'texto', valor: AVISO } });
  await assert.rejects(() => conCliente(c, () => buscarActividadesApify({ destino: 'Udaipur' })), /detuvo anticipadamente la recogida/);
  const c2 = cliente({ items: ITEMS, log: { tipo: 'texto', valor: AVISO } });
  const items = await conCliente(c2, () => buscarActividadesApify({ destino: 'Udaipur' }));
  assert.equal(items.length, 2, 'con resultados se devuelven');
});
