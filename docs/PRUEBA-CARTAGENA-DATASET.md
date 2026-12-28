# Cartagena de Indias: recuperar el dataset real y analizarlo (sin gastar créditos)

Contexto: en la Preview, la búsqueda de actividades de Cartagena de Indias, Colombia (14–17 feb 2027, 2 personas) devolvió **7 resultados** y
Mogavel no aceptó ninguno («sin ubicación verificable»). Hasta ver los datos reales **no se cambia ninguna regla de aceptación geográfica**.

## Qué hay que recuperar (solo lectura; no lanza ninguna ejecución del actor)

1. En la consola de Apify → Actors → `scrapesage/tours-activities-scraper` → **Runs** → la ejecución de esa búsqueda (hora de la prueba).
   Con esta versión, el `runId` y el `datasetId` también salen en la respuesta de la herramienta
   (`diagnostico.proveedor.runId / datasetId`) y en el log `[ACTIVITIES_DIAG] Multidestino city filter`.
2. Pestaña **Input**: copiar el JSON (consultas `searchQueries`, `platforms`, `maxResults`, `maxResultsPerQuery`).
3. Pestaña **Storage → Dataset → Export → JSON** (todos los campos, sin ocultar columnas) y guardarlo como `cartagena-dataset.json`.
   Si hay mucho: bastan los 7 registros (o los 10 primeros).

Campos que necesitamos ver en cada registro: `title`, `url`, `platform`, `city`, `country`, `latitude`, `longitude`, cualquier campo de
dirección/lugar/punto de encuentro (`address`, `location`, `pointOfInterest`, `meetingPoint`…), `searchQuery`/`sourceUrl` y la lista completa
de claves del registro.

## Análisis con los datos reales (offline)

```
npx tsx scripts/analizar-dataset-actividades.ts "Cartagena de Indias, Colombia" cartagena-dataset.json
```

Imprime, por registro: campos geográficos originales, página de ciudad de Civitatis, si hay coordenadas utilizables, cualquier otro campo
con pinta de ubicación y el veredicto con su motivo exacto; al final, el resumen por motivo.

## Qué decide el resultado

| Si los registros muestran… | Entonces… |
|---|---|
| `city` con otro formato («Cartagena Colombia», «Bolívar», solo «Colombia») | la regla de etiqueta necesita entender país/departamento del destino (genérico, para cualquier país). |
| `city` correcta pero URL fuera del patrón `/es/<ciudad>/<actividad>/` (otro idioma, redirección, parámetros) | ampliar la lectura de la URL de Civitatis. |
| Campos de dirección/lugar con la ciudad | usarlos como señal de verificación adicional. |
| Registros de otras ciudades (el actor cayó en la portada) | el descarte es correcto; el problema está en las consultas, no en el filtro. |

Se añadirá entonces un test con esos registros reales (fixture) antes de tocar ninguna regla.
