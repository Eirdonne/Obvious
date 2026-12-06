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
      // Source sentence captured at save time (v4) — rides to the render
      // so the Spanish face can show it with the saved occurrence bolded.
      context: w.context ?? null,
      contextIndex: typeof w.contextIndex === 'number' ? w.contextIndex : 0,
    };
  });
}

/**
 * Split a context sentence into render segments, marking the targeted
 * occurrence of `word` for bold emphasis. The occurrence is matched
 * case-insensitively on word boundaries (letter/digit neighbors break the
 * match); when the targeted occurrence does not exist the sentence comes
 * back with no emphasis at all — never the wrong word bolded.
 *
 * Pure — used by the flashcard context block and the conjugation drill.
 *
 * @param {string} context sentence/paragraph the word was saved from
 * @param {string} word the saved word form
 * @param {number} occurrence 0-based occurrence of that form in the context
 * @returns {Array<{text: string, bold: boolean}>}
 */
export function emphasizeOccurrence(context, word, occurrence = 0) {
  const s = String(context ?? '');
  if (!s || !word) return [{ text: s, bold: false }];
  const escaped = String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${escaped})(?=[^\\p{L}\\p{N}]|$)`, 'giu');
  let seen = 0;
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (seen === occurrence) {
      const start = m.index + m[1].length;
      const end = start + m[2].length;
      const segments = [];
      if (start > last) segments.push({ text: s.slice(last, start), bold: false });
      segments.push({ text: s.slice(start, end), bold: true });
      if (end < s.length) segments.push({ text: s.slice(end), bold: false });
      return segments;
    }
    seen++;
  }
  return [{ text: s, bold: false }];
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
