/*
 * Mogavel — página de resultados (/resultados.html).
 *
 * - Recupera la búsqueda guardada por la portada (MogavelEstado) y lanza UNA sola llamada a /api/chat
 *   (mismo endpoint y mismo formato de petición que la portada).
 * - Pinta la respuesta con el renderer compartido (render-resultados.js) en un contenedor aparte y reparte
 *   el resultado en tres paneles montados a la vez: Vuelos, Hoteles y Actividades. Cambiar de pestaña solo
 *   alterna el atributo `hidden`: no se destruye contenido ni eventos.
 * - Las selecciones las gestiona trip-builder.js (panel «TU VIAJE»); aquí solo se refleja el recuento.
 * No toca backend, proveedores ni el contrato del agente.
 */
(function (global) {
  'use strict';

  var TABS = ['vuelos', 'hoteles', 'actividades'];
  var KIND_DE_TAB = { vuelos: 'flight', hoteles: 'hotel', actividades: 'activity' };
  var SELECTORES_TARJETA = { vuelos: '.flight-card', hoteles: '.hotel-card', actividades: '.activity-card' };
  var VACIO = {
    vuelos: 'Aún no hay vuelos en esta búsqueda.',
    hoteles: 'Aún no hay alojamientos en esta búsqueda.',
    actividades: 'Aún no hay actividades en esta búsqueda.'
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); }

  /* ---------- Reparto del HTML renderizado entre pestañas ---------- */

  function pestanaDeNodo(nodo) {
    if (nodo.matches('.trip-summary')) return 'resumen';
    if (nodo.querySelector('.flight-card, .flight-results, .empty-flight, h3.flights')) return 'vuelos';
    if (nodo.matches('.flight-card, .flight-results, .empty-flight')) return 'vuelos';
    if (nodo.querySelector('.hotel-card, .hotel-results, .hotel-category, h3.hotels') || nodo.matches('.hotel-card, .hotel-results')) return 'hoteles';
    if (nodo.querySelector('.activity-card, .activity-results') || nodo.matches('.activity-card, .activity-results')) return 'actividades';
    var titulo = nodo.querySelector('h3');
    if (titulo && /^\s*vuelos\b/i.test(titulo.textContent || '')) return 'vuelos';
    if (nodo.matches('.search-note')) {
      var t = nodo.textContent || '';
      if (/alojamient|hotel/i.test(t)) return 'hoteles';
      if (/actividad|experienc/i.test(t)) return 'actividades';
    }
    return 'notas';
  }

  /**
   * Reparte los hijos de `staging` (HTML generado por renderResultados) en
   * { resumen, vuelos, hoteles, actividades, notas } sin alterar su contenido.
   * En respuestas multidestino cada ciudad se divide en una sección para Hoteles y otra para Actividades.
   */
  function particionar(staging) {
    var out = { resumen: [], vuelos: [], hoteles: [], actividades: [], notas: [] };
    Array.prototype.slice.call(staging.children).forEach(function (nodo) {
      if (nodo.matches('.multicity-section')) {
        var secH = nodo.cloneNode(false), secA = nodo.cloneNode(false);
        var tieneH = false, tieneA = false;
        Array.prototype.slice.call(nodo.children).forEach(function (hijo) {
          if (hijo.matches('.multicity-title')) {
            secH.appendChild(hijo.cloneNode(true)); secA.appendChild(hijo.cloneNode(true));
            return;
          }
          var dest = pestanaDeNodo(hijo);
          if (dest === 'actividades') { secA.appendChild(hijo); tieneA = true; }
          else { secH.appendChild(hijo); tieneH = true; }
        });
        if (tieneH) out.hoteles.push(secH);
        if (tieneA) out.actividades.push(secA);
        return;
      }
      out[pestanaDeNodo(nodo)].push(nodo);
    });
    return out;
  }

  /* ---------- Estado de la página ---------- */

  var enCurso = false;
  var enviandoSeguimiento = false;
  var pestanaActiva = 'vuelos';

  function leerHash() {
    var h = String(global.location.hash || '').replace('#', '');
    return TABS.indexOf(h) >= 0 ? h : null;
  }

  function activarPestana(nombre, opciones) {
    if (TABS.indexOf(nombre) < 0) return;
    pestanaActiva = nombre;
    TABS.forEach(function (t) {
      var boton = $('tab-' + t), panel = $('panel-' + t), activa = t === nombre;
      boton.setAttribute('aria-selected', String(activa));
      boton.tabIndex = activa ? 0 : -1;
      panel.hidden = !activa;
    });
    if (!opciones || !opciones.sinHash) {
      try { global.history.replaceState(null, '', '#' + nombre); } catch (_) { /* nada */ }
    }
  }

  /** Texto del panel vacío. En actividades distingue «no solicitadas» (el usuario no marcó ninguna) de «aún sin resultados»;
   *  la búsqueda sin resultados y el error de proveedor los muestra render-datos.js con su propio aviso cuando llega el bloque. */
  function textoVacio(t) {
    if (t === 'actividades') {
      var e = null;
      try { e = global.MogavelEstado && global.MogavelEstado.leer(); } catch (_) { e = null; }
      var a = e && e.formulario && e.formulario.actividades;
      if (a && a.solicitadas === false) return 'No has pedido actividades para este viaje. Si quieres verlas, escríbelo en el chat (por ejemplo «añade actividades de cultura») o márcalas en el formulario de inicio.';
    }
    var u = global.MogavelCarga && global.MogavelCarga.ultimosEstados && global.MogavelCarga.ultimosEstados();
    if (u && u[t] === 'no_ejecutada') return 'No se llegó a buscar esta categoría en esta ocasión. Pídela en el chat y la buscamos ahora.';
    return VACIO[t];
  }

  function actualizarContadores() {
    var sel = [];
    try { sel = (global.MogavelTripBuilder && global.MogavelTripBuilder.snapshot()) || []; } catch (_) { sel = []; }
    TABS.forEach(function (t) {
      var n = $('panel-' + t).querySelectorAll(SELECTORES_TARJETA[t]).length;
      var chip = document.querySelector('[data-count="' + t + '"]');
      if (!chip) return;
      var elegidos = sel.filter(function (x) { return x.kind === KIND_DE_TAB[t]; }).length;
      chip.textContent = n;
      chip.dataset.sel = elegidos ? '1' : '0';
      chip.title = elegidos ? (elegidos + (elegidos === 1 ? ' seleccionado' : ' seleccionados')) : '';
      var vacio = $('panel-' + t);
      vacio.dataset.vacio = textoVacio(t);
    });
    vigilarPanel();
  }

  // El panel «TU VIAJE» es fijo y ocupa espacio variable: el final de la página (chat, pie) reserva ese hueco
  // para que el panel nunca tape el botón de enviar ni el contenido.
  var observadorPanel = null;
  function vigilarPanel() {
    var panel = $('mogavel-trip-builder');
    if (!panel || observadorPanel || typeof ResizeObserver === 'undefined') return;
    observadorPanel = new ResizeObserver(function () {
      document.body.style.paddingBottom = panel.hidden ? '' : (Math.ceil(panel.getBoundingClientRect().height) + 24) + 'px';
    });
    observadorPanel.observe(panel);
  }

  /** Bloques a pintar: los guardados (ya fusionados por tramo) de cada tipo que trae la respuesta; si no hay estado, los de la respuesta. */
  function fusionados(resultados) {
    var out = Object.assign({}, resultados);
    var e = null;
    try { e = global.MogavelEstado && global.MogavelEstado.leer(); } catch (_) { e = null; }
    // Si la respuesta revisa la ruta, hoteles y actividades guardados ya vienen migrados a la ruta nueva (estado-busqueda.js): se
    // repintan los dos, aunque esta respuesta no traiga bloques de ese tipo, para que ninguna sección conserve el id de la ruta anterior.
    var revisada = Array.isArray(resultados.ruta) && resultados.ruta.length > 0;
    if (e && e.ultimos) TABS.forEach(function (t) {
      var trae = Array.isArray(resultados[t]) && resultados[t].length > 0;
      if ((trae || (revisada && t !== 'vuelos')) && Array.isArray(e.ultimos[t]) && e.ultimos[t].length) out[t] = e.ultimos[t];
    });
    return out;
  }

  function actualizarDestinos() {
    try { if (global.MogavelDestinos) global.MogavelDestinos.actualizar(); } catch (_) { /* el selector es una ayuda: no rompe los resultados */ }
  }

  /**
   * Acciones de selección pedidas en el chat (resultados.acciones): las aplica trip-builder.js sobre la selección real y devuelve lo que
   * pasó con cada una. Se refleja en una nota visible: nunca se da por hecho lo que no se pudo hacer.
   */
  function aplicarAcciones(resultados) {
    var lista = resultados && resultados.acciones;
    if (!Array.isArray(lista) || !lista.length) return [];
    var tb = global.MogavelTripBuilder;
    if (!tb || typeof tb.aplicarAcciones !== 'function') return [];
    var hechos = tb.aplicarAcciones(lista);
    actualizarContadores();
    actualizarDestinos();
    return hechos;
  }

  function mostrar(nodos, panel) {
    panel.replaceChildren.apply(panel, nodos);
  }

  /**
   * Pinta las pestañas con una respuesta del agente.
   *  - Con `resultados` (datos estructurados de /api/chat) las tarjetas salen DIRECTAMENTE de los datos (render-datos.js); el
   *    texto del modelo solo es la explicación. Solo se sustituyen las pestañas cuyos tipos traen bloques en esta respuesta.
   *  - Sin `resultados` (estados guardados por versiones anteriores) se interpreta el markdown como antes.
   * Devuelve { notas, hayPestanas, datos }.
   */
  function aplicarRespuesta(texto, resultados) {
    if (resultados !== undefined && global.MogavelDatos) {
      // Los bloques de una ruta multidestino se SUMAN a los ya mostrados (estado-busqueda.js los fusiona por tramo): se pinta lo
      // acumulado de los tipos que trae esta respuesta, no solo lo nuevo. Sin tramos (un solo destino) es lo de siempre.
      var visibles = fusionados(resultados);
      var p = global.MogavelDatos.paneles(visibles);
      var hay = false;
      TABS.forEach(function (t) { if (p[t].length) { mostrar(p[t], $('panel-' + t)); hay = true; } });
      actualizarContadores();
      actualizarDestinos();
      var acciones = aplicarAcciones(resultados);
      var documentos = Array.isArray(resultados.documentos) ? resultados.documentos : [];
      var rs = null; try { rs = global.MogavelDatos.resumenDeBloques(resultados); } catch (_) { rs = null; }
      return { notas: [], hayPestanas: hay, datos: true, acciones: acciones, documentos: documentos, resumen: rs };
    }
    var staging = document.createElement('div');
    global.renderResultados(texto, staging);
    var partes = particionar(staging);
    if (partes.resumen.length) mostrar(partes.resumen, $('resumen'));
    TABS.forEach(function (t) { if (partes[t].length) mostrar(partes[t], $('panel-' + t)); });
    actualizarContadores();
    // Los nodos recién insertados los decora trip-builder.js (MutationObserver sobre #results).
    return {
      notas: partes.notas,
      hayPestanas: partes.resumen.length + partes.vuelos.length + partes.hoteles.length + partes.actividades.length > 0,
      datos: false
    };
  }

  var RE_TITULO_RESULTADOS = /^\s{0,3}#{1,6}\s*(?:\d+[.)]\s*)?(?:\*\*)?\s*(vuelos?|alojamientos?|hoteles?|actividades|experiencias(?!\s+complementarias))\b/i;
  function esTituloMd(l) { return /^\s{0,3}#{1,6}\s+\S/.test(l); }
  /**
   * Con datos estructurados, las listas de vuelos/alojamientos/actividades ya están en las tarjetas: se quitan del texto del
   * modelo las secciones que las repitan (por si el modelo las escribe pese a las instrucciones). El resto se conserva íntegro.
   */
  function limpiarExplicacion(texto) {
    var salida = [], saltando = false;
    String(texto || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (l) {
      if (esTituloMd(l)) { saltando = RE_TITULO_RESULTADOS.test(l); if (saltando) return; }
      // Dentro de una sección de resultados solo se descartan sus elementos (listas, tablas, sangrías, blancos); un párrafo
      // de prosa que siga a la lista es explicación y se conserva.
      if (saltando) {
        if (!l.trim() || /^\s*([-*•]\s+|\d+[.)]\s+|\|)/.test(l) || /^\s{2,}\S/.test(l)) return;
        saltando = false;
      }
      if (/^\s*Estado de actividades:/i.test(l)) return;
      salida.push(l);
    });
    return salida.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ---------- Conversación cronológica: propuesta → petición del usuario → respuesta del agente ---------- */

  function nombresActividadesElegidas() {
    var tb = global.MogavelTripBuilder;
    if (!tb || typeof tb.snapshot !== 'function') return null;
    try {
      return tb.snapshot().filter(function (x) { return x.kind === 'activity'; }).map(function (x) { return x.name; });
    } catch (_) { return null; }
  }

  function normalizar(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

  function entrada(clase, etiqueta) {
    var d = document.createElement('article');
    d.className = 'conv-msg ' + clase;
    if (etiqueta) { var e = document.createElement('div'); e.className = 'conv-quien'; e.textContent = etiqueta; d.appendChild(e); }
    $('conversacion').appendChild(d);
    return d;
  }

  function pintarUsuario(texto) {
    var d = entrada('conv-usuario', 'Tú');
    var p = document.createElement('p');
    p.textContent = texto;
    d.appendChild(p);
    return d;
  }

  function pintarPropuesta(items) {
    var d = entrada('conv-propuesta', null);
    d.id = 'mogavel-trip-review';
    d.className += ' mtr-review';
    var tb = global.MogavelTripBuilder;
    if (tb && typeof tb.rellenarPropuesta === 'function') tb.rellenarPropuesta(d, items);
    return d;
  }

  /**
   * Respuesta del agente en la conversación: secciones reconocidas (presupuesto, itinerario, complementarias,
   * gastronomía) con presentación propia y, además, el texto que no se reconoce, íntegro. Si la respuesta solo
   * actualiza pestañas y no trae texto adicional, se indica con una línea breve.
   */
  /** Quita marcas de Markdown de título y negrita sin tocar los '#' o '*' que puedan ir dentro de una URL. */
  function sinMarcas(l) {
    var conv = global.MogavelConversacion;
    if (conv && conv.sinAlmohadillas) return conv.sinAlmohadillas(l);
    return String(l).replace(/^\s*#{1,6}\s*/, '').replace(/\*\*/g, '').trim();
  }

  /** Texto del agente con enlaces seguros (http/https, rel noopener): los enlaces del chat deben poder pulsarse. */
  function conectarTexto(padre, linea) {
    var conv = global.MogavelConversacion;
    if (conv && conv.enlazarTexto) conv.enlazarTexto(document, padre, linea); else padre.appendChild(document.createTextNode(linea));
  }

  var restaurandoConversacion = false;
  /** Pinta la respuesta del asistente y, solo en respuestas nuevas (no al recargar), el recordatorio discreto del PDF. */
  function pintarAgente(texto, info) {
    var d = pintarAgenteBase(texto, info);
    if (restaurandoConversacion || !d || !global.MogavelPdf || !global.MogavelPdf.recordatorio) return d;
    try {
      var pideYa = info && info.documentos && info.documentos.some(function (x) { return x && x.tipo === 'pdf'; });
      var r = global.MogavelPdf.recordatorio();
      var cuerpo = d.querySelector && d.querySelector('.conv-cuerpo');
      if (r && cuerpo && !pideYa) cuerpo.appendChild(r);
    } catch (_) { /* sin recordatorio: no afecta a la respuesta */ }
    return d;
  }

  function pintarAgenteBase(texto, info) {
    // Las menciones de actividades/alojamientos sin enlace se enlazan con la URL real del proveedor (nunca inventada).
    try {
      var est = global.MogavelEstado && global.MogavelEstado.leer();
      if (global.MogavelConversacion && global.MogavelConversacion.enlazarNombres && est) texto = global.MogavelConversacion.enlazarNombres(texto, est.ultimos);
    } catch (_) { /* sin estado: se pinta el texto tal cual */ }
    var d = entrada('conv-agente', 'Mogavel');
    var cuerpo = document.createElement('div');
    cuerpo.className = 'conv-cuerpo';
    var conv = global.MogavelConversacion;
    if (info && info.datos) return pintarAgenteDatos(d, cuerpo, texto, info, conv);
    var frag = conv ? conv.renderizar(texto, { seleccion: nombresActividadesElegidas(), incluirTextoSuelto: !info.hayPestanas }) : null;
    var reconocidas = frag ? conv.analizar(texto).secciones.filter(function (s) { return s.tipo !== 'otro'; }) : [];
    var titulos = reconocidas.map(function (s) { return normalizar(s.titulo); }).filter(Boolean);
    var hayContenido = false;
    if (frag) { cuerpo.appendChild(frag); hayContenido = true; }

    if (frag && !info.hayPestanas) {
      // Respuesta de solo texto: lo no reconocido (introducción, notas, cierre) se muestra completo.
      var a = conv.analizar(texto), resto = [];   // la introducción ya la pinta renderizar(), antes de las secciones
      a.secciones.forEach(function (sec) { if (sec.tipo === 'otro') { resto.push(sec.titulo); resto = resto.concat(sec.lineas); } });
      var limpio = resto.map(function (l) { return sinMarcas(l); }).filter(Boolean);
      if (limpio.length) {
        var t = document.createElement('div'); t.className = 'cv-texto cv-resto';
        limpio.forEach(function (l, i) { if (i) t.appendChild(document.createElement('br')); conectarTexto(t, l); });
        cuerpo.appendChild(t);
      }
    } else {
      info.notas.forEach(function (nodo) {
        var txt = normalizar(nodo.textContent);
        if (titulos.some(function (tt) { return txt.indexOf(tt) !== -1; })) return; // ya mostrado en la sección estructurada
        var c = document.createElement('div'); c.className = 'res-nota'; c.appendChild(nodo);
        cuerpo.appendChild(c); hayContenido = true;
      });
    }
    if (!hayContenido && !cuerpo.childNodes.length) {
      // Solo se indica la actualización cuando responde a una petición del usuario (no tras la búsqueda inicial).
      var respondeAPeticion = d.previousElementSibling && d.previousElementSibling.classList.contains('conv-usuario');
      if (!info.hayPestanas || !respondeAPeticion) { d.remove(); return null; }
      var n = document.createElement('p'); n.className = 'conv-actualizado';
      n.textContent = 'He actualizado los resultados de las pestañas.';
      cuerpo.appendChild(n);
    }
    d.appendChild(cuerpo);
    return d;
  }

  /** Respuesta con datos estructurados: el texto del modelo es SOLO la explicación y se muestra completo. */
  function pintarAgenteDatos(d, cuerpo, texto, info, conv) {
    var limpio = limpiarExplicacion(texto);
    var frag = conv && limpio ? conv.renderizar(limpio, { seleccion: nombresActividadesElegidas(), incluirTextoSuelto: true }) : null;
    // Tarjetas con lo encontrado (destino, fechas, viajeros, estado, importes): antes que la explicación del modelo.
    if (info.resumen && global.MogavelDatos && global.MogavelDatos.tarjetasResumen) {
      var tb = global.MogavelTripBuilder, sel = [];
      try { sel = tb && tb.snapshot ? tb.snapshot() : []; } catch (_) { sel = []; }
      var tj = global.MogavelDatos.tarjetasResumen(info.resumen, sel, function (t) { activarPestana(t); var p = $('panel-' + t); if (p && p.scrollIntoView) p.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
      if (tj) cuerpo.appendChild(tj);
    }
    if (frag) {
      cuerpo.appendChild(frag);
      conv.analizar(limpio).secciones.forEach(function (sec) {
        if (sec.tipo !== 'otro') return;
        var lineas = [sec.titulo].concat(sec.lineas).map(function (l) { return sinMarcas(l); }).filter(Boolean);
        if (!lineas.length) return;
        var t = document.createElement('div'); t.className = 'cv-texto cv-resto';
        lineas.forEach(function (l, i) { if (i) t.appendChild(document.createElement('br')); conectarTexto(t, l); });
        cuerpo.appendChild(t);
      });
    } else if (limpio) {
      var t2 = document.createElement('div'); t2.className = 'cv-texto cv-resto';
      limpio.split('\n').map(function (l) { return sinMarcas(l); }).filter(Boolean).forEach(function (l, i) {
        if (i) t2.appendChild(document.createElement('br')); conectarTexto(t2, l);
      });
      cuerpo.appendChild(t2);
    }
    // Resultado REAL de los cambios de selección pedidos en el chat (lo que trip-builder.js pudo o no aplicar).
    if (info.acciones && info.acciones.length) {
      var ul = document.createElement('ul'); ul.className = 'mtb-acciones'; ul.setAttribute('role', 'status');
      info.acciones.forEach(function (r) {
        var li = document.createElement('li'); li.dataset.aplicada = r.aplicada ? 'true' : 'false';
        var que = (r.accion === 'quitar' ? 'Quitado' : 'Elegido') + ': ' + (r.tipo === 'hotel' ? 'hotel' : 'actividad') + ' de ' + r.ciudad + (r.nombre ? ' (' + r.nombre + ')' : '');
        li.textContent = r.aplicada ? '✓ ' + que + '.' : '✗ No se ha cambiado la selección de ' + r.ciudad + '. ' + (r.motivo || '');
        ul.appendChild(li);
      });
      cuerpo.appendChild(ul);
    }
    // «Quiero mi viaje en PDF» pedido en el chat: mismo mecanismo que el botón de la propuesta (pdf-viaje.js).
    if (info.documentos && info.documentos.some(function (x) { return x && x.tipo === 'pdf'; }) && global.MogavelPdf) cuerpo.appendChild(global.MogavelPdf.entradaChat(!!info.documentos.filter(function (x) { return x && x.tipo === 'pdf'; })[0].restaurado));
    if (!cuerpo.childNodes.length) {
      var respondeAPeticion = d.previousElementSibling && d.previousElementSibling.classList.contains('conv-usuario');
      if (!info.hayPestanas || !respondeAPeticion) { d.remove(); return null; }
      var n = document.createElement('p'); n.className = 'conv-actualizado';
      n.textContent = 'He actualizado los resultados de las pestañas.';
      cuerpo.appendChild(n);
    }
    d.appendChild(cuerpo);
    return d;
  }

  function mostrarPropuesta(items) {
    var est = global.MogavelEstado.leer();
    var existente = $('conversacion').querySelectorAll('.conv-propuesta');
    var r = est ? global.MogavelEstado.registrarPropuesta(items) : { ok: true, nueva: !existente.length };
    var nodo = existente.length ? existente[existente.length - 1] : null;
    if (r.nueva || !nodo) nodo = pintarPropuesta(items);
    // Solo la última lleva el id (evita ids duplicados).
    Array.prototype.forEach.call($('conversacion').querySelectorAll('.conv-propuesta'), function (n) { n.removeAttribute('id'); });
    nodo.id = 'mogavel-trip-review';
    nodo.scrollIntoView({ behavior: 'smooth', block: 'center' });
    var input = $('chatMessage');
    if (input) {
      input.placeholder = '¿Qué quieres ajustar? Por ejemplo: cambia el hotel, añade tiempo libre o rehaz el itinerario.';
      input.focus({ preventScroll: true });
    }
  }

  function pestanaInicial(estado) {
    var h = leerHash();
    if (h) return h;
    var modo = estado && estado.modo;
    if (modo === 'hotels') return 'hoteles';
    if (modo === 'activities') return 'actividades';
    return 'vuelos';
  }

  /** Si la pestaña activa está vacía y otra tiene contenido, pasa a la primera con contenido (sin fijar el hash). */
  function ajustarPestanaVacia() {
    if (leerHash()) return;
    var n = function (t) { return $('panel-' + t).querySelectorAll(SELECTORES_TARJETA[t]).length; };
    if (n(pestanaActiva) > 0) return;
    for (var i = 0; i < TABS.length; i++) {
      if (n(TABS[i]) > 0) { activarPestana(TABS[i], { sinHash: true }); return; }
    }
  }

  /* ---------- Comunicación con el agente (mismo endpoint y formato que la portada) ---------- */

  function conContextoDeSeleccion(message) {
    if (global.MogavelTripBuilder && typeof global.MogavelTripBuilder.contexto === 'function') {
      return global.MogavelTripBuilder.contexto(message);
    }
    return message;
  }

  /** Fechas de entrada/salida del formulario de «Solo hoteles», solo para la primera búsqueda (en los seguimientos el usuario puede cambiarlas en texto libre). */
  function fechasDeEstado(estado) {
    var f = estado && estado.formulario;
    return f && f.ida && f.vuelta ? { entrada: f.ida, salida: f.vuelta } : null;
  }

  /** Actividades elegidas en el formulario ({solicitadas, tipos, cualquiera}); viajan en la primera búsqueda y en cada seguimiento. */
  function actividadesDeEstado(estado) {
    var a = estado && estado.formulario && estado.formulario.actividades;
    return a && typeof a === 'object' && Array.isArray(a.tipos) ? { solicitadas: !!a.solicitadas, tipos: a.tipos, cualquiera: !!a.cualquiera } : null;
  }

  /** Tipo de viaje del formulario («ida_vuelta» | «solo_ida»); solo existe con vuelo (Viaje completo y Solo vuelos). Viaja en CADA petición, también en los seguimientos. */
  function tipoViajeDeEstado(estado) {
    var t = estado && estado.formulario && estado.formulario.tipoViaje;
    var modo = estado && estado.modo;
    return (modo === 'complete' || modo === 'flights') && (t === 'solo_ida' || t === 'ida_vuelta') ? t : undefined;
  }

  var MODOS = { complete: 1, flights: 1, hotels: 1, activities: 1 };

  /** El modo elegido en la portada (complete | flights | hotels | activities) viaja en CADA petición, también en los seguimientos. */
  /** Datos del formulario que el servidor añade al mensaje de seguimiento (origen del viaje, fechas, viajeros): «desde Bogotá» no debe tomarse como origen. */
  function viajeDeEstado(estado) {
    var f = estado && estado.formulario;
    if (!f || (estado.modo !== 'complete' && estado.modo !== 'flights')) return null;
    var v = { origen: f.origen || '', ida: f.ida || '', vuelta: f.tipoViaje === 'solo_ida' ? '' : (f.vuelta || ''), viajeros: f.viajeros || '' };
    return v.origen || v.ida || v.vuelta || v.viajeros ? v : null;
  }

  async function consultarAgente(message, sessionId, destinoSeleccionado, modo, fechas, actividades, busquedaInicial, tipoViaje, viaje) {
    var response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign(
        { message: conContextoDeSeleccion(message), sessionId: sessionId },
        MODOS[modo] ? { modo: modo } : {},
        destinoSeleccionado ? { destinoSeleccionado: destinoSeleccionado } : {},
        modo === 'hotels' && fechas && fechas.entrada && fechas.salida ? { fechas: { entrada: fechas.entrada, salida: fechas.salida } } : {},
        modo !== 'flights' && modo !== 'hotels' && actividades ? { actividades: actividades } : {},
        tipoViaje === 'solo_ida' || tipoViaje === 'ida_vuelta' ? { tipoViaje: tipoViaje } : {},
        viaje ? { viaje: viaje } : {},
        // Solo la primera búsqueda del formulario: el servidor completa entonces las categorías de «Viaje completo» que el agente omitiera.
        busquedaInicial === true ? { busquedaInicial: true } : {}
      ))
    });
    var data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Error en la búsqueda');
    return { texto: typeof data.response === 'string' ? data.response : '', resultados: data.resultados, aviso: data.aviso || null };
  }

  function avisoEstado(html, esError) {
    $('estado').innerHTML = html ? '<div class="res-aviso' + (esError ? ' res-error' : '') + '">' + html + '</div>' : '';
  }

  function conteosActuales() {
    var c = {};
    TABS.forEach(function (t) { c[t] = $('panel-' + t).querySelectorAll(SELECTORES_TARJETA[t]).length; });
    return c;
  }

  /** El estado de cada categoría sale de los bloques de la respuesta, no del número de tarjetas (ver MogavelCarga.estadosDeRespuesta). */
  function terminarCarga(estado, resultados) {
    if (!global.MogavelCarga) return null;
    var act = actividadesDeEstado(estado);
    var conteos = conteosActuales();
    var estados = global.MogavelCarga.estadosDeRespuesta(estado.modo, resultados, { conteos: conteos, actividadesSolicitadas: act ? act.solicitadas : undefined });
    global.MogavelCarga.terminar(estado.modo, conteos, estados);
    actualizarContadores();
    return estados;
  }

  var PEDIR = {
    vuelos: ['vuelos', 'Busca los vuelos de este viaje.'],
    hoteles: ['alojamiento', 'Busca alojamiento para este viaje con las mismas fechas y viajeros.'],
    actividades: ['actividades', 'Busca actividades en el destino de este viaje.']
  };

  /** Una categoría pedida que no llegó a ejecutarse NO se presenta como «sin resultados»: se avisa y se ofrece lanzarla. */
  function avisarCategoriasOmitidas(estados, avisoPrevio) {
    if (!estados) return;
    var omitidas = Object.keys(PEDIR).filter(function (r) { return estados[r] === 'no_ejecutada'; });
    if (!omitidas.length) return;
    var botones = omitidas.map(function (r) { return '<button type="button" class="pedir-categoria" data-pedir="' + r + '">Buscar ' + PEDIR[r][0] + ' ahora</button>'; }).join(' ');
    avisoEstado((avisoPrevio ? esc(avisoPrevio) + ' ' : '') + 'No se llegó a buscar ' + omitidas.map(function (r) { return PEDIR[r][0]; }).join(' ni ') + ' en esta ocasión (no es que no haya resultados). ' + botones, false);
    omitidas.forEach(function (r) {
      var b = document.querySelector('[data-pedir="' + r + '"]');
      if (b) b.addEventListener('click', function () { $('chatMessage').value = PEDIR[r][1]; enviarSeguimiento(); });
    });
  }

  async function lanzarBusqueda(estado) {
    if (enCurso) return;
    enCurso = true;
    avisoEstado('');
    if (global.MogavelCarga) global.MogavelCarga.iniciar(estado.modo);
    // Se marca "en curso" ANTES de llamar: una recarga no repite la búsqueda (cada una consume créditos).
    global.MogavelEstado.marcarEnCurso();
    try {
      // Primera petición: viaja también el destino elegido en el autocompletado (si lo hubo). Los seguimientos no lo repiten.
      var turno = await consultarAgente(estado.mensaje, estado.sessionId, estado.formulario && estado.formulario.destinoSeleccionado, estado.modo, fechasDeEstado(estado), actividadesDeEstado(estado), true, tipoViajeDeEstado(estado), viajeDeEstado(estado));
      global.MogavelEstado.agregarRespuesta(turno.texto, turno.resultados);
      pintarAgente(turno.texto, aplicarRespuesta(turno.texto, turno.resultados));
      ajustarPestanaVacia();
      avisoEstado(turno.aviso ? esc(turno.aviso) : '');
      var estados = terminarCarga(estado, turno.resultados);
      avisarCategoriasOmitidas(estados, turno.aviso);
    } catch (error) {
      if (global.MogavelCarga) global.MogavelCarga.fallar(estado.modo);
      global.MogavelEstado.marcarError(error.message);
      mostrarReintento('Ha ocurrido un error: ' + esc(error.message), estado, true);
    } finally {
      enCurso = false;
    }
  }

  function mostrarReintento(texto, estado, esError) {
    avisoEstado(texto + ' <button type="button" id="reintentar">Volver a lanzar la búsqueda</button>', esError);
    var b = $('reintentar');
    if (b) b.addEventListener('click', function () { lanzarBusqueda(estado); });
  }

  async function enviarSeguimiento() {
    if (enviandoSeguimiento) return;
    var input = $('chatMessage');
    var mensaje = input.value.trim();
    var estado = global.MogavelEstado.leer();
    if (!mensaje || !estado) return;
    enviandoSeguimiento = true;
    var boton = $('enviarSeguimiento');
    var etiqueta = boton.innerHTML;
    boton.disabled = true; boton.textContent = 'Enviando…';
    input.value = '';
    global.MogavelEstado.agregarMensajeUsuario(mensaje);
    var burbuja = pintarUsuario(mensaje);
    burbuja.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      var turno = await consultarAgente(mensaje, estado.sessionId, undefined, estado.modo, undefined, actividadesDeEstado(estado), false, tipoViajeDeEstado(estado), viajeDeEstado(estado));
      global.MogavelEstado.agregarRespuesta(turno.texto, turno.resultados);
      var respuestaNodo = pintarAgente(turno.texto, aplicarRespuesta(turno.texto, turno.resultados));
      if (respuestaNodo && respuestaNodo.scrollIntoView) respuestaNodo.scrollIntoView({ behavior: 'smooth', block: 'start' });
      ajustarPestanaVacia();
      avisoEstado(turno.aviso ? esc(turno.aviso) : '');
    } catch (error) {
      avisoEstado('Ha ocurrido un error: ' + esc(error.message), true);
    } finally {
      enviandoSeguimiento = false;
      boton.disabled = false; boton.innerHTML = etiqueta;
    }
  }

  /* ---------- Arranque ---------- */

  function configurarPestanas() {
    var lista = document.querySelector('.res-tabs');
    TABS.forEach(function (t) {
      $('tab-' + t).addEventListener('click', function () { activarPestana(t); });
    });
    lista.addEventListener('keydown', function (e) {
      var i = TABS.indexOf(pestanaActiva), n = null;
      if (e.key === 'ArrowRight') n = TABS[(i + 1) % TABS.length];
      else if (e.key === 'ArrowLeft') n = TABS[(i + TABS.length - 1) % TABS.length];
      else if (e.key === 'Home') n = TABS[0];
      else if (e.key === 'End') n = TABS[TABS.length - 1];
      if (n) { e.preventDefault(); activarPestana(n); $('tab-' + n).focus(); }
    });
    global.addEventListener('hashchange', function () { var h = leerHash(); if (h) activarPestana(h, { sinHash: true }); });
    document.addEventListener('mogavel:seleccion', actualizarContadores);
  }

  function iniciar() {
    configurarPestanas();
    var estado = global.MogavelEstado.leer();
    activarPestana(pestanaInicial(estado), { sinHash: true });
    actualizarContadores();

    if (!estado) {
      $('chatBox').style.display = 'none';
      if (global.MogavelCarga) global.MogavelCarga.ocultar();
      avisoEstado('No hay ninguna búsqueda en curso. <a href="/index.html#mis-viajes">Empieza una nueva búsqueda</a>.');
      return;
    }

    // Las pestañas se reconstruyen con los ÚLTIMOS datos guardados de cada tipo (estado.ultimos) y, para los mensajes de
    // versiones anteriores sin datos, con el markdown como antes. La conversación, en el orden en que ocurrió.
    if (estado.ultimos && global.MogavelDatos) aplicarRespuesta('', Object.assign({ version: 1, vuelos: [], hoteles: [], actividades: [] }, estado.ultimos));
    restaurandoConversacion = true;
    estado.mensajes.forEach(function (m) {
      if (m.tipo === 'usuario') pintarUsuario(m.texto);
      else if (m.tipo === 'propuesta') pintarPropuesta(m.items);
      else if (m.tipo === 'agente') {
        var info = m.datos ? { notas: [], hayPestanas: !!m.hayDatos, datos: true, resumen: m.resumen || null, documentos: m.pdf ? [{ tipo: 'pdf', restaurado: true }] : [] } : aplicarRespuesta(m.texto);
        pintarAgente(m.texto, info);
      }
    });
    restaurandoConversacion = false;
    var props = $('conversacion').querySelectorAll('.conv-propuesta');
    if (props.length) props[props.length - 1].id = 'mogavel-trip-review';
    ajustarPestanaVacia();
    $('enviarSeguimiento').addEventListener('click', enviarSeguimiento);
    $('chatMessage').addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) enviarSeguimiento(); });

    if (estado.estado === 'pendiente') lanzarBusqueda(estado);
    else if (estado.estado === 'en_curso') mostrarReintento('La búsqueda anterior se interrumpió antes de recibir respuesta.', estado, false);
    else if (estado.estado === 'error') mostrarReintento('Ha ocurrido un error: ' + esc(estado.error || 'desconocido'), estado, true);
  }

  global.MogavelResultados = { particionar: particionar, aplicarRespuesta: aplicarRespuesta, limpiarExplicacion: limpiarExplicacion, activarPestana: activarPestana, mostrarPropuesta: mostrarPropuesta };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})(window);
