import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// public/estado-busqueda.js es un script clásico: se evalúa en un contexto aislado con un almacén inyectado.
const codigo = fs.readFileSync(new URL('../public/estado-busqueda.js', import.meta.url), 'utf8');
function cargar() {
  const ctx: any = { window: undefined };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx);
  return ctx.MogavelEstado;
}
function almacenMemoria() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, _m: m };
}
const DATOS = { sessionId: 'sesion-1', mensaje: 'Quiero viajar de Madrid a Roma', modo: 'complete', formulario: { origen: 'Madrid', destino: 'Roma' } };

test('estado: iniciar guarda la búsqueda como pendiente con sessionId, mensaje y formulario', () => {
  const a = almacenMemoria(); const E = cargar().crear(a);
  assert.equal(E.iniciar(DATOS), true);
  const s = E.leer();
  assert.equal(s.estado, 'pendiente');
  assert.equal(s.sessionId, 'sesion-1');
  assert.equal(s.mensaje, DATOS.mensaje);
  assert.deepEqual(JSON.parse(JSON.stringify(s.formulario)), DATOS.formulario); // JSON: evita comparar prototipos de otro contexto vm
  assert.equal(s.respuestas.length, 0);
});

test('estado: iniciar rechaza datos incompletos y no guarda nada', () => {
  const a = almacenMemoria(); const E = cargar().crear(a);
  assert.equal(E.iniciar({ ...DATOS, sessionId: '' }), false);
  assert.equal(E.iniciar({ ...DATOS, mensaje: '' }), false);
  assert.equal(E.iniciar(null), false);
  assert.equal(E.leer(), null);
});

test('estado: pendiente → en_curso → completa conserva las respuestas y el sessionId', () => {
  const a = almacenMemoria(); const E = cargar().crear(a);
  E.iniciar(DATOS);
  assert.equal(E.marcarEnCurso(), true);
  assert.equal(E.leer().estado, 'en_curso');
  E.agregarRespuesta('### Vuelos\n...');
  E.agregarRespuesta('### Presupuesto\n...');
  const s = E.leer();
  assert.equal(s.estado, 'completa');
  assert.equal(s.respuestas.length, 2);
  assert.equal(s.sessionId, 'sesion-1');
});

test('estado: un error sin respuestas queda como error; con respuestas previas no pierde la búsqueda', () => {
  const a = almacenMemoria(); const E = cargar().crear(a);
  E.iniciar(DATOS); E.marcarError('boom');
  assert.equal(E.leer().estado, 'error');
  assert.equal(E.leer().error, 'boom');
  E.iniciar(DATOS); E.agregarRespuesta('x'); E.marcarError('fallo posterior');
  assert.equal(E.leer().estado, 'completa');
  assert.equal(E.leer().respuestas.length, 1);
});

test('estado: JSON corrupto o versión distinta se ignora', () => {
  const a = almacenMemoria(); const E = cargar().crear(a);
  a.setItem(E.CLAVE, '{no es json');
  assert.equal(E.leer(), null);
  a.setItem(E.CLAVE, JSON.stringify({ v: 2, sessionId: 'x', respuestas: [] }));
  assert.equal(E.leer(), null);
});

test('estado: almacenamiento que lanza o que no persiste => iniciar devuelve false (la portada usa el flujo antiguo)', () => {
  const E1 = cargar().crear({ getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); }, removeItem: () => {} });
  assert.equal(E1.iniciar(DATOS), false);
  const E2 = cargar().crear({ getItem: () => null, setItem: () => {}, removeItem: () => {} });
  assert.equal(E2.iniciar(DATOS), false);
  const E3 = cargar().crear(null);
  assert.equal(E3.iniciar(DATOS), false);
  assert.equal(E3.leer(), null);
});

test('estado: se limita el histórico de respuestas y limpiar borra la búsqueda', () => {
  const a = almacenMemoria(); const E = cargar().crear(a);
  E.iniciar(DATOS);
  for (let i = 0; i < 40; i++) E.agregarRespuesta('r' + i);
  assert.equal(E.leer().respuestas.length, 30);
  assert.equal(E.leer().respuestas.at(-1), 'r39');
  E.limpiar();
  assert.equal(E.leer(), null);
});

const J = (x: any) => JSON.parse(JSON.stringify(x));

test('estado: los mensajes se guardan en orden cronológico (respuesta, propuesta, petición, respuesta) y conservan el sessionId', () => {
  const E = cargar().crear(almacenMemoria());
  E.iniciar(DATOS);
  E.agregarRespuesta('R1');
  const items = [{ kind: 'hotel', type: 'Hotel', name: 'Hotel A', price: null }];
  assert.deepEqual(J(E.registrarPropuesta(items)), { ok: true, nueva: true });
  E.agregarMensajeUsuario('  Cambia el hotel  ');
  E.agregarRespuesta('R2');
  const s = E.leer();
  assert.deepEqual(J(s.mensajes.map((m: any) => m.tipo)), ['agente', 'propuesta', 'usuario', 'agente']);
  assert.equal(s.mensajes[2].texto, 'Cambia el hotel');
  assert.equal(s.sessionId, 'sesion-1');
  assert.deepEqual(J(s.respuestas), ['R1', 'R2']);
});

