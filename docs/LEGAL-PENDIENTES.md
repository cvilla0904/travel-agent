# Fase 5 (correcciones finales) · Cuestiones legales y datos pendientes

Estado: textos corregidos el 16/12/2026 sobre el commit `9617302`. Nada publicado. Este documento recoge lo que **no** está verificado y lo que necesita revisión profesional.

## A. Decisiones editoriales aplicadas (no hay que volver a preguntarlas)
- Nombre público del responsable: **Cristian Villarino Cuenca** (nombre legal confirmado por el titular el 17/12/2026; constante `NOMBRE` en `scripts/generar-paginas-info.mjs`; un solo punto de cambio). El encargo traía el campo sin rellenar («[INTRODUCIR AQUÍ EL NOMBRE COMPLETO]»; se usó el nombre del perfil y el autor de 234 commits). **Confírmalo o corrígelo.**
- Voz en primera persona del singular en toda la web (hay una prueba que impide el plural).
- Se menciona de forma transparente el uso de herramientas de IA (Claude consta en 144 commits).

## B. Datos técnicos NO comprobados (los textos no los afirman)
| Dato | Qué dice el texto | Cómo se verifica |
|---|---|---|
| Región de Upstash Redis y copias de seguridad | «no he comprobado» | Panel de Upstash |
| Región de las funciones de Vercel; retención de registros | «no he comprobado» | Ajustes del proyecto en Vercel |
| Plan de Vercel y si le aplica su DPA (la cuenta figura como *hobby*; su DPA habla de planes Pro y Enterprise) | «pendiente de verificación» | Facturación de la cuenta + https://vercel.com/legal/dpa.md |
| Contrato/DPA de OpenAI aplicable a la cuenta; trazas del SDK de agentes; retención | «pendiente de verificación» | Panel de OpenAI + https://openai.com/policies/data-processing-addendum/ |
| Retención de ejecuciones y datasets en Apify; papel de los autores de los actores | «pendiente de verificación» | Consola de Apify + https://docs.apify.com/legal/standard-actor-contract.md |
| Mecanismo de transferencia internacional (cláusulas tipo, marco de privacidad…) | no se afirma ninguno | Contratos de cada proveedor |
| Cookies de terceros al servir imágenes (Unsplash, Pexels, GitHub) | «no he podido comprobar» | Inspección en un navegador con red completa |
| Licencias de las 10 fotografías y del logotipo | atribuciones genéricas | Comprobar cada imagen (autor/licencia) |
| Origen de las ilustraciones de destino (`public/destinos/*.svg`) | «se han generado para el proyecto» | Confirmar |

## C. Cuestiones para revisión jurídica profesional
1. Bases jurídicas (art. 6.1.b y 6.1.f) por finalidad: el texto las presenta como «previstas» y avisa de que no están validadas.
2. Si un proyecto gratuito de una persona física, con esta operativa, está dentro del ámbito de la «actividad doméstica» o no (el texto no lo afirma ni lo niega).
3. Calificación de OpenAI/Apify/Upstash/Vercel como encargados o corresponsables en este caso concreto, y contratos exigibles.
4. Que sessionStorage necesario no requiera consentimiento (el texto lo presenta como valoración pendiente de revisión).
5. Aviso de datos de contacto y obligaciones de información de la LSSI para un servicio gratuito sin actividad económica.
6. Redacción de la limitación de responsabilidad frente a consumidores.
7. Política de edad: se presenta como decisión del proyecto, no como obligación legal; revisar si conviene fijarla.
8. Conservación de registros técnicos y de las ejecuciones de Apify (Mogavel no las elimina).
9. Procedimiento real para atender derechos (cómo localizar y borrar una sesión en Redis a partir del identificador).

## D. Hallazgo técnico que afecta a lo publicado: Geoapify
`buscarLugaresGeoapify` solo se importa (sin usar) en `src/index.ts` y `resolverConGeoapify` no se invoca desde ninguna ruta: **la versión actual no llama a Geoapify**. Por eso la privacidad lo dice así y Atribuciones ya no cita Geoapify/OSM. Pero `docs/PROVEEDORES.md` aún lo lista para «lugares de interés» y la arquitectura fijada lo incluye: **decisión tuya** (retirar la integración, o reactivarla y volver a documentarla). No se ha tocado ningún proveedor ni configuración.

## E. Otras observaciones
- Dos pruebas históricas fallan desde antes de esta fase (`geo-catalogo-v2.test.ts:189`, `hoteles-apify.test.ts:487`), documentadas en `docs/TESTS-CONOCIDOS.md`.
- La imagen de Capadocia/otras referenciadas en GitHub dependen del nombre de una rama (`feat/mogavel-frontend-integration`): frágil si se borra la rama.
- `docs/PRIVACIDAD-RECOMENDACIONES.md` sigue sin aplicarse (12 recomendaciones).
