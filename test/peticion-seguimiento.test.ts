import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { categoriasPedidas, mensajeConDatosViaje, validarDatosViaje } from '../src/services/peticion-seguimiento.ts';
import { categoriasFaltantes, mensajeCompletar, opcionesDeTurno, turnoChat } from '../src/services/chat-contrato.ts';
import { registrarBloque } from '../src/services/resultados-estructurados.ts';

const MENSAJE_REAL = 'Me gusta el itinerario. Quiero que busques vuelos ida y vuelta desde Bogotá y me ofrezcas opciones de hoteles para cada destino. También actividades para cada uno de los destinos';

test('el mensaje real de la prueba móvil pide vuelos, hoteles y actividades; «cambiar el hotel» no pide búsquedas', () => {
  assert.deepEqual(categoriasPedidas(MENSAJE_REAL), ['vuelos', 'hoteles', 'actividades']);
  assert.deepEqual(categoriasPedidas('Quiero cambiar el hotel de Bogotá'), []);
  assert.deepEqual(categoriasPedidas('Quita la actividad de Medellín. Busca hoteles en Cartagena'), ['hoteles']);
  assert.deepEqual(categoriasPedidas('Busca un hotel en Cartagena'), ['hoteles']);
  assert.deepEqual(categoriasPedidas('Gracias, perfecto'), []);
  // El texto que añade la web (selección actual) no cuenta como petición.
  const conContexto = 'Gracias\n\n[Selección actual del viaje en la web; úsala. Si pido cambiar...]\nHotel: X\nActividades: Y, opciones';
  assert.deepEqual(categoriasPedidas(conContexto), []);
});

test('seguimiento: lo pedido y no ejecutado se detecta por los BLOQUES reales, no por el texto del modelo; lo ya ejecutado (aunque vacío o con error) no se repite', () => {
  const vacio = { version: 1, vuelos: [], hoteles: [], actividades: [] } as any;
  const o = { modo: 'complete' as const, busquedaInicial: false, mensajeUsuario: MENSAJE_REAL };
  assert.deepEqual(categoriasFaltantes(vacio, o), ['vuelos', 'hoteles', 'actividades']);
  const solo = { ...vacio, hoteles: [{ estado: 'ok' }], actividades: [{ estado: 'sin_resultados' }], vuelos: [{ estado: 'error_parametros' }] };
  assert.deepEqual(categoriasFaltantes(solo, o), [], 'un error o un vacío cuentan como ejecutados: no se disfrazan ni se reintentan');
  assert.deepEqual(categoriasFaltantes(vacio, { ...o, modo: 'hotels' as const }), [], 'los modos exclusivos no cambian');
  assert.deepEqual(categoriasFaltantes(vacio, { ...o, busquedaInicial: true }), [], 'la búsqueda inicial sigue su propia regla');
});

test('turnoChat: si el modelo omite vuelos y actividades pedidos, se completa UNA vez con la instrucción del origen del viaje; el resultado se suma', async () => {
  const mensajes: string[] = [];
  const r = await turnoChat(undefined, async () => {
    registrarBloque({ estado: 'ok', tipo: 'hoteles', opciones: [] } as any);
    return { finalOutput: 'Aquí tienes hoteles.' };
  }, opcionesDeTurno({}, 'complete', null, async (m) => {
    mensajes.push(m);
    registrarBloque({ estado: 'ok', tipo: 'vuelos', opciones: [] } as any);
    registrarBloque({ estado: 'ok', tipo: 'actividades', opciones: [] } as any);
    return { finalOutput: 'Vuelos y actividades.' };
  }, MENSAJE_REAL));
  assert.equal(mensajes.length, 1);
  assert.match(mensajes[0]!, /Completar petición del usuario/);
  assert.match(mensajes[0]!, /ORIGEN DEL VIAJE.*nunca la primera ciudad/);
  assert.match(mensajes[0]!, /buscar_recursos_multidestino con incluir \["actividades"\]/);
  assert.equal(r.status, 200);
  if (r.status === 200) {
    assert.deepEqual(r.body.completadas, ['vuelos', 'actividades']);
    assert.equal(r.body.resultados.vuelos.length, 1);
    assert.equal(r.body.resultados.hoteles.length, 1);
    assert.equal(r.body.aviso, undefined);
  }
});

test('turnoChat: si tras completar sigue sin ejecutarse, la respuesta lo DICE (aviso) y no hay resultados inventados; un fallo del segundo paso también se comunica', async () => {
  const r = await turnoChat(undefined, async () => ({ finalOutput: 'Hecho, ya he buscado los vuelos.' }),
    opcionesDeTurno({}, 'complete', null, async () => ({ finalOutput: '' }), 'Busca vuelos desde Barcelona'));
  assert.equal(r.status, 200);
  if (r.status === 200) {
    assert.equal(r.body.resultados.vuelos.length, 0);
    assert.match(r.body.aviso ?? '', /No se ha ejecutado la búsqueda de vuelos/);
  }
  const f = await turnoChat(undefined, async () => ({ finalOutput: 'ok' }),
    opcionesDeTurno({}, 'complete', null, async () => { throw new Error('boom'); }, 'Busca actividades en Cartagena'));
  if (f.status === 200) assert.match(f.body.aviso ?? '', /No se pudo completar la búsqueda de actividades/);
});

test('datos del viaje: se validan y el mensaje fija el origen (Barcelona) aunque el usuario diga «desde Bogotá»', () => {
  assert.deepEqual(validarDatosViaje(undefined), { ok: true, datos: null });
  assert.equal(validarDatosViaje('x').ok, false);
  const v = validarDatosViaje({ origen: 'Barcelona [x]\n', ida: '2027-03-10', vuelta: 'mañana', viajeros: '2 personas' });
  assert.ok(v.ok && v.datos);
  if (v.ok && v.datos) {
    assert.deepEqual(v.datos, { origen: 'Barcelona x', ida: '2027-03-10', vuelta: '', viajeros: '2' });
    const m = mensajeConDatosViaje(MENSAJE_REAL, v.datos);
    assert.match(m, /origen del viaje Barcelona x; ida 2027-03-10; 2 viajeros/);
    assert.match(m, /«vuelos desde <ciudad>».*volar HACIA ella/);
  }
  assert.equal(mensajeConDatosViaje('hola', null), 'hola');
  assert.match(mensajeCompletar(['vuelos'], true), /ORIGEN DEL VIAJE/);
});

test('las instrucciones del agente cubren la petición compuesta y el origen (texto; el modelo real NO se ejecuta aquí)', () => {
  const src = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  assert.match(src, /Petición COMPUESTA/);
  assert.match(src, /nunca uses la primera ciudad como origen/);
  assert.match(src, /aunque el formulario inicial no los\s+marcara/);
});
