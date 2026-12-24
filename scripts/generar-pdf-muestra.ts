// Genera el PDF de muestra Barcelona – Cartagena de Indias con DATOS SIMULADOS (sin red, sin Apify).
// Uso: npx tsx scripts/generar-pdf-muestra.ts [salida.pdf]
import fs from 'node:fs';
import { INDICE_BCN_CTG, instantaneaBcnCtg } from '../test/utils/muestra-barcelona-cartagena.ts';
import { validarInstantanea } from '../src/services/pdf-viaje-validacion.ts';
import { generarPdfViaje } from '../src/pdf/viaje-pdf.ts';

const r = validarInstantanea(instantaneaBcnCtg(), { indice: INDICE_BCN_CTG });
if (!r.ok) throw new Error(r.error);
const pdf = await generarPdfViaje(r.viaje, { marca: 'MUESTRA CON DATOS SIMULADOS · no son ofertas reales', generado: new Date('2026-12-15T12:00:00Z') });
const salida = process.argv[2] ?? 'mogavel-muestra-barcelona-cartagena.pdf';
fs.writeFileSync(salida, pdf);
console.log(`${salida}: ${pdf.length} bytes`);
