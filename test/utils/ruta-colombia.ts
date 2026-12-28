// Resultados SIMULADOS (proveedores falsos) de un viaje multidestino por Colombia con la forma real del contrato /api/chat.
// Sirve a los tests del frontend: nada de OpenAI ni Apify.
import { readFileSync } from 'node:fs';
import { buscarRecursosMultidestino, type RutaGuardada } from '../../src/services/recursos-multidestino.ts';
import { conColectorResultados, type ResultadosChat } from '../../src/services/resultados-estructurados.ts';
import { buscarVuelosConEstado } from '../../src/services/vuelos.ts';

const COLOMBIA = JSON.parse(readFileSync(new URL('../fixtures/hoteles-apify-colombia.json', import.meta.url), 'utf8')) as any[];
export const RUTA: RutaGuardada = {
  pais: 'Colombia', duracionDias: 13,
  ruta: [
    { orden: 1, ciudad: 'Bogotá', dias: 3, diaInicio: 1, diaFin: 3 },
    { orden: 2, ciudad: 'Medellín', dias: 3, diaInicio: 4, diaFin: 6 },
    { orden: 3, ciudad: 'Cartagena', dias: 4, diaInicio: 7, diaFin: 10 },
    { orden: 4, ciudad: 'Eje Cafetero', dias: 3, diaInicio: 11, diaFin: 13 },
  ],
};
export const PEDIDO = { rutaId: 'r-col', ruta: RUTA, fechaIda: '2027-03-10', fechaVuelta: '2027-03-23', adultos: 2, tipos: [] as string[] };

export function clienteHoteles() {
  const llamadas: any[] = [];
  // Un dataset por ejecución (como Apify): con búsquedas simultáneas cada ciudad lee SUS filas, no las de la última que llamó.
  const datasets = new Map<string, any[]>();
  const c = {
    actor: () => ({ call: async (input: any) => {
      llamadas.push(input);
      const q = String(input.searchQueries[0]).toLowerCase();
      const clave = q.includes('bogot') ? 'bogot' : q.includes('medell') ? 'medell' : q.includes('cartagena') ? 'cartagena' : 'salento';
      const consultada = String(input.searchQueries[0]).split(',')[0]!.trim();
      // Cada ciudad recibe SUS filas, con las fechas de SU tramo; el nombre lleva la ciudad para distinguirlas en las pruebas.
      const ciudad = clave === 'bogot' ? 'Bogotá' : clave === 'medell' ? 'Medellín' : clave === 'cartagena' ? 'Cartagena' : (q.includes('eje cafetero') ? 'Eje Cafetero' : consultada);
      const filas = COLOMBIA.filter((f) => String(f.searchQuery).toLowerCase().includes(clave))
        .map((f, i) => {
          const noches = Math.round((Date.parse(input.checkOutDate) - Date.parse(input.checkInDate)) / 86_400_000);
          const noche = 100 + i * 7; // precios simulados, distintos por hotel
          const oferta = (proveedor: string, n: number) => ({ provider: proveedor, nightlyPrice: n, totalStayPrice: n * noches, isOfficialSite: false, memberDeal: null, bookingUrl: `https://www.${proveedor.toLowerCase()}.test/${encodeURIComponent(ciudad)}/${i}` });
          return { ...f, name: `${ciudad} · ${f.name}`, checkInDate: input.checkInDate, checkOutDate: input.checkOutDate, nights: noches, bookingOptions: [oferta('Booking', noche), oferta('Expedia', noche + 3)] };
        });
      const idEjecucion = `h${llamadas.length}`;
      datasets.set(`d-${idEjecucion}`, filas);
      return { id: idEjecucion, status: 'SUCCEEDED', defaultDatasetId: `d-${idEjecucion}`, usageTotalUsd: 0.01 };
    } }),
    dataset: (id: string) => ({ listItems: async () => ({ items: datasets.get(id) ?? [] }) }),
    run: () => ({ abort: async () => {} }),
  };
  return { llamadas, deps: { apify: { crearCliente: () => c as any, token: 't', registrar: () => {}, env: {} } } };
}

