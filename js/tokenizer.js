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
