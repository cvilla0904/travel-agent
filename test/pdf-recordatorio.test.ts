// Recordatorio discreto del PDF: lógica de pdf-viaje.js sin navegador (documento y almacenamiento simulados) + cableado en resultados.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const codigo = fs.readFileSync(new URL('../public/pdf-viaje.js', import.meta.url), 'utf8');
const resultadosJs = fs.readFileSync(new URL('../public/resultados.js', import.meta.url), 'utf8');

function nodo(tag: string): any {
  const n: any = { tag, className: '', textContent: '', attrs: {} as any, children: [] as any[], dataset: {} };
  n.setAttribute = (k: string, v: string) => { n.attrs[k] = v; };
  n.appendChild = (c: any) => { n.children.push(c); return c; };
  return n;
}

function entorno(opc: { items?: any[]; ida?: string; vuelta?: string; sessionId?: string | null; almacenRoto?: boolean } = {}) {
  const almacen = new Map<string, string>();
  let fetchCalls = 0;
  const estado: any = { sessionId: opc.sessionId === null ? '' : (opc.sessionId ?? 's1'), formulario: { ida: opc.ida ?? '2027-03-10', vuelta: opc.vuelta ?? '2027-03-20', viajeros: '2', origen: 'Madrid', tipoViaje: 'ida_vuelta' } };
  const sel: any = { items: opc.items ?? [{ kind: 'hotel', id: 'h1', offerId: 'o1', tramo: '1', name: 'Hotel', ciudad: 'Bogotá' }], rutaId: 'r1' };
  const doc: any = { getElementById: () => ({}), createElement: nodo, head: { appendChild: () => {} } };
  const ctx: any = {
    document: doc, MogavelEstado: { leer: () => estado }, MogavelTripBuilder: { seleccionPdf: () => sel },
    sessionStorage: opc.almacenRoto
      ? { getItem: () => { throw new Error('bloqueado'); }, setItem: () => { throw new Error('bloqueado'); } }
      : { getItem: (k: string) => almacen.get(k) ?? null, setItem: (k: string, v: string) => { almacen.set(k, v); } },
    fetch: () => { fetchCalls++; return Promise.reject(new Error('no debe llamarse')); },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }, setTimeout, console,
  };
  vm.createContext(ctx);
  vm.runInContext(codigo, ctx);
  return { P: ctx.MogavelPdf, sel, estado, almacen, llamadas: () => fetchCalls };
}

test('muestra el recordatorio una vez cuando hay sesión, fechas y selección; texto orientativo y role=note', () => {
  const { P, llamadas } = entorno();
  const n = P.recordatorio();
  assert.ok(n);
  assert.equal(n.textContent, 'Recuerda: cuando quieras, puedes descargar tu itinerario completo en PDF. Solo tienes que pedírmelo aquí.');
  assert.equal(n.attrs.role, 'note');
  assert.equal(n.tag, 'p');
  assert.equal(llamadas(), 0, 'sin llamadas al servidor');
});

test('no aparece sin selección, sin fechas de ida y vuelta o sin sesión', () => {
  assert.equal(entorno({ items: [] }).P.recordatorio(), null);
  assert.equal(entorno({ ida: '' }).P.recordatorio(), null);
  assert.equal(entorno({ vuelta: '' }).P.recordatorio(), null);
  assert.equal(entorno({ sessionId: null }).P.recordatorio(), null);
});

test('no se repite con la misma selección ni en respuestas seguidas', () => {
  const { P } = entorno();
  assert.ok(P.recordatorio());
  for (let i = 0; i < 12; i++) assert.equal(P.recordatorio(), null, 'misma selección y fechas: no se repite');
});

test('un cambio de selección o de fechas lo permite de nuevo, pero no antes de 5 respuestas desde el último aviso', () => {
  const { P, sel, estado } = entorno();
  assert.ok(P.recordatorio());
  sel.items.push({ kind: 'activity', id: 'a1', tramo: '1', name: 'Tour', ciudad: 'Bogotá' });
  for (let i = 0; i < 4; i++) assert.equal(P.recordatorio(), null, 'cambió, pero es demasiado pronto');
  assert.ok(P.recordatorio(), 'pasadas 5 respuestas desde el último aviso, y con selección distinta');
  assert.equal(P.recordatorio(), null);
  estado.formulario.vuelta = '2027-03-25';
  for (let i = 0; i < 3; i++) assert.equal(P.recordatorio(), null);
  assert.ok(P.recordatorio(), 'cambio de fechas tras la espera');
});

test('si la selección queda vacía no se muestra', () => {
  const { P, sel } = entorno();
  assert.ok(P.recordatorio());
  sel.items.length = 0;
  for (let i = 0; i < 8; i++) assert.equal(P.recordatorio(), null);
});

test('la memoria sobrevive a una recarga (sessionStorage por sesión) y no se mezcla entre sesiones', () => {
  const a = entorno();
  assert.ok(a.P.recordatorio());
  const b = entorno();   // misma sesión, otro almacén vacío
  assert.ok(b.P.recordatorio());
  const guardado = [...a.almacen.keys()][0]!;
  assert.match(guardado, /^mogavel-pdf-recordatorio:s1$/);
});

test('con sessionStorage bloqueado (lanza al leer y escribir) sigue funcionando sin romper', () => {
  const { P } = entorno({ almacenRoto: true });
  assert.ok(P.recordatorio());
  // Sin almacén la memoria vive en la página: no se repite y nunca rompe la respuesta.
  assert.equal(P.recordatorio(), null);
});

test('cableado: solo respuestas nuevas, no al restaurar; y no junto a una petición de PDF', () => {
  assert.match(resultadosJs, /function pintarAgente\(texto, info\) \{\s*var d = pintarAgenteBase\(texto, info\);/);
  assert.match(resultadosJs, /if \(restaurandoConversacion \|\| !d \|\| !global\.MogavelPdf/);
  assert.match(resultadosJs, /if \(r && cuerpo && !pideYa\) cuerpo\.appendChild\(r\)/);
  const a = resultadosJs.indexOf('restaurandoConversacion = true;'), b = resultadosJs.lastIndexOf('restaurandoConversacion = false;');
  assert.ok(a > 0 && b > a, 'se activa y se desactiva alrededor de la restauración');
});

test('el recordatorio no llama a /api/pdf ni genera nada: solo texto', () => {
  const trozo = codigo.slice(codigo.indexOf('function recordatorio()'), codigo.indexOf('function reiniciarRecordatorio'));
  assert.doesNotMatch(trozo, /fetch\(|generar\(|generarEn\(|createObjectURL/);
});
