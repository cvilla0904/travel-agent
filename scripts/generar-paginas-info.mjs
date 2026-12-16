// Genera las páginas de información de Mogavel (raíz del repositorio) a partir de los textos de este fichero.
// Uso: node scripts/generar-paginas-info.mjs
// Los textos legales describen el funcionamiento REAL (auditoría técnica del 16/12/2026). Lo no comprobado se dice como tal.
// Los datos que necesitan confirmación del titular están en docs/LEGAL-PENDIENTES.md.
import fs from 'node:fs';
import path from 'node:path';
import { cabecera, pieCompleto } from './pie-comun.mjs';

const raiz = path.resolve(import.meta.dirname, '..');
export const CORREO = 'holamogavel@gmail.com';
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

export const PAGINAS = [
  // ───────────────────────────────────────────── SOBRE MOGAVEL
  {
    fichero: 'sobre-mogavel.html',
    titulo: 'Sobre Mogavel',
    descripcion: 'Mogavel es un proyecto personal, independiente y gratuito para probar un planificador de viajes con inteligencia artificial.',
    kicker: 'Sobre Mogavel',
    h1: 'Un planificador de viajes con IA, hecho como proyecto personal.',
    intro: 'Mogavel es una herramienta gratuita y demostrativa: cuentas qué viaje te apetece, busca opciones reales de vuelos, hoteles y actividades, y la IA las organiza en una propuesta con itinerario y presupuesto.',
    secciones: [
      {
        id: 'que-es', titulo: 'Qué es Mogavel',
        html: `<p>Mogavel es un proyecto <strong>personal e independiente</strong>. Cualquier persona puede probarlo sin registrarse y sin pagar: introduce los datos de su viaje, revisa la propuesta, la ajusta conversando con el asistente y, si quiere, se descarga el resultado en PDF.</p>
<p>Es una demostración práctica de lo que se puede construir combinando inteligencia artificial con datos reales de proveedores externos. No es una agencia de viajes ni una plataforma de contratación.</p>`,
      },
      {
        id: 'por-que-nace', titulo: 'Por qué nace y qué problema intenta resolver',
        html: `<p>Planificar un viaje suele significar abrir muchas pestañas a la vez: vuelos en un sitio, hoteles en otro, actividades en un tercero, y un presupuesto que hay que ir sumando a mano. Cada decisión depende de las demás —las fechas condicionan los vuelos, los vuelos el alojamiento, el alojamiento lo que puedes visitar— y es fácil perder el hilo.</p>
<p>Mogavel nace de una iniciativa personal para explorar si un asistente de inteligencia artificial puede reunir todo ese trabajo en un único sitio: entender lo que quieres, consultar las fuentes, ordenar la ruta y mantener el presupuesto a la vista, sin que tengas que dejar de decidir tú.</p>`,
      },
      {
        id: 'como-funciona', titulo: 'Cómo funciona',
        html: `<div class="pg-cards">
<div class="pg-card"><span class="pg-num">1</span><h3>Cuentas tu viaje</h3><p>Introduces destino, fechas, quién viaja, presupuesto e intereses, o simplemente una idea.</p></div>
<div class="pg-card"><span class="pg-num">2</span><h3>Mogavel busca</h3><p>Consulta vuelos, hoteles y actividades a través de sus proveedores.</p></div>
<div class="pg-card"><span class="pg-num">3</span><h3>La IA lo organiza</h3><p>Propone un itinerario, ordena las etapas y calcula un presupuesto con lo que has elegido.</p></div>
<div class="pg-card"><span class="pg-num">4</span><h3>Tú decides</h3><p>Pides cambios al asistente, eliges opciones y descargas tu viaje en PDF.</p></div>
</div>
<p>Si algo te interesa, puedes abrir voluntariamente el enlace del proveedor externo y hacer la reserva directamente con él. Mogavel no interviene en esa reserva.</p>`,
      },
      {
        id: 'inteligencia-artificial', titulo: 'Cómo utiliza la inteligencia artificial',
        html: `<p>Un asistente basado en un modelo de lenguaje interpreta lo que escribes, decide qué buscar, organiza el itinerario y explica las opciones. Los precios, horarios y disponibilidad que ves proceden de los proveedores consultados; el asistente está configurado para trabajar con esos datos y no inventar importes ni disponibilidad.</p>
<div class="pg-aviso"><p><strong>La IA puede equivocarse.</strong> Los precios y la disponibilidad pueden cambiar entre la búsqueda y la reserva, y algunos datos pueden estar incompletos. Comprueba siempre los detalles en la página del proveedor antes de reservar.</p></div>`,
      },
      {
        id: 'tecnologias', titulo: 'Tecnologías e integraciones',
        html: `<p>Estas son las piezas que intervienen, sin entrar en detalles de configuración:</p>
<ul>
<li><strong>OpenAI</strong>: modelo de lenguaje y herramientas para construir el asistente (OpenAI Agents SDK).</li>
<li><strong>Apify</strong>: ejecuta las búsquedas de vuelos (Google Flights), hoteles (Google Hotels) y actividades (Civitatis).</li>
<li><strong>Geoapify</strong>: servicio de geocodificación que se consulta cuando el catálogo propio de lugares no resuelve un destino.</li>
<li><strong>Catálogo propio de lugares</strong>, construido a partir de datos abiertos de GeoNames y OurAirports.</li>
<li><strong>Upstash (Redis)</strong>: almacenamiento temporal de la sesión de planificación.</li>
<li><strong>Vercel</strong>: alojamiento de la web y de sus funciones.</li>
</ul>
<p>Cada uno de estos servicios trata datos según sus propias condiciones. Lo explicamos con detalle en la <a href="/privacidad.html">política de privacidad</a>.</p>`,
      },
      {
        id: 'lo-que-no-es', titulo: 'Lo que Mogavel no hace',
        html: `<ul class="pg-no">
<li>No vende viajes</li><li>No gestiona reservas</li><li>No cobra a los usuarios</li><li>No recibe comisiones</li>
<li>No tiene publicidad</li><li>No ofrece cuentas de usuario</li><li>No guarda perfiles personales</li><li>No guarda viajes de forma permanente</li>
</ul>
<p>La información de la sesión se conserva solo de forma temporal, como se explica en la <a href="/privacidad.html#almacenamiento">política de privacidad</a>.</p>`,
      },
      {
        id: 'personal', titulo: 'Un proyecto personal e independiente',
        html: `<p>Mogavel no pertenece a ninguna empresa ni depende de ningún proveedor de viajes. Lo desarrolla y mantiene una persona; puedes conocer más en <a href="/sobre-el-creador.html">Sobre el creador</a> o escribir a ${mail}.</p>
<a class="pg-cta" href="/index.html#inicio">Planificar un viaje <span>→</span></a>`,
      },
    ],
  },

  // ───────────────────────────────────────────── SOBRE EL CREADOR
  {
    fichero: 'sobre-el-creador.html',
    titulo: 'Sobre el creador',
    descripcion: 'La persona detrás de Mogavel: un proyecto personal para explorar soluciones reales con inteligencia artificial.',
    kicker: 'Sobre el creador',
    h1: 'La persona detrás de Mogavel.',
    intro: 'Mogavel nace de una iniciativa personal para explorar y desarrollar soluciones reales mediante inteligencia artificial. Aquí cuento qué hay detrás del proyecto y qué pretende demostrar.',
    secciones: [
      {
        id: 'quien', titulo: 'Quién está detrás',
        html: `<div class="pg-perfil"><div class="pg-marca" aria-hidden="true">✦</div><p>Soy la persona que ha ideado, diseñado y desarrollado Mogavel. Lo hago por iniciativa propia, sin una empresa detrás, para aprender construyendo algo que funcione de verdad y que cualquiera pueda probar.</p></div>`,
      },
      {
        id: 'por-que', titulo: 'Por qué empecé Mogavel',
        html: `<p>Quería comprobar hasta dónde se puede llegar con la inteligencia artificial en un problema cotidiano y concreto: planificar un viaje. No se trataba de hacer una demostración vistosa, sino de unir piezas reales —un asistente, proveedores de datos, un presupuesto que cuadra, un documento que puedas llevarte— y que el conjunto resulte útil.</p>`,
      },
      {
        id: 'demuestra', titulo: 'Qué demuestra este proyecto',
        html: `<p>Mogavel es, sobre todo, una demostración práctica de cómo se trabaja de principio a fin en un producto con IA:</p>
<div class="pg-cards">
<div class="pg-card"><h3>Diseño de producto</h3><p>Pasar de una necesidad real a un flujo sencillo: idea, búsqueda, propuesta, ajustes y PDF.</p></div>
<div class="pg-card"><h3>Arquitectura y desarrollo</h3><p>Una aplicación web con servidor, almacenamiento temporal y generación de documentos.</p></div>
<div class="pg-card"><h3>Integración de APIs y proveedores</h3><p>Conectar y contrastar fuentes externas de vuelos, hoteles, actividades y geografía.</p></div>
<div class="pg-card"><h3>Agentes de IA y automatización</h3><p>Un asistente que decide qué buscar, usa herramientas y organiza los resultados.</p></div>
<div class="pg-card"><h3>Resolución de problemas y mejora continua</h3><p>Probar, medir, corregir y volver a probar: el proyecto evoluciona a medida que se encuentran fallos.</p></div>
</div>`,
      },
      {
        id: 'limites', titulo: 'Lo que Mogavel no pretende ser',
        html: `<p>Mogavel es un proyecto personal y demostrativo. No es una agencia de viajes, no vende ni gestiona reservas y no persigue un beneficio económico. Puedes ver todo lo que hace y lo que no en <a href="/sobre-mogavel.html">Sobre Mogavel</a>.</p>`,
      },
      {
        id: 'contacto', titulo: 'Hablemos',
        html: `<p>Si quieres comentarme una idea, un error o una sugerencia, escríbeme:</p><p><a class="pg-contacto" href="mailto:${CORREO}">${CORREO}</a></p>`,
      },
    ],
  },

  // ───────────────────────────────────────────── CONTACTO
  {
    fichero: 'contacto.html',
    titulo: 'Contacto',
    descripcion: 'Cómo contactar con Mogavel: sugerencias, errores y solicitudes sobre tus datos.',
    kicker: 'Contacto',
    h1: 'Escríbenos.',
    intro: 'Mogavel es un proyecto personal: los mensajes los lee directamente la persona que lo mantiene.',
    indice: false,
    secciones: [
      {
        id: 'correo', titulo: 'Correo de contacto',
        html: `<p><a class="pg-contacto" href="mailto:${CORREO}">${CORREO}</a></p>
<p>Puedes escribir para comentar una sugerencia, avisar de un error o hacer una consulta sobre el proyecto.</p>`,
      },
      {
        id: 'datos', titulo: 'Si escribes por tus datos personales',
        html: `<p>Para ejercer tus derechos (acceso, rectificación, supresión u otros) sobre lo que Mogavel pueda conservar de tu planificación, escribe a ${mail} indicando qué quieres hacer. Mogavel <strong>no tiene cuentas de usuario</strong>, así que solo puede localizar tu información si le facilitas el <strong>identificador de sesión</strong> de tu navegador.</p>
<p>Ese identificador existe únicamente en tu navegador, mientras mantengas abierta la pestaña donde planificaste el viaje: está en el almacenamiento de sesión (<code>sessionStorage</code>), en la clave <code>mogavel:search:v1</code>, campo <code>sessionId</code>. Si ya cerraste la pestaña, no es posible identificar tu sesión; en ese caso la información caduca sola, como se explica en la <a href="/privacidad.html#almacenamiento">política de privacidad</a>.</p>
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
    descripcion: 'Qué datos trata Mogavel, dónde se guardan, cuánto tiempo y qué proveedores externos intervienen.',
    kicker: 'Privacidad',
    h1: 'Política de privacidad',
    intro: 'Mogavel no tiene cuentas ni te pide nombre, correo o pago. Aun así, para planificar tu viaje trata la información que escribes y la comparte con los proveedores que hacen posible el servicio. Aquí se explica qué, dónde y durante cuánto tiempo.',
    meta: ver,
    secciones: [
      {
        id: 'responsable', titulo: '1. Quién es el responsable',
        html: `<p>El responsable del tratamiento es la persona física titular del proyecto Mogavel, que lo mantiene a título personal y sin ánimo comercial. Puedes contactar en ${mail}.</p>`,
      },
      {
        id: 'datos', titulo: '2. Qué datos se tratan',
        html: `<p>Mogavel no solicita nombre, correo electrónico, teléfono, datos de pago ni documentos de identidad, y no existe registro de usuarios. Se tratan estos datos:</p>
${tabla(['Dato', 'Qué es', 'Para qué'], [
  ['Datos del viaje', 'Destino, fechas, número de viajeros, presupuesto, intereses y tipo de búsqueda que indicas en el formulario.', 'Buscar opciones y construir la propuesta.'],
  ['Mensajes del chat', 'El texto libre que escribes al asistente y sus respuestas.', 'Entender lo que pides y ajustar la propuesta.'],
  ['Selección y resultados', 'Los vuelos, hoteles y actividades que se te muestran y los que eliges, con sus importes.', 'Calcular el presupuesto y generar el PDF verificando que lo elegido procede de la búsqueda.'],
  ['Identificador de sesión', 'Un código aleatorio que genera tu navegador al empezar a planificar. No contiene datos personales.', 'Asociar la conversación y los resultados a tu sesión, sin necesidad de cuenta.'],
  ['Datos técnicos', 'Dirección IP, tipo de navegador y página solicitada, que recibe el alojamiento al servirte la web, y registros técnicos de funcionamiento (por ejemplo destino, fechas, número de viajeros y parámetros de las búsquedas).', 'Servir la web, mantener su funcionamiento y detectar errores.'],
])}
<div class="pg-aviso"><p><strong>No escribas datos sensibles en el chat.</strong> El texto que escribes se envía a un proveedor de IA (ver apartado 5). No incluyas nombres completos, números de documento, datos de salud, tarjetas ni cualquier información que no quieras compartir.</p></div>`,
      },
      {
        id: 'finalidad', titulo: '3. Para qué se usan y con qué base',
        html: `<p>Los datos se usan únicamente para prestar el servicio que solicitas: buscar opciones, organizar el viaje, calcular el presupuesto y generar el PDF. La base jurídica es la ejecución del servicio que pides al usarlo (art. 6.1.b del RGPD) y, para los registros técnicos necesarios para el funcionamiento y la seguridad, el interés legítimo (art. 6.1.f).</p>
<p>No se usan para publicidad, no se venden, no se elaboran perfiles y no se toman decisiones automatizadas con efectos jurídicos sobre ti.</p>`,
      },
      {
        id: 'almacenamiento', titulo: '4. Dónde se guarda y cuánto tiempo',
        html: `<h3>En tu navegador</h3>
<p>Mogavel usa el almacenamiento de sesión del navegador (<code>sessionStorage</code>) para recordar tu búsqueda, tu selección y tu identificador de sesión mientras la pestaña está abierta. Se borra al cerrarla y puedes vaciarlo cuando quieras (la propia web ofrece «empezar de cero»). Más detalle en la <a href="/cookies.html">política de cookies</a>.</p>
<h3>En el servidor de Mogavel (almacenamiento temporal)</h3>
${tabla(['Información', 'Plazo de caducidad configurado'], [
  ['Conversación del chat de tu sesión', '7 días desde el último mensaje'],
  ['Modo de búsqueda de tu sesión', '7 días'],
  ['Índice de resultados entregados (usado para validar el PDF)', '7 días'],
  ['Referencia de la ruta vigente de tu sesión', '7 días'],
  ['Ruta del viaje propuesta', '24 horas'],
])}
<p>Son plazos de caducidad automática de Mogavel. El PDF se genera al momento y se entrega a tu navegador; el servidor no conserva una copia. No se guardan perfiles ni viajes de forma permanente. Estos plazos se refieren a Mogavel: <strong>no incluyen las copias, registros o plazos propios de los proveedores externos</strong> descritos a continuación, que Mogavel no controla.</p>`,
      },
      {
        id: 'proveedores', titulo: '5. Proveedores externos',
        html: `<p>Para ofrecer el servicio, Mogavel envía parte de la información a los siguientes proveedores. Cada uno es responsable de sus propios tratamientos y conserva los datos según sus condiciones, que pueden cambiar. Lo que sigue describe qué recibe cada uno y lo que sus propias condiciones indican; <strong>Mogavel no puede garantizar los plazos ni la supresión en sus sistemas</strong>.</p>
${tabla(['Proveedor', 'Qué recibe', 'Conservación y límites'], [
  ['OpenAI (asistente de IA)', 'Tus mensajes del chat y el contexto del viaje necesario para responder, incluidos resultados de búsqueda.', 'Según sus condiciones y su política de datos. Su documentación indica, por ejemplo, registros de seguridad y abuso de hasta 30 días, y su SDK de agentes puede registrar trazas de ejecución. Mogavel no puede garantizar su supresión.'],
  ['Apify (búsquedas)', 'Parámetros de búsqueda: orígenes y destinos, fechas, número de viajeros y tipos de actividad. No recibe tus mensajes del chat.', 'Las ejecuciones y sus resultados se conservan según el plan de Apify (su documentación indica plazos de días o semanas, según el plan). Mogavel no los elimina de forma activa.'],
  ['Geoapify (geocodificación)', 'Nombres de lugares, solo cuando el catálogo propio no resuelve un destino.', 'Su documentación indica que conserva los datos de peticiones correctas hasta 24 horas. Mogavel utiliza su dirección de servicio general, que no se describe como exclusiva de la Unión Europea.'],
  ['Upstash (almacenamiento)', 'Los datos temporales de tu sesión descritos en el apartado 4.', 'Caducan en los plazos indicados. Mogavel no ha comprobado si el proveedor mantiene copias de seguridad ni dónde se alojan exactamente los datos.'],
  ['Vercel (alojamiento)', 'Tu IP, navegador y las páginas y peticiones que haces, así como los registros técnicos de funcionamiento.', 'Los registros se conservan durante periodos limitados que dependen del plan del proyecto. Mogavel no controla su duración exacta.'],
])}
<h3>Imágenes alojadas por terceros</h3>
<p>Algunas fotografías de la web se cargan directamente desde servidores de terceros (Unsplash, Pexels y GitHub). Al cargarlas, tu navegador se conecta a ellos y estos reciben tu dirección IP y datos técnicos de la petición.</p>
<h3>Enlaces a proveedores de reserva</h3>
<p>Los enlaces a Booking, Expedia, Hotels.com, Civitatis, Google u otras páginas te llevan fuera de Mogavel. Si los abres, esos sitios te tratarán según su propia política de privacidad.</p>`,
      },
      {
        id: 'transferencias', titulo: '6. Transferencias internacionales',
        html: `<p>Mogavel <strong>no puede asegurar que tus datos se traten únicamente dentro del Espacio Económico Europeo</strong>. Los proveedores indicados pueden tratar datos en otros países, con las garantías que ellos mismos describen en sus políticas (por ejemplo, cláusulas contractuales tipo o el marco de privacidad de datos UE-EE. UU.). La región concreta de cada servicio utilizado por Mogavel no está confirmada, por lo que no se afirma ninguna.</p>`,
      },
      {
        id: 'cookies', titulo: '7. Cookies y almacenamiento',
        html: `<p>Mogavel no instala cookies propias ni utiliza analítica ni publicidad. Consulta la <a href="/cookies.html">política de cookies</a>.</p>`,
      },
      {
        id: 'derechos', titulo: '8. Tus derechos y sus límites',
        html: `<p>Puedes solicitar el acceso, la rectificación, la supresión, la limitación del tratamiento, la oposición y la portabilidad de tus datos escribiendo a ${mail}. También tienes derecho a reclamar ante la Agencia Española de Protección de Datos (<a href="https://www.aepd.es" target="_blank" rel="noopener">www.aepd.es</a>).</p>
<p>Conviene que conozcas los límites reales de estos derechos en Mogavel:</p>
<ul>
<li><strong>Identificación.</strong> Al no haber cuentas, Mogavel solo puede localizar tu información si facilitas el identificador de sesión de tu navegador (cómo encontrarlo, en <a href="/contacto.html#datos">Contacto</a>). Ese identificador solo existe mientras mantienes abierta la pestaña. Si no lo tienes, no es posible asociar información a una persona concreta.</li>
<li><strong>Qué podemos hacer.</strong> Con el identificador, la persona responsable puede localizar y eliminar manualmente los datos temporales de esa sesión guardados por Mogavel. En cualquier caso, esos datos caducan solos en los plazos del apartado 4.</li>
<li><strong>Proveedores externos.</strong> Una solicitud a Mogavel <strong>no elimina automáticamente</strong> lo que OpenAI, Apify, Geoapify, Upstash o Vercel puedan conservar por su cuenta. Para eso debes dirigirte a ellos según sus procedimientos; podemos indicarte cuál corresponde.</li>
</ul>
<p>Atenderemos tu solicitud en los plazos que establece la normativa de protección de datos.</p>`,
      },
      {
        id: 'menores', titulo: '9. Menores',
        html: `<p>Mogavel no está dirigido a menores de 14 años. Si crees que un menor ha facilitado información por error, escríbenos y la retiraremos en la medida en que podamos localizarla.</p>`,
      },
      {
        id: 'cambios', titulo: '10. Cambios en esta política',
        html: `<p>Si cambia el funcionamiento de Mogavel o la forma de tratar los datos, se actualizará esta página y su fecha. ${ver}</p>`,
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
    intro: 'Mogavel no instala cookies propias, no usa analítica ni publicidad y por eso no muestra un banner de consentimiento. Sí utiliza el almacenamiento de sesión de tu navegador.',
    meta: ver,
    indice: false,
    secciones: [
      {
        id: 'cookies', titulo: 'Cookies',
        html: `<p>Mogavel <strong>no establece cookies propias</strong> ni de terceros con fines de analítica, publicidad o seguimiento. No hay herramientas de medición, píxeles ni redes publicitarias.</p>
<p>Las fotografías de algunas páginas se cargan desde servidores de terceros (Unsplash, Pexels y GitHub), que podrían utilizar sus propias tecnologías de acuerdo con sus políticas; Mogavel no controla ese uso.</p>`,
      },
      {
        id: 'sessionstorage', titulo: 'Almacenamiento de sesión',
        html: `<p>Para que la planificación funcione, Mogavel guarda en el almacenamiento de sesión de tu navegador (<code>sessionStorage</code>):</p>
${tabla(['Clave', 'Contenido', 'Duración'], [
  ['<code>mogavel:search:v1</code>', 'Tu búsqueda, el último mensaje enviado, el identificador de sesión y el estado de la conversación.', 'Hasta cerrar la pestaña o pulsar «empezar de cero».'],
  ['<code>mogavel:trip-selection:v2</code>', 'Los vuelos, hoteles y actividades que has seleccionado.', 'Hasta cerrar la pestaña o pulsar «empezar de cero».'],
])}
<p>Es un almacenamiento técnico, imprescindible para prestarte el servicio que solicitas, y no se usa para ningún otro fin. Por eso no requiere tu consentimiento previo. Puedes borrarlo en cualquier momento desde los ajustes de tu navegador.</p>`,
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
        html: `<p>Mogavel es un proyecto personal, independiente, gratuito y de carácter demostrativo que permite probar una herramienta de planificación de viajes con inteligencia artificial. No es una agencia de viajes ni una plataforma de contratación, no vende viajes, no gestiona reservas, no cobra a los usuarios, no recibe comisiones, no tiene publicidad y no ofrece cuentas de usuario.</p>`,
      },
      {
        id: 'uso', titulo: '2. Uso del servicio',
        html: `<p>Puedes usar Mogavel libremente para planificar tus propios viajes. Te pedimos no hacer un uso abusivo: lanzar peticiones automatizadas o masivas, intentar acceder a datos de otras personas, alterar el funcionamiento del servicio o usarlo para fines ilícitos. Mogavel puede limitar, suspender o retirar el servicio en cualquier momento, también por motivos de coste o mantenimiento.</p>`,
      },
      {
        id: 'ia', titulo: '3. Información e inteligencia artificial',
        html: `<p>Las propuestas, itinerarios y presupuestos son <strong>orientativos</strong>. Los genera una IA a partir de datos de proveedores externos y pueden contener errores, omisiones o información desactualizada. Los precios, la disponibilidad y las condiciones pueden cambiar entre la búsqueda y la reserva. Mogavel no garantiza que una opción mostrada esté disponible ni que su precio final coincida; comprueba siempre los detalles en la página del proveedor antes de reservar. El presupuesto del PDF es una referencia y no un compromiso de precio.</p>`,
      },
      {
        id: 'reservas', titulo: '4. Reservas con proveedores externos',
        html: `<p>Si decides reservar, lo haces <strong>voluntariamente y directamente con el proveedor</strong> al que te lleva el enlace (aerolíneas, plataformas de hoteles o de actividades, etc.). Esa relación se rige por las condiciones de ese proveedor. Mogavel no es parte del contrato, no cobra ni recibe comisión y no responde de los servicios que contrates.</p>`,
      },
      {
        id: 'datos', titulo: '5. Datos personales',
        html: `<p>El tratamiento de datos se describe en la <a href="/privacidad.html">política de privacidad</a> y el uso del almacenamiento del navegador en la <a href="/cookies.html">política de cookies</a>. Evita introducir en el chat información personal que no sea necesaria.</p>`,
      },
      {
        id: 'propiedad', titulo: '6. Propiedad intelectual',
        html: `<p>El nombre, el logotipo, los textos y el diseño de Mogavel pertenecen a su titular. Los datos, imágenes y marcas de terceros pertenecen a sus respectivos propietarios y se usan con las licencias indicadas en <a href="/atribuciones.html">Atribuciones</a>. Mogavel no tiene vinculación con los proveedores y marcas que menciona, que se citan solo para identificar el origen de la información.</p>`,
      },
      {
        id: 'responsabilidad', titulo: '7. Responsabilidad',
        html: `<p>Mogavel se ofrece «tal cual», sin garantía de disponibilidad continua ni de que esté libre de errores. En la medida permitida por la ley, el titular no responde de los daños derivados del uso de la información o de las decisiones tomadas a partir de ella. Esto no limita los derechos que la ley reconozca a las personas consumidoras.</p>`,
      },
      {
        id: 'cambios', titulo: '8. Cambios y contacto',
        html: `<p>Estas condiciones pueden actualizarse; la versión vigente es la publicada en esta página. Para cualquier duda, escribe a ${mail}. ${ver}</p>`,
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
<li><a href="https://www.geoapify.com/" target="_blank" rel="noopener">Geoapify</a>, servicio de geocodificación que se apoya en datos de © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">colaboradores de OpenStreetMap</a> (licencia ODbL).</li>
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
        html: `<p>Las fotografías de la web proceden de bancos de imágenes gratuitos (<a href="https://unsplash.com/" target="_blank" rel="noopener">Unsplash</a> y <a href="https://www.pexels.com/" target="_blank" rel="noopener">Pexels</a>), con sus licencias de uso, y de recursos propios del proyecto alojados en GitHub. Las ilustraciones de algunas páginas de destino son originales. El logotipo y el símbolo de Mogavel son propios.</p>`,
      },
      {
        id: 'marcas', titulo: 'Marcas',
        html: `<p>Los nombres y marcas mencionados pertenecen a sus propietarios. Mogavel no tiene relación comercial, patrocinio ni aval de ninguno de ellos; se citan solo para identificar el origen de la información. Si eres titular de alguno de estos recursos y deseas corregir una atribución, escribe a ${mail}.</p>`,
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
