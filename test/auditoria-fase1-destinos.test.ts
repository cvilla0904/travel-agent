// Fase 1 de la auditoría integral: no mostrar datos de otro lugar ni ocultar vuelos en silencio.
// Catálogo geográfico REAL y proveedores simulados: sin red ni gasto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buscarDestinos } from '../src/geo/buscar.ts';
import { nombresDeAeropuerto } from '../src/geo/construir.ts';
import { normalizar } from '../src/geo/normalizar.ts';
import { catalogoGeoActual, datosCiudad, lugaresPosibles } from '../src/services/ciudades.ts';
import { resolverAeropuertoVuelo } from '../src/services/aeropuertos-vuelos.ts';
import { codigosDelPlan, planAeropuertos } from '../src/services/aeropuertos-cercanos.ts';
import { buscarHotelesApifyConEstado } from '../src/services/apify-hoteles.ts';
import { buscarVuelosApify } from '../src/services/apify-flights.ts';
import { buscarVuelosConEstado } from '../src/services/vuelos.ts';
import { bloqueHoteles } from '../src/services/resultados-estructurados.ts';

process.env.APIFY_API_TOKEN = 'x';
console.info = () => {};

/* ---------- Destinos ---------- */

const primero = (texto: string) => buscarDestinos(catalogoGeoActual(), texto, { limite: 1 })[0]!;

test('un trozo del nombre de un aeropuerto no desplaza a la ciudad que se llama así (Frankfurt no es Tréveris)', () => {
  assert.equal(primero('Frankfurt').nombre, 'Frankfurt am Main');
  assert.equal(resolverAeropuertoVuelo('Frankfurt', 'destino').iata, 'FRA');
  assert.equal(primero('Gimhae').codigoPais, 'KR');
  assert.notEqual(primero('Gimhae').nombre, 'Busan');
  // Se sigue llegando al aeropuerto por su código, su nombre completo o su municipio.
  assert.equal(resolverAeropuertoVuelo('HHN', 'destino').iata, 'HHN');
  assert.equal(resolverAeropuertoVuelo('Monterey', 'destino').iata, 'MRY');
});

test('regla para TODO el catálogo: si una ciudad se llama como un trozo de un aeropuerto, no gana la ciudad asociada a ese aeropuerto', () => {
  const cat = catalogoGeoActual();
  const malos = new Set<string>();
  let comprobados = 0;
  for (const a of cat.todosAeropuertos()) {
    for (const clave of nombresDeAeropuerto(a.nombre)) {
      const ciudades = cat.entradas(clave).filter((e) => e[0] === 'c').map((e) => e[1]);
      const esMunicipio = normalizar(a.municipio.replace(/\(.*?\)/g, ' ')) === clave;
      if (!ciudades.length || esMunicipio || clave === normalizar(a.nombre)) continue;
      comprobados += 1;
      const r = buscarDestinos(cat, clave, { limite: 1 })[0]!;
      if (r.tipo === 'ciudad' && r.id === a.ciudadId && !ciudades.includes(r.id)) malos.add(`${clave} (${a.iata}) → ${r.nombre}`);
    }
  }
  assert.ok(comprobados > 100, `se han comprobado ${comprobados}`);
  assert.deepEqual([...malos], []);
});

test('una ciudad que se llama como su país conserva su centro (Singapur, Luxemburgo…); un país a secas no se convierte en su capital', () => {
  for (const t of ['Singapur', 'Singapur, Singapur', 'Hong Kong, Hong Kong', 'Luxemburgo, Luxemburgo', 'Mónaco, Mónaco']) assert.ok(datosCiudad(t), t);
  assert.equal(datosCiudad('México'), null);
  assert.equal(datosCiudad('Melbourne'), null, 'dos ciudades distintas: no se elige una');
  assert.ok(lugaresPosibles('Melbourne').length >= 2);
  assert.deepEqual(lugaresPosibles('Bratislava'), []);
});

/* ---------- Aeropuertos ---------- */

const plan = (t: string) => planAeropuertos(resolverAeropuertoVuelo(t, 'destino'), t);

test('los aeropuertos propios se buscan aunque estén a más de 60 km (Tokio → Narita)', () => {
  assert.deepEqual(codigosDelPlan(plan('Tokio')), ['HND', 'NRT']);
  assert.equal(plan('Tokio').aeropuertos[1]!.relacion, 'propio');
  for (const [ciudad, iata] of [['Londres', 'STN'], ['París', 'BVA'], ['Moscú', 'DME'], ['São Paulo', 'VCP']] as const) assert.ok(codigosDelPlan(plan(ciudad)).includes(iata), `${ciudad}: ${iata}`);
  assert.deepEqual(codigosDelPlan(plan('Bratislava')), ['BTS', 'VIE'], 'sin otros propios, siguen valiendo los cercanos');
});

