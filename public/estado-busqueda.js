/*
 * Mogavel — estado de la búsqueda entre la portada y /resultados.html.
 *
 * Guarda en sessionStorage (por pestaña del navegador): sessionId, formulario, mensaje enviado
 * al agente y las respuestas recibidas. Las selecciones del viaje las guarda trip-builder.js
 * (clave propia). Nada de esto toca el backend ni los proveedores.
 *
 * Script clásico: expone `MogavelEstado`. También puede usarse con un almacén inyectado
 * (para pruebas): MogavelEstado.crear(almacen).
 */
(function (global) {
  'use strict';

  var CLAVE = 'mogavel:search:v1';
  var MAX_RESPUESTAS = 30;
  var MAX_MENSAJES = 80;

  function almacenPorDefecto() {
    try { return global.sessionStorage || null; } catch (_) { return null; }
  }

  // Las imágenes no se usan en las tarjetas: no ocupan espacio en sessionStorage.
  function quitarImagenes(bloques) {
    return bloques.map(function (b) {
      return Object.assign({}, b, { opciones: (b.opciones || []).map(function (o) { var c = Object.assign({}, o); delete c.imagen; return c; }) });
    });
  }

  /**
   * Fusiona los bloques de una respuesta con los ya guardados. Sin tramos (un solo destino, vuelos) la respuesta SUSTITUYE a los
   * anteriores, como siempre. Con tramos de una ruta multidestino (bloque.tramo.id = «<rutaId>:<orden>»), cada bloque sustituye
   * solo al de SU tramo y los de las demás ciudades se conservan; si cambia la ruta (otro rutaId) se descartan los de la anterior.
   */
  function fusionarBloques(previos, nuevos) {
    var conTramo = function (b) { return b && b.tramo && b.tramo.id; };
    if (!Array.isArray(nuevos) || !nuevos.some(conTramo)) return nuevos;
    var ruta = nuevos.filter(conTramo)[0].tramo.rutaId;
    var mapa = {};
    (Array.isArray(previos) ? previos : []).forEach(function (b) { if (conTramo(b) && b.tramo.rutaId === ruta) mapa[b.tramo.id] = b; });
    nuevos.forEach(function (b) { if (conTramo(b) && b.tramo.rutaId === ruta) mapa[b.tramo.id] = b; });
    return Object.keys(mapa).map(function (k) { return mapa[k]; }).sort(function (a, b) { return (a.tramo.orden || 0) - (b.tramo.orden || 0); });
  }

  /** Ruta (rutaId) a la que pertenecen unos bloques de hoteles/actividades; '' = un solo destino; null = no hay bloques. */
  function rutaDe(bloques) {
    if (!Array.isArray(bloques) || !bloques.length) return null;
    var b = bloques.filter(function (x) { return x && x.tramo && x.tramo.id; })[0];
    return b ? String(b.tramo.rutaId || '') : '';
  }

  function crear(almacen) {
    function leer() {
      try {
        var crudo = almacen && almacen.getItem(CLAVE);
        if (!crudo) return null;
        var dato = JSON.parse(crudo);
        if (!dato || dato.v !== 1 || typeof dato.sessionId !== 'string' || !Array.isArray(dato.respuestas)) return null;
        // Estados guardados antes de existir `mensajes`: se reconstruye la línea de tiempo desde las respuestas.
        if (!Array.isArray(dato.mensajes)) {
          dato.mensajes = dato.respuestas.map(function (t) { return { tipo: 'agente', texto: t, t: dato.creada || 0 }; });
        }
        return dato;
      } catch (_) { return null; }
    }

    function escribir(dato) {
      try {
        if (!almacen) return false;
        almacen.setItem(CLAVE, JSON.stringify(dato));
        // Comprobación de lectura: en modo privado algunos navegadores no lanzan error pero no guardan.
        return almacen.getItem(CLAVE) !== null;
      } catch (_) { return false; }
    }

    return {
      CLAVE: CLAVE,

      /** Registra una búsqueda nueva (estado "pendiente"). Devuelve false si no se pudo guardar. */
      iniciar: function (datos) {
        if (!datos || typeof datos.sessionId !== 'string' || !datos.sessionId || typeof datos.mensaje !== 'string' || !datos.mensaje) return false;
        return escribir({
          v: 1,
          sessionId: datos.sessionId,
          mensaje: datos.mensaje,
          formulario: datos.formulario || {},
          modo: datos.modo || 'complete',
          estado: 'pendiente',
          error: null,
          respuestas: [],
          mensajes: [],
          creada: Date.now()
        });
      },

      leer: leer,

      /** pendiente → en_curso. Evita relanzar la búsqueda (y gastar créditos) si se recarga la página. */
      marcarEnCurso: function () {
        var d = leer(); if (!d) return false;
        d.estado = 'en_curso'; d.error = null;
        return escribir(d);
      },

      /**
       * Añade una respuesta del agente (la primera o las de seguimiento) y marca la búsqueda como completa.
       * `resultados` (datos estructurados de /api/chat): se conservan los ÚLTIMOS bloques de cada tipo en `ultimos`
       * (una búsqueda posterior del mismo tipo los sustituye; un seguimiento sin búsquedas no los borra).
       */
      agregarRespuesta: function (texto, resultados) {
        var d = leer(); if (!d || typeof texto !== 'string') return false;
        d.respuestas.push(texto);
        if (d.respuestas.length > MAX_RESPUESTAS) d.respuestas = d.respuestas.slice(-MAX_RESPUESTAS);
        var mensaje = { tipo: 'agente', texto: texto, t: Date.now() };
        if (resultados && typeof resultados === 'object') {
          mensaje.datos = true;
          d.ultimos = d.ultimos || {};
          try { var rs = global.MogavelDatos && global.MogavelDatos.resumenDeBloques(resultados); if (rs) mensaje.resumen = rs; } catch (_) { /* sin resumen: solo se pierde la tarjeta */ }
          // Cambio de ruta (otro rutaId, o de varios destinos a uno solo): lo que quedaba de la ruta anterior NO se mezcla con la
          // nueva — ni los demás tipos de resultado ni los vuelos de aquel viaje (si esta respuesta trae vuelos, sustituyen).
          var entrante = rutaDe(resultados.hoteles); if (entrante === null) entrante = rutaDe(resultados.actividades);
          if (entrante !== null) {
            var previa = rutaDe(d.ultimos.hoteles); if (previa === null) previa = rutaDe(d.ultimos.actividades);
            if (previa !== null && previa !== entrante) {
              d.ultimos = {}; d.tramoActivo = null; d.revisadas = {};
            }
          }
          ['vuelos', 'hoteles', 'actividades'].forEach(function (tipo) {
            var bloques = resultados[tipo];
            if (Array.isArray(bloques) && bloques.length) { d.ultimos[tipo] = fusionarBloques(d.ultimos[tipo], quitarImagenes(bloques)); mensaje.hayDatos = true; }
          });
        }
        d.mensajes.push(mensaje);
        if (d.mensajes.length > MAX_MENSAJES) d.mensajes = d.mensajes.slice(-MAX_MENSAJES);
        d.estado = 'completa'; d.error = null;
        return escribir(d);
      },

      /** Destino (tramo) que se está viendo y destinos ya revisados, para recuperarlos tras recargar. */
      fijarTramoActivo: function (id) {
        var d = leer(); if (!d) return false;
        d.tramoActivo = id || null;
        if (id) { d.revisadas = d.revisadas || {}; d.revisadas[id] = true; }
        return escribir(d);
      },

      /** Petición escrita por el usuario en la conversación (va antes de la respuesta del agente). */
      agregarMensajeUsuario: function (texto) {
        var d = leer(); if (!d || typeof texto !== 'string' || !texto.trim()) return false;
        d.mensajes.push({ tipo: 'usuario', texto: texto.trim(), t: Date.now() });
        if (d.mensajes.length > MAX_MENSAJES) d.mensajes = d.mensajes.slice(-MAX_MENSAJES);
        return escribir(d);
      },

      /**
       * Registra la propuesta seleccionada («Un viaje elegido por ti») en su posición cronológica.
       * Si la última propuesta es idéntica no se duplica; si cambió la selección, se añade una nueva.
       * Devuelve { ok, nueva }.
       */
      registrarPropuesta: function (items) {
        var d = leer(); if (!d || !Array.isArray(items)) return { ok: false, nueva: false };
        var firma = JSON.stringify(items);
        var ultima = null;
        for (var i = d.mensajes.length - 1; i >= 0; i--) { if (d.mensajes[i].tipo === 'propuesta') { ultima = d.mensajes[i]; break; } }
        if (ultima && JSON.stringify(ultima.items) === firma) return { ok: true, nueva: false };
        d.mensajes.push({ tipo: 'propuesta', items: items, t: Date.now() });
        if (d.mensajes.length > MAX_MENSAJES) d.mensajes = d.mensajes.slice(-MAX_MENSAJES);
        return { ok: escribir(d), nueva: true };
      },

      marcarError: function (mensaje) {
        var d = leer(); if (!d) return false;
        d.estado = d.respuestas.length ? 'completa' : 'error';
        d.error = String(mensaje || 'Error desconocido');
        return escribir(d);
      },

      limpiar: function () {
        try { if (almacen) almacen.removeItem(CLAVE); } catch (_) { /* nada */ }
      }
    };
  }

  var api = crear(almacenPorDefecto());
  api.crear = crear;
  api.fusionarBloques = fusionarBloques;
  global.MogavelEstado = api;
})(typeof window !== 'undefined' ? window : globalThis);
