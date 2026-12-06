// v4 drill tests — pure classification, deck build, answer rows, and the
// mark-all-verbs helper, over the real conjugation engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDrillableVerb,
  drillableVerbs,
  pickDrillPrompt,
  buildDrillDeck,
  drillAnswerRow,
  markVerbsUnknown,
} from '../js/drill.js';
import { createStorage, memoryStorage } from '../js/storage.js';

const VERB_SURFACE = { word: 'hablo', lemma: 'hablar', gloss: 'to speak' };
const VERB_PRONOMINAL_INF = { word: 'levantarse', lemma: 'levantarse', gloss: 'to get up' };
const NOUN = { word: 'casa', lemma: 'casa', gloss: 'house' };
const ADJ = { word: 'grande', lemma: 'grande', gloss: 'big' };

test('isDrillableVerb classifies via identifyForm on word or lemma (D6)', () => {
  assert.equal(isDrillableVerb(VERB_SURFACE), true);  // inflected surface form
  assert.equal(isDrillableVerb(VERB_PRONOMINAL_INF), true); // pronominal infinitive (tense 'inf')
  assert.equal(isDrillableVerb({ word: 'hablando', lemma: 'notaverb' }), true); // surface resolves
  // Bare infinitives ("hablar") resolve through neither path — the engine's
  // clitic branch only covers pronominal ones. Consistent with the v3
  // sidebar, which shows no conjugation for bare infinitives either.
  assert.equal(isDrillableVerb({ word: 'hablar', lemma: 'hablar' }), false);
  assert.equal(isDrillableVerb(NOUN), false);
  assert.equal(isDrillableVerb(ADJ), false);
  assert.equal(isDrillableVerb(null), false);
});

test('drillableVerbs keeps only verbs, pronominal infinitives included', () => {
  const pool = drillableVerbs([VERB_SURFACE, NOUN, VERB_PRONOMINAL_INF, ADJ]);
  assert.deepEqual(pool, [VERB_SURFACE, VERB_PRONOMINAL_INF]);
  assert.deepEqual(drillableVerbs([]), []);
  assert.deepEqual(drillableVerbs(undefined), []);
});

test('pickDrillPrompt returns null on an empty pool (honest empty state)', () => {
  assert.equal(pickDrillPrompt([]), null);
  assert.equal(pickDrillPrompt([NOUN, ADJ]), null);
  assert.equal(pickDrillPrompt(undefined), null);
});

test('pickDrillPrompt respects the pool with an injected rng', () => {
  // rng()=0 always selects the first pool entry and the first tense.
  const p = pickDrillPrompt([NOUN, VERB_SURFACE], () => 0);
  assert.equal(p.word, 'hablo');
  assert.equal(p.lemma, 'hablar');
  assert.equal(typeof p.tense, 'string');
  assert.equal(typeof p.tenseLabel, 'string');
});

test('pickDrillPrompt carries context through when the save has it', () => {
  const row = { ...VERB_SURFACE, context: 'Yo hablo español.', contextIndex: 1 };
  const p = pickDrillPrompt([row], () => 0);
  assert.equal(p.context, 'Yo hablo español.');
  assert.equal(p.contextIndex, 1);
  // Old saves without context render without the block.
  const bare = pickDrillPrompt([VERB_SURFACE], () => 0);
  assert.equal(bare.context, null);
});

test('buildDrillDeck yields one card per drillable verb, shuffled', () => {
  const verbs = [
    { word: 'hablo', lemma: 'hablar' },
    { word: 'comí', lemma: 'comer' },
    { word: 'levantarse', lemma: 'levantarse' },
    NOUN,
  ];
  const deck = buildDrillDeck(verbs, () => 0.5);
  assert.equal(deck.length, 3); // the noun is excluded
  const words = deck.map((c) => c.word).sort();
  assert.deepEqual(words, ['comí', 'hablo', 'levantarse']);
  for (const card of deck) {
    assert.equal(typeof card.tense, 'string');
    assert.equal(typeof card.tenseLabel, 'string');
  }
});

test('drillAnswerRow returns the TENSES row for the lemma (fullTable shape)', () => {
  const row = drillAnswerRow('hablar', 'pres');
  assert.ok(row, 'expected a present-tense row for hablar');
  assert.equal(row.label, 'presente');
  assert.ok(Array.isArray(row.forms));
  assert.ok(row.forms.includes('hablo'));
  assert.ok(row.forms.includes('hablan'));
  // An engine miss returns null instead of throwing.
  assert.equal(drillAnswerRow('xyzzyq', 'pres'), null);
});

test('markVerbsUnknown marks only drillable verbs not_known, without mutating input', () => {
  const now = 1700000000000;
  const rows = [
    { ...VERB_SURFACE, grade: 'known', gradedAt: 1 },
    { ...NOUN, grade: 'known', gradedAt: 1 },
    { word: 'comí', lemma: 'comer', grade: null, gradedAt: null },
  ];
  const updated = markVerbsUnknown(rows, now);
  assert.equal(updated[0].grade, 'not_known');
  assert.equal(updated[0].gradedAt, now);
  assert.equal(updated[1].grade, 'known'); // noun untouched
  assert.equal(updated[2].grade, 'not_known');
  // Input untouched (pure).
  assert.equal(rows[0].grade, 'known');
});

test('drill grades ride the same setWordGrade path flashcards use (D7)', () => {
  const storage = createStorage(memoryStorage());
  storage.addSavedWord({ word: 'hablo', lemma: 'hablar', gloss: 'to speak' });
  storage.setWordGrade('hablo', 'known');
  const row = storage.getSavedWords().find((w) => w.word === 'hablo');
  assert.equal(row.grade, 'known');
  assert.equal(typeof row.gradedAt, 'number');
  // And markVerbsUnknown output persists through the cloud-apply write path
  // without stripping fields.
  storage.saveSavedWords(markVerbsUnknown(storage.getSavedWords(), 42));
  const after = storage.getSavedWords().find((w) => w.word === 'hablo');
  assert.equal(after.grade, 'not_known');
  assert.equal(after.gradedAt, 42);
  assert.equal(after.lemma, 'hablar');
});
