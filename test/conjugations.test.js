import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  conjugate, conjugatePronominal, resolveForm, identifyForm,
  fullTable, extractStem,
} from '../js/conjugations/engine.js';

// ------------------------------------------------------------- regular

test('hablar conjugates regularly across tenses', () => {
  const c = conjugate('hablar');
  assert.deepEqual(c.pres, ['hablo', 'hablas', 'habla', 'hablamos', 'habláis', 'hablan']);
  assert.deepEqual(c.pret, ['hablé', 'hablaste', 'habló', 'hablamos', 'hablasteis', 'hablaron']);
  assert.deepEqual(c.imp, ['hablaba', 'hablabas', 'hablaba', 'hablábamos', 'hablabais', 'hablaban']);
  assert.deepEqual(c.fut, ['hablaré', 'hablarás', 'hablará', 'hablaremos', 'hablaréis', 'hablarán']);
  assert.deepEqual(c.presSub, ['hable', 'hables', 'hable', 'hablemos', 'habléis', 'hablen']);
  assert.equal(c.ger, 'hablando');
  assert.deepEqual(c.part, ['hablado']);
});

test('comer and vivir conjugate regularly', () => {
  const co = conjugate('comer');
  assert.deepEqual(co.pres, ['como', 'comes', 'come', 'comemos', 'coméis', 'comen']);
  const vi = conjugate('vivir');
  assert.deepEqual(vi.pres, ['vivo', 'vives', 'vive', 'vivimos', 'vivís', 'viven']);
  assert.deepEqual(vi.presSub, ['viva', 'vivas', 'viva', 'vivamos', 'viváis', 'vivan']);
});

// ------------------------------------------------------------ irregular

test('ser: irregular forms win over rules', () => {
  const c = conjugate('ser');
  assert.deepEqual(c.pres, ['soy', 'eres', 'es', 'somos', 'sois', 'son']);
  assert.deepEqual(c.pret, ['fui', 'fuiste', 'fue', 'fuimos', 'fuisteis', 'fueron']);
  assert.deepEqual(c.imp, ['era', 'eras', 'era', 'éramos', 'erais', 'eran']);
  assert.deepEqual(c.part, ['sido']);
});

test('ir: irregular present and subjunctive', () => {
  const c = conjugate('ir');
  assert.deepEqual(c.pres, ['voy', 'vas', 'va', 'vamos', 'vais', 'van']);
  assert.deepEqual(c.presSub, ['vaya', 'vayas', 'vaya', 'vayamos', 'vayáis', 'vayan']);
  assert.equal(c.ger, 'yendo');
});

test('haber: irregular across tenses', () => {
  const c = conjugate('haber');
  assert.deepEqual(c.pres, ['he', 'has', 'ha', 'hemos', 'habéis', 'han']);
  assert.deepEqual(c.pret, ['hube', 'hubiste', 'hubo', 'hubimos', 'hubisteis', 'hubieron']);
  assert.deepEqual(c.impSubRa, ['hubiera', 'hubieras', 'hubiera', 'hubiéramos', 'hubierais', 'hubieran']);
});

test('tener: stem change + go + irregular pretérito', () => {
  const c = conjugate('tener');
  assert.equal(c.pres[0], 'tengo');
  assert.equal(c.pres[1], 'tienes'); // e:ie
  assert.equal(c.pres[3], 'tenemos'); // no diphthong in 1pl
  assert.deepEqual(c.pret, ['tuve', 'tuviste', 'tuvo', 'tuvimos', 'tuvisteis', 'tuvieron']);
  assert.equal(c.fut[0], 'tendré');
});

test('poder: o:ue stem change and irregular pretérito', () => {
  const c = conjugate('poder');
  assert.equal(c.pres[0], 'puedo');
  assert.equal(c.pres[5], 'pueden');
  assert.equal(c.pres[3], 'podemos');
  assert.deepEqual(c.pret, ['pude', 'pudiste', 'pudo', 'pudimos', 'pudisteis', 'pudieron']);
});

test('dormir: o:ue present + o:u in pretérito', () => {
  const c = conjugate('dormir');
  assert.equal(c.pres[0], 'duermo');
  assert.equal(c.pret[2], 'durmió');
  assert.equal(c.pret[5], 'durmieron');
});

test('pedir: e:i stem change including pretérito', () => {
  const c = conjugate('pedir');
  assert.equal(c.pres[0], 'pido');
  assert.equal(c.pres[3], 'pedimos');
  assert.equal(c.pret[2], 'pidió');
});

test('conocer: zco pattern in present and subjunctive', () => {
  const c = conjugate('conocer');
  assert.equal(c.pres[0], 'conozco');
  assert.equal(c.presSub[0], 'conozca');
  assert.equal(c.pres[3], 'conocemos');
});

