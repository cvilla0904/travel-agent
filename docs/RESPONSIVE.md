# Fase 4 · Enlaces largos y responsive

## Origen de la URL larga de Booking (comprobado en Chromium)
Cuando el modelo escribe un enlace como `[https://www.booking.com/…](https://www.booking.com/…)` o una URL suelta, la web mostraba esa URL entera como texto del enlace (`render-resultados.js · linkifyText` y `render-conversacion.js · inline`). `.result-link` era `inline-flex` sin permiso para encoger, y a 320 px la tarjeta de avisos del PDF ensanchaba la página. Las tarjetas de datos estructurados (render-datos.js) nunca mostraban la URL: usan etiquetas fijas.

## Cambios
- Un enlace nunca muestra su URL: la etiqueta pasa a ser el proveedor («Ver en Booking», «Ver en Expedia», «Ver en Civitatis»…) o «Ver oferta»/«Ver enlace». El `href` conserva la URL completa y funcional.
- CSS (`resultados.css`): `.result-link` puede encoger y partir texto; contenedores de conversación, propuesta y bloque PDF con `min-width:0` y `overflow-wrap:anywhere`.
- `trip-builder.js`: al pulsar «Continuar con mi viaje» el panel flotante «Tu selección» se pliega; en escritorio tapaba el presupuesto y el bloque del PDF, y en móvil ocupaba el 72 % de la pantalla.

## Pruebas
`test/responsive-fase4.test.ts` (Chromium, 320–1440 px, URLs de 700+ caracteres): sin desplazamiento horizontal ni elementos fuera de pantalla en resultados, pestañas, «Tu selección», propuesta, presupuesto, bloque y tarjeta del PDF, y chat; ninguna URL como texto. Sin el arreglo, 5 de estas pruebas fallan.
