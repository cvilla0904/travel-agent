# Probar Mogavel en tu ordenador (sin créditos, sin claves)

`npm start` NO sirve para revisar la web: solo arranca el servidor de la API. Para revisar páginas, textos, navegación y diseño usa el servidor de revisión:

```bash
git checkout integracion/catalogo-v3-hoteles-apify   # esta rama, commit de la ampliación de la Fase 5
npm install
npx tsx scripts/revision-local.ts            # solo la web
# o, para recorrer el planificador con DATOS DE PRUEBA:
npx tsx scripts/revision-local.ts --demo
# otro puerto: PORT=4000 npx tsx scripts/revision-local.ts
```
Abre http://localhost:3000.

## Qué puedes revisar
- **Modo solo web:** portada, Sobre Mogavel (incluido «Cómo se construyó»), Sobre el creador, Contacto, Privacidad, Cookies, Condiciones, Atribuciones, páginas de destino, menú móvil (reduce la ventana a <700 px o usa el modo móvil del navegador) y el autocompletado de destinos (catálogo local). El chat y las búsquedas devuelven un mensaje claro de «desactivado: consumirían créditos».
- **Modo `--demo`:** al buscar o escribir en el chat, el servidor devuelve una ruta de ejemplo por Colombia con **datos de prueba simulados** (los de las pruebas automáticas; no son resultados de proveedores ni de la IA y la respuesta lo indica). Con ellos puedes elegir vuelos/hoteles/actividades, ver el presupuesto y **descargar el PDF real** (se genera con el código real de Mogavel).

## Límites
- No se usan OpenAI, Apify, Upstash ni Geoapify; nada de esto prueba que los proveedores reales funcionen.
- Las fotos de portada se cargan desde Unsplash/Pexels: necesitas internet normal.
- El modo `--demo` guarda en memoria del proceso; al pararlo se pierde todo.

## Investigación de las imágenes de las tarjetas de la portada
Hay 6 tarjetas con foto externa (Unsplash/Pexels) y 4 con SVG de reserva. Comprobado con Playwright sobre la web servida con las rutas de Vercel:
1. En el entorno de capturas, el proxy bloquea `images.unsplash.com` e `images.pexels.com` (`ERR_TUNNEL_CONNECTION_FAILED`): las 7 fotos externas no cargan. No es un error de rutas ni de código.
2. Al sustituir esas peticiones por una imagen mínima, las **10 imágenes** pasan a cargar (`complete` y `naturalWidth>0`) sin fallos de red.
3. Las tarjetas del carrusel fuera de pantalla son `loading="lazy"`: en una captura de página completa no se cargan hasta desplazarse (comprobado: tras desplazar cada tarjeta cargan todas).
4. Las tarjetas de destino tienen `onerror` con SVG propio de reserva.
Conclusión: limitación del entorno de captura, no un defecto de la web. No se ha cambiado ninguna imagen ni el diseño. Lo que no puedo comprobar desde aquí es que los identificadores de Unsplash/Pexels sigan existiendo en producción: pruébalo con tu navegador.
