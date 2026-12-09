import express from 'express';
import { run, MemorySession } from '@openai/agents';
import { agenteParaModo } from './index.js';
import { mensajeConDestinoSeleccionado } from './services/destino-seleccionado.js';
import { mensajeConDatosViaje, validarDatosViaje } from './services/peticion-seguimiento.js';
import { opcionesDeTurno, turnoChat } from './services/chat-contrato.js';
import { conTipoViaje, mensajeConTipoViaje, validarTipoViaje } from './services/tipo-viaje.js';
import { resolverModo, validarModo, type ModoBusqueda, mensajeConActividades, mensajeConFechasHotel, validarActividades, validarFechasHotel } from './services/modo-busqueda.js';

const app = express();

app.use(express.static('public'));
app.use(express.json());

const sessions = new Map<string, MemorySession>();
const modos = new Map<string, ModoBusqueda>();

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

    if (turno.status === 200) modos.set(sessionId, modo);

    return res.status(turno.status).json(turno.body);
  } catch (error: any) {
    console.error(error);

    return res.status(500).json({
      error: error?.message ?? 'Error interno.',
    });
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