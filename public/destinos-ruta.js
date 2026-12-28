/*
 * Mogavel — navegación por destinos de un viaje multidestino (/resultados.html).
 *
 * Un viaje es UNA ruta con varios tramos (ciudades). Los resultados de cada ciudad llegan en secciones con su clave canónica
 * (data-tramo-id = «<rutaId>:<orden>»); aquí solo se decide cuál se ve. Cambiar de ciudad NO destruye nada: las demás secciones
 * quedan montadas con `hidden`, así que resultados y selecciones (trip-builder.js) se conservan. Con un solo destino no hay
 * selector y nada cambia.
 *
 * Funciones puras (`tramosDe`, `mismaCiudad`) para probarlas sin DOM; `actualizar()` pinta el selector y aplica el filtro.
 */
(function (global) {
  'use strict';

  function normalizar(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
  function partes(t) { var p = String(t || '').split(',').map(normalizar).filter(Boolean); return { base: p[0] || '', cal: p.slice(1) }; }
  /** Mismo nombre base y, si ambos traen región/país, que compartan alguno (misma regla que src/services/tramos-ruta.ts). */
  function mismaCiudad(a, b) {
    var x = partes(a), y = partes(b);
    if (!x.base || x.base !== y.base) return false;
    if (!x.cal.length || !y.cal.length) return true;
    return x.cal.some(function (c) { return y.cal.indexOf(c) >= 0; });
  }

  /**
   * Destinos de la ruta a partir de los bloques guardados (estado.ultimos): [{ id, ciudad, orden, noches, hoteles, actividades,
   * estadoHoteles, estadoActividades, llegada, salida }] ordenados por la ruta. `llegada`/`salida`: el vuelo de ida llega a esa
   * ciudad / el de vuelta sale de ella (viaje abierto); en un viaje cerrado coinciden con la primera ciudad.
   */
  function tramosDe(ultimos) {
    var mapa = {};
    ['hoteles', 'actividades'].forEach(function (tipo) {
      ((ultimos && ultimos[tipo]) || []).forEach(function (b) {
        if (!b || !b.tramo || !b.tramo.id) return;
        var t = mapa[b.tramo.id] || (mapa[b.tramo.id] = { id: b.tramo.id, ciudad: b.tramo.ciudad, orden: b.tramo.orden || 0, noches: b.tramo.noches || null, hoteles: null, actividades: null, estadoHoteles: null, estadoActividades: null, llegada: false, salida: false });
        t[tipo] = b.opciones ? b.opciones.length : 0;
        t[tipo === 'hoteles' ? 'estadoHoteles' : 'estadoActividades'] = b.estado || null;
      });
    });
    var lista = Object.keys(mapa).map(function (k) { return mapa[k]; }).sort(function (a, b) { return a.orden - b.orden; });
    var v = ultimos && ultimos.vuelos && ultimos.vuelos[0];
    if (v && v.consulta && lista.length) {
      // consulta.destino es { texto, iata }; destinoRegreso, un texto (solo en viajes abiertos).
      var texto = function (x) { return x && typeof x === 'object' ? x.texto : x; };
      var llega = texto(v.consulta.destino), sale = texto(v.consulta.destinoRegreso) || llega;
      lista.forEach(function (t) {
        if (llega && mismaCiudad(t.ciudad, llega)) t.llegada = true;
        if (sale && mismaCiudad(t.ciudad, sale)) t.salida = true;
      });
    }
    return lista;
  }

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined && txt !== null) e.textContent = txt; return e; }

  var activo = null;

  function seleccion() {
    try { return (global.MogavelTripBuilder && global.MogavelTripBuilder.snapshot()) || []; } catch (_) { return []; }
  }

  /**
   * Muestra solo el destino activo en los paneles de Hoteles y Actividades; un destino sin búsqueda de un tipo lo dice.
   * Idempotente: no toca el DOM si ya está como debe (trip-builder.js observa #results y vuelve a emitir «mogavel:seleccion»;
   * si cada pasada modificara el DOM se entraría en un bucle).
   */
  function aplicarFiltro(tramos) {
    var raiz = document.getElementById('results');
    if (!raiz) return;
    Array.prototype.forEach.call(raiz.querySelectorAll('.multicity-section[data-tramo-id]'), function (sec) {
      var ocultar = !!activo && sec.dataset.tramoId !== activo;
      if (sec.hidden !== ocultar) sec.hidden = ocultar;
    });
    var t = tramos.filter(function (x) { return x.id === activo; })[0];
    [['hoteles', 'panel-hoteles'], ['actividades', 'panel-actividades']].forEach(function (c) {
      var panel = document.getElementById(c[1]);
      if (!panel) return;
      var necesaria = !!t && t[c[0]] === null;
      var existente = panel.querySelector('[data-sin-busqueda]');
      var clave = necesaria ? t.id : '';
      if (existente && (!necesaria || existente.dataset.tramo !== clave)) { existente.remove(); existente = null; }
      if (!necesaria || existente) return;
      var que = c[0] === 'hoteles' ? 'hoteles' : 'actividades';
      var nota = el('p', 'tramo-sin-busqueda', 'Aún no se han buscado ' + que + ' en ' + t.ciudad + '. Pídelo en el chat (por ejemplo «busca ' + que + ' en ' + t.ciudad + '») y se sumarán a lo que ya tienes.');
      nota.dataset.sinBusqueda = c[0]; nota.dataset.tramo = t.id; nota.setAttribute('role', 'status');
      panel.appendChild(nota);
    });
  }

  function pintar(nav, tramos, estado) {
    var sel = seleccion();
    nav.replaceChildren();
    tramos.forEach(function (t) {
      var b = el('button', 'dest-chip'); b.type = 'button'; b.dataset.tramo = t.id; b.setAttribute('role', 'tab');
      var on = t.id === activo; b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1;
      var revisada = !!(estado && estado.revisadas && estado.revisadas[t.id]);
      b.dataset.revisada = revisada ? 'true' : 'false';
      var hotel = sel.filter(function (x) { return x.kind === 'hotel' && x.tramo === t.id; }).length;
      var acts = sel.filter(function (x) { return x.kind === 'activity' && x.tramo === t.id; }).length;
      b.dataset.hotel = hotel ? 'true' : 'false'; b.dataset.actividades = String(acts);
      b.appendChild(el('span', 'dest-orden', String(t.orden)));
      b.appendChild(el('span', 'dest-nombre', t.ciudad));
      var meta = [];
      if (t.llegada) meta.push('✈ llegada'); if (t.salida) meta.push('✈ salida');
      if (t.noches) meta.push(t.noches + (t.noches === 1 ? ' noche' : ' noches'));
      if (meta.length) b.appendChild(el('span', 'dest-meta', meta.join(' · ')));
      var est = [];
      if (hotel) est.push('🏨 elegido'); if (acts) est.push('◇ ' + acts);
      if (!hotel && !acts && revisada && !on) est.push('visto');
      if (est.length) b.appendChild(el('span', 'dest-estado', est.join(' · ')));
      // Qué queda pendiente: destino con alojamientos disponibles y ninguno elegido todavía.
      if (!hotel && t.hoteles) b.appendChild(el('span', 'dest-pend', '🏨 pendiente'));
      b.title = t.ciudad + (t.hoteles !== null ? ' · ' + t.hoteles + ' hoteles' : '') + (t.actividades !== null ? ' · ' + t.actividades + ' actividades' : '');
      b.addEventListener('click', function () { elegir(t.id); });
      nav.appendChild(b);
    });
  }

  function leerEstado() { try { return global.MogavelEstado && global.MogavelEstado.leer(); } catch (_) { return null; } }

  function actualizar() {
    var nav = document.getElementById('destinos-ruta');
    if (!nav) return;
    var estado = leerEstado();
    var tramos = tramosDe(estado && estado.ultimos);
    if (tramos.length < 2) { // un solo destino (o ninguno): sin selector y sin filtros
      nav.hidden = true; nav.replaceChildren(); activo = null;
      Array.prototype.forEach.call(document.querySelectorAll('.multicity-section[data-tramo-id]'), function (s) { if (s.hidden) s.hidden = false; });
      Array.prototype.forEach.call(document.querySelectorAll('[data-sin-busqueda]'), function (n) { n.remove(); });
      return;
    }
    if (!activo || !tramos.some(function (t) { return t.id === activo; })) {
      activo = (estado && estado.tramoActivo && tramos.some(function (t) { return t.id === estado.tramoActivo; })) ? estado.tramoActivo : tramos[0].id;
      try { global.MogavelEstado && global.MogavelEstado.fijarTramoActivo(activo); estado = leerEstado(); } catch (_) { /* sin estado */ }
    }
    nav.hidden = false;
    pintar(nav, tramos, estado);
    aplicarFiltro(tramos);
  }

  function elegir(id) {
    activo = id;
    try { global.MogavelEstado && global.MogavelEstado.fijarTramoActivo(id); } catch (_) { /* sin estado */ }
    actualizar();
  }

  document.addEventListener('mogavel:seleccion', function () { if (activo) actualizar(); });

  global.MogavelDestinos = { tramosDe: tramosDe, mismaCiudad: mismaCiudad, actualizar: actualizar, elegir: elegir, activo: function () { return activo; } };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.MogavelDestinos;
})(typeof window !== 'undefined' ? window : globalThis);
