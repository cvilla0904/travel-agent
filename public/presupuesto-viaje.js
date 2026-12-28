/*
 * Mogavel — presupuesto del viaje a partir de la selección real (una sola fuente de importes).
 *
 * Reglas:
 *  - Cada importe se cuenta UNA vez: el alojamiento aporta su total de estancia (nunca «por noche» + total); el vuelo, su total de
 *    itinerario; cada actividad, su importe.
 *  - Se separan importes publicados por el proveedor (vuelo, total de la estancia) de ESTIMACIONES («desde» de actividades, noches ×
 *    precio por noche cuando no hay total). Las actividades gratuitas y las de precio pendiente se identifican aparte.
 *  - No se suman monedas distintas ni importes sin moneda confirmada: sin total conjunto, subtotales por moneda.
 *  - Nunca hay «saldo disponible» (no se conoce un presupuesto máximo) y el total conocido no se presenta como coste final.
 *  - Vuelos y alojamiento son totales del grupo; el importe de una actividad es POR PERSONA: se multiplica por el nº de viajeros solo si
 *    se conoce (lo trae el vuelo o el alojamiento elegido); si no se conoce, no se inventa y se avisa.
 *  - Un alojamiento cuyas fechas cambiaron al modificar la ruta conserva el precio de las fechas anteriores: NO se suma (pendiente).
 *  - Siempre se listan los conceptos NO incluidos (transporte entre ciudades, comidas, otros gastos).
 * Script clásico: expone `MogavelPresupuesto` { calcular, renderizar }. No inventa datos.
 */
