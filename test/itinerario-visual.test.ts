// Itinerario: nunca se muestran encabezados Markdown crudos y se presenta por ciudades y días (Chromium real, respuestas FICTICIAS).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');

async function pagina() {
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const p = await b.newPage({ viewport: { width: 1100, height: 900 } });
  await p.setContent('<div id="r"></div>');
  await p.addScriptTag({ content: 'window.__name = (f) => f;' });
  await p.addScriptTag({ path: path.join(root, 'public/render-conversacion.js') });
  const pintar = (md: string, seleccion: string[] = []) => p.evaluate(([m, s]: [string, string[]]) => {
    const r = document.getElementById('r')!; r.innerHTML = '';
    const f = (globalThis as any).MogavelConversacion.renderizar(m, { seleccion: s, incluirTextoSuelto: true });
    if (f) r.appendChild(f); return r.innerText;
  }, [md, seleccion] as [string, string[]]);
  return { b, p, pintar };
}

const VARIANTES: Record<string, string> = {
  normal: '## Tu itinerario\n### Bogotá\n#### Día 1\n- Tour',
  'sin espacio': '## Tu itinerario\n###Bogotá\n#### Día 1\n- Tour',
  sangrado: '## Tu itinerario\n    ### Bogotá\n#### Día 1\n- Tour',
  'en lista': '## Tu itinerario\n- ### Bogotá\n#### Día 1\n- Tour',
  'en negrita': '## Tu itinerario\n**### Bogotá**\n#### Día 1\n- Tour',
  'en cita': '## Tu itinerario\n> ### Bogotá\n#### Día 1\n- Tour',
  'con rango de días': '## Tu itinerario\n### Bogotá — Día 1 al 4\n- Tour',
  'sin sección': '### Bogotá\n8 feb – 12 feb\n\n### Cartagena\n12 feb – 20 feb',
};

test('ningún encabezado Markdown se muestra con sus almohadillas, sea cual sea la forma en que llegue', { skip: omitir }, async () => {
  const { b, pintar } = await pagina();
  try {
    for (const [nombre, md] of Object.entries(VARIANTES)) {
      const t = await pintar(md);
      assert.doesNotMatch(t, /#/, `«${nombre}» deja almohadillas: ${JSON.stringify(t)}`);
    }
    // Una URL con «#» no se altera.
    assert.match(await pintar('## Tu itinerario\n#### Día 1\n- Ver [mapa](https://example.test/a#zona)'), /mapa/);
  } finally { await b.close(); }
});

const MULTI = `## Tu itinerario

### Bogotá
**2027-02-08 – 2027-02-12**
#### Día 1 · 8 feb
- Llegada a Bogotá
- Tour por La Candelaria · 3 h · Desde 25 €
- Monserrate · Gratis
#### Día 2 · 9 feb
- Tiempo libre

### Cartagena de Indias
Desplazamiento desde Bogotá: vuelo interno de 1 h 30 min
**2027-02-12 – 2027-02-20**
#### Día 5 · 12 feb
- Tour Ciudad Amurallada · 2 h · Desde 30 €
#### Día 13 · 20 feb
- Salida desde Cartagena`;

test('itinerario multidestino: ciudad destacada con fechas y noches, días ordenados y tipos diferenciados', { skip: omitir }, async () => {
  const { b, p, pintar } = await pagina();
  try {
    await pintar(MULTI, ['Tour por La Candelaria']);
    const ciudades = await p.evaluate(() => [...document.querySelectorAll('.cv-ciudad')].map((c: any) => ({
      nombre: c.querySelector('.cv-ciudad-nombre').textContent,
      fechas: c.querySelector('.cv-chip-fechas')?.textContent ?? null,
      noches: c.querySelector('.cv-chip-noches')?.textContent ?? null,
      dias: [...c.querySelectorAll('.cv-dia-num')].map((d: any) => d.textContent),
      traslado: c.querySelector('.cv-traslado')?.textContent ?? null,
    })));
    assert.deepEqual(ciudades.map((c: any) => c.nombre), ['Bogotá', 'Cartagena de Indias']);
    assert.deepEqual(ciudades.map((c: any) => c.noches), ['4 noches', '8 noches'], 'noches calculadas de las fechas del texto');
    assert.match(ciudades[0].fechas, /2027-02-08/);
    assert.deepEqual(ciudades[1].dias, ['Día 5', 'Día 13']);
    assert.equal(ciudades[0].traslado, null, 'la primera ciudad no tiene desplazamiento previo');
    assert.match(ciudades[1].traslado, /Desde Bogotá[\s\S]*vuelo interno/);
    const tipos = await p.evaluate(() => [...document.querySelectorAll('.cv-item')].map((i: any) => [i.dataset.tipo, i.dataset.seleccion ?? '-']));
    assert.deepEqual(tipos, [['llegada', '-'], ['actividad', 'elegida'], ['actividad', 'sugerida'], ['libre', '-'], ['actividad', 'sugerida'], ['salida', '-']]);
    const txt = await p.evaluate(() => (document.getElementById('r') as HTMLElement).innerText);
    assert.match(txt, /Llegada/); assert.match(txt, /Tiempo libre/); assert.match(txt, /Salida/);
    assert.match(txt, /Elegida por ti/); assert.match(txt, /Sugerida · pendiente de elegir/);
    assert.doesNotMatch(txt, /#|\*\*/);
  } finally { await b.close(); }
});

test('itinerario sin fechas ISO: no se inventan noches ni desplazamientos', { skip: omitir }, async () => {
  const { b, p, pintar } = await pagina();
  try {
    await pintar('## Tu itinerario\n### Roma\n#### Día 1\n- Coliseo · 3 h\n### Florencia\n#### Día 2\n- Duomo');
    assert.equal(await p.locator('.cv-chip-noches').count(), 0);
    assert.equal(await p.locator('.cv-traslado').count(), 0);
    assert.equal(await p.locator('.cv-ciudad').count(), 2);
  } finally { await b.close(); }
});
