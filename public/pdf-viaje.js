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
    '.mpdf-recordatorio{margin:12px 0 0;padding:0 0 0 10px;border-left:3px solid #e3dccf;font-size:12.5px;line-height:1.5;color:#697789}';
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
      if (res.ok) marcarFirmaActual();   // ya tiene el PDF de ESTA selección: no se le recuerda hasta que cambie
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


  /* ---------- Recordatorio discreto ---------- */
  // Una línea de texto bajo la respuesta del asistente, sin ventanas ni botones y SIN llamadas al servidor: solo lee la selección y las
  // fechas que ya hay en el navegador (preparar). El PDF se genera únicamente si la persona lo pide (botón de la propuesta o chat).
  var RECORDATORIO_TEXTO = 'Recuerda: cuando quieras, puedes descargar tu itinerario completo en PDF. Solo tienes que pedírmelo aquí.';
  var RECORDATORIO_CADA_RESPUESTAS = 5;   // mínimo de respuestas entre dos recordatorios (aunque cambie la selección)
  var memoria = { firma: '', respuestas: 0, ultimaMostrada: -1 };

  function firmaDe(cuerpo) {
    var v = cuerpo.viaje || {};
    var ids = (cuerpo.seleccion || []).map(function (x) { return [x.kind, x.id, x.offerId, x.tramo].join(':'); }).sort();
    return [v.fechaIda, v.fechaVuelta, v.rutaId, ids.join('|')].join('#');
  }
  function claveAlmacen(est) { return 'mogavel-pdf-recordatorio:' + (est && est.sessionId || ''); }
  function cargarMemoria() {
    try {
      var est = leerEstado(); var raw = est && global.sessionStorage && global.sessionStorage.getItem(claveAlmacen(est));
      var m = raw ? JSON.parse(raw) : null;
      if (m && typeof m.firma === 'string') memoria = { firma: m.firma, respuestas: +m.respuestas || 0, ultimaMostrada: typeof m.ultimaMostrada === 'number' ? m.ultimaMostrada : -1 };
    } catch (_) { /* sin almacenamiento: la memoria vive solo en esta página */ }
  }
  function guardarMemoria() {
    try { var est = leerEstado(); if (est && global.sessionStorage) global.sessionStorage.setItem(claveAlmacen(est), JSON.stringify(memoria)); } catch (_) { /* opcional */ }
  }
  function marcarFirmaActual() {
    try { var p = preparar(); if (p.ok) { memoria.firma = firmaDe(p.cuerpo); memoria.ultimaMostrada = memoria.respuestas; guardarMemoria(); } } catch (_) { /* opcional */ }
  }
  /** Llamar UNA vez por cada respuesta nueva del asistente (no al restaurar la conversación). Devuelve un nodo o null. */
  function recordatorio() {
    cargarMemoria();
    memoria.respuestas += 1;
    var nodo = null;
    try {
      var p = preparar();   // sin red: solo exige sesión, fechas de ida y vuelta y algo elegido
      if (p.ok) {
        var firma = firmaDe(p.cuerpo);
        var distinta = firma !== memoria.firma;
        var espera = memoria.ultimaMostrada < 0 || memoria.respuestas - memoria.ultimaMostrada >= RECORDATORIO_CADA_RESPUESTAS;
        if (distinta && espera) {
          estilo();
          nodo = el('p', 'mpdf-recordatorio', RECORDATORIO_TEXTO); nodo.setAttribute('role', 'note');
          memoria.firma = firma; memoria.ultimaMostrada = memoria.respuestas;
        }
      }
    } catch (_) { nodo = null; }
    guardarMemoria();
    return nodo;
  }
  function reiniciarRecordatorio() { memoria = { firma: '', respuestas: 0, ultimaMostrada: -1 }; }

  global.MogavelPdf = { recordatorio: recordatorio, reiniciarRecordatorio: reiniciarRecordatorio, RECORDATORIO_TEXTO: RECORDATORIO_TEXTO, preparar: preparar, generar: generar, generarEn: generarEn, tarjeta: tarjeta, bloqueFinal: bloqueFinal, entradaChat: entradaChat, CADUCIDAD_MS: CADUCIDAD_MS };
})(typeof window !== 'undefined' ? window : globalThis);
