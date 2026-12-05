import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage, memoryStorage } from '../js/storage.js';
import { createSync } from '../js/api/sync.js';
import { sanitizeExtractedText } from '../js/import.js';
import { progressFraction, statsForDoc, bookmarksByPage } from '../js/dashboard.js';

const NOW = 1700000000000;

// ------------------------------------------------- named bookmarks (D3)

test('named bookmarks: add creates an entry with id, page, scroll', () => {
  const s = createStorage(memoryStorage());
  const list = s.addNamedBookmark('doc1', { name: 'Chapter 2', page: 4, scroll: 320 }, NOW);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Chapter 2');
  assert.equal(list[0].page, 4);
  assert.equal(list[0].scroll, 320);
  assert.ok(list[0].id);
  assert.equal(list[0].createdAt, NOW);
  assert.deepEqual(s.getNamedBookmarks('doc1'), list);
});

test('named bookmarks: navigation never clobbers named entries (D3)', () => {
  const s = createStorage(memoryStorage());
  s.addNamedBookmark('doc1', { name: 'Mark', page: 2, scroll: 10 }, NOW);
  // The auto-resume bookmark writes to its own key.
  s.saveBookmark('doc1', { page: 9, scroll: 999 }, NOW + 1);
  assert.equal(s.getNamedBookmarks('doc1').length, 1);
  assert.equal(s.getBookmark('doc1').page, 9);
});

test('named bookmarks: rename updates the name only', () => {
  const s = createStorage(memoryStorage());
  const list = s.addNamedBookmark('doc1', { name: 'Old', page: 3, scroll: 0 }, NOW);
  const ok = s.renameNamedBookmark('doc1', list[0].id, 'New name', NOW + 5);
  assert.ok(ok);
  const after = s.getNamedBookmarks('doc1');
  assert.equal(after[0].name, 'New name');
  assert.equal(after[0].page, 3);
  assert.equal(after[0].updatedAt, NOW + 5);
  assert.equal(s.renameNamedBookmark('doc1', 'missing', 'x'), false);
});

test('named bookmarks: empty name on rename keeps the old one', () => {
  const s = createStorage(memoryStorage());
  const list = s.addNamedBookmark('doc1', { name: 'Keep', page: 1, scroll: 0 }, NOW);
  s.renameNamedBookmark('doc1', list[0].id, '   ', NOW + 1);
  assert.equal(s.getNamedBookmarks('doc1')[0].name, 'Keep');
});

test('deleteDoc removes the named-bookmark row', () => {
  const s = createStorage(memoryStorage());
  s.saveDoc({ title: 'T', paragraphs: ['a'], pageOfPara: [1], pages: 1 });
  const id = s.listDocs()[0].id;
  s.addNamedBookmark(id, { name: 'M', page: 1, scroll: 0 }, NOW);
  s.deleteDoc(id);
  assert.deepEqual(s.getNamedBookmarks(id), []);
});

test('migration moves named bookmarks with the doc', () => {
  const s = createStorage(memoryStorage());
  const tainted = ['<g id="1">Hola mundo.'];
  s.saveDoc({ title: 'T', paragraphs: tainted, pageOfPara: [1], pages: 1 });
  const oldId = s.listDocs()[0].id;
  s.addNamedBookmark(oldId, { name: 'M', page: 1, scroll: 7 }, NOW);
  const moves = s.migrateSanitizedDocs(sanitizeExtractedText);
  const moved = moves.find((m) => m.oldId === oldId);
  assert.ok(moved, 'tainted doc should migrate');
  assert.equal(s.getNamedBookmarks(moved.newId).length, 1);
  assert.deepEqual(s.getNamedBookmarks(oldId), []);
});

// ------------------------------------ bookmarks sync payload (D7 additive)

function seedBookmarkedDoc(s, { withBookmark, withNamed }) {
  s.saveDoc({ title: 'T', paragraphs: ['Hola mundo.'], pageOfPara: [1], pages: 1 });
  const id = s.listDocs()[0].id;
  if (withBookmark) s.saveBookmark(id, { page: 3, scroll: 120 }, NOW);
  if (withNamed) s.addNamedBookmark(id, { name: 'M', page: 2, scroll: 0 }, NOW);
  return id;
}

test('bookmarks sync row carries named bookmarks as an additive field', () => {
  const s = createStorage(memoryStorage());
  const id = seedBookmarkedDoc(s, { withBookmark: true, withNamed: true });
  const sync = createSync({ storage: s });
  const row = sync._localRows('bookmarks').find((r) => r.key === id);
  assert.equal(row.data.page, 3);
  assert.equal(row.data.named.length, 1);
  assert.equal(row.data.named[0].name, 'M');
  assert.ok(row.updatedAt >= NOW); // max(resume, named)
});

test('a named-bookmarks-only row never fabricates a resume position', () => {
  const s = createStorage(memoryStorage());
  const id = seedBookmarkedDoc(s, { withBookmark: false, withNamed: true });
  const sync = createSync({ storage: s });
  const row = sync._localRows('bookmarks').find((r) => r.key === id);
  assert.equal(row.data.page, null);
  assert.equal(row.data.named.length, 1);
  assert.equal(s.getBookmark(id), null);
  // Applying such a cloud row locally must not create a bookmark either.
  sync._applyCloudRow('bookmarks', { key: id, data: row.data, updatedAt: NOW + 1 });
  assert.equal(s.getBookmark(id), null);
  assert.equal(s.getNamedBookmarks(id)[0].name, 'M');
});

test('a v2-shaped cloud row (no named field) still applies cleanly', () => {
  const s = createStorage(memoryStorage());
  const id = seedBookmarkedDoc(s, { withBookmark: true, withNamed: false });
  const sync = createSync({ storage: s });
  sync._applyCloudRow('bookmarks', { key: id, data: { page: 5, scroll: 0 }, updatedAt: NOW + 10 });
  assert.equal(s.getBookmark(id).page, 5);
  assert.deepEqual(s.getNamedBookmarks(id), []);
});

// ------------------------------------------------------- dashboard helpers

test('progressFraction: clamps and guards', () => {
  assert.equal(progressFraction(0, 10), 0);
  assert.equal(progressFraction(5, 10), 0.5);
  assert.equal(progressFraction(12, 10), 1);
  assert.equal(progressFraction(3, 0), 0);
  assert.equal(progressFraction(3, undefined), 0);
  assert.equal(progressFraction(undefined, 10), 0);
});

test('statsForDoc: filters saved words by docId', () => {
  const words = [
    { word: 'casa', docId: 'a' },
    { word: 'perro', docId: 'b' },
    { word: 'gato', docId: 'a' },
  ];
  assert.deepEqual(statsForDoc(words, 'a').map((w) => w.word), ['casa', 'gato']);
  assert.deepEqual(statsForDoc(words, 'zz'), []);
  assert.deepEqual(statsForDoc(null, 'a'), []);
});

test('bookmarksByPage: sorts ascending without mutating the input', () => {
  const list = [{ page: 5 }, { page: 1 }, { page: 3 }];
  const sorted = bookmarksByPage(list);
  assert.deepEqual(sorted.map((b) => b.page), [1, 3, 5]);
  assert.deepEqual(list.map((b) => b.page), [5, 1, 3]);
  assert.deepEqual(bookmarksByPage(null), []);
});
