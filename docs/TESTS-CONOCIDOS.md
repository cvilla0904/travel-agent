# Tests que fallan de forma conocida (no son regresiones)

Verificado el 2026-12-15 en el commit base `88fc319` y en `a675fce` (fin de la Fase 1): fallan los dos igual, con el mismo error.
Cualquier OTRO fallo en la suite completa SÍ es una regresión.

| Test | Archivo | Error | Causa | ¿Afecta a producción? |
|---|---|---|---|---|
| `reempaquetar: convierte el catálogo antiguo … al v2 con el mismo resultado` | `test/geo-catalogo-v2.test.ts:189` | `Cannot find package 'node_modules/tsx/index.js'` | El test lanza `scripts/reempaquetar-catalogo-geo.ts` con `tsx`, que no está instalado en el entorno de pruebas local (solo hay stubs en `node_modules`). | No: es un script de mantenimiento del catálogo. Debe pasar donde `tsx` esté instalado (CI). |
| `el esquema del agente es compatible con salida estructurada estricta: ningún campo opcional` | `test/hoteles-apify.test.ts:487` | `RangeError: Maximum call stack size exceeded` en la función recursiva `revisar` | El test recorre el esquema zod; con el stub local de `zod` (no el paquete real) el recorrido no termina. | No demostrado: depende del `zod` real. Debe comprobarse donde `zod` esté instalado (CI). |

Errores de `tsc` conocidos en este entorno: ver `docs/TSC-CONOCIDOS.md`.
