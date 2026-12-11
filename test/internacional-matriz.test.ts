// Matriz internacional: la resolución de destinos, aeropuertos y consultas de actividades NO depende de ningún país concreto.
// Casos de los 6 continentes: ciudades con varios aeropuertos, ciudades sin aeropuerto propio, homónimos, nombres en otros idiomas
// y con acentos. Usa el catálogo geográfico REAL del repositorio (sin red). Lo que NO cubre se documenta en los tests «LÍMITE».
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolverAeropuertoVuelo, aeropuertoDeDestinoSeleccionado } from '../src/services/aeropuertos-vuelos.ts';
import { planAeropuertos, codigosDelPlan } from '../src/services/aeropuertos-cercanos.ts';
import { consultasActividadesParaDestino } from '../src/services/actividades-ciudad.ts';
import { variantesCiudad } from '../src/services/ciudades.ts';
import { ErrorVuelos } from '../src/services/apify-flights.ts';

const aeropuertos = (texto: string) => { const ap = resolverAeropuertoVuelo(texto, 'destino'); return { principal: ap.iata, todos: codigosDelPlan(planAeropuertos(ap, texto)), alcance: ap.alcance }; };

// [continente, escrito por el viajero, aeropuerto principal esperado, aeropuertos que debe incluir el plan]
const CIUDADES: Array<[string, string, string, string[]]> = [
  ['Asia', 'Tokio', 'HND', ['HND']], ['Asia', 'Tokyo', 'HND', ['HND']], ['Asia', 'Osaka', 'KIX', ['KIX', 'ITM']], ['Asia', 'Bangkok', 'BKK', ['BKK', 'DMK']],
  ['Asia', 'Estambul', 'IST', ['IST', 'SAW']], ['Asia', 'Singapur', 'SIN', ['SIN']], ['Asia', 'Hanói', 'HAN', ['HAN']], ['Asia', 'Dubái', 'DXB', ['DXB']],
  ['Oceanía', 'Sídney', 'SYD', ['SYD']], ['Oceanía', 'Sydney', 'SYD', ['SYD']],
  ['África', 'Ciudad del Cabo', 'CPT', ['CPT']], ['África', 'Marrakech', 'RAK', ['RAK']], ['África', 'Nairobi', 'NBO', ['NBO']],
  ['Norteamérica', 'Nueva York', 'JFK', ['JFK', 'EWR', 'LGA']], ['Norteamérica', 'New York', 'JFK', ['JFK', 'EWR', 'LGA']],
  ['Sudamérica', 'São Paulo', 'GRU', ['GRU', 'CGH']], ['Sudamérica', 'Cuzco', 'CUZ', ['CUZ']], ['Sudamérica', 'Medellín', 'MDE', ['MDE']], ['Sudamérica', 'Cartagena', 'CTG', ['CTG']],
  ['Europa', 'Londres', 'LHR', ['LHR', 'LGW']], ['Europa', 'Milán', 'MXP', ['MXP', 'LIN', 'BGY']], ['Europa', 'Bratislava', 'BTS', ['BTS', 'VIE']], ['Europa', 'Danzig', 'GDN', ['GDN']], ['Europa', 'Reikiavik', 'KEF', ['KEF']],
];
for (const [continente, texto, principal, incluye] of CIUDADES) {
  test(`${continente} · «${texto}» → ${principal}; el plan incluye ${incluye.join(', ')}`, () => {
    const r = aeropuertos(texto);
    assert.equal(r.principal, principal);
    for (const a of incluye) assert.ok(r.todos.includes(a), `${texto}: faltan ${a} en ${r.todos.join(',')}`);
    assert.equal(r.todos[0], principal, 'el aeropuerto principal va primero (los alternativos siempre después)');
  });
}

