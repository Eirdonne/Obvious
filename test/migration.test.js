import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage, memoryStorage, EXTRACTION_VERSION, computeDocId } from '../js/storage.js';
import { sanitizeExtractedText } from '../js/import.js';

function makeStorage() {
  return createStorage(memoryStorage());
}

const TAINTED = ['<g id="1">STREETCAR NAMED DESIRE - </g>Tennessee Williams', 'El  niño corre.'];
const CLEAN = ['STREETCAR NAMED DESIRE - Tennessee Williams', 'El niño corre.'];

test('tainted docs migrate: new id, moved highlights and bookmark, old rows gone', () => {
  const storage = makeStorage();
  const { id: oldId } = storage.saveDoc({ title: 'Streetcar', paragraphs: TAINTED, pageOfPara: [1, 1], pages: 2 });
  const newId = computeDocId(CLEAN.join('\n\n'));
  assert.notEqual(oldId, newId); // precondition: the id really changes

  storage.saveHighlights(oldId, [
    { pos: `${oldId}:0:2`, word: 'STREETCAR' },
    { pos: `${oldId}:1:1`, word: 'niño' },
  ]);
  storage.saveBookmark(oldId, { page: 2, scroll: 340 });
  const metaBefore = storage.listDocs().find((d) => d.id === oldId);

  const moves = storage.migrateSanitizedDocs(sanitizeExtractedText);
  assert.equal(moves.length, 1);
  assert.equal(moves[0].oldId, oldId);
  assert.equal(moves[0].newId, newId);

  // Old rows gone.
  assert.equal(storage.getDoc(oldId), null);
  assert.deepEqual(storage.getHighlights(oldId), []);
  assert.equal(storage.getBookmark(oldId), null);
  assert.deepEqual(storage.listDocs().filter((d) => d.id === oldId), []);

  // New rows present with moved data.
  assert.deepEqual(storage.getDoc(newId).paragraphs, CLEAN);
  assert.deepEqual(
    storage.getHighlights(newId).map((h) => h.pos),
    [`${newId}:0:2`, `${newId}:1:1`],
  );
  const bm = storage.getBookmark(newId);
  assert.equal(bm.docId, newId);
  assert.equal(bm.page, 2);
  assert.equal(bm.scroll, 340);

  // Registry metadata carried over.
  const metaAfter = storage.listDocs().find((d) => d.id === newId);
  assert.equal(metaAfter.title, metaBefore.title);
  assert.equal(metaAfter.addedAt, metaBefore.addedAt);
  assert.equal(metaAfter.lastPage, metaBefore.lastPage);
  assert.equal(metaAfter.pages, metaBefore.pages);
});

test('clean docs are left untouched', () => {
  const storage = makeStorage();
  const { id } = storage.saveDoc({ title: 'Clean', paragraphs: CLEAN, pageOfPara: [1], pages: 1 });
  storage.saveBookmark(id, { page: 1, scroll: 10 });
  assert.deepEqual(storage.migrateSanitizedDocs(sanitizeExtractedText), []);
  assert.equal(storage.getDoc(id).title, 'Clean');
  assert.equal(storage.getBookmark(id).scroll, 10);
});

test('a failed doc-row write leaves the old doc intact (copy-then-delete)', () => {
  const newId = computeDocId(CLEAN.join('\n\n'));
  // A Storage shim that throws on the migrated doc's row, as a full quota would.
  const quota = createStorage({
    getItem: () => null,
    setItem: (k) => { if (k === `lectura-doc:${newId}`) throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  });
  const { id } = quota.saveDoc({ title: 'Streetcar', paragraphs: TAINTED, pageOfPara: [1], pages: 1 });
  assert.equal(quota.migrateSanitizedDocs(sanitizeExtractedText).length, 0);
  assert.equal(quota.getDoc(id).title, 'Streetcar');
  assert.ok(quota.listDocs().some((d) => d.id === id));
});

test('EXTRACTION_VERSION is unchanged by the migration', () => {
  assert.equal(EXTRACTION_VERSION, 2);
  const storage = makeStorage();
  const { id } = storage.saveDoc({ title: 'T', paragraphs: TAINTED, pageOfPara: [1], pages: 1 });
  const [move] = storage.migrateSanitizedDocs(sanitizeExtractedText);
  assert.ok(move.newId.startsWith(`v${EXTRACTION_VERSION}-`));
  assert.ok(id.startsWith(`v${EXTRACTION_VERSION}-`));
});

test('re-importing the sanitized text matches the migrated doc id', () => {
  const storage = makeStorage();
  storage.saveDoc({ title: 'Streetcar', paragraphs: TAINTED, pageOfPara: [1, 2], pages: 2 });
  storage.migrateSanitizedDocs(sanitizeExtractedText);
  const { id: reimportedId, created } = storage.saveDoc({
    title: 'Streetcar',
    paragraphs: CLEAN,
    pageOfPara: [1, 2],
    pages: 2,
  });
  assert.equal(created, false); // matched the migrated doc, not a new one
  const docs = storage.listDocs();
  assert.equal(docs.length, 1);
  assert.equal(docs[0].id, reimportedId);
});
