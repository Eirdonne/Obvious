import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestText, ingestPaged, joinPages, pageItemsToText } from '../js/import.js';

test('line-wrap within a paragraph is preserved as a hard break', () => {
  const paras = ingestText('Primera línea\ncontinúa aquí.\n\nSegundo párrafo.');
  assert.equal(paras.length, 2);
  assert.equal(paras[0], 'Primera línea\ncontinúa aquí.');
  assert.equal(paras[1], 'Segundo párrafo.');
});

test('hyphenated line-end merges the word across the break', () => {
  const paras = ingestText('un peque-\nño libro');
  assert.equal(paras[0], 'un pequeño libro');
});

test('blank-line gap still splits paragraphs', () => {
  const paras = ingestText('Uno.\n\nDos.\n\n\nTres.');
  assert.deepEqual(paras, ['Uno.', 'Dos.', 'Tres.']);
});

test('reflow fallback restores v1 behavior (all newlines joined)', () => {
  const paras = ingestText('Primera línea\ncontinúa aquí.', { reflow: true });
  assert.deepEqual(paras, ['Primera línea continúa aquí.']);
});

test('cross-page paragraph is joined when the sentence continues', () => {
  const page1 = 'Todo comenzó cuando el viejo molino';
  const page2 = 'dejó de girar una mañana de invierno.';
  const { paragraphs, pageOfPara } = ingestPaged(joinPages([page1, page2]));
  assert.equal(paragraphs.length, 1);
  assert.equal(paragraphs[0], 'Todo comenzó cuando el viejo molino\ndejó de girar una mañana de invierno.');
  assert.equal(pageOfPara[0], 1); // attributed to the page it starts on
});

test('cross-page hyphenated word is merged without the hyphen', () => {
  const page1 = 'un pequeño molino hola-';
  const page2 = 'mando sobre la colina.';
  const { paragraphs } = ingestPaged(joinPages([page1, page2]));
  assert.equal(paragraphs.length, 1);
  assert.ok(paragraphs[0].includes('holamando'));
});

test('paragraphs that end with terminal punctuation are not joined across pages', () => {
  const page1 = 'Fin del capítulo.';
  const page2 = 'nuevo pensamiento que empieza así.';
  const { paragraphs } = ingestPaged(joinPages([page1, page2]));
  assert.equal(paragraphs.length, 2);
});

test('pageOfPara attributes paragraphs to the right pages', () => {
  const raw = joinPages([
    'Página uno, párrafo uno.\n\nPágina uno, párrafo dos.',
    'Página dos, párrafo uno.',
  ]);
  const { paragraphs, pageOfPara } = ingestPaged(raw);
  assert.equal(paragraphs.length, 3);
  assert.deepEqual(pageOfPara, [1, 1, 2]);
});

test('pageItemsToText keeps EOL structure (unchanged v1 contract)', () => {
  const text = pageItemsToText([
    { str: 'Hola ', hasEOL: false },
    { str: 'mundo.', hasEOL: true },
    { str: 'Segunda', hasEOL: false },
  ]);
  assert.equal(text, 'Hola mundo.\nSegunda');
});

test('empty input yields empty output', () => {
  assert.deepEqual(ingestText(''), []);
  assert.deepEqual(ingestPaged(''), { paragraphs: [], pageOfPara: [] });
});