test('oír: y-insertion', () => {
  const c = conjugate('oír');
  assert.equal(c.pres[0], 'oigo');
  assert.equal(c.pres[3], 'oímos');
  assert.equal(c.ger, 'oyendo');
});

// ----------------------------------------------------------- pronominal

test('irse conjugates with enclitic pronouns', () => {
  const c = conjugatePronominal('irse');
  assert.equal(c.pres[0], 'me voy');
  assert.equal(c.pres[1], 'te vas');
  assert.equal(c.impv[0], 'vete');
  assert.equal(c.pret[0], 'me fui');
});

// ----------------------------------------------------- form → lemma

test('resolveForm maps surface forms to lemma + tense + person', () => {
  assert.deepEqual(resolveForm('hubieron')[0], { lemma: 'haber', tense: 'pret', person: '3pl' });
  assert.deepEqual(resolveForm('habló')[0], { lemma: 'hablar', tense: 'pret', person: '3sg' });
  assert.deepEqual(resolveForm('somos')[0], { lemma: 'ser', tense: 'pres', person: '1pl' });
  assert.deepEqual(resolveForm('fueron')[0], { lemma: 'ser', tense: 'pret', person: '3pl' });
  assert.deepEqual(resolveForm('vete')[0], { lemma: 'ir', tense: 'impv', person: '2sg' });
});

test('resolveForm handles enclitic pronouns', () => {
  const hits = resolveForm('dímelo');
  assert.ok(hits.length);
  assert.equal(hits[0].lemma, 'decir');
});

test('identifyForm labels tense and person', () => {
  const id = identifyForm('hubieron');
  assert.equal(id.lemma, 'haber');
  assert.equal(id.tenseLabel, 'pretérito perfecto simple');
  assert.equal(id.person, '3pl');
});

test('identifyForm returns null for non-verbs', () => {
  assert.equal(identifyForm('casa'), null);
  assert.equal(identifyForm('mesa'), null);
});

// ----------------------------------------------------------- full table

test('fullTable groups by mood with compound and non-finite rows', () => {
  const t = fullTable('hablar', 'habló');
  const names = t.groups.map((g) => g.name);
  assert.ok(names.includes('Indicativo'));
  assert.ok(names.includes('Subjuntivo'));
  assert.ok(names.includes('Imperativo'));
  assert.ok(names.includes('Compuesto'));
  assert.ok(names.includes('Formas no personales'));

  const indicativo = t.groups.find((g) => g.name === 'Indicativo');
  const pres = indicativo.rows.find((r) => r.label === 'presente');
  assert.deepEqual(pres.forms, ['hablo', 'hablas', 'habla', 'hablamos', 'habláis', 'hablan']);

  // clicked form's row highlighted
  const pret = indicativo.rows.find((r) => r.label === 'pretérito perfecto simple');
  assert.equal(pret.highlight, true);
  const presRow = indicativo.rows.find((r) => r.label === 'presente');
  assert.equal(presRow.highlight, false);

  // compound row composed from haber + participle
  const comp = t.groups.find((g) => g.name === 'Compuesto');
  const perfecto = comp.rows.find((r) => r.label === 'pretérito perfecto');
  assert.deepEqual(perfecto.forms, ['he hablado', 'has hablado', 'ha hablado', 'hemos hablado', 'habéis hablado', 'han hablado']);
});

test('fullTable for haber highlights hubieron in pretérito', () => {
  const t = fullTable('haber', 'hubieron');
  const ind = t.groups.find((g) => g.name === 'Indicativo');
  const pret = ind.rows.find((r) => r.label === 'pretérito perfecto simple');
  assert.equal(pret.highlight, true);
  assert.equal(t.stem, 'hab');
  assert.equal(t.ending, 'er');
});

test('fullTable returns null for non-verbs', () => {
  assert.equal(fullTable('casa', 'casa'), null);
});

// -------------------------------------------------------- stem extraction

test('extractStem splits lemma into stem + ending exactly', () => {
  assert.deepEqual(extractStem('hablar'), { stem: 'habl', suffix: 'ar', pronominal: false });
  assert.deepEqual(extractStem('comer'), { stem: 'com', suffix: 'er', pronominal: false });
  assert.deepEqual(extractStem('vivir'), { stem: 'viv', suffix: 'ir', pronominal: false });
  assert.deepEqual(extractStem('irse'), { stem: '', suffix: 'ir', pronominal: true });
  assert.deepEqual(extractStem('haber'), { stem: 'hab', suffix: 'er', pronominal: false });
});
