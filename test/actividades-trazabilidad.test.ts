// Trazabilidad de actividades: cada resultado del proveedor se cuenta, se acepta o se descarta con su motivo concreto, y se conserva
// lo necesario para revisarlo después (runId, datasetId, consultas, ejemplos). «No se pudo verificar» nunca se cuenta como «no hay».
import test from 'node:test';
import assert from 'node:assert/strict';
import { actividadesDeTramo } from '../src/services/actividades-multidestino.ts';
import { bloqueActividadesMultidestino } from '../src/services/resultados-estructurados.ts';

const U = (hub: string) => `https://www.civitatis.com/es/${hub}/tour/`;
const act = (title: string, extra: Record<string, unknown> = {}) => ({ title, url: U('cartagena-de-indias'), platform: 'civitatis', ...extra });
const ejecucion = (items: any[]) => ({ items, status: 'SUCCEEDED', runId: 'run-123', datasetId: 'ds-456', completa: true, consultas: ['Cartagena de Indias, Colombia', 'Cartagena de Indias', 'Bogotá'] });

test('Cartagena de Indias: siete resultados sin ubicación comprobable → motivo por motivo, runId, datasetId y consultas conservados', () => {
  const items = [
    act('A', { city: 'Colombia' }), act('B', { city: 'Bolívar' }), act('C', { city: 'Cartagena Colombia' }),
    act('D', { city: 'Cartagena', url: U('cartagena') }), // homónimo: página de Cartagena (España)
    act('E', { url: 'https://www.civitatis.com/es/cartagena-de-indias/' }), // sin actividad en la URL, sin ciudad, título sin mención
    { title: 'F', url: 'https://www.civitatis.com/es/madrid/tour/', city: 'Madrid', platform: 'civitatis' },
    { title: 'G sin url', city: 'Cartagena de Indias', platform: 'civitatis' },
  ];
  const r = actividadesDeTramo({ ciudad: 'Cartagena de Indias, Colombia', ciudadesRuta: ['Bogotá', 'Cartagena de Indias, Colombia'], error: null, ejecucion: ejecucion(items) });
  const o = r.observabilidad;
  assert.equal(o.caso, 'descartadas');
  assert.equal(o.resultadosEjecucion, 7);
  assert.equal(o.aceptadas, 0);
  assert.equal(o.runId, 'run-123');
  assert.equal(o.datasetId, 'ds-456');
  assert.deepEqual(o.consultasEjecucion, ['Cartagena de Indias, Colombia', 'Cartagena de Indias', 'Bogotá']);
  assert.ok(o.camposDelProveedor.includes('title'));
  assert.equal(o.descartes.sinTituloOUrl, 1);
  const c = o.descartes.porCategoria;
  assert.equal(c.homonimoAmbiguo, 1, 'D: etiqueta «Cartagena» con la página de Cartagena (España)');
  assert.equal(c.ubicacionNoVerificable, 1, 'E: sin ciudad, sin coordenadas y sin mención en el título');
  assert.equal(c.ciudadDistinta + c.homonimoAmbiguo + c.ubicacionNoVerificable, o.descartes.porUbicacion);
  assert.ok(o.descartes.porMotivo.ciudad_distinta_sin_coordenadas! >= 4);
  assert.equal(o.descartes.muestra.length, o.descartes.porUbicacion);
  assert.ok(o.descartes.muestra.every((m) => m.motivo && 'conCoordenadas' in m && 'paginaCiudad' in m));
  assert.equal(o.descartes.muestra.find((m) => m.titulo === 'D')!.paginaCiudad, 'cartagena');
  assert.equal(r.estado, 'sin_resultados');
  assert.equal(r.motivo, 'descartadas_por_ubicacion');
  assert.match(r.mensaje!, /devolvió 7 resultados.*ninguno se pudo aceptar/);
  assert.match(r.mensaje!, /homónimo/);
  assert.match(r.mensaje!, /no se ha podido verificar su ubicación, lo que no significa que no existan actividades/i);
});

test('los resultados de otra ciudad de la ruta no cuentan como descarte de esta; las aceptadas se cuentan', () => {
  const items = [act('Bueno', { city: 'Cartagena de Indias' }), { title: 'Monserrate', url: U('bogota'), city: 'Bogotá', platform: 'civitatis' }, { title: 'Otro', url: 'https://x.test/a', city: 'Cartagena de Indias', platform: 'viator' }];
  const r = actividadesDeTramo({ ciudad: 'Cartagena de Indias, Colombia', ciudadesRuta: ['Bogotá', 'Cartagena de Indias, Colombia'], error: null, ejecucion: ejecucion(items) });
  assert.equal(r.observabilidad.aceptadas, 1);
  assert.equal(r.observabilidad.deOtrasCiudadesDeLaRuta, 1);
  assert.equal(r.observabilidad.descartes.porPlataforma, 1);
  assert.equal(r.observabilidad.descartes.porUbicacion, 0);
  assert.equal(r.estado, 'ok');
});

test('el bloque estructurado conserva runId y datasetId para poder recuperar el dataset', () => {
  const r = actividadesDeTramo({ ciudad: 'Cartagena de Indias, Colombia', ciudadesRuta: ['Cartagena de Indias, Colombia'], error: null, ejecucion: ejecucion([act('A', { city: 'Colombia' })]) });
  const b: any = bloqueActividadesMultidestino({ ciudad: 'Cartagena de Indias, Colombia', tipos: [], actividades: [], resultado: r });
  assert.equal(b.diagnostico.proveedor.runId, 'run-123');
  assert.equal(b.diagnostico.proveedor.datasetId, 'ds-456');
  assert.equal(b.diagnostico.motivo, 'descartadas_por_ubicacion');
  assert.equal(b.diagnostico.multidestino.descartes.porCategoria.ciudadDistinta, 1);
});

// Frontend: cuando el proveedor SÍ devolvió resultados y no se pudo verificar su ubicación, la tarjeta no dice «respondió sin opciones».
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { bloqueActividades, agruparBloques } from '../src/services/resultados-estructurados.ts';
const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const raiz = path.resolve(import.meta.dirname, '..');
async function nota(motivo: string | null, mensaje: string | null) {
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  try {
    const p = await b.newPage();
    await p.addInitScript('window.__name = (f) => f;');
    await p.setContent('<div id="r"></div>');
    await p.addScriptTag({ path: path.join(raiz, 'public/render-datos.js') });
    const datos = agruparBloques([bloqueActividades({ destino: 'Cartagena de Indias', tipos: [], estado: 'sin_resultados', motivo, mensaje, actividades: [] })]);
    await p.evaluate((d: any) => (globalThis as any).MogavelDatos.renderizar(d, document.getElementById('r')), datos);
    return (await p.locator('#r .estado-vacio').first().innerText()).replace(/\s+/g, ' ');
  } finally { await b.close(); }
}
test('tarjeta: resultados sin ubicación verificable ≠ «respondió sin opciones»', { skip: !chromium ? 'playwright no disponible' : false }, async () => {
  const sinVerificar = await nota('descartadas_por_ubicacion', 'El proveedor devolvió 7 resultados en total, pero ninguno se pudo aceptar para Cartagena.');
  assert.match(sinVerificar, /verificados.*devolvió resultados.*no se ha podido comprobar.*no significa que no existan/i);
  assert.doesNotMatch(sinVerificar, /respondió sin opciones/);
  const vacio = await nota('proveedor_sin_resultados', 'El proveedor respondió sin actividades para este destino.');
  assert.match(vacio, /respondió sin opciones/);
});
