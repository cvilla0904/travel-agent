// Verificación de la ubicación de las actividades de Civitatis en destinos de TODOS los continentes (sin reglas de ningún país):
// registros SIN ciudad ni coordenadas (caso Cartagena: «6 resultados, 6 descartados»), excursiones, viajes DESDE otra ciudad y
// actividades de otra ciudad. Datos simulados con la FORMA de Civitatis (URL /es/<ciudad>/<actividad>/): no son respuestas reales.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluarUbicacionActividad, filtrarActividadesDeCiudad, ciudadDeUrlCivitatis, distanciaKm } from '../src/services/actividades-ciudad.ts';
import { datosCiudad } from '../src/services/ciudades.ts';

const civ = (hub: string, slug: string, title: string, extra: Record<string, unknown> = {}) => ({ title, url: `https://www.civitatis.com/es/${hub}/${slug}/`, ...extra });

// [destino escrito por el viajero, página de la ciudad en Civitatis, otra ciudad ajena (página), país]
const MATRIZ: Array<[string, string, string, string]> = [
  ['Cartagena', 'cartagena-de-indias', 'barranquilla', 'Colombia · Sudamérica'],
  ['Bogotá', 'bogota', 'medellin', 'Colombia · Sudamérica'],
  ['Lima', 'lima', 'cuzco', 'Perú · Sudamérica'],
  ['Tokyo', 'tokio', 'kioto', 'Japón · Asia'],
  ['Bangkok', 'bangkok', 'singapur', 'Tailandia · Asia'],
  ['Sydney', 'sidney', 'melbourne', 'Australia · Oceanía'],
  ['Cape Town', 'ciudad-del-cabo', 'johannesburgo', 'Sudáfrica · África'],
  ['Marrakech', 'marrakech', 'fez', 'Marruecos · África'],
  ['New York', 'nueva-york', 'washington', 'EE. UU. · Norteamérica'],
  ['Istanbul', 'estambul', 'atenas', 'Turquía · Eurasia'],
  ['Reykjavik', 'reikiavik', 'dublin', 'Islandia · Europa'],
  ['Rome', 'roma', 'florencia', 'Italia · Europa'],
];

for (const [destino, hub, ajena, region] of MATRIZ) {
  test(`${destino} (${region}): sin ciudad ni coordenadas se verifica por la página de la ciudad; lo de otra ciudad no entra`, () => {
    const registros = [
      civ(hub, 'tour-a', 'Tour completo'), civ(hub, 'tour-b', 'Visita guiada'), civ(hub, 'tour-c', 'Cena con espectáculo'),
      civ(ajena, 'tour-x', `Excursión a ${destino} desde otra ciudad`), // viaje DESDE otra ciudad que nombra el destino
      civ(ajena, 'tour-y', 'Tour de otra ciudad'),
    ];
    const { validas, diagnostico } = filtrarActividadesDeCiudad(registros, destino);
    assert.deepEqual(validas.map((a) => a.url.split('/')[5]).sort(), ['tour-a', 'tour-b', 'tour-c']);
    assert.ok(validas.every((a) => a._ubicacion?.verificacion === 'url'));
    assert.equal(diagnostico.descartadasPorCiudad, 2);
  });
}

test('Cartagena: los seis resultados sin ciudad ni coordenadas de la Preview ya no se descartan en bloque', () => {
  const seis = ['tour-cartagena-completo', 'free-tour-cartagena-indias', 'excursion-islas-del-rosario', 'excursion-santa-marta', 'excursion-privada-cartagena-de-indias', 'tour-gastronomico'].map((s) => civ('cartagena-de-indias', s, s.replace(/-/g, ' ')));
  const { validas, diagnostico } = filtrarActividadesDeCiudad(seis, 'Cartagena');
  assert.equal(validas.length, 6);
  assert.equal(diagnostico.descartadasPorCiudad, 0);
});

test('con coordenadas MANDAN las coordenadas: una actividad de la página de la ciudad pero a miles de km se descarta', () => {
  const lejos = civ('cartagena-de-indias', 'raro', 'Tour', { latitude: 40.4, longitude: -3.7 }); // Madrid
  const r = evaluarUbicacionActividad(lejos, 'Cartagena');
  assert.equal(r.ok, false);
});

test('homónimos: «Cartagena» de España y de Colombia no se mezclan por la página de la ciudad', () => {
  const colombia = civ('cartagena-de-indias', 'tour', 'Tour');
  const espana = civ('cartagena', 'tour', 'Tour');
  assert.equal(evaluarUbicacionActividad(colombia, 'Cartagena de Indias').ok, true);
  // Sin más datos, «Cartagena» sin país elige el destino preferido (Colombia): la página de España no se asigna a Colombia.
  assert.equal(evaluarUbicacionActividad(espana, 'Cartagena de Indias').ok, false);
  // Para Cartagena (Murcia) «cartagena» es su nombre principal: la página /es/cartagena/ de Civitatis es la suya.
  assert.equal(evaluarUbicacionActividad(espana, 'Cartagena, Murcia').ok, true);
  assert.equal(evaluarUbicacionActividad(colombia, 'Cartagena, Murcia').ok, false);
  assert.equal(evaluarUbicacionActividad({ ...espana, city: 'Cartagena', latitude: 37.6, longitude: -0.98 }, 'Cartagena, Murcia').ok, true, 'con coordenadas de Murcia sí');
});

