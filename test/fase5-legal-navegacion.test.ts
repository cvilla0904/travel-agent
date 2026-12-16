// Fase 5: cierre legal, navegación y perfil del creador.
// Parte estática (sin navegador): ausencia de cuentas/espacio personal, correo de contacto, enlaces del pie y anclas, páginas publicadas en
// vercel.json, textos legales coherentes con el código (plazos, claves, proveedores) y sin afirmaciones no comprobadas.
// Parte en Chromium real: navegación completa (escritorio y móvil con menú), pie, sin desbordes, logotipo cargado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { servirFrontend } from './servidor-frontend.ts';
import { PAGINAS, pagina, CORREO } from '../scripts/generar-paginas-info.mjs';
import { ENLACES_PIE, ENLACES_NAV } from '../scripts/pie-comun.mjs';

const require = createRequire(import.meta.url);
let chromium: any = null;
try { chromium = require('playwright').chromium; } catch { /* sin playwright */ }
const EXEC = ['/opt/pw-browsers/chromium', process.env.CHROMIUM_PATH].find((p) => p && fs.existsSync(p));
const omitir = !chromium ? 'playwright no disponible' : false;
const root = path.resolve(import.meta.dirname, '..');
const leer = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const htmls = fs.readdirSync(root).filter((f) => f.endsWith('.html'));
const INFO = PAGINAS.map((p: any) => p.fichero as string);

test('hay una página real para cada enlace del pie y del menú, y las páginas de información están al día con su generador', () => {
  for (const [, href] of [...ENLACES_PIE, ...ENLACES_NAV]) {
    const f = href!.split('#')[0]!.slice(1);
    assert.ok(fs.existsSync(path.join(root, f)), `${href} no tiene página`);
  }
  for (const p of PAGINAS as any[]) assert.equal(leer(p.fichero), pagina(p), `${p.fichero} no coincide con scripts/generar-paginas-info.mjs (regenerar, no editar a mano)`);
});

