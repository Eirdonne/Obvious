import { test } from 'node:test';
import assert from 'node:assert/strict';
import { relatedFor, shouldShowRelated } from '../js/related.js';
import { RELATED } from '../js/data/related-words.js';

test('relatedFor: a dataset hit returns a capped, non-empty lemma list', () => {
  const list = relatedFor('día');
  assert.ok(Array.isArray(list) && list.length > 0);
  assert.ok(list.every((w) => typeof w === 'string' && w.length >= 3));
  assert.ok(list.length <= 8); // build-time cap
  assert.ok(!list.includes('día')); // self-references removed
});

test('relatedFor: lookups are case-insensitive', () => {
  assert.deepEqual(relatedFor('DÍA'), relatedFor('día'));
});

test('relatedFor: a lemma absent from the dataset returns null (honest miss)', () => {
  assert.equal(relatedFor('zzzquelenoexiste'), null);
  assert.equal(relatedFor(''), null);
  assert.equal(relatedFor(null), null);
});

test('shouldShowRelated: verbs never get the section, hit or miss', () => {
  const hit = relatedFor('día');
  assert.equal(shouldShowRelated({ lemma: 'hacer', tenseLabel: 'x' }, hit), null);
  assert.equal(shouldShowRelated({ lemma: 'hablar' }, null), null);
});

test('shouldShowRelated: non-verbs show the section only on a hit', () => {
  const hit = relatedFor('día');
  assert.equal(shouldShowRelated(null, hit), hit);
  assert.equal(shouldShowRelated(null, null), null);
});

test('dataset shape: every key maps to an array of unique lemmas', () => {
  const keys = Object.keys(RELATED);
  assert.ok(keys.length > 100, `dataset suspiciously small: ${keys.length}`);
  for (const [k, list] of Object.entries(RELATED)) {
    assert.ok(Array.isArray(list) && list.length > 0, `empty entry: ${k}`);
    assert.ok(new Set(list).size === list.length, `duplicate related words: ${k}`);
    for (const w of list) assert.ok(!w.includes(' '), `non-lemma entry in ${k}: ${w}`);
  }
});