(function (global) {
  'use strict';

  var NO_INCLUIDO = ['Transporte entre ciudades y traslados', 'Comidas y bebidas', 'Otros gastos (seguros, propinas, compras…)'];

  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }
  function moneda(c) { return typeof c === 'string' && /^[A-Z]{3}$/.test(c) ? c : null; }
  function dinero(v, c) {
    if (num(v) === null) return '';
    if (moneda(c)) { try { return v.toLocaleString('es-ES', { style: 'currency', currency: c }); } catch (_) { return v.toLocaleString('es-ES') + ' ' + c; } }
    return v.toLocaleString('es-ES') + ' (moneda no confirmada)';
  }
  function noches(entrada, salida) {
    var a = Date.parse(String(entrada || '') + 'T00:00:00Z'), b = Date.parse(String(salida || '') + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b) || b <= a) return null;
    return Math.round((b - a) / 86400000);
  }
  function redondear(n) { return Math.round(n * 100) / 100; }

  /**
   * items: selección del viaje ({kind, name, ciudad, price:{value,currency,basis,free}, precioNoche, precioTotal, moneda, entrada, salida, impuestosIncluidos}).
   * Devuelve { vuelos, alojamientos, actividades, pendientes, subtotales: { [moneda]: {confirmado, estimado} }, total, noIncluido, ... }.
   */
  function calcular(items) {
    var lista = (items || []).filter(Boolean);
    var r = { vuelos: [], alojamientos: [], actividades: [], pendientes: [], subtotales: {}, monedaSinConfirmar: false, total: null, monedas: [], noIncluido: NO_INCLUIDO.slice(), ciudades: 0, viajeros: null, actividadesSinViajeros: false };
    lista.forEach(function (x) { if (r.viajeros === null && (x.kind === 'flight' || x.kind === 'hotel') && num(x.viajeros) !== null && x.viajeros > 0) r.viajeros = Math.round(x.viajeros); });
    function sumar(mon, clase, v) {
      var m = r.subtotales[mon] || (r.subtotales[mon] = { confirmado: 0, estimado: 0 });
      m[clase] = redondear(m[clase] + v);
    }
    var ciudades = {};
    lista.forEach(function (x) {
      var p = x.price || null;
      if (x.ciudad) ciudades[x.ciudad] = true;
      if (x.kind === 'flight') {
        if (!p || num(p.value) === null || p.value <= 0) { r.pendientes.push({ kind: 'vuelo', nombre: x.name }); return; }
        var mv = moneda(p.currency); if (!mv) r.monedaSinConfirmar = true; else sumar(mv, 'confirmado', p.value);
        r.vuelos.push({ nombre: x.name, importe: p.value, moneda: mv, clase: 'confirmado', tipo: x.tipoVuelo || null, aviso: x.aviso || null });
      } else if (x.kind === 'hotel') {
        var mon = moneda(x.moneda) || (p && moneda(p.currency));
        if (x.precioObsoleto) { r.pendientes.push({ kind: 'alojamiento', nombre: x.name, ciudad: x.ciudad || null, obsoleto: true }); r.alojamientos.push({ nombre: x.name, ciudad: x.ciudad || null, noches: noches(x.entrada, x.salida), porNoche: null, total: null, moneda: mon, clase: 'pendiente', obsoleto: true, aviso: x.aviso || null }); return; }
        var n = noches(x.entrada, x.salida);
        var porNoche = num(x.precioNoche) || (p && p.basis === 'noche' ? num(p.value) : null);
        var total = num(x.precioTotal) || (p && p.basis === 'total' ? num(p.value) : null);
        var clase = 'confirmado', calculado = false;
        if (!total && porNoche && n) { total = redondear(porNoche * n); clase = 'estimado'; calculado = true; }
        if (!total) { r.pendientes.push({ kind: 'alojamiento', nombre: x.name, ciudad: x.ciudad || null, porNoche: porNoche, moneda: mon }); r.alojamientos.push({ nombre: x.name, ciudad: x.ciudad || null, noches: n, porNoche: porNoche, total: null, moneda: mon, clase: 'pendiente' }); return; }
        if (!mon) r.monedaSinConfirmar = true; else sumar(mon, clase, total);
        r.alojamientos.push({ nombre: x.name, ciudad: x.ciudad || null, noches: n, porNoche: porNoche || (n ? redondear(total / n) : null), total: total, moneda: mon, clase: clase, calculado: calculado, impuestos: x.impuestosIncluidos === true ? 'incluidos' : x.impuestosIncluidos === false ? 'no incluidos' : null });
      } else {
        if (p && p.free) { r.actividades.push({ nombre: x.name, ciudad: x.ciudad || null, gratis: true, importe: 0, moneda: null, clase: 'gratis' }); return; }
        if (!p || num(p.value) === null || p.value <= 0) { r.pendientes.push({ kind: 'actividad', nombre: x.name, ciudad: x.ciudad || null }); r.actividades.push({ nombre: x.name, ciudad: x.ciudad || null, importe: null, moneda: null, clase: 'pendiente' }); return; }
        var ma = moneda(p.currency);
        var nv = r.viajeros && r.viajeros > 1 ? r.viajeros : 1;
        if (r.viajeros === null) r.actividadesSinViajeros = true;
        var importeTotal = redondear(p.value * nv);
        if (!ma) r.monedaSinConfirmar = true; else sumar(ma, 'estimado', importeTotal);
        r.actividades.push({ nombre: x.name, ciudad: x.ciudad || null, importe: importeTotal, porPersona: p.value, viajeros: nv, moneda: ma, clase: 'estimado', desde: p.basis === 'desde' });
      }
    });
    r.ciudades = Object.keys(ciudades).length;
    r.monedas = Object.keys(r.subtotales);
    // Total conocido solo con UNA moneda confirmada y sin importes de moneda no confirmada.
    if (r.monedas.length === 1 && !r.monedaSinConfirmar) {
      var m = r.subtotales[r.monedas[0]];
      r.total = { moneda: r.monedas[0], confirmado: m.confirmado, estimado: m.estimado, valor: redondear(m.confirmado + m.estimado) };
    }
    return r;
  }

  /** «Ciudad · nombre», sin repetir la ciudad si el nombre ya empieza por ella (el Trip Builder la antepone en algunos elementos). */
  function etiquetaCon(ciudad, nombre) {
    var n = String(nombre || '');
    if (!ciudad || n.toLowerCase().indexOf(String(ciudad).toLowerCase()) === 0) return n;
    return ciudad + ' · ' + n;
  }

  function el(doc, tag, clase, texto) { var e = doc.createElement(tag); if (clase) e.className = clase; if (texto != null && texto !== '') e.textContent = texto; return e; }
  function fila(doc, concepto, valor, nota, clase) {
    var li = el(doc, 'li', 'pv-fila' + (clase ? ' ' + clase : ''));
    var izq = el(doc, 'div', 'pv-izq'); izq.appendChild(el(doc, 'span', 'pv-concepto', concepto)); if (nota) izq.appendChild(el(doc, 'small', 'pv-nota', nota));
    li.appendChild(izq); li.appendChild(el(doc, 'strong', 'pv-valor', valor));
    return li;
  }
  function grupo(doc, titulo, filas) {
    if (!filas.length) return null;
    var g = el(doc, 'div', 'pv-grupo'); g.appendChild(el(doc, 'h4', null, titulo));
    var ul = el(doc, 'ul'); filas.forEach(function (f) { ul.appendChild(f); }); g.appendChild(ul);
    return g;
  }

  /** Bloque «Presupuesto del viaje». Devuelve un nodo (o null si no hay selección). */
  function renderizar(doc, items) {
    var r = calcular(items);
    if (!(items || []).filter(Boolean).length) return null;
    var s = el(doc, 'section', 'pv-presu'); s.setAttribute('aria-label', 'Presupuesto del viaje');
    var cab = el(doc, 'div', 'pv-cab'); cab.appendChild(el(doc, 'span', 'pv-kicker', 'PRESUPUESTO')); cab.appendChild(el(doc, 'h4', 'pv-titulo', 'Lo que sabemos hasta ahora')); s.appendChild(cab);

    var gv = grupo(doc, 'Vuelos', r.vuelos.map(function (v) { return fila(doc, v.nombre, dinero(v.importe, v.moneda), (v.tipo ? v.tipo + ' · ' : '') + 'Total del itinerario para todos los viajeros' + (v.aviso ? ' · ' + v.aviso : '')); }));
    if (gv) s.appendChild(gv);
    var ga = grupo(doc, 'Alojamiento por destino', r.alojamientos.map(function (a) {
      var etiqueta = etiquetaCon(a.ciudad, a.nombre);
      var partes = [];
      if (a.noches) partes.push(a.noches + (a.noches === 1 ? ' noche' : ' noches'));
      if (a.porNoche) partes.push(dinero(a.porNoche, a.moneda) + ' por noche');
      if (a.impuestos) partes.push('impuestos ' + a.impuestos);
      if (a.obsoleto) return fila(doc, etiqueta, 'Total pendiente', 'El precio era de las fechas anteriores y no se suma: vuelve a buscar este destino', 'pv-pendiente');
      if (a.clase === 'pendiente') return fila(doc, etiqueta, 'Total pendiente', partes.join(' · ') || 'Sin total de estancia', 'pv-pendiente');
      return fila(doc, etiqueta, dinero(a.total, a.moneda), 'Total de la estancia' + (partes.length ? ' · ' + partes.join(' · ') : '') + (a.calculado ? ' · estimado (noches × precio por noche)' : ''), a.clase === 'estimado' ? 'pv-estimado' : '');
    }));
    if (ga) s.appendChild(ga);
    var gc = grupo(doc, 'Actividades seleccionadas', r.actividades.map(function (a) {
      var etiqueta = etiquetaCon(a.ciudad, a.nombre);
      if (a.clase === 'gratis') return fila(doc, etiqueta, 'Gratuita', null, 'pv-gratis');
      if (a.clase === 'pendiente') return fila(doc, etiqueta, 'Precio pendiente', null, 'pv-pendiente');
      var base = a.desde ? 'Precio «desde» por persona (estimación)' : 'Importe por persona';
      return fila(doc, etiqueta, dinero(a.importe, a.moneda), a.viajeros > 1 ? dinero(a.porPersona, a.moneda) + ' × ' + a.viajeros + ' viajeros' + (a.desde ? ' · «desde» (estimación)' : '') : (r.actividadesSinViajeros ? base + ' · nº de viajeros no conocido: no se ha multiplicado' : base), 'pv-estimado');
    }));
    if (gc) s.appendChild(gc);

    var tot = el(doc, 'div', 'pv-total');
    if (r.total) {
      tot.dataset.estado = 'total';
      var l = el(doc, 'div', 'pv-total-linea'); l.appendChild(el(doc, 'span', null, 'Total conocido')); l.appendChild(el(doc, 'strong', 'pv-total-valor', dinero(r.total.valor, r.total.moneda))); tot.appendChild(l);
      if (r.total.confirmado && r.total.estimado) {
        tot.appendChild(el(doc, 'small', 'pv-desglose-total', 'Publicado por los proveedores: ' + dinero(r.total.confirmado, r.total.moneda) + ' · Estimaciones: ' + dinero(r.total.estimado, r.total.moneda)));
      } else if (r.total.estimado) tot.appendChild(el(doc, 'small', 'pv-desglose-total', 'Todo son estimaciones («desde» o noches × precio por noche).'));
    } else {
      tot.dataset.estado = 'sin-total';
      var motivo = r.monedaSinConfirmar ? 'Hay importes sin moneda confirmada.' : r.monedas.length > 1 ? 'Los importes están en monedas distintas y no se convierten.' : 'Todavía no hay importes que sumar.';
      tot.appendChild(el(doc, 'strong', null, 'Sin total conjunto'));
      tot.appendChild(el(doc, 'small', null, motivo + (r.monedas.length > 1 ? ' Subtotales: ' + r.monedas.map(function (m) { return dinero(r.subtotales[m].confirmado + r.subtotales[m].estimado, m); }).join(' · ') + '.' : '')));
    }
    s.appendChild(tot);
    if (r.pendientes.length) s.appendChild(el(doc, 'p', 'pv-aviso', 'Sin importe en el total: ' + r.pendientes.map(function (p) { return p.nombre; }).join(', ') + '.'));
    if (r.actividadesSinViajeros && r.actividades.some(function (a) { return a.clase === 'estimado'; })) s.appendChild(el(doc, 'p', 'pv-aviso', 'Las actividades se cuentan por persona: elige vuelo o alojamiento para que se tenga en cuenta el número de viajeros.'));
    var no = el(doc, 'div', 'pv-noincl'); no.appendChild(el(doc, 'strong', null, 'No incluido'));
    var ul = el(doc, 'ul'); r.noIncluido.forEach(function (c) { ul.appendChild(el(doc, 'li', null, c)); }); no.appendChild(ul);
    s.appendChild(no);
    s.appendChild(el(doc, 'p', 'pv-pie', 'El total conocido es una referencia, no el coste final del viaje: los importes se confirman con cada proveedor antes de reservar.'));
    return s;
  }

  global.MogavelPresupuesto = { calcular: calcular, renderizar: renderizar };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.MogavelPresupuesto;
})(typeof window !== 'undefined' ? window : globalThis);
