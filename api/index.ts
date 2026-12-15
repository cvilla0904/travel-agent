import express from 'express';
import { run, MemorySession, type AgentInputItem } from '@openai/agents';
import { Redis } from '@upstash/redis';
import { agenteParaModo } from '../src/index.js';
import { mensajeConDestinoSeleccionado } from '../src/services/destino-seleccionado.js';
import { mensajeConDatosViaje, validarDatosViaje } from '../src/services/peticion-seguimiento.js';
import { opcionesDeTurno, turnoChat } from '../src/services/chat-contrato.js';
import { conTipoViaje, mensajeConTipoViaje, validarTipoViaje } from '../src/services/tipo-viaje.js';
import { esPeticionPdf, respuestaPeticionPdf } from '../src/services/peticion-pdf.js';
import { guardarResultados } from '../src/services/resultados-verificables.js';
import { atenderPdf, cabecerasPdf } from '../src/services/pdf-endpoint.js';
import { claveModoSesion, resolverModo, validarModo, mensajeConActividades, mensajeConFechasHotel, validarActividades, validarFechasHotel } from '../src/services/modo-busqueda.js';

const app = express();

app.use(express.json());

const redis = Redis.fromEnv();
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

app.post('/api/chat', async (req, res) => {
  try {
    const userMessage = req.body?.message;
    const sessionId = req.body?.sessionId;

    if (!userMessage || typeof userMessage !== 'string') {
      return res.status(400).json({
        error: 'Falta el mensaje.',
      });
    }

    if (!sessionId || typeof sessionId !== 'string') {
      return res.status(400).json({
        error: 'Falta el identificador de sesión.',
      });
    }

    // «Quiero mi viaje en PDF»: sin agente ni OpenAI; la web lo genera con el mismo mecanismo que el botón (peticion-pdf.ts).
    if (esPeticionPdf(userMessage)) return res.status(200).json(respuestaPeticionPdf());

    // Modo de búsqueda (complete | flights | hotels | activities): validado aquí; si la web no lo envía se usa el de la sesión.
    const validacion = validarModo(req.body?.modo);
    if (!validacion.ok) return res.status(validacion.status).json({ error: validacion.error });
    const modo = resolverModo(validacion.modo, await redis.get<string>(claveModoSesion(sessionId)));
    const fechasHotel = validarFechasHotel(modo, req.body?.fechas);
    if (!fechasHotel.ok) return res.status(fechasHotel.status).json({ error: fechasHotel.error });
    const actividades = validarActividades(req.body?.actividades);
    if (!actividades.ok) return res.status(actividades.status).json({ error: actividades.error });
    const tipoViaje = validarTipoViaje(req.body?.tipoViaje);
    if (!tipoViaje.ok) return res.status(tipoViaje.status).json({ error: tipoViaje.error });
    const datosViaje = validarDatosViaje(req.body?.viaje);
    if (!datosViaje.ok) return res.status(datosViaje.status).json({ error: datosViaje.error });

    const mensajeAgente = mensajeConDatosViaje(mensajeConTipoViaje(mensajeConActividades(mensajeConFechasHotel(mensajeConDestinoSeleccionado(userMessage, req.body?.destinoSeleccionado), fechasHotel.fechas), actividades.actividades), tipoViaje.tipoViaje), req.body?.busquedaInicial === true ? null : datosViaje.datos);

    const history = await redis.get<AgentInputItem[]>(`chat:session:${sessionId}`);
    const session = new MemorySession({
      sessionId,
      initialItems: history ?? [],
    });

    // El destino elegido (validado por el servidor) se fija para toda la ejecución y los resultados de las herramientas se
    // recogen como datos estructurados (chat-contrato.ts): la web los pinta sin interpretar el texto del modelo.
    // El tipo de viaje (ida y vuelta | solo ida) se fija en el servidor para toda la ejecución (tipo-viaje.ts).
    const turno = await conTipoViaje(tipoViaje.tipoViaje, () => turnoChat(req.body?.destinoSeleccionado, () => run(
      agenteParaModo(modo),
      mensajeAgente,
      {
        session,
      },
    ), opcionesDeTurno(req.body, modo, actividades.actividades, (mensaje) => run(agenteParaModo(modo), mensaje, { session }), userMessage)));

    if (turno.status === 200) {
      await redis.set(
        `chat:session:${sessionId}`,
        await session.getItems(),
        { ex: SESSION_TTL_SECONDS },
      );
      await redis.set(claveModoSesion(sessionId), modo, { ex: SESSION_TTL_SECONDS });
      // Índice de lo entregado a la web (importes incluidos): el PDF contrasta con él la selección que envía el navegador.
      await guardarResultados(redis as any, sessionId, (turno.body as any)?.resultados).catch((e: unknown) => console.warn('No se pudo guardar el índice de resultados', e));
    }

    return res.status(turno.status).json(turno.body);
  } catch (error: any) {
    console.error(error);

    return res.status(500).json({
      error: error?.message ?? 'Error interno.',
    });
  }
});

// PDF de la propuesta: la selección del navegador se valida en el servidor (src/services/pdf-viaje-validacion.ts).
app.post('/api/pdf', async (req: any, res: any) => {
  try {
    const r = await atenderPdf(req.body, redis as any);
    if (r.status !== 200 || !('pdf' in r)) return res.status(r.status).json({ error: (r as any).error });
    for (const [k, val] of Object.entries(cabecerasPdf(r))) res.setHeader(k, val);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(r.pdf);
  } catch (error: any) {
    console.error(error);
    return res.status(500).json({ error: 'No se pudo generar el PDF.' });
  }
});

export default app;