test('no quedan referencias a cuentas, perfiles ni espacios personales en ninguna página ni script del frontend', () => {
  const prohibidas = /crear cuenta|crear-cuenta|tu espacio personal|espacio personal|crear mi perfil|perfil personal|inicia(?:r)? sesi[oó]n|reg[ií]strate|mi cuenta|tu cuenta|cuando est[eé] disponible el perfil|estamos preparando un espacio/i;
  const ficheros = [...htmls, ...fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.js') || f.endsWith('.css')).map((f) => `public/${f}`)];
  for (const f of ficheros) {
    const m = leer(f).match(prohibidas);
    assert.equal(m, null, `${f}: referencia residual «${m?.[0]}»`);
  }
});

test('Mogavel no se presenta como agencia de viajes en la portada y las páginas de información', () => {
  assert.doesNotMatch(leer('index.html'), /Tu agente de viajes personal/);
  for (const f of INFO) {
    const t = leer(f).replace(/<[^>]+>/g, ' ');
    for (const m of t.matchAll(/agencia de viajes|plataforma de contrataci[oó]n/gi)) {
      const ctx = t.slice(Math.max(0, m.index! - 90), m.index! + 60);
      assert.match(ctx, /\bno\b/i, `${f}: «${m[0]}» sin negación: ${ctx}`);
    }
  }
});

test('el único correo de contacto publicado es holamogavel@gmail.com, en todas las páginas', () => {
  assert.equal(CORREO, 'holamogavel@gmail.com');
  for (const f of htmls) {
    const correos = new Set(leer(f).match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []);
    for (const c of correos) assert.equal(c, CORREO, `${f}: correo distinto (${c})`);
  }
  for (const f of ['sobre-el-creador.html', 'contacto.html', 'privacidad.html', 'condiciones.html']) assert.match(leer(f), /mailto:holamogavel@gmail\.com/);
});

test('el pie de TODAS las páginas lleva los siete enlaces y todos los enlaces internos y anclas existen', () => {
  const ids = new Map<string, Set<string>>();
  for (const f of htmls) ids.set(f, new Set([...leer(f).matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!)));
  for (const f of htmls) {
    const h = leer(f);
    const pie = h.match(/<footer[\s\S]*?<\/footer>/)?.[0] || '';
    for (const [texto, href] of ENLACES_PIE) {
      assert.ok(pie.includes(`href="${href}"`) && pie.includes(`>${texto}</a>`), `${f}: el pie no incluye «${texto}» → ${href}`);
    }
    for (const m of h.matchAll(/href="((?:\/[\w-]+\.html)?(?:#[\w-]+)?)"/g)) {
      const [ruta = '', ancla = ''] = m[1]!.split('#');
      if (!ruta && !ancla) continue;
      const destino = ruta ? ruta.slice(1) : f;
      assert.ok(htmls.includes(destino), `${f}: enlace a ${m[1]} sin página`);
      if (ancla) assert.ok(ids.get(destino)!.has(ancla), `${f}: enlace a ${m[1]}: no existe el ancla #${ancla} en ${destino}`);
    }
    assert.doesNotMatch(pie, /href="#(privacidad|cookies|terminos)"/, `${f}: ancla muerta del pie antiguo`);
  }
});

test('cada página nueva y su hoja de estilos se publican en vercel.json (build y ruta)', () => {
  const v = JSON.parse(leer('vercel.json'));
  const builds = new Set(v.builds.map((b: any) => b.src));
  const rutas = new Map(v.routes.filter((r: any) => r.dest).map((r: any) => [r.src, r.dest]));
  for (const f of INFO) { assert.ok(builds.has(f), `${f} sin build`); assert.equal(rutas.get(`/${f}`), `/${f}`, `${f} sin ruta`); }
  assert.ok(builds.has('public/paginas.css')); assert.equal(rutas.get('/paginas.css'), '/public/paginas.css');
});

test('la política de privacidad refleja el funcionamiento real y no afirma lo no comprobado', () => {
  const h = leer('privacidad.html');
  const t = h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const k of ['OpenAI', 'Apify', 'Geoapify', 'Upstash', 'Vercel', 'sessionStorage', 'identificador de sesión', 'Unsplash', 'Pexels', 'no incluyen las copias']) assert.match(t, new RegExp(k), `falta «${k}»`);
  // Plazos de Mogavel = plazos del código
  assert.match(leer('api/index.ts'), /SESSION_TTL_SECONDS = 7 \* 24 \* 60 \* 60/);
  assert.match(leer('src/services/resultados-verificables.ts'), /const TTL = 7 \* 24 \* 60 \* 60/);
  assert.match(leer('src/index.ts'), /RUTA_TTL_SEGUNDOS = 24 \* 60 \* 60/);
  assert.match(t, /7 días/); assert.match(t, /24 horas/);
  // Ninguna garantía que no se pueda cumplir ni región inventada
  for (const mala of [/no se realizan transferencias/i, /dentro de la Uni[oó]n Europea\./i, /garantizamos la (supresi[oó]n|eliminaci[oó]n)/i, /eliminaremos .{0,30}(OpenAI|Apify|Vercel)/i, /datos (se )?alojad[oa]s? en (la UE|Europa|Frankfurt|Irlanda)/i, /\b(eu-west|eu-central|fra1|cdg1|iad1)\b/i]) assert.doesNotMatch(t, mala, `afirmación no comprobada: ${mala}`);
  assert.match(t, /no puede asegurar que tus datos se traten únicamente dentro del Espacio Económico Europeo/);
  assert.match(t, /no elimina automáticamente/);
  assert.match(t, /Mogavel no tiene cuentas/);
  assert.match(t, /Agencia Española de Protección de Datos/);
  assert.doesNotMatch(h, /\[PENDIENTE|\[CONFIRMAR|TODO|XXX/);
});

test('cookies: sin banner, sin cookies propias; lista exactamente las claves de sessionStorage que usa el código', () => {
  const t = leer('cookies.html');
  for (const clave of ['mogavel:search:v1', 'mogavel:trip-selection:v2']) { assert.match(t, new RegExp(clave)); assert.ok(leer('public/estado-busqueda.js').includes(clave) || leer('public/trip-builder.js').includes(clave), `${clave} ya no existe en el código`); }
  const codigo = [...htmls.map(leer), ...fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.js')).map((f) => leer(`public/${f}`))].join('\n');
  assert.doesNotMatch(codigo, /document\.cookie|localStorage|googletagmanager|google-analytics|gtag\(|fbq\(|hotjar|clarity\.ms|plausible/i, 'el código usa cookies, localStorage o analítica: la política de cookies dejaría de ser correcta');
  assert.doesNotMatch(codigo, /cookie-banner|consentimiento de cookies|aceptar (todas )?las cookies/i);
});

test('«Sobre el creador» no inventa nada: sin fotos, sin enlaces a perfiles, sin experiencia, titulaciones ni datos personales', () => {
  const h = leer('sobre-el-creador.html');
  const cuerpo = h.slice(h.indexOf('<main>'), h.indexOf('</main>'));
  assert.doesNotMatch(cuerpo, /<img/i, 'no se usan fotografías');
  assert.doesNotMatch(h, /linkedin|github\.com\/|twitter|x\.com\/|instagram|facebook/i, 'sin enlaces a perfiles');
  assert.doesNotMatch(cuerpo, /\ba[ñn]os de experiencia|licenciad|graduad|m[aá]ster|certificad|premio|galardon|trabaj[eé] en|Villarino|Christian|Pasaia|Gipuzkoa/i);
  for (const k of ['Diseño de producto', 'Arquitectura y desarrollo', 'Integración de APIs y proveedores', 'Agentes de IA y automatización', 'Resolución de problemas y mejora continua', 'iniciativa personal']) assert.match(cuerpo, new RegExp(k));
});

test('Sobre Mogavel explica el modelo del proyecto y lo que no hace', () => {
  const t = leer('sobre-mogavel.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const k of ['No vende viajes', 'No gestiona reservas', 'No cobra a los usuarios', 'No recibe comisiones', 'No tiene publicidad', 'No ofrece cuentas de usuario', 'No guarda perfiles personales', 'No guarda viajes de forma permanente', 'personal e independiente', 'OpenAI', 'Apify', 'Geoapify', 'Upstash', 'Vercel', 'PDF']) assert.match(t, new RegExp(k), `falta «${k}»`);
  assert.doesNotMatch(t, /api[_ -]?key|token|secret|variable de entorno|OPENAI_/i, 'no debe revelar información sensible');
});

test('la portada ya no describe guardar viajes en un perfil: el paso 4 habla de descargar el PDF y reservar con el proveedor', () => {
  const h = leer('index.html');
  assert.match(h, /Revísalo, ajústalo y descárgalo/);
  assert.match(h, /descarga tu viaje en PDF/);
  assert.match(h, /Mogavel no gestiona reservas ni cobros/);
  assert.doesNotMatch(h, /id="crear-cuenta"|profile-section|profile-card/);
});

// ───────────────────────────── Chromium
async function navegador(ancho: number, alto = 900, movil = false) {
  const { base, cerrar } = await servirFrontend(root);
  const b = await chromium.launch(EXEC ? { executablePath: EXEC } : {});
  const ctx = await b.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil });
  const p = await ctx.newPage();
  await p.addInitScript('window.__name = (f) => f;');
  await p.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
  return { p, base, cerrar: async () => { await b.close(); cerrar(); } };
}
const desborde = (p: any) => p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));

test('escritorio: la barra principal lleva Sobre Mogavel y Sobre el creador, y el pie enlaza a todo con contenido real', { skip: omitir }, async () => {
  const t = await navegador(1280);
  try {
    await t.p.goto(t.base + '/');
    assert.equal(await t.p.locator('text=Crear cuenta').count(), 0);
    assert.equal(await t.p.locator('#crear-cuenta').count(), 0);
    for (const [texto, href] of [['Sobre Mogavel', '/sobre-mogavel.html'], ['Sobre el creador', '/sobre-el-creador.html']]) {
      await t.p.goto(t.base + '/');
      await t.p.click(`header .nav-links a[href="${href}"]`);
      await t.p.waitForURL('**' + href);
      assert.ok((await t.p.locator('h1').innerText()).length > 10, `${texto}: sin título`);
      assert.ok(await t.p.locator('header .brand-logo').evaluate((i: any) => i.complete && i.naturalWidth > 0), 'el logotipo no carga');
    }
    // Pie de la portada: los siete enlaces llevan a su página con contenido
    for (const [texto, href] of ENLACES_PIE) {
      await t.p.goto(t.base + '/');
      const enlace = t.p.locator(`footer .footer-links a[href="${href}"]`);
      assert.equal(await enlace.count(), 1, `${texto}: falta en el pie`);
      await enlace.scrollIntoViewIfNeeded();
      assert.ok(await enlace.isVisible());
      await Promise.all([t.p.waitForURL('**' + href), enlace.click()]);
      assert.ok((await t.p.locator('h1').innerText()).trim().length > 5, `${texto}: página sin título`);
      assert.ok((await t.p.locator('main').innerText()).length > 250, `${texto}: página sin contenido real`);
      assert.equal(await t.p.locator('footer .footer-links a').count(), 7, `${texto}: el pie no tiene los siete enlaces`);
    }
    // «Planificar viaje» vuelve al planificador
    await t.p.goto(t.base + '/privacidad.html');
    await Promise.all([t.p.waitForURL('**/index.html#inicio'), t.p.click('header .login')]);
    assert.ok(await t.p.locator('#ideaViaje').isVisible());
  } finally { await t.cerrar(); }
});

for (const w of [320, 360, 390, 768, 1024, 1440]) {
  test(`${w}px: las siete páginas de información, la portada y resultados no desbordan, cargan el logotipo y muestran el pie completo`, { skip: omitir }, async () => {
    const t = await navegador(w, 800, w <= 414);
    try {
      for (const f of [...INFO, 'index.html', 'resultados.html', 'toscana.html', 'colombia.html']) {
        await t.p.goto(`${t.base}/${f}`);
        const d = await desborde(t.p);
        assert.ok(d.sw <= d.cw, `${w}px · ${f}: desplazamiento horizontal (${d.sw} > ${d.cw})`);
        const fuera = !INFO.includes(f) ? [] : await t.p.evaluate(() => { const vw = document.documentElement.clientWidth; const o: string[] = []; document.querySelectorAll('main *, footer *, header *').forEach((e: any) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); if (r.width <= 0 || cs.display === 'none' || cs.visibility === 'hidden' || e.closest('.pg-tabla-envoltura') || e.closest('[hidden]') || e.closest('details:not([open]) .nav-menu-panel')) return; if (r.right > vw + 1 && cs.position !== 'fixed') o.push(e.tagName + '.' + String(e.className).slice(0, 24) + ' ' + Math.round(r.right)); }); return o.slice(0, 5); });
        assert.deepEqual(fuera, [], `${w}px · ${f}: elementos fuera de pantalla`);
        assert.ok(await t.p.locator('header .brand-logo').evaluate((i: any) => i.complete && i.naturalWidth > 0), `${f}: logotipo sin cargar`);
        const pie = t.p.locator('footer .footer-links a, footer .legal-links a');
        assert.equal(await pie.count(), 7, `${f}: pie incompleto`);
        for (let i = 0; i < 7; i++) { const c = await pie.nth(i).boundingBox(); assert.ok(c && c.x >= 0 && c.x + c.width <= w + 1, `${w}px · ${f}: enlace del pie fuera de pantalla`); }
        const login = f.startsWith('toscana') || f.startsWith('colombia') ? null : await t.p.locator('header .login').boundingBox();
        if (login) assert.ok(login.x >= 0 && login.x + login.width <= w, `${w}px · ${f}: «Planificar viaje» fuera de pantalla`);
      }
    } finally { await t.cerrar(); }
  });
}

