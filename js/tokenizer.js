/**
 * Tokenizer — splits text into word spans, preserving whitespace and punctuation.
 *
 * Pure module: no DOM, no I/O. The reader renders each word as a hoverable
 * span and keeps punctuation/whitespace as plain text so the column reflows
 * exactly like the source text.
 */

// A word = letters (incl. accented), apostrophes/hyphens inside a word, en-dash joins.
const WORD_RE = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:['’\-][A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)*/g;

/**
 * Split text into tokens: { type: 'word'|'space'|'punct', text }.
 * Consecutive non-word characters are grouped into punct tokens.
 * @param {string} text
 * @returns {Array<{type: string, text: string}>}
 */
export function tokenize(text) {
  const tokens = [];
  let last = 0;
  for (const m of text.matchAll(WORD_RE)) {
    if (m.index > last) {
      const between = text.slice(last, m.index);
      if (/^\s+$/.test(between)) tokens.push({ type: 'space', text: between });
      else tokens.push({ type: 'punct', text: between });
    }
    tokens.push({ type: 'word', text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) {
    const rest = text.slice(last);
    tokens.push({ type: /^\s+$/.test(rest) ? 'space' : 'punct', text: rest });
  }
  return tokens;
}

/**
 * Character ranges of the word tokens within text: [{start, end}] in
 * reading order, aligned one-to-one with tokenize()'s word sequence.
 *
 * Web Speech boundary events report a charIndex into the utterance text —
 * this table maps those onto word spans. Pure.
 *
 * @param {string} text
 * @returns {Array<{start: number, end: number}>}
 */
export function wordCharOffsets(text) {
  const table = [];
  let pos = 0;
  for (const tok of tokenize(text)) {
    if (tok.type === 'word') table.push({ start: pos, end: pos + tok.text.length });
    pos += tok.text.length;
  }
  return table;
}

/**
 * The word whose range contains or most recently precedes `charIndex` —
 * never an exact match (boundary charIndex may land mid-word or between
 * words; charLength is not reliably populated). Pure.
 *
 * @param {Array<{start: number}>} table from wordCharOffsets
 * @param {number} charIndex
 * @returns {number} word index (0 when charIndex precedes the first word)
 */
export function nearestWordIndex(table, charIndex) {
  let idx = 0;
  for (let i = 0; i < (table ?? []).length; i++) {
    if (table[i].start <= charIndex) idx = i;
    else break;
  }
  return idx;
}

/**
 * 0-based occurrence number of the word token at `wordIndex` (among word
 * tokens) within `text`: how many prior word tokens share the same surface
 * form, case-insensitively, up to and including itself.
 *
 * Used to remember which occurrence of a word in its paragraph was saved,
 * so the flashcard context block can re-emphasize that exact one.
 *
 * @param {string} text paragraph text
 * @param {number} wordIndex index among word tokens (a span's dataset.wordIndex)
 * @returns {number} 0-based occurrence, or 0 when the index is out of range
 */
export function occurrenceIndexOf(text, wordIndex) {
  const words = tokenize(text).filter((t) => t.type === 'word');
  const at = words[wordIndex];
  if (!at) return 0;
  const norm = (w) => w.toLowerCase();
  let n = 0;
  for (let i = 0; i <= wordIndex && i < words.length; i++) {
    if (norm(words[i].text) === norm(at.text)) n++;
  }
  return n - 1;
}

/**
 * Lowercase a word for lookup, stripping leading/trailing punctuation
 * and curly quotes that survive tokenization at word boundaries.
 * @param {string} word
 * @returns {string}
 */
export function normalizeWord(word) {
  return word
    .toLowerCase()
    .replace(/^[¿¡"'“”«»(]+/, '')
    .replace(/["'”"»!,.;:)?]+$/, '');
}