test('excursión urbana vs excursión a otro municipio: la etiqueta de la ciudad + coordenadas ≤150 km se acepta; más lejos, no', () => {
  const bogota = datosCiudad('Bogotá')!;
  const zipaquira = { title: 'Villa de Leyva', url: 'https://www.civitatis.com/es/bogota/villa-de-leyva/', city: 'Bogotá', latitude: 5.634, longitude: -73.525 }; // Villa de Leyva
  const lejos = { title: 'Eje Cafetero', url: 'https://www.civitatis.com/es/bogota/eje/', city: 'Bogotá', latitude: 4.5, longitude: -75.7 };
  const km = distanciaKm({ lat: 5.634, lng: -73.525 }, bogota); assert.ok(km > 60 && km < 150, `distancia ${km}`);
  assert.equal(evaluarUbicacionActividad(zipaquira, 'Bogotá').verificacion, 'excursion');
  assert.equal(evaluarUbicacionActividad(lejos, 'Bogotá').ok, false);
});

test('ciudadDeUrlCivitatis: idiomas, parámetros y URLs que no son de Civitatis', () => {
  assert.equal(ciudadDeUrlCivitatis('https://www.civitatis.com/es/cartagena-de-indias/tour/?aid=127'), 'cartagena de indias');
  assert.equal(ciudadDeUrlCivitatis('https://civitatis.com/en/cartagena-de-indias/guided-tour'), 'cartagena de indias');
  assert.equal(ciudadDeUrlCivitatis('https://www.civitatis.com/mx/barranquilla/excursion-cartagena-indias/'), 'barranquilla');
  assert.equal(ciudadDeUrlCivitatis('https://www.otro.com/es/lima/tour/'), null);
  assert.equal(ciudadDeUrlCivitatis('no es una url'), null);
  assert.equal(ciudadDeUrlCivitatis('https://www.civitatis.com/es/lima/'), null);
});

test('regresión Preview 10/12: la actividad de Cartagena (España) NO se acepta para Cartagena de Indias', () => {
  const muralla = 'https://www.civitatis.com/es/cartagena/entrada-muralla-museo-foro-teatro-romano/';
  for (const destino of ['Cartagena de Indias, Colombia', 'Cartagena de Indias']) {
    // Etiqueta «Cartagena» sin coordenadas (lo que devuelve el proveedor): nombre genérico, la URL es de la ciudad de España.
    const a = evaluarUbicacionActividad({ title: 'Entrada Muralla, Museo del Foro y Teatro Romano', url: muralla, city: 'Cartagena' }, destino);
    assert.deepEqual([a.ok, a.motivo], [false, 'nombre_ambiguo_sin_verificar']);
    // Sin etiqueta ni coordenadas ni mención.
    assert.equal(evaluarUbicacionActividad({ title: 'Entrada Muralla', url: muralla }, destino).ok, false);
    // Con coordenadas de Murcia, también fuera.
    assert.equal(evaluarUbicacionActividad({ title: 'x', url: muralla, city: 'Cartagena', latitude: 37.6, longitude: -0.98 }, destino).ok, false);
    // La de Cartagena de Indias sí, con etiqueta genérica «Cartagena» si su página de ciudad es la de Indias.
    const indias = 'https://www.civitatis.com/es/cartagena-de-indias/tour-ciudad-amurallada/';
    assert.deepEqual(evaluarUbicacionActividad({ title: 'Tour', url: indias, city: 'Cartagena' }, destino).verificacion, 'url');
    assert.equal(evaluarUbicacionActividad({ title: 'Tour', url: indias, city: 'Cartagena', latitude: 10.42, longitude: -75.55 }, destino).ok, true);
  }
  // Y al revés: la de Indias no entra en Cartagena (España), aunque su etiqueta sea «Cartagena».
  const indias = 'https://www.civitatis.com/es/cartagena-de-indias/tour-ciudad-amurallada/';
  assert.equal(evaluarUbicacionActividad({ title: 'Tour', url: indias, city: 'Cartagena' }, 'Cartagena, España').ok, false);
  assert.equal(evaluarUbicacionActividad({ title: 'Entrada Muralla', url: muralla, city: 'Cartagena' }, 'Cartagena, España').ok, true);
});

test('regresión Preview 10/12: filtro completo con resultados mezclados de las dos Cartagenas', () => {
  const lote = [
    { title: 'Muralla y Teatro Romano', url: 'https://www.civitatis.com/es/cartagena/muralla/', city: 'Cartagena' },
    { title: 'Tour por la Ciudad Amurallada', url: 'https://www.civitatis.com/es/cartagena-de-indias/tour-amurallada/', city: 'Cartagena' },
    { title: 'Islas del Rosario', url: 'https://www.civitatis.com/es/cartagena-de-indias/islas-rosario/' },
  ];
  const { validas, diagnostico } = filtrarActividadesDeCiudad(lote, 'Cartagena de Indias, Colombia');
  assert.deepEqual(validas.map((v) => v.title), ['Tour por la Ciudad Amurallada', 'Islas del Rosario']);
  assert.deepEqual(diagnostico.descartesPorMotivo, { nombre_ambiguo_sin_verificar: 1 });
});
