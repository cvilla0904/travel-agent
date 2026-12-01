/*
 * Mogavel — pantalla de carga de /resultados.html.
 *
 * Solo refleja lo que el navegador sabe de verdad: hay UNA llamada a /api/chat que devuelve todo junto,
 * así que mientras está en vuelo cada categoría solicitada figura como «Buscando…» (sin porcentajes ni
 * pasos simulados). Al terminar, cada categoría pasa a «N resultados» o «Sin resultados»; si falla, a
 * «No completada». Las categorías que el modo de búsqueda no incluye figuran como «No solicitado».
 *
 * La parte visual (ruta que se dibuja, paradas y tarjetas) solo lee estos estados: ninguna parada se «completa»
 * por tiempo. Los únicos avisos que dependen del reloj son los de espera prolongada, que describen un hecho
 * (la respuesta aún no ha llegado), no un avance.
 */
(function (global) {
  'use strict';

  var RECURSOS = ['vuelos', 'hoteles', 'actividades'];
  var INCLUIDOS = {
    complete: ['vuelos', 'hoteles', 'actividades'],
    flights: ['vuelos'],
    hotels: ['hoteles'],
    activities: ['actividades']
  };
  var ETIQUETA = {
    buscando: 'Buscando…',
    con_resultados: function (n) { return n === 1 ? '1 resultado' : n + ' resultados'; },
    sin_resultados: 'Sin resultados',
    error: 'No completada',
    no_ejecutada: 'No se llegó a buscar',
    no_solicitado: 'No solicitado'
  };

  // Mensaje de cada tarjeta según su estado real. Mientras se busca, la frase describe lo que se hace, sin avance.
  var MENSAJE = {
    vuelos: {
      buscando: 'Buscando vuelos para tu aventura',
      con_resultados: 'Vuelos encontrados para tu viaje',
      sin_resultados: 'No hemos encontrado vuelos esta vez',
      error: 'No se pudo completar la búsqueda de vuelos',
      no_ejecutada: 'Esta búsqueda no llegó a ejecutarse; puedes pedirla en el chat',
      no_solicitado: 'No incluido en esta búsqueda'
    },
    hoteles: {
      buscando: 'Encontrando alojamientos que encajen contigo',
      con_resultados: 'Alojamientos encontrados',
      sin_resultados: 'No hemos encontrado alojamientos esta vez',
      error: 'No se pudo completar la búsqueda de alojamientos',
      no_ejecutada: 'Esta búsqueda no llegó a ejecutarse; puedes pedirla en el chat',
      no_solicitado: 'No incluido en esta búsqueda'
    },
    actividades: {
      buscando: 'Descubriendo experiencias en tu destino',
      con_resultados: 'Experiencias encontradas en tu destino',
      sin_resultados: 'No hemos encontrado experiencias esta vez',
      error: 'No se pudo completar la búsqueda de actividades',
      no_ejecutada: 'Esta búsqueda no llegó a ejecutarse; puedes pedirla en el chat',
      no_solicitado: 'No incluido en esta búsqueda'
    }
  };
  var TITULO_INICIAL = 'Estamos preparando el viaje que tienes en mente';
  var SUBTITULO_INICIAL = 'Exploramos vuelos, alojamientos y experiencias para encontrar las mejores opciones para ti';
  var TITULOS = { terminada_con: 'Tu viaje ya está sobre la mesa', terminada_sin: 'La búsqueda ha terminado' };
  // Avisos por espera prolongada: solo constatan que la respuesta aún no ha llegado.
  var AVISOS_ESPERA = [
    { ms: 20000, texto: 'La búsqueda sigue en marcha; puede tardar un poco más.' },
    { ms: 50000, texto: 'Seguimos esperando la respuesta de los proveedores. Mantén esta página abierta.' }
  ];
  var DEMORA_FINAL = 1100; // ms que se ve el resultado de cada categoría antes de mostrar los resultados
  var temporizadores = [];

  function limpiarTemporizadores() { temporizadores.forEach(clearTimeout); temporizadores = []; }

  function recursosDelModo(modo) { return (INCLUIDOS[modo] || INCLUIDOS.complete).slice(); }

  /** Estado de cada categoría. fase: 'buscando' | 'terminada' | 'error'. conteos: {vuelos,hoteles,actividades}. */
  function estadoRecursos(modo, fase, conteos) {
    var incluidos = recursosDelModo(modo), out = {};
    RECURSOS.forEach(function (r) {
      if (incluidos.indexOf(r) === -1) out[r] = 'no_solicitado';
      else if (fase === 'buscando') out[r] = 'buscando';
      else if (fase === 'error') out[r] = 'error';
      else out[r] = (conteos && conteos[r] > 0) ? 'con_resultados' : 'sin_resultados';
    });
    return out;
  }

  function texto(estado, n) {
    var e = ETIQUETA[estado];
    return typeof e === 'function' ? e(n) : e;
  }

  /**
   * Estado real de cada categoría a partir de los bloques estructurados de la respuesta (no del número de tarjetas):
   *  - sin bloque en una categoría pedida → «no_ejecutada» (el agente no llegó a buscarla; NO es «sin resultados»);
   *  - bloque con opciones → «con_resultados»; bloque de error sin opciones → «error»; bloque vacío → «sin_resultados».
   * Actividades que el usuario no marcó en «Viaje completo» → «no_solicitado».
   * Sin `resultados` (estado guardado de una versión anterior) se usa el recuento de tarjetas, como antes.
   */
  function estadosDeRespuesta(modo, resultados, opciones) {
    var o = opciones || {};
    var base = estadoRecursos(modo, 'terminada', o.conteos);
    if (!resultados || typeof resultados !== 'object') return base;
    var out = {};
    RECURSOS.forEach(function (r) {
      if (base[r] === 'no_solicitado') { out[r] = 'no_solicitado'; return; }
      if (r === 'actividades' && modo === 'complete' && o.actividadesSolicitadas === false) { out[r] = 'no_solicitado'; return; }
      var bloques = Array.isArray(resultados[r]) ? resultados[r] : [];
      if (!bloques.length) { out[r] = 'no_ejecutada'; return; }
      var total = bloques.reduce(function (n, b) { return n + (b && b.total > 0 ? b.total : 0); }, 0);
      if (total > 0) out[r] = 'con_resultados';
      else if (bloques.every(function (b) { return b && /^error/.test(String(b.estado)); })) out[r] = 'error';
      else out[r] = 'sin_resultados';
    });
    return out;
  }

  var ultimos = null;

  function pintar(modo, fase, conteos, estados) {
    var panel = document.getElementById('carga');
    if (!panel) return;
    var est = estados || estadoRecursos(modo, fase, conteos);
    ultimos = fase === 'buscando' ? null : est;
    RECURSOS.forEach(function (r) {
      var el = panel.querySelector('[data-recurso="' + r + '"]');
      if (!el) return;
      el.setAttribute('data-estado', est[r]);
      var t = el.querySelector('.carga-estado');
      if (t) t.textContent = texto(est[r], conteos && conteos[r]);
      var m = el.querySelector('.carga-mensaje');
      if (m) m.textContent = MENSAJE[r][est[r]];
      var marca = panel.querySelector('[data-marca="' + r + '"]');
      if (marca) marca.setAttribute('data-estado', est[r]);
    });
    var h = panel.querySelector('h2');
    if (h) {
      var alguno = RECURSOS.some(function (r) { return est[r] === 'con_resultados'; });
      h.textContent = fase === 'buscando' ? TITULO_INICIAL : (alguno ? TITULOS.terminada_con : TITULOS.terminada_sin);
    }
    var sub = panel.querySelector('.carga-sub'), eb = panel.querySelector('.carga-eyebrow-txt');
    if (sub) sub.textContent = fase === 'buscando' ? SUBTITULO_INICIAL : 'Esto es lo que ha encontrado cada búsqueda';
    if (eb) eb.textContent = fase === 'buscando' ? 'Mogavel está en marcha' : 'Búsqueda completada';
    var espera = document.getElementById('carga-espera');
    if (espera && fase !== 'buscando') espera.textContent = '';
    panel.setAttribute('data-fase', fase);
    panel.setAttribute('aria-busy', fase === 'buscando' ? 'true' : 'false');
  }

  function mostrar(visible) {
    var panel = document.getElementById('carga');
    if (panel) panel.hidden = !visible;
    document.body.classList.toggle('cargando', !!visible);
  }

  /** Búsqueda lanzada y sin respuesta todavía. */
  function iniciar(modo) {
    limpiarTemporizadores();
    pintar(modo, 'buscando'); mostrar(true);
    AVISOS_ESPERA.forEach(function (a) {
      temporizadores.push(setTimeout(function () {
        var e = document.getElementById('carga-espera'), p = document.getElementById('carga');
        if (e && p && p.getAttribute('data-fase') === 'buscando') e.textContent = a.texto;
      }, a.ms));
    });
  }
  /**
   * Respuesta recibida: cada categoría muestra su resultado real un instante y después los resultados ocupan
   * su lugar. Si empieza otra búsqueda antes, la demora se cancela.
   */
  function terminar(modo, conteos, estados) {
    limpiarTemporizadores();
    pintar(modo, 'terminada', conteos, estados); mostrar(true);
    temporizadores.push(setTimeout(function () { mostrar(false); }, DEMORA_FINAL));
  }
  /** Error o búsqueda interrumpida: ya no se está buscando; no se muestra como carga activa. */
  function fallar(modo) { limpiarTemporizadores(); pintar(modo, 'error'); mostrar(false); }
  function ocultar() { limpiarTemporizadores(); mostrar(false); }

  // Con «reducir movimiento» la ruta queda dibujada entera y el avión quieto en destino (las animaciones SMIL no obedecen a CSS).
  function quietoSiReducido() {
    var svg = document.getElementById('carga-svg');
    if (!svg || typeof svg.pauseAnimations !== 'function') return;
    if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      try { svg.setCurrentTime(6.4); svg.pauseAnimations(); } catch (e) { /* sin SMIL: no hay animación que parar */ }
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', quietoSiReducido);
  else quietoSiReducido();

  global.MogavelCarga = {
    iniciar: iniciar, terminar: terminar, fallar: fallar, ocultar: ocultar,
    estadoRecursos: estadoRecursos, estadosDeRespuesta: estadosDeRespuesta, recursosDelModo: recursosDelModo, DEMORA_FINAL: DEMORA_FINAL,
    ultimosEstados: function () { return ultimos; }
  };
})(window);
