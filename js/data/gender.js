/**
 * Bundled lemma → grammatical gender lexicon for Spanish nouns.
 * Values: 'f' (feminine) | 'm' (masculine). Only two-valued Spanish noun
 * gender is represented — everything else simply has no entry and renders
 * in default ink.
 *
 * Seed list: high-frequency nouns hand-curated for correctness. Regenerate
 * (or extend) from es-Wiktionary headword templates at build time — the
 * source content is CC BY-SA licensed (see THIRD_PARTY_LICENSES.md).
 */

const SEED = {
  // — feminine nouns —
  casa: 'f', cosa: 'f', vida: 'f', hora: 'f', mano: 'f', ciudad: 'f',
  mujer: 'f', gente: 'f', parte: 'f', noche: 'f', luz: 'f', voz: 'f',
  ley: 'f', piel: 'f', cruz: 'f', paz: 'f', vez: 'f', fase: 'f',
  clase: 'f', frase: 'f', base: 'f', serie: 'f', suerte: 'f', muerte: 'f',
  puerta: 'f', mesa: 'f', silla: 'f', ventana: 'f', calle: 'f',
  plaza: 'f', escuela: 'f', tienda: 'f', pregunta: 'f', respuesta: 'f',
  palabra: 'f', obra: 'f', página: 'f', carta: 'f', novela: 'f',
  historia: 'f', música: 'f', foto: 'f', playa: 'f', montaña: 'f',
  tierra: 'f', sangre: 'f', carne: 'f', cabeza: 'f', boca: 'f',
  cara: 'f', nariz: 'f', pierna: 'f', rodilla: 'f', espalda: 'f',
  camisa: 'f', falda: 'f', bufanda: 'f', llave: 'f', pared: 'f',
  flor: 'f', leche: 'f', sal: 'f', miel: 'f', luna: 'f', estrella: 'f',
  sombra: 'f', nieve: 'f', lluvia: 'f', guerra: 'f', batalla: 'f',
  cama: 'f', cocina: 'f', mochila: 'f', bolsa: 'f', caja: 'f',
  taza: 'f', botella: 'f', copa: 'f', sopa: 'f', tortilla: 'f',
  manzana: 'f', naranja: 'f', fresa: 'f', banana: 'f', lima: 'f',
  uva: 'f', pera: 'f', sandía: 'f', cereza: 'f', cebolla: 'f',
  patata: 'f', lechuga: 'f', zanahoria: 'f', sartén: 'f', arma: 'f',

  // — masculine nouns —
  libro: 'm', hombre: 'm', mundo: 'm', tiempo: 'm', día: 'm', año: 'm',
  mes: 'm', momento: 'm', rato: 'm', camino: 'm', carro: 'm', coche: 'm',
  tren: 'm', avión: 'm', barco: 'm', puerto: 'm', trabajo: 'm',
  empleo: 'm', negocio: 'm', dinero: 'm', precio: 'm', mercado: 'm',
  banco: 'm', correo: 'm', papel: 'm', cuaderno: 'm', lápiz: 'm',
  bolígrafo: 'm', periódico: 'm', diario: 'm', cuento: 'm', poema: 'm',
  verso: 'm', teatro: 'm', cine: 'm', museo: 'm', país: 'm', estado: 'm',
  gobierno: 'm', pueblo: 'm', barrio: 'm', campo: 'm', bosque: 'm',
  jardín: 'm', árbol: 'm', río: 'm', mar: 'm', viento: 'm', sol: 'm',
  cielo: 'm', fuego: 'm', queso: 'm', pan: 'm', vino: 'm', café: 'm',
  té: 'm', azúcar: 'm', pescado: 'm', pollo: 'm', cerdo: 'm', jamón: 'm',
  huevo: 'm', tomate: 'm', plátano: 'm', limón: 'm', ajo: 'm', arroz: 'm',
  plato: 'm', vaso: 'm', cuchillo: 'm', tenedor: 'm', zapato: 'm',
  pantalón: 'm', sombrero: 'm', abrigo: 'm', suéter: 'm', cinturón: 'm',
  reloj: 'm', ojo: 'm', dedo: 'm', brazo: 'm', codo: 'm', cuello: 'm',
  pecho: 'm', hombro: 'm', estómago: 'm', corazón: 'm', cerebro: 'm',
  hueso: 'm', pelo: 'm', bigote: 'm', pie: 'm', talón: 'm', hijo: 'm',
  padre: 'm', tío: 'm', abuelo: 'm', hermano: 'm', amigo: 'm', niño: 'm',
  chico: 'm', muchacho: 'm', señor: 'm', perro: 'm', gato: 'm',
  caballo: 'm', pájaro: 'm', pez: 'm', ratón: 'm', oso: 'm', toro: 'm',
  cuadro: 'm', dibujo: 'm', retrato: 'm', mapa: 'm', idioma: 'm',
  problema: 'm', sistema: 'm', programa: 'm', tema: 'm', clima: 'm',
  sofá: 'm', sillón: 'm', cuarto: 'm', baño: 'm', garaje: 'm',
  salón: 'm', comedor: 'm', piso: 'm', techo: 'm', suelo: 'm', muro: 'm',
  escalón: 'm', vestido: 'm', amanecer: 'm', atardecer: 'm',
};

/** @param {string} lemma @returns {'f'|'m'|null} */
export function genderOf(lemma) {
  if (!lemma) return null;
  return SEED[String(lemma).toLowerCase()] ?? null;
}
