# Fase 5 · Cuestiones legales y datos pendientes de confirmación

Textos propuestos (no publicados en producción): `privacidad.html`, `cookies.html`, `condiciones.html`, `atribuciones.html`, `contacto.html`
(generados por `scripts/generar-paginas-info.mjs`). No son asesoramiento jurídico: conviene una revisión profesional antes de publicarlos.

## A. Datos del titular que necesito que confirmes
1. **Identidad en la política de privacidad.** Ahora dice «persona física titular del proyecto» + correo. El RGPD (art. 13) exige identificar al responsable; lo habitual es nombre y apellidos. No lo he publicado sin tu autorización. ¿Nombre completo? ¿Domicilio o solo correo?
2. **Aviso legal / LSSI.** Al ser gratuito, sin publicidad ni actividad económica, probablemente no sea obligatorio publicar datos de titular (art. 10 LSSI), pero conviene confirmarlo con un profesional. Si algún día hay publicidad, comisiones o cobros, cambiaría.
3. **Sobre el creador.** El texto no incluye nombre, foto, enlaces ni trayectoria. Decide si quieres añadir: nombre o alias público, cargo/ocupación, ubicación, trayectoria real, enlaces (LinkedIn, GitHub), foto. Todo lo que añadas debe ser verdadero y autorizado por ti. También: ¿quieres mencionar que el proyecto se ha desarrollado con ayuda de herramientas de IA?
4. **Correo** `holamogavel@gmail.com`: confirmo que es el único publicado. ¿Es buzón dedicado y monitorizado?
5. **Plazo de respuesta** a derechos: el texto remite a «los plazos de la normativa» (un mes, prorrogable). Confirma que puedes cumplirlo.
6. **Edad mínima**: el texto dice «no dirigido a menores de 14». Confirma.
7. **Ley y fuero** en las condiciones: no se ha fijado jurisdicción (la ley protege a consumidores); ¿quieres añadirla?
8. **Marcas y proveedores**: ¿te parece bien nombrar a Google Flights/Hotels, Civitatis, Booking, Expedia y Hotels.com como orígenes? Revisa sus condiciones de uso de datos (scraping vía Apify) antes de publicar.

## B. Datos técnicos NO comprobados (los textos no los afirman)
| Punto | Qué dice el texto | Cómo cerrarlo |
|---|---|---|
| Trazas del Agents SDK de OpenAI | «puede registrar trazas»; no afirma que estén desactivadas | Ver variables `OPENAI_AGENTS_*` en Vercel y trazas en el panel de OpenAI |
| Retención en OpenAI | «hasta 30 días» según su documentación | Ajustes de datos del proyecto OpenAI |
| Plan y retención de Apify | «según el plan» | Consola de Apify (solo lectura) |
| Región y copias de Upstash | «no comprobado» | Consola de Upstash |
| Región de funciones y retención de logs de Vercel | «periodos limitados según el plan» (plan Hobby; la documentación de Vercel no es coherente entre páginas: 1 h / 12 h) | Panel de Vercel |
| Endpoint de Geoapify | declara que se usa el general, no solo-UE | Decisión tuya (ver `docs/PRIVACIDAD-RECOMENDACIONES.md`) |
| Cookies de terceros en imágenes (Unsplash, Pexels, GitHub) | «podrían usar sus propias tecnologías» | Revisar Application > Cookies en un Preview real con red |
| Proyecto Vercel `mogavel` no accesible desde mi conector | — | Reconectar con la cuenta propietaria |

## C. Decisiones jurídicas que el texto toma y conviene validar
- Base jurídica: art. 6.1.b (servicio solicitado) y 6.1.f (registros técnicos).
- Cookies: sin banner. Se considera `sessionStorage` almacenamiento técnico imprescindible (art. 22.2 LSSI, exención de servicio expresamente solicitado). Mientras no haya analítica, publicidad ni cookies no técnicas, no hace falta consentimiento. La prueba `fase5-legal-navegacion` falla si el código incorpora `document.cookie`, `localStorage` o analítica.
- Transferencias internacionales: no se afirma que sean solo UE; se dice que no se puede asegurar.
- Supresión: solo posible en Mogavel si la persona facilita su `sessionId`; no se promete supresión en terceros.
- Limitación de responsabilidad: se aclara que no afecta a derechos de consumidores.
- No se informa de un DPO ni de registro de actividades: para una persona física sin actividad profesional podría no ser exigible (validar).

## D. Texto propuesto para «Sobre el creador» si quieres ampliarlo (opcional, solo con tu confirmación)
> [Nombre o alias]. [Ocupación/trayectoria real que quieras mostrar]. Mogavel es mi proyecto personal para ... 
Lo que figura en la página hoy está limitado a lo que el proyecto demuestra por sí mismo (diseño de producto, arquitectura y desarrollo, integración de APIs, agentes de IA y automatización, resolución de problemas y mejora continua).