test('TODO el catálogo: ninguna ciudad pierde un aeropuerto propio', () => {
  const cat = catalogoGeoActual();
  const ids = new Map<string, string>();
  for (const a of cat.todosAeropuertos()) if (a.ciudadId) ids.set(a.ciudadId, a.pais);
  const perdidos: string[] = [];
  for (const [id, pais] of ids) {
    const c = cat.ciudad(id, pais);
    if (!c?.aeropuertos.length) continue;
    const enviados = codigosDelPlan(planAeropuertos({ iata: c.aeropuertos[0]!, via: 'fijado', entrada: c.nombre, alcance: 'ciudad', ciudad: { id, pais } }, c.nombre));
    for (const i of c.aeropuertos) if (!enviados.includes(i)) perdidos.push(`${c.nombre}: ${i}`);
  }
  assert.deepEqual(perdidos, []);
});

/* ---------- Hoteles ---------- */

const hotel = (name: string, latitude: number | null, longitude: number | null, countryCode: string, address = '') => ({
  recordType: 'hotel', name, latitude, longitude, countryCode, address, currency: 'EUR',
  bookingOptions: [{ provider: 'Booking', bookingUrl: 'https://example.com/x', nightlyPrice: 100, totalStayPrice: 200 }],
});
async function hoteles(destino: string, filas: any[]) {
  const r = await buscarHotelesApifyConEstado({ destino, fechaEntrada: '2027-03-10', fechaSalida: '2027-03-12', adultos: 2 }, {
    token: 'x', env: {}, registrar: () => {},
    crearCliente: () => ({ actor: () => ({ call: async () => ({ id: 'r', status: 'SUCCEEDED', defaultDatasetId: 'd' }) }), dataset: () => ({ listItems: async () => ({ items: filas }) }) }),
  });
  return { r, bloque: bloqueHoteles(r), nombres: r.hoteles.map((h) => h.nombre) };
}
const AU = (i: number) => hotel(`AU ${i}`, -37.81 + i / 1000, 144.96, 'AU');
const FL = hotel('Florida', 28.08, -80.61, 'US');

test('Melbourne sin país: nunca mezcla Australia y Florida; con mayoría clara dice qué lugar muestra', async () => {
  const mezcla = await hoteles('Melbourne', [AU(1), FL]);
  assert.equal(mezcla.r.codigoError, 'destino_no_verificado');
  assert.match(mezcla.bloque.error!, /varios lugares.*Indica el país/);
  const { r, bloque, nombres } = await hoteles('Melbourne', [AU(1), AU(2), AU(3), FL]);
  assert.deepEqual(nombres, ['AU 1', 'AU 2', 'AU 3']);
  assert.equal(r.diagnosticoApify!.ubicacionVerificada, true);
  assert.ok(bloque.avisos.some((a) => /varios lugares llamados «Melbourne»/.test(a) && /Australia/.test(a)));
  assert.ok(bloque.avisos.some((a) => /Se descartó 1 alojamiento/.test(a)));
});

test('Singapur: se comprueba la ubicación (antes entraba un hotel de Indonesia)', async () => {
  const { r, nombres } = await hoteles('Singapur, Singapur', [hotel('SG', 1.29, 103.85, 'SG'), hotel('Batam', 1.13, 104.05, 'ID')]);
  assert.deepEqual(nombres, ['SG']);
  assert.equal(r.diagnosticoApify!.ubicacionVerificada, true);
});

test('ciudad que no está en el catálogo (Colmar): se muestra una sola zona, sin distancia inventada y avisando', async () => {
  const colmar = (i: number) => hotel(`Colmar ${i}`, 48.08 + i / 1000, 7.36, 'FR');
  const { r, bloque, nombres } = await hoteles('Colmar', [colmar(1), colmar(2), colmar(3), hotel('Lejos', 40, -3, 'ES')]);
  assert.deepEqual(nombres, ['Colmar 1', 'Colmar 2', 'Colmar 3']);
  assert.equal(r.diagnosticoApify!.ubicacionVerificada, false);
  assert.ok(r.hoteles.every((h) => h.distanciaCentroKm === null));
  assert.ok(bloque.avisos.some((a) => /No se ha podido comprobar la ubicación de Colmar/.test(a)));
  assert.equal((await hoteles('Colmar', [colmar(1), hotel('Lejos', 40, -3, 'ES')])).r.codigoError, 'destino_no_verificado');
  assert.equal((await hoteles('Colmar', [hotel('Sin coordenadas', null, null, 'FR')])).r.codigoError, 'destino_no_verificado');
  assert.equal((await hoteles('Colmar', [])).r.estado, 'sin_resultados', 'que no haya hoteles no es un problema de ubicación');
});

