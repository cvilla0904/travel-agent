# Recomendaciones para reducir almacenamiento y mejorar la privacidad (NO aplicadas)

Cada punto requiere tu autorización específica: no se ha cambiado ninguna configuración, variable, proveedor ni endpoint.

| # | Recomendación | Efecto | Coste/riesgo | Cómo |
|---|---|---|---|---|
| 1 | **Desactivar las trazas del Agents SDK** (`OPENAI_AGENTS_DISABLE_TRACING=1` o `setTracingDisabled(true)`) | OpenAI deja de guardar trazas de cada ejecución (mensajes y herramientas) | Pierdes el panel de trazas de depuración | Variable de entorno en Vercel o línea de código |
| 2 | Si se quieren trazas, activar `OPENAI_AGENTS_DONT_LOG_MODEL_DATA` y `..._TOOL_DATA` | Las trazas no incluyen contenido | Depuración menos útil | Variables de entorno |
| 3 | Revisar en OpenAI los ajustes de datos del proyecto y la retención | Saber exactamente qué se conserva | Ninguno | Panel de OpenAI |
| 4 | **Endpoint europeo de Geoapify** (`api-eu.geoapify.com`) | Procesamiento solo en la UE por parte de Geoapify (la ruta de Internet no es solo-UE) | Cambio de dos constantes (`src/services/geoapify.ts`, `src/geo/respaldo-geoapify.ts`); probar latencia | Cambio de código + pruebas |
| 5 | Reducir el TTL de Redis de 7 días a 24–48 h para chat, modo, resultados y ruta vigente | Menos tiempo de conservación | Un PDF o retomar la conversación solo funcionará en ese plazo (caduca antes) | Constantes TTL en `api/index.ts` y `resultados-verificables.ts` |
| 6 | **Botón «Borrar mis datos»** que elimine las claves Redis de la sesión (hoy no hay `redis.del`) | Supresión real y autoservicio, sin pedir el `sessionId` por correo | Nueva funcionalidad (pequeña) | Endpoint `DELETE /api/sesion` |
| 7 | Eliminar datasets/ejecuciones de Apify tras leerlos (o configurar retención corta) | Menos datos de búsqueda en Apify | Menos trazabilidad | Llamada `dataset.delete()` / ajuste de plan |
| 8 | Confirmar región de Upstash y plan; considerar región UE si no lo es (no se puede cambiar: habría que crear otra base) | Datos temporales en UE | Migración | Consola de Upstash |
| 9 | Región de funciones de Vercel en UE (`regions` en `vercel.json`) | Ejecución más cercana a la UE | Latencia hacia proveedores | Config del proyecto |
| 10 | Alojar las fotografías en el propio proyecto en vez de Unsplash/Pexels/GitHub | Evita enviar la IP a terceros | Peso del repositorio, licencias | Descargar y servir desde `public/` |
| 11 | Revisar en un Preview real si Unsplash/Pexels establecen cookies | Confirmar el texto de cookies | Ninguno | DevTools |
| 12 | Aviso breve junto al chat: «no escribas datos personales sensibles» | Reduce datos innecesarios enviados a OpenAI | Cambio de interfaz mínimo | Texto en la caja del chat |

Prioridad sugerida: 1 → 6 → 4 → 5 → 12 (las más baratas y con más efecto real).
