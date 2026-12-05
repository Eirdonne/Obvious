import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, normalizeWord } from '../js/tokenizer.js';

test('tokenize splits words from spaces and punctuation', () => {
  const toks = tokenize('Hola, mundo. ¿Qué tal?');
  const words = toks.filter((t) => t.type === 'word').map((t) => t.text);
  assert.deepEqual(words, ['Hola', 'mundo', 'Qué', 'tal']);
  assert.ok(toks.some((t) => t.type === 'punct' && t.text.includes(',')));
});

test('tokenize preserves whitespace between words', () => {
  const toks = tokenize('una  casa   grande');
  assert.equal(toks[0].text, 'una');
  assert.equal(toks[1].type, 'space');
  assert.equal(toks[1].text, '  ');
});

test('tokenize keeps hyphenated and apostrophe words whole', () => {
  const words = tokenize('dímelo e-mail').filter((t) => t.type === 'word').map((t) => t.text);
  assert.deepEqual(words, ['dímelo', 'e-mail']);
});

test('tokenize round-trips the original text', () => {
  const src = '¡Hola! Don Quijote de la Mancha... ¿verdad?';
  const joined = tokenize(src).map((t) => t.text).join('');
  assert.equal(joined, src);
});

test('normalizeWord strips surrounding punctuation and lowercases', () => {
  assert.equal(normalizeWord('Hola'), 'hola');
  assert.equal(normalizeWord('¿Qué?'), 'qué');
  assert.equal(normalizeWord('«casa»'), 'casa');
});
