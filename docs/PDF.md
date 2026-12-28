# PDF de la propuesta (Fase 3)

- `POST /api/pdf` (api/index.ts y src/server.ts → src/services/pdf-endpoint.ts).
- El navegador envía SOLO los ids de lo elegido y el contexto del viaje (fechas, viajeros, rutaId). Nunca importes.
- `src/services/resultados-verificables.ts`: tras cada turno del chat se guarda en Redis (`travel:resultados:<sessionId>`, 7 días) un índice de lo que
  el servidor entregó (vuelos, ofertas de hotel, actividades) con sus importes.
- `src/services/pdf-viaje-validacion.ts`: contrasta cada elemento con ese índice y con la ruta guardada (`travel:route:<rutaId>`); recalcula viajeros,
  importes por persona y el presupuesto con el mismo script que la web (`public/presupuesto-viaje.js`). Lo no verificable se lista y no se suma.
- `src/pdf/viaje-pdf.ts`: maqueta con pdfkit (A4). Fuentes y licencias en `src/pdf/fuentes/`. Logo oficial `public/brand/mogavel-logo.png` sin modificar.
- Muestra con datos SIMULADOS: `npx tsx scripts/generar-pdf-muestra.ts salida.pdf`.
- Límite conocido: la verificación solo cubre lo que el servidor entregó en esa sesión; si la sesión caduca (7 días) o el servidor reinicia en local,
  hay que volver a buscar.

## Descarga desde la propuesta final y desde el chat (un solo mecanismo)

- **Bloque «¿Quieres descargar tu viaje en PDF?»** con el botón «Descargar mi viaje en PDF», junto al resumen y el presupuesto de la propuesta final (`MogavelPdf.bloqueFinal`).
- **Petición en el chat** («Quiero descargar mi viaje en PDF», «Prepárame un documento con todo el viaje», «Genera un PDF con el itinerario, los vuelos, los hoteles y el presupuesto»…). `src/services/peticion-pdf.ts` la reconoce en el servidor con reglas deterministas (sin OpenAI) y responde con `resultados.documentos = [{ tipo: 'pdf' }]`. El servidor no genera el PDF en ese turno porque la selección vive en el navegador: lo pide, y la web lo ejecuta.
- **Mismo código para los dos caminos**: `public/pdf-viaje.js` (`MogavelPdf`): `preparar()` (lee la ÚLTIMA selección y el contexto del viaje; si falta sesión, fechas o selección NO llama al servidor y lo explica) → `generar()` (POST `/api/pdf` solo con ids y contexto, nunca importes) → `tarjeta()` (enlace de descarga real o el error tal cual).
- El servidor sigue validando todo (`atenderPdf` → `validarInstantanea`). La cabecera `X-Mogavel-Resumen` (`cabecerasPdf`) devuelve a la web lo pendiente, no verificado y excluido para que se lo diga a la persona.
- El mensaje del chat llega con el bloque «[Selección actual del viaje…]» que añade la web; el detector solo mira lo que escribió la persona.
- El enlace de descarga es un `blob:` de la página: dura mientras esté abierta (30 min); tras recargar basta pedir el PDF otra vez.
- Maquetación: textos secundarios −6 %, márgenes verticales ajustados y secciones que fluyen (sin saltos de página forzados salvo la portada). La muestra Barcelona–Cartagena pasa de 7 a 6 páginas.
- Pruebas: `test/pdf-descarga-chat.test.ts` (detección, botón, chat, descarga real en Chromium, errores, una ciudad, pendientes/estimaciones, ruta revisada) y `test/pdf-boton.test.ts`.
