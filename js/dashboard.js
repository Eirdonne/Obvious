/**
 * Home dashboard — pure helpers (testable): per-book progress fraction and
 * page-sorted named bookmarks. Rendering lives in app.js.
 */

/**
 * Reading progress as a 0..1 fraction from the registry's lastPage/pages.
 * @param {number} lastPage
 * @param {number} pages
 * @returns {number} clamped to [0, 1]; 0 when pages is not a positive number
 */
export function progressFraction(lastPage, pages) {
  if (typeof pages !== 'number' || pages <= 0) return 0;
  const last = typeof lastPage === 'number' && lastPage > 0 ? lastPage : 0;
  return Math.min(1, Math.max(0, last / pages));
}

/** Flashcard stats restricted to the words saved from one document. */
export function statsForDoc(words, docId) {
  return (words ?? []).filter((w) => w.docId === docId);
}

/** Named bookmarks auto-sorted by page number (ascending). */
export function bookmarksByPage(list) {
  return [...(list ?? [])].sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
}
