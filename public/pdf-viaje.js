/*
 * PDF del viaje: UN SOLO mecanismo para el botón de la propuesta final y para la petición hecha en el chat.
 *   preparar()  → lee la ÚLTIMA selección del navegador (trip-builder) y el contexto del viaje; no genera nada si faltan datos esenciales.
 *   generar()   → POST /api/pdf con ids y contexto (NUNCA importes ni totales); el servidor valida y recalcula todo.
 *   tarjeta()   → resultado visible: enlace de descarga real + qué quedó pendiente / sin verificar, o el error tal cual.
 *   generarEn() → preparar + generar + pintar la tarjeta (lo usan el botón y el chat).
 * Sin dependencias: usa MogavelEstado, MogavelTripBuilder y MogavelPresupuesto si están.
 */
(function (global) {
  'use strict';

  var CADUCIDAD_MS = 30 * 60 * 1000;
  var ESTILO = '.mpdf{margin:16px 0 0;padding:18px 20px;border-radius:16px;background:#f5efe5;border:1px solid #e3dccf;border-left:5px solid #e8743b;color:#142b48}' +
    '.mpdf h4{margin:0 0 4px;font-size:17px;font-family:Georgia,"Source Serif 4",serif}.mpdf p{margin:0;font-size:13px;line-height:1.5;color:#44546a}' +
    '.mpdf-btn,.mpdf-descarga{display:inline-block;margin-top:12px;border:0;background:#142b48;color:#fff!important;border-radius:11px;padding:12px 18px;font:inherit;font-size:13.5px;font-weight:750;cursor:pointer;text-decoration:none}' +
    '.mpdf-btn:disabled{opacity:.6;cursor:wait}.mpdf-estado{margin-top:10px;font-size:12.5px;line-height:1.5;color:#44546a}' +
    '.mpdf-estado[data-tipo=error]{color:#9a3b1f;font-weight:650}.mpdf-estado[data-tipo=ok]{color:#2f6b4f;font-weight:650}' +
    '.mpdf-lista{margin:6px 0 0;padding-left:18px;font-size:12px;color:#697789}.mpdf-lista strong{color:#9a5a1f}' +
    '#mogavel-trip-builder .mtb-pdf{margin:12px 0 0;padding:13px 14px;border-radius:14px;background:#f5efe5;border:1px solid #e3dccf;border-left:4px solid #e8743b;color:#142b48}' +
    '.mtb-pdf-cab{display:flex;align-items:center;gap:8px}.mtb-pdf-ico{font-size:18px;line-height:1}.mtb-pdf-titulo{flex:1;min-width:0;font-size:14px;line-height:1.25}' +
    '.mtb-pdf-cerrar{flex:0 0 auto;width:32px;height:32px;border:0;border-radius:50%;background:transparent;color:#697789;font-size:15px;line-height:1;cursor:pointer}.mtb-pdf-cerrar:hover{background:#ece3d4;color:#142b48}' +
    '.mtb-pdf-texto{margin:6px 0 0;font-size:12.5px;line-height:1.5;color:#44546a}' +
    '.mtb-pdf-btn{display:block;width:100%;min-height:44px;margin-top:10px;border:0;border-radius:11px;background:#142b48;color:#fff;font:inherit;font-size:13.5px;font-weight:750;cursor:pointer}.mtb-pdf-btn:disabled{opacity:.6;cursor:wait}' +
    '.mtb-pdf-cerrar:focus-visible,.mtb-pdf-btn:focus-visible{outline:3px solid #e8743b;outline-offset:2px}' +
    '.mtb-pdf-pill{display:none;margin-top:2px;font-size:11.5px;font-weight:700;color:#a85b3a}' +
    // Escritorio: aun con el panel plegado la tarjeta sigue a la vista (es pequeña). Móvil: plegado = solo la marca del encabezado.
    '@media(max-width:700px){#mogavel-trip-builder.mtb-collapsed .mtb-pdf{display:none}#mogavel-trip-builder.mtb-collapsed .mtb-pdf-pill{display:block}}' +
    '#mogavel-trip-builder .mpdf-salida{margin-top:8px}';
  function estilo() {
    if (document.getElementById('mpdf-estilo')) return;
    var s = document.createElement('style'); s.id = 'mpdf-estilo'; s.textContent = ESTILO; document.head.appendChild(s);
  }

  function leerEstado() { return (global.MogavelEstado && global.MogavelEstado.leer && global.MogavelEstado.leer()) || null; }

  /** Datos que se enviarán, o el motivo por el que NO se debe generar todavía. Nada de importes. */
  function preparar() {
    var est = leerEstado();
    var tb = global.MogavelTripBuilder;
    if (!est || !est.sessionId) return { ok: false, error: 'No se encuentra la sesión de esta búsqueda. Vuelve a buscar para crear el PDF.' };
    var sel = tb && typeof tb.seleccionPdf === 'function' ? tb.seleccionPdf() : { items: [], rutaId: '' };
    var items = sel.items || [];
    if (!items.length) return { ok: false, error: 'Todavía no has elegido nada. Elige al menos un vuelo, un alojamiento o una actividad y vuelve a pedir el PDF.' };
    var f = est.formulario || {};
    if (!f.ida || !f.vuelta || f.tipoViaje === 'solo_ida') return { ok: false, error: 'El PDF necesita las fechas de ida y de vuelta del viaje.' };
    var conCiudad = items.filter(function (x) { return x.ciudad; })[0];
    return {
      ok: true,
      cuerpo: {
        version: 1, sessionId: est.sessionId,
        viaje: { origen: f.origen || '', fechaIda: f.ida, fechaVuelta: f.vuelta, viajeros: parseInt(f.viajeros, 10) || null, rutaId: sel.rutaId || '', destino: conCiudad ? conCiudad.ciudad : '' },
        seleccion: items.map(function (x) { return { kind: x.kind, id: x.id, offerId: x.offerId || '', tramo: x.tramo || '', name: x.name }; })
      }
    };
  }

  function leerResumen(r) {
    try { return JSON.parse(decodeURIComponent(r.headers.get('X-Mogavel-Resumen') || '')) || null; } catch (_) { return null; }
  }

  /** Llama a /api/pdf. Devuelve { ok:true, blob, nombre, resumen } o { ok:false, error, estado }. */
  async function generar() {
    var p = preparar();
    if (!p.ok) return { ok: false, error: p.error, estado: 'datos' };
    var r;
    try { r = await fetch('/api/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p.cuerpo) }); }
    catch (_) { return { ok: false, error: 'No se pudo conectar con el servidor para crear el PDF. Inténtalo de nuevo.', estado: 'red' }; }
    if (!r.ok) {
      var e = 'No se pudo generar el PDF.';
      try { var j = await r.json(); if (j && j.error) e = j.error; } catch (_) { /* cuerpo no JSON */ }
      return { ok: false, error: e, estado: 'servidor', status: r.status };
    }
    var disp = r.headers.get('Content-Disposition') || '';
    var m = /filename="([^"]+)"/.exec(disp);
    return { ok: true, blob: await r.blob(), nombre: m ? m[1] : 'propuesta-mogavel.pdf', resumen: leerResumen(r) };
  }

  function el(tag, cls, txt) { var n = document.createElement(tag); if (cls) n.className = cls; if (txt != null) n.textContent = txt; return n; }
  function lista(titulo, items) {
    if (!items || !items.length) return null;
    var ul = el('ul', 'mpdf-lista');
    var h = el('li'); var s = el('strong', null, titulo); h.appendChild(s); ul.appendChild(h);
    items.forEach(function (x) { ul.appendChild(el('li', null, (x.nombre ? x.nombre + ': ' : '') + (x.motivo || x))); });
    return ul;
  }

  /** Contenido de la tarjeta de resultado (descarga real o error). */
  function tarjeta(res) {
    var caja = el('div', 'mpdf-resultado');
    if (!res.ok) {
      var p = el('p', 'mpdf-estado', res.error); p.dataset.tipo = 'error'; p.setAttribute('role', 'alert'); caja.appendChild(p);
      return caja;
    }
    var url = URL.createObjectURL(res.blob);
    var a = el('a', 'mpdf-descarga', 'Descargar PDF'); a.href = url; a.download = res.nombre; a.setAttribute('data-nombre', res.nombre);
    caja.appendChild(a);
    var tot = res.resumen && res.resumen.total ? ' Total conocido (referencia): ' + res.resumen.total.valor.toLocaleString('es-ES', { style: 'currency', currency: res.resumen.total.moneda }) + '.' : '';
    var ok = el('p', 'mpdf-estado', 'Tu PDF está listo (' + Math.max(1, Math.round(res.blob.size / 1024)) + ' KB). Los importes se han verificado con los resultados de tu búsqueda.' + tot); ok.dataset.tipo = 'ok'; ok.setAttribute('role', 'status');
    caja.appendChild(ok);
    var r = res.resumen || {};
    [lista('Pendientes (no suman al total)', r.pendientes), lista('No verificados (no se han podido contrastar y no suman)', r.noVerificados), lista('Excluidos del documento', r.excluidos), lista('Avisos', r.avisos)]
      .forEach(function (n) { if (n) caja.appendChild(n); });
    // El enlace es un blob de ESTA página y dura CADUCIDAD_MS: pasado ese tiempo se retira y se dice, en vez de dejar un enlace roto.
    setTimeout(function () {
      try { URL.revokeObjectURL(url); } catch (_) { /* ya liberado */ }
      var aviso = el('p', 'mpdf-estado', 'El enlace de descarga ha caducado. Pídeme el PDF de nuevo y lo genero con tu selección actual.'); aviso.dataset.tipo = 'error'; aviso.setAttribute('role', 'status');
      caja.replaceChildren(aviso);
    }, CADUCIDAD_MS);
    return caja;
  }

  var enCurso = false;
  /** preparar + generar + pintar en `destino`. `descargar`: abre la descarga sola (solo con un clic de la persona). */
  async function generarEn(destino, opciones) {
    opciones = opciones || {};
    if (enCurso) return { ok: false, error: 'Ya se está generando el PDF.', estado: 'ocupado' };
    enCurso = true; estilo();
    destino.replaceChildren(el('p', 'mpdf-estado', 'Generando tu PDF…'));
    destino.setAttribute('aria-busy', 'true');
    try {
      var res = await generar();
      if (res.ok) marcarDescargado(destino);   // ya tiene el PDF de ESTA selección: el aviso no se repite hasta que cambie
      var t = tarjeta(res);
      destino.replaceChildren(t);
      if (res.ok && opciones.descargar) { var a = t.querySelector('a.mpdf-descarga'); if (a) a.click(); }
      return res;
    } finally { enCurso = false; destino.removeAttribute('aria-busy'); }
  }

  /** Apartado destacado de la propuesta final: «¿Quieres descargar tu viaje en PDF?». */
  function bloqueFinal(items) {
    estilo();
    var caja = el('section', 'mpdf'); caja.id = 'mogavel-pdf-bloque'; caja.setAttribute('aria-label', 'Descargar el viaje en PDF');
    caja.appendChild(el('h4', null, '¿Quieres descargar tu viaje en PDF?'));
    caja.appendChild(el('p', null, 'Itinerario día a día, vuelos, alojamientos, actividades y presupuesto desglosado, con los importes verificados por el servidor.'));
    var aviso = null;
    try {
      var P = global.MogavelPresupuesto;
      var b = P && items && P.calcular(items);
      if (b && b.pendientes && b.pendientes.length) aviso = 'Hay ' + b.pendientes.length + (b.pendientes.length === 1 ? ' elemento pendiente' : ' elementos pendientes') + ' de precio: aparecerán como pendientes en el PDF y no se sumarán al total.';
    } catch (_) { /* sin aviso previo */ }
    if (aviso) caja.appendChild(el('p', 'mpdf-estado', aviso));
    var btn = el('button', 'mpdf-btn', 'Descargar mi viaje en PDF'); btn.type = 'button';
    var salida = el('div', 'mpdf-salida'); salida.setAttribute('aria-live', 'polite');
    btn.addEventListener('click', async function () {
      btn.disabled = true;
      try { await generarEn(salida, { descargar: true }); } finally { btn.disabled = false; }
    });
    caja.appendChild(btn); caja.appendChild(salida);
    return caja;
  }

  /** Petición hecha en el chat (resultados.documentos): mismo mecanismo; devuelve el nodo para la conversación. */
  function entradaChat(restaurado) {
    estilo();
    var caja = el('div', 'mpdf mpdf-chat'); var salida = el('div', 'mpdf-salida'); salida.setAttribute('aria-live', 'polite');
    caja.appendChild(salida);
    if (restaurado) {
      // Conversación recuperada tras recargar: el PDF anterior ya no existe en la página. NO se genera nada solo; se avisa y se ofrece repetirlo.
      var n = el('p', 'mpdf-estado', 'Este PDF se generó antes de recargar la página y su enlace ya no está disponible. Hay que generarlo de nuevo.'); n.dataset.tipo = 'error'; n.setAttribute('role', 'status');
      var b = el('button', 'mpdf-btn', 'Generar de nuevo'); b.type = 'button';
      b.addEventListener('click', async function () { b.disabled = true; try { await generarEn(salida, { descargar: false }); b.remove(); } finally { b.disabled = false; } });
      salida.appendChild(n); salida.appendChild(b);
      return caja;
    }
    generarEn(salida, { descargar: false });
    return caja;
  }


  /* ---------- Aviso visual en el panel «Tu selección» ---------- */
  // Tarjeta discreta dentro del panel flotante (escritorio y móvil). Solo LEE la selección y las fechas que ya hay en el navegador:
  // no genera ningún PDF ni llama a /api/pdf hasta que la persona pulsa «Descargar mi viaje en PDF» (mismo generarEn que el resto).
  var AVISO_TITULO = 'Tu itinerario completo en PDF';
  var AVISO_TEXTO = 'Día a día, con vuelos, alojamientos, actividades y presupuesto desglosado, en un solo documento.';
  var AVISO_BOTON = 'Descargar mi viaje en PDF';
  var AVISO_MAX_CIERRES = 2;   // tras cerrarlo dos veces ya no reaparece solo en esta sesión (queda la marca «PDF» del encabezado)
  var avisoMemoria = { firma: '', cerrado: false, descargado: false, cierres: 0 };
  var avisoNodo = null, avisoFirma = '';

  function firmaDe(cuerpo) {
    var v = cuerpo.viaje || {};
    var ids = (cuerpo.seleccion || []).map(function (x) { return [x.kind, x.id, x.offerId, x.tramo].join(':'); }).sort();
    return [v.fechaIda, v.fechaVuelta, v.rutaId, ids.join('|')].join('#');
  }
  function claveAlmacen(est) { return 'mogavel-pdf-aviso:' + (est && est.sessionId || ''); }
  function cargarAviso() {
    try {
      var est = leerEstado(); var raw = est && global.sessionStorage && global.sessionStorage.getItem(claveAlmacen(est));
      var m = raw ? JSON.parse(raw) : null;
      if (m && typeof m.firma === 'string') avisoMemoria = { firma: m.firma, cerrado: !!m.cerrado, descargado: !!m.descargado, cierres: +m.cierres || 0 };
    } catch (_) { /* sin almacenamiento: la memoria vive solo en esta página */ }
  }
  function guardarAviso() {
    try { var est = leerEstado(); if (est && global.sessionStorage) global.sessionStorage.setItem(claveAlmacen(est), JSON.stringify(avisoMemoria)); } catch (_) { /* opcional */ }
  }
  /** ¿Hay ya un itinerario a la vista? La propuesta final del viaje o una respuesta del asistente con su itinerario día a día. */
  function itinerarioListo() {
    try {
      if (global.document.getElementById('mogavel-trip-review')) return true;
      var kickers = global.document.querySelectorAll('#conversacion .cv-kicker');
      for (var i = 0; i < kickers.length; i++) if (/^\s*itinerario\s*$/i.test(kickers[i].textContent || '')) return true;
    } catch (_) { /* sin DOM de conversación */ }
    return false;
  }
  /** Decide si el aviso debe verse AHORA: { visible, firma }. Sin red. */
  function decidirAviso() {
    var p = preparar();
    if (!p.ok || !itinerarioListo()) return { visible: false, firma: '' };
    var firma = firmaDe(p.cuerpo);
    if (avisoMemoria.firma === firma && (avisoMemoria.cerrado || avisoMemoria.descargado)) return { visible: false, firma: firma };
    if (avisoMemoria.firma !== firma && avisoMemoria.cierres >= AVISO_MAX_CIERRES) return { visible: false, firma: firma };
    return { visible: true, firma: firma };
  }
  function quitarAviso() {
    if (avisoNodo && avisoNodo.parentNode) avisoNodo.parentNode.removeChild(avisoNodo);
    avisoNodo = null; avisoFirma = '';
    try { var pill = global.document.querySelector('#mogavel-trip-builder .mtb-pdf-pill'); if (pill) pill.parentNode.removeChild(pill); } catch (_) { /* opcional */ }
  }
  function construirAviso(firma) {
    var caja = el('section', 'mtb-pdf'); caja.setAttribute('role', 'region'); caja.setAttribute('aria-label', AVISO_TITULO);
    var cab = el('div', 'mtb-pdf-cab');
    var ico = el('span', 'mtb-pdf-ico', '📄'); ico.setAttribute('aria-hidden', 'true');
    var tit = el('strong', 'mtb-pdf-titulo', AVISO_TITULO);
    var cerrar = el('button', 'mtb-pdf-cerrar', '✕'); cerrar.type = 'button'; cerrar.setAttribute('aria-label', 'Cerrar el aviso del PDF');
    cab.appendChild(ico); cab.appendChild(tit); cab.appendChild(cerrar);
    var txt = el('p', 'mtb-pdf-texto', AVISO_TEXTO);
    var btn = el('button', 'mtb-pdf-btn', AVISO_BOTON); btn.type = 'button';
    var salida = el('div', 'mpdf-salida'); salida.setAttribute('aria-live', 'polite');
    cerrar.addEventListener('click', function () {
      avisoMemoria = { firma: firma, cerrado: true, descargado: avisoMemoria.firma === firma && avisoMemoria.descargado, cierres: avisoMemoria.cierres + 1 };
      guardarAviso(); quitarAviso();
    });
    btn.addEventListener('click', async function () {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        await generarEn(salida, { descargar: true });
      } finally { btn.disabled = false; }
    });
    caja.appendChild(cab); caja.appendChild(txt); caja.appendChild(btn); caja.appendChild(salida);
    return caja;
  }
  /** Un PDF generado por cualquier vía (botón del aviso, propuesta final o chat) silencia el aviso para esta selección. */
  function marcarDescargado(destino) {
    try {
      var p = preparar(); if (!p.ok) return;
      cargarAviso();
      avisoMemoria = { firma: firmaDe(p.cuerpo), cerrado: false, descargado: true, cierres: avisoMemoria.cierres };
      guardarAviso();
      // Si el PDF se pidió desde la propia tarjeta, se conserva (con su enlace de descarga); si no, se retira.
      if (avisoNodo && !(destino && avisoNodo.contains && avisoNodo.contains(destino))) quitarAviso();
    } catch (_) { /* opcional */ }
  }
  /** Pone, mantiene o quita el aviso según la selección, las fechas y el itinerario. Se llama al cambiar cualquiera de ellos. */
  function actualizarAviso() {
    try {
      var panel = global.document.getElementById('mogavel-trip-builder');
      if (!panel) { quitarAviso(); return false; }
      cargarAviso();
      var d = decidirAviso();
      if (!d.visible) { quitarAviso(); return false; }
      if (avisoNodo && avisoNodo.isConnected && avisoFirma === d.firma) return true;   // ya está y sigue vigente: no se repinta
      quitarAviso();
      estilo();
      avisoNodo = construirAviso(d.firma); avisoFirma = d.firma;
      var pie = panel.querySelector('.mtb-foot');
      if (pie && pie.parentNode) pie.parentNode.insertBefore(avisoNodo, pie); else panel.appendChild(avisoNodo);
      // Panel plegado (móvil): una marca discreta en el encabezado avisa de que hay PDF; al abrir el panel se ve la tarjeta.
      var total = panel.querySelector('.mtb-head-total');
      if (total && total.parentNode && !panel.querySelector('.mtb-pdf-pill')) { var pill = el('small', 'mtb-pdf-pill', '📄 PDF disponible'); total.parentNode.appendChild(pill); }
      return true;
    } catch (_) { return false; }
  }
  function reiniciarAviso() { avisoMemoria = { firma: '', cerrado: false, descargado: false, cierres: 0 }; quitarAviso(); }

  // Cambios de selección (trip-builder), de itinerario (resultados.js) y de fechas: se revisa tras un instante para agrupar ráfagas.
  var temporizadorAviso = null;
  function programarAviso() {
    if (temporizadorAviso) global.clearTimeout(temporizadorAviso);
    temporizadorAviso = global.setTimeout(function () { temporizadorAviso = null; actualizarAviso(); }, 250);
  }
  try {
    if (global.document && global.document.addEventListener) {
      global.document.addEventListener('mogavel:seleccion', programarAviso);
      global.document.addEventListener('mogavel:itinerario', programarAviso);
      global.document.addEventListener('mogavel:fechas', programarAviso);
    }
    // Carga de la página (conversación y selección recuperadas): una revisión inicial por si los eventos llegaron antes que este script.
    if (global.addEventListener) global.addEventListener('load', programarAviso);
  } catch (_) { /* sin eventos */ }

  global.MogavelPdf = { actualizarAviso: actualizarAviso, reiniciarAviso: reiniciarAviso, itinerarioListo: itinerarioListo, AVISO_TITULO: AVISO_TITULO, AVISO_BOTON: AVISO_BOTON, preparar: preparar, generar: generar, generarEn: generarEn, tarjeta: tarjeta, bloqueFinal: bloqueFinal, entradaChat: entradaChat, CADUCIDAD_MS: CADUCIDAD_MS };
})(typeof window !== 'undefined' ? window : globalThis);
