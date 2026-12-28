// Identidad: el logotipo aprobado se integra tal cual (PNG recortado del original, sin rediseñar), con símbolo para favicon y publicado en vercel.json.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const leer = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const dims = (f: string) => { const b = fs.readFileSync(path.join(root, f)); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), tipoColor: b[25] }; };

test('recursos de marca: logotipo completo y símbolo con transparencia (RGBA) y proporciones del original', () => {
  const l = dims('public/brand/mogavel-logo.png'), s = dims('public/brand/mogavel-simbolo.png');
  assert.equal(l.tipoColor, 6, 'RGBA');
  assert.equal(s.tipoColor, 6, 'RGBA');
  assert.ok(Math.abs(l.w / l.h - 1064 / 706) < 0.01, 'proporción del logotipo recortado intacta');
  assert.equal(s.w, s.h, 'símbolo cuadrado');
  for (const [f, n] of [['favicon-32.png', 32], ['favicon-48.png', 48], ['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]] as const) {
    const d = dims('public/brand/' + f); assert.deepEqual([d.w, d.h], [n, n], f);
  }
  assert.ok(fs.existsSync(path.join(root, 'public/brand/favicon.ico')));
});

test('todas las páginas usan el logotipo (sin el ✦ de texto), declaran favicon, icono de Apple y manifest', () => {
  const paginas = fs.readdirSync(root).filter((f) => f.endsWith('.html'));
  assert.ok(paginas.length >= 10);
  for (const p of paginas) {
    const h = leer(p);
    assert.match(h, /<img class="brand-logo" src="\/brand\/mogavel-logo\.png" alt="Mogavel"/, p);
    assert.doesNotMatch(h, /✦ ?(<b>)?Mogavel/, `${p}: sigue la marca de texto`);
    assert.match(h, /rel="icon" href="\/favicon\.ico"/, p);
    assert.match(h, /rel="apple-touch-icon" href="\/brand\/apple-touch-icon\.png"/, p);
    assert.match(h, /rel="manifest" href="\/manifest\.webmanifest"/, p);
  }
});

test('vercel.json publica (build + ruta) cada recurso de marca que referencian las páginas', () => {
  const v = JSON.parse(leer('vercel.json'));
  const builds = new Set(v.builds.map((b: any) => b.src));
  const rutas = new Map(v.routes.map((r: any) => [r.src, r.dest]));
  const usados = new Set<string>();
  for (const p of fs.readdirSync(root).filter((f) => f.endsWith('.html'))) for (const m of leer(p).matchAll(/(?:src|href)="(\/(?:brand\/[\w.-]+|favicon\.ico|manifest\.webmanifest))"/g)) usados.add(m[1]!);
  assert.ok(usados.size >= 5);
  for (const u of usados) {
    const dest = rutas.get(u) as string | undefined;
    assert.ok(dest, `${u} sin ruta`);
    assert.ok(builds.has(dest.slice(1)), `${dest} sin build`);
    assert.ok(fs.existsSync(path.join(root, dest.slice(1))), `${dest} no existe`);
  }
  const rutasOrden = v.routes.map((r: any) => r.src);
  assert.ok(rutasOrden.indexOf('/favicon.ico') < rutasOrden.indexOf('/(.*)'), 'antes del comodín');
});
