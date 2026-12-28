// Enlaces y pies de página comunes de Mogavel. Una sola fuente para index.html, resultados.html, las páginas de información
// (scripts/generar-paginas-info.mjs) y las páginas de destino (scripts/generar-destinos.mjs, scripts/aplicar-pie-comun.mjs).

export const ENLACES_PIE = [
  ['Sobre Mogavel', '/sobre-mogavel.html'],
  ['Sobre el creador', '/sobre-el-creador.html'],
  ['Contacto', '/contacto.html'],
  ['Privacidad', '/privacidad.html'],
  ['Cookies', '/cookies.html'],
  ['Condiciones de uso', '/condiciones.html'],
  ['Atribuciones', '/atribuciones.html'],
];

export const ENLACES_NAV = [
  ['Inicio', '/index.html#inicio'],
  ['Cómo funciona', '/index.html#como-funciona'],
  ['Planifica tu viaje', '/index.html#planifica-tu-viaje'],
  ['Sobre Mogavel', '/sobre-mogavel.html'],
  ['Sobre el creador', '/sobre-el-creador.html'],
];

const lista = (enlaces, actual) => enlaces.map(([t, h]) => `<a href="${h}"${h === actual ? ' aria-current="page"' : ''}>${t}</a>`).join('');

/** Cabecera común de las páginas de información (misma que la portada: logotipo, enlaces, menú móvil y botón de planificar). */
export function cabecera(actual = '') {
  return `<header>
  <nav class="nav wrap" aria-label="Navegación principal">
    <a class="brand" href="/" aria-label="Mogavel, inicio"><img class="brand-logo" src="/brand/mogavel-logo.png" alt="Mogavel" width="96" height="64" decoding="async"></a>
    <div class="nav-links">${lista(ENLACES_NAV, actual)}</div>
    <details class="nav-menu"><summary aria-label="Abrir el menú">Menú</summary><div class="nav-menu-panel">${lista([...ENLACES_NAV, ['Contacto', '/contacto.html']], actual)}</div></details>
    <a class="login" href="/index.html#inicio">Planificar viaje</a>
  </nav>
</header>`;
}

/** Pie completo (portada, resultados y páginas de información). */
export function pieCompleto(actual = '') {
  return `<footer><div class="footer-inner wrap"><span class="footer-brand"><img class="footer-logo" src="/brand/mogavel-logo.png" alt="Mogavel" width="78" height="52" loading="lazy" decoding="async"></span><span>Viajes pensados para ti.</span><nav class="footer-links" aria-label="Información sobre Mogavel, legal y contacto">${lista(ENLACES_PIE, actual)}</nav></div><p class="footer-atribucion wrap">Datos geográficos de <a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a> (licencia <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, con modificaciones: normalización, índice propio y asociación de aeropuertos) y <a href="https://ourairports.com/" target="_blank" rel="noopener">OurAirports</a> (dominio público). <a href="/atribuciones.html">Todas las atribuciones</a>.</p></footer>`;
}

/** Pie ligero de las páginas de destino (su hoja de estilos es propia): mismo conjunto de enlaces. */
export const CSS_PIE_SIMPLE = 'footer .legal-links{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;font-size:12px}footer .legal-links a{color:#68798b;text-decoration:underline}footer .legal-links a:hover{color:#142b48}';
export function pieSimple() {
  return `<footer><div class="wrap">Mogavel · Tu próxima aventura empieza con una idea. <a href="/#inicio">Volver al inicio</a><nav class="legal-links" aria-label="Información sobre Mogavel, legal y contacto">${lista(ENLACES_PIE, '')}</nav></div></footer>`;
}
