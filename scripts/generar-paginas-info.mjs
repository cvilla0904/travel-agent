// Genera las páginas de información de Mogavel (raíz del repositorio) a partir de los textos de este fichero.
// Uso: node scripts/generar-paginas-info.mjs
// Los textos legales describen el funcionamiento REAL (auditoría técnica del 16/12/2026). Lo no comprobado se dice como tal.
// Los datos que necesitan confirmación del titular están en docs/LEGAL-PENDIENTES.md.
import fs from 'node:fs';
import path from 'node:path';
import { cabecera, pieCompleto } from './pie-comun.mjs';

const raiz = path.resolve(import.meta.dirname, '..');
export const CORREO = 'holamogavel@gmail.com';
// Nombre público del responsable (decisión editorial aprobada). Único punto donde se define.
export const NOMBRE = 'Christian Villarino Cuenca';
export const ACTUALIZADO = '16 de diciembre de 2026';
const mail = `<a href="mailto:${CORREO}">${CORREO}</a>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function tabla(cabeceras, filas) {
  return `<div class="pg-tabla-envoltura"><table class="pg-tabla"><thead><tr>${cabeceras.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((c, i) => `<td data-label="${cabeceras[i]}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function pagina({ fichero, titulo, descripcion, kicker, h1, intro, secciones, meta, indice = true }) {
  const cuerpo = secciones.map((s) => `<section id="${s.id}"><h2>${s.titulo}</h2>${s.html}</section>`).join('\n');
  const toc = indice && secciones.length > 3
    ? `<aside class="pg-indice" aria-label="En esta página"><strong>En esta página</strong>${secciones.map((s) => `<a href="#${s.id}">${s.titulo}</a>`).join('')}</aside>`
    : '';
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="theme-color" content="#f8f5ef">
  <title>${esc(titulo)} · Mogavel</title>
  <meta name="description" content="${esc(descripcion)}">
  <link rel="icon" href="/favicon.ico" sizes="any">
  <link rel="icon" type="image/png" sizes="32x32" href="/brand/favicon-32.png">
  <link rel="icon" type="image/png" sizes="192x192" href="/brand/icon-192.png">
  <link rel="apple-touch-icon" href="/brand/apple-touch-icon.png">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="stylesheet" href="/paginas.css">
</head>
<body>
${cabecera(`/${fichero}`)}
<main>
  <section class="pg-hero"><div class="wrap"><span class="pg-kicker">${kicker}</span><h1>${h1}</h1><p class="pg-intro">${intro}</p>${meta ? `<p class="pg-meta">${meta}</p>` : ''}</div></section>
  <div class="pg-body"><div class="wrap pg-grid${toc ? '' : ' sin-indice'}"><div class="prose">
${cuerpo}
  </div>${toc}</div></div>
</main>
${pieCompleto(`/${fichero}`)}
</body>
</html>
`;
}

const ver = `Última actualización: ${ACTUALIZADO}.`;


// ── Piezas visuales reutilizables ──
const etapas = (lista) => `<ol class="pg-timeline">${lista.map(([cuando, titulo, texto]) => `<li class="pg-etapa"><span class="pg-cuando">${cuando}</span><h3>${titulo}</h3><p>${texto}</p></li>`).join('')}</ol>`;
const tarjetas = (lista) => `<div class="pg-cards">${lista.map(([t, p]) => `<div class="pg-card"><h3>${t}</h3><p>${p}</p></div>`).join('')}</div>`;
const checks = (lista) => `<ul class="pg-checks">${lista.map((t) => `<li>${t}</li>`).join('')}</ul>`;
const chips = (titulo, intro, lista) => `<div class="pg-grupo"><h3>${titulo}</h3><p class="pg-grupo-intro">${intro}</p><ul class="pg-herr">${lista.map(([n, d]) => `<li><strong>${n}</strong><span>${d}</span></li>`).join('')}</ul></div>`;

export const PAGINAS = [
  // ───────────────────────────────────────────── SOBRE MOGAVEL
  {
    fichero: 'sobre-mogavel.html',
    titulo: 'Sobre Mogavel',
    descripcion: 'Mogavel es un proyecto personal, gratuito y demostrativo para planificar viajes con inteligencia artificial: qué hace, cómo se construyó y con qué herramientas.',
    kicker: 'Sobre Mogavel',
    h1: 'Un planificador de viajes con IA, construido como proyecto personal.',
    intro: 'Mogavel es una herramienta gratuita y demostrativa: introduces los datos de tu viaje, busca vuelos, hoteles y actividades, la IA organiza una propuesta con itinerario y presupuesto, y puedes descargarla en PDF.',
    secciones: [
      {
        id: 'que-es', titulo: 'Qué es Mogavel',
        html: `<p>Mogavel es un proyecto <strong>personal, independiente, gratuito y demostrativo</strong>. Lo impulso yo, ${NOMBRE}, para que cualquiera pueda probar una herramienta de planificación de viajes con inteligencia artificial, sin registrarse y sin pagar.</p>
<p>No es una agencia de viajes ni una plataforma de contratación, y no pertenece a ninguna empresa. Si algo te interesa, puedes abrir voluntariamente el enlace del proveedor y reservar directamente con él.</p>`,
      },
      {
        id: 'por-que-nace', titulo: 'Por qué nace y qué problema intenta resolver',
        html: `<p>Planificar un viaje suele significar abrir muchas pestañas a la vez: vuelos en un sitio, hoteles en otro, actividades en un tercero, y un presupuesto que hay que ir sumando a mano. Cada decisión depende de las demás —las fechas condicionan los vuelos, los vuelos el alojamiento, el alojamiento lo que puedes visitar— y es fácil perder el hilo.</p>
<p>Mogavel nace de una iniciativa personal: quise comprobar si un asistente de inteligencia artificial podía reunir ese trabajo en un único sitio —entender lo que quieres, consultar fuentes reales, ordenar la ruta y mantener el presupuesto a la vista— sin quitarte las decisiones.</p>`,
      },
      {
        id: 'como-funciona', titulo: 'Cómo funciona',
        html: `<div class="pg-cards">
<div class="pg-card"><span class="pg-num">1</span><h3>Cuentas tu viaje</h3><p>Introduces destino, fechas, quién viaja, presupuesto e intereses, o simplemente una idea.</p></div>
<div class="pg-card"><span class="pg-num">2</span><h3>Mogavel busca</h3><p>Consulta vuelos, hoteles y actividades a través de sus proveedores.</p></div>
<div class="pg-card"><span class="pg-num">3</span><h3>La IA lo organiza</h3><p>Propone un itinerario, ordena las etapas y calcula un presupuesto con lo que has elegido.</p></div>
<div class="pg-card"><span class="pg-num">4</span><h3>Ajustas y descargas</h3><p>Pides cambios al asistente, eliges opciones y descargas tu viaje en PDF.</p></div>
<div class="pg-card"><span class="pg-num">5</span><h3>Reservas tú, con el proveedor</h3><p>Si quieres, abres el enlace del proveedor y reservas directamente con él. Mogavel no interviene.</p></div>
</div>`,
      },
      {
        id: 'que-puedes-hacer', titulo: 'Qué puedes hacer hoy',
        html: `<p>Mogavel no es una maqueta: es una aplicación que funciona de principio a fin. Hoy permite:</p>
${checks([
  'Introducir los datos del viaje con el formulario o con texto libre, con una o varias ciudades (hasta 12 paradas).',
  'Buscar vuelos (Google Flights), hoteles (Google Hotels) y actividades (Civitatis).',
  'Que la IA organice una propuesta con itinerario día a día por ciudades.',
  'Cambiar la ruta y la selección conversando con el asistente.',
  'Ver un presupuesto con los vuelos, alojamientos y actividades que has elegido.',
  'Descargar tu viaje en PDF.',
  'Abrir los enlaces de los proveedores para reservar directamente con ellos.',
])}`,
      },
      {
        id: 'limites-conocidos', titulo: 'Limitaciones conocidas',
        html: `<p>Lo que funciona tiene límites, y prefiero decirlos:</p>
<ul>
<li><strong>Los resultados dependen de los proveedores.</strong> Si un dato no llega (un precio, por ejemplo), no se rellena ni se inventa. Si una búsqueda tarda demasiado, puede mostrarse un resultado parcial.</li>
<li><strong>Una sola fuente por categoría.</strong> Los hoteles vienen de Google Hotels, los vuelos de Google Flights y las actividades solo de Civitatis. Si una fuente falla, ese apartado queda sin resultados: no se sustituye por datos de otro origen.</li>
<li><strong>Todo es orientativo.</strong> Precios, disponibilidad e itinerarios pueden cambiar o contener errores; conviene comprobar cada detalle con el proveedor antes de reservar.</li>
<li><strong>El PDF es un documento de planificación.</strong> El enlace de descarga caduca a los 30 minutos y, si recargas la página, hay que generarlo de nuevo.</li>
<li><strong>Pruebas en móvil.</strong> La adaptación a móvil se ha comprobado en navegadores emulados, no en todos los dispositivos reales.</li>
</ul>`,
      },
      {
        id: 'inteligencia-artificial', titulo: 'Cómo utiliza la inteligencia artificial',
        html: `<p>Un asistente coordinador y varios agentes especializados (vuelos, hoteles y actividades), construidos con el OpenAI Agents SDK, interpretan lo que escribes, deciden qué buscar, organizan la ruta y explican las opciones. Los precios, horarios y disponibilidad que ves proceden de los proveedores consultados; el asistente está configurado para trabajar con esos datos y no inventar importes ni disponibilidad.</p>
<div class="pg-aviso"><p><strong>La IA puede equivocarse.</strong> Comprueba siempre los detalles en la página del proveedor antes de reservar.</p></div>
<p>La IA también ha intervenido en la construcción del proyecto: lo cuento con detalle en la sección siguiente.</p>`,
      },
      {
        id: 'como-se-construyo', titulo: 'Cómo se construyó Mogavel',
        html: `<p>Mogavel lo he dirigido yo y lo he construido con ayuda de herramientas de IA. Esto es lo que consta en el historial del proyecto: el primer registro del historial es del 6 de octubre de 2026 y el trabajo continúa en diciembre.</p>
${etapas([
  ['Octubre 2026', 'La idea y el primer prototipo', 'Partí de una pregunta: ¿puede un asistente reunir vuelos, hoteles y actividades en una sola propuesta? Las primeras versiones ya mostraban resultados de viaje a partir de una conversación.'],
  ['Octubre 2026', 'Definir el producto', 'Decidí cómo debía comportarse: formulario y texto libre se combinan en una sola petición; cada categoría tiene una única fuente; los huecos no se rellenan con datos de otro origen; y quien usa Mogavel decide y reserva con el proveedor.'],
  ['Octubre – noviembre 2026', 'Arquitectura', 'Una web sin framework (HTML, CSS y JavaScript), funciones en Vercel y un coordinador de IA (el «Travel Manager») con agentes de vuelos, hoteles y actividades. Herramientas para planificar y cambiar la ruta, actualizar la selección y crear el itinerario. Redis guarda el estado temporal de la sesión.'],
  ['Octubre – noviembre 2026', 'Integrar los proveedores', 'Los vuelos pasaron a buscarse en Google Flights con Apify a mediados de octubre. Los hoteles probaron varias fuentes antes de quedarse con Google Hotels, también con Apify, a finales de noviembre. Las actividades se quedaron solo con Civitatis. Añadí límites de gasto por búsqueda.'],
  ['Noviembre 2026', 'Un catálogo propio de destinos', 'El autocompletado de destinos usa un catálogo propio de unas 3.500 ciudades, construido con datos abiertos de GeoNames y OurAirports, sin llamadas externas.'],
  ['Diciembre 2026', 'Chat, rutas e itinerarios', 'Rutas con varias ciudades (hasta 12 paradas), cambios de ruta desde el chat, selección acumulativa por destino e itinerario diario por tramos con traslados y tiempo libre.'],
  ['Diciembre 2026', 'Presupuesto y PDF', 'Un desglose económico único (vuelos, alojamiento por destino, actividades) y un PDF generado en el servidor, que comprueba que lo elegido procede de la búsqueda real y de la ruta vigente.'],
  ['Octubre – diciembre 2026', 'Pruebas, correcciones y mejoras', 'Más de mil pruebas automáticas y comprobaciones en cada cambio. En diciembre hice una revisión por fases (presupuesto, PDF, enlaces largos, adaptación móvil, textos legales). Quedan dos fallos antiguos de pruebas documentados que aún no he resuelto.'],
])}
<h3>Retos que han aparecido</h3>
${tarjetas([
  ['Proveedores cambiantes', 'Una fuente que fallaba o se agotaba obligó a cambiar de proveedor varias veces, sobre todo en hoteles y vuelos.'],
  ['Tiempos de espera', 'Buscar en varios destinos tarda: las búsquedas de hoteles y actividades se hacen en paralelo y con límites de espera.'],
  ['Nombres que se repiten', 'Ciudades con el mismo nombre, como Cartagena en Colombia y en España, exigieron comprobar la ubicación antes de aceptar un resultado.'],
  ['Datos incompletos', 'Cuando un proveedor no da un dato, la web lo dice en lugar de inventarlo.'],
  ['Presupuestos coherentes', 'Sumar vuelos, alojamiento y actividades por persona y por viajero sin duplicar importes requirió varias correcciones.'],
  ['Un PDF fiable', 'Evitar que un PDF mezcle datos de una ruta anterior obligó a guardar en el servidor cuál es la ruta vigente de cada sesión.'],
])}`,
      },
      {
        id: 'herramientas', titulo: 'Herramientas y tecnologías',
        html: `<p>Separo tres cosas: la IA que me ha asistido, las herramientas con las que he trabajado y lo que forma parte de la aplicación.</p>
${chips('Asistencia e inteligencia artificial', 'Herramientas de IA que he usado mientras construía el proyecto. Las decisiones sobre qué hacer y cómo debía comportarse Mogavel las he tomado yo.', [
  ['ChatGPT', 'Asistente de IA que he usado como apoyo durante el proyecto. No se le atribuye la escritura del código de la aplicación.'],
  ['Claude', 'Asistente de IA que ha participado en la generación y modificación del código y de las pruebas, siguiendo mis decisiones y directrices.'],
])}
${chips('Desarrollo y colaboración', 'Lo que sirve para guardar, revisar y comprobar el trabajo.', [
  ['GitHub', 'Control de versiones y registro de los cambios del proyecto.'],
  ['GitHub Actions', 'Comprobaciones automáticas en cada cambio.'],
  ['Playwright', 'Pruebas automáticas en navegador.'],
])}
${chips('Tecnologías y servicios del producto', 'Lo que forma parte de Mogavel y funciona cuando lo usas.', [
  ['OpenAI Agents SDK', 'Agentes de IA que interpretan lo que escribes y organizan la propuesta.'],
  ['Node.js y TypeScript', 'Código del servidor y de las herramientas del asistente.'],
  ['Apify', 'Ejecuta las búsquedas de vuelos (Google Flights), hoteles (Google Hotels) y actividades (Civitatis).'],
  ['Upstash Redis', 'Almacenamiento temporal de la sesión.'],
  ['Vercel', 'Alojamiento de la web y de las funciones.'],
  ['HTML, CSS y JavaScript', 'La web, sin framework.'],
  ['PDFKit', 'Generación del PDF.'],
])}
<p>La lista recoge lo que interviene en la versión actual. Cada servicio externo trata datos según sus propias condiciones; las explico en la <a href="/privacidad.html">política de privacidad</a>.</p>`,
      },
      {
        id: 'lo-que-no-hace', titulo: 'Lo que Mogavel no hace',
        html: `<ul class="pg-no">
<li>No vende viajes</li><li>No gestiona reservas</li><li>No cobra al usuario</li><li>No recibe comisiones</li>
<li>No muestra publicidad</li><li>No tiene cuentas de usuario</li><li>No guarda perfiles personales</li><li>No ofrece almacenamiento permanente de viajes</li>
</ul>
<p>La información de la sesión se conserva solo de forma temporal, como explico en la <a href="/privacidad.html#almacenamiento">política de privacidad</a>.</p>`,
      },
      {
        id: 'personal', titulo: 'Un proyecto personal e independiente',
        html: `<p>Mogavel no depende de ninguna agencia ni de ningún proveedor de viajes. Puedes conocer quién está detrás en <a href="/sobre-el-creador.html">Sobre el creador</a> o escribirme a ${mail}.</p>
<a class="pg-cta" href="/index.html#inicio">Planificar un viaje <span>→</span></a>`,
      },
    ],
  },

  // ───────────────────────────────────────────── SOBRE EL CREADOR
  {
    fichero: 'sobre-el-creador.html',
    titulo: 'Sobre el creador',
    descripcion: `${NOMBRE}: quién está detrás de Mogavel, de dónde vengo y por qué lo he creado.`,
    kicker: 'Sobre el creador',
    h1: NOMBRE,
    intro: 'Impulsé Mogavel como proyecto personal y he dirigido su diseño, desarrollo e integración de herramientas de IA.',
    secciones: [
      {
        id: 'quien', titulo: 'Quién está detrás',
        html: `<div class="pg-perfil"><div class="pg-marca" aria-hidden="true">✦</div><p>Mogavel es un proyecto personal con el que he querido construir una herramienta que funcione de verdad usando inteligencia artificial. Aquí cuento de dónde vengo, qué he hecho yo y qué han hecho las herramientas.</p></div>`,
      },
      {
        id: 'de-donde-vengo', titulo: 'De dónde vengo',
        html: `<p>Mi formación parte del Periodismo y mi trayectoria inicial está en la comunicación y los medios.</p>`,
      },
      {
        id: 'evolucion', titulo: 'Mi evolución',
        html: `<p>Con el tiempo pasé de la comunicación y los medios al marketing digital y, después, a la gestión y dirección de equipos de trabajo en diferentes sectores.</p>`,
      },
      {
        id: 'experiencia', titulo: 'Mi experiencia',
        html: `<p>He trabajado en ámbitos como la comunicación, el marketing digital, la formación, la atención al cliente y las operaciones. En ellos he liderado equipos, coordinado personas, mejorado procesos y gestionado servicios.</p>
<ul class="pg-etiquetas"><li>Liderazgo de equipos</li><li>Coordinación de personas</li><li>Operaciones</li><li>Formación</li><li>Atención al cliente</li><li>Mejora de procesos</li></ul>`,
      },
      {
        id: 'siguiente-etapa', titulo: 'Mi siguiente etapa',
        html: `<p>Ahora estoy dando un paso hacia la inteligencia artificial: aprendo, experimento y construyo proyectos prácticos para ganar experiencia real en el diseño y desarrollo de soluciones basadas en IA.</p>
<div class="pg-aviso"><p><strong>No soy un experto en IA.</strong> Estoy en esa etapa de aprendizaje, y Mogavel forma parte de ella.</p></div>`,
      },
      {
        id: 'mogavel', titulo: 'Mogavel: qué es mío y qué es de las herramientas',
        html: `<p>La idea de Mogavel surgió de un problema muy común —planificar un viaje con decenas de pestañas abiertas— y de querer comprobar si la IA podía ayudar a resolverlo. Para convertirla en una aplicación funcional hubo que definir el producto, diseñar su arquitectura, integrar proveedores de vuelos, hoteles y actividades, incorporar agentes de IA, construir el chat y la planificación de rutas, generar el PDF y probarlo todo. El proceso, con fechas y retos, está en <a href="/sobre-mogavel.html#como-se-construyo">Cómo se construyó Mogavel</a>.</p>
<div class="pg-cards">
<div class="pg-card"><h3>Lo que hago yo</h3><p>Impulsar el proyecto, decidir qué debe hacer y cómo debe comportarse, pedir y dirigir los cambios, revisar los resultados y las pruebas, y decidir qué se acepta.</p></div>
<div class="pg-card"><h3>Lo que hacen las herramientas de IA</h3><p>Dentro de Mogavel, la IA organiza las propuestas con datos de los proveedores. En el desarrollo, Claude ha participado en la generación y modificación del código y de las pruebas, siguiendo mis decisiones y directrices; su participación consta en el historial del proyecto. También he usado ChatGPT como asistente de apoyo.</p></div>
</div>
<p>Mi papel es el de impulsor y responsable del proyecto: no he escrito yo todo el código, y no quiero dar a entender lo contrario.</p>`,
      },
      {
        id: 'contacto', titulo: 'Hablemos',
        html: `<p>Si quieres comentarme una idea, un error o una sugerencia, escríbeme:</p><p><a class="pg-contacto" href="mailto:${CORREO}">${CORREO}</a></p>
<p class="pg-redes"><a class="pg-linkedin" href="https://www.linkedin.com/in/christian-villarino-cuenca/" target="_blank" rel="noopener noreferrer" aria-label="Perfil de LinkedIn de ${NOMBRE} (se abre en una pestaña nueva)"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"/></svg></a></p>`,
      },
    ],
  },

  // ───────────────────────────────────────────── CONTACTO
  {
    fichero: 'contacto.html',
    titulo: 'Contacto',
    descripcion: 'Cómo contactar con Mogavel: sugerencias, errores y solicitudes sobre tus datos.',
    kicker: 'Contacto',
    h1: 'Escríbeme.',
    intro: 'Mogavel es un proyecto personal: los mensajes los leo yo.',
    indice: false,
    secciones: [
      {
        id: 'correo', titulo: 'Correo de contacto',
        html: `<p><a class="pg-contacto" href="mailto:${CORREO}">${CORREO}</a></p>
<p>Puedes escribirme para comentar una sugerencia, avisar de un error o hacerme una consulta sobre el proyecto.</p>`,
      },
      {
        id: 'datos', titulo: 'Si me escribes por tus datos personales',
        html: `<p>Para ejercer tus derechos (acceso, rectificación, supresión u otros) sobre lo que Mogavel pueda conservar de tu planificación, escríbeme a ${mail} indicando qué quieres hacer. Mogavel <strong>no tiene cuentas de usuario</strong>, así que identifico una sesión por su <strong>identificador de sesión</strong>, un código que genera tu navegador.</p>
<p>Ese identificador se guarda en tu navegador, en el almacenamiento de sesión (<code>sessionStorage</code>), en la clave <code>mogavel:search:v1</code>, campo <code>sessionId</code>, mientras mantengas abierta la pestaña donde planificaste el viaje. Si ya la has cerrado, puede resultar más difícil localizar tu sesión y podría pedirte información adicional para intentar identificarla; no puedo asegurar que sea posible. Los datos temporales de Mogavel caducan solos, como explico en la <a href="/privacidad.html#almacenamiento">política de privacidad</a>.</p>
<p>No incluyas en el mensaje datos que no sean necesarios (pasaportes, documentos, tarjetas…).</p>`,
      },
      {
        id: 'mas', titulo: 'Más información',
        html: `<ul><li><a href="/privacidad.html">Política de privacidad</a></li><li><a href="/cookies.html">Política de cookies</a></li><li><a href="/condiciones.html">Condiciones de uso</a></li></ul>`,
      },
    ],
  },

  // ───────────────────────────────────────────── PRIVACIDAD
  {
    fichero: 'privacidad.html',
    titulo: 'Política de privacidad',
    descripcion: 'Qué datos trata Mogavel, dónde se guardan, quién interviene y qué puedes pedirme sobre tus datos.',
    kicker: 'Privacidad',
    h1: 'Política de privacidad',
    intro: 'Mogavel no tiene cuentas ni te pide nombre, correo o pago. Aun así, para planificar tu viaje trata lo que escribes y lo comparte con los proveedores que hacen posible el servicio. Aquí explico qué se sabe, qué depende de otros y qué está todavía por comprobar.',
    meta: ver,
    secciones: [
      {
        id: 'responsable', titulo: '1. Quién es el responsable',
        html: `<p>El responsable del tratamiento de los datos del planificador es <strong>${NOMBRE}</strong>, persona física titular del proyecto Mogavel, que lo mantiene a título personal y sin ánimo comercial. Puedes contactar conmigo en ${mail}.</p>`,
      },
      {
        id: 'datos', titulo: '2. Qué datos se tratan y quién los recibe',
        html: `<p>Mogavel no solicita nombre, correo electrónico, teléfono, datos de pago ni documentos de identidad, y no existe registro de usuarios. Distingo tres tipos de datos:</p>
${tabla(['Tipo', 'Qué es', 'Quién lo recibe'], [
  ['Lo que introduces en el planificador', 'Destino, fechas, número de viajeros, presupuesto, intereses, tu selección y los mensajes que escribes al chat.', 'Mogavel (almacenamiento temporal en Upstash) y OpenAI, que recibe tus mensajes, el contexto del viaje y los resultados necesarios para responder.'],
  ['Lo que se envía a los proveedores para buscar', 'Parámetros de búsqueda: origen y destino, fechas, número de viajeros y tipos de actividad. No incluyen tus mensajes del chat.', 'Apify, que ejecuta las búsquedas en Google Flights, Google Hotels y Civitatis.'],
  ['Lo que aparece en registros técnicos', 'Dirección IP, navegador y páginas solicitadas, y registros de funcionamiento que pueden incluir destino, fechas, número de viajeros y parámetros de las búsquedas. Según la revisión del código, no incluyen tus mensajes ni el identificador de sesión.', 'Vercel (alojamiento y funciones) y, según los datos de cada búsqueda, los proveedores.'],
])}
<p>Además, tu navegador genera un <strong>identificador de sesión</strong> aleatorio, sin datos personales, que asocia la conversación y los resultados a tu sesión sin necesidad de cuenta.</p>
<div class="pg-aviso"><p><strong>No escribas datos personales sensibles en el chat.</strong> El texto que escribes se envía a un proveedor de IA (OpenAI). No incluyas nombres completos, números de documento, datos de salud, tarjetas ni cualquier información que no quieras compartir.</p></div>`,
      },
      {
        id: 'finalidad', titulo: '3. Para qué se usan y base jurídica prevista',
        html: `<p>Los datos se usan para prestar el servicio que solicitas: buscar opciones, organizar el viaje, calcular el presupuesto y generar el PDF. No se usan para publicidad, no se venden y no se elaboran perfiles. No tomo decisiones automatizadas con efectos jurídicos sobre ti; la IA propone y decides tú.</p>
<p>La base jurídica prevista es doble: la prestación del servicio que solicitas al usarlo (art. 6.1.b del RGPD) y, para los registros técnicos necesarios para el funcionamiento y la seguridad, el interés legítimo (art. 6.1.f). Son las bases que considero aplicables; no he obtenido validación jurídica profesional de esta valoración.</p>`,
      },
      {
        id: 'almacenamiento', titulo: '4. Dónde se guarda y cuánto tiempo',
        html: `<h3>Plazos que dependen de Mogavel</h3>
<p>Son los plazos de caducidad automática que programa el código de Mogavel:</p>
${tabla(['Dónde', 'Información', 'Plazo'], [
  ['Tu navegador (<code>sessionStorage</code>)', 'Tu búsqueda, tu selección y el identificador de sesión.', 'Hasta cerrar la pestaña o pulsar «empezar de cero»; puedes vaciarlo cuando quieras.'],
  ['Servidor de Mogavel (Redis)', 'Conversación del chat de tu sesión.', '7 días desde el último mensaje'],
  ['Servidor de Mogavel (Redis)', 'Modo de búsqueda, índice de resultados entregados (para validar el PDF) y referencia de la ruta vigente de tu sesión.', '7 días'],
  ['Servidor de Mogavel (Redis)', 'Ruta del viaje propuesta.', '24 horas'],
])}
<p>El PDF se genera al momento y se entrega a tu navegador; el servidor no conserva una copia. No se guardan perfiles ni viajes de forma permanente.</p>
<h3>Plazos que dependen de los proveedores</h3>
<p>Cada proveedor fija sus propios plazos, que pueden depender del plan y de la configuración de la cuenta de Mogavel. <strong>No los he verificado y no los conozco con exactitud</strong>: pueden ser distintos de los de Mogavel y más largos. Tampoco he comprobado si existen copias de seguridad (por ejemplo, en Upstash) ni qué registros conservan Vercel, OpenAI o Apify, ni durante cuánto tiempo. Mogavel no elimina las ejecuciones de Apify.</p>`,
      },
      {
        id: 'proveedores', titulo: '5. Proveedores externos y su papel',
        html: `<p>Mogavel utiliza los siguientes proveedores. En la columna «Papel» recojo lo que indica la documentación publicada por cada uno; no he comprobado qué contrato rige para la cuenta concreta de Mogavel, así que son <strong>datos pendientes de verificación</strong>.</p>
${tabla(['Proveedor', 'Para qué', 'Papel según su documentación', 'Pendiente de verificar'], [
  ['OpenAI', 'Asistente de IA (OpenAI Agents SDK).', 'Su acuerdo de tratamiento de datos para clientes del API lo describe como encargado del tratamiento. Para sus propias operaciones (como la seguridad y la prevención de abusos) puede actuar como responsable.', 'Si ese acuerdo es aplicable a la cuenta de Mogavel; si las trazas del SDK de agentes están activas o desactivadas; qué se conserva y cuánto tiempo.'],
  ['Apify', 'Ejecuta las búsquedas de vuelos, hoteles y actividades.', 'Su acuerdo de tratamiento de datos lo describe como encargado respecto al contenido que el cliente procesa en su plataforma. Las búsquedas usan programas («actores») públicos de terceros: su papel concreto no consta.', 'Plan de la cuenta, retención de ejecuciones y resultados, y papel de los autores de los actores.'],
  ['Upstash', 'Almacenamiento temporal (Redis).', 'Su acuerdo de tratamiento de datos lo describe como encargado cuando es aplicable el RGPD.', 'Región del servicio, plan, copias de seguridad y acuerdo aplicable a la cuenta.'],
  ['Vercel', 'Alojamiento de la web y de las funciones.', 'Su acuerdo de tratamiento de datos lo describe como encargado para clientes de determinados planes (Pro y Enterprise) y como responsable de sus propios datos de uso.', 'Si el plan de la cuenta de Mogavel está cubierto por ese acuerdo; región de las funciones; retención de registros.'],
])}
<p><strong>Geoapify.</strong> El código incluye una integración con Geoapify, pero la versión actual de Mogavel no la utiliza: no envía datos a Geoapify (comprobado en el código el 16 de diciembre de 2026). Si cambia, actualizaré esta política antes.</p>
<h3>Imágenes alojadas por terceros</h3>
<p>Algunas fotografías de la web se cargan directamente desde servidores de terceros (Unsplash, Pexels y GitHub). Al cargarlas, tu navegador se conecta a ellos y estos reciben tu dirección IP y datos técnicos de la petición.</p>
<h3>Enlaces a proveedores de reserva</h3>
<p>Los enlaces a Booking, Expedia, Hotels.com, Civitatis, Google u otras páginas te llevan fuera de Mogavel. Si los abres, esos sitios te tratarán según su propia política de privacidad.</p>`,
      },
      {
        id: 'transferencias', titulo: '6. Transferencias internacionales',
        html: `<p><strong>No puedo asegurar que tus datos se traten únicamente dentro del Espacio Económico Europeo.</strong> Esto es lo que sé y lo que no:</p>
<ul>
<li><strong>Sé</strong> que Mogavel usa servicios de empresas tecnológicas de alcance internacional (OpenAI, Apify, Upstash y Vercel).</li>
<li><strong>No he comprobado</strong> en qué región tiene Mogavel configurados Upstash y las funciones de Vercel, ni dónde procesan los datos OpenAI y Apify para la cuenta de Mogavel.</li>
<li><strong>No he verificado</strong> qué mecanismo de transferencia, si lo hay, se aplica en cada caso. Por eso no afirmo ninguno.</li>
</ul>
<p>Cuando tenga esos datos verificados, actualizaré este apartado.</p>`,
      },
      {
        id: 'cookies', titulo: '7. Cookies y almacenamiento',
        html: `<p>Mogavel no instala cookies propias ni utiliza analítica ni publicidad. Consulta la <a href="/cookies.html">política de cookies</a>.</p>`,
      },
      {
        id: 'derechos', titulo: '8. Tus derechos y sus límites',
        html: `<p>Puedes solicitar el acceso, la rectificación, la supresión, la limitación del tratamiento, la oposición y la portabilidad de tus datos escribiéndome a ${mail}. También tienes derecho a reclamar ante la Agencia Española de Protección de Datos (<a href="https://www.aepd.es" target="_blank" rel="noopener">www.aepd.es</a>).</p>
<p>Conviene que conozcas cómo funciona en la práctica:</p>
<ul>
<li><strong>Identificar tu sesión.</strong> Al no haber cuentas, tu sesión se identifica por el identificador de sesión de tu navegador (cómo encontrarlo, en <a href="/contacto.html#datos">Contacto</a>). Sin ese identificador puede resultar más difícil localizarla y podría ser necesario que me facilites información adicional para identificarla.</li>
<li><strong>Qué puedo hacer.</strong> Si consigo identificar tu sesión, puedo localizar y eliminar manualmente los datos temporales que Mogavel guarda en su almacenamiento. En cualquier caso, esos datos caducan solos en los plazos del apartado 4.</li>
<li><strong>Proveedores externos.</strong> Una solicitud a Mogavel no implica el borrado automático de lo que OpenAI, Apify, Upstash o Vercel puedan conservar por su cuenta. Para eso puedes dirigirte también a ellos; puedo indicarte cuál corresponde.</li>
</ul>
<p>Atenderé tu solicitud en el plazo que establece la normativa de protección de datos.</p>`,
      },
      {
        id: 'menores', titulo: '9. Edad',
        html: `<p>Mogavel está pensado para personas adultas que planifican sus propios viajes. Es una decisión del proyecto, no una prohibición legal de usar una web, y no se basa en el consentimiento para tratar datos. Si crees que un menor ha facilitado información, escríbeme y la retiraré en la medida en que pueda localizarla.</p>`,
      },
      {
        id: 'cambios', titulo: '10. Cambios en esta política',
        html: `<p>Si cambia el funcionamiento de Mogavel o la forma de tratar los datos, actualizaré esta página y su fecha. ${ver}</p>`,
      },
    ],
  },

  // ───────────────────────────────────────────── COOKIES
  {
    fichero: 'cookies.html',
    titulo: 'Política de cookies',
    descripcion: 'Mogavel no instala cookies propias; usa el almacenamiento de sesión del navegador para recordar tu planificación.',
    kicker: 'Cookies',
    h1: 'Política de cookies',
    intro: 'Mogavel no instala cookies propias, no usa analítica ni publicidad y por eso no muestra un banner de consentimiento. Sí utiliza el almacenamiento de sesión de tu navegador, que no es una cookie.',
    meta: ver,
    indice: false,
    secciones: [
      {
        id: 'cookies', titulo: 'Cookies',
        html: `<p>Mogavel <strong>no establece cookies propias</strong> ni de terceros con fines de analítica, publicidad o seguimiento. No hay herramientas de medición, píxeles ni redes publicitarias. Lo he comprobado en el código de la web el 16 de diciembre de 2026: no usa <code>document.cookie</code> ni <code>localStorage</code>, todos los scripts se sirven desde el propio sitio y las tipografías son las del sistema.</p>
<h3>Recursos de terceros</h3>
<p>Algunas fotografías se cargan desde servidores de terceros (Unsplash, Pexels y GitHub). No he podido comprobar si esos servidores establecen cookies al servir las imágenes; si lo hicieran, serían suyas y no de Mogavel, y se regirían por sus políticas. Los enlaces a proveedores de reserva te llevan a sitios con sus propias cookies.</p>`,
      },
      {
        id: 'sessionstorage', titulo: 'Almacenamiento de sesión (no es una cookie)',
        html: `<p>Para que la planificación funcione, Mogavel guarda en el almacenamiento de sesión de tu navegador (<code>sessionStorage</code>):</p>
${tabla(['Clave', 'Contenido', 'Duración'], [
  ['<code>mogavel:search:v1</code>', 'Tu búsqueda, el último mensaje enviado, el identificador de sesión y el estado de la conversación.', 'Hasta cerrar la pestaña o pulsar «empezar de cero».'],
  ['<code>mogavel:trip-selection:v2</code>', 'Los vuelos, hoteles y actividades que has seleccionado.', 'Hasta cerrar la pestaña o pulsar «empezar de cero».'],
])}
<p>Es un almacenamiento técnico, necesario para prestarte el servicio que solicitas, y no se usa para ningún otro fin. Por eso no pido tu consentimiento mediante un banner; esta valoración está pendiente de revisión jurídica. Puedes borrarlo en cualquier momento desde los ajustes de tu navegador.</p>`,
      },
      {
        id: 'mas', titulo: 'Más información',
        html: `<p>Los datos que se envían al servidor y a los proveedores se explican en la <a href="/privacidad.html">política de privacidad</a>. ${ver}</p>`,
      },
    ],
  },

  // ───────────────────────────────────────────── CONDICIONES
  {
    fichero: 'condiciones.html',
    titulo: 'Condiciones de uso',
    descripcion: 'Condiciones de uso de Mogavel: proyecto personal, gratuito y demostrativo; sin venta ni gestión de reservas.',
    kicker: 'Condiciones de uso',
    h1: 'Condiciones de uso',
    intro: 'Al usar Mogavel aceptas estas condiciones. Son breves porque el proyecto lo es: gratuito, personal y demostrativo.',
    meta: ver,
    secciones: [
      {
        id: 'naturaleza', titulo: '1. Qué es Mogavel',
        html: `<p>Mogavel es un proyecto personal, independiente, gratuito y demostrativo que permite probar una herramienta de planificación de viajes con inteligencia artificial. Lo impulso yo, ${NOMBRE}. No es una agencia de viajes ni una plataforma de contratación: no vende viajes, no gestiona reservas, no cobra al usuario, no recibe comisiones, no muestra publicidad y no tiene cuentas de usuario.</p>`,
      },
      {
        id: 'uso', titulo: '2. Uso del servicio',
        html: `<p>Puedes usar Mogavel libremente para planificar tus propios viajes. Te pido no hacer un uso abusivo: lanzar peticiones automatizadas o masivas, intentar acceder a datos de otras personas, alterar el funcionamiento del servicio o usarlo para fines ilícitos. Puedo limitar, suspender o retirar el servicio en cualquier momento, también por motivos de coste o mantenimiento.</p>`,
      },
      {
        id: 'ia', titulo: '3. Información orientativa e inteligencia artificial',
        html: `<p>Los resultados, precios, disponibilidad e itinerarios son <strong>orientativos</strong>. Los genera una IA a partir de datos de proveedores externos y pueden contener errores, omisiones o información desactualizada. Los precios, la disponibilidad y las condiciones pueden cambiar entre la búsqueda y la reserva. Mogavel no garantiza que una opción mostrada esté disponible ni que su precio final coincida; comprueba siempre los detalles en la página del proveedor antes de reservar.</p>`,
      },
      {
        id: 'pdf', titulo: '4. El PDF',
        html: `<p>El PDF es un <strong>documento de planificación</strong>. No es una reserva, ni una oferta contractual, ni la confirmación de ningún servicio, y el presupuesto que contiene es una referencia, no un compromiso de precio.</p>`,
      },
      {
        id: 'reservas', titulo: '5. Reservas con proveedores externos',
        html: `<p>Las reservas se realizan <strong>directamente en las webs de los proveedores</strong> (aerolíneas, plataformas de hoteles o de actividades, etc.), voluntariamente y bajo sus condiciones. Mogavel no es parte de ese contrato, no cobra ni recibe comisión y no responde de los servicios que contrates con ellos.</p>`,
      },
      {
        id: 'datos', titulo: '6. Datos personales',
        html: `<p>El tratamiento de datos se describe en la <a href="/privacidad.html">política de privacidad</a> y el uso del almacenamiento del navegador en la <a href="/cookies.html">política de cookies</a>. Evita introducir en el chat información personal que no sea necesaria.</p>`,
      },
      {
        id: 'edad', titulo: '7. Edad',
        html: `<p>Mogavel está pensado para personas adultas. Es una decisión del proyecto, no una obligación legal general; las normas sobre el tratamiento de datos de menores se explican, en lo que corresponde, en la <a href="/privacidad.html#menores">política de privacidad</a>.</p>`,
      },
      {
        id: 'propiedad', titulo: '8. Propiedad intelectual',
        html: `<p>El nombre, el logotipo, los textos y el diseño de Mogavel pertenecen al proyecto. Los datos, imágenes y marcas de terceros pertenecen a sus respectivos propietarios y se usan con las licencias indicadas en <a href="/atribuciones.html">Atribuciones</a>. Mogavel no tiene vinculación con los proveedores y marcas que menciona, que se citan solo para identificar el origen de la información.</p>`,
      },
      {
        id: 'responsabilidad', titulo: '9. Responsabilidad',
        html: `<p>Mogavel se ofrece gratuitamente y «tal cual», sin garantía de disponibilidad continua ni de que esté libre de errores. Por ello no me hago responsable de las decisiones que tomes a partir de información orientativa que no hayas comprobado con el proveedor. Esto no excluye ni limita la responsabilidad que la ley no permita excluir ni limitar, ni los derechos que la ley reconozca a las personas consumidoras.</p>`,
      },
      {
        id: 'cambios', titulo: '10. Cambios y contacto',
        html: `<p>Estas condiciones pueden actualizarse; la versión vigente es la publicada en esta página. Para cualquier duda, escríbeme a ${mail}. ${ver}</p>`,
      },
    ],
  },

  // ───────────────────────────────────────────── ATRIBUCIONES
  {
    fichero: 'atribuciones.html',
    titulo: 'Atribuciones de fuentes y recursos externos',
    descripcion: 'Fuentes de datos, licencias, imágenes y marcas de terceros que intervienen en Mogavel.',
    kicker: 'Atribuciones',
    h1: 'Atribuciones de fuentes y recursos externos',
    intro: 'Mogavel se apoya en datos abiertos, servicios de terceros e imágenes de bancos gratuitos. Esta página reconoce cada fuente y su licencia.',
    meta: ver,
    secciones: [
      {
        id: 'datos-abiertos', titulo: 'Datos geográficos',
        html: `<ul>
<li><a href="https://www.geonames.org/" target="_blank" rel="noopener">GeoNames</a>, bajo licencia <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">Creative Commons Atribución 4.0</a>. Los datos se han modificado: normalización de nombres, índice propio y asociación de aeropuertos.</li>
<li><a href="https://ourairports.com/" target="_blank" rel="noopener">OurAirports</a>, datos de aeropuertos en dominio público.</li>
</ul>`,
      },
      {
        id: 'proveedores', titulo: 'Proveedores de datos de viaje',
        html: `<ul>
<li><strong>Google Flights</strong> y <strong>Google Hotels</strong>: las ofertas de vuelos y hoteles proceden de búsquedas en estos servicios, ejecutadas a través de <a href="https://apify.com/" target="_blank" rel="noopener">Apify</a>.</li>
<li><strong>Civitatis</strong>: las actividades proceden de su catálogo público, también ejecutado a través de Apify.</li>
<li><strong>OpenAI</strong>: modelo de lenguaje del asistente.</li>
</ul>
<p>Los enlaces de reserva pueden llevar a Booking.com, Expedia, Hotels.com, Civitatis u otros sitios de sus respectivos titulares.</p>`,
      },
      {
        id: 'imagenes', titulo: 'Imágenes',
        html: `<p>Las fotografías de la web proceden de bancos de imágenes gratuitos (<a href="https://unsplash.com/" target="_blank" rel="noopener">Unsplash</a> y <a href="https://www.pexels.com/" target="_blank" rel="noopener">Pexels</a>), con sus licencias de uso, y de una imagen alojada en el repositorio del proyecto en GitHub. Las ilustraciones de las páginas de destino se han generado para el proyecto. El logotipo y el símbolo de Mogavel pertenecen al proyecto.</p>`,
      },
      {
        id: 'marcas', titulo: 'Marcas',
        html: `<p>Los nombres y marcas mencionados pertenecen a sus propietarios. Mogavel no tiene relación comercial, patrocinio ni aval de ninguno de ellos; se citan solo para identificar el origen de la información. Si eres titular de alguno de estos recursos y quieres corregir una atribución, escríbeme a ${mail}.</p>`,
      },
    ],
  },
];

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const p of PAGINAS) {
    fs.writeFileSync(path.join(raiz, p.fichero), pagina(p));
    console.log('generado', p.fichero);
  }
}
