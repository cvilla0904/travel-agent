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

const texto = (f: string) => leer(f).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const principal = (f: string) => { const h = leer(f); return h.slice(h.indexOf('<main>'), h.indexOf('</main>')); };

test('la política de privacidad refleja el funcionamiento real y no afirma lo no comprobado', () => {
  const h = leer('privacidad.html');
  const t = texto('privacidad.html');
  for (const k of ['OpenAI', 'Apify', 'Upstash', 'Vercel', 'sessionStorage', 'identificador de sesión', 'Unsplash', 'Pexels', 'Christian Villarino Cuenca', 'holamogavel@gmail.com', 'pendientes? de verificación|pendiente de verificación|No los he verificado']) assert.match(t, new RegExp(k), `falta «${k}»`);
  // Plazos de Mogavel = plazos del código
  assert.match(leer('api/index.ts'), /SESSION_TTL_SECONDS = 7 \* 24 \* 60 \* 60/);
  assert.match(leer('src/services/resultados-verificables.ts'), /const TTL = 7 \* 24 \* 60 \* 60/);
  assert.match(leer('src/index.ts'), /RUTA_TTL_SEGUNDOS = 24 \* 60 \* 60/);
  assert.match(t, /7 días/); assert.match(t, /24 horas/);
  // Ninguna garantía no verificada: región, mecanismo de transferencia, borrado global, rol uniforme de proveedores
  for (const mala of [/no se realizan transferencias/i, /dentro de la Uni[oó]n Europea\./i, /garantizo la (supresi[oó]n|eliminaci[oó]n)/i, /eliminar[eé] .{0,30}(OpenAI|Apify|Vercel)/i, /datos (se )?alojad[oa]s? en (la UE|Europa|Frankfurt|Irlanda)/i, /\b(eu-west|eu-central|fra1|cdg1|iad1)\b/i, /cl[aá]usulas contractuales tipo/i, /Data Privacy Framework/i, /son (todos )?responsables (independientes|del tratamiento) /i, /obligaci[oó]n legal de (tener|designar)/i, /imposible (localizar|identificar)/i, /(OpenAI|Apify|Upstash|Vercel) (elimina|borra|conserva) .{0,40}\d+ (d[ií]as|horas|meses)/i]) assert.doesNotMatch(t, mala, `afirmación no verificada: ${mala}`);
  assert.match(t, /No puedo asegurar que tus datos se traten únicamente dentro del Espacio Económico Europeo/);
  assert.match(t, /Mogavel no elimina las ejecuciones de Apify/);
  assert.match(t, /puede resultar más difícil/); assert.match(t, /información adicional/);
  assert.match(t, /No escribas datos personales sensibles en el chat/);
  assert.match(t, /Mogavel no solicita nombre/); assert.match(t, /no existe registro de usuarios/);
  assert.match(t, /Agencia Española de Protección de Datos/);
  assert.match(t, /no he obtenido validación jurídica profesional/);
  // Geoapify: la integración existe en el código pero no se invoca; la política lo dice y no lo lista como proveedor activo
  assert.match(t, /Geoapify\. El código incluye una integración con Geoapify, pero la versión actual de Mogavel no la utiliza/);
  const src = ['src/index.ts', 'api/chat.ts', 'api/index.ts', 'api/geo.ts'].map(leer).join('\n');
  assert.doesNotMatch(src.replace(/import[^\n]*buscarLugaresGeoapify[^\n]*\n/g, ''), /buscarLugaresGeoapify\(|resolverConGeoapify\(/, 'Geoapify se invoca en el código: hay que actualizar la política');
  assert.doesNotMatch(h, /\[PENDIENTE|\[CONFIRMAR|TODO|XXX|\[INTRODUCIR/);
});

test('cookies: sin banner, sin cookies propias; lista exactamente las claves de sessionStorage que usa el código', () => {
  const t = leer('cookies.html');
  for (const clave of ['mogavel:search:v1', 'mogavel:trip-selection:v2']) { assert.match(t, new RegExp(clave)); assert.ok(leer('public/estado-busqueda.js').includes(clave) || leer('public/trip-builder.js').includes(clave), `${clave} ya no existe en el código`); }
  // El código de la web (sin las páginas de información, que describen estas técnicas) no usa cookies, localStorage ni analítica.
  const codigo = [...htmls.filter((f) => !INFO.includes(f)).map(leer), ...fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.js')).map((f) => leer(`public/${f}`))].join('\n');
  assert.doesNotMatch(codigo, /document\.cookie|localStorage|googletagmanager|google-analytics|gtag\(|fbq\(|hotjar|clarity\.ms|plausible/i, 'el código usa cookies, localStorage o analítica: la política de cookies dejaría de ser correcta');
  assert.doesNotMatch(codigo, /cookie-banner|consentimiento de cookies|aceptar (todas )?las cookies/i);
  // Todos los scripts son propios (ningún <script src> externo) y la política explica que sessionStorage no es una cookie
  for (const f of htmls) assert.doesNotMatch(leer(f), /<script[^>]+src="https?:\/\//i, `${f} carga un script externo`);
  assert.match(texto('cookies.html'), /no es una cookie/); assert.match(texto('cookies.html'), /Recursos de terceros/);
});

test('«Sobre el creador»: nombre completo, primera persona del singular, sin fotos ni enlaces a perfiles ni datos no confirmados', () => {
  const h = leer('sobre-el-creador.html');
  const cuerpo = principal('sobre-el-creador.html');
  assert.doesNotMatch(cuerpo, /<img/i, 'no se usan fotografías');
  // Único enlace profesional permitido: LinkedIn del titular, accesible y en pestaña nueva; ningún otro perfil
  const enlacesLi = h.match(/<a [^>]*linkedin[^>]*>/gi) ?? [];
  assert.equal(enlacesLi.length, 1);
  assert.match(enlacesLi[0]!, /href="https:\/\/www\.linkedin\.com\/in\/christian-villarino-cuenca\/"/);
  assert.match(enlacesLi[0]!, /target="_blank"/); assert.match(enlacesLi[0]!, /rel="noopener noreferrer"/);
  assert.match(enlacesLi[0]!, /aria-label="Perfil de LinkedIn de Christian Villarino Cuenca \(se abre en una pestaña nueva\)"/);
  assert.doesNotMatch(h, /github\.com\/|twitter|x\.com\/|instagram|facebook/i, 'sin otros perfiles');
  assert.match(cuerpo, /<h1>Christian Villarino Cuenca<\/h1>/);
  assert.match(texto('sobre-el-creador.html'), /Impulsé Mogavel como proyecto personal y he dirigido su diseño, desarrollo e integración de herramientas de IA/);
  assert.doesNotMatch(cuerpo, /\ba[ñn]os de experiencia|licenciad|graduad|m[aá]ster|certificad|premio|galardon|trabaj[eé] en |Pasaia|Gipuzkoa|\bDNI\b|\bNIF\b|Jas[oó]n|Yondbee|GI Group|Luckia|Mediaset|Holded/i);
  for (const k of ['De dónde vengo', 'Mi evolución', 'Mi experiencia', 'Mi siguiente etapa', 'Mogavel: qué es mío y qué es de las herramientas', 'No soy un experto en IA', 'Periodismo']) assert.match(cuerpo, new RegExp(k));
  assert.match(cuerpo, /href="\/sobre-mogavel\.html#como-se-construyo"/);
  assert.ok(leer('sobre-mogavel.html').includes('id="como-se-construyo"'));
});

test('voz en primera persona del singular: ninguna página pública mezcla el plural («nosotros», «escríbenos», «nuestro»…)', () => {
  const plural = /\b(escr[ií]benos|cu[eé]ntanos|atenderemos|nuestr[oa]s?|nosotros|hemos|podemos|queremos|ofrecemos|recomendamos|elaboramos|organizamos|exploramos|utilizamos|usamos|creemos|ayudamos|garantizamos|eliminaremos)\b/i;
  for (const f of htmls) {
    const t = principal(f).replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(t, plural, `${f}: plural en la voz del proyecto`);
  }
});

test('Sobre Mogavel: modelo del proyecto, «Cómo se construyó», herramientas separadas y sin tecnologías no verificadas', () => {
  const t = texto('sobre-mogavel.html');
  for (const k of ['No vende viajes', 'No gestiona reservas', 'No cobra al usuario', 'No recibe comisiones', 'No muestra publicidad', 'No tiene cuentas de usuario', 'No guarda perfiles personales', 'No ofrece almacenamiento permanente de viajes', 'personal, independiente, gratuito y demostrativo', 'Cómo se construyó Mogavel', 'Asistencia e inteligencia artificial', 'Desarrollo y colaboración', 'Tecnologías y servicios del producto', 'ChatGPT', 'GitHub Actions', 'Node\\.js y TypeScript', 'HTML, CSS y JavaScript', 'siguiendo mis decisiones y directrices', 'No se le atribuye la escritura del código', 'OpenAI Agents SDK', 'Apify', 'Upstash Redis', 'Vercel', 'PDFKit', 'Claude', 'Limitaciones conocidas', 'Reservas tú, con el proveedor', 'impulsor|Lo impulso yo']) assert.match(t, new RegExp(k), `falta «${k}»`);
  assert.doesNotMatch(t, /lo desarrolla y mantiene una persona/);
  // Sin cifras de actividad (commits/cambios) que no se hayan comprobado
  assert.doesNotMatch(t, /\d+\s+(commits|cambios registrados)|m[aá]s de \d+ (commits|cambios)/i);
  // Solo lo verificado: ni Next.js, ni Geoapify como activo, ni ChatGPT/Codex (sin rastro en el repositorio), ni proveedores descartados
  assert.doesNotMatch(principal('sobre-mogavel.html').replace(/<[^>]+>/g, ' '), /Next\.?js|Codex|Geoapify|SerpApi|SearchAPI|Hotelbeds|Tiqets|Booking API/i);
  assert.doesNotMatch(t, /api[_ -]?key|secret|variable de entorno|OPENAI_|APIFY_|UPSTASH_|sk-[A-Za-z0-9]/i, 'no debe revelar información sensible');
  const pkg = JSON.parse(leer('package.json')); const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  for (const d of ['@openai/agents', '@upstash/redis', 'apify-client', 'pdfkit']) assert.ok(deps.includes(d), `${d} ya no está en package.json: la lista de tecnologías dejaría de ser correcta`);
  assert.ok(!deps.includes('next'), 'el proyecto usa Next.js: hay que actualizar la lista de tecnologías');
});

test('condiciones y atribuciones: proyecto gratuito y demostrativo, PDF no vinculante, responsabilidad sin excluir lo irrenunciable, sin Geoapify', () => {
  const c = texto('condiciones.html');
  assert.match(c, /gratuito y demostrativo/); assert.match(c, /orientativos/); assert.match(c, /no es una reserva, ni una oferta contractual/i);
  assert.match(c, /directamente en las webs de los proveedores/);
  assert.match(c, /no excluye ni limita la responsabilidad que la ley no permita/);
  assert.doesNotMatch(c, /14 a[ñn]os|menores de 14|exclusi[oó]n total de responsabilidad|en ning[uú]n caso (ser[eé]|me hago) responsable/i);
  assert.doesNotMatch(texto('atribuciones.html'), /Geoapify|OpenStreetMap|OSM/i);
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

test('servidor de revisión local: sirve la web y el catálogo sin credenciales, y el chat real queda desactivado', async () => {
  const { spawn } = await import('node:child_process');
  const puerto = 3900 + Math.floor(Math.random() * 90);
  const env = { ...process.env, PORT: String(puerto), OPENAI_API_KEY: '', APIFY_TOKEN: '' };
  // Mismos argumentos de Node que el proceso de esta prueba (incluido el cargador de TypeScript con el que se ejecuta): así no hay
  // rutas propias de ningún equipo y funciona igual con `npm test` (tsx) en local y en CI.
  const hijo = spawn(process.execPath, [...process.execArgv, 'scripts/revision-local.ts'], { cwd: root, env });
  let errores = '';
  hijo.stderr.on('data', (d: Buffer) => { errores += String(d); });
  try {
    let listo = false; hijo.stdout.on('data', (d: Buffer) => { if (String(d).includes('revisión local')) listo = true; });
    for (let i = 0; i < 100 && !listo; i++) await new Promise((r) => setTimeout(r, 100));
    // Si no arranca, el mensaje incluye el error original del proceso (antes solo decía «no arrancó»).
    assert.ok(listo, `el servidor de revisión no arrancó. Error del proceso: ${errores.trim().slice(0, 800) || '(sin salida de error)'}`);
    const base = `http://127.0.0.1:${puerto}`;
    for (const u of ['/', '/sobre-mogavel.html', '/sobre-el-creador.html', '/privacidad.html', '/paginas.css']) assert.equal((await fetch(base + u)).status, 200, u);
    const geo: any = await (await fetch(`${base}/api/geo?q=barce`)).json();
    assert.ok(geo.ok && geo.total > 0);
    const chat = await fetch(`${base}/api/chat`, { method: 'POST', body: '{}' });
    assert.equal(chat.status, 503); assert.match(((await chat.json()) as any).error, /desactivados|créditos/);
  } finally { hijo.kill(); }
});
