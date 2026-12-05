/**
 * Flashcards — pure deck/summary helpers, testable with node --test.
 *
 * Cards derive from saved-word rows (grades live on those rows — see
 * storage.js). Front shows the English meaning, back the Spanish word;
 * the reverse setting swaps the sides globally. Words without an English
 * gloss yet show the Spanish on both sides until a lookup fills the gloss.
 */

/**
 * Build the card deck from saved-word rows.
 * @param {Array<{word, gloss?, grade?}>} words
 * @param {boolean} reverse — true = Spanish front, English back
 * @returns {Array<{word, front, back, grade, glossMissing}>}
 */
export function deckFrom(words, reverse) {
  return (words ?? []).map((w) => {
    const es = w.word;
    const en = (w.gloss ?? '').trim();
    const glossMissing = !en;
    return {
      word: es,
      front: reverse ? es : (en || es),
      back: reverse ? (en || es) : es,
      grade: w.grade ?? null,
      glossMissing,
    };
  });
}

/**
 * Session summary counts. "To review" = everything not yet marked known
 * (not-known plus ungraded); "known" = graded known.
 * @param {Array<{grade?}>} words
 * @returns {{total, known, notKnown, ungraded, toReview}}
 */
export function statsFor(words) {
  const list = words ?? [];
  const known = list.filter((w) => w.grade === 'known').length;
  const notKnown = list.filter((w) => w.grade === 'not_known').length;
  const total = list.length;
  return {
    total,
    known,
    notKnown,
    ungraded: total - known - notKnown,
    toReview: total - known,
  };
}
