/**
 * Propuesta de viaje en PDF (A4) con pdfkit. Recibe un ViajeValidado (pdf-viaje-validacion.ts): nunca datos del cliente sin validar.
 * Identidad: azul marino, crema, naranja y blanco; logo oficial sin modificar; Source Serif 4 (títulos) e Inter (texto), ambas OFL-1.1.
 * Las fuentes son subconjunto latino: sin flechas ni emojis (se usan etiquetas de texto).
 */
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ViajeValidado, EstadoPrecio, HotelValidado, ActividadValidada } from '../services/pdf-viaje-validacion.js';
import type { BloqueDia } from '../services/itinerario-ruta.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, '..', '..');
const FUENTES = path.join(AQUI, 'fuentes');
export const RUTA_LOGO = path.join(RAIZ, 'public', 'brand', 'mogavel-logo.png');
export const RUTA_SIMBOLO = path.join(RAIZ, 'public', 'brand', 'mogavel-simbolo.png');

const C = { navy: '#142b48', navy2: '#203d60', cream: '#f5efe5', cream2: '#fbf8f2', orange: '#e8743b', orangeSoft: '#fbe6d8', ink: '#1e2c3d', muted: '#697789', line: '#e3dccf', white: '#ffffff', ok: '#2f6b4f', warn: '#9a5a1f' };
const M = 50; // margen
const PW = 595.28, PH = 841.89, CW = PW - 2 * M;
const PIE = 40;

export interface OpcionesPdf {
  /** Texto de aviso en cada pie (p. ej. «MUESTRA CON DATOS SIMULADOS»). */
  marca?: string;
  /** Fecha de generación (inyectable para pruebas deterministas). */
  generado?: Date;
}

const fmtF = (f: string, o: Intl.DateTimeFormatOptions) => new Date(`${f}T00:00:00Z`).toLocaleDateString('es-ES', { timeZone: 'UTC', ...o });
const fechaCorta = (f: string) => fmtF(f, { day: 'numeric', month: 'short', year: 'numeric' });
const rangoFechas = (a: string, b: string) => {
  const A = new Date(`${a}T00:00:00Z`), B = new Date(`${b}T00:00:00Z`);
  if (A.getUTCFullYear() === B.getUTCFullYear() && A.getUTCMonth() === B.getUTCMonth()) return `${A.getUTCDate()} - ${fechaCorta(b)}`;
  if (A.getUTCFullYear() === B.getUTCFullYear()) return `${fmtF(a, { day: 'numeric', month: 'short' })} - ${fechaCorta(b)}`;
  return `${fechaCorta(a)} - ${fechaCorta(b)}`;
};
const fechaDia = (f: string) => { const t = fmtF(f, { weekday: 'long', day: 'numeric', month: 'long' }); return t.charAt(0).toUpperCase() + t.slice(1); };
const dinero = (v: number | null | undefined, m: string | null | undefined) => {
  if (v == null) return '';
  try { return v.toLocaleString('es-ES', { style: 'currency', currency: m || 'EUR', useGrouping: 'always' } as Intl.NumberFormatOptions); } catch { return `${v.toLocaleString('es-ES')} ${m ?? ''}`.trim(); }
};
const ETIQ: Record<EstadoPrecio, string> = { publicado: 'PRECIO PUBLICADO', estimado: 'ESTIMACIÓN', pendiente: 'PENDIENTE', gratis: 'GRATUITA' };
const COL_ETIQ: Record<EstadoPrecio, string> = { publicado: C.ok, estimado: C.warn, pendiente: C.muted, gratis: C.ok };
const urlSegura = (u: string | null | undefined) => { try { const x = new URL(String(u)); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; } };

export function generarPdfViaje(viaje: ViajeValidado, opc: OpcionesPdf = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margins: { top: M + 18, bottom: M + 10, left: M, right: M }, bufferPages: true, autoFirstPage: false,
      info: { Title: `Propuesta de viaje · ${viaje.titulo}`, Author: 'Mogavel', Subject: 'Propuesta de viaje (sin reservar)', Creator: 'Mogavel', CreationDate: opc.generado ?? new Date() },
    });
    const trozos: Buffer[] = [];
    doc.on('data', (c: Buffer) => trozos.push(c));
    doc.on('end', () => resolve(Buffer.concat(trozos)));
    doc.on('error', reject);
    try {
      for (const [nombre, f] of [['Inter', 'inter-latin-400-normal.woff'], ['Inter-Sb', 'inter-latin-600-normal.woff'], ['Inter-B', 'inter-latin-700-normal.woff'], ['Serif', 'source-serif-4-latin-400-normal.woff'], ['Serif-Sb', 'source-serif-4-latin-600-normal.woff'], ['Serif-B', 'source-serif-4-latin-700-normal.woff']] as const) doc.registerFont(nombre, path.join(FUENTES, f));
      construir(doc, viaje, opc);
      doc.end();
    } catch (e) { reject(e); }
  });
}

