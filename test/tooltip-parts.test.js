import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tooltipParts, abbreviatePos, POS_ABBREV, tooltipText } from '../js/api/dictionary.js';
import { genderOf } from '../js/data/gender.js';

const nounEntry = (gloss, pos = 'noun') => ({
  found: true,
  senses: [{ partOfSpeech: pos, definitions: [gloss] }],
});

// Render state 1: known, gender f — meaning dark red (gender 'f'), POS 'n.'
test('feminine noun: meaning colored f, POS abbreviated', () => {
  const p = tooltipParts({ word: 'casa', entry: nounEntry('house'), verbInfo: null, gender: genderOf('casa') });
  assert.deepEqual(p, { main: 'house', pos: 'n.', gender: 'f', plain: false });
});

// Render state 2: known, gender m — dark navy (gender 'm')
test('masculine noun: meaning colored m', () => {
  const p = tooltipParts({ word: 'libro', entry: nounEntry('book'), verbInfo: null, gender: genderOf('libro') });
  assert.equal(p.gender, 'm');
  assert.equal(p.main, 'book');
  assert.equal(p.pos, 'n.');
});

// Render state 3: known, gender unknown — default ink (no gender class)
test('noun missing from the lexicon renders default (null gender)', () => {
  const p = tooltipParts({ word: 'serendipia', entry: nounEntry('serendipity'), verbInfo: null, gender: genderOf('serendipia') });
  assert.equal(p.gender, null);
  assert.equal(p.plain, false);
});

// Render state 4: verb form — gloss or lemma, 'v.' + tense, never colorized
test('verb with gloss: default ink even if a lexicon entry existed', () => {
  const verbInfo = { lemma: 'hablar', tenseLabel: 'presente' };
  const p = tooltipParts({ word: 'hablo', entry: nounEntry('to talk', 'verb'), verbInfo, gender: 'm' });
  assert.equal(p.main, 'to talk');
  assert.equal(p.pos, 'v. · presente');
  assert.equal(p.gender, null); // verbs never colorize
});

test('verb without gloss falls back to the lemma', () => {
  const verbInfo = { lemma: 'hablar', tenseLabel: '' };
  const p = tooltipParts({ word: 'hablaré', entry: null, verbInfo, gender: null });
  assert.equal(p.main, 'hablar');
  assert.equal(p.pos, 'v.');
  assert.equal(p.gender, null);
});

// Render state 5: not in dictionary — single default string
test('not-in-dictionary renders as one plain string', () => {
  const p = tooltipParts({ word: 'zzz', entry: null, verbInfo: null, gender: null });
  assert.equal(p.main, 'zzz · not in dictionary');
  assert.equal(p.pos, '');
  assert.equal(p.plain, true);
});

test('non-noun entries never colorize even when a gender is known', () => {
  // The adjective entry for 'rápido' must stay default ink even though the
  // tooltip could resolve a gender for the lemma — nouns only.
  const p = tooltipParts({ word: 'rápido', entry: nounEntry('rapid', 'adjective'), verbInfo: null, gender: 'f' });
  assert.equal(p.pos, 'adj.');
  assert.equal(p.gender, null);
});

test('POS abbreviation map covers noun, verb, adjective, adverb', () => {
  assert.equal(POS_ABBREV.noun, 'n.');
  assert.equal(POS_ABBREV.verb, 'v.');
  assert.equal(POS_ABBREV.adjective, 'adj.');
  assert.equal(POS_ABBREV.adverb, 'adv.');
  assert.equal(abbreviatePos('noun'), 'n.');
  assert.equal(abbreviatePos('Noun'), 'n.'); // case-insensitive
  assert.equal(abbreviatePos('interjection'), 'interjection'); // unknown passes through
  assert.equal(abbreviatePos(''), '');
});

test('gender lexicon: known words hit, unknown words return null', () => {
  assert.equal(genderOf('casa'), 'f');
  assert.equal(genderOf('libro'), 'm');
  assert.equal(genderOf('CASA'), 'f'); // case-insensitive lookup
  assert.equal(genderOf('xyzzy'), null);
  assert.equal(genderOf(''), null);
});

test('tooltipText (v2 joined string) is unchanged alongside its structured sibling', () => {
  // Re-checked here so a drift in the legacy builder fails loudly.
  assert.equal(tooltipText({ word: 'casa', entry: nounEntry('house'), verbInfo: null }), 'casa · noun · house');
});
