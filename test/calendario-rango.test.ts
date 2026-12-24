// Lógica pura del calendario de rango (public/calendario-rango.js): selección de ida y vuelta, validación y «Solo ida».
// Sin DOM, sin red, sin proveedores. La interfaz real se prueba en Chromium en formulario-fechas.test.ts.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// El paquete es ESM: el script del navegador se evalúa tal cual con un `module` propio (sin window → usa globalThis).
const modulo: { exports: any } = { exports: {} };
new Function('module', fs.readFileSync(path.resolve(import.meta.dirname, '../public/calendario-rango.js'), 'utf8'))(modulo);
const C = modulo.exports;
const HOY = '2027-01-10';
const op = (extra: Record<string, unknown> = {}) => ({ hoy: HOY, soloIda: false, minNoches: 0, ...extra });
const vacio = () => ({ ida: '', vuelta: '', fase: 'ida' as const });

test('fechas: validez real del calendario, suma de días y diferencia', () => {
  assert.equal(C.esFechaValida('2028-02-29'), true);
  for (const mala of ['2027-02-29', '2027-13-01', '2027-00-10', 'hola', '', '2027-1-1', null, 5]) assert.equal(C.esFechaValida(mala), false, String(mala));
  assert.equal(C.sumarDias('2027-02-27', 3), '2027-03-02');
  assert.equal(C.sumarDias('2027-12-30', 3), '2028-01-02');
  assert.equal(C.diasEntre('2027-02-16', '2027-02-19'), 3);
  assert.equal(C.diasEntre('2027-02-19', '2027-02-16'), -3);
});

/* ---------- 1 y 2. Rango desde un mismo calendario; pasa solo a la vuelta ---------- */

test('1–2) clic en la ida → pasa SOLO a la fase de vuelta sin cerrar; clic en la vuelta → fija ambas y cierra', () => {
  const a = C.seleccionarDia(vacio(), '2027-02-16', op());
  assert.deepEqual(a, { ida: '2027-02-16', vuelta: '', fase: 'vuelta', cerrar: false });
  const b = C.seleccionarDia(a, '2027-02-19', op());
  assert.deepEqual(b, { ida: '2027-02-16', vuelta: '2027-02-19', fase: 'vuelta', cerrar: true });
});

test('vuelta el mismo día que la ida: válido en vuelos; con exigencia de noches (hoteles) no', () => {
  const a = C.seleccionarDia(vacio(), '2027-02-16', op());
  assert.equal(C.seleccionarDia(a, '2027-02-16', op()).vuelta, '2027-02-16');
  const h = C.seleccionarDia(vacio(), '2027-02-16', op({ minNoches: 1 }));
  assert.equal(C.seleccionarDia(h, '2027-02-16', op({ minNoches: 1 })).rechazado, 'anterior_a_ida');
  assert.equal(C.seleccionarDia(h, '2027-02-17', op({ minNoches: 1 })).vuelta, '2027-02-17');
});

test('los días anteriores a la ida no se pueden elegir como vuelta (ni los pasados como ida)', () => {
  const e = { ida: '2027-02-16', vuelta: '', fase: 'vuelta' as const };
  assert.equal(C.diaDeshabilitado('2027-02-15', e, op()), true);
  assert.equal(C.diaDeshabilitado('2027-02-16', e, op()), false);
  assert.equal(C.diaDeshabilitado('2027-02-17', e, op()), false);
  const r = C.seleccionarDia(e, '2027-02-10', op());
  assert.equal(r.rechazado, 'anterior_a_ida');
  assert.deepEqual([r.ida, r.vuelta], ['2027-02-16', ''], 'el estado no cambia');
  assert.equal(C.diaDeshabilitado('2027-01-09', vacio(), op()), true, 'pasado');
  assert.equal(C.diaDeshabilitado('2027-01-10', vacio(), op()), false, 'hoy permitido');
  assert.equal(C.seleccionarDia(vacio(), '2027-01-01', op()).rechazado, 'pasado');
  assert.equal(C.seleccionarDia(vacio(), '2027-02-30', op()).rechazado, 'fecha_invalida');
});

test('3) modificar la ida: una vuelta que queda antes de la nueva ida se borra y se vuelve a pedir; una vuelta aún válida se conserva', () => {
  const fijado = { ida: '2027-02-16', vuelta: '2027-02-19', fase: 'ida' as const };
  const mas_tarde = C.seleccionarDia(fijado, '2027-02-25', op());
  assert.deepEqual(mas_tarde, { ida: '2027-02-25', vuelta: '', fase: 'vuelta', cerrar: false }, 'nunca queda una vuelta anterior a la ida');
  const mas_pronto = C.seleccionarDia(fijado, '2027-02-14', op());
  assert.deepEqual(mas_pronto, { ida: '2027-02-14', vuelta: '2027-02-19', fase: 'vuelta', cerrar: false }, 'la vuelta sigue siendo válida');
});

test('4) modificar la vuelta: se vuelve a elegir con la ida intacta', () => {
  const fijado = { ida: '2027-02-16', vuelta: '2027-02-19', fase: 'vuelta' as const };
  assert.deepEqual(C.seleccionarDia(fijado, '2027-02-22', op()), { ida: '2027-02-16', vuelta: '2027-02-22', fase: 'vuelta', cerrar: true });
  // Sin ida elegida, un clic en la fase de vuelta cuenta como ida.
  assert.deepEqual(C.seleccionarDia({ ida: '', vuelta: '', fase: 'vuelta' }, '2027-02-22', op()), { ida: '2027-02-22', vuelta: '', fase: 'vuelta', cerrar: false });
});

