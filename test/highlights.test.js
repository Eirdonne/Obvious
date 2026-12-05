import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize } from '../js/tokenizer.js';
import { createStorage, memoryStorage, computeDocId } from '../js/storage.js';

/**
 * The reader's highlight identity: `docId:paraIndex:wordIndex`, where
 * wordIndex counts word tokens in tokenize() order. This test mirrors
 * the render loop's counting so a save/re-render round-trip is verified
 * against the real tokenizer.
 */
function wordPositions(para, docId, paraIndex) {
  let wordIndex = 0;
  const positions = [];
  for (const tok of tokenize(para)) {
    if (tok.type === 'word') {
      positions.push(`${docId}:${paraIndex}:${wordIndex}`);
      wordIndex++;
    }
  }
  return positions;
}

test('highlight identity round-trips through save and re-render', () => {
  const docId = computeDocId('La casa es grande. La casa es roja.');
  const para = 'La casa es grande. La casa es roja.';

  // First session: highlight the 2nd and 5th words ("casa", "roja").
  const positions = wordPositions(para, docId, 0);
  const store = createStorage(memoryStorage());
  store.saveHighlights(docId, [
    { pos: positions[1], word: 'casa' },
    { pos: positions[4], word: 'roja' },
  ]);

  // Re-render: recompute positions from the same text and check the
  // saved highlights land on the same words.
  const saved = store.getHighlights(docId);
  const reloaded = new Set(saved.map((h) => h.pos));
  const rePositions = wordPositions(para, docId, 0);
  assert.equal(rePositions[1], positions[1]);
  assert.equal(rePositions[4], positions[4]);
  assert.ok(reloaded.has(rePositions[1]));
  assert.ok(reloaded.has(rePositions[4]));
  assert.equal(reloaded.size, 2);
});

test('highlight identity is stable across line-break preservation', () => {
  // The same paragraph text with a soft-wrapped line break must produce
  // the same word sequence — newlines are whitespace to the tokenizer.
  const docId = computeDocId('Primera línea\ncontinúa aquí.');
  const wrapped = 'Primera línea\ncontinúa aquí.';
  const flat = 'Primera línea continúa aquí.';
  const a = wordPositions(wrapped, docId, 0);
  const b = wordPositions(flat, docId, 0);
  assert.deepEqual(a, b);
});

test('different paragraphs get distinct identity namespaces', () => {
  const docId = 'v2-abc123';
  const p0 = wordPositions('hola mundo', docId, 0);
  const p1 = wordPositions('hola mundo', docId, 1);
  assert.notDeepEqual(p0, p1);
  assert.ok(p0[0].endsWith(':0:0'));
  assert.ok(p1[0].endsWith(':1:0'));
});

test('punctuation and spaces never receive a position', () => {
  const positions = wordPositions('¡Hola, mundo!', 'v2-x', 0);
  assert.deepEqual(positions, ['v2-x:0:0', 'v2-x:0:1']); // Hola, mundo
});
