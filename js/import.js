/**
 * Text ingest — normalize pasted or extracted text into paragraphs.
 * Pure module.
 */

/**
 * Normalize raw text: unify line endings, collapse intra-paragraph
 * whitespace, split on blank lines into paragraphs.
 * @param {string} raw
 * @returns {string[]} paragraphs
 */
export function ingestText(raw) {
  if (!raw) return [];
  const text = raw.replace(/\r\n?/g, '\n');
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, ' ').trim())
    .filter((p) => p.length > 0);
  return paragraphs;
}

/**
 * Merge pdf.js per-page text items into page text with sane spacing.
 * @param {Array<{str: string, hasEOL: boolean}>} items
 * @returns {string}
 */
export function pageItemsToText(items) {
  let out = '';
  for (const item of items) {
    out += item.str;
    if (item.hasEOL) out += '\n';
  }
  return out;
}