/* ---------- Vuelos ---------- */

const P = { origen: 'Barcelona', destino: 'Bratislava', fechaIda: '2027-03-10', fechaVuelta: '2027-03-14', pasajeros: 2 };
const vuelo = (de: string, a: string, dia: string, price: number | null) => ({
  ...(price === null ? {} : { price }), currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 0, duration: '2 h 30 min', flight_number: 'XX 1',
  departure_airport: { id: de, name: de, time: `${dia} 10:00` }, arrival_airport: { id: a, name: a, time: `${dia} 12:30` },
});
async function vuelos(ida: any[], vuelta: any[]) {
  const buscar = (p: any) => buscarVuelosApify(p, { crearCliente: () => ({
    actor: () => ({ call: async (i: any) => ({ id: 'r', status: 'SUCCEEDED', defaultDatasetId: i.arrival_id === 'BCN' ? 'vuelta' : 'ida' }) }),
    dataset: (id: string) => ({ listItems: async () => ({ items: id === 'ida' ? ida : vuelta }) }),
  }) });
  return buscarVuelosConEstado(P, { buscar });
}
const IDA = P.fechaIda, VUELTA = P.fechaVuelta;
const VIENA = { ida: vuelo('BCN', 'VIE', IDA, 90), vuelta: vuelo('VIE', 'BCN', VUELTA, 80) };

test('ida a Bratislava sin vuelta desde allí: con un viaje completo por Viena, ya no desaparece en silencio', async () => {
  const r = await vuelos([vuelo('BCN', 'BTS', IDA, 60), VIENA.ida], [VIENA.vuelta]);
  assert.equal(r.estado, 'ok');
  assert.equal(r.vuelos.length, 1);
  assert.ok(r.avisos.some((a) => /1 vuelo de ida a .*\(BTS\), desde 60 EUR/.test(a) && /2027-03-14/.test(a)), r.avisos.join('\n'));
  const alReves = await vuelos([VIENA.ida], [vuelo('BTS', 'BCN', VUELTA, 70), VIENA.vuelta]);
  assert.ok(alReves.avisos.some((a) => /1 vuelo de vuelta desde .*\(BTS\)/.test(a) && /2027-03-10/.test(a)));
  const completo = await vuelos([vuelo('BCN', 'BTS', IDA, 60)], [vuelo('BTS', 'BCN', VUELTA, 60)]);
  assert.ok(!completo.avisos.some((a) => /También hay/.test(a)), 'sin tramos sueltos no hay aviso');
});

test('vuelos sin precio: se cuentan una vez y se avisa; si todos vienen así, es «sin resultados», no un fallo', async () => {
  const conEscala = { total_duration: 300, layovers: [{ duration: 60 }], flights: [vuelo('BCN', 'FRA', IDA, null), vuelo('FRA', 'BTS', IDA, null)] };
  const r = await vuelos([vuelo('BCN', 'BTS', IDA, null), conEscala, VIENA.ida], [VIENA.vuelta]);
  assert.equal(r.estado, 'ok');
  assert.ok(r.avisos.some((a) => /sin precio publicado \(2 de ida\)/.test(a)), r.avisos.join('\n'));
  const nada = await vuelos([{ search: {}, best_flights: [vuelo('BCN', 'BTS', IDA, null)] }], []);
  assert.equal(nada.estado, 'sin_resultados');
  assert.ok(nada.avisos.some((a) => /1 de ida/.test(a)));
});

test('se descartan los vuelos que salen de otro origen o en otra fecha, y se avisa', async () => {
  const r = await vuelos([vuelo('GRO', 'BTS', IDA, 20), vuelo('BCN', 'BTS', '2027-03-11', 30), vuelo('BCN', 'BTS', IDA, 60)], [vuelo('BTS', 'GRO', VUELTA, 20), vuelo('BTS', 'BCN', VUELTA, 60)]);
  assert.equal(r.vuelos.length, 1);
  assert.equal(r.vuelos[0].precioTotal, 120);
  assert.ok(r.avisos.some((a) => /Se omitieron 2 vuelos.*aeropuerto distinto/.test(a)));
  assert.ok(r.avisos.some((a) => /1 vuelo del proveedor con una fecha de salida distinta/.test(a)));
});