test('homónimos: el país escrito decide (Cartagena CO/ES, Valencia ES/VE, Córdoba ES/AR); no se mezclan', () => {
  assert.equal(aeropuertos('Cartagena').principal, 'CTG');
  assert.equal(aeropuertos('Cartagena, España').principal, 'RMU');
  assert.equal(aeropuertos('Valencia').principal, 'VLC');
  assert.equal(aeropuertos('Valencia, Venezuela').principal, 'VLN');
  assert.equal(aeropuertos('Córdoba, España').principal, 'ODB');
  assert.equal(aeropuertos('Córdoba, Argentina').principal, 'COR');
  assert.equal(aeropuertos('Birmingham, Reino Unido').principal, 'BHX');
  assert.equal(aeropuertos('Birmingham, Estados Unidos').principal, 'BHM');
});

test('destino ELEGIDO en el autocompletado (id estable): el homónimo correcto, también cuando el texto es ambiguo', () => {
  assert.equal(aeropuertoDeDestinoSeleccionado({ nombre: 'Birmingham', id: 'gn:4049979', codigoPais: 'US', tipo: 'ciudad' })?.iata, 'BHM');
  assert.equal(aeropuertoDeDestinoSeleccionado({ nombre: 'Birmingham', id: 'gn:2655603', codigoPais: 'GB', tipo: 'ciudad' })?.iata, 'BHX');
});

test('ciudad SIN aeropuerto propio: se usa el más cercano y se explica (nunca se presenta como aeropuerto de la ciudad)', () => {
  const ap = resolverAeropuertoVuelo('Brujas', 'destino');
  assert.equal(ap.alcance, 'aeropuerto');
  assert.match(String(ap.aviso ?? ''), /no tiene aeropuerto propio/);
  const salento = resolverAeropuertoVuelo('Salento', 'destino');
  assert.equal(salento.iata, 'PEI');
});

test('LÍMITE DOCUMENTADO: «Birmingham, Alabama» (región, no país) no se resuelve por la región escrita: el catálogo solo trae códigos admin1 sin nombre', () => {
  // Con el autocompletado se envía el id (test anterior) y es correcto; con texto libre y región, gana el homónimo más poblado.
  assert.equal(aeropuertos('Birmingham, Alabama').principal, 'BHX');
});

test('LÍMITE DOCUMENTADO: localidades fuera del catálogo (3.534 ciudades) fallan con un mensaje explícito, no con un aeropuerto inventado', () => {
  for (const lugar of ['Hallstatt', 'Zermatt', 'Cinque Terre', 'Lucca']) {
    assert.throws(() => resolverAeropuertoVuelo(lugar, 'destino'), (e: unknown) => e instanceof ErrorVuelos && /código IATA/.test(e.message), lugar);
  }
});

test('actividades: la consulta al proveedor conserva el nombre escrito y añade el español/inglés de los destinos conocidos (sin reglas por país)', () => {
  for (const [escrito, espera] of [['Tokio', /tokio|tokyo/i], ['Sydney', /sydney|sidney/i], ['Estambul', /estambul|istanbul/i], ['Ciudad del Cabo', /ciudad del cabo|cape town/i], ['Nueva York', /nueva york|new york/i]] as Array<[string, RegExp]>) {
    const consultas = consultasActividadesParaDestino(escrito);
    assert.ok(consultas.length >= 1 && consultas.length <= 3, `${escrito}: ${consultas.join(' | ')}`);
    assert.ok(consultas.some((c) => espera.test(c)), `${escrito}: ${consultas.join(' | ')}`);
  }
});

test('variantes de nombre (acentos e idiomas): la misma ciudad se reconoce escrita de varias formas', () => {
  const mismas = (a: string, b: string) => assert.ok(variantesCiudad(a).some((v) => variantesCiudad(b).includes(v)), `${a} ≠ ${b}`);
  mismas('Tokio', 'Tokyo'); mismas('Nueva York', 'New York'); mismas('Ciudad del Cabo', 'Cape Town'); mismas('Sídney', 'Sydney');
  mismas('Cuzco', 'Cusco'); mismas('Danzig', 'Gdansk'); mismas('Estambul', 'Istanbul'); mismas('Milán', 'Milano'); mismas('Reikiavik', 'Reykjavik');
});
