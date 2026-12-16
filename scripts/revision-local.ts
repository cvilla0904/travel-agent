// Servidor de REVISIÓN LOCAL de Mogavel: sirve la web real (páginas, scripts, estilos, imágenes propias) en tu ordenador
// sin llamar a OpenAI, Apify, Upstash ni Geoapify y sin consumir créditos.
//
//   npx tsx scripts/revision-local.ts            → solo la web (modo recomendado para revisar páginas, textos, navegación y diseño)
//   npx tsx scripts/revision-local.ts --demo     → además, un recorrido de planificación con DATOS DE PRUEBA para ver el flujo completo
//                                                   (formulario → resultados → selección → presupuesto → PDF). Los datos son SIMULADOS.
//   PORT=4000 npx tsx scripts/revision-local.ts  → otro puerto (por defecto 3000)
//
// Qué NO hace: no busca vuelos, hoteles ni actividades reales, no usa la IA real y no guarda nada fuera de la memoria del proceso.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const demo = process.argv.includes('--demo');
const puerto = Number(process.env.PORT) || 3000;

const TIPOS: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

/** Mismo mapa de rutas que vercel.json: páginas en la raíz, scripts y estilos en public/. */
function archivoDe(url: string): string {
  if (url === '/') return 'index.html';
  if (/^\/[\w-]+\.html$/.test(url)) return url.slice(1);
  if (/^\/[\w-]+\.(js|css)$/.test(url)) return 'public' + url;
  if (url === '/travel-agent-illustration.jpg') return 'travel-agent-illustration.jpg';
  if (/^\/destinos\/[\w-]+\.svg$/.test(url)) return 'public' + url;
  if (/^\/brand\/[\w.-]+$/.test(url)) return 'public' + url;
  if (url === '/favicon.ico') return 'public/brand/favicon.ico';
  if (url === '/manifest.webmanifest') return 'public/brand/manifest.webmanifest';
  return '';
}

const leerCuerpo = (q: http.IncomingMessage) => new Promise<string>((ok) => { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => ok(b)); });
const json = (r: http.ServerResponse, status: number, cuerpo: unknown) => { r.statusCode = status; r.setHeader('content-type', 'application/json; charset=utf-8'); r.end(JSON.stringify(cuerpo)); };

// ── API ──
let apiDemo: null | ((url: URL, q: http.IncomingMessage, r: http.ServerResponse) => Promise<boolean>) = null;
if (demo) {
  const { respuestaInicial, RUTA } = await import('../test/utils/ruta-colombia.ts');
  const { esPeticionPdf, respuestaPeticionPdf } = await import('../src/services/peticion-pdf.ts');
  const { atenderPdf, cabecerasPdf } = await import('../src/services/pdf-endpoint.ts');
  const { guardarResultados } = await import('../src/services/resultados-verificables.ts');
  const memoria = new Map<string, unknown>();
  const almacen = { get: async (k: string) => memoria.get(k) ?? null, set: async (k: string, v: unknown) => { memoria.set(k, v); } };
  await almacen.set('travel:route:r-col', RUTA);
  const inicial: any = await respuestaInicial();
  apiDemo = async (url, q, r) => {
    if (url.pathname === '/api/chat' && q.method === 'POST') {
      const cu = JSON.parse((await leerCuerpo(q)) || '{}');
      if (esPeticionPdf(String(cu.message ?? ''))) { json(r, 200, respuestaPeticionPdf()); return true; }
      await guardarResultados(almacen, String(cu.sessionId), inicial);
      json(r, 200, { response: '[MODO DEMOSTRACIÓN — datos de prueba simulados; no son resultados de proveedores ni de la IA] Ruta de ejemplo por Colombia (Bogotá, Medellín, Cartagena y Eje Cafetero). Puedes elegir vuelos, hoteles y actividades, ver el presupuesto y descargar el PDF.', resultados: inicial });
      return true;
    }
    if (url.pathname === '/api/pdf' && q.method === 'POST') {
      const res: any = await atenderPdf(JSON.parse((await leerCuerpo(q)) || '{}'), almacen);
      if (res.status !== 200) { json(r, res.status, { error: res.error }); return true; }
      for (const [k, v] of Object.entries(cabecerasPdf(res))) r.setHeader(k, v as string);
      r.statusCode = 200; r.end(res.pdf); return true;
    }
    return false;
  };
}

const srv = http.createServer(async (q, r) => {
  const url = new URL(q.url || '/', 'http://localhost');
  try {
    if (url.pathname === '/api/geo') {
      // Autocompletado de destinos: catálogo local (sin llamadas externas).
      const { crearHandler } = await import('../api/geo.ts');
      const { Catalogo, fuenteEnDisco } = await import('../src/geo/catalogo.ts');
      const handler = crearHandler(() => (globalThis as any).__catalogo ??= new Catalogo(fuenteEnDisco()));
      const res: any = { setHeader: (k: string, v: string) => r.setHeader(k, v), status: (c: number) => ({ json: (b: unknown) => json(r, c, b) }) };
      return void handler({ method: q.method, query: Object.fromEntries(url.searchParams) }, res);
    }
    if (url.pathname.startsWith('/api/')) {
      if (apiDemo && (await apiDemo(url, q, r))) return;
      return json(r, 503, { error: demo ? 'Ruta no disponible en el modo demostración.' : 'Modo revisión local: el chat y las búsquedas reales necesitan claves de OpenAI y Apify y consumen créditos, así que están desactivados. Arranca con --demo para recorrer el flujo con datos de prueba.' });
    }
    const archivo = archivoDe(url.pathname);
    const ruta = archivo ? path.join(raiz, archivo) : '';
    if (!ruta || !fs.existsSync(ruta)) { r.statusCode = 404; r.end('No encontrado'); return; }
    r.setHeader('content-type', TIPOS[path.extname(ruta)] || 'text/plain');
    r.end(fs.readFileSync(ruta));
  } catch (e) {
    console.error(e); json(r, 500, { error: 'Error interno del servidor de revisión.' });
  }
});

srv.listen(puerto, '127.0.0.1', () => {
  console.log(`\nMogavel (revisión local) → http://localhost:${puerto}`);
  console.log(demo ? 'Modo DEMOSTRACIÓN: el chat devuelve una ruta de ejemplo con DATOS DE PRUEBA simulados (no son resultados reales).' : 'Modo solo web: las búsquedas y el chat reales están desactivados (sin créditos).');
  console.log('No se usa OpenAI, Apify, Upstash ni Geoapify. Ctrl+C para parar.\n');
});