test('móvil: el menú desplegable da acceso a Sobre Mogavel, Sobre el creador y Contacto', { skip: omitir }, async () => {
  const t = await navegador(390, 800, true);
  try {
    await t.p.goto(t.base + '/');
    assert.equal(await t.p.locator('header .nav-links').isVisible(), false);
    for (const href of ['/sobre-mogavel.html', '/sobre-el-creador.html', '/contacto.html']) {
      await t.p.goto(t.base + '/');
      await t.p.click('header .nav-menu summary');
      const a = t.p.locator(`header .nav-menu-panel a[href="${href}"]`);
      assert.ok(await a.isVisible(), `${href}: no visible en el menú`);
      const c = await a.boundingBox(); assert.ok(c && c.x >= 0 && c.x + c.width <= 390);
      await Promise.all([t.p.waitForURL('**' + href), a.click()]);
      assert.ok((await t.p.locator('h1').innerText()).length > 3);
    }
  } finally { await t.cerrar(); }
});

test('contacto: muestra el correo real, con enlace mailto, y explica cómo identificar la sesión', { skip: omitir }, async () => {
  const t = await navegador(1280);
  try {
    await t.p.goto(t.base + '/contacto.html');
    const a = t.p.locator('a.pg-contacto');
    assert.equal(await a.getAttribute('href'), 'mailto:holamogavel@gmail.com');
    assert.equal((await a.innerText()).trim(), 'holamogavel@gmail.com');
    assert.match(await t.p.locator('main').innerText(), /mogavel:search:v1/);
  } finally { await t.cerrar(); }
});
