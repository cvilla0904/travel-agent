/** Lógica de POST /api/pdf, sin express (para probarla tal cual): valida la instantánea en servidor y genera el PDF. */
import { leerResultados, claveRutaVigente, type Almacen } from './resultados-verificables.js';
import { validarInstantanea, type RutaDelViaje } from './pdf-viaje-validacion.js';
import { generarPdfViaje, type OpcionesPdf } from '../pdf/viaje-pdf.js';

/** Lo que la web debe decir a la persona sobre el PDF generado (no todo lo que contiene). */
export interface ResumenPdf {
  pendientes: Array<{ tipo: string; nombre: string; motivo: string }>;
  noVerificados: Array<{ tipo: string; nombre: string; motivo: string }>;
  excluidos: Array<{ tipo: string; nombre: string; motivo: string }>;
  avisos: string[];
  total: { moneda: string; valor: number } | null;
}
export type RespuestaPdf = { status: 200; pdf: Buffer; nombre: string; resumen: ResumenPdf } | { status: number; error: string };

export async function atenderPdf(body: any, almacen: Almacen, opc: OpcionesPdf = {}): Promise<RespuestaPdf> {
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.slice(0, 200) : '';
  if (!sessionId) return { status: 400, error: 'Falta el identificador de sesión.' };
  const rutaId = typeof body?.viaje?.rutaId === 'string' ? body.viaje.rutaId.slice(0, 80) : '';
  const vigente = await almacen.get(claveRutaVigente(sessionId)).catch(() => null);
  if (rutaId && typeof vigente === 'string' && vigente && vigente !== rutaId) return { status: 409, error: 'La ruta de este viaje se ha modificado desde que se eligió esta selección. Revisa la propuesta actual y vuelve a pedir el PDF.' };
  const [indice, ruta] = await Promise.all([
    leerResultados(almacen, sessionId),
    rutaId ? almacen.get(`travel:route:${rutaId}`).catch(() => null) : Promise.resolve(null),
  ]);
  const r = validarInstantanea(body, { indice, ruta: (ruta as RutaDelViaje | null) ?? null });
  if (!r.ok) return { status: r.status, error: r.error };
  const pdf = await generarPdfViaje(r.viaje, opc);
  const limpio = r.viaje.titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 50) || 'viaje';
  const cap = <T,>(l: T[]) => l.slice(0, 10);
  const rec = (t: string) => t.slice(0, 220);
  const pend = [
    ...r.viaje.hoteles.filter((h) => h.estado === 'pendiente').map((h) => ({ tipo: 'alojamiento', nombre: `${h.ciudad} · ${h.nombre}`, motivo: h.motivo ?? 'Sin importe verificado.' })),
    ...r.viaje.actividades.filter((a) => a.estado === 'pendiente').map((a) => ({ tipo: 'actividad', nombre: `${a.ciudad} · ${a.nombre}`, motivo: 'Sin precio publicado.' })),
  ].map((x) => ({ ...x, nombre: rec(x.nombre), motivo: rec(x.motivo) }));
  const resumen: ResumenPdf = {
    pendientes: cap(pend),
    noVerificados: cap(r.viaje.noVerificados.map((x) => ({ ...x, nombre: rec(x.nombre), motivo: rec(x.motivo) }))),
    excluidos: cap(r.viaje.rechazados.map((x) => ({ ...x, nombre: rec(x.nombre), motivo: rec(x.motivo) }))),
    avisos: cap(r.viaje.avisos).map(rec),
    total: r.viaje.presupuesto.total ? { moneda: r.viaje.presupuesto.total.moneda, valor: r.viaje.presupuesto.total.valor } : null,
  };
  return { status: 200, resumen, pdf, nombre: `mogavel-${limpio}-${r.viaje.fechaIda}.pdf` };
}

/** Cabeceras de una respuesta 200 de /api/pdf (las mismas en las dos apps y en las pruebas). */
export function cabecerasPdf(r: { nombre: string; resumen: ResumenPdf }): Record<string, string> {
  return {
    'Content-Type': 'application/pdf',
    'X-Mogavel-Resumen': encodeURIComponent(JSON.stringify(r.resumen)),
    'Access-Control-Expose-Headers': 'X-Mogavel-Resumen, Content-Disposition',
    'Content-Disposition': `attachment; filename="${r.nombre}"`,
  };
}
