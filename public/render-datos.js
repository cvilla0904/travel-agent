/*
 * Mogavel — tarjetas de resultados construidas DIRECTAMENTE desde los datos estructurados de /api/chat
 * (`resultados`, contrato versión 1: src/services/resultados-estructurados.ts).
 *
 * No lee ni interpreta el texto del modelo: si el Travel Manager cambia su redacción, las tarjetas no cambian.
 * Reglas:
 *  - Un dato ausente se muestra como ausente («Precio no disponible», «Moneda no confirmada»); nunca se inventa ni se
 *    sustituye por 0 o por una moneda por defecto. No se convierte entre monedas.
 *  - Cada tarjeta lleva data-* con los valores reales (id, título, importe, moneda, base del precio, enlace) para que el
 *    constructor de viaje («Añadir a mi viaje») no tenga que leer texto.
 *  - Un fallo del proveedor se distingue de «sin resultados» y de «resultados parciales».
 * Mismas clases CSS que las tarjetas anteriores (resultados.css).
 */
(function (global) {
  'use strict';

  var TIPOS = ['vuelos', 'hoteles', 'actividades'];

  /* ---------- utilidades ---------- */

  function el(tag, clase, texto) {
    var n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined && texto !== null && texto !== '') n.textContent = String(texto);
    return n;
  }
  function urlSegura(u) { return typeof u === 'string' && /^https?:\/\//i.test(u) ? u : null; }
  function enlace(clase, href, texto) {
    var a = el('a', clase + ' result-link', texto);
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

  /** «240,00 €», «USD 25,00»… con la moneda ISO del dato. Sin moneda: el número y «moneda no confirmada». Sin importe: null. */
  function formatearImporte(importe, moneda) {
    if (num(importe) === null) return null;
    if (typeof moneda === 'string' && /^[A-Z]{3}$/.test(moneda)) {
      try { return new Intl.NumberFormat('es-ES', { style: 'currency', currency: moneda }).format(importe); }
      catch (_) { return importe.toLocaleString('es-ES') + ' ' + moneda; }
    }
    return importe.toLocaleString('es-ES') + ' (moneda no confirmada)';
  }
  function duracion(min) {
    min = num(min); if (!min || min <= 0) return null;
    var h = Math.floor(min / 60), m = Math.round(min % 60);
    return (h ? h + ' h ' : '') + (m ? (h ? String(m).padStart(2, '0') : m) + ' min' : '').trim();
  }
  function escalas(n) { n = num(n); return n === null ? null : n === 0 ? 'Directo' : n === 1 ? '1 escala' : n + ' escalas'; }
  /** Clase de escalas de UN sentido: 0 directo, 1 una escala, 2 dos o más; null si el proveedor no lo indica. */
  function claseEscalas(n) { n = num(n); return n === null || n < 0 ? null : n >= 2 ? 2 : n; }
  function claseTexto(c) { return c === 0 ? 'Directo' : c === 1 ? '1 escala' : '2 o más escalas'; }
  function hora(texto) {
    if (typeof texto !== 'string') return '';
    var m = texto.match(/(\d{1,2}:\d{2})/);
    return m ? m[1] : texto;
  }
  function decimal(n) { return n.toLocaleString('es-ES', { maximumFractionDigits: 1 }); }
  function marcar(card, tipo, id, titulo) {
    card.dataset.kind = tipo; card.dataset.id = id; card.dataset.titulo = titulo;
  }
  function marcarPrecio(card, importe, moneda, base) {
    if (num(importe) !== null) { card.dataset.importe = String(importe); card.dataset.base = base; }
    if (moneda) card.dataset.moneda = moneda;
  }

  /* ---------- avisos de estado de un bloque ---------- */

  var ROTULO = { vuelos: 'vuelos', hoteles: 'alojamientos', actividades: 'actividades' };

  /** Distingue fallo del proveedor (no significa que no existan resultados), sin resultados y parcial. */
  function notaEstado(bloque) {
    var notas = [];
    var nombre = bloque.proveedor && bloque.proveedor.nombre ? bloque.proveedor.nombre : 'el proveedor';
    var que = ROTULO[bloque.tipo] || 'resultados';
    var estado = bloque.estado;
    if (estado === 'error_proveedor' || estado === 'error_interno' || estado === 'error_parametros') {
      var detalle = estado === 'error_parametros' ? 'La búsqueda no se pudo lanzar: ' : 'No se han podido consultar los ' + que + ' (' + nombre + '). ';
      var n = el('div', 'search-note estado-bloque estado-error', detalle + (bloque.error || 'Error sin detalle.') + (estado === 'error_parametros' ? '' : ' Esto no significa que no existan; inténtalo de nuevo.'));
      n.setAttribute('role', 'status');
      notas.push(n);
    } else if (estado === 'sin_resultados') {
      // Si el proveedor SÍ devolvió resultados y Mogavel no pudo verificarlos, no se dice que «respondió sin opciones»: no es lo mismo.
      var mot = bloque.diagnostico && bloque.diagnostico.motivo;
      var sinVerificar = mot === 'descartadas_por_ubicacion' || mot === 'descartadas_por_plataforma' || mot === 'sin_titulo_o_url';
      var s = el('div', 'search-note estado-bloque estado-vacio', sinVerificar
        ? 'Sin ' + que + ' verificados: ' + nombre + ' devolvió resultados, pero no se ha podido comprobar que sean de este destino. Eso no significa que no existan.'
        : 'Sin ' + que + ': ' + nombre + ' respondió sin opciones para esta búsqueda.');
      s.setAttribute('role', 'status');
      notas.push(s);
    } else if (estado === 'parcial' || bloque.completo === false) {
      var p = el('div', 'search-note estado-bloque estado-parcial', 'Resultados parciales de ' + nombre + ': puede haber más ' + que + ' que no se han podido recoger.');
      p.setAttribute('role', 'status');
      notas.push(p);
    }
    (bloque.avisos || []).forEach(function (a) {
      if (!a) return;
      var x = el('div', 'search-note estado-bloque estado-aviso', a);
      x.setAttribute('role', 'status');
      notas.push(x);
    });
    notas.forEach(function (n) { n.dataset.estado = estado; });
    return notas;
  }

  /* ---------- VUELOS ---------- */

  function tramoDOM(etiqueta, tramo) {
    if (!tramo || !tramo.segmentos || !tramo.segmentos.length) return null;
    var seg = tramo.segmentos, primero = seg[0], ultimo = seg[seg.length - 1];
    var punto = function (p) { return (hora(p.hora) + ' ' + (p.aeropuerto || '') + (p.codigo ? ' (' + p.codigo + ')' : '')).trim(); };
    var leg = el('div', 'flight-leg');
    var cab = el('div', 'flight-leg-head');
    cab.appendChild(el('span', 'flight-leg-label', etiqueta));
    var clase = claseEscalas(tramo.escalas);
    if (clase !== null) { var ins = el('span', 'flight-leg-stops', claseTexto(clase)); ins.dataset.clase = String(clase); ins.dataset.sentido = etiqueta === 'IDA' ? 'ida' : 'vuelta'; cab.appendChild(ins); }
    leg.appendChild(cab);
    var ruta = el('div', 'flight-leg-route');
    ruta.appendChild(el('span', null, punto(primero.salida)));
    ruta.appendChild(el('span', 'flight-route-arrow', '→'));
    ruta.appendChild(el('span', null, punto(ultimo.llegada) + (tramo.diasLlegada > 0 ? ' +' + tramo.diasLlegada : '')));
    leg.appendChild(ruta);
    var meta = [tramo.fecha, duracion(tramo.duracionMinutos),
      seg.map(function (s) { return s.numeroVuelo; }).filter(Boolean).join(' + ')].filter(Boolean).join(' · ');
    if (meta) leg.appendChild(el('div', 'flight-leg-meta', meta));
    return leg;
  }

  /** `pedidoIdaYVuelta`: la búsqueda era de ida y vuelta; un tramo suelto es entonces información parcial. En «Solo ida» el tramo de ida es el resultado completo. */
  function tarjetaVuelo(v, lugar, pedidoIdaYVuelta, viajeros) {
    var card = el('article', 'flight-card');
    var titulo = (v.aerolineas && v.aerolineas.length ? v.aerolineas.join(' + ') : 'Aerolínea no indicada');
    // Una opción de UN solo sentido nunca se presenta como viaje de ida y vuelta: ni en la etiqueta del precio ni en el Trip Builder.
    var soloUnSentido = pedidoIdaYVuelta !== false && v.esIdaVuelta === false && (v.tipo === 'Solo ida' || v.tipo === 'Solo vuelta');
    var tramoUnico = soloUnSentido ? (v.tipo === 'Solo vuelta' ? 'vuelta' : 'ida') : null;
    // Información parcial de una búsqueda de ida y vuelta: se muestra, pero NO se puede elegir para el viaje (no es una opción completa).
    card.dataset.viajeros = String(viajeros || 1); card.dataset.tipoVuelo = v.tipo || '';
    if (!tramoUnico) marcar(card, 'flight', v.id, titulo);
    else { card.dataset.tramo = tramoUnico; card.classList.add('flight-parcial'); card.dataset.parcial = 'true'; }
    var main = el('div', 'flight-main');
    var air = el('div', 'flight-airline');
    (v.aerolineas && v.aerolineas.length ? v.aerolineas : ['Aerolínea no indicada']).forEach(function (a) { air.appendChild(el('span', 'flight-carrier', a)); });
    main.appendChild(air);
    var it = el('div', 'flight-itinerary');
    var ida = tramoDOM('IDA', v.ida), vuelta = tramoDOM('VUELTA', v.vuelta);
    if (ida) it.appendChild(ida);
    if (vuelta) it.appendChild(vuelta);
    main.appendChild(it);
    // Aeropuerto real del lado del destino pedido: si no es el solicitado, se dice cuál es, de qué ciudad y a qué distancia (línea recta
    // aproximada, calculada con el catálogo; el proveedor no da distancias). Un vuelo a otro aeropuerto nunca se presenta como vuelo al pedido.
    var ad = v.aeropuertoDestino;
    if (ad && ad.codigo) card.dataset.aeropuerto = ad.codigo;
    if (ad && ad.codigo && ad.relacion && ad.relacion !== 'solicitado') {
      var verbo = tramoUnico === 'vuelta' ? 'Sale de' : 'Llega a';
      var cual = (ad.nombre ? ad.nombre + ' ' : '') + '(' + ad.codigo + ')';
      var donde = ad.relacion === 'propio' ? 'otro aeropuerto de ' + (lugar || 'la ciudad pedida')
        : 'aeropuerto cercano a ' + (lugar || 'el destino pedido') + (num(ad.distanciaKm) !== null ? ' · a unos ' + Math.round(ad.distanciaKm) + ' km (línea recta aproximada)' : '');
      var chip = el('div', 'flight-alt-airport', verbo + ' ' + cual + ' · ' + donde);
      chip.dataset.relacion = ad.relacion;
      main.appendChild(chip);
    }
    var extra = [tramoUnico ? 'Información parcial · solo ' + tramoUnico : v.tipo, ].filter(Boolean);
    if (extra.length) main.appendChild(el('div', 'flight-extra', extra.join(' · ')));
    card.appendChild(main);
    var precio = el('div', 'flight-price');
    var txt = v.precio && formatearImporte(v.precio.importe, v.precio.moneda);
    precio.appendChild(document.createTextNode(txt || 'Precio no disponible'));
    precio.appendChild(el('small', null, txt ? (tramoUnico ? 'Solo ' + tramoUnico + ' · no incluye el otro sentido' : 'Precio total' + (viajeros > 1 ? ' · ' + viajeros + ' viajeros' : '')) : ''));
    if (txt && v.precio && num(v.precio.porPersona) !== null) {
      var pp = el('small', 'flight-price-person', formatearImporte(v.precio.porPersona, v.precio.moneda) + ' por persona');
      pp.dataset.porPersona = String(v.precio.porPersona);
      precio.appendChild(pp);
    }
    card.appendChild(precio);
    marcarPrecio(card, v.precio && v.precio.importe, v.precio && v.precio.moneda, 'total');
    var href = urlSegura(v.enlace);
    if (href) {
      card.dataset.url = href;
      card.appendChild(enlace('flight-select', href, v.enlaceEsBusqueda ? 'Ver búsqueda en Google Flights ↗' : 'Ver oferta de vuelo ↗'));
    } else card.appendChild(el('span', 'flight-no-link', 'Enlace no disponible'));
    return card;
  }

  /** Importe mínimo de una lista de vuelos con su moneda (null si no hay importes comparables en una misma moneda). */
  function precioDesde(opciones) {
    var con = opciones.filter(function (v) { return v.precio && num(v.precio.importe) !== null; });
    if (!con.length) return null;
    var moneda = con[0].precio.moneda;
    if (con.some(function (v) { return v.precio.moneda !== moneda; })) return null;
    return formatearImporte(Math.min.apply(null, con.map(function (v) { return v.precio.importe; })), moneda);
  }

  /**
   * Agrupa las opciones completas por aeropuerto real del destino: primero el solicitado (el elegido o de su misma ciudad), después
   * cada alternativa cercana por separado. Con un solo aeropuerto devuelve un único grupo sin título (presentación de siempre).
   */
  function gruposDeVuelos(opciones, lugar) {
    var principales = [], porCodigo = {}, alternativos = [];
    opciones.forEach(function (v) {
      var ad = v.aeropuertoDestino;
      if (ad && ad.relacion === 'cercano' && ad.codigo) {
        if (!porCodigo[ad.codigo]) { porCodigo[ad.codigo] = { ad: ad, items: [] }; alternativos.push(porCodigo[ad.codigo]); }
        porCodigo[ad.codigo].items.push(v);
      } else principales.push(v);
    });
    var grupos = [];
    if (principales.length || alternativos.length) grupos.push({ clave: 'solicitado', titulo: alternativos.length ? 'Vuelos a ' + (lugar || 'el destino pedido') : null, items: principales });
    alternativos.forEach(function (g) {
      var ad = g.ad, km = num(ad.distanciaKm);
      grupos.push({
        clave: 'alternativa', codigo: ad.codigo,
        titulo: 'Alternativa: vuelos a ' + (ad.nombre ? ad.nombre + ' ' : '') + '(' + ad.codigo + ')',
        nota: 'Aeropuerto de otra ciudad' + (km !== null ? ', a unos ' + Math.round(km) + ' km de ' + (lugar || 'el destino pedido') + ' (línea recta aproximada)' : '') + '. No son vuelos a ' + (lugar || 'el destino pedido') + '.',
        items: g.items
      });
    });
    return grupos;
  }

  /** Escalas de una opción: el peor sentido (un itinerario con 0 escalas de ida y 2 de vuelta cuenta como 2). */
  function escalasDe(v) {
    var a = v.ida && Number.isFinite(v.ida.escalas) ? v.ida.escalas : null, b = v.vuelta && Number.isFinite(v.vuelta.escalas) ? v.vuelta.escalas : null;
    var xs = [a, b].filter(function (x) { return x !== null; });
    return xs.length ? Math.max.apply(null, xs) : -1;
  }

  function claseDe(tramo) { var c = tramo ? claseEscalas(tramo.escalas) : null; return c === null ? -1 : c; }

  /**
   * Filtros por escalas de IDA y de VUELTA (independientes y combinables) sobre las opciones YA recibidas: no lanzan ninguna búsqueda
   * ni consumen el proveedor. Solo se ofrecen las clases que el proveedor ha devuelto realmente en ese sentido.
   */
  function barraEscalas(sec, opciones, conVuelta) {
    var sentidos = [['ida', 'Ida']].concat(conVuelta ? [['vuelta', 'Vuelta']] : []);
    var filas = [];
    sentidos.forEach(function (st) {
      var n = [0, 0, 0];
      opciones.forEach(function (v) { var c = claseDe(st[0] === 'ida' ? v.ida : v.vuelta); if (c >= 0) n[c]++; });
      if (n.filter(function (x) { return x > 0; }).length >= 2) filas.push({ clave: st[0], rotulo: st[1], n: n });
    });
    if (opciones.length < 2 || !filas.length) return;
    var estado = { ida: 'todos', vuelta: 'todos' };
    var caja = el('div', 'flight-filtros'); caja.setAttribute('role', 'group'); caja.setAttribute('aria-label', 'Filtrar los vuelos recibidos por escalas');
    var cuenta = el('div', 'flight-filtros-cuenta'); cuenta.setAttribute('aria-live', 'polite');
    var vacio = el('div', 'search-note estado-bloque estado-vacio flight-filtros-vacio', 'Ninguno de los itinerarios recibidos combina esas escalas. Cambia el filtro para verlos de nuevo.'); vacio.hidden = true;
    function aplicar() {
      var visibles = 0;
      [].forEach.call(sec.querySelectorAll('.flight-group'), function (g) {
        var enGrupo = 0;
        [].forEach.call(g.querySelectorAll('[data-escalas-ida]'), function (t) {
          var ok = ['ida', 'vuelta'].every(function (k) {
            var f = estado[k]; if (f === 'todos') return true;
            return Number(t.dataset[k === 'ida' ? 'escalasIda' : 'escalasVuelta']) === Number(f);
          });
          t.hidden = !ok; if (ok) enGrupo++;
        });
        g.hidden = enGrupo === 0; visibles += enGrupo;
      });
      cuenta.textContent = visibles === opciones.length ? opciones.length + ' itinerarios' : visibles + ' de ' + opciones.length + ' itinerarios';
      vacio.hidden = visibles !== 0;
    }
    filas.forEach(function (f) {
      var fila = el('div', 'flight-filtros-fila'); fila.dataset.sentido = f.clave;
      fila.appendChild(el('span', 'flight-filtros-rotulo', f.rotulo));
      [['todos', 'Todos', opciones.length], ['0', 'Directo', f.n[0]], ['1', '1 escala', f.n[1]], ['2', '2 o más escalas', f.n[2]]].forEach(function (d) {
        if (d[0] !== 'todos' && !d[2]) return;
        var b = el('button', 'flight-filtro', d[1] + ' (' + d[2] + ')'); b.type = 'button'; b.dataset.filtro = d[0]; b.dataset.sentido = f.clave;
        b.setAttribute('aria-pressed', d[0] === 'todos' ? 'true' : 'false');
        b.addEventListener('click', function () {
          estado[f.clave] = d[0];
          [].forEach.call(fila.querySelectorAll('.flight-filtro'), function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
          aplicar();
        });
        fila.appendChild(b);
      });
      caja.appendChild(fila);
    });
    caja.appendChild(cuenta);
    cuenta.textContent = opciones.length + ' itinerarios';
    sec.appendChild(caja); sec.appendChild(vacio);
  }

  function seccionVuelos(bloque) {
    var sec = el('section'); sec.dataset.bloque = 'vuelos'; sec.dataset.estado = bloque.estado; sec.dataset.total = String(bloque.total);
    sec.appendChild(el('h3', 'result-section-title flights', 'Vuelos'));
    var c = bloque.consulta || {};
    var pedidoIdaYVuelta = c.tipoViaje ? c.tipoViaje === 'ida_vuelta' : !!c.fechaVuelta;
    sec.dataset.tipoViaje = pedidoIdaYVuelta ? 'ida_vuelta' : 'solo_ida';
    var ruta = [c.origen && (c.origen.iata || c.origen.texto), c.destino && (c.destino.iata || c.destino.texto)].filter(Boolean).join(' → ');
    if (ruta) sec.appendChild(el('div', 'bloque-consulta', ruta + (c.fechaIda ? ' · ' + c.fechaIda : '') + (c.fechaVuelta ? ' → ' + c.fechaVuelta : (pedidoIdaYVuelta ? '' : ' · solo ida'))));
    notaEstado(bloque).forEach(function (n) { sec.appendChild(n); });
    var lugar = c.destino && c.destino.texto;
    var viajeros = num(c.pasajeros) || 1;
    // ¿Falló la consulta de esa dirección (≠ «no hay vuelos»)? El servidor lo dice en los avisos.
    var fallo = function (dir) { return (bloque.avisos || []).concat(bloque.error || '').some(function (a) { return String(a).indexOf('No se pudo consultar la ' + dir) === 0; }); };
    // Búsqueda de ida y vuelta: solo los itinerarios COMPLETOS son opciones; un tramo suelto es información parcial (no elegible).
    var completas = bloque.opciones.filter(function (v) { return !pedidoIdaYVuelta || v.esIdaVuelta !== false; });
    var parciales = pedidoIdaYVuelta ? bloque.opciones.filter(function (v) { return v.esIdaVuelta === false; }) : [];
    if (pedidoIdaYVuelta && parciales.length) {
      var faltaIda = parciales.every(function (v) { return v.tipo === 'Solo vuelta'; });
      var faltaVuelta = parciales.every(function (v) { return v.tipo === 'Solo ida'; });
      var np = el('div', 'search-note estado-bloque estado-parcial', !completas.length
        ? 'No se ha obtenido ningún itinerario completo de ida y vuelta con precio' + (faltaIda ? (fallo('ida') ? ' (no se pudo consultar la ida; inténtalo de nuevo en unos minutos)' : ' (no hay vuelos de ida en la fecha pedida)') : faltaVuelta ? (fallo('vuelta') ? ' (no se pudo consultar la vuelta; inténtalo de nuevo en unos minutos)' : ' (no hay vuelos de vuelta en la fecha pedida)') : '') + '. Más abajo hay información parcial de un solo sentido: no es una opción de viaje completa y su precio corresponde únicamente a ese trayecto.'
        : 'Además de los itinerarios completos, hay información parcial de un solo sentido (más abajo): no es una opción de viaje completa.');
      np.setAttribute('role', 'status'); np.dataset.estado = 'parcial';
      sec.appendChild(np);
    }
    var grupos = gruposDeVuelos(completas, lugar);
    barraEscalas(sec, completas, pedidoIdaYVuelta);
    var haySolicitado = grupos.some(function (g) { return g.clave === 'solicitado' && g.items.length; });
    if (grupos.length && !haySolicitado) {
      var sn = el('div', 'search-note estado-bloque estado-parcial', 'No hay vuelos válidos al aeropuerto solicitado' + (c.destino && c.destino.iata ? ' (' + c.destino.iata + ')' : '') + ' para estas fechas. Se muestran alternativas en otros aeropuertos cercanos, identificadas como tales.');
      sn.setAttribute('role', 'status'); sn.dataset.estado = 'alternativas';
      sec.appendChild(sn);
    }
    grupos.forEach(function (g) {
      if (!g.items.length) return;
      var caja = el('div', 'flight-group'); caja.dataset.grupo = g.clave; if (g.codigo) caja.dataset.aeropuerto = g.codigo;
      if (g.titulo) {
        caja.appendChild(el('h4', 'flight-group-title', g.titulo));
        var desde = precioDesde(g.items);
        caja.appendChild(el('div', 'flight-group-meta', [g.items.length + (g.items.length === 1 ? ' opción' : ' opciones'), desde ? 'desde ' + desde : null, g.nota].filter(Boolean).join(' · ')));
      }
      var lista = el('div', 'flight-results');
      g.items.forEach(function (v) { var t = tarjetaVuelo(v, lugar, pedidoIdaYVuelta, viajeros); t.dataset.escalas = String(escalasDe(v)); t.dataset.escalasIda = String(claseDe(v.ida)); t.dataset.escalasVuelta = String(claseDe(v.vuelta)); lista.appendChild(t); });
      caja.appendChild(lista);
      sec.appendChild(caja);
    });
    if (parciales.length) {
      var det = el('details', 'flight-parciales');
      if (!completas.length) det.open = true;
      det.appendChild(el('summary', null, 'Información parcial: solo ' + (parciales.every(function (v) { return v.tipo === 'Solo vuelta'; }) ? 'vuelta' : parciales.every(function (v) { return v.tipo === 'Solo ida'; }) ? 'ida' : 'ida o solo vuelta') + ' (' + parciales.length + ') · no es un viaje de ida y vuelta'));
      var lp = el('div', 'flight-results');
      parciales.forEach(function (v) { lp.appendChild(tarjetaVuelo(v, lugar, pedidoIdaYVuelta, viajeros)); });
      det.appendChild(lp);
      sec.appendChild(det);
    }
    return sec;
  }

  /* ---------- HOTELES ---------- */

  function mediana(xs) {
    if (!xs.length) return null;
    var s = xs.slice().sort(function (a, b) { return a - b; }), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function puntuacion(h) {
    return num(h.valoracion) !== null && num(h.valoracionEscala) ? h.valoracion / h.valoracionEscala : null;
  }

  /* ---------- Clasificación de alojamientos ----------
   * Todas las categorías salen de la MISMA búsqueda (los hoteles ya recibidos); no se pide nada más al proveedor.
   * Reglas deterministas sobre datos reales del proveedor; un hotel puede estar en varias categorías y nunca se rellena una
   * categoría con hoteles que no cumplen sus criterios (si no hay suficientes, se muestran menos o no hay pestaña). */
  var MAX_POR_CATEGORIA = 6;
  var PRIOR_VALORACION = 0.76, PESO_PRIOR = 30;

  function acotar(x, min, max) { return Math.max(min, Math.min(max, x)); }
  function nochesDe(bloque) {
    var c = (bloque && bloque.consulta) || {};
    var a = Date.parse(c.fechaEntrada), b = Date.parse(c.fechaSalida);
    var n = (b - a) / 86400000;
    return isFinite(n) && n >= 1 ? Math.round(n) : null;
  }
  /** Importe comparable de un hotel: su oferta más barata, por noche (o total/noches), con moneda y base de impuestos. */
  function importeComparable(h, noches) {
    var cand = [];
    (h.ofertas || []).forEach(function (o) {
      var pn = num(o.porNocheMostrado), t = num(o.totalMostrado);
      if (pn === null && t !== null && noches) pn = t / noches;
      if (pn !== null) cand.push({ valor: pn, moneda: o.moneda || (h.precio && h.precio.moneda) || null, imp: o.impuestosIncluidos === true ? 'si' : o.impuestosIncluidos === false ? 'no' : '?' });
    });
    if (!cand.length && h.precio && h.precio.disponible) {
      var pn2 = num(h.precio.porNoche), t2 = num(h.precio.total);
      if (pn2 === null && t2 !== null && noches) pn2 = t2 / noches;
      if (pn2 !== null) cand.push({ valor: pn2, moneda: h.precio.moneda || null, imp: h.precio.impuestosIncluidos === true ? 'si' : h.precio.impuestosIncluidos === false ? 'no' : '?' });
    }
    if (!cand.length) return null;
    // Las ofertas de un mismo hotel pueden diferir en base de impuestos: se toma la más barata de la base más frecuente.
    var cuenta = {}; cand.forEach(function (c) { cuenta[c.imp] = (cuenta[c.imp] || 0) + 1; });
    var base = Object.keys(cuenta).sort(function (x, y) { return cuenta[y] - cuenta[x]; })[0];
    var mejores = cand.filter(function (c) { return c.imp === base; }).sort(function (x, y) { return x.valor - y.valor; });
    var m = mejores[0];
    return m.moneda ? { valor: m.valor, moneda: m.moneda, imp: m.imp } : null;
  }
  function nombreKm(km) { return decimal(km) + ' km'; }

  /**
   * Devuelve { recomendados, economicos, especiales } con elementos { hotel, motivos:[…] } ordenados dentro de cada categoría.
   * - Recomendados: valoración de usuarios ajustada por nº de reseñas (bayesiana), ubicación y relación calidad-precio.
   *   Requiere calidad mínima demostrable (≥ 78 % con ≥ 20 reseñas, o sin valoración pero 4+ estrellas).
   * - Económicos: menor coste real comparable (misma moneda y misma base de impuestos), para las fechas y viajeros buscados.
   * - Especiales: solo por hechos del proveedor (5 estrellas, boutique/resort/palacio/histórico, ubicación excepcional con buena valoración).
   */
  function clasificarHoteles(opciones, bloque) {
    opciones = opciones || [];
    var noches = nochesDe(bloque);
    var comp = {};
    opciones.forEach(function (h) { var c = importeComparable(h, noches); if (c) comp[h.id] = c; });
    // Grupo comparable = (moneda, base de impuestos) más numeroso.
    var grupos = {};
    Object.keys(comp).forEach(function (id) { var k = comp[id].moneda + '|' + comp[id].imp; (grupos[k] = grupos[k] || []).push(id); });
    var claveGrupo = Object.keys(grupos).sort(function (x, y) { return grupos[y].length - grupos[x].length; })[0];
    var idsGrupo = claveGrupo ? grupos[claveGrupo] : [];
    var mediaGrupo = mediana(idsGrupo.map(function (id) { return comp[id].valor; }));
    var monedaGrupo = claveGrupo ? comp[idsGrupo[0]].moneda : null;

    var recomendados = [], especiales = [];
    opciones.forEach(function (h) {
      var r = puntuacion(h), res = num(h.numeroResenas) || 0, est = num(h.estrellas);
      var km = num(h.distanciaCentroKm);
      var enGrupo = comp[h.id] && (comp[h.id].moneda + '|' + comp[h.id].imp) === claveGrupo;
      // Recomendados
      var cumple = (r !== null && r >= 0.78 && res >= 20) || (r === null && est !== null && est >= 4);
      if (cumple) {
        var calidad = r !== null ? (r * res + PRIOR_VALORACION * PESO_PRIOR) / (res + PESO_PRIOR) : 0.7 * (est / 5);
        var q = acotar((calidad - 0.6) / 0.4, 0, 1);
        var loc = km !== null ? acotar(1 - (km - 0.5) / 7, 0, 1) : 0.5;
        var val = 0.3; // sin precio comparable no se puede acreditar buena relación calidad-precio
        if (enGrupo && mediaGrupo) val = acotar(1.1 - 0.4 * (comp[h.id].valor / mediaGrupo), 0, 1);
        var score = 0.5 * q + 0.2 * loc + 0.3 * val;
        if (score >= 0.5) {
          var motivos = [];
          if (r !== null) motivos.push('Valoración ' + decimal(h.valoracion) + (num(h.valoracionEscala) ? '/' + decimal(h.valoracionEscala) : '') + (res ? ' con ' + res.toLocaleString('es-ES') + ' reseñas' : ''));
          else motivos.push((est >= 5 ? '5' : String(est)) + ' estrellas (sin valoración de usuarios del proveedor)');
          if (km !== null && km <= 2) motivos.push('A ' + nombreKm(km) + ' del centro');
          if (enGrupo && mediaGrupo && comp[h.id].valor <= mediaGrupo) motivos.push('Precio igual o inferior a la mediana de esta búsqueda');
          recomendados.push({ hotel: h, motivos: motivos, score: score });
        }
      }
      // Especiales: solo hechos del proveedor
      var texto = ((h.categoriaProveedor || '') + ' ' + (h.tipoAlojamiento || '') + ' ' + (h.nombre || '')).toLowerCase();
      var m = [];
      if (est !== null && est >= 5) m.push('Categoría de 5 estrellas');
      if (/boutique/.test(texto)) m.push('Alojamiento boutique');
      if (/\bresort\b/.test(texto)) m.push('Resort');
      if (/palace|palacio|castle|castillo|historic|histórico|historico/.test(texto)) m.push('Edificio singular o histórico (según el nombre o la categoría del proveedor)');
      if (km !== null && km <= 0.5 && r !== null && r >= 0.84 && res >= 50) m.push('Ubicación céntrica a ' + nombreKm(km) + ' con valoración ' + decimal(h.valoracion));
      var okCal = r === null || r >= 0.76;
      if (m.length && okCal) especiales.push({ hotel: h, motivos: m, score: r !== null ? r : 0.5 });
    });
    recomendados.sort(function (a, b) { return b.score - a.score; });
    especiales.sort(function (a, b) { return b.score - a.score; });

    var economicos = idsGrupo.map(function (id) {
      var h = opciones.filter(function (x) { return x.id === id; })[0];
      return { hotel: h, valor: comp[id].valor, motivos: [] };
    }).sort(function (a, b) { return a.valor - b.valor; }).slice(0, MAX_POR_CATEGORIA).map(function (e) {
      var c = comp[e.hotel.id];
      e.motivos = ['Entre los más baratos de la búsqueda: ' + formatearImporte(c.valor, c.moneda) + ' / noche' + (c.imp === 'si' ? ' · impuestos incluidos' : c.imp === 'no' ? ' · sin impuestos' : '')];
      return e;
    });
    return {
      recomendados: recomendados.slice(0, MAX_POR_CATEGORIA),
      economicos: economicos,
      especiales: especiales.slice(0, MAX_POR_CATEGORIA),
      monedaComparada: monedaGrupo,
      comparables: idsGrupo.length,
      resumen: {
        total: opciones.length,
        conPrecio: Object.keys(comp).length,
        gruposComparables: Object.keys(grupos).reduce(function (o, k) { o[k] = grupos[k].length; return o; }, {}),
        noches: noches
      }
    };
  }

  /** Ofertas de un hotel ordenadas por precio (las sin precio, al final); a igual precio, por proveedor. No se elige ninguna por el usuario. */
  function ofertasOrdenadas(h) {
    return (h.ofertas || []).slice().sort(function (a, b) {
      var pa = num(a.porNocheMostrado) !== null ? a.porNocheMostrado : num(a.totalMostrado), pb = num(b.porNocheMostrado) !== null ? b.porNocheMostrado : num(b.totalMostrado);
      if (pa === null && pb === null) return String(a.proveedor).localeCompare(String(b.proveedor), 'es');
      if (pa === null) return 1; if (pb === null) return -1;
      return pa - pb || String(a.proveedor).localeCompare(String(b.proveedor), 'es');
    });
  }
  function textoImpuestos(inc) { return inc === true ? 'impuestos incluidos' : inc === false ? 'sin impuestos' : null; }

  /** Fila de una oferta de proveedor: proveedor, importes y enlace. El botón de elegirla lo añade trip-builder.js (solo si tiene precio). */
  function filaOferta(h, o, bloque) {
    var li = el('li', 'hotel-offer');
    var moneda = o.moneda || (h.precio && h.precio.moneda) || null;
    var noche = num(o.porNocheMostrado), total = num(o.totalMostrado);
    li.dataset.ofertaId = o.id || '';
    li.dataset.hotelId = h.id;
    li.dataset.proveedor = o.proveedor || '';
    if (noche !== null || total !== null) {
      li.dataset.importe = String(noche !== null ? noche : total);
      li.dataset.base = noche !== null ? 'noche' : 'total';
    }
    if (moneda) li.dataset.moneda = moneda;
    if (total !== null) li.dataset.total = String(total);
    if (noche !== null) li.dataset.porNoche = String(noche);
    if (o.impuestosIncluidos === true || o.impuestosIncluidos === false) li.dataset.impuestos = o.impuestosIncluidos ? 'si' : 'no';
    var href = urlSegura(o.enlace);
    if (href) li.dataset.url = href;

    li.appendChild(el('span', 'hotel-offer-provider', o.proveedor || 'Proveedor'));
    var precio = el('span', 'hotel-offer-price');
    var pn = noche !== null ? formatearImporte(noche, moneda) : null, pt = total !== null ? formatearImporte(total, moneda) : null;
    if (pn || pt) {
      if (pn) precio.appendChild(el('strong', null, pn + ' / noche'));
      if (pt) precio.appendChild(el('small', null, pt + ' total' + (textoImpuestos(o.impuestosIncluidos) ? ' · ' + textoImpuestos(o.impuestosIncluidos) : '')));
    } else precio.appendChild(el('small', null, 'Precio no disponible'));
    li.appendChild(precio);
    li.appendChild(href ? enlace('hotel-offer-link', href, 'Ver oferta ↗') : el('span', 'hotel-no-link', 'Enlace no disponible'));
    return li;
  }

  function tarjetaHotel(h, bloque) {
    var card = el('article', 'hotel-card');
    marcar(card, 'hotel', h.id, h.nombre);
    var consulta = bloque.consulta || {};
    card.dataset.entrada = consulta.fechaEntrada || ''; card.dataset.salida = consulta.fechaSalida || '';
    if (num(consulta.adultos) !== null && consulta.adultos > 0) card.dataset.viajeros = String(consulta.adultos);

    var top = el('div', 'hotel-top');
    var main = el('div', 'hotel-main');
    main.appendChild(el('div', 'hotel-name', h.nombre));
    // Categoría, estrellas y valoración de usuarios. Sin valoración del proveedor se dice así (nunca se inventa ni se sustituye por estrellas).
    var resenas = num(h.numeroResenas) ? h.numeroResenas.toLocaleString('es-ES') + ' reseñas' : null;
    var meta = [h.tipoAlojamiento, num(h.estrellas) !== null ? '★'.repeat(Math.max(1, Math.min(5, Math.round(h.estrellas)))) : null];
    if (num(h.valoracion) !== null) meta.push(decimal(h.valoracion) + (num(h.valoracionEscala) ? '/' + decimal(h.valoracionEscala) : '') + (resenas ? ' (' + resenas + ')' : ''));
    else meta.push('Sin valoración del proveedor' + (resenas ? ' (' + resenas + ')' : ''));
    main.appendChild(el('div', 'hotel-meta', meta.filter(Boolean).join(' · ')));
    var ubic = [h.zona, h.distanciaCentro && 'a ' + h.distanciaCentro + ' del centro'].filter(Boolean).join(' · ');
    if (ubic) main.appendChild(el('div', 'hotel-loc', ubic));
    var cond = [h.habitacion, h.cancelacionGratuita ? 'Cancelación gratuita' + (h.cancelacionHasta ? ' hasta ' + h.cancelacionHasta : '') : null].filter(Boolean).join(' · ');
    if (cond) main.appendChild(el('div', 'hotel-cond', cond));
    top.appendChild(main);

    // Precio del hotel (de su oferta principal). Con varias ofertas se resume como «desde» la más barata de las mostradas.
    var p = h.precio || {};
    var ofertas = ofertasOrdenadas(h);
    var conPrecio = ofertas.filter(function (o) { return num(o.porNocheMostrado) !== null || num(o.totalMostrado) !== null; });
    var porNoche = p.disponible ? p.porNoche : null, total = p.disponible ? p.total : null, moneda = p.moneda;
    var desde = false;
    if (conPrecio.length) {
      var o0 = conPrecio[0];
      porNoche = num(o0.porNocheMostrado); total = num(o0.totalMostrado); moneda = o0.moneda || moneda;
      desde = conPrecio.length > 1 && conPrecio.some(function (o) { return (o.porNocheMostrado !== o0.porNocheMostrado) || (o.totalMostrado !== o0.totalMostrado); });
    }
    var caja = el('div', 'hotel-price');
    var pn = formatearImporte(porNoche, moneda), pt = formatearImporte(total, moneda);
    if (pn || pt) {
      if (pn) caja.appendChild(el('strong', null, (desde ? 'Desde ' : '') + pn + ' / noche'));
      if (pt) caja.appendChild(el('small', null, pt + ' total de la estancia' + (conPrecio.length ? '' : (textoImpuestos(p.impuestosIncluidos) ? ' · ' + textoImpuestos(p.impuestosIncluidos) : '')) + (p.calculado && !conPrecio.length ? ' · importe calculado' : '')));
    } else caja.appendChild(el('small', null, 'Precio no disponible'));
    top.appendChild(caja);
    card.appendChild(top);
    marcarPrecio(card, num(p.porNoche) !== null && p.disponible ? p.porNoche : (p.disponible ? p.total : null), p.moneda, num(p.porNoche) !== null && p.disponible ? 'noche' : 'total');

    if (ofertas.length) {
      var sec = el('section', 'hotel-compare');
      sec.setAttribute('aria-label', 'Ofertas de ' + h.nombre);
      sec.appendChild(el('h5', 'hotel-compare-title', ofertas.length > 1 ? 'Compara ofertas' : 'Oferta disponible'));
      var lista = el('ul', 'hotel-offers');
      ofertas.forEach(function (o) { lista.appendChild(filaOferta(h, o, bloque)); });
      sec.appendChild(lista);
      card.appendChild(sec);
    } else {
      // Sin ofertas por proveedor: solo el enlace de respaldo (ficha del buscador), sin presentarlo como oferta.
      var href = urlSegura(h.enlace);
      if (href) {
        card.dataset.url = href;
        card.appendChild(enlace('hotel-link', href, h.enlaceEsAlternativo ? 'Ver en ' + (bloque.proveedor.id === 'apify-google-hotels' ? 'Google Hoteles' : bloque.proveedor.nombre) + ' ↗' : 'Ver alojamiento ↗'));
      } else card.appendChild(el('span', 'hotel-no-link', 'Enlace no disponible'));
    }
    return card;
  }

  var PESTANAS = [
    { id: 'recomendados', titulo: 'Alojamientos recomendados', corto: 'Recomendados' },
    { id: 'economicos', titulo: 'Alojamientos económicos', corto: 'Económicos' },
    { id: 'especiales', titulo: 'Alojamientos especiales', corto: 'Especiales' }
  ];

  function seccionHoteles(bloque) {
    var sec = el('section'); sec.dataset.bloque = 'hoteles'; sec.dataset.estado = bloque.estado; sec.dataset.total = String(bloque.total);
    sec.style.marginTop = '24px';
    sec.appendChild(el('h3', 'result-section-title hotels', 'Alojamientos'));
    notaEstado(bloque).forEach(function (n) { sec.appendChild(n); });
    if (!bloque.opciones.length) return sec;

    var clas, errorClasif = null;
    try { clas = clasificarHoteles(bloque.opciones, bloque); }
    catch (e) { errorClasif = String(e && e.message || e); clas = { recomendados: [], economicos: [], especiales: [], monedaComparada: null, comparables: 0, resumen: null }; }
    var cats = {}; // id de hotel → {categoria: [motivos]}
    var orden = {}; // categoria → id → posición
    var disponibles = PESTANAS.filter(function (t) { return clas[t.id].length; });
    disponibles.forEach(function (t) {
      orden[t.id] = {};
      clas[t.id].forEach(function (e, i) {
        (cats[e.hotel.id] = cats[e.hotel.id] || {})[t.id] = e.motivos; orden[t.id][e.hotel.id] = i;
      });
    });

    var contenedor = el('div', 'hotel-category-grid');
    var lista = el('div', 'hotel-results');
    var tarjetas = {};
    bloque.opciones.forEach(function (h, i) {
      var card = tarjetaHotel(h, bloque);
      card.dataset.cats = Object.keys(cats[h.id] || {}).join(' ');
      card.dataset.pos = String(i);
      var por = cats[h.id] || {};
      Object.keys(por).forEach(function (c) {
        var ul = el('ul', 'hotel-motivos'); ul.dataset.cat = c;
        por[c].forEach(function (m) { ul.appendChild(el('li', null, m)); });
        var top = card.querySelector('.hotel-main');
        if (top) top.appendChild(ul);
      });
      tarjetas[h.id] = card; lista.appendChild(card);
    });

    function activar(id) {
      lista.dataset.tab = id;
      var botones = contenedor.querySelectorAll('[role="tab"]');
      Array.prototype.forEach.call(botones, function (b) {
        var on = b.dataset.tab === id; b.setAttribute('aria-selected', on ? 'true' : 'false'); b.tabIndex = on ? 0 : -1;
      });
      bloque.opciones.forEach(function (h, i) {
        var card = tarjetas[h.id];
        var visible = id === 'todos' || !!(cats[h.id] && cats[h.id][id]);
        card.hidden = !visible;
        card.style.order = String(id === 'todos' ? i : (orden[id] && orden[id][h.id] !== undefined ? orden[id][h.id] : i));
      });
      var nota = contenedor.querySelector('.hotel-tab-nota');
      if (nota) nota.textContent = id === 'economicos' && clas.monedaComparada
        ? 'Comparados ' + clas.comparables + ' alojamientos con importes equivalentes (' + clas.monedaComparada + ', por noche, misma base de impuestos).'
        : id === 'todos' ? 'Todos los alojamientos devueltos por el proveedor, en su orden original.' : '';
    }

    if (disponibles.length) {
      var barra = el('div', 'hotel-tabs'); barra.setAttribute('role', 'tablist'); barra.setAttribute('aria-label', 'Clasificación de alojamientos');
      var defs = disponibles.concat([{ id: 'todos', titulo: 'Todos los alojamientos', corto: 'Todos' }]);
      defs.forEach(function (t) {
        var b = el('button', 'hotel-tab', null); b.type = 'button'; b.setAttribute('role', 'tab'); b.dataset.tab = t.id; b.title = t.titulo;
        b.appendChild(document.createTextNode(t.corto));
        b.appendChild(el('span', 'hotel-tab-n', String(t.id === 'todos' ? bloque.opciones.length : clas[t.id].length)));
        b.addEventListener('click', function () { activar(t.id); });
        barra.appendChild(b);
      });
      contenedor.appendChild(barra);
      contenedor.appendChild(el('p', 'hotel-tab-nota', ''));
    }
    // Una categoría que no aparece se explica con datos reales de ESTA búsqueda; nunca desaparece sin motivo.
    var ausentes = PESTANAS.filter(function (t) { return !clas[t.id].length; }).map(function (t) { return t.corto; });
    if (ausentes.length && !errorClasif) {
      var r = clas.resumen || {};
      var motivos = [];
      if (!clas.economicos.length) motivos.push(r.conPrecio ? 'Económicos: de ' + r.conPrecio + ' alojamientos con precio, ninguno tiene un importe comparable por noche (misma moneda y misma base de impuestos)' : 'Económicos: ningún alojamiento tiene precio publicado');
      if (!clas.recomendados.length) motivos.push('Recomendados: ninguno alcanza la calidad mínima (valoración ≥ 7,8/10 con ≥ 20 reseñas, o 4+ estrellas sin valoración)');
      if (!clas.especiales.length) motivos.push('Especiales: ningún alojamiento declara datos que lo acrediten (5 estrellas, boutique, resort, histórico o ubicación excepcional)');
      var nota = el('p', 'hotel-tab-ausentes', 'Sin pestaña — ' + motivos.join(' · '));
      contenedor.appendChild(nota);
    }
    if (errorClasif) contenedor.appendChild(el('p', 'hotel-tab-ausentes', 'No se pudo clasificar los alojamientos (' + errorClasif + '); se muestran todos.'));
    contenedor.appendChild(lista);
    sec.appendChild(contenedor);
    activar(disponibles.length ? disponibles[0].id : 'todos');
    return sec;
  }

  /* ---------- ACTIVIDADES ---------- */

  function tarjetaActividad(a) {
    var card = el('article', 'activity-card');
    marcar(card, 'activity', a.id, a.nombre);
    var main = el('div', 'activity-main');
    main.appendChild(el('div', 'activity-name', a.nombre));
    var det = [a.tipo, a.duracion, num(a.valoracion) !== null ? decimal(a.valoracion) + (num(a.numeroResenas) ? ' (' + a.numeroResenas.toLocaleString('es-ES') + ' reseñas)' : '') : null,
      a.plataforma, a.cancelacionGratuita ? 'Cancelación gratuita' : null].filter(Boolean);
    main.appendChild(el('div', 'activity-detail', det.join(' — ')));
    card.appendChild(main);
    var pr = a.precio || {};
    var badge;
    if (pr.esGratis) { badge = el('div', 'activity-price-badge free', 'GRATUITA'); badge.setAttribute('aria-label', 'Actividad anunciada como gratuita'); card.classList.add('is-free'); card.dataset.base = 'gratis'; }
    else if (num(pr.importe) !== null) {
      badge = el('div', 'activity-price-badge from', 'DESDE ' + formatearImporte(pr.importe, pr.moneda));
      badge.setAttribute('aria-label', 'Precio anunciado'); card.classList.add('is-paid'); marcarPrecio(card, pr.importe, pr.moneda, 'desde');
    } else { badge = el('div', 'activity-price-badge unknown', 'PRECIO NO DISPONIBLE'); badge.setAttribute('aria-label', 'Precio no facilitado por el proveedor'); }
    card.appendChild(badge);
    var href = urlSegura(a.enlace);
    if (href) { card.dataset.url = href; card.appendChild(enlace('activity-link', href, 'Ver actividad ↗')); }
    // Proveedor tal como lo dio el dato (nunca inventado): lo usa «Tu selección».
    if (a.plataforma) card.dataset.proveedor = String(a.plataforma);
    return card;
  }

  function seccionActividades(bloque) {
    var sec = el('section'); sec.dataset.bloque = 'actividades'; sec.dataset.estado = bloque.estado; sec.dataset.total = String(bloque.total);
    sec.style.marginTop = '24px';
    sec.appendChild(el('h3', 'result-section-title activities', 'Actividades'));
    notaEstado(bloque).forEach(function (n) { sec.appendChild(n); });
    if (bloque.opciones.length) {
      var lista = el('div', 'activity-results');
      bloque.opciones.forEach(function (a) { lista.appendChild(tarjetaActividad(a)); });
      sec.appendChild(lista);
    }
    return sec;
  }


  /* ---------- RESUMEN DE BÚSQUEDA (tarjetas de la conversación) ---------- */

  var ESTADO_TXT = { ok: ['Completo', 'ok'], sin_resultados: ['Sin resultados', 'vacio'], parcial: ['Parcial', 'parcial'] };
  function estadoResumen(estado, completo) {
    if (ESTADO_TXT[estado]) return ESTADO_TXT[estado];
    if (estado === 'error_proveedor' || estado === 'error_interno' || estado === 'error_parametros') return ['No disponible ahora', 'error'];
    return completo === false ? ESTADO_TXT.parcial : ESTADO_TXT.ok;
  }
  /** Menor importe de una lista si todos están en la misma moneda; null si no son comparables. */
  function minimoComparable(pares) {
    var con = pares.filter(function (x) { return x && num(x.importe) !== null && typeof x.moneda === 'string'; });
    if (!con.length) return null;
    if (con.some(function (x) { return x.moneda !== con[0].moneda; })) return null;
    var m = con.reduce(function (a, x) { return x.importe < a.importe ? x : a; }, con[0]);
    return { importe: m.importe, moneda: m.moneda };
  }

  /**
   * Datos mínimos y sin información técnica para las tarjetas de resumen (se guardan con el mensaje). Nada de identificadores del
   * proveedor, ejecuciones ni diagnósticos: solo lo que el viajero entiende.
   */
  function resumenDeBloques(resultados) {
    if (!resultados || typeof resultados !== 'object') return null;
    var salida = { vuelos: [], hoteles: [], actividades: [] };
    (resultados.vuelos || []).forEach(function (b) {
      var c = b.consulta || {};
      var completas = (b.opciones || []).filter(function (v) { return c.tipoViaje !== 'ida_vuelta' || v.esIdaVuelta !== false; });
      var desde = minimoComparable(completas.map(function (v) { return v.precio && { importe: v.precio.importe, moneda: v.precio.moneda }; }));
      var pp = minimoComparable(completas.map(function (v) { return v.precio && { importe: v.precio.porPersona, moneda: v.precio.moneda }; }));
      salida.vuelos.push({
        estado: b.estado, completo: b.completo, origen: (c.origen && (c.origen.texto || c.origen.iata)) || '', destino: (c.destino && (c.destino.texto || c.destino.iata)) || '',
        destinoRegreso: c.destinoRegreso || null, fechaIda: c.fechaIda || '', fechaVuelta: c.fechaVuelta || null, pasajeros: num(c.pasajeros) || 1,
        tipoViaje: c.tipoViaje || 'solo_ida', itinerarios: completas.length, parciales: (b.opciones || []).length - completas.length, desde: desde, porPersona: pp
      });
    });
    (resultados.hoteles || []).forEach(function (b) {
      var c = b.consulta || {};
      var ops = b.opciones || [];
      salida.hoteles.push({
        estado: b.estado, completo: b.completo, destino: (b.tramo && b.tramo.ciudad) || c.destino || '', total: ops.length, entrada: c.fechaEntrada || null, salida: c.fechaSalida || null,
        adultos: num(c.adultos) || null,
        desdeEstancia: minimoComparable(ops.map(function (h) { return h.precio && h.precio.disponible ? { importe: h.precio.total, moneda: h.precio.moneda } : null; })),
        desdeNoche: minimoComparable(ops.map(function (h) { return h.precio && h.precio.disponible ? { importe: h.precio.porNoche, moneda: h.precio.moneda } : null; }))
      });
    });
    (resultados.actividades || []).forEach(function (b) {
      var c = b.consulta || {};
      var ops = b.opciones || [];
      salida.actividades.push({
        estado: b.estado, completo: b.completo, destino: (b.tramo && b.tramo.ciudad) || c.destino || '', total: ops.length,
        gratis: ops.filter(function (a) { return a.precio && a.precio.esGratis; }).length,
        desde: minimoComparable(ops.map(function (a) { return a.precio && !a.precio.esGratis ? { importe: a.precio.importe, moneda: a.precio.moneda } : null; }))
      });
    });
    return salida.vuelos.length || salida.hoteles.length || salida.actividades.length ? salida : null;
  }

  function fechaCorta(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return iso || '';
    var d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return d.toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  function norm(t) { return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }

  /**
   * Tarjetas visuales de lo encontrado en una búsqueda. `sel` = selección actual del viaje (snapshot del Trip Builder);
   * `ir(pestana)` abre la pestaña de resultados. Devuelve un nodo o null si no hay nada que resumir.
   */
  function tarjetasResumen(resumen, sel, ir) {
    if (!resumen) return null;
    sel = Array.isArray(sel) ? sel : [];
    var caja = el('div', 'rsb'); caja.setAttribute('aria-label', 'Resumen de la búsqueda');
    function tarjeta(tipo, icono, titulo, estado, completo) {
      var c = el('section', 'rsb-card'); c.dataset.tipo = tipo;
      var cab = el('header', 'rsb-cab');
      cab.appendChild(el('span', 'rsb-icono', icono));
      cab.appendChild(el('h4', 'rsb-titulo', titulo));
      var e = estadoResumen(estado, completo);
      var chip = el('span', 'rsb-estado rsb-' + e[1], e[0]); cab.appendChild(chip);
      c.appendChild(cab);
      return c;
    }
    function dato(c, etiqueta, valor, clase) {
      if (valor === null || valor === undefined || valor === '') return;
      var f = el('div', 'rsb-dato' + (clase ? ' ' + clase : ''));
      f.appendChild(el('span', 'rsb-etq', etiqueta)); f.appendChild(el('strong', 'rsb-val', valor));
      c.appendChild(f);
    }
    function boton(c, texto, pestana) {
      if (typeof ir !== 'function') return;
      var b = el('button', 'rsb-ver', texto); b.type = 'button';
      b.addEventListener('click', function () { ir(pestana); });
      c.appendChild(b);
    }
    var delTipo = function (kind, ciudad) {
      return sel.filter(function (x) { return x.kind === kind && (!ciudad || !x.ciudad || norm(x.ciudad) === norm(ciudad)); });
    };
    (resumen.vuelos || []).forEach(function (v) {
      var idaVuelta = v.tipoViaje === 'ida_vuelta';
      var c = tarjeta('vuelos', '✈', 'Vuelos', v.estado, v.completo);
      c.appendChild(el('div', 'rsb-ruta', (v.origen || '—') + (idaVuelta ? ' ⇄ ' : ' → ') + (v.destino || '—')));
      dato(c, 'Tipo', idaVuelta ? 'Ida y vuelta' : 'Solo ida');
      dato(c, 'Fechas', fechaCorta(v.fechaIda) + (v.fechaVuelta ? ' → ' + fechaCorta(v.fechaVuelta) : ''));
      if (idaVuelta && v.destinoRegreso && v.destinoRegreso !== v.destino) dato(c, 'Regreso desde', v.destinoRegreso);
      dato(c, 'Viajeros', String(v.pasajeros));
      dato(c, idaVuelta ? 'Itinerarios completos' : 'Opciones', String(v.itinerarios));
      if (v.parciales) dato(c, 'Información parcial', v.parciales + ' (un solo sentido)');
      var d = v.desde && formatearImporte(v.desde.importe, v.desde.moneda);
      if (d) {
        dato(c, 'Desde', d + (v.pasajeros > 1 ? ' en total' : ''), 'rsb-precio');
        var pp = v.porPersona && formatearImporte(v.porPersona.importe, v.porPersona.moneda);
        if (pp && v.pasajeros > 1) dato(c, 'Por persona', pp);
      }
      var el1 = delTipo('flight'); if (el1.length) dato(c, 'Elegido', el1[0].name);
      boton(c, 'Ver vuelos', 'vuelos');
      caja.appendChild(c);
    });
    (resumen.hoteles || []).forEach(function (h) {
      var c = tarjeta('hoteles', '🛏', 'Alojamientos', h.estado, h.completo);
      c.appendChild(el('div', 'rsb-ruta', h.destino || 'Destino'));
      if (h.entrada) dato(c, 'Fechas', fechaCorta(h.entrada) + (h.salida ? ' → ' + fechaCorta(h.salida) : ''));
      dato(c, 'Alojamientos encontrados', String(h.total));
      var te = h.desdeEstancia && formatearImporte(h.desdeEstancia.importe, h.desdeEstancia.moneda);
      var tn = h.desdeNoche && formatearImporte(h.desdeNoche.importe, h.desdeNoche.moneda);
      if (te) dato(c, 'Desde (estancia completa)', te, 'rsb-precio');
      if (tn) dato(c, 'Desde por noche', tn);
      var s = delTipo('hotel', h.destino); if (s.length) dato(c, 'Seleccionados', s.map(function (x) { return x.name; }).join(', '));
      boton(c, 'Ver alojamientos', 'hoteles');
      caja.appendChild(c);
    });
    (resumen.actividades || []).forEach(function (a) {
      var c = tarjeta('actividades', '🎟', 'Actividades', a.estado, a.completo);
      c.appendChild(el('div', 'rsb-ruta', a.destino || 'Destino'));
      dato(c, 'Actividades encontradas', String(a.total));
      if (a.gratis) dato(c, 'Gratuitas', String(a.gratis));
      var d = a.desde && formatearImporte(a.desde.importe, a.desde.moneda);
      if (d) dato(c, 'Desde', d + ' por persona', 'rsb-precio');
      var s = delTipo('activity', a.destino); if (s.length) dato(c, 'Seleccionadas', s.length + ': ' + s.map(function (x) { return x.name; }).join(', '));
      boton(c, 'Ver actividades', 'actividades');
      caja.appendChild(c);
    });
    return caja.childNodes.length ? caja : null;
  }

  /* ---------- paneles ---------- */

  var SECCION = { vuelos: seccionVuelos, hoteles: seccionHoteles, actividades: seccionActividades };

  /**
   * Varias secciones del mismo tipo (p. ej. una por ciudad) se agrupan bajo el título de su destino. Un bloque que pertenece a un
   * tramo de una ruta multidestino (bloque.tramo, ver src/services/tramos-ruta.ts) SIEMPRE va en su sección, aunque sea el único
   * (p. ej. «Añade actividades en Cartagena»): lleva la clave canónica del tramo en data-tramo-id para que la web una resultados,
   * selecciones y navegación por destino sin comparar textos.
   */
  function nodosDeTipo(tipo, bloques) {
    if (!bloques.length) return [];
    var conTramo = bloques.some(function (b) { return b && b.tramo && b.tramo.id; });
    if (tipo === 'vuelos' || (bloques.length === 1 && !conTramo)) return bloques.map(SECCION[tipo]);
    return bloques.map(function (b) {
      var sec = el('section', 'multicity-section'); sec.style.marginTop = '28px';
      if (b.tramo && b.tramo.id) {
        sec.dataset.tramoId = b.tramo.id; sec.dataset.ciudad = b.tramo.ciudad || '';
        sec.dataset.orden = String(b.tramo.orden || 0); sec.dataset.rutaId = b.tramo.rutaId || '';
        if (b.tramo.noches) sec.dataset.noches = String(b.tramo.noches);
      }
      sec.appendChild(el('h3', 'multicity-title', (b.tramo && b.tramo.ciudad) || (b.consulta && b.consulta.destino) || 'Destino'));
      // Parada conservada al modificar la ruta pero con otras fechas: lo mostrado es de las fechas anteriores y se dice.
      if (b.fechasCambiadas) sec.appendChild(el('p', 'search-note estado-bloque', 'Al modificar la ruta han cambiado las fechas de este destino: estos resultados corresponden a las fechas anteriores. Vuelve a buscarlo para ver precios y disponibilidad actualizados.'));
      sec.appendChild(SECCION[tipo](b));
      return sec;
    });
  }

  function hayResultados(r) {
    return !!r && typeof r === 'object' && TIPOS.some(function (t) { return Array.isArray(r[t]) && r[t].length > 0; });
  }

  /** { vuelos:[nodos], hoteles:[nodos], actividades:[nodos], conteos:{…}, bloques:{…} }: solo los tipos con bloques en esta respuesta. */
  function paneles(r) {
    var out = { vuelos: [], hoteles: [], actividades: [], conteos: { vuelos: 0, hoteles: 0, actividades: 0 } };
    if (!r) return out;
    TIPOS.forEach(function (t) {
      var bloques = Array.isArray(r[t]) ? r[t] : [];
      out[t] = nodosDeTipo(t, bloques);
      out.conteos[t] = bloques.reduce(function (n, b) { return n + (b.opciones ? b.opciones.length : 0); }, 0);
    });
    return out;
  }

  /**
   * Para la portada (sin pestañas): cada tipo en su contenedor [data-panel-tipo]. Solo se sustituyen los tipos que trae esta
   * respuesta; un seguimiento sin búsquedas (o solo de hoteles) no borra el resto de tarjetas ya mostradas.
   */
  function renderizar(r, destino) {
    var p = paneles(r);
    TIPOS.forEach(function (t) {
      if (!p[t].length) return;
      Array.prototype.forEach.call(destino.querySelectorAll('[data-panel-tipo="' + t + '"]'), function (n) { n.remove(); });
      var caja = el('div'); caja.dataset.panelTipo = t;
      p[t].forEach(function (n) { caja.appendChild(n); });
      destino.appendChild(caja);
    });
    return p.conteos;
  }

  global.MogavelDatos = {
    hayResultados: hayResultados, paneles: paneles, resumenDeBloques: resumenDeBloques, tarjetasResumen: tarjetasResumen, renderizar: renderizar, clasificarHoteles: clasificarHoteles,
    formatearImporte: formatearImporte, TIPOS: TIPOS
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.MogavelDatos;
})(typeof window !== 'undefined' ? window : globalThis);