test('estado: registrarPropuesta no duplica una propuesta idéntica y añade una nueva si cambia la selección', () => {
  const E = cargar().crear(almacenMemoria());
  E.iniciar(DATOS); E.agregarRespuesta('R1');
  const a = [{ kind: 'flight', type: 'Vuelo', name: 'Alfa', price: null }];
  const b = a.concat([{ kind: 'hotel', type: 'Hotel', name: 'Uno', price: null }]);
  assert.equal(E.registrarPropuesta(a).nueva, true);
  assert.equal(E.registrarPropuesta(a).nueva, false);
  assert.equal(E.registrarPropuesta(b).nueva, true);
  assert.equal(E.leer().mensajes.filter((m: any) => m.tipo === 'propuesta').length, 2);
  assert.equal(E.registrarPropuesta('no es lista').ok, false);
});

test('estado: sin búsqueda activa no se guardan mensajes; un mensaje vacío se ignora; un estado antiguo sin `mensajes` se reconstruye', () => {
  const alm = almacenMemoria(); const E = cargar().crear(alm);
  assert.equal(E.agregarMensajeUsuario('hola'), false);
  assert.equal(E.registrarPropuesta([]).ok, false);
  E.iniciar(DATOS);
  assert.equal(E.agregarMensajeUsuario('   '), false);
  // Formato anterior (Fase 1): sin `mensajes`.
  alm.setItem('mogavel:search:v1', JSON.stringify({ v: 1, sessionId: 'x', mensaje: 'm', formulario: {}, modo: 'complete', estado: 'completa', error: null, respuestas: ['A', 'B'], creada: 1 }));
  const s = E.leer();
  assert.deepEqual(J(s.mensajes.map((m: any) => [m.tipo, m.texto])), [['agente', 'A'], ['agente', 'B']]);
});

test('fusionarBloques: sin tramos la respuesta sustituye; con tramos solo se sustituye el tramo y se conserva el resto, ordenado', () => {
  const E = cargar();
  const b = (id: string, orden: number, extra: Record<string, unknown> = {}) => ({ tipo: 'actividades', tramo: { id, rutaId: 'r', orden, ciudad: 'C' + orden }, opciones: [], ...extra });
  const previos = [b('r:1', 1, { marca: 'a' }), b('r:2', 2, { marca: 'b' }), b('r:3', 3, { marca: 'c' })];
  const nuevos = [b('r:3', 3, { marca: 'nuevo' })];
  const f = E.fusionarBloques(previos, nuevos);
  assert.deepEqual(JSON.parse(JSON.stringify(f.map((x: any) => x.marca))), ['a', 'b', 'nuevo']);
  // Sin tramos: sustituye.
  assert.deepEqual(E.fusionarBloques(previos, [{ tipo: 'actividades', opciones: [] }]).length, 1);
  // Otra ruta: se descartan los de la anterior.
  const otraRuta = E.fusionarBloques(previos, [{ ...b('z:1', 1), tramo: { id: 'z:1', rutaId: 'z', orden: 1, ciudad: 'X' } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(otraRuta.map((x: any) => x.tramo.id))), ['z:1']);
});

test('agregarRespuesta: los bloques de otro tramo se suman a los guardados; un bloque sin tramo sigue sustituyendo; el tramo activo y los revisados se guardan', () => {
  const E = cargar().crear(almacenMemoria());
  E.iniciar(DATOS);
  const act = (id: string, orden: number, m: string) => ({ tipo: 'actividades', tramo: { id, rutaId: 'r', orden, ciudad: 'C' + orden }, opciones: [{ id: m }] });
  E.agregarRespuesta('uno', { version: 1, vuelos: [], hoteles: [], actividades: [act('r:1', 1, 'a'), act('r:2', 2, 'b')] });
  E.agregarRespuesta('dos', { version: 1, vuelos: [], hoteles: [], actividades: [act('r:2', 2, 'nuevo')] });
  const u = E.leer().ultimos;
  assert.deepEqual(JSON.parse(JSON.stringify(u.actividades.map((b: any) => b.opciones[0].id))), ['a', 'nuevo']);
  E.agregarRespuesta('tres', { version: 1, vuelos: [], hoteles: [], actividades: [{ tipo: 'actividades', opciones: [{ id: 'sin-tramo' }] }] });
  assert.deepEqual(JSON.parse(JSON.stringify(E.leer().ultimos.actividades.map((b: any) => b.opciones[0].id))), ['sin-tramo']);
  E.fijarTramoActivo('r:2');
  const d = E.leer();
  assert.equal(d.tramoActivo, 'r:2');
  assert.deepEqual(JSON.parse(JSON.stringify(d.revisadas)), { 'r:2': true });
});
