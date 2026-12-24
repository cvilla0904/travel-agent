// Sustituye el pie de las páginas de destino escritas a mano o generadas por el pie común (enlaces de información y legales). Idempotente.
// Uso: node scripts/aplicar-pie-comun.mjs
import fs from 'node:fs';
import path from 'node:path';
import { pieSimple, CSS_PIE_SIMPLE } from './pie-comun.mjs';

const raiz = path.resolve(import.meta.dirname, '..');
export const PAGINAS_DESTINO_MANUALES = ['toscana.html', 'viena.html', 'jordania.html', 'turquia.html', 'colombia.html', 'corcega.html', 'rajastan.html', 'sarajevo.html'];

if (import.meta.url === `file://${process.argv[1]}`) {
  for (const f of PAGINAS_DESTINO_MANUALES) {
    const p = path.join(raiz, f);
    let s = fs.readFileSync(p, 'utf8');
    s = s.replace(/<footer>[\s\S]*?<\/footer>/, pieSimple());
    if (!s.includes('.legal-links')) s = s.replace('</style>', `${CSS_PIE_SIMPLE}</style>`);
    fs.writeFileSync(p, s);
    console.log('actualizado', f);
  }
}
