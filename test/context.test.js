// v4 context sentence tests — storage round-trips through both write
// paths, occurrence indexing, and the emphasis helper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage, memoryStorage } from '../js/storage.js';
import { deckFrom, emphasizeOccurrence } from '../js/flashcards.js';
import { occurrenceIndexOf } from '../js/tokenizer.js';

const PARA = 'Ayer vi a María en el mercado. María compraba pan cuando la vi.';

// ------------------------------------------------------------ storage

test('addSavedWord stores context and contextIndex and getSavedWords returns them', () => {
  const store = createStorage(memoryStorage());
  store.addSavedWord({
    word: 'María', lemma: 'María', gloss: 'Mary', docId: 'd1',
    context: PARA, contextIndex: 0,
  });
  const [row] = store.getSavedWords();
  assert.equal(row.context, PARA);
  assert.equal(row.contextIndex, 0);
});

test('saveSavedWords (cloud apply path) preserves context — the sync-strips trap', () => {
  const store = createStorage(memoryStorage());
  const rows = store.saveSavedWords([
    { word: 'compraba', lemma: 'comprar', gloss: '', docId: 'd1', context: PARA, contextIndex: 2 },
  ]);
  assert.equal(rows[0].context, PARA);
  assert.equal(rows[0].contextIndex, 2);
  // And reading back through the same layer keeps it too.
  assert.equal(store.getSavedWords()[0].context, PARA);
});

test('a cloud apply without context fields nulls them, never throws', () => {
  const store = createStorage(memoryStorage());
  const rows = store.saveSavedWords([{ word: 'pan', lemma: 'pan' }]);
  assert.equal(rows[0].context, null);
  assert.equal(rows[0].contextIndex, null);
});

test('related-word saves (no context) do not erase a previous capture', () => {
  const store = createStorage(memoryStorage());
  store.addSavedWord({ word: 'pan', lemma: 'pan', docId: 'd1', context: PARA, contextIndex: 1 });
  // Re-save via the related-words path: no span, no context.
  store.addSavedWord({ word: 'pan', lemma: 'pan', docId: 'd1' });
  const [row] = store.getSavedWords();
  assert.equal(row.context, PARA);
  assert.equal(row.contextIndex, 1);
});

test('re-saving from the sidebar refreshes the context', () => {
  const store = createStorage(memoryStorage());
  store.addSavedWord({ word: 'vi', lemma: 'ver', docId: 'd1', context: 'Viejo texto.', contextIndex: 0 });
  store.addSavedWord({ word: 'vi', lemma: 'ver', docId: 'd1', context: PARA, contextIndex: 0 });
  const [row] = store.getSavedWords();
  assert.equal(row.context, PARA);
});

// ------------------------------------------------------- occurrenceIndexOf

test('occurrenceIndexOf numbers repeated forms 0,1,2…', () => {
  const words = occurrenceIndexOf; // keep the import shape stable
  assert.equal(words(PARA, 3), 0);  // first "María"
  assert.equal(words(PARA, 7), 1);  // second "María"
  assert.equal(words(PARA, 0), 0);  // "Ayer" — unique
});

test('occurrenceIndexOf matches case-insensitively and tolerates out-of-range', () => {
  assert.equal(occurrenceIndexOf('La casa y la CASA', 3), 1);
  assert.equal(occurrenceIndexOf('Una sola palabra', 99), 0);
  assert.equal(occurrenceIndexOf('', 0), 0);
});

// ---------------------------------------------------- emphasizeOccurrence

test('emphasis helper bolds only the targeted occurrence', () => {
  const segs = emphasizeOccurrence(PARA, 'María', 1);
  const bolded = segs.filter((s) => s.bold).map((s) => s.text);
  assert.deepEqual(bolded, ['María']);
  const text = segs.map((s) => s.text).join('');
  assert.equal(text, PARA); // lossless reconstruction
});

test('emphasis helper defaults to the first occurrence', () => {
  const segs = emphasizeOccurrence(PARA, 'vi', 0);
  const first = segs.findIndex((s) => s.bold);
  assert.ok(first > 0); // "Ayer " comes first
  assert.equal(segs[first].text, 'vi');
});

test('emphasis helper matches case-insensitively but preserves original case', () => {
  const segs = emphasizeOccurrence('La CASA es grande.', 'casa', 0);
  assert.deepEqual(segs.filter((s) => s.bold).map((s) => s.text), ['CASA']);
});

test('emphasis helper stays on word boundaries', () => {
  // "vi" must not match inside "vida" or "ver".
  const segs = emphasizeOccurrence('La vida es bella.', 'vi', 0);
  assert.deepEqual(segs, [{ text: 'La vida es bella.', bold: false }]);
});

test('emphasis helper with an occurrence beyond the count bolds nothing', () => {
  const segs = emphasizeOccurrence(PARA, 'María', 9);
  assert.deepEqual(segs, [{ text: PARA, bold: false }]);
});

test('emphasis helper tolerates empty context and missing word', () => {
  assert.deepEqual(emphasizeOccurrence('', 'x', 0), [{ text: '', bold: false }]);
  assert.deepEqual(emphasizeOccurrence('texto', '', 0), [{ text: 'texto', bold: false }]);
  assert.deepEqual(emphasizeOccurrence(null, 'x', 0), [{ text: '', bold: false }]);
});

test('emphasis helper treats regex metacharacters in the word literally', () => {
  const segs = emphasizeOccurrence('¿Qué es c++?', 'c++', 0);
  assert.deepEqual(segs.filter((s) => s.bold).map((s) => s.text), ['c++']);
});

// ------------------------------------------------------------- deckFrom

test('deckFrom passes context through and tolerates old saves without it', () => {
  const [withCtx] = deckFrom([{ word: 'María', gloss: 'Mary', context: PARA, contextIndex: 1 }], false);
  assert.equal(withCtx.context, PARA);
  assert.equal(withCtx.contextIndex, 1);
  const [oldRow] = deckFrom([{ word: 'pan', gloss: 'bread' }], false);
  assert.equal(oldRow.context, null);
  assert.equal(oldRow.contextIndex, 0);
});
