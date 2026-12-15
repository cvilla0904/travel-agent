# Errores de `tsc --noEmit` conocidos en el entorno local

Comando: `tsc --noEmit -p . --typeRoots /opt/node-tools/node_modules/@types`.
Base `88fc319`: 31 errores. Fin de la Fase 1 (`a675fce`): 32; tras anotar `input: unknown` en `modificar_ruta`: 31 (los mismos de la base).

Causa común: en este entorno faltan los paquetes reales (`express`, `@openai/agents`, `zod`, `@upstash/redis`, `apify-client`).
Sin sus tipos, los parámetros de callbacks no se infieren y salen como `any` implícito.

- 15× TS2307 «Cannot find module …» (paquetes ausentes).
- 1× TS2769 `test/catalogo-destinos.test.ts:338` (preexistente).
- 16× TS7006 «implicitly has an 'any' type»: 13 en `src/index.ts` (callbacks `execute: async (input)` de `tool()` y un `t`), 2 en `api/index.ts`, 4 en `src/server.ts`.
  `src/index.ts` tiene 12 (los mismos de la base). El `execute` de `modificar_ruta` ya va anotado (`input: unknown`) y no suma error.
