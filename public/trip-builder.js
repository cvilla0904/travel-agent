/* Mogavel — constructor de viaje (capa UI aislada, sin llamadas a proveedores). */
(() => {
  // Un viaje puede tener varios destinos (tramos de una ruta). Alojamiento y actividades se eligen POR destino: `hoteles` guarda un
  // hotel por tramo (clave = id canónico del tramo; '' = viaje de un solo destino) y `activities` se indexa por tramo + id.
  const chosen = { flight: null, hoteles: new Map(), activities: new Map() };
  const storageKey = 'mogavel:trip-selection:v2';
  const legacyKey = 'mogavel:trip-selection:v1'; // formato anterior: { flight, hotel, activities[] }, sin destino
  const claveActividad = item => (item.tramo || '') + '|' + item.id;
  const persist = () => { try { sessionStorage.setItem(storageKey, JSON.stringify({ v: 2, flight: chosen.flight, hoteles: [...chosen.hoteles.values()], activities: [...chosen.activities.values()] })); sessionStorage.removeItem(legacyKey); } catch (_) {} }; // v2 sustituye a v1: no quedan dos fuentes que puedan duplicar
  const restore = () => {
    try {
      const v2 = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
      const saved = v2 || JSON.parse(sessionStorage.getItem(legacyKey) || 'null');
      if (!saved) return;
      chosen.flight = saved.flight || null;
      // v1: un único hotel sin destino → clave ''. v2: uno por tramo.
      const hoteles = Array.isArray(saved.hoteles) ? saved.hoteles : (saved.hotel ? [saved.hotel] : []);
      chosen.hoteles = new Map(hoteles.filter(Boolean).map(item => [item.tramo || '', item]));
      chosen.activities = new Map((saved.activities || []).filter(Boolean).map(item => [claveActividad(item), item]));
    } catch (_) {}
  };
  const labels = { flight: 'Vuelo', hotel: 'Alojamiento', activity: 'Experiencia' };
  let panel;
  // Importe mostrado al usuario: conserva la naturaleza "desde" y distingue gratuita de pendiente.
  // La moneda es la del dato (ISO 4217); si no se conoce se dice, nunca se asume EUR.
  const formatMoney = (value, currency) => {
    if (currency && /^[A-Z]{3}$/.test(currency)) {
      try { return value.toLocaleString('es-ES', { style: 'currency', currency }); } catch (_) { return value.toLocaleString('es-ES') + ' ' + currency; }
    }
    return value.toLocaleString('es-ES') + ' (moneda no confirmada)';
  };
  const amountLabel = price => {
    if (!price) return 'Precio por confirmar';
    if (price.free) return 'Gratuita';
    const text = formatMoney(price.value, price.currency);
    return price.basis === 'desde' ? 'Desde ' + text : price.basis === 'noche' ? text + ' por noche' : price.basis === 'total' ? text + ' total' : text;
  };

  // Total comparable de la selección. Solo se suma cuando TODOS los importes son del mismo concepto («total», «por noche» o
  // «desde») y de la misma moneda confirmada; las actividades gratuitas aportan 0 y no cambian el concepto. Nunca se suman
  // precios por noche con totales de estancia ni monedas distintas, y un elemento sin importe impide el total.
  // Devuelve { total: {value, currency, basis} | null, motivos: [...], aviso: string | null }; cada elemento conserva su importe individual.
  const MOTIVOS = {
    sin_importe: 'Hay elementos sin importe confirmado.',
    moneda_no_confirmada: 'Algún importe no tiene moneda confirmada.',
    monedas_distintas: 'Los importes están en monedas distintas.',
    conceptos_distintos: 'Los importes son de conceptos distintos (por noche, total o precio «desde»).'
  };
  function resumenPrecios(items) {
    const lista = (items || []).filter(Boolean);
    if (!lista.length) return { total: null, motivos: [], aviso: null };
    const motivos = [];
    if (lista.some(x => !x.price)) motivos.push('sin_importe');
    const pagados = lista.filter(x => x.price && !x.price.free);
    if (pagados.some(x => !(x.price.currency && /^[A-Z]{3}$/.test(x.price.currency)))) motivos.push('moneda_no_confirmada');
    else if (new Set(pagados.map(x => x.price.currency)).size > 1) motivos.push('monedas_distintas');
    if (new Set(pagados.map(x => x.price.basis || 'total')).size > 1) motivos.push('conceptos_distintos');
    if (motivos.length) {
      return { total: null, motivos, aviso: motivos.map(m => MOTIVOS[m]).join(' ') + ' No se calcula un total conjunto: consulta los importes en cada proveedor.' };
    }
    const value = Math.round(pagados.reduce((suma, x) => suma + x.price.value, 0) * 100) / 100;
    const currency = pagados.length ? pagados[0].price.currency : null;
    const basis = pagados.length ? (pagados[0].price.basis || 'total') : 'gratuita';
    return { total: { value, currency, basis }, motivos: [], aviso: null };
  }
  const totalLabel = total => {
    if (total.basis === 'gratuita') return 'Gratuita';
    const text = formatMoney(total.value, total.currency);
    if (total.basis === 'noche') return text + ' / noche';
    if (total.basis === 'desde') return 'Desde ' + text;
    return text;
  };

  const textOf = el => (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
  const titleOf = (card, kind) => {
    if (card.dataset && card.dataset.titulo) return card.dataset.titulo;
    const selector = kind === 'flight' ? '.flight-airline' : kind === 'hotel' ? '.hotel-name' : '.activity-name';
    return textOf(card.querySelector(selector)) || textOf(card).slice(0, 110);
  };
  function moneyOf(card, kind) {
    // Tarjetas construidas desde datos estructurados (render-datos.js): importe, moneda y base vienen en data-*.
    if (card.dataset && card.dataset.kind) {
      if (card.dataset.base === 'gratis') return { value: 0, currency: null, basis: 'gratuita', free: true };
      const value = Number(card.dataset.importe);
      if (card.dataset.importe === undefined || !Number.isFinite(value) || value <= 0) return null;
      return { value, currency: card.dataset.moneda || null, basis: card.dataset.base || 'total' };
    }
    // Tarjetas antiguas (estados guardados por versiones anteriores, sin data-*): lectura del texto.
    const text = textOf(card);
    if (kind === 'activity') {
      const badge = card.querySelector('.activity-price-badge');
      const label = textOf(badge);
      if (badge && /^GRATUITA$/i.test(label)) return { value: 0, currency: null, basis: 'gratuita', free: true };
      if (!badge || /CONSULTAR PRECIO|PRECIO POR CONFIRMAR/i.test(label)) return null;
      const m = label.match(/(?:DESDE\s*)?(\d[\d.,]*)\s*€/i);
      if (!m) return null;
      const value = Number(m[1].replace(/\./g, '').replace(',', '.'));
      return Number.isFinite(value) && value > 0 ? { value, currency: 'EUR', basis: 'desde' } : null;
    }
    const matches = [...text.matchAll(/(?:€\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|EUR|USD|GBP))/gi)];
    if (!matches.length) return null;
    const raw = matches[0][0].replace(/EUR|USD|GBP|€/gi, '').trim().replace(/\./g, '').replace(',', '.');
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return null;
    const token = matches[0][0].match(/EUR|USD|GBP/i)?.[0]?.toUpperCase() || (matches[0][0].includes('€') ? 'EUR' : null);
    return { value, currency: token };
  }
  // Pinta la propuesta («Un viaje elegido por ti») en el elemento dado. Misma salida que antes de extraerla.
  function fillReview(review, items) {
    const money = amountLabel;
    const known = items.filter(x => x.price).length;
    review.innerHTML = '<div class="mtr-top"><div><span class="mtr-kicker">TU PROPUESTA</span><h3>Un viaje elegido por ti</h3><p>' + items.length + ' elementos · ' + known + ' con importe identificado</p></div><span class="mtr-stamp">✦ A tu medida</span></div><div class="mtr-grid">' + items.map(x => {
      const ico = x.kind === 'flight' ? '✈' : x.kind === 'hotel' ? '▦' : '◇';
          return '<article class="mtr-card"><span class="mtr-icon" aria-hidden="true">' + ico + '</span><div class="mtr-copy"><small>' + esc(x.type) + '</small><strong>' + esc(x.name) + '</strong><span>' + esc(money(x.price)) + '</span></div><span class="mtr-check" aria-label="Incluido">✓</span></article>';
        }).join('') + '</div><div class="mtr-bottom"><div><small>Estado del viaje</small><strong>Propuesta · Sin reservar</strong></div><span>Los importes pendientes se confirmarán con el proveedor.</span></div>';
    review.appendChild(botonPdf());
    // Presupuesto desglosado a partir de ESTA selección (misma fuente que el panel): una sola vez y sin mezclar «por noche» con totales.
    try {
      const P = window.MogavelPresupuesto;
      const nodo = P && P.renderizar(document, items);
      if (nodo) review.appendChild(nodo);
    } catch (_) { /* sin presupuesto desglosado: solo se pierde este bloque */ }
  }

  /* ---------- PDF de la propuesta ----------
   * Solo se envía QUÉ se eligió (ids) y el contexto del viaje: nunca importes ni totales. El servidor los toma de los resultados
   * que él mismo entregó (src/services/pdf-viaje-validacion.ts) y recalcula el presupuesto. */
  function botonPdf() {
    const caja = document.createElement('div'); caja.className = 'mtr-pdf';
    caja.innerHTML = '<button type="button" class="mtr-pdf-btn">Descargar propuesta en PDF</button><p class="mtr-pdf-msg" role="status" aria-live="polite"></p>';
    const btn = caja.querySelector('button'), msg = caja.querySelector('.mtr-pdf-msg');
    btn.addEventListener('click', async () => {
      msg.textContent = ''; msg.dataset.tipo = '';
      const est = (window.MogavelEstado && window.MogavelEstado.leer && window.MogavelEstado.leer()) || null;
      const f = (est && est.formulario) || {};
      const items = allSelected();
      if (!est || !est.sessionId) { msg.textContent = 'No se encuentra la sesión de esta búsqueda. Vuelve a buscar para crear el PDF.'; msg.dataset.tipo = 'error'; return; }
      if (!items.length) { msg.textContent = 'Elige al menos un vuelo, alojamiento o actividad.'; msg.dataset.tipo = 'error'; return; }
      if (!f.ida || !f.vuelta || f.tipoViaje === 'solo_ida') { msg.textContent = 'El PDF necesita las fechas de ida y de vuelta del viaje.'; msg.dataset.tipo = 'error'; return; }
      const conCiudad = items.find(x => x.ciudad);
      const cuerpo = {
        version: 1, sessionId: est.sessionId,
        viaje: { origen: f.origen || '', fechaIda: f.ida, fechaVuelta: f.vuelta, viajeros: parseInt(f.viajeros, 10) || null, rutaId: rutaActual() || '', destino: conCiudad ? conCiudad.ciudad : '' },
        seleccion: items.map(x => ({ kind: x.kind, id: x.id, offerId: x.offerId || '', tramo: x.tramo || '', name: x.name })),
      };
      btn.disabled = true; const texto = btn.textContent; btn.textContent = 'Generando PDF…';
      try {
        const r = await fetch('/api/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) });
        if (!r.ok) { let e = 'No se pudo generar el PDF.'; try { const j = await r.json(); if (j && j.error) e = j.error; } catch (_) {} throw new Error(e); }
        const blob = await r.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url; a.download = 'propuesta-mogavel.pdf'; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        msg.textContent = 'PDF generado. Los importes se han verificado con los resultados de tu búsqueda.'; msg.dataset.tipo = 'ok';
      } catch (e) { msg.textContent = e && e.message ? e.message : 'No se pudo generar el PDF.'; msg.dataset.tipo = 'error'; }
      finally { btn.disabled = false; btn.textContent = texto; }
    });
    return caja;
  }
  function setupPanel() {
    if (panel?.isConnected) return;
    panel = document.createElement('aside');
    panel.id = 'mogavel-trip-builder';
    panel.setAttribute('aria-live', 'polite');
    panel.innerHTML = '<div class="mtb-head"><div><span class="mtb-kicker">TU VIAJE</span><strong>Tu selección</strong><small class="mtb-head-total"></small></div><button type="button" class="mtb-close" aria-label="Plegar o desplegar Tu viaje" aria-expanded="true">−</button></div><div class="mtb-items"></div><div class="mtb-total"></div><p class="mtb-foot">Estimación orientativa. Confirma el importe y las condiciones en el proveedor.</p><button type="button" class="mtb-continue">Continuar con mi viaje</button>';
    document.body.appendChild(panel);
    const closeBtn = panel.querySelector('.mtb-close');
    const syncCollapsed = () => { const c = panel.classList.contains('mtb-collapsed'); closeBtn.setAttribute('aria-expanded', String(!c)); closeBtn.textContent = c ? '+' : '−'; };
    const toggle = () => { panel.classList.toggle('mtb-collapsed'); syncCollapsed(); };
    closeBtn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    panel.querySelector('.mtb-head').addEventListener('click', toggle);
    panel.querySelector('.mtb-head').style.cursor = 'pointer';
    // En móvil el panel es un desplegable inferior: empieza plegado para no tapar los resultados.
    try { if (window.matchMedia('(max-width:700px)').matches) panel.classList.add('mtb-collapsed'); } catch (_) {}
    syncCollapsed();
    // El panel es fijo y puede tapar el final de la página: se reserva debajo un espacio igual a su altura actual (plegado o no), de
    // modo que la última tarjeta y sus botones siempre se pueden desplazar por encima del panel.
    const reserva = document.createElement('div'); reserva.id = 'mtb-reserva'; reserva.setAttribute('aria-hidden', 'true');
    document.body.appendChild(reserva);
    const reservar = () => { try { reserva.style.height = panel.hidden ? '0' : (panel.offsetHeight + 24) + 'px'; } catch (_) {} };
    try { if (typeof ResizeObserver === 'function') new ResizeObserver(reservar).observe(panel); } catch (_) {}
    reservar();
    panel.querySelector('.mtb-continue').addEventListener('click', () => {
      const items = allSelected();
      if (!items.length) { alert('Selecciona al menos una opción para continuar.'); return; }
      const input = document.getElementById('chatMessage');
      const chatBox = document.getElementById('chatBox');
      // En /resultados.html la propuesta se inserta en su posición cronológica dentro de la conversación.
      const mostrarPropuesta = window.MogavelResultados && window.MogavelResultados.mostrarPropuesta;
      if (typeof mostrarPropuesta === 'function') {
        mostrarPropuesta(items.map(x => ({ kind: x.kind, type: x.type, name: x.name, price: x.price, proveedor: x.proveedor || null, ciudad: x.ciudad || null, precioNoche: x.precioNoche || null, precioTotal: x.precioTotal || null, moneda: x.moneda || null, impuestosIncluidos: x.impuestosIncluidos === undefined ? null : x.impuestosIncluidos, entrada: x.entrada || null, salida: x.salida || null, viajeros: x.viajeros || null, tipoVuelo: x.tipoVuelo || null, aviso: x.aviso || null, precioObsoleto: x.precioObsoleto === true })));
      } else if (chatBox) {
        let review = document.getElementById('mogavel-trip-review');
        if (!review) {
          review = document.createElement('section');
          review.id = 'mogavel-trip-review';
          review.className = 'mtr-review';
          const composer = chatBox.querySelector('.chat-input');
          if (composer) chatBox.insertBefore(review, composer);
          else chatBox.appendChild(review);
        }
        fillReview(review, items);
        review.scrollIntoView({behavior:'smooth',block:'center'});
      }
      if (input) {
        input.placeholder = '¿Qué quieres ajustar? Ej. Cambiar el hotel, quitar una actividad o completar el itinerario.';
        input.value = '';
        input.focus({preventScroll:true});
      }
    });
    const style = document.createElement('style');
    style.textContent = `      .mtr-review{margin:22px 0 18px;padding:clamp(18px,3vw,30px);border:1px solid #dfe7ee;border-radius:22px;background:linear-gradient(135deg,#fff 0%,#f5f8fb 100%);box-shadow:0 14px 38px rgba(20,43,72,.07)}
      .mtr-review .mtr-top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:20px}
      .mtr-review .mtr-kicker{font-size:10px;letter-spacing:1.8px;font-weight:800;color:#d26c49}
      .mtr-review h3{margin:5px 0 4px;font:700 clamp(21px,2.4vw,29px)/1.15 Georgia,serif;color:#142b48}
      .mtr-review .mtr-top p{margin:0;color:#687b91;font-size:13px}
      .mtr-review .mtr-stamp{flex-shrink:0;background:#fff1e5;color:#a85b3a;border-radius:99px;padding:8px 12px;font-size:11px;font-weight:750}
      .mtr-review .mtr-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
      .mtr-review .mtr-card{display:flex;align-items:flex-start;gap:12px;padding:15px;background:#fff;border:1px solid #e4eaf0;border-radius:15px;min-width:0}
      .mtr-review .mtr-icon{display:grid;place-items:center;flex:0 0 42px;height:42px;border-radius:13px;background:#edf3f7;color:#203d60;font-size:21px}
      .mtr-review .mtr-copy{display:grid;gap:4px;min-width:0;flex:1}
      .mtr-review .mtr-copy small{font-size:10px;letter-spacing:.8px;text-transform:uppercase;font-weight:800;color:#78889b}
      .mtr-review .mtr-copy strong{font-size:14px;line-height:1.35;color:#1e2c3d;overflow-wrap:anywhere}
      .mtr-review .mtr-copy span{font-size:13px;font-weight:750;color:#203d60}
      .mtr-review .mtr-check{color:#13864a;font-weight:900}
      .mtr-review .mtr-bottom{display:flex;align-items:center;justify-content:space-between;gap:18px;border-top:1px solid #e1e8ee;margin-top:16px;padding-top:14px}
      .mtr-review .mtr-bottom div{display:grid;gap:3px}
      .mtr-review .mtr-bottom small{color:#78889b;font-size:10px;text-transform:uppercase;letter-spacing:.7px;font-weight:800}
      .mtr-review .mtr-bottom strong{color:#142b48;font-size:13px}
      .mtr-review .mtr-bottom>span{max-width:340px;color:#687b91;font-size:12px;text-align:right}
      #chatBox .chat-input{align-items:stretch}
      #chatBox #chatMessage{min-height:100px;max-height:240px;padding:16px 18px;border:1px solid #d9e2eb;border-radius:14px;font:500 15px/1.55 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;resize:vertical;background:#fff;color:#1e2c3d;box-shadow:inset 0 1px 2px rgba(20,43,72,.025)}
      #chatBox #chatMessage:focus{outline:3px solid rgba(32,61,96,.12);border-color:#203d60}
      #chatBox #chatMessage::placeholder{color:#8190a1}
      @media(max-width:700px){.mtr-review .mtr-grid{grid-template-columns:1fr}.mtr-review .mtr-top{display:grid}.mtr-review .mtr-bottom{align-items:flex-start;flex-direction:column}.mtr-review .mtr-bottom>span{text-align:left}}

      #mogavel-trip-builder{position:fixed;z-index:1000;right:18px;bottom:18px;width:min(460px,calc(100vw - 32px));max-height:min(78vh,850px);overflow:auto;background:#fff;border:1px solid #dce4ea;border-radius:18px;box-shadow:0 14px 50px #142b4828;padding:17px;color:#1e2c3d;font:14px/1.45 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif}
      #mogavel-trip-builder[hidden]{display:none!important}
      .flight-card>.mtb-select,.hotel-card>.mtb-select,.activity-card>.mtb-select{display:flex;grid-column:1/-1;grid-row:auto;width:100%;min-height:38px;margin:0;padding:10px 15px;white-space:normal;text-align:center;line-height:1.2;font-size:13px;border-radius:10px}
      .flight-card>.mtb-select{grid-column:1/-1}
      .hotel-card>.mtb-select,.activity-card>.mtb-select{align-self:stretch;justify-self:stretch;flex-basis:100%}
      .mtb-continue:disabled{opacity:.6;cursor:wait}
      .mtb-grupo{margin:10px 0 4px}.mtb-grupo-titulo{margin:0 0 4px;font:700 12px/1.2 Inter,sans-serif;letter-spacing:.9px;text-transform:uppercase;color:#d26c49}.mtr-pdf{margin-top:14px}.mtr-pdf-btn{border:0;background:#142b48;color:#fff;border-radius:11px;padding:12px 18px;font:inherit;font-size:13px;font-weight:750;cursor:pointer}.mtr-pdf-btn:disabled{opacity:.6;cursor:wait}.mtr-pdf-msg{margin:8px 0 0;font-size:12px;color:#697789}.mtr-pdf-msg[data-tipo=error]{color:#9a3b1f;font-weight:650}.mtr-pdf-msg[data-tipo=ok]{color:#2f6b4f}.mtb-aviso{display:block;margin-top:3px;color:#9a5a1f;font-size:11.5px;font-weight:600;line-height:1.35}.mtb-enlace{font-size:12px;font-weight:700;color:#203d60}.mtb-desglose{margin:8px 0 0;font-size:12px;color:#516176}.mtb-desglose[hidden]{display:none}
      .mtb-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}.mtb-head>div{display:grid;gap:3px}.mtb-head strong{font-size:18px;color:#142b48}.mtb-kicker{font-size:10px;letter-spacing:1.3px;color:#728498;font-weight:700}.mtb-head-total{font-size:12px;font-weight:700;color:#13864a}.mtb-head-total:empty{display:none}.mtb-close{border:1px solid #dce4ea;background:#fff;border-radius:8px;width:32px;height:32px;font-size:20px;color:#203d60;cursor:pointer}.mtb-items{display:grid;gap:10px}.mtb-item{display:flex;align-items:center;gap:11px;padding:13px;background:linear-gradient(110deg,#f5f8fa,#fff);border:1px solid #e7edf2;border-radius:13px;box-shadow:0 2px 8px #142b4808}.mtb-item-copy{display:grid;gap:3px}.mtb-item-icon{flex-basis:40px;height:40px;font-size:19px}.mtb-item span{font-size:13px}.mtb-item small{font-size:12px}.mtb-item-copy{flex:1;min-width:0}.mtb-item-icon{display:grid;place-items:center;flex:0 0 34px;height:34px;background:#e8f0f4;border-radius:10px;font-size:16px}.mtb-item b{display:block;font-size:10px;letter-spacing:.35px;color:#718093;text-transform:uppercase}.mtb-item span{display:block;font-size:12px;font-weight:700;overflow-wrap:anywhere;line-height:1.35}.mtb-item small{display:block;color:#536b84;font-size:11px;font-weight:650;margin-top:3px}.mtb-remove{border:1px solid #ecd3d3;background:#fff;color:#a33;cursor:pointer;font-size:12px;font-weight:600;align-self:center;min-height:36px;min-width:44px;padding:6px 10px;border-radius:9px}.mtb-total{margin-top:14px;padding:13px;background:#f2f6f9;border:1px solid #e5ecf2;border-radius:12px;font-size:12px;color:#536b84}.mtb-total strong{display:block;color:#142b48;font-size:24px}.mtb-foot{font-size:10px;color:#778494;margin:8px 0}.mtb-continue{width:100%;padding:12px;border:0;border-radius:10px;background:#142b48;color:#fff;font-weight:700;cursor:pointer}.mtb-select{display:inline-flex;align-items:center;justify-content:center;margin-top:12px;padding:9px 13px;border:1px solid #203d60;border-radius:9px;background:#fff;color:#203d60;font-weight:700;cursor:pointer}.mtb-select[aria-pressed="true"]{background:#203d60;color:#fff}.mtb-collapsed .mtb-items,.mtb-collapsed .mtb-total,.mtb-collapsed .mtb-foot,.mtb-collapsed .mtb-continue{display:none}
      /* La cabecera con el control de plegar/desplegar se queda fija arriba del panel mientras se desplaza su contenido. */
      #mogavel-trip-builder .mtb-head{position:sticky;top:-17px;z-index:3;margin:-17px -17px 12px;padding:17px 17px 10px;background:#fff;border-radius:18px 18px 0 0;box-shadow:0 1px 0 #e7edf2}
      #mogavel-trip-builder.mtb-collapsed .mtb-head{margin-bottom:-17px;box-shadow:none}
      .mtb-close{flex:0 0 auto;touch-action:manipulation}
      @media(max-width:700px){#mogavel-trip-builder .mtb-head{top:-12px;margin:-12px -14px 10px;padding:12px 14px 10px;border-radius:18px 18px 0 0}#mogavel-trip-builder.mtb-collapsed .mtb-head{margin-bottom:-12px}.mtb-close{width:44px;height:44px}}
      @media(max-width:700px){#mogavel-trip-builder{left:0;right:0;bottom:0;width:100%;max-height:72vh;border-radius:18px 18px 0 0;border-bottom:0;padding:12px 14px calc(12px + env(safe-area-inset-bottom,0px));box-shadow:0 -10px 34px #142b4824}.mtb-collapsed .mtb-head{margin-bottom:0}.mtb-item span{max-width:none}}
    `;
    document.head.appendChild(style);
  }
  // Alojamiento elegido: proveedor, total de la estancia, fechas y condiciones tal como se mostraron en la oferta.
  const fechaCorta = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.split('-').reverse().join('/') : '';
  function detalleHotel(x) {
    if (x.kind !== 'hotel' || !x.proveedor) return '';
    const partes = ['Proveedor: ' + x.proveedor];
    if (x.precioTotal) partes.push(formatMoney(x.precioTotal, x.moneda) + ' total' + (x.impuestosIncluidos === true ? ' (impuestos incluidos)' : x.impuestosIncluidos === false ? ' (sin impuestos)' : ''));
    if (x.entrada && x.salida) partes.push(fechaCorta(x.entrada) + ' → ' + fechaCorta(x.salida));
    if (x.condiciones) partes.push(x.condiciones);
    return '<small class="mtb-detalle" data-proveedor="' + esc(x.proveedor) + '">' + esc(partes.join(' · ')) + '</small>';
  }
  // Orden de «Tu selección»: vuelo, y por destino (en el orden de la ruta) su hotel y sus actividades.
  const ordenDe = x => (x.orden === undefined || x.orden === null ? 0 : Number(x.orden)) || 0;
  const hrefSeguro = u => /^https?:\/\//i.test(u || '') ? u : '';
  // Actividad elegida: proveedor tal como lo dio el dato y enlace, sin inventar nada.
  function detalleActividad(x) {
    if (x.kind !== 'activity' || !x.proveedor) return '';
    return '<small class="mtb-detalle" data-proveedor="' + esc(x.proveedor) + '">' + esc('Proveedor: ' + x.proveedor) + '</small>';
  }
  function enlaceOferta(x) {
    const href = hrefSeguro(x.url);
    return href && x.kind !== 'flight' ? '<a class="mtb-enlace" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + (x.kind === 'hotel' ? 'Ver oferta ↗' : 'Ver actividad ↗') + '</a>' : '';
  }
  // Desglose por destino: noches y total de alojamiento (solo si TODOS comparten moneda y tienen total) y número de actividades.
  function desglose(items) {
    const hoteles = items.filter(x => x.kind === 'hotel');
    if (!hoteles.length) return null;
    const conTotal = hoteles.filter(x => Number.isFinite(x.precioTotal) && x.precioTotal > 0 && x.moneda);
    const monedas = new Set(conTotal.map(x => x.moneda));
    const completo = conTotal.length === hoteles.length && monedas.size === 1;
    const suma = completo ? Math.round(conTotal.reduce((n, x) => n + x.precioTotal, 0) * 100) / 100 : null;
    const nombreMoneda = completo ? conTotal[0].moneda : null;
    const nHot = hoteles.length;
    return { hoteles: nHot, total: suma, moneda: nombreMoneda, texto: completo
      ? 'Alojamiento (' + nHot + (nHot === 1 ? ' destino' : ' destinos') + '): ' + formatMoney(suma, nombreMoneda)
      : 'Alojamiento: ' + nHot + (nHot === 1 ? ' hotel elegido' : ' hoteles elegidos') + ', sin total conjunto (importes sin total, en monedas distintas o sin moneda confirmada).' };
  }
  function allSelected() {
    const porOrden = (a, b) => ordenDe(a) - ordenDe(b);
    const hoteles = [...chosen.hoteles.values()].sort(porOrden);
    const actividades = [...chosen.activities.values()];
    const tramos = [...new Set([...hoteles, ...actividades].map(x => x.tramo || ''))]
      .sort((a, b) => ordenDe([...hoteles, ...actividades].find(x => (x.tramo || '') === a) || {}) - ordenDe([...hoteles, ...actividades].find(x => (x.tramo || '') === b) || {}));
    const lista = [chosen.flight];
    tramos.forEach(t => { lista.push(...hoteles.filter(x => (x.tramo || '') === t), ...actividades.filter(x => (x.tramo || '') === t)); });
    return lista.filter(Boolean);
  }
  const hotelDe = tramo => chosen.hoteles.get(tramo || '') || null;
  function render() {
    setupPanel();
    persist();
    const items = allSelected();
    panel.hidden = items.length === 0;
    panel.querySelector('.mtb-kicker').textContent = items.length ? 'TU VIAJE · ' + items.length + (items.length === 1 ? ' ELEMENTO' : ' ELEMENTOS') : 'TU VIAJE';
    try { document.dispatchEvent(new CustomEvent('mogavel:seleccion')); } catch (_) {}
    // Agrupado por destino cuando el viaje tiene varios: cada grupo lleva su ciudad y solo sus elementos.
    const itemHtml = (x, i) => {
      const icon = x.kind === 'flight' ? '✈️' : x.kind === 'hotel' ? '🏨' : '◇';
      const amount = amountLabel(x.price);
      return '<div class="mtb-item" data-kind="' + x.kind + '"><div class="mtb-item-icon" aria-hidden="true">' + icon + '</div><div class="mtb-item-copy"><b>' + x.type + '</b><span>' + esc(x.name) + '</span><small>' + esc(amount) + '</small>' + (x.aviso ? '<small class="mtb-aviso">' + esc(x.aviso) + '</small>' : '') + detalleHotel(x) + detalleActividad(x) + enlaceOferta(x) + '</div><button type="button" class="mtb-remove" data-i="' + i + '">Quitar</button></div>';
    };
    const hayDestinos = items.some(x => x.tramo);
    let html = '';
    if (!items.length) html = '<p style="color:#718093;font-size:12px;margin:0">Elige un vuelo, un alojamiento y las experiencias que te interesen.</p>';
    else if (!hayDestinos) html = items.map(itemHtml).join('');
    else {
      let actual = null;
      items.forEach((x, i) => {
        const grupo = x.kind === 'flight' ? '__vuelo' : (x.tramo || '__sin');
        if (grupo !== actual) {
          if (actual !== null) html += '</section>';
          actual = grupo;
          const titulo = x.kind === 'flight' ? 'Vuelos' : (x.ciudad || 'Otros');
          html += '<section class="mtb-grupo" data-tramo="' + esc(x.kind === 'flight' ? '' : (x.tramo || '')) + '"><h4 class="mtb-grupo-titulo">' + esc(titulo) + '</h4>';
        }
        html += itemHtml(x, i);
      });
      html += '</section>';
    }
    panel.querySelector('.mtb-items').innerHTML = html;
    panel.querySelectorAll('.mtb-remove').forEach(btn => btn.addEventListener('click', () => {
      const item = items[Number(btn.dataset.i)];
      if (item.kind === 'flight') chosen.flight = null;
      else if (item.kind === 'hotel') chosen.hoteles.delete(item.tramo || '');
      else chosen.activities.delete(claveActividad(item));
      document.querySelectorAll('.mtb-select').forEach(b => refreshButton(b));
      render();
    }));
    // El total solo se calcula si los importes son comparables (resumenPrecios); si no, se dice la causa concreta.
    const resumen = resumenPrecios(items);
    const totalEl = panel.querySelector('.mtb-total');
    totalEl.dataset.estado = !items.length ? 'vacio' : resumen.total ? 'total' : 'aviso';
    totalEl.innerHTML = !items.length ? ''
      : resumen.total
        ? '<small>' + (items.length > 1 ? 'Total estimado' : 'Importe') + '</small><strong>' + esc(totalLabel(resumen.total)) + '</strong>'
        : esc(resumen.aviso);
    // Alojamiento por destinos: línea aparte, con su propia regla (totales de estancia comparables en la misma moneda).
    let desg = panel.querySelector('.mtb-desglose');
    if (!desg) { desg = document.createElement('p'); desg.className = 'mtb-desglose'; totalEl.insertAdjacentElement('beforebegin', desg); }
    const d = hayDestinos ? desglose(items) : null;
    desg.hidden = !d; desg.textContent = d ? d.texto : '';
    if (d) { desg.dataset.total = d.total === null ? '' : String(d.total); desg.dataset.moneda = d.moneda || ''; }
    // Con el panel plegado (móvil) el importe acumulado sigue a la vista en la cabecera.
    const cab = panel.querySelector('.mtb-head-total');
    if (cab) cab.textContent = !items.length ? '' : resumen.total ? 'Total estimado ' + totalLabel(resumen.total) : (d && d.total !== null ? d.texto : '');
  }
  function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  function refreshButton(button) {
    const kind=button.dataset.kind, id=button.dataset.id, oferta=button.dataset.oferta, tramo=button.dataset.tramo||'';
    const hotel=hotelDe(tramo);
    const active=kind==='flight'?chosen.flight?.id===id:kind==='hotel'?(hotel?.id===id && (!oferta || hotel?.offerId===oferta)):chosen.activities.has(tramo+'|'+id);
    button.setAttribute('aria-pressed',String(Boolean(active)));
    button.textContent=oferta?(active?'✓ Oferta elegida':'Elegir esta oferta'):(active?'✓ Seleccionado':'Añadir a mi viaje');
    const fila=button.closest('.hotel-offer'); if(fila) fila.dataset.elegida=String(Boolean(active));
  }
  // Identificador estable: no depende del orden de las tarjetas ni de si su pestaña está visible.
  // Se calcula con título + enlace + importe; si dos tarjetas son idénticas se distinguen con un sufijo.
  const hashText = str => { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
  const externalUrlOf = card => { if (card.dataset && card.dataset.url) return card.dataset.url; const a = card.querySelector('a[href^="http"]'); return a ? a.getAttribute('href') : ''; };
  function stableId(card, kind, price, vistos) {
    if (card.dataset && card.dataset.id) {
      const base0 = kind + ':' + card.dataset.id;
      const n0 = (vistos.get(base0) || 0) + 1;
      vistos.set(base0, n0);
      return n0 > 1 ? base0 + '#' + n0 : base0;
    }
    const clave = [titleOf(card, kind), externalUrlOf(card), price ? [price.value, price.currency, price.basis || ''].join('/') : ''].join('|').toLowerCase().replace(/\s+/g, ' ');
    const base = kind + ':' + hashText(clave);
    const n = (vistos.get(base) || 0) + 1;
    vistos.set(base, n);
    return n > 1 ? base + '#' + n : base;
  }
  // Destino (tramo de la ruta) al que pertenece una tarjeta: lo marca render-datos.js en su sección. Sin tramo = un solo destino.
  function tramoDe(card) {
    const sec = card.closest ? card.closest('[data-tramo-id]') : null;
    return sec ? { tramo: sec.dataset.tramoId || '', ciudad: sec.dataset.ciudad || '', orden: Number(sec.dataset.orden) || 0, rutaId: sec.dataset.rutaId || '' } : { tramo: '', ciudad: '', orden: 0, rutaId: '' };
  }
  // Selecciones guardadas por la versión anterior (sin destino): cuando su tarjeta aparece dentro de un destino, se les asigna ese destino.
  function adoptarSeleccionAnterior(kind, id, ctx) {
    if (!ctx.tramo) return;
    if (kind === 'hotel') {
      const h = chosen.hoteles.get('');
      if (h && h.id === id && !chosen.hoteles.has(ctx.tramo)) { chosen.hoteles.delete(''); chosen.hoteles.set(ctx.tramo, Object.assign(h, { tramo: ctx.tramo, ciudad: ctx.ciudad, orden: ctx.orden, rutaId: ctx.rutaId })); }
    } else if (kind === 'activity') {
      const a = chosen.activities.get('|' + id);
      if (a && !chosen.activities.has(ctx.tramo + '|' + id)) { chosen.activities.delete('|' + id); chosen.activities.set(ctx.tramo + '|' + id, Object.assign(a, { tramo: ctx.tramo, ciudad: ctx.ciudad, orden: ctx.orden, rutaId: ctx.rutaId })); }
    }
  }
  // Ruta (rutaId) que se está mostrando; '' si es un solo destino o no hay resultados.
  function rutaActual() {
    const raiz = document.getElementById('results');
    const sec = raiz ? raiz.querySelector('[data-ruta-id]') : null;
    return sec ? (sec.dataset.rutaId || '') : '';
  }
  // Una selección pertenece a UNA ruta. Si lo que se muestra es otro viaje (otro rutaId, o un solo destino), lo elegido en la ruta
  // anterior se retira: no se mezcla en «Tu selección» ni suma importes. No se reasigna por parecido de nombres (solo por id de
  // tarjeta, y solo la selección v1 que no pertenece a ninguna ruta); no hay función para recuperarla.
  // Revisión de la ruta (añadir, quitar, mover…): lo elegido en las paradas que se mantienen pasa a la ruta nueva (estado-busqueda.js:
  // migrarItem) en lugar de descartarse. Una parada que ya no existe pierde su selección; una con fechas cambiadas la conserva con aviso.
  function aplicarMigraciones() {
    let est = null; try { est = window.MogavelEstado && window.MogavelEstado.leer(); } catch (_) {}
    const migs = est && est.migraciones, M = window.MogavelEstado && window.MogavelEstado.migrarItem;
    if (!Array.isArray(migs) || !migs.length || !M) return false;
    let cambio = false;
    const hoteles = [...chosen.hoteles.values()], actividades = [...chosen.activities.values()];
    chosen.hoteles = new Map(); chosen.activities = new Map();
    hoteles.forEach(h => { const n = M(h, migs); if (n !== h) cambio = true; if (n) chosen.hoteles.set(n.tramo || '', n); });
    actividades.forEach(a => { const n = M(a, migs); if (n !== a) cambio = true; if (n) chosen.activities.set(claveActividad(n), n); });
    if (chosen.flight) { const n = M(chosen.flight, migs); if (n !== chosen.flight) cambio = true; chosen.flight = n; }
    return cambio;
  }
  function depurarPorRuta() {
    const raiz = document.getElementById('results');
    if (!raiz || !raiz.querySelector('.flight-card,.hotel-card,.activity-card')) return false; // aún sin resultados: no hay con qué comparar
    const R = rutaActual();
    let cambio = aplicarMigraciones();
    const ajena = x => (x.rutaId || '') !== R && !(R === '' && !x.rutaId);
    for (const [k, h] of [...chosen.hoteles]) if (ajena(h) || (R && !h.rutaId)) { chosen.hoteles.delete(k); cambio = true; }
    for (const [k, a] of [...chosen.activities]) if (ajena(a) || (R && !a.rutaId)) { chosen.activities.delete(k); cambio = true; }
    if (chosen.flight && chosen.flight.rutaId && chosen.flight.rutaId !== R) { chosen.flight = null; cambio = true; }
    return cambio;
  }
  function decorate() {
    const results=document.getElementById('results'); if(!results) return;
    const categories=[
      ['.flight-card','flight'],['.hotel-card','hotel'],['.activity-card','activity']
    ];
    categories.forEach(([selector,kind])=>{
      const vistos=new Map();
      results.querySelectorAll(selector).forEach((card)=>{
        // Información parcial (un solo sentido de una búsqueda de ida y vuelta): se muestra, pero no se puede añadir al viaje.
        if(card.dataset.parcial==='true') return;
        const price=moneyOf(card,kind);
        const id=stableId(card,kind,price,vistos);
        const ctx=tramoDe(card);
        adoptarSeleccionAnterior(kind,id,ctx);
        // Hotel con ofertas de proveedores: se elige UNA oferta concreta (proveedor, importe, moneda y enlace), nunca la primera ni la más barata por defecto.
        const filas=kind==='hotel'?[...card.querySelectorAll('.hotel-offer')]:[];
        if(filas.length){
          filas.forEach(fila=>{
            if(fila.querySelector('.mtb-select')||fila.dataset.importe===undefined) return; // sin precio: no se ofrece elegirla
            const d=fila.dataset;
            const valor=Number(d.importe);
            const item={id,kind,type:labels[kind],name:titleOf(card,kind),tramo:ctx.tramo,ciudad:ctx.ciudad,orden:ctx.orden,rutaId:ctx.rutaId,
              price:Number.isFinite(valor)&&valor>0?{value:valor,currency:d.moneda||null,basis:d.base||'total'}:null,
              url:d.url||'',offerId:d.ofertaId||'',proveedor:d.proveedor||'',
              precioNoche:d.porNoche?Number(d.porNoche):null,precioTotal:d.total?Number(d.total):null,moneda:d.moneda||null,
              impuestosIncluidos:d.impuestos==='si'?true:d.impuestos==='no'?false:null,
              entrada:card.dataset.entrada||'',salida:card.dataset.salida||'',viajeros:Number(card.dataset.viajeros)||null,condiciones:(c=>c?textOf(c):'')(card.querySelector('.hotel-cond'))||null};
            const boton=document.createElement('button');boton.type='button';boton.className='mtb-select mtb-select-oferta';
            boton.dataset.kind='hotel';boton.dataset.id=id;boton.dataset.oferta=item.offerId;boton.dataset.tramo=ctx.tramo;
            fila.appendChild(boton);refreshButton(boton);
            boton.addEventListener('click',()=>{
              // Un hotel por destino: elegir otro oferta u hotel del mismo destino sustituye al anterior; volver a pulsar lo quita.
              const actual=hotelDe(ctx.tramo);
              if(actual&&actual.id===id&&actual.offerId===item.offerId) chosen.hoteles.delete(ctx.tramo); else chosen.hoteles.set(ctx.tramo,item);
              document.querySelectorAll('.mtb-select').forEach(refreshButton);render();
            });
          });
          return;
        }
        let button=card.querySelector('.mtb-select'); if(button) return;
        const item={id,kind,type:labels[kind],name:titleOf(card,kind),price,url:externalUrlOf(card)};
        if(kind==='flight'){item.viajeros=Number(card.dataset.viajeros)||null;item.tipoVuelo=card.dataset.tipoVuelo||'';}
        if(kind!=='flight'){item.tramo=ctx.tramo;item.ciudad=ctx.ciudad;item.orden=ctx.orden;item.rutaId=ctx.rutaId;} else item.rutaId=rutaActual();
        if(kind==='activity'&&card.dataset.proveedor) item.proveedor=card.dataset.proveedor;
        button=document.createElement('button');button.type='button';button.className='mtb-select';button.dataset.kind=kind;button.dataset.id=id;button.dataset.tramo=kind==='flight'?'':ctx.tramo;
        card.appendChild(button);
        refreshButton(button);
        button.addEventListener('click',()=>{
          if(kind==='flight') chosen.flight=chosen.flight?.id===id?null:item;
          else if(kind==='hotel'){ if(hotelDe(ctx.tramo)?.id===id) chosen.hoteles.delete(ctx.tramo); else chosen.hoteles.set(ctx.tramo,item); }
          else if(chosen.activities.has(claveActividad(item))) chosen.activities.delete(claveActividad(item)); else chosen.activities.set(claveActividad(item),item);
          document.querySelectorAll('.mtb-select').forEach(refreshButton);render();
        });
      });
    });
    if(depurarPorRuta()){ persist(); document.querySelectorAll('.mtb-select').forEach(refreshButton); }
    if(results.querySelector('.flight-card,.hotel-card,.activity-card')) {setupPanel();render();}
  }
  // Texto de contexto que se añade al mensaje enviado al agente. Mismo formato que usa index.html.
  function contextoSeleccion(message) {
    const selected = window.MogavelTripBuilder.snapshot();
    if (!selected.length) return message;
    const selection = selected.map(item => '- ' + item.type + (item.ciudad ? ' (' + item.ciudad + ')' : '') + ': ' + item.name + (item.price ? (item.price.free ? ' (gratuita según el proveedor)' : item.price.basis === 'desde' ? ' (precio orientativo "desde" del proveedor: ' + item.price.value + ' ' + (item.price.currency || 'moneda no confirmada') + '; no es un precio final garantizado)' : ' (importe mostrado: ' + item.price.value + ' ' + (item.price.currency || 'moneda no confirmada') + (item.price.basis === 'noche' ? ' por noche' : '') + ')') : ' (importe no identificado)') + (item.proveedor ? ' [proveedor elegido: ' + item.proveedor + (item.precioTotal ? '; total de la estancia ' + item.precioTotal + ' ' + (item.moneda || 'moneda no confirmada') : '') + ']' : '')).join('\n');
    return message + '\n\n[Selección actual del viaje en la web; úsala como contexto. Si pido cambiar o quitar un elemento, actualiza la propuesta y confirma claramente el cambio. No inventes precios ni des por reservados los elementos.]\n' + selection;
  }
  // Acciones pedidas desde el chat (resultados.acciones). Se aplican sobre la selección REAL y se devuelve qué ocurrió con cada una:
  // nunca se da por hecho un cambio que no se haya podido hacer (nombre no encontrado, varias coincidencias, tramo sin resultados).
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  function aplicarAccion(a) {
    const ciudad = (a.tramo && a.tramo.ciudad) || '';
    const tramo = (a.tramo && a.tramo.id) || '';
    const res = (aplicada, motivo) => ({ accion: a.accion, tipo: a.tipo, ciudad, nombre: a.nombre || null, aplicada, motivo: motivo || null });
    if (a.accion === 'quitar') {
      if (a.tipo === 'hotel') {
        if (!hotelDe(tramo)) return res(false, 'No había ningún hotel elegido en ' + ciudad + '.');
        chosen.hoteles.delete(tramo); return res(true);
      }
      const enTramo = [...chosen.activities.values()].filter(x => (x.tramo || '') === tramo);
      if (!enTramo.length) return res(false, 'No había actividades elegidas en ' + ciudad + '.');
      const objetivo = a.nombre ? enTramo.filter(x => norm(x.name) === norm(a.nombre)) : enTramo;
      if (objetivo.length === 1) { chosen.activities.delete(claveActividad(objetivo[0])); return res(true); }
      if (!objetivo.length) return res(false, 'No hay una actividad elegida en ' + ciudad + ' llamada «' + a.nombre + '».');
      return res(false, 'Hay ' + objetivo.length + ' actividades elegidas en ' + ciudad + ': indica cuál quitar.');
    }
    // seleccionar: solo entre las tarjetas que se muestran en ESE destino (nada inventado ni de otra ciudad).
    const secciones = tramo ? [...document.querySelectorAll('[data-tramo-id]')].filter(sec => sec.dataset.tramoId === tramo) : [];
    const tarjetas = secciones.flatMap(sec => [...sec.querySelectorAll(a.tipo === 'hotel' ? '.hotel-card' : '.activity-card')]);
    const coinciden = tarjetas.filter(c => norm(titleOf(c, a.tipo === 'hotel' ? 'hotel' : 'activity')) === norm(a.nombre));
    if (!coinciden.length) return res(false, 'No hay ' + (a.tipo === 'hotel' ? 'ningún hotel' : 'ninguna actividad') + ' llamado «' + a.nombre + '» en los resultados de ' + ciudad + '.');
    if (coinciden.length > 1) return res(false, 'Hay varias tarjetas llamadas «' + a.nombre + '» en ' + ciudad + ': elige una en la lista.');
    const tarjeta = coinciden[0];
    let boton;
    if (a.tipo === 'hotel') {
      let ofertas = [...tarjeta.querySelectorAll('.hotel-offer')].filter(f => f.querySelector('.mtb-select'));
      if (a.proveedor) ofertas = ofertas.filter(f => norm(f.dataset.proveedor) === norm(a.proveedor));
      if (ofertas.length !== 1) return res(false, ofertas.length ? 'Ese hotel tiene ' + ofertas.length + ' ofertas: elige la oferta en la lista (no elijo la más barata por ti).' : 'Ese hotel no tiene una oferta con precio que se pueda elegir.');
      boton = ofertas[0].querySelector('.mtb-select');
    } else boton = tarjeta.querySelector('.mtb-select');
    if (!boton) return res(false, 'Esa tarjeta aún no se puede elegir.');
    if (boton.getAttribute('aria-pressed') !== 'true') boton.click();
    return res(true);
  }
  function aplicarAcciones(acciones) {
    const resultados = (Array.isArray(acciones) ? acciones : []).map(aplicarAccion);
    document.querySelectorAll('.mtb-select').forEach(refreshButton);
    render();
    return resultados;
  }
  window.MogavelTripBuilder = {
    aplicarAcciones,
    contexto: contextoSeleccion,
    resumenPrecios,
    rellenarPropuesta: fillReview,
    snapshot: () => allSelected().map(item => Object.assign({ kind: item.kind, type: item.type, name: item.name, price: item.price },
      item.tramo ? { tramo: item.tramo, ciudad: item.ciudad || null, orden: item.orden || 0 } : {},
      item.kind === 'activity' ? { proveedor: item.proveedor || null, enlace: item.url || null } : {},
      item.kind === 'hotel' && item.proveedor ? { proveedor: item.proveedor, offerId: item.offerId, precioNoche: item.precioNoche, precioTotal: item.precioTotal, moneda: item.moneda, impuestosIncluidos: item.impuestosIncluidos, enlace: item.url || null, entrada: item.entrada, salida: item.salida, condiciones: item.condiciones } : {})),
    reset: () => { chosen.flight = null; chosen.hoteles.clear(); chosen.activities.clear(); try { sessionStorage.removeItem(storageKey); sessionStorage.removeItem(legacyKey); } catch (_) {} document.querySelectorAll('.mtb-select').forEach(refreshButton); render(); }
  };
  restore();
  const observer=new MutationObserver(()=>decorate());
  const start=()=>{const results=document.getElementById('results');if(results)observer.observe(results,{childList:true,subtree:true});decorate();};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();