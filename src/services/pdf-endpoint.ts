/** Lógica de POST /api/pdf, sin express (para probarla tal cual): valida la instantánea en servidor y genera el PDF. */
import { leerResultados, type Almacen } from './resultados-verificables.js';
import { validarInstantanea, type RutaDelViaje } from './pdf-viaje-validacion.js';
import { generarPdfViaje, type OpcionesPdf } from '../pdf/viaje-pdf.js';

export type RespuestaPdf = { status: 200; pdf: Buffer; nombre: string } | { status: number; error: string };

export async function atenderPdf(body: any, almacen: Almacen, opc: OpcionesPdf = {}): Promise<RespuestaPdf> {
  const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.slice(0, 200) : '';
  if (!sessionId) return { status: 400, error: 'Falta el identificador de sesión.' };
  const rutaId = typeof body?.viaje?.rutaId === 'string' ? body.viaje.rutaId.slice(0, 80) : '';
  const [indice, ruta] = await Promise.all([
    leerResultados(almacen, sessionId),
    rutaId ? almacen.get(`travel:route:${rutaId}`).catch(() => null) : Promise.resolve(null),
  ]);
  const r = validarInstantanea(body, { indice, ruta: (ruta as RutaDelViaje | null) ?? null });
  if (!r.ok) return { status: r.status, error: r.error };
  const pdf = await generarPdfViaje(r.viaje, opc);
  const limpio = r.viaje.titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 50) || 'viaje';
  return { status: 200, pdf, nombre: `mogavel-${limpio}-${r.viaje.fechaIda}.pdf` };
}
