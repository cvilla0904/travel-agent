import express from 'express';
import { run, MemorySession } from '@openai/agents';
import { agenteParaModo } from './index.js';
import { mensajeConDestinoSeleccionado } from './services/destino-seleccionado.js';
import { mensajeConDatosViaje, validarDatosViaje } from './services/peticion-seguimiento.js';
import { opcionesDeTurno, turnoChat } from './services/chat-contrato.js';
import { conTipoViaje, mensajeConTipoViaje, validarTipoViaje } from './services/tipo-viaje.js';
import { esPeticionPdf, respuestaPeticionPdf } from './services/peticion-pdf.js';
import { guardarResultados } from './services/resultados-verificables.js';
import { atenderPdf, cabecerasPdf } from './services/pdf-endpoint.js';
import { resolverModo, validarModo, type ModoBusqueda, mensajeConActividades, mensajeConFechasHotel, validarActividades, validarFechasHotel } from './services/modo-busqueda.js';

const app = express();

app.use(express.static('public'));
app.use(express.json());

const sessions = new Map<string, MemorySession>();
const modos = new Map<string, ModoBusqueda>();
const memoria = new Map<string, unknown>();
const almacenLocal = { get: async (k: string) => memoria.get(k) ?? null, set: async (k: string, v: unknown) => { memoria.set(k, v); } };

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

    const validacion = validarModo(req.body?.modo);
    if (!validacion.ok) return res.status(validacion.status).json({ error: validacion.error });
    const modo = resolverModo(validacion.modo, modos.get(sessionId));
    const fechasHotel = validarFechasHotel(modo, req.body?.fechas);
    if (!fechasHotel.ok) return res.status(fechasHotel.status).json({ error: fechasHotel.error });
    const actividades = validarActividades(req.body?.actividades);
    if (!actividades.ok) return res.status(actividades.status).json({ error: actividades.error });
    const tipoViaje = validarTipoViaje(req.body?.tipoViaje);
    if (!tipoViaje.ok) return res.status(tipoViaje.status).json({ error: tipoViaje.error });
    const datosViaje = validarDatosViaje(req.body?.viaje);
    if (!datosViaje.ok) return res.status(datosViaje.status).json({ error: datosViaje.error });

    let session = sessions.get(sessionId);

    if (!session) {
      session = new MemorySession();
      sessions.set(sessionId, session);
    }

    // El tipo de viaje (ida y vuelta | solo ida) se fija en el servidor para toda la ejecución (tipo-viaje.ts).
    const turno = await conTipoViaje(tipoViaje.tipoViaje, () => turnoChat(req.body?.destinoSeleccionado, () => run(
      agenteParaModo(modo),
      mensajeConDatosViaje(mensajeConTipoViaje(mensajeConActividades(mensajeConFechasHotel(mensajeConDestinoSeleccionado(userMessage, req.body?.destinoSeleccionado), fechasHotel.fechas), actividades.actividades), tipoViaje.tipoViaje), req.body?.busquedaInicial === true ? null : datosViaje.datos),
      {
        session,
      },
    ), opcionesDeTurno(req.body, modo, actividades.actividades, (mensaje) => run(agenteParaModo(modo), mensaje, { session }), userMessage)));

    if (turno.status === 200) { modos.set(sessionId, modo); await guardarResultados(almacenLocal, sessionId, (turno.body as any)?.resultados).catch(() => {}); }

    return res.status(turno.status).json(turno.body);
  } catch (error: any) {
    console.error(error);

    return res.status(500).json({
      error: error?.message ?? 'Error interno.',
    });
  }
});

app.post('/api/pdf', async (req: any, res: any) => {
  try {
    const r = await atenderPdf(req.body, almacenLocal);
    if (r.status !== 200 || !('pdf' in r)) return res.status(r.status).json({ error: (r as any).error });
    for (const [k, val] of Object.entries(cabecerasPdf(r))) res.setHeader(k, val);
    return res.status(200).send(r.pdf);
  } catch (error: any) {
    console.error(error);
    return res.status(500).json({ error: 'No se pudo generar el PDF.' });
  }
});

app.get('/', (_req, res) => {
  res.send('Travel Agent funcionando');
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(
    `Travel Agent web escuchando en el puerto ${PORT}`,
  );
});