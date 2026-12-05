import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeExtractedText, pageItemsToText } from '../js/import.js';

test('strips matched-content open tags', () => {
  assert.equal(sanitizeExtractedText('<g id="1">STREETCAR NAMED DESIRE'), 'STREETCAR NAMED DESIRE');
  assert.equal(sanitizeExtractedText("<g id='12'>Hola"), 'Hola');
});

test('strips matched-content close tags', () => {
  assert.equal(sanitizeExtractedText('Tennessee Williams</g>'), 'Tennessee Williams');
});

test('strips generic tag shapes', () => {
  assert.equal(sanitizeExtractedText('<span class="x">hola</span> mundo'), 'hola mundo');
});

test('collapses double spaces left behind by removals', () => {
  assert.equal(sanitizeExtractedText('foo </g> bar'), 'foo bar');
  assert.equal(sanitizeExtractedText('a  b'), 'a b');
});

test('clean text passes through unchanged', () => {
  const clean = 'El niño corre hacia la casa roja y entra rápidamente.';
  assert.equal(sanitizeExtractedText(clean), clean);
});

test('arithmetic comparisons in body text survive', () => {
  assert.equal(sanitizeExtractedText('x < y y > z, 5 < 6'), 'x < y y > z, 5 < 6');
});

test('empty and null input are safe', () => {
  assert.equal(sanitizeExtractedText(''), '');
  assert.equal(sanitizeExtractedText(null), '');
});

test('pageItemsToText sanitizes the joined page text', () => {
  const items = [
    { str: '<g id="1">STREETCAR NAMED DESIRE - ', hasEOL: false },
    { str: '</g>Tennessee Williams', hasEOL: true },
    { str: 'El  niño  corre.', hasEOL: false },
  ];
  assert.equal(pageItemsToText(items), 'STREETCAR NAMED DESIRE - Tennessee Williams\nEl niño corre.');
});
