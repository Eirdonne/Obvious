/**
 * Conjugation drill — pure helpers over the saved-word rows and the
 * conjugation engine. DOM-free, testable with node --test.
 *
 * Verb-ness is recomputed at deck-build (no schema change): a saved word is
 * drillable when identifyForm(word) or identifyForm(lemma) resolves — D6.
 * Pronominal-infinitive saves (tense 'inf') resolve and are in the pool.
 * Grades write the same grade/gradedAt fields flashcards use (D7) — handled
 * by the app layer through storage.setWordGrade.
 */

import { identifyForm, fullTable, TENSES } from './conjugations/engine.js';

/**
 * A saved word is a drillable verb when either its surface form or its
 * lemma resolves through the conjugation engine (D6). Note: bare
 * infinitives ("hablar") do not resolve — identifyForm covers inflected
 * forms and pronominal infinitives ("levantarse", via the clitic branch,
 * engine.js:310-320). This matches the v3 sidebar, which also shows no
 * conjugation for bare infinitives.
 */
export function isDrillableVerb(row) {
  if (!row) return false;
  return !!(identifyForm(row.word) || identifyForm(row.lemma));
}

/** The drill pool: every saved word classified as a verb (D6). */
export function drillableVerbs(words) {
  return (words ?? []).filter(isDrillableVerb);
}

/**
 * Prompt shape for one saved-word row: random tense + the lemma to conjugate.
 */
function promptFor(row, rng) {
  const info = identifyForm(row.word) || identifyForm(row.lemma);
  const tenses = Object.keys(TENSES);
  const tense = tenses[Math.floor(rng() * tenses.length)];
  return {
    word: row.word,
    lemma: info?.lemma ?? row.lemma ?? row.word,
    tense,
    tenseLabel: TENSES[tense].label,
    gloss: row.gloss ?? '',
    context: row.context ?? null,
    contextIndex: typeof row.contextIndex === 'number' ? row.contextIndex : 0,
  };
}

/**
 * One drill prompt: a random drillable verb with a random tense from
 * TENSES. `rng` is injectable for tests. Returns null on an empty pool —
 * the honest empty state is the caller's to render.
 *
 * @param {Array<{word, lemma, gloss?, context?, contextIndex?}>} words
 * @param {() => number} [rng]
 * @returns {{word, lemma, tense, tenseLabel, gloss, context, contextIndex}|null}
 */
export function pickDrillPrompt(words, rng = Math.random) {
  const pool = drillableVerbs(words);
  if (!pool.length) return null;
  return promptFor(pool[Math.floor(rng() * pool.length)], rng);
}

/**
 * A whole drill session deck: one card per drillable verb (each with a
 * random tense), shuffled with Fisher–Yates over the injected rng. The
 * deck exhausts when every verb has been shown; the caller re-shuffles.
 *
 * @param {Array<object>} words saved-word rows
 * @param {() => number} [rng]
 * @returns {Array<object>}
 */
export function buildDrillDeck(words, rng = Math.random) {
  const deck = drillableVerbs(words).map((row) => promptFor(row, rng));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/**
 * The expected answer for a drill prompt: the conjugation table rows for
 * `tense` (the fullTable shape — the same artifact the sidebar renders).
 * Rows carry {label, forms, highlight} with forms aligned to PERSONS.
 * Returns null when the engine cannot conjugate the lemma.
 *
 * @param {string} lemma
 * @param {string} tense — a TENSES key
 * @returns {{label, forms: string[]}|null}
 */
export function drillAnswerRow(lemma, tense) {
  const table = fullTable(lemma, null);
  if (!table) return null;
  const label = TENSES[tense]?.label;
  for (const group of table.groups) {
    for (const row of group.rows) {
      if (row.label === label) return { label: row.label, forms: row.forms };
    }
  }
  return null;
}

/**
 * "Unknown all" for the drill: mark every drillable verb not_known — D7,
 * same grade fields as flashcards — leaving non-verbs untouched.
 * Pure over its input.
 *
 * @param {Array<object>} words saved-word rows
 * @param {number} [nowMs]
 * @returns {Array<object>} new rows (not mutated)
 */
export function markVerbsUnknown(words, nowMs = Date.now()) {
  return (words ?? []).map((w) =>
    isDrillableVerb(w) ? { ...w, grade: 'not_known', gradedAt: nowMs } : w,
  );
}
