/**
 * Text ingest — normalize pasted or extracted text into paragraphs.
 * Pure module.
 *
 * v2: PDF line structure survives. A lone hyphen at a line end joins the
 * hyphenated word; a soft-wrapped line becomes a hard line break inside
 * its paragraph; blank-line gaps split paragraphs. `reflow` restores the
 * v1 behavior (all newlines joined into one flowing paragraph).
 */

/**
 * Normalize raw text into paragraphs, preserving intra-paragraph line
 * breaks. Pure.
 * @param {string} raw
 * @param {{reflow?: boolean}} [opts] — reflow: v1 behavior (join all lines)
 * @returns {string[]} paragraphs (may contain '\n' at soft-wrap points)
 */
export function ingestText(raw, { reflow = false } = {}) {
  if (!raw) return [];
  const text = raw.replace(/\r\n?/g, '\n');

  if (reflow) {
    // v1 behavior: every newline becomes a space, blank lines split.
    return text
      .split(/\n{2,}/)
      .map((p) => p.replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, ' ').trim())
      .filter((p) => p.length > 0);
  }

  const paragraphs = [];
  // Split on blank lines (2+ newlines) into paragraph blocks.
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());
    let current = '';
    for (const line of lines) {
      if (!line) continue;
      if (!current) {
        current = line;
        continue;
      }
      // Lone hyphen at line end → the word continues on the next line.
      if (/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]-$/.test(current) && /^[a-záéíóúüñ]/.test(line)) {
        current = current.slice(0, -1) + line;
      } else {
        current += '\n' + line;
      }
    }
    if (current) paragraphs.push(current);
  }
  return paragraphs;
}

/**
 * Strip extraction artifacts from pdf.js text: matched-content tags
 * (`<g id="1">`, `</g>`) and other tag-like shapes that tagged PDFs leak
 * into text items. Also collapses runs of spaces the removals leave
 * behind. Pure — the sanitizer sits between extraction and everything
 * downstream (hashing, storage, rendering, translation), so one function
 * cleans all four consumers.
 * @param {string} text
 * @returns {string}
 */
export function sanitizeExtractedText(text) {
  if (!text) return text ?? '';
  return text
    // Tags must start with a letter (or slash+letter), so arithmetic like
    // "5 < 6" or "a > b" in body text survives untouched.
    .replace(/<\/?[A-Za-z][^<>\n]{0,80}>/g, '')
    .replace(/[ \t]{2,}/g, ' ');
}

/**
 * Merge pdf.js per-page text items into page text with sane spacing.
 * The joined output is sanitized: tagged PDFs surface matched-content
 * tags inside a text item's `str`, and unfiltered they would leak into
 * the rendered text, the doc id (content-addressed), and translation
 * input.
 * @param {Array<{str: string, hasEOL: boolean}>} items
 * @returns {string}
 */
export function pageItemsToText(items) {
  let out = '';
  for (const item of items) {
    out += item.str;
    if (item.hasEOL) out += '\n';
  }
  return sanitizeExtractedText(out);
}

/**
 * Join per-page texts into one document string, marking page boundaries
 * with a form feed so paragraph tracking can attribute lines to pages.
 * Pure.
 * @param {string[]} pageTexts
 * @returns {string}
 */
export function joinPages(pageTexts) {
  return pageTexts.join('\u000C');
}

/**
 * Ingest page-joined text while tracking which page each paragraph
 * starts on. Pure — used by the importer to build pageOfPara and to
 * support cross-page paragraph joins.
 * @param {string} raw — page-joined text (form-feed separated)
 * @param {{reflow?: boolean}} [opts]
 * @returns {{paragraphs: string[], pageOfPara: number[]}}
 */
export function ingestPaged(raw, { reflow = false } = {}) {
  if (!raw) return { paragraphs: [], pageOfPara: [] };
  const pages = raw.split('\u000C');
  const paragraphs = [];
  const pageOfPara = [];

  pages.forEach((pageText, pageIndex) => {
    const pageParas = ingestText(pageText, { reflow });
    for (const p of pageParas) {
      // A paragraph that starts on the last line of page N and continues
      // onto page N+1 shows up as a paragraph ending without sentence
      // punctuation followed by one starting lowercase — join them.
      const prev = paragraphs[paragraphs.length - 1];
      const prevPage = pageOfPara[pageOfPara.length - 1];
      // prevPage is 1-based; pageIndex is 0-based, so prevPage === pageIndex
      // means prev started on the immediately preceding page.
      if (
        prev !== undefined &&
        prevPage === pageIndex &&
        endsOpen(prev) &&
        startsLowercase(p)
      ) {
        paragraphs[paragraphs.length - 1] = joinCrossPage(prev, p);
        // pageOfPara keeps the earlier page — the paragraph starts there.
      } else {
        paragraphs.push(p);
        pageOfPara.push(pageIndex + 1);
      }
    }
  });

  return { paragraphs, pageOfPara };
}

/** A paragraph is "open" if it doesn't end with terminal punctuation. */
function endsOpen(para) {
  return !/[.!?…:;]["'”»)]?$/.test(para.trim());
}

/** A paragraph starting lowercase is likely a continuation. */
function startsLowercase(para) {
  return /^[a-záéíóúüñ(¿¡]/.test(para.trim());
}

/** Join two cross-page paragraph fragments, hyphen-aware. */
function joinCrossPage(a, b) {
  if (/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]-$/.test(a) && /^[a-záéíóúüñ]/.test(b)) {
    return a.slice(0, -1) + b;
  }
  return `${a}\n${b}`;
}
