import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createStorage,
  memoryStorage,
  computeDocId,
  hashText,
  defaultSettings,
  sweepTranslationCache,
  EXTRACTION_VERSION,
} from '../js/storage.js';

test('same text yields the same doc id regardless of filename', () => {
  const text = 'Hola mundo.\n\nSegundo párrafo.';
  const id1 = computeDocId(text);
  const id2 = computeDocId(text);
  assert.equal(id1, id2);
  assert.match(id1, /^v\d+-[0-9a-f]{16}$/);
});

test('different text yields different doc ids', () => {
  assert.notEqual(computeDocId('uno'), computeDocId('dos'));
});

test('extraction-version bump invalidates old doc ids', () => {
  const text = 'mismo texto';
  const id = computeDocId(text);
  // Simulate a version bump by checking the id embeds the version.
  assert.ok(id.startsWith(`v${EXTRACTION_VERSION}-`));
  // And that a different version produces a different id space.
  const fakeOld = `v${EXTRACTION_VERSION - 1}-${hashText(text)}`;
  assert.notEqual(id, fakeOld);
});

test('registry round-trip: save, list, get, delete', () => {
  const store = createStorage(memoryStorage());
  const { id, created } = store.saveDoc({
    title: 'Test doc',
    paragraphs: ['Primera línea.', 'Segunda.'],
    pageOfPara: [1, 2],
    pages: 2,
  }, 1700000000000);
  assert.ok(created);
  assert.equal(store.listDocs().length, 1);
  assert.equal(store.listDocs()[0].title, 'Test doc');
  const doc = store.getDoc(id);
  assert.equal(doc.title, 'Test doc');
  assert.deepEqual(doc.paragraphs, ['Primera línea.', 'Segunda.']);
  store.deleteDoc(id);
  assert.equal(store.listDocs().length, 0);
  assert.equal(store.getDoc(id), null);
});

test('re-saving the same content keeps the original addedAt', () => {
  const store = createStorage(memoryStorage());
  const text = { title: 'X', paragraphs: ['único'], pageOfPara: [1], pages: 1 };
  const first = store.saveDoc(text, 1700000000000);
  const second = store.saveDoc(text, 1800000000000);
  assert.equal(first.id, second.id);
  assert.ok(!second.created);
  assert.equal(store.listDocs()[0].addedAt, 1700000000000);
});

test('bookmark save/get round-trip', () => {
  const store = createStorage(memoryStorage());
  const { id } = store.saveDoc({ title: 'B', paragraphs: ['a'], pageOfPara: [1], pages: 1 }, 1);
  store.saveBookmark(id, { page: 3, scroll: 420 }, 1700000000000);
  const bm = store.getBookmark(id);
  assert.equal(bm.page, 3);
  assert.equal(bm.scroll, 420);
  assert.equal(bm.updatedAt, 1700000000000);
});

test('highlights round-trip and dedupe by position', () => {
  const store = createStorage(memoryStorage());
  const { id } = store.saveDoc({ title: 'H', paragraphs: ['a b c'], pageOfPara: [1], pages: 1 }, 1);
  const docId = id;
  store.saveHighlights(docId, [
    { pos: `${docId}:0:0`, word: 'a' },
    { pos: `${docId}:0:2`, word: 'c' },
  ]);
  store.saveHighlights(docId, [
    { pos: `${docId}:0:0`, word: 'a' }, // duplicate — deduped
    { pos: `${docId}:0:1`, word: 'b' },
  ]);
  const rows = store.getHighlights(docId);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.pos).sort(), [`${docId}:0:0`, `${docId}:0:1`]);
});

test('saved words add/remove round-trip', () => {
  const store = createStorage(memoryStorage());
  store.addSavedWord({ word: 'casa', lemma: 'casa', gloss: 'house' }, 1);
  store.addSavedWord({ word: 'perro', lemma: 'perro', gloss: 'dog' }, 2);
  assert.equal(store.getSavedWords().length, 2);
  store.removeSavedWord('casa');
  assert.deepEqual(store.getSavedWords().map((w) => w.word), ['perro']);
});

test('settings merge over defaults and persist', () => {
  const store = createStorage(memoryStorage());
  assert.deepEqual(store.getSettings(), defaultSettings());
  store.saveSettings({ lineHeight: 2.2, fontFamily: 'sans' });
  const s = store.getSettings();
  assert.equal(s.lineHeight, 2.2);
  assert.equal(s.fontFamily, 'sans');
  assert.equal(s.translationColumn, undefined); // removed v4 default — stale keys are ignored
});

test('boot sweep removes orphaned lectura-translation:* cache keys', () => {
  const shim = memoryStorage();
  shim.setItem('lectura-translation:abc', '"hi"');
  shim.setItem('lectura-translation:def', '"bye"');
  shim.setItem('lectura-docs', '[]');
  shim.setItem('lectura-saved-words', '[]');
  const removed = sweepTranslationCache(shim);
  assert.equal(removed, 2);
  assert.equal(shim.getItem('lectura-translation:abc'), null);
  assert.equal(shim.getItem('lectura-translation:def'), null);
  assert.equal(shim.getItem('lectura-docs'), '[]');
  assert.equal(shim.getItem('lectura-saved-words'), '[]');
});

test('createStorage sweeps translation cache keys at boot', () => {
  const shim = memoryStorage();
  shim.setItem('lectura-translation:xyz', '"cached"');
  createStorage(shim);
  assert.equal(shim.getItem('lectura-translation:xyz'), null);
});

test('sweepTranslationCache tolerates a null impl and throwing keys()', () => {
  assert.equal(sweepTranslationCache(null), 0);
  const throwing = { key() { throw new Error('blocked'); } };
  assert.doesNotThrow(() => sweepTranslationCache(throwing));
});

test('storage works when the Storage impl throws (private mode)', () => {
  const throwing = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  const store = createStorage(throwing);
  // Memory fallback keeps the session working.
  const { id } = store.saveDoc({ title: 'M', paragraphs: ['x'], pageOfPara: [1], pages: 1 }, 1);
  assert.ok(store.getDoc(id));
});