/* ---------- Visualización del intervalo ---------- */

test('el intervalo completo se marca: inicio, fin y los días intermedios; y la vista previa durante la fase de vuelta', () => {
  const e = { ida: '2027-02-16', vuelta: '2027-02-19', fase: 'vuelta' as const };
  const cl = (d: string, hover = '') => C.clasesDeDia(d, e, hover, op());
  assert.deepEqual(cl('2027-02-16'), ['is-inicio', 'is-borde-izq']);
  assert.deepEqual(cl('2027-02-17'), ['is-rango']);
  assert.deepEqual(cl('2027-02-18'), ['is-rango']);
  assert.deepEqual(cl('2027-02-19'), ['is-fin', 'is-borde-der']);
  assert.deepEqual(cl('2027-02-20'), []);
  assert.deepEqual(cl('2027-02-15'), []);
  const sinVuelta = { ida: '2027-02-16', vuelta: '', fase: 'vuelta' as const };
  assert.deepEqual(C.clasesDeDia('2027-02-18', sinVuelta, '2027-02-20', op()), ['is-previa']);
  assert.deepEqual(C.clasesDeDia('2027-02-21', sinVuelta, '2027-02-20', op()), []);
  // Una vuelta tecleada antes de la ida no se pinta como intervalo.
  const incoherente = { ida: '2027-02-16', vuelta: '2027-02-10', fase: 'ida' as const };
  assert.deepEqual(C.clasesDeDia('2027-02-10', incoherente, '', op()), []);
});

/* ---------- 5. Validación de fechas ---------- */

test('5) validarFechasViaje: correctas, vacías e incorrectas (la vuelta nunca antes de la ida)', () => {
  const v = (ida: string, vuelta: string, extra: Record<string, unknown> = {}) => C.validarFechasViaje({ ida, vuelta, hoy: HOY, ...extra });
  assert.deepEqual(v('2027-02-16', '2027-02-19'), { ok: true, vacio: false, ida: '2027-02-16', vuelta: '2027-02-19' });
  assert.equal(v('', '').ok, true, 'sin fechas: válido (las puede dar el texto o pedirlas el agente)');
  assert.equal(v('', '').vacio, true);
  assert.equal(v('2027-02-16', '').ok, true, 'solo ida de fecha (el agente pedirá la vuelta si hace falta)');
  assert.equal(v('2027-02-16', '2027-02-16').ok, true, 'mismo día');
  assert.match(v('2027-02-19', '2027-02-16').error, /no puede ser anterior a la fecha de ida/);
  assert.equal(v('2027-02-19', '2027-02-16').campo, 'vuelta');
  assert.match(v('', '2027-02-16').error, /Indica la fecha de ida/);
  assert.match(v('2027-01-01', '2027-02-16').error, /anterior a hoy/);
  assert.match(v('2027-02-30', '2027-03-05').error, /no es válida/);
  assert.match(v('2027-02-16', '2027-13-01').error, /no es válida/);
  assert.match(v('hola', '').error, /no es válida/);
  assert.match(v('2027-02-16', '2027-02-16', { minNoches: 1 }).error, /posterior/);
});

/* ---------- 6. «Solo ida» ---------- */

test('6) «Solo ida»: una sola fecha, clic fija la ida y cierra, la vuelta se ignora en la validación', () => {
  const o = op({ soloIda: true });
  assert.deepEqual(C.seleccionarDia(vacio(), '2027-02-16', o), { ida: '2027-02-16', vuelta: '', fase: 'ida', cerrar: true });
  assert.equal(C.seleccionarDia({ ida: '2027-02-16', vuelta: '', fase: 'ida' }, '2027-02-10', o).ida, '2027-02-10', 'se puede elegir cualquier día futuro, no hay vuelta que limite');
  assert.equal(C.diaDeshabilitado('2027-02-01', { ida: '2027-02-16', vuelta: '', fase: 'vuelta' }, o), false);
  // Una vuelta inválida o anterior a la ida no importa en «Solo ida».
  assert.deepEqual(C.validarFechasViaje({ ida: '2027-02-16', vuelta: '2027-02-10', soloIda: true, hoy: HOY }), { ok: true, vacio: false, ida: '2027-02-16', vuelta: '' });
  assert.equal(C.validarFechasViaje({ ida: '2027-02-16', vuelta: 'basura', soloIda: true, hoy: HOY }).ok, true);
  assert.match(C.validarFechasViaje({ ida: '2027-02-16', vuelta: '2027-02-10', soloIda: false, hoy: HOY }).error, /anterior/);
  // Y no se pinta intervalo.
  assert.deepEqual(C.clasesDeDia('2027-02-17', { ida: '2027-02-16', vuelta: '2027-02-19', fase: 'ida' }, '', o), []);
  assert.deepEqual(C.clasesDeDia('2027-02-16', { ida: '2027-02-16', vuelta: '2027-02-19', fase: 'ida' }, '', o), ['is-inicio']);
});
