import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestText, pageItemsToText } from '../js/import.js';
import { lemmatize } from '../js/lemmatizer.js';

test('ingestText splits paragraphs on blank lines and preserves line breaks (v2)', () => {
  const paras = ingestText('Primera línea\ncontinúa aquí.\n\nSegundo párrafo.\n\n\nTercero.');
  assert.deepEqual(paras, ['Primera línea\ncontinúa aquí.', 'Segundo párrafo.', 'Tercero.']);
});

test('ingestText handles CRLF and empty input', () => {
  assert.deepEqual(ingestText('a\r\n\r\nb'), ['a', 'b']);
  assert.deepEqual(ingestText(''), []);
  assert.deepEqual(ingestText('   \n  \n  '), []);
});

test('pageItemsToText joins items with EOL newlines', () => {
  const text = pageItemsToText([
    { str: 'Hola ', hasEOL: false },
    { str: 'mundo.', hasEOL: true },
    { str: 'Segunda', hasEOL: false },
  ]);
  assert.equal(text, 'Hola mundo.\nSegunda');
});

test('lemmatize resolves plurals and clitic verbs', () => {
  assert.ok(lemmatize('casas').includes('casa'));
  assert.ok(lemmatize('luces').includes('luz'));
  assert.ok(lemmatize('dímelo').includes('decir'));
  assert.ok(lemmatize('levantarse').includes('levantarse') || lemmatize('levantarse').includes('levantar'));
  assert.ok(lemmatize('habló').includes('hablar'));
});
