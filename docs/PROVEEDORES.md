# Proveedores y variables de entorno por funcionalidad

Solo se documentan **nombres** de variables; nunca valores. Producción no se toca desde esta rama: cualquier variable que falte
en *Preview* debe pedirse/confirmarse antes de cambiarla.

| Funcionalidad | Proveedor principal | Alternativa | Variables |
|---|---|---|---|
| Autocompletado de destinos | Catálogo de destinos versionado (`src/geo/data/catalogo`, ~3.500 ciudades; ver `docs/CATALOGO-DESTINOS.md`), sin llamadas externas | — | — |
| Lugares de interés | **No activo en la versión actual.** La integración con Geoapify existe en el código pero no se invoca desde ninguna ruta (comprobado el 16/12/2026); no se envían datos a Geoapify | — | `GEOAPIFY_API_KEY` (solo si se reactivara; decisión pendiente) |
| Vuelos | Apify · `johnvc/google-flights-data-scraper-flight-and-price-search` | — | `APIFY_API_TOKEN` (obligatoria), `APIFY_FLIGHTS_BUILD` (opcional, por defecto 0.0.450), `APIFY_FLIGHTS_MAX_CHARGE_USD` (tope económico por ejecución, 0,10 por defecto, acotado a 0,01–0,25) |
| Hoteles | Apify · Google Hotels (`eiv/google-hotels-scraper`) | — (sin alternativa ni respaldo en otro proveedor) | `APIFY_API_TOKEN`, `APIFY_HOTELS_WAIT_SECS`, `APIFY_HOTELS_MAX_CHARGE_USD` (tope por búsqueda, máx. 0,25 USD), `APIFY_HOTELS_ITINERARY_BUDGET_USD`, `APIFY_HOTELS_BUILD` |
| Actividades | Apify · `scrapesage/tours-activities-scraper` con **solo Civitatis** (Tiqets eliminado) | — | `APIFY_API_TOKEN`, `APIFY_ACTIVIDADES_WAIT_SECS` (opcional: 45 s por defecto, máx. 120), `APIFY_ACTIVIDADES_MAX_CHARGE_USD` (tope económico por ejecución, 0,10 por defecto, acotado a 0,01–0,25), `APIFY_ACTIVIDADES_MAX_POR_CONSULTA` (actividades pedidas por destino, 24 por defecto) |
| Agentes (Travel Manager y subagentes) | OpenAI (Agents SDK) | — | `OPENAI_API_KEY` |
| Sesiones y rutas multidestino | Upstash Redis (`Redis.fromEnv()`) | — | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` (o los equivalentes `KV_REST_API_*` de la integración) |

## Hoteles
Un único proveedor (Apify). Si falla, el bloque `resultados.hoteles` lleva `estado: error_proveedor` con el motivo (proveedor, fase, HTTP) y no se rellena con datos de otro origen; los demás servicios no se ven afectados.

## Duración de la función (`vercel.json`)
`api/chat.ts` declara `maxDuration: 300`. Presupuesto de espera de los proveedores (se ejecutan en paralelo con el tiempo de los
modelos): vuelos 60 s, hoteles Apify 90 s (`APIFY_HOTELS_WAIT_SECS`), actividades 45 s (`APIFY_ACTIVIDADES_WAIT_SECS`, ≤ 120).
Si el actor de actividades no termina en su presupuesto se devuelve lo ya guardado como **parcial** y se aborta la ejecución.

## Actividades: cuántas se piden y cuánto cuestan
Se piden hasta **24 por destino** (sumando sus nombres), sin abrir la ficha de cada una, y se muestran hasta **15**, primero las del
tipo elegido. Apify cobra cada actividad recibida: 0,004 USD en su plan gratuito (0,096 USD como máximo por ciudad). El actor deja de
recoger unos 60 s antes de su `timeout`; por eso su timeout es espera + 30 + 60 s.
Una recogida completa se guarda **24 h** en Redis (`travel:actividades:v1:*`, `src/services/actividades-cache.ts`) y se reutiliza en
cualquier sesión, con un aviso de cuándo se consultaron los precios. Las parciales o vacías no se guardan.

## Contrato de `/api/chat` (versión 1)
`{ response, resultados: { version: 1, vuelos[], hoteles[], actividades[] }, aviso? }`. Cada bloque:
`tipo, proveedor{id,nombre}, estado (ok|parcial|sin_resultados|error_proveedor|error_parametros|error_interno), error, avisos,
completo, total, consulta, opciones[], diagnostico`. Un dato que el proveedor no da es `null` (nunca 0), cada importe lleva su
moneda (`null` = «Moneda no confirmada»; no hay moneda por defecto ni conversión). La web construye las tarjetas con estos datos;
`response` es solo la explicación del Travel Manager.

## Límites de gasto de Apify (por ejecución)
Cuatro cosas distintas (`src/services/apify-limites.ts`): **waitSecs** (cuánto espera nuestro código; no detiene el actor), **timeout**
(tiempo máximo de la ejecución en Apify: espera + 30 s), **maxTotalChargeUsd** (límite económico por ejecución; Apify solo lo aplica a
actores de *pago por evento*: la plataforma deja de cobrar y aborta la ejecución, que puede seguir un instante usando recursos) y
**abort()** (cancelación explícita; se usa cuando la ejecución sigue activa tras la espera). Los límites de resultados (`max_pages`,
`maxResults`, `maxItems`) acotan lo que se pide, no lo que cuesta. Una ejecución cortada por el tope devuelve lo ya guardado marcado como incompleto.
| Actor | Tope por ejecución | Espera | Timeout en Apify |
|---|---|---|---|
| Vuelos | 0,10 USD (`APIFY_FLIGHTS_MAX_CHARGE_USD`) | 60 s | 90 s |
| Hoteles | 0,10 USD (`APIFY_HOTELS_MAX_CHARGE_USD`, máx. 0,25) + 1 USD por itinerario | 90 s | el del actor |
| Actividades | 0,10 USD (`APIFY_ACTIVIDADES_MAX_CHARGE_USD`) | 45 s | 135 s (el actor se reserva ~60) |
