/**
 * Calendario de rango (ida y vuelta) del buscador de Mogavel.
 *
 * Un único calendario para las dos fechas: al elegir la ida pasa solo a la vuelta, muestra el intervalo entre ambas y no deja
 * elegir como vuelta un día anterior a la ida. Los campos de fecha del formulario (#ida y #vuelta) siguen siendo visibles y
 * editables a mano; calendario y campos se mantienen sincronizados. Con «Solo ida» solo se elige una fecha.
 *
 * Dos partes en el mismo archivo (sin dependencias, mismo estilo que el resto de public/*.js):
 *  - LÓGICA PURA (fechas «YYYY-MM-DD», sin zona horaria): validación, selección y clases de cada día. Se prueba en Node.
 *  - COMPONENTE DOM (`montar`): ventana desplegable con el diseño de Mogavel (variables y tipografía del formulario).
 *
 * Expone `MogavelCalendario` en window y por `module.exports` (para las pruebas).
 */
(function (global) {
  'use strict';

  /* =========================================================
     LÓGICA PURA
     ========================================================= */

  var MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  var MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  var DIAS_SEMANA = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  var DIAS_SEMANA_LARGOS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function aIso(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }

  /** Fecha «YYYY-MM-DD» real del calendario (rechaza 2027-02-30, 2027-13-01, texto, etc.). */
  function esFechaValida(valor) {
    if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) return false;
    var p = valor.split('-').map(Number);
    var f = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    return f.getUTCFullYear() === p[0] && f.getUTCMonth() === p[1] - 1 && f.getUTCDate() === p[2];
  }

  function sumarDias(valor, n) {
    var p = valor.split('-').map(Number);
    var f = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return aIso(f.getUTCFullYear(), f.getUTCMonth() + 1, f.getUTCDate());
  }

  /** Diferencia en días entre dos fechas (b − a). */
  function diasEntre(a, b) {
    var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }

  /** «YYYY-MM-DD» de hoy en la zona horaria del navegador. */
  function hoyIso(fecha) {
    var d = fecha || new Date();
    return aIso(d.getFullYear(), d.getMonth() + 1, d.getDate());
  }

  /** Día de la semana (0 = lunes … 6 = domingo). */
  function diaSemana(valor) {
    var p = valor.split('-').map(Number);
    return (new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay() + 6) % 7;
  }

  function etiquetaCorta(valor) {
    if (!esFechaValida(valor)) return '';
    var p = valor.split('-').map(Number);
    return DIAS_SEMANA[diaSemana(valor)] + ', ' + p[2] + ' ' + MESES_CORTOS[p[1] - 1];
  }

  function etiquetaLarga(valor) {
    var p = valor.split('-').map(Number);
    return DIAS_SEMANA_LARGOS[diaSemana(valor)] + ', ' + p[2] + ' de ' + MESES[p[1] - 1] + ' de ' + p[0];
  }

  /**
   * Validación de las fechas de un viaje con vuelo (Viaje completo / Solo vuelos). `hoy` = «YYYY-MM-DD».
   *  - Sin ninguna fecha es válido (las puede dar el texto libre o pedirlas el agente).
   *  - Con «Solo ida» solo cuenta la fecha de ida; la de vuelta se ignora aunque conserve un valor.
   *  - En «Ida y vuelta» la vuelta, si se indica, nunca es anterior a la ida (ni igual si `minNoches` ≥ 1).
   */
  function validarFechasViaje(entrada) {
    var e = entrada || {};
    var ida = String(e.ida || '').trim(), vuelta = String(e.vuelta || '').trim();
    var soloIda = e.soloIda === true, hoy = e.hoy || '', minNoches = e.minNoches > 0 ? Math.floor(e.minNoches) : 0;
    if (soloIda) vuelta = '';
    if (!ida && !vuelta) return { ok: true, vacio: true, ida: '', vuelta: '' };
    if (!ida) return { ok: false, campo: 'ida', error: 'Indica la fecha de ida.' };
    if (!esFechaValida(ida)) return { ok: false, campo: 'ida', error: 'La fecha de ida no es válida.' };
    if (hoy && ida < hoy) return { ok: false, campo: 'ida', error: 'La fecha de ida no puede ser anterior a hoy.' };
    if (!vuelta) return { ok: true, vacio: false, ida: ida, vuelta: '' };
    if (!esFechaValida(vuelta)) return { ok: false, campo: 'vuelta', error: 'La fecha de vuelta no es válida.' };
    if (vuelta < ida) return { ok: false, campo: 'vuelta', error: 'La fecha de vuelta no puede ser anterior a la fecha de ida.' };
    if (minNoches && diasEntre(ida, vuelta) < minNoches) return { ok: false, campo: 'vuelta', error: 'La fecha de vuelta debe ser posterior a la fecha de ida.' };
    return { ok: true, vacio: false, ida: ida, vuelta: vuelta };
  }

  /** Primer día elegible como vuelta: la propia ida (o el día siguiente si se exigen noches); sin ida, hoy. */
  function minimoVuelta(estado, op) {
    var hoy = (op && op.hoy) || '';
    if (!estado.ida || !esFechaValida(estado.ida)) return hoy;
    return sumarDias(estado.ida, op && op.minNoches > 0 ? Math.floor(op.minNoches) : 0);
  }

  /** ¿No se puede elegir este día en la fase actual? Pasado → siempre; fase «vuelta» → los anteriores a la ida. */
  function diaDeshabilitado(dia, estado, op) {
    var hoy = (op && op.hoy) || '';
    if (hoy && dia < hoy) return true;
    if (op && op.soloIda) return false;
    if (estado.fase === 'vuelta' && estado.ida && dia < minimoVuelta(estado, op)) return true;
    return false;
  }

  /**
   * Clic en un día. Devuelve { ida, vuelta, fase, cerrar, rechazado? } (el estado de entrada no se modifica).
   *  - «Solo ida»: fija la ida y cierra.
   *  - Fase «ida»: fija la ida, borra la vuelta si ya no es válida y pasa SOLA a la fase «vuelta».
   *  - Fase «vuelta»: fija la vuelta (nunca anterior a la ida) y cierra. Sin ida elegida, el clic cuenta como ida.
   */
  function seleccionarDia(estado, dia, op) {
    var o = op || {};
    var base = { ida: estado.ida || '', vuelta: estado.vuelta || '', fase: estado.fase === 'vuelta' ? 'vuelta' : 'ida', cerrar: false };
    if (!esFechaValida(dia)) return Object.assign(base, { rechazado: 'fecha_invalida' });
    if (o.hoy && dia < o.hoy) return Object.assign(base, { rechazado: 'pasado' });
    if (o.soloIda) return { ida: dia, vuelta: base.vuelta, fase: 'ida', cerrar: true };
    if (base.fase === 'ida' || !base.ida || !esFechaValida(base.ida)) {
      var vueltaValida = base.vuelta && esFechaValida(base.vuelta) && base.vuelta >= minimoVuelta({ ida: dia }, o);
      return { ida: dia, vuelta: vueltaValida ? base.vuelta : '', fase: 'vuelta', cerrar: false };
    }
    if (dia < minimoVuelta(base, o)) return Object.assign(base, { rechazado: 'anterior_a_ida' });
    return { ida: base.ida, vuelta: dia, fase: 'vuelta', cerrar: true };
  }

  /** Clases visuales de un día: inicio, fin, rango entre ambos y vista previa al pasar el ratón en la fase «vuelta». */
  function clasesDeDia(dia, estado, hover, op) {
    var c = [];
    var ida = estado.ida, vuelta = estado.vuelta;
    var soloIda = !!(op && op.soloIda);
    if (ida && dia === ida) c.push('is-inicio');
    // Una vuelta anterior a la ida (tecleada a mano, aún sin corregir) no se pinta como parte del intervalo.
    var vueltaCoherente = !!vuelta && (!ida || vuelta >= ida);
    if (!soloIda && vueltaCoherente && dia === vuelta) c.push('is-fin');
    if (!soloIda && ida && vueltaCoherente && dia > ida && dia < vuelta) c.push('is-rango');
    if (!soloIda && estado.fase === 'vuelta' && ida && hover && !(vueltaCoherente && vuelta >= hover) && dia > ida && dia <= hover && dia !== vuelta) c.push('is-previa');
    if (!soloIda && ida && vueltaCoherente && ida !== vuelta) { if (dia === ida) c.push('is-borde-izq'); if (dia === vuelta) c.push('is-borde-der'); }
    return c;
  }

  /* =========================================================
     COMPONENTE DOM
     ========================================================= */

  function el(tag, clase, texto) {
    var n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto != null) n.textContent = texto;
    return n;
  }

  function primerDiaDelMes(anio, mes) { return aIso(anio, mes, 1); }
  function diasDelMes(anio, mes) { return new Date(Date.UTC(anio, mes, 0)).getUTCDate(); }

  /**
   * Monta el calendario sobre los campos existentes.
   * opciones: { ida: <input>, vuelta: <input>, contenedor: <elemento con position:relative>, ancla: <label de la ida>,
   *             hoy?: 'YYYY-MM-DD', soloIda?: boolean, minNoches?: number, alCambiar?: function, alError?: function(mensaje) }
   */
  function montar(opciones) {
    var inIda = opciones.ida, inVuelta = opciones.vuelta, cont = opciones.contenedor, ancla = opciones.ancla || inIda;
    var anclaArriba = opciones.anclaArriba || null; // elemento por encima del cual se abre hacia arriba (p. ej. la fila de «Solo ida», que no debe quedar tapada)
    var op = { hoy: opciones.hoy || hoyIso(), soloIda: !!opciones.soloIda, minNoches: opciones.minNoches || 0 };
    var estado = { ida: '', vuelta: '', fase: 'ida' };
    var abierto = false, hover = '';
    var dosMeses = function () { return !(global.matchMedia && global.matchMedia('(max-width: 640px)').matches); };
    var mesVisible = null; // { anio, mes } del primer mes mostrado

    var raiz = el('div', 'cal-rango');
    raiz.setAttribute('role', 'dialog');
    raiz.setAttribute('aria-label', 'Elegir fechas del viaje');
    raiz.hidden = true;
    var cabecera = el('div', 'cal-cabecera');
    var titulo = el('div', 'cal-titulo');
    titulo.setAttribute('aria-live', 'polite');
    var cerrarBtn = el('button', 'cal-cerrar', '×');
    cerrarBtn.type = 'button'; cerrarBtn.setAttribute('aria-label', 'Cerrar calendario');
    cabecera.appendChild(titulo); cabecera.appendChild(cerrarBtn);
    var navegacion = el('div', 'cal-nav');
    var prev = el('button', 'cal-flecha', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', 'Mes anterior');
    var sig = el('button', 'cal-flecha', '›'); sig.type = 'button'; sig.setAttribute('aria-label', 'Mes siguiente');
    var meses = el('div', 'cal-meses');
    navegacion.appendChild(prev); navegacion.appendChild(meses); navegacion.appendChild(sig);
    var pie = el('div', 'cal-pie');
    var resumen = el('div', 'cal-resumen');
    resumen.setAttribute('aria-live', 'polite');
    var listo = el('button', 'cal-listo', 'Listo'); listo.type = 'button';
    pie.appendChild(resumen); pie.appendChild(listo);
    raiz.appendChild(cabecera); raiz.appendChild(navegacion); raiz.appendChild(pie);
    cont.appendChild(raiz);

    function leer() {
      estado.ida = esFechaValida(inIda.value) ? inIda.value : '';
      estado.vuelta = esFechaValida(inVuelta.value) ? inVuelta.value : '';
    }

    function escribir(input, valor) {
      if (input.value === valor) return;
      input.value = valor;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function textoResumen() {
      if (op.soloIda) return estado.ida ? 'Solo ida · ' + etiquetaCorta(estado.ida) : 'Solo ida · elige la fecha de ida';
      var partes = [];
      partes.push('Ida: ' + (estado.ida ? etiquetaCorta(estado.ida) : '—'));
      partes.push('Vuelta: ' + (estado.vuelta ? etiquetaCorta(estado.vuelta) : '—'));
      if (estado.ida && estado.vuelta) {
        var n = diasEntre(estado.ida, estado.vuelta);
        partes.push(n === 0 ? 'mismo día' : n + (n === 1 ? ' noche' : ' noches'));
      }
      return partes.join(' · ');
    }

    function marcarCamposActivos() {
      [inIda, inVuelta].forEach(function (i) { var l = i.closest && i.closest('label'); if (l) l.classList.remove('is-fecha-activa'); });
      if (!abierto) return;
      var activo = op.soloIda || estado.fase === 'ida' ? inIda : inVuelta;
      var etiqueta = activo.closest && activo.closest('label');
      if (etiqueta) etiqueta.classList.add('is-fecha-activa');
    }

    function pintarMes(anio, mes) {
      var caja = el('div', 'cal-mes');
      caja.appendChild(el('div', 'cal-mes-titulo', MESES[mes - 1] + ' ' + anio));
      var semana = el('div', 'cal-semana');
      DIAS_SEMANA.forEach(function (d) { semana.appendChild(el('span', null, d)); });
      caja.appendChild(semana);
      var rejilla = el('div', 'cal-rejilla');
      rejilla.setAttribute('role', 'grid');
      var primero = primerDiaDelMes(anio, mes), vacios = diaSemana(primero), total = diasDelMes(anio, mes);
      for (var i = 0; i < vacios; i++) rejilla.appendChild(el('span', 'cal-vacio'));
      for (var d = 1; d <= total; d++) {
        var iso = aIso(anio, mes, d);
        var b = el('button', 'cal-dia', String(d));
        b.type = 'button'; b.dataset.fecha = iso;
        b.setAttribute('aria-label', etiquetaLarga(iso));
        var deshabilitado = diaDeshabilitado(iso, estado, op);
        if (deshabilitado) { b.disabled = true; b.classList.add('is-deshabilitado'); }
        if (iso === op.hoy) b.classList.add('is-hoy');
        clasesDeDia(iso, estado, hover, op).forEach(function (c) { b.classList.add(c); });
        if (iso === estado.ida || (!op.soloIda && iso === estado.vuelta)) b.setAttribute('aria-pressed', 'true');
        rejilla.appendChild(b);
      }
      caja.appendChild(rejilla);
      return caja;
    }

    function pintar() {
      if (!mesVisible) {
        var ref = estado.fase === 'vuelta' && estado.vuelta ? estado.vuelta : (estado.ida || op.hoy);
        var p = ref.split('-').map(Number);
        mesVisible = { anio: p[0], mes: p[1] };
      }
      titulo.textContent = op.soloIda ? 'Elige la fecha de ida' : (estado.fase === 'ida' ? 'Elige la fecha de ida' : 'Ahora elige la fecha de vuelta');
      meses.replaceChildren();
      var n = dosMeses() ? 2 : 1;
      raiz.classList.toggle('cal-un-mes', n === 1);
      for (var k = 0; k < n; k++) {
        var m = mesVisible.mes + k, a = mesVisible.anio;
        if (m > 12) { m -= 12; a += 1; }
        meses.appendChild(pintarMes(a, m));
      }
      var p0 = op.hoy.split('-').map(Number);
      prev.disabled = mesVisible.anio < p0[0] || (mesVisible.anio === p0[0] && mesVisible.mes <= p0[1]);
      resumen.textContent = textoResumen();
      marcarCamposActivos();
    }

    function posicionar() {
      var ref = ancla.closest ? (ancla.closest('label') || ancla) : ancla;
      var anchoCont = cont.clientWidth;
      var ancho = Math.min(anchoCont, dosMeses() ? 640 : anchoCont);
      raiz.style.width = ancho + 'px';
      raiz.style.top = (ref.offsetTop + ref.offsetHeight + 8) + 'px';
      raiz.style.bottom = 'auto';
      var izq = dosMeses() ? Math.max(0, Math.min(ref.offsetLeft, anchoCont - ancho)) : 0;
      raiz.style.left = izq + 'px';
    }

    /**
     * Posición vertical según el espacio REAL de la ventana (se llama con el calendario ya pintado, para conocer su alto):
     *  - cabe debajo del campo → debajo (comportamiento de siempre);
     *  - no cabe debajo pero sí encima → se abre hacia arriba, anclado por su borde inferior (no se mueve al cambiar de mes);
     *  - no cabe en ninguno → se queda debajo y se desplaza la página lo justo para verlo entero sin perder de vista el campo.
     * Si la propia ventana es más baja que el calendario, el CSS (max-height + scroll interno) garantiza llegar a días y «Listo».
     */
    function ajustarVertical() {
      if (!abierto) return;
      var ref = ancla.closest ? (ancla.closest('label') || ancla) : ancla;
      var margen = 8, alto = raiz.offsetHeight;
      var vh = global.innerHeight || document.documentElement.clientHeight;
      var r = ref.getBoundingClientRect();
      var tope = anclaArriba && cont.contains(anclaArriba) ? anclaArriba : ref; // la ventana subida acaba justo sobre este elemento
      var rt = tope.getBoundingClientRect();
      var debajo = vh - r.bottom - margen * 2, encima = rt.top - margen * 2;
      var arriba = false;
      raiz.style.top = (ref.offsetTop + ref.offsetHeight + margen) + 'px';
      raiz.style.bottom = 'auto';
      raiz.classList.remove('cal-arriba');
      if (alto > debajo && encima > debajo) {
        arriba = alto <= encima;
        if (arriba) {
          raiz.style.top = 'auto';
          raiz.style.bottom = (cont.clientHeight - (tope === ref ? ref.offsetTop : tope.offsetTop) + margen) + 'px';
          raiz.classList.add('cal-arriba');
        }
      }
      if (!arriba && alto > debajo) {
        // Ni arriba ni abajo caben enteros: se baja la página lo necesario (el campo sigue visible) y se vuelve a medir.
        var caja = raiz.getBoundingClientRect();
        var delta = Math.min(caja.bottom - (vh - margen), r.top - margen);
        if (delta > 0 && typeof global.scrollBy === 'function') global.scrollBy(0, delta);
      }
    }

    function abrir(fase) {
      leer();
      estado.fase = op.soloIda ? 'ida' : (fase || (estado.ida && !estado.vuelta ? 'vuelta' : 'ida'));
      if (estado.fase === 'vuelta' && !estado.ida) estado.fase = 'ida';
      mesVisible = null; hover = '';
      abierto = true;
      raiz.hidden = false;
      posicionar();
      pintar();
      ajustarVertical();
    }

    function cerrar() {
      if (!abierto) return;
      abierto = false; raiz.hidden = true; hover = '';
      marcarCamposActivos();
    }

    function aplicar(resultado) {
      if (resultado.rechazado) return;
      estado.ida = resultado.ida; estado.vuelta = resultado.vuelta; estado.fase = resultado.fase;
      escribir(inIda, resultado.ida);
      if (!op.soloIda) escribir(inVuelta, resultado.vuelta);
      sincronizarLimites();
      revisarCoherencia();
      if (resultado.cerrar) cerrar(); else pintar();
      if (typeof opciones.alCambiar === 'function') opciones.alCambiar({ ida: estado.ida, vuelta: estado.vuelta });
    }

    /** Atributos min de los campos nativos: refuerzan la regla (la vuelta nunca antes de la ida) también al teclear. */
    function sincronizarLimites() {
      inIda.min = op.hoy;
      var minV = estado.ida && esFechaValida(estado.ida) ? minimoVuelta({ ida: estado.ida }, op) : op.hoy;
      inVuelta.min = minV;
    }

    meses.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.cal-dia');
      if (!b || b.disabled) return;
      aplicar(seleccionarDia(estado, b.dataset.fecha, op));
    });
    meses.addEventListener('mouseover', function (e) {
      var b = e.target.closest && e.target.closest('.cal-dia');
      var nuevo = b && !b.disabled && estado.fase === 'vuelta' && !op.soloIda ? b.dataset.fecha : '';
      if (nuevo === hover) return;
      hover = nuevo;
      Array.prototype.forEach.call(meses.querySelectorAll('.cal-dia'), function (x) {
        x.classList.toggle('is-previa', clasesDeDia(x.dataset.fecha, estado, hover, op).indexOf('is-previa') !== -1);
      });
    });
    meses.addEventListener('mouseleave', function () {
      if (!hover) return;
      hover = '';
      Array.prototype.forEach.call(meses.querySelectorAll('.cal-dia.is-previa'), function (x) { x.classList.remove('is-previa'); });
    });
    prev.addEventListener('click', function () { var m = mesVisible.mes - 1, a = mesVisible.anio; if (m < 1) { m = 12; a -= 1; } mesVisible = { anio: a, mes: m }; pintar(); });
    sig.addEventListener('click', function () { var m = mesVisible.mes + 1, a = mesVisible.anio; if (m > 12) { m = 1; a += 1; } mesVisible = { anio: a, mes: m }; pintar(); });
    cerrarBtn.addEventListener('click', cerrar);
    listo.addEventListener('click', cerrar);
    raiz.addEventListener('keydown', function (e) { if (e.key === 'Escape') { cerrar(); inIda.focus(); } });
    document.addEventListener('mousedown', function (e) {
      if (!abierto) return;
      var dentro = raiz.contains(e.target) || inIda.contains(e.target) || inVuelta.contains(e.target) || (inIda.closest('label') && inIda.closest('label').contains(e.target)) || (inVuelta.closest('label') && inVuelta.closest('label').contains(e.target));
      if (!dentro) cerrar();
    });

    /* Campos nativos: se abre la ventana al enfocarlos o pulsarlos; escribir a mano sigue funcionando y se sincroniza. */
    function alEnfocar(fase) { return function () { abrir(fase); }; }
    inIda.addEventListener('focus', alEnfocar('ida'));
    inIda.addEventListener('click', alEnfocar('ida'));
    inVuelta.addEventListener('focus', alEnfocar('vuelta'));
    inVuelta.addEventListener('click', alEnfocar('vuelta'));
    [inIda, inVuelta].forEach(function (i) {
      i.addEventListener('keydown', function (e) { if (e.key === 'Escape') cerrar(); });
    });
    /** Marca (o limpia) la vuelta inválida: anterior a la ida. No se borra lo que el usuario escribió: se avisa y la validación del formulario impide buscar. */
    function revisarCoherencia() {
      var incoherente = !op.soloIda && !!estado.ida && !!inVuelta.value && esFechaValida(inVuelta.value) && inVuelta.value < minimoVuelta({ ida: estado.ida }, op);
      if (incoherente) {
        inVuelta.setAttribute('aria-invalid', 'true');
        var msg = op.minNoches > 0 ? 'La fecha de vuelta debe ser posterior a la fecha de ida.' : 'La fecha de vuelta no puede ser anterior a la fecha de ida.';
        if (typeof opciones.alError === 'function') opciones.alError(msg);
        resumen.textContent = msg;
      } else {
        inVuelta.removeAttribute('aria-invalid');
        if (typeof opciones.alError === 'function') opciones.alError('');
      }
      return incoherente;
    }
    inIda.addEventListener('change', function () {
      leer();
      sincronizarLimites();
      var incoherente = revisarCoherencia();
      if (abierto) { estado.fase = op.soloIda ? 'ida' : (estado.ida ? 'vuelta' : 'ida'); pintar(); if (incoherente) resumen.textContent = 'La fecha de vuelta no puede ser anterior a la fecha de ida.'; }
    });
    inVuelta.addEventListener('change', function () {
      leer();
      var incoherente = revisarCoherencia();
      if (abierto) { pintar(); if (incoherente) resumen.textContent = 'La fecha de vuelta no puede ser anterior a la fecha de ida.'; }
    });
    global.addEventListener('resize', function () { if (abierto) { posicionar(); pintar(); ajustarVertical(); } });

    sincronizarLimites();

    return {
      abrir: abrir,
      cerrar: cerrar,
      estaAbierto: function () { return abierto; },
      /** Activa o desactiva «Solo ida»: oculta/desactiva la vuelta del calendario y conserva la ida ya elegida. */
      establecerSoloIda: function (valor) {
        op.soloIda = !!valor;
        leer();
        revisarCoherencia();
        if (abierto) { estado.fase = 'ida'; pintar(); }
      },
      establecerMinNoches: function (n) { op.minNoches = n > 0 ? n : 0; sincronizarLimites(); leer(); revisarCoherencia(); },
      estado: function () { leer(); return { ida: estado.ida, vuelta: estado.vuelta, fase: estado.fase }; },
      refrescar: function () { leer(); sincronizarLimites(); if (abierto) pintar(); }
    };
  }

  var api = {
    montar: montar,
    esFechaValida: esFechaValida, sumarDias: sumarDias, diasEntre: diasEntre, hoyIso: hoyIso,
    validarFechasViaje: validarFechasViaje, seleccionarDia: seleccionarDia, diaDeshabilitado: diaDeshabilitado,
    clasesDeDia: clasesDeDia, minimoVuelta: minimoVuelta, etiquetaCorta: etiquetaCorta
  };
  global.MogavelCalendario = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