export const civ = (title: string, city: string, price = 20) => ({ title, city, url: `https://www.civitatis.com/es/${encodeURIComponent(title.toLowerCase().replace(/\s+/g, '-'))}/`, platform: 'civitatis', price, currency: 'EUR' });
export const ACTIVIDADES_BASE = [
  civ('Monserrate y centro histórico', 'Bogotá', 30), civ('Museo del Oro', 'Bogotá', 12),
  civ('Comuna 13 con guía', 'Medellín', 25), civ('Tour de Guatapé', 'Medellín', 45),
  civ('Ciudad amurallada', 'Cartagena de Indias', 22), civ('Islas del Rosario', 'Cartagena de Indias', 60),
  civ('Finca cafetera y cata', 'Eje Cafetero', 28),
];

/** Búsqueda inicial: vuelos abiertos Madrid → Bogotá … Eje Cafetero → Madrid + hoteles y actividades de los cuatro tramos. */
export async function respuestaInicial(): Promise<ResultadosChat> {
  const h = clienteHoteles();
  const r = await conColectorResultados(async () => {
    await buscarVuelosConEstado(
      { origen: 'Madrid', destino: 'Bogotá', destinoRegreso: 'Eje Cafetero', fechaIda: '2027-03-10', fechaVuelta: '2027-03-23', pasajeros: 2 },
      { buscar: async (p: any) => [{ price: 400, currency: 'EUR', airlines: 'Aerolínea Ficticia', stops: 1, duration: '10 h 0 min', flight_number: 'XX 1', departure_airport: p.origen, arrival_airport: p.destino, departs: `${p.fechaIda} 08:00`, arrives: `${p.fechaIda} 18:00` }] },
    );
    await buscarRecursosMultidestino(PEDIDO, { buscarActividades: async () => ({ items: ACTIVIDADES_BASE, status: 'SUCCEEDED', runId: 'run-1', completa: true }), hoteles: h.deps });
  });
  return r.resultados;
}

/** Seguimiento «Añade actividades en Cartagena»: solo ese tramo, con actividades distintas. */
export async function respuestaActividadesCartagena(): Promise<ResultadosChat> {
  const r = await conColectorResultados(() => buscarRecursosMultidestino(
    { ...PEDIDO, soloCiudades: ['Cartagena'], incluir: ['actividades'] },
    { buscarActividades: async () => ({ items: [civ('Castillo de San Felipe', 'Cartagena de Indias', 15), civ('Getsemaní a pie', 'Cartagena de Indias', 0)], status: 'SUCCEEDED', runId: 'run-2', completa: true }) },
  ));
  return r.resultados;
}

/** Otra ruta (otro rutaId y otro país) con proveedores simulados: sirve para probar el cambio de ruta. */
export const RUTA_ITALIA: RutaGuardada = {
  pais: 'Italia', duracionDias: 9,
  ruta: [{ orden: 1, ciudad: 'Roma', dias: 3 }, { orden: 2, ciudad: 'Florencia', dias: 3 }, { orden: 3, ciudad: 'Venecia', dias: 3 }],
};
export async function respuestaItalia(): Promise<ResultadosChat> {
  const r = await conColectorResultados(() => buscarRecursosMultidestino(
    { rutaId: 'r-ita', ruta: RUTA_ITALIA, fechaIda: '2027-05-01', fechaVuelta: '2027-05-10', adultos: 2, tipos: [], incluir: ['actividades'] },
    { buscarActividades: async () => ({ items: [civ('Coliseo y Foro', 'Roma', 30), civ('Galería Uffizi', 'Florencia', 25), civ('Góndola', 'Venecia', 35)], status: 'SUCCEEDED', runId: 'run-ita', completa: true }) },
  ));
  // Hoteles: bloques de la ruta anterior reetiquetados para Italia (ids propios), porque el proveedor falso solo trae filas de Colombia.
  const base = (await respuestaInicial()).hoteles.slice(0, 3);
  const hoteles = base.map((b, i) => {
    const ciudad = RUTA_ITALIA.ruta[i]!.ciudad;
    const txt = JSON.stringify(b).replace(/Bogotá|Medellín|Cartagena/g, ciudad).replace(/"(ho-|of-)([^"]+)"/g, '"$1ita$2"').replace(/r-col/g, 'r-ita');
    return JSON.parse(txt);
  });
  return { ...r.resultados, hoteles };
}
