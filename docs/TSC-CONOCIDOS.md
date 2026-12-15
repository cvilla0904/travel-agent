# Errores de `tsc --noEmit` conocidos en el entorno local

Comando: `tsc --noEmit -p . --typeRoots /opt/node-tools/node_modules/@types`.
Base `88fc319`: 31 errores. Fin de la Fase 1 (`a675fce`): 32.

Causa común: en este entorno faltan los paquetes reales (`express`, `@openai/agents`, `zod`, `@upstash/redis`, `apify-client`).
Sin sus tipos, los parámetros de callbacks no se infieren y salen como `any` implícito.

- 15× TS2307 «Cannot find module …» (paquetes ausentes).
- 1× TS2769 `test/catalogo-destinos.test.ts:338` (preexistente).
- 16× TS7006 «implicitly has an 'any' type»: 13 en `src/index.ts` (callbacks `execute: async (input)` de `tool()` y un `t`), 2 en `api/index.ts`, 4 en `src/server.ts`.
  De los 13 de `src/index.ts`, 12 existían en la base; el 13.º es el `execute: async (input)` de la herramienta NUEVA `modificar_ruta` (Fase 1).
  Es el mismo patrón que las otras herramientas y desaparece al tener los tipos de `@openai/agents`; en CI, con dependencias reales, no debe aparecer.
