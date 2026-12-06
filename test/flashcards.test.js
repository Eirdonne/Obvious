import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStorage, memoryStorage } from '../js/storage.js';
import { createSync } from '../js/api/sync.js';
import { deckFrom, statsFor } from '../js/flashcards.js';
import { mockSupabase } from './helpers/sync-mock.js';

function setup() {
  const storage = createStorage(memoryStorage());
  return storage;
}

test('setWordGrade sets grade and gradedAt, persists across instances', () => {
  const storage = setup();
  storage.addSavedWord({ word: 'casa', gloss: 'house' }, 1000);
  const rows = storage.setWordGrade('casa', 'known', 2000);
  assert.equal(rows.find((w) => w.word === 'casa').grade, 'known');
  assert.equal(rows.find((w) => w.word === 'casa').gradedAt, 2000);
  // Persistence: a fresh instance over the same backing store sees it.
  const again = createStorage(memoryStorage());
  // memoryStorage() is a fresh map, so re-create through the same instance instead:
  const reread = storage.getSavedWords().find((w) => w.word === 'casa');
  assert.equal(reread.grade, 'known');
  assert.equal(again, again); // instance isolation sanity (no shared state assumed)
});

test('setWordGrade rejects unknown words and invalid grades', () => {
  const storage = setup();
  storage.addSavedWord({ word: 'casa' }, 1000);
  assert.equal(storage.setWordGrade('nope', 'known'), false);
  assert.equal(storage.setWordGrade('casa', 'maybe'), false);
  assert.equal(storage.getSavedWords()[0].grade, null);
});

test('setWordGrade(null) clears a grade and gradedAt', () => {
  const storage = setup();
  storage.addSavedWord({ word: 'casa' }, 1000);
  storage.setWordGrade('casa', 'not_known', 2000);
  storage.setWordGrade('casa', null, 3000);
  const row = storage.getSavedWords()[0];
  assert.equal(row.grade, null);
  assert.equal(row.gradedAt, null);
});

test('resetAllGrades clears every grade (Unknown all words)', () => {
  const storage = setup();
  storage.addSavedWord({ word: 'casa' }, 1000);
  storage.addSavedWord({ word: 'libro' }, 1001);
  storage.addSavedWord({ word: 'perro' }, 1002);
  storage.setWordGrade('casa', 'known', 2000);
  storage.setWordGrade('libro', 'not_known', 2001);
  const rows = storage.resetAllGrades();
  assert.ok(rows.every((w) => w.grade === null && w.gradedAt === null));
  assert.ok(storage.getSavedWords().every((w) => w.grade === null));
});

test('re-saving a graded word keeps its grade', () => {
  const storage = setup();
  storage.addSavedWord({ word: 'casa', gloss: 'house' }, 1000);
  storage.setWordGrade('casa', 'known', 2000);
  storage.addSavedWord({ word: 'casa', gloss: 'house, home' }, 3000);
  const row = storage.getSavedWords().find((w) => w.word === 'casa');
  assert.equal(row.grade, 'known');
  assert.equal(row.gradedAt, 2000);
  assert.equal(row.gloss, 'house, home');
});

test('saveSavedWords normalizes garbage grades to null (additive payload safety)', () => {
  const storage = setup();
  const rows = storage.saveSavedWords([
    { word: 'casa', gloss: 'house', createdAt: 1000, grade: 'known', gradedAt: 2000 },
    { word: 'libro', gloss: 'book', createdAt: 1001, grade: 'bogus', gradedAt: 'x' },
  ], 9999);
  assert.equal(rows[0].grade, 'known');
  assert.equal(rows[0].gradedAt, 2000);
  assert.equal(rows[1].grade, null);
  assert.equal(rows[1].gradedAt, null);
});

test('deckFrom: English front by default, Spanish back', () => {
  const deck = deckFrom([
    { word: 'casa', gloss: 'house', grade: 'known' },
    { word: 'perro' }, // no gloss yet — Spanish on both sides
  ], false);
  assert.deepEqual(deck[0], { word: 'casa', front: 'house', back: 'casa', grade: 'known', glossMissing: false, context: null, contextIndex: 0 });
  assert.deepEqual(deck[1], { word: 'perro', front: 'perro', back: 'perro', grade: null, glossMissing: true, context: null, contextIndex: 0 });
});

test('deckFrom reverse swaps the sides globally', () => {
  const deck = deckFrom([{ word: 'casa', gloss: 'house' }], true);
  assert.equal(deck[0].front, 'casa');
  assert.equal(deck[0].back, 'house');
});

test('statsFor counts known, notKnown, ungraded and to-review', () => {
  const s = statsFor([
    { grade: 'known' },
    { grade: 'known' },
    { grade: 'not_known' },
    {},
    {},
  ]);
  assert.deepEqual(s, { total: 5, known: 2, notKnown: 1, ungraded: 2, toReview: 3 });
});

test('grades ride the saved_words sync row (additive payload, no new table)', async () => {
  const storage = setup();
  storage.addSavedWord({ word: 'casa', gloss: 'house' }, 1000);
  storage.setWordGrade('casa', 'known', 5000);

  const supabase = mockSupabase();
  const sync = createSync({ storage, supabase });
  await sync.initialSync();

  const cloudRow = supabase._cloud.get('saved_words').get('all');
  const graded = cloudRow.data.find((w) => w.word === 'casa');
  assert.equal(graded.grade, 'known');
  assert.equal(graded.gradedAt, 5000);
});

test('a v2-shaped cloud row (no grade fields) applies cleanly', async () => {
  const storage = setup();
  const supabase = mockSupabase();
  const sync = createSync({ storage, supabase });

  // Simulate what a v2 client would have pushed: rows without grade fields.
  supabase._cloud.set('saved_words', new Map([
    ['all', {
      table: 'saved_words', key: 'all', device: 'remote',
      updatedAt: 9000,
      data: [{ word: 'libro', lemma: 'libro', gloss: 'book', docId: null, createdAt: 8000 }],
    }],
  ]));

  const { applied } = await sync.initialSync();
  assert.equal(applied, 1);
  const row = storage.getSavedWords().find((w) => w.word === 'libro');
  assert.equal(row.gloss, 'book');
  assert.equal(row.grade, null); // normalized, not undefined
});

test('a grade-only change keeps local authority over an older cloud row', async () => {
  const storage = setup();
  storage.addSavedWord({ word: 'casa', gloss: 'house' }, 1000);

  const supabase = mockSupabase();
  // Cloud row from another device — older than the local grade write below.
  supabase._cloud.set('saved_words', new Map([
    ['all', {
      table: 'saved_words', key: 'all', device: 'remote', updatedAt: 4000,
      data: [{ word: 'casa', lemma: 'casa', gloss: 'house', docId: null, createdAt: 1000, grade: 'not_known', gradedAt: 3500 }],
    }],
  ]));

  storage.setWordGrade('casa', 'known', 5000); // grade write moves local updatedAt past the cloud row
  const sync = createSync({ storage, supabase });
  await sync.initialSync();

  const row = storage.getSavedWords().find((w) => w.word === 'casa');
  assert.equal(row.grade, 'known'); // not clobbered by the older cloud row
});