type Doc = InstanceType<typeof PDFDocument>;

/** Los textos secundarios (hasta 10,5 pt) se reducen un 6 %; títulos y cifras destacadas conservan su tamaño. */
const ESCALA_SECUNDARIO = 0.94;

function construir(doc: Doc, v: ViajeValidado, opc: OpcionesPdf) {
  let y = 0;
  const fontSizeOriginal = doc.fontSize.bind(doc);
  (doc as any).fontSize = (s: number) => fontSizeOriginal(s <= 10.5 ? Math.round(s * ESCALA_SECUNDARIO * 10) / 10 : s);
  const limite = () => PH - M - PIE;
  const nuevaPagina = () => { doc.addPage(); doc.rect(0, 0, PW, PH).fill(C.white); y = M + 22; };
  const asegurar = (h: number) => { if (y + h > limite()) nuevaPagina(); };
  const texto = (t: string, x: number, w: number, o: { fuente?: string; size?: number; color?: string; align?: 'left' | 'right' | 'center'; gap?: number; link?: string | null; lineGap?: number } = {}) => {
    doc.font(o.fuente ?? 'Inter').fontSize(o.size ?? 9.5).fillColor(o.color ?? C.ink);
    const h = doc.heightOfString(t, { width: w, align: o.align ?? 'left', lineGap: o.lineGap ?? 2 });
    doc.text(t, x, y, { width: w, align: o.align ?? 'left', lineGap: o.lineGap ?? 2, ...(o.link ? { link: o.link, underline: true } : {}) });
    y += h + (o.gap ?? 0);
    return h;
  };
  const altura = (t: string, w: number, fuente = 'Inter', size = 9.5, lineGap = 2) => { doc.font(fuente).fontSize(size); return doc.heightOfString(t, { width: w, lineGap }); };

  // ================= PORTADA =================
  doc.addPage();
  const margenInf = doc.page.margins.bottom; doc.page.margins.bottom = 0;
  doc.rect(0, 0, PW, PH).fill(C.cream);
  doc.rect(0, 0, PW, 300).fill(C.white);
  doc.rect(0, 300, PW, 5).fill(C.orange);
  // Logo oficial, sin recortar ni deformar (proporción 1064×706)
  const lw = 190, lh = lw * 706 / 1064;
  doc.image(RUTA_LOGO, (PW - lw) / 2, 52, { width: lw, height: lh });
  doc.font('Inter-B').fontSize(9).fillColor(C.orange).text('PROPUESTA DE VIAJE', M, 350, { width: CW, align: 'center', characterSpacing: 2.5 });
  doc.font('Serif-B').fontSize(34).fillColor(C.navy);
  const th = doc.heightOfString(v.titulo, { width: CW - 20, align: 'center' });
  doc.text(v.titulo, M + 10, 378, { width: CW - 20, align: 'center' });
  let cy = 378 + th + 14;
  const duracion = Math.round((Date.parse(v.fechaVuelta) - Date.parse(v.fechaIda)) / 86400000);
  doc.font('Inter-Sb').fontSize(12).fillColor(C.navy2).text(`${rangoFechas(v.fechaIda, v.fechaVuelta)}`, M, cy, { width: CW, align: 'center' });
  cy += 22;
  doc.font('Inter').fontSize(10.5).fillColor(C.muted).text(`${duracion} noches  ·  ${v.viajeros} ${v.viajeros === 1 ? 'viajero' : 'viajeros'}${v.origen ? '  ·  Salida desde ' + v.origen : ''}`, M, cy, { width: CW, align: 'center' });
  cy += 44;
  // Ruta como cadena de destinos
  const nombres = v.paradas.map((p) => p.ciudad);
  doc.font('Inter-Sb').fontSize(10).fillColor(C.navy);
  const cadena = nombres.join('   ·   ');
  const ch = doc.heightOfString(cadena, { width: CW - 80, align: 'center', lineGap: 4 });
  doc.roundedRect(M + 20, cy - 12, CW - 40, ch + 24, 8).fill(C.white);
  doc.fillColor(C.navy).text(cadena, M + 40, cy, { width: CW - 80, align: 'center', lineGap: 4 });
  doc.rect(M + 20, cy - 12, 4, ch + 24).fill(C.orange);
  doc.font('Inter').fontSize(8.5).fillColor(C.muted).text('Propuesta sin reservar. Los importes son una referencia y se confirman con cada proveedor antes de reservar.', M + 40, PH - 110, { width: CW - 80, align: 'center', lineGap: 2 });
  if (opc.marca) doc.font('Inter-B').fontSize(8.5).fillColor(C.warn).text(opc.marca, M + 40, PH - 74, { width: CW - 80, align: 'center' });
  doc.rect(0, PH - 28, PW, 28).fill(C.navy);
  doc.font('Inter-Sb').fontSize(8).fillColor(C.white).text('mogavel.com', M, PH - 18, { width: CW, align: 'center', characterSpacing: 1 });

  doc.page.margins.bottom = margenInf;

  // ================= 1. RESUMEN =================
  nuevaPagina();
  const titulo = (n: number, t: string) => {
    asegurar(60);
    doc.font('Inter-B').fontSize(8.5).fillColor(C.orange).text(`SECCIÓN ${n}`, M, y, { characterSpacing: 1.8 });
    y += 12;
    doc.font('Serif-B').fontSize(22).fillColor(C.navy).text(t, M, y, { width: CW });
    y += 30;
    doc.rect(M, y - 2, 42, 3).fill(C.orange);
    y += 10;
  };
  const subtitulo = (t: string) => { asegurar(30); texto(t, M, CW, { fuente: 'Serif-Sb', size: 13, color: C.navy, gap: 6 }); };

  titulo(1, 'Resumen del viaje');
  const datos: Array<[string, string]> = [
    ['Origen', v.origen || 'No indicado'], ['Fechas', rangoFechas(v.fechaIda, v.fechaVuelta)], ['Duración', `${duracion} noches`],
    ['Viajeros', `${v.viajeros}${v.viajerosVerificado ? '' : ' (sin verificar)'}`], ['Destinos', String(new Set(v.paradas.map((p) => p.ciudad)).size)],
    ['Paradas', String(v.paradas.length)],
  ];
  const cw3 = (CW - 20) / 3;
  datos.forEach(([k, val], i) => {
    const col = i % 3, fila = Math.floor(i / 3); const x = M + col * (cw3 + 10), yy = y + fila * 52;
    doc.roundedRect(x, yy, cw3, 44, 6).fill(C.cream2);
    doc.font('Inter-B').fontSize(7.5).fillColor(C.muted).text(k.toUpperCase(), x + 10, yy + 8, { width: cw3 - 20, characterSpacing: 1 });
    doc.font('Serif-Sb').fontSize(13).fillColor(C.navy).text(val, x + 10, yy + 21, { width: cw3 - 20, lineBreak: false, ellipsis: true });
  });
  y += 2 * 52 + 8;

  subtitulo('Ruta');
  v.paradas.forEach((p) => {
    asegurar(30);
    doc.circle(M + 9, y + 8, 9).fill(C.navy);
    doc.font('Inter-B').fontSize(8.5).fillColor(C.white).text(String(p.orden), M, y + 4.5, { width: 18, align: 'center' });
    doc.font('Inter-Sb').fontSize(10.5).fillColor(C.navy).text(p.ciudad, M + 28, y + 1, { width: 230 });
    doc.font('Inter').fontSize(9).fillColor(C.muted).text(`${fechaCorta(p.fechaEntrada)} a ${fechaCorta(p.fechaSalida)}  ·  ${p.noches} ${p.noches === 1 ? 'noche' : 'noches'}`, M + 260, y + 2, { width: CW - 260, align: 'right' });
    y += 26;
  });
  y += 6;

  // Qué incluye esta propuesta
  subtitulo('Qué incluye esta propuesta');
  const cuenta: Array<[string, string]> = [
    ['Vuelo', v.vuelo ? `${v.vuelo.tipoVuelo}: ${v.vuelo.nombre}` : 'Sin vuelo elegido'],
    ['Alojamiento', v.hoteles.length ? `${v.hoteles.length} ${v.hoteles.length === 1 ? 'alojamiento' : 'alojamientos'}` : 'Sin alojamiento elegido'],
    ['Actividades', v.actividades.length ? `${v.actividades.length} ${v.actividades.length === 1 ? 'actividad' : 'actividades'}` : 'Sin actividades elegidas'],
  ];
  cuenta.forEach(([k, val]) => { asegurar(20); texto(`${k}:  `, M, 70, { fuente: 'Inter-B', size: 9.5, color: C.navy }); y -= altura(`${k}:  `, 70, 'Inter-B'); doc.font('Inter').fontSize(9.5).fillColor(C.ink).text(val, M + 80, y, { width: CW - 80 }); y += altura(val, CW - 80) + 5; });
  y += 6;
  // Tarjeta del total
  const P = v.presupuesto;
  asegurar(90);
  doc.roundedRect(M, y, CW, 76, 10).fill(C.navy);
  doc.rect(M, y, 5, 76).fill(C.orange);
  doc.font('Inter-B').fontSize(8).fillColor('#f3b48f').text('TOTAL CONOCIDO (REFERENCIA)', M + 22, y + 14, { characterSpacing: 1.5 });
  if (P.total) {
    doc.font('Serif-B').fontSize(26).fillColor(C.white).text(dinero(P.total.valor, P.total.moneda), M + 22, y + 28, { width: 260 });
    doc.font('Inter').fontSize(8.5).fillColor('#d8e0ea').text(`Publicado: ${dinero(P.total.confirmado, P.total.moneda)}  ·  Estimado: ${dinero(P.total.estimado, P.total.moneda)}`, M + 22, y + 58, { width: CW - 44 });
    if (P.pendientes.length) doc.font('Inter').fontSize(8.5).fillColor('#f3b48f').text(`${P.pendientes.length} concepto(s) pendiente(s) fuera del total`, M + 300, y + 36, { width: CW - 320, align: 'right' });
  } else {
    doc.font('Serif-B').fontSize(18).fillColor(C.white).text('Sin total conjunto', M + 22, y + 32, { width: 300 });
    doc.font('Inter').fontSize(8.5).fillColor('#d8e0ea').text(P.monedas.length > 1 ? 'Hay importes en monedas distintas: se muestran por separado.' : 'Todavía no hay importes que sumar.', M + 22, y + 58, { width: CW - 44 });
  }
  y += 92;

  // ================= 2. ITINERARIO DIARIO =================
  y += 14; asegurar(220);
  titulo(2, 'Itinerario diario');
  texto('Solo incluye lo que has elegido. Los horarios de vuelos y traslados dependen de cada reserva y no se han asignado aquí; los días sin actividades quedan como tiempo libre.', M, CW, { size: 9, color: C.muted, gap: 12 });
  const ROT: Record<BloqueDia['tipo'], { t: string; c: string }> = {
    llegada: { t: 'LLEGADA', c: C.navy2 }, traslado: { t: 'TRASLADO', c: C.navy2 }, salida: { t: 'SALIDA', c: C.navy2 },
    actividad_proveedor: { t: 'ACTIVIDAD', c: C.orange }, lugar_usuario: { t: 'TU LUGAR', c: C.ok }, lugar_sugerido: { t: 'SUGERENCIA', c: C.warn }, tiempo_libre: { t: 'TIEMPO LIBRE', c: C.muted },
  };
  let ciudadPrev = '';
  for (const d of v.itinerario.dias) {
    const bloqueH = (b: BloqueDia) => 4 + Math.max(14, altura(b.nombre, CW - 130, 'Inter-Sb', 9.5)) + (b.duracion ? 12 : 0) + (b.nota ? altura(b.nota, CW - 130, 'Inter', 8) + 2 : 0) + 4;
    const total = 30 + d.bloques.reduce((n, b) => n + bloqueH(b), 0) + 8;
    asegurar(total <= 120 ? total : 90);
    if (d.ciudad !== ciudadPrev) {
      asegurar(44);
      doc.roundedRect(M, y, CW, 24, 5).fill(C.navy);
      doc.font('Serif-B').fontSize(12.5).fillColor(C.white).text(d.ciudad, M + 12, y + 5.5, { width: CW - 24 });
      y += 32; ciudadPrev = d.ciudad;
    }
    asegurar(36);
    doc.rect(M, y, 3, 16).fill(C.orange);
    doc.font('Inter-B').fontSize(10).fillColor(C.navy).text(`Día ${d.dia}`, M + 10, y + 1, { continued: true }).font('Inter').fillColor(C.muted).text(`   ${fechaDia(d.fecha)}`);
    y += 22;
    for (const b of d.bloques) {
      const h = bloqueH(b); asegurar(h);
      const r = ROT[b.tipo];
      doc.roundedRect(M + 10, y + 3, 72, 14, 3).fill(b.tipo === 'actividad_proveedor' ? C.orangeSoft : C.cream);
      doc.font('Inter-B').fontSize(6.8).fillColor(r.c).text(r.t, M + 10, y + 7, { width: 72, align: 'center', characterSpacing: 0.6 });
      const url = urlSegura(b.url);
      doc.font('Inter-Sb').fontSize(9.5).fillColor(C.ink).text(b.nombre, M + 92, y + 4, { width: CW - 110, ...(url ? { link: url } : {}) });
      let yy = y + 4 + Math.max(11, altura(b.nombre, CW - 110, 'Inter-Sb', 9.5));
      if (b.duracion || b.plataforma) { doc.font('Inter').fontSize(8).fillColor(C.muted).text([b.duracion ? `Duración: ${b.duracion}` : '', b.plataforma ? `Vía ${b.plataforma}` : ''].filter(Boolean).join('  ·  '), M + 92, yy, { width: CW - 110 }); yy += 12; }
      if (b.nota) { doc.font('Inter').fontSize(8).fillColor(C.muted).text(b.nota, M + 92, yy, { width: CW - 110 }); yy += altura(b.nota, CW - 110, 'Inter', 8) + 2; }
      y = yy + 4;
    }
    doc.moveTo(M + 10, y).lineTo(M + CW, y).lineWidth(0.5).strokeColor(C.line).stroke();
    y += 7;
  }

  // ================= 3. VUELOS =================
  y += 6; asegurar(250);
  titulo(3, 'Vuelos');
  if (!v.vuelo) {
    texto('No hay un vuelo elegido en esta propuesta.', M, CW, { color: C.muted, gap: 8 });
  } else {
    const f = v.vuelo; asegurar(150);
    doc.roundedRect(M, y, CW, 128, 10).fill(C.cream2);
    doc.rect(M, y, 5, 128).fill(C.navy);
    doc.font('Inter-B').fontSize(8).fillColor(C.orange).text(f.tipoVuelo.toUpperCase(), M + 22, y + 14, { characterSpacing: 1.5 });
    doc.font('Serif-B').fontSize(16).fillColor(C.navy).text(f.nombre, M + 22, y + 28, { width: CW - 200 });
    const ruta = `${f.origen || v.origen || 'Origen'}  a  ${f.destino}${f.destinoRegreso ? ` (regreso desde ${f.destinoRegreso})` : ''}`;
    doc.font('Inter').fontSize(10).fillColor(C.ink).text(ruta, M + 22, y + 54, { width: CW - 200 });
    doc.font('Inter').fontSize(9).fillColor(C.muted).text(`Ida: ${fechaCorta(f.fechaIda)}${f.fechaVuelta ? `   ·   Vuelta: ${fechaCorta(f.fechaVuelta)}` : ''}`, M + 22, y + 78, { width: CW - 200 });
    doc.font('Inter').fontSize(9).fillColor(C.muted).text(`${v.viajeros} ${v.viajeros === 1 ? 'viajero' : 'viajeros'}`, M + 22, y + 94);
    doc.font('Serif-B').fontSize(21).fillColor(C.navy).text(dinero(f.importe, f.moneda), M + CW - 190, y + 26, { width: 172, align: 'right' });
    doc.font('Inter-B').fontSize(7).fillColor(C.ok).text('PRECIO PUBLICADO', M + CW - 190, y + 54, { width: 172, align: 'right', characterSpacing: 1 });
    doc.font('Inter').fontSize(8.5).fillColor(C.muted).text(`Total del itinerario para ${v.viajeros === 1 ? 'el viajero' : 'todos los viajeros'}${f.porPersona ? ` (${dinero(f.porPersona, f.moneda)} por persona)` : ''}`, M + CW - 190, y + 68, { width: 172, align: 'right' });
    y += 144;
    texto('El horario, las escalas y el equipaje se confirman con la aerolínea o la agencia al reservar. Mogavel no reserva ni cobra.', M, CW, { size: 8.5, color: C.muted });
  }

  // ================= 4. ALOJAMIENTOS =================
  y += 14;
  titulo(4, 'Alojamientos');
  if (!v.hoteles.length) texto('No hay alojamientos elegidos en esta propuesta.', M, CW, { color: C.muted });
  for (const h of [...v.hoteles].sort((a, b) => a.orden - b.orden)) tarjetaHotel(h);
  function tarjetaHotel(h: HotelValidado) {
    const nota = h.motivo ?? '';
    const hh = 86 + (nota ? altura(nota, CW - 44, 'Inter', 8.5) + 6 : 0) + (h.estado === 'publicado' && h.impuestosIncluidos === false ? 12 : 0);
    asegurar(hh + 10);
    doc.roundedRect(M, y, CW, hh, 8).fill(C.cream2);
    doc.rect(M, y, 4, hh).fill(h.estado === 'pendiente' ? C.muted : C.orange);
    doc.font('Inter-B').fontSize(7.5).fillColor(C.orange).text(`${h.ciudad.toUpperCase()}  ·  ${h.noches} ${h.noches === 1 ? 'NOCHE' : 'NOCHES'}`, M + 18, y + 12, { characterSpacing: 1 });
    const url = urlSegura(h.enlace);
    doc.font('Serif-B').fontSize(14).fillColor(C.navy).text(h.nombre, M + 18, y + 25, { width: CW - 210, ...(url ? { link: url } : {}) });
    doc.font('Inter').fontSize(8.5).fillColor(C.muted).text(`${fechaCorta(h.fechaEntrada)} a ${fechaCorta(h.fechaSalida)}${h.proveedor ? `  ·  Oferta de ${h.proveedor}` : ''}${h.estrellas ? `  ·  ${h.estrellas} estrellas` : ''}${h.zona ? `  ·  ${h.zona}` : ''}`, M + 18, y + 47, { width: CW - 210 });
    const col = COL_ETIQ[h.estado];
    if (h.total !== null) {
      doc.font('Serif-B').fontSize(17).fillColor(C.navy).text(dinero(h.total, h.moneda), M + CW - 180, y + 14, { width: 164, align: 'right' });
      doc.font('Inter').fontSize(8).fillColor(C.muted).text(`Total de la estancia${h.porNoche ? `  ·  ${dinero(h.porNoche, h.moneda)} / noche` : ''}`, M + CW - 180, y + 36, { width: 164, align: 'right' });
    } else doc.font('Serif-B').fontSize(14).fillColor(C.muted).text('Total pendiente', M + CW - 180, y + 16, { width: 164, align: 'right' });
    doc.font('Inter-B').fontSize(6.8).fillColor(col).text(ETIQ[h.estado], M + CW - 180, y + 52, { width: 164, align: 'right', characterSpacing: 0.9 });
    let yy = y + 72;
    if (h.estado === 'publicado' && h.impuestosIncluidos !== null) { doc.font('Inter').fontSize(8).fillColor(C.muted).text(h.impuestosIncluidos ? 'Impuestos incluidos en el total.' : 'Impuestos no incluidos en el total.', M + 18, yy, { width: CW - 44 }); yy += 12; }
    if (nota) doc.font('Inter').fontSize(8.5).fillColor(h.estado === 'pendiente' ? C.warn : C.muted).text(nota, M + 18, yy, { width: CW - 44 });
    y += hh + 10;
  }

  // ================= 5. ACTIVIDADES =================
  y += 8; asegurar(200);
  titulo(5, 'Actividades');
  if (!v.actividades.length) texto('No hay actividades elegidas en esta propuesta.', M, CW, { color: C.muted });
  let ciudadAct = '';
  for (const a of [...v.actividades].sort((x, z) => x.orden - z.orden)) {
    if (a.ciudad !== ciudadAct || a.orden !== (v.actividades.find((q) => q.ciudad === ciudadAct)?.orden ?? -1)) { /* cabecera por parada */ }
    const clave = `${a.orden}|${a.ciudad}`;
    if (clave !== ciudadAct) { ciudadAct = clave; asegurar(60); subtitulo(`${a.ciudad}`); }
    filaActividad(a);
  }
  function filaActividad(a: ActividadValidada) {
    const detalle = [a.plataforma ? `Vía ${a.plataforma}` : '', a.duracion ? `Duración: ${a.duracion}` : ''].filter(Boolean).join('  ·  ');
    const hh = 22 + altura(a.nombre, CW - 190, 'Inter-Sb', 10) + (detalle ? 13 : 0) + 8;
    asegurar(hh + 6);
    doc.roundedRect(M, y, CW, hh, 6).fill(C.cream2);
    const url = urlSegura(a.enlace);
    doc.font('Inter-Sb').fontSize(10).fillColor(C.navy).text(a.nombre, M + 14, y + 10, { width: CW - 190, ...(url ? { link: url } : {}) });
    if (detalle) doc.font('Inter').fontSize(8).fillColor(C.muted).text(detalle, M + 14, y + 12 + altura(a.nombre, CW - 190, 'Inter-Sb', 10), { width: CW - 190 });
    const px = M + CW - 160;
    if (a.estado === 'estimado') {
      doc.font('Inter-B').fontSize(11).fillColor(C.navy).text(dinero(a.importe, a.moneda), px, y + 9, { width: 146, align: 'right' });
      doc.font('Inter').fontSize(7.5).fillColor(C.muted).text(a.viajeros > 1 ? `${dinero(a.porPersona, a.moneda)} × ${a.viajeros} viajeros` : 'por persona', px, y + 24, { width: 146, align: 'right' });
    } else doc.font('Inter-B').fontSize(10).fillColor(C.muted).text(a.estado === 'gratis' ? 'Gratuita' : 'Precio pendiente', px, y + 10, { width: 146, align: 'right' });
    doc.font('Inter-B').fontSize(6.6).fillColor(COL_ETIQ[a.estado]).text(a.estado === 'estimado' ? 'ESTIMACIÓN · PRECIO «DESDE»' : ETIQ[a.estado], px - 30, y + hh - 14, { width: 176, align: 'right', characterSpacing: 0.7 });
    y += hh + 6;
  }

  // ================= 6. PRESUPUESTO =================
  y += 12; asegurar(430);
  titulo(6, 'Presupuesto desglosado');
  texto('Cada importe se cuenta una sola vez y se distingue su naturaleza: PUBLICADO (precio que ofrece el proveedor), ESTIMACIÓN (precio «desde» o noches × precio por noche) y PENDIENTE (sin importe fiable: no se suma).', M, CW, { size: 9, color: C.muted, gap: 12 });
  const filaPres = (concepto: string, sub: string, estado: EstadoPrecio, importe: string, claro = false) => {
    const hh = 12 + altura(concepto, 270, 'Inter-Sb', 9.5) + (sub ? altura(sub, 270, 'Inter', 8) + 2 : 0);
    asegurar(hh + 2);
    if (claro) doc.rect(M, y - 3, CW, hh, ).fill(C.cream2);
    doc.font('Inter-Sb').fontSize(9.5).fillColor(C.ink).text(concepto, M + 8, y, { width: 270 });
    if (sub) doc.font('Inter').fontSize(8).fillColor(C.muted).text(sub, M + 8, y + altura(concepto, 270, 'Inter-Sb', 9.5) + 1, { width: 270 });
    doc.font('Inter-B').fontSize(6.8).fillColor(COL_ETIQ[estado]).text(ETIQ[estado], M + 290, y + 2, { width: 100, characterSpacing: 0.6 });
    doc.font('Inter-B').fontSize(10).fillColor(estado === 'pendiente' ? C.muted : C.navy).text(importe, M + 395, y, { width: CW - 403, align: 'right' });
    y += hh;
  };
  const cabecera = (t: string) => { asegurar(34); doc.font('Inter-B').fontSize(8).fillColor(C.orange).text(t.toUpperCase(), M, y + 4, { characterSpacing: 1.4 }); y += 18; doc.moveTo(M, y - 2).lineTo(M + CW, y - 2).lineWidth(0.6).strokeColor(C.navy).stroke(); y += 4; };
  let alt = false;
  if (v.vuelo) { cabecera('Vuelos'); filaPres(`${v.vuelo.nombre}`, `${v.vuelo.tipoVuelo} · total del itinerario para ${v.viajeros} ${v.viajeros === 1 ? 'viajero' : 'viajeros'}`, 'publicado', dinero(v.vuelo.importe, v.vuelo.moneda)); y += 6; }
  if (v.hoteles.length) {
    cabecera('Alojamiento por destino'); alt = false;
    for (const h of [...v.hoteles].sort((a, b) => a.orden - b.orden)) { filaPres(`${h.ciudad} · ${h.nombre}`, `${h.noches} ${h.noches === 1 ? 'noche' : 'noches'}${h.porNoche ? ' · ' + dinero(h.porNoche, h.moneda) + ' por noche' : ''}${h.motivo && h.estado === 'pendiente' ? ' · precio de otras fechas, no se suma' : ''}`, h.estado, h.total !== null ? dinero(h.total, h.moneda) : 'Pendiente', alt); alt = !alt; }
    y += 6;
  }
  if (v.actividades.length) {
    cabecera('Actividades seleccionadas'); alt = false;
    for (const a of [...v.actividades].sort((x, z) => x.orden - z.orden)) { filaPres(`${a.ciudad} · ${a.nombre}`, a.estado === 'estimado' ? (a.viajeros > 1 ? `${dinero(a.porPersona, a.moneda)} por persona × ${a.viajeros} viajeros` : 'Importe por persona') : '', a.estado, a.estado === 'estimado' ? dinero(a.importe, a.moneda) : a.estado === 'gratis' ? 'Gratuita' : 'Pendiente', alt); alt = !alt; }
    y += 6;
  }
  asegurar(110);
  doc.roundedRect(M, y, CW, 92, 10).fill(C.navy); doc.rect(M, y, 5, 92).fill(C.orange);
  doc.font('Inter-B').fontSize(8).fillColor('#f3b48f').text('TOTAL CONOCIDO', M + 22, y + 14, { characterSpacing: 1.5 });
  if (P.total) {
    doc.font('Serif-B').fontSize(26).fillColor(C.white).text(dinero(P.total.valor, P.total.moneda), M + 22, y + 28, { width: 250 });
    doc.font('Inter').fontSize(8.5).fillColor('#d8e0ea').text(`Precios publicados: ${dinero(P.total.confirmado, P.total.moneda)}`, M + 290, y + 30, { width: CW - 310, align: 'right' });
    doc.font('Inter').fontSize(8.5).fillColor('#d8e0ea').text(`Estimaciones: ${dinero(P.total.estimado, P.total.moneda)}`, M + 290, y + 45, { width: CW - 310, align: 'right' });
    doc.font('Inter').fontSize(8.5).fillColor('#f3b48f').text(`Pendientes (no suman): ${P.pendientes.length}`, M + 290, y + 60, { width: CW - 310, align: 'right' });
  } else {
    doc.font('Serif-B').fontSize(18).fillColor(C.white).text('Sin total conjunto', M + 22, y + 32);
    const sub = Object.keys(P.subtotales).map((m) => dinero(P.subtotales[m]!.confirmado + P.subtotales[m]!.estimado, m)).join('  ·  ');
    doc.font('Inter').fontSize(9).fillColor('#d8e0ea').text(`${P.monedas.length > 1 ? 'Monedas distintas, sin conversión. Subtotales: ' + sub : 'No hay importes con moneda confirmada que sumar.'}`, M + 22, y + 58, { width: CW - 44 });
  }
  y += 108;
  subtitulo('No incluido en este presupuesto');
  P.noIncluido.forEach((t) => { asegurar(16); texto(`·  ${t}`, M + 6, CW - 6, { size: 9.5, gap: 2 }); });
  y += 6;
  texto('El total conocido es una referencia, no el coste final del viaje: los importes se confirman con cada proveedor antes de reservar. No se muestra saldo disponible porque no se ha indicado un presupuesto máximo.', M, CW, { size: 8.5, color: C.muted });

  // ================= 7. INFORMACIÓN IMPORTANTE =================
  y += 12;
  asegurar(220);
  titulo(7, 'Información importante');
  [
    'Esta propuesta no es una reserva. Mogavel no reserva ni cobra: cada vuelo, alojamiento o actividad se contrata directamente con su proveedor.',
    'Los precios, la disponibilidad y las condiciones pueden cambiar entre la búsqueda y la reserva. Compruébalos en el enlace del proveedor.',
    'Los precios «desde» de las actividades son orientativos y por persona; el precio final depende de la fecha, el idioma y el número de viajeros.',
    'El transporte entre ciudades, los traslados, las comidas, los seguros y otros gastos no están incluidos salvo que se indique lo contrario.',
    'Los datos de visados, sanidad y requisitos de entrada deben consultarse en las fuentes oficiales antes de viajar.',
  ].forEach((t) => { const hh = altura(t, CW - 16, 'Inter', 9.5) + 6; asegurar(hh); doc.circle(M + 4, y + 5, 1.8).fill(C.orange); texto(t, M + 14, CW - 14, { size: 9.5, gap: 6 }); });

  // ================= 8. VERIFICACIÓN =================
  const hayAvisos = v.avisos.length || v.noVerificados.length || v.rechazados.length;
  y += 8;
  asegurar(150);
  titulo(8, 'Verificación de los datos');
  texto('Los importes de este documento no proceden del navegador: se han contrastado en el servidor con los resultados que Mogavel entregó en esta sesión, y el presupuesto se ha recalculado con los datos validados.', M, CW, { size: 9, color: C.muted, gap: 10 });
  if (!hayAvisos) texto('Todos los elementos elegidos se han podido verificar. Sin avisos.', M, CW, { size: 9.5, color: C.ok });
  const lista = (t: string, items: string[], color: string) => { if (!items.length) return; subtitulo(t); items.forEach((x) => { const hh = altura(x, CW - 16, 'Inter', 9) + 5; asegurar(hh); doc.circle(M + 4, y + 5, 1.8).fill(color); texto(x, M + 14, CW - 14, { size: 9, gap: 5 }); }); y += 4; };
  lista('No verificados (no se suman al total)', v.noVerificados.map((n) => `${n.tipo}: ${n.nombre}. ${n.motivo}`), C.warn);
  lista('Excluidos del documento', v.rechazados.map((n) => `${n.tipo}: ${n.nombre}. ${n.motivo}`), C.warn);
  lista('Avisos', v.avisos, C.muted);

  // ================= Cabeceras, pies y numeración =================
  const rango = doc.bufferedPageRange();
  for (let i = 0; i < rango.count; i++) {
    doc.switchToPage(i);
    if (i === 0) continue;
    const mb = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.image(RUTA_SIMBOLO, M, 26, { height: 22 });
    doc.font('Inter-B').fontSize(8).fillColor(C.navy).text('Mogavel', M + 32, 30, { characterSpacing: 0.4, lineBreak: false });
    doc.font('Inter').fontSize(8).fillColor(C.muted).text(v.titulo, M + 100, 30, { width: CW - 100, align: 'right', lineBreak: false, ellipsis: true });
    doc.moveTo(M, 54).lineTo(PW - M, 54).lineWidth(0.6).strokeColor(C.line).stroke();
    doc.moveTo(M, PH - 44).lineTo(PW - M, PH - 44).lineWidth(0.6).strokeColor(C.line).stroke();
    doc.font('Inter').fontSize(7.5).fillColor(C.muted).text(opc.marca ?? 'Propuesta sin reservar · importes de referencia', M, PH - 34, { width: CW - 80, lineBreak: false });
    doc.font('Inter-Sb').fontSize(8).fillColor(C.navy).text(`Página ${i + 1} de ${rango.count}`, PW - M - 80, PH - 34, { width: 80, align: 'right', lineBreak: false });
    doc.page.margins.bottom = mb;
  }
}
