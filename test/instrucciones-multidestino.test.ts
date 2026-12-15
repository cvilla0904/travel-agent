// Las instrucciones del Travel Manager y las herramientas de multidestino dicen lo que el comportamiento exige. El SDK de agentes
// no se ejecuta aquí (sin OpenAI): se comprueba el texto fuente de src/index.ts, que es lo que recibe el modelo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const fuente = fs.readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

test('multidestino: vuelos abiertos con el origen del usuario, sin llamar si coincide con la primera ciudad', () => {
  assert.match(fuente, /VUELOS EN UNA RUTA MULTIDESTINO/);
  assert.match(fuente, /VUELOS Y CIUDAD DE REGRESO[\s\S]*la decide la PERSONA/);
  assert.doesNotMatch(fuente, /destinoRegreso = última ciudad/, 'la última ciudad ya no se asume como regreso');
  assert.match(fuente, /Si el origen coincide con la primera ciudad[\s\S]{0,120}NO llames a flight_agent/);
  assert.match(fuente, /Eje Cafetero → Pereira/);
});

test('peticiones posteriores: hoteles de todos los destinos, actividades de una ciudad, vuelos, y la petición explícita prevalece sobre el formulario', () => {
  assert.match(fuente, /«Busca hoteles para los cuatro destinos»[\s\S]{0,160}incluir \["hoteles"\]/);
  assert.match(fuente, /«Añade actividades en Cartagena»[\s\S]{0,200}soloCiudades \["Cartagena"\]/);
  assert.match(fuente, /prevalece sobre la nota del formulario/);
  assert.match(fuente, /«Enséñame vuelos desde <origen>»[\s\S]{0,60}flight_agent/);
  assert.match(fuente, /Los resultados nuevos se SUMAN a los anteriores/);
});

test('cambios de selección desde el chat: herramienta propia (solo Travel Manager completo) que no afirma haber hecho el cambio', () => {
  assert.match(fuente, /name: 'actualizar_seleccion'/);
  assert.match(fuente, /actualizarSeleccion,\s*\n\s*calcularPresupuesto,/, 'registrada en el Travel Manager');
  assert.match(fuente, /no afirmes que está hecho/);
  // buscar_recursos_multidestino admite soloCiudades e incluir.
  assert.match(fuente, /soloCiudades: \{[\s\S]{0,200}type: 'array'/);
  assert.match(fuente, /incluir: \{[\s\S]{0,200}enum: \['hoteles', 'actividades'\]/);
});
