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
