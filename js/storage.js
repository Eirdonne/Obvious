/**
 * Storage — namespaced localStorage layer for documents, bookmarks,
 * highlights, saved words and settings.
 *
 * Pure core with an injected Storage implementation (localStorage in the
 * browser, a Map shim in tests). All keys live under the `lectura-`
 * namespace. Writes are quota/private-mode safe: a failed write surfaces
 * as a `false` return, never a throw.
 *
 * Document identity is content-addressed: a doc id is a hash of the
 * extracted text plus an EXTRACTION_VERSION constant, so re-importing the
 * same PDF matches its bookmark even if the filename differs. Bumping
 * EXTRACTION_VERSION invalidates old ids (bookmarks are lost, never
 * mismatched) when extraction behavior changes.
 */

export const EXTRACTION_VERSION = 2;

const KEY_DOCS = 'lectura-docs';
const KEY_DOC = (id) => `lectura-doc:${id}`;
const KEY_BOOKMARK = (id) => `lectura-bookmarks:${id}`;
const KEY_HIGHLIGHTS = (id) => `lectura-highlights:${id}`;
const KEY_SAVED_WORDS = 'lectura-saved-words';
const KEY_SETTINGS = 'lectura-settings';
const KEY_BOOKMARKS_NAMED = (id) => `lectura-bookmarks-named:${id}`;

/** FNV-1a 32-bit, seeded — two passes give a 64-bit fingerprint. */
function fnv1a(str, seed) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Stable 64-bit hex fingerprint of a text. Pure — same text, same hash,
 * regardless of filename or whitespace normalization upstream.
 * @param {string} text
 * @returns {string} 16 hex chars
 */
export function hashText(text) {
  const a = fnv1a(text, 0x811c9dc5);
  const b = fnv1a(`${text}\u0000len:${text.length}`, 0x01000193);
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * Content-addressed document id: extraction version + text hash.
 * @param {string} extractedText
 * @returns {string}
 */
export function computeDocId(extractedText) {
  return `v${EXTRACTION_VERSION}-${hashText(extractedText)}`;
}

/** Default reader settings — the customization panel writes over these. */
export function defaultSettings() {
  return {
    lineHeight: 1.85,
    fontFamily: 'serif', // 'serif' | 'sans'
    readingInk: '', // '' = theme default; otherwise any CSS color
    reflow: false, // true restores v1 line-joining import behavior
    flashcardsReverse: false, // true = Spanish front, English back
  };
}

/**
 * localStorage key prefix orphaned by the v4 removal of the English
 * translation column. Boot sweeps these so dead cache rows don't rot.
 */
export const TRANSLATION_CACHE_PREFIX = 'lectura-translation:';

/**
 * Remove every `lectura-translation:*` key from a Storage-like impl.
 * Pure over its input — exported for tests. Never throws on private mode.
 * @param {Storage} storageImpl
 */
export function sweepTranslationCache(storageImpl) {
  if (!storageImpl) return 0;
  let removed = 0;
  try {
    // Iterate backwards: removing by index never skips a key.
    for (let i = storageImpl.length - 1; i >= 0; i--) {
      const key = storageImpl.key(i);
      if (key && key.startsWith(TRANSLATION_CACHE_PREFIX)) {
        storageImpl.removeItem(key);
        removed++;
      }
    }
  } catch { /* private mode / disabled — nothing to sweep */ }
  return removed;
}

/**
 * Build the storage layer.
 * @param {Storage|null} storageImpl — localStorage or a shim; null disables persistence
 */
export function createStorage(storageImpl) {
  const mem = new Map(); // in-memory fallback when persistence is unavailable

  // v4 removed the translation column; clear its dead cache keys once per boot.
  sweepTranslationCache(storageImpl);

  function rawGet(key) {
    try {
      const v = storageImpl?.getItem(key);
      if (v !== null && v !== undefined) return v;
    } catch { /* private mode / disabled — fall through to memory */ }
    return mem.has(key) ? mem.get(key) : null;
  }

  function rawSet(key, value) {
    mem.set(key, value);
    try {
      storageImpl?.setItem(key, value);
      return true;
    } catch {
      return false; // quota exceeded — memory copy still serves this session
    }
  }

  function rawDel(key) {
    mem.delete(key);
    try { storageImpl?.removeItem(key); } catch { /* ignore */ }
  }

  function getJSON(key, fallback) {
    const raw = rawGet(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback; // corrupt row — behave as missing
    }
  }

  const setJSON = (key, value) => rawSet(key, JSON.stringify(value));

  // ------------------------------------------------------------ documents

  /** @returns {Array<{id, title, pages, addedAt, lastOpenedAt, lastPage}>} */
  function listDocs() {
    return getJSON(KEY_DOCS, []);
  }

  function saveDocMeta(meta) {
    const docs = listDocs().filter((d) => d.id !== meta.id);
    docs.unshift(meta);
    return setJSON(KEY_DOCS, docs);
  }

  /**
   * Persist a document (registry entry + full text).
   * @param {{title: string, paragraphs: string[], pageOfPara: number[], pages: number}} doc
   * @param {number} [nowMs]
   * @returns {{id: string, created: boolean}}
   */
  function saveDoc({ title, paragraphs, pageOfPara, pages }, nowMs = Date.now()) {
    const id = computeDocId(paragraphs.join('\n\n'));
    const existingMeta = listDocs().find((d) => d.id === id);
    const created = !existingMeta;
    const meta = {
      id,
      title,
      pages,
      addedAt: existingMeta?.addedAt ?? nowMs,
      lastOpenedAt: nowMs,
      lastPage: existingMeta?.lastPage ?? 1,
    };
    saveDocMeta(meta);
    setJSON(KEY_DOC(id), { id, title, paragraphs, pageOfPara, pages });
    return { id, created };
  }

  function getDoc(id) {
    return getJSON(KEY_DOC(id), null);
  }

  function deleteDoc(id) {
    rawDel(KEY_DOC(id));
    rawDel(KEY_BOOKMARK(id));
    rawDel(KEY_HIGHLIGHTS(id));
    rawDel(KEY_BOOKMARKS_NAMED(id));
    setJSON(KEY_DOCS, listDocs().filter((d) => d.id !== id));
  }

  // ------------------------------------------------- named bookmarks (D3)

  /** @returns {Array<{id, name, page, scroll, createdAt, updatedAt}>} */
  function getNamedBookmarks(docId) {
    return getJSON(KEY_BOOKMARKS_NAMED(docId), []);
  }

  function addNamedBookmark(docId, { name, page, scroll }, nowMs = Date.now()) {
    const list = getNamedBookmarks(docId);
    list.push({
      id: `bm-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: String(name ?? '').trim() || `Page ${page ?? 1}`,
      page: page ?? 1,
      scroll: scroll ?? 0,
      createdAt: nowMs,
      updatedAt: nowMs,
    });
    return setJSON(KEY_BOOKMARKS_NAMED(docId), list) && list;
  }

  function renameNamedBookmark(docId, id, name, nowMs = Date.now()) {
    const list = getNamedBookmarks(docId);
    const row = list.find((b) => b.id === id);
    if (!row) return false;
    row.name = String(name ?? '').trim() || row.name;
    row.updatedAt = nowMs;
    return setJSON(KEY_BOOKMARKS_NAMED(docId), list) && list;
  }

  /** Whole-list replace (cloud row apply). Rows already carry updatedAt. */
  function saveNamedBookmarks(docId, list) {
    return setJSON(KEY_BOOKMARKS_NAMED(docId), list) && list;
  }

  // ---------------------------------------------------- sanitize migration

  /**
   * Move per-doc rows (highlights, resume bookmark, named bookmarks) from
   * one content-addressed doc id to another. Highlights embed the doc id
   * in their `pos` identity (`docId:paraIndex:wordIndex`), so the prefix is
   * rewritten too. Deletes the old rows after the copies are written.
   */
  function moveDocData(oldId, newId) {
    const hl = getJSON(KEY_HIGHLIGHTS(oldId), null);
    if (hl) {
      setJSON(KEY_HIGHLIGHTS(newId), hl.map((h) => ({
        ...h,
        pos: typeof h.pos === 'string' && h.pos.startsWith(oldId + ':')
          ? newId + h.pos.slice(oldId.length)
          : h.pos,
      })));
    }
    const bm = getJSON(KEY_BOOKMARK(oldId), null);
    if (bm) setJSON(KEY_BOOKMARK(newId), { ...bm, docId: newId });
    const named = getJSON(KEY_BOOKMARKS_NAMED(oldId), null);
    if (named) setJSON(KEY_BOOKMARKS_NAMED(newId), named);
    rawDel(KEY_DOC(oldId));
    rawDel(KEY_HIGHLIGHTS(oldId));
    rawDel(KEY_BOOKMARK(oldId));
    rawDel(KEY_BOOKMARKS_NAMED(oldId));
  }

  /**
   * Re-run a text sanitizer over every stored document. Doc ids are
   * content-addressed, so cleaning the text moves each repaired doc to a
   * new id — highlights and bookmarks must move with it or they are
   * orphaned. Copy-then-delete: a failed write leaves the old doc intact
   * rather than half-migrated. EXTRACTION_VERSION is deliberately not
   * touched — bumping it would invalidate ids for every clean doc too.
   * @param {(text: string) => string} sanitizeFn — e.g. sanitizeExtractedText
   * @returns {Array<{oldId: string, newId: string}>} the moves performed
   */
  function migrateSanitizedDocs(sanitizeFn) {
    const moves = [];
    for (const meta of listDocs()) {
      const doc = getJSON(KEY_DOC(meta.id), null);
      if (!doc || !Array.isArray(doc.paragraphs)) continue;
      const clean = doc.paragraphs.map((p) => sanitizeFn(p));
      if (clean.join('\n\n') === doc.paragraphs.join('\n\n')) continue;
      const newId = computeDocId(clean.join('\n\n'));
      if (newId === meta.id) continue;
      const existingMeta = listDocs().find((d) => d.id === newId);
      if (!existingMeta) {
        // Copy the doc row first; on quota failure keep the old doc intact.
        if (!setJSON(KEY_DOC(newId), { ...doc, id: newId, paragraphs: clean })) continue;
      }
      if (existingMeta) {
        // The clean twin already exists (re-imported before migration) —
        // keep its own rows and metadata, just retire the tainted copy.
        rawDel(KEY_DOC(meta.id));
        rawDel(KEY_HIGHLIGHTS(meta.id));
        rawDel(KEY_BOOKMARK(meta.id));
        rawDel(KEY_BOOKMARKS_NAMED(meta.id));
        setJSON(KEY_DOCS, listDocs().filter((d) => d.id !== meta.id));
      } else {
        moveDocData(meta.id, newId);
        const docs = listDocs().filter((d) => d.id !== meta.id && d.id !== newId);
        docs.unshift({ ...meta, id: newId });
        setJSON(KEY_DOCS, docs);
      }
      moves.push({ oldId: meta.id, newId });
    }
    return moves;
  }

  function touchDoc(id, { lastPage, lastOpenedAt } = {}) {
    const docs = listDocs();
    const doc = docs.find((d) => d.id === id);
    if (!doc) return false;
    if (lastPage) doc.lastPage = lastPage;
    doc.lastOpenedAt = lastOpenedAt ?? Date.now();
    return setJSON(KEY_DOCS, docs);
  }

  // ------------------------------------------------------------- bookmarks

  /** @returns {{docId, page, scroll, updatedAt}|null} */
  function getBookmark(docId) {
    return getJSON(KEY_BOOKMARK(docId), null);
  }

  function saveBookmark(docId, { page, scroll }, nowMs = Date.now()) {
    const bm = { docId, page, scroll, updatedAt: nowMs };
    return setJSON(KEY_BOOKMARK(docId), bm) && bm;
  }

  // ------------------------------------------------------------- highlights

  /**
   * Highlights for one document. Position identity is
   * `docId:paraIndex:wordIndex` (see reader.js token iteration).
   * @returns {Array<{pos, word, createdAt}>}
   */
  function getHighlights(docId) {
    return getJSON(KEY_HIGHLIGHTS(docId), []);
  }

  function saveHighlights(docId, highlights, nowMs = Date.now()) {
    // Deduplicate by position; last write wins.
    const byPos = new Map();
    for (const h of highlights) byPos.set(h.pos, h);
    const rows = [...byPos.values()].map((h) => ({
      pos: h.pos,
      word: h.word,
      createdAt: h.createdAt ?? nowMs,
    }));
    return setJSON(KEY_HIGHLIGHTS(docId), rows) && rows;
  }

  // ------------------------------------------------------------ saved words

  /** Valid flashcard grades, in grading order. */
  const GRADES = ['known', 'not_known'];

  /**
   * @returns {Array<{word, lemma, gloss, docId, createdAt, grade, gradedAt}>}
   */
  function getSavedWords() {
    return getJSON(KEY_SAVED_WORDS, []);
  }

  function saveSavedWords(words, nowMs = Date.now()) {
    const rows = words.map((w) => ({
      word: w.word,
      lemma: w.lemma ?? w.word,
      gloss: w.gloss ?? '',
      docId: w.docId ?? null,
      createdAt: w.createdAt ?? nowMs,
      // Flashcard grades ride the saved-word rows (additive payload — v2
      // clients ignore the unknown fields; no new sync table).
      grade: GRADES.includes(w.grade) ? w.grade : null,
      gradedAt: typeof w.gradedAt === 'number' ? w.gradedAt : null,
      // Source sentence captured at save time (v4, additive): the paragraph
      // text plus the 0-based occurrence of the saved form within it. Cloud
      // apply must carry both or locally captured contexts vanish.
      context: typeof w.context === 'string' ? w.context : null,
      contextIndex: typeof w.contextIndex === 'number' ? w.contextIndex : null,
    }));
    return setJSON(KEY_SAVED_WORDS, rows) && rows;
  }

  function addSavedWord(entry, nowMs = Date.now()) {
    const existing = getSavedWords();
    const prev = existing.find((w) => w.word === entry.word);
    // Re-saving a graded word keeps its grade unless the entry overrides it.
    const words = existing.filter((w) => w.word !== entry.word);
    words.unshift({
      word: entry.word,
      lemma: entry.lemma ?? entry.word,
      gloss: entry.gloss ?? '',
      docId: entry.docId ?? null,
      grade: GRADES.includes(entry.grade) ? entry.grade : (prev?.grade ?? null),
      gradedAt: entry.gradedAt ?? (GRADES.includes(entry.grade) ? nowMs : (prev?.gradedAt ?? null)),
      createdAt: entry.createdAt ?? nowMs,
      // Context is only overwritten when the save carries one — related-word
      // saves (no source span) omit it and must not erase a previous capture.
      context: typeof entry.context === 'string' ? entry.context : (prev?.context ?? null),
      contextIndex: typeof entry.contextIndex === 'number'
        ? entry.contextIndex
        : (prev?.contextIndex ?? null),
    });
    return setJSON(KEY_SAVED_WORDS, words) && words;
  }

  function removeSavedWord(word) {
    return setJSON(KEY_SAVED_WORDS, getSavedWords().filter((w) => w.word !== word));
  }

  /**
   * Grade one saved word. grade: 'known' | 'not_known' | null (ungrade).
   * @returns {Array|false} the updated rows, or false on an unknown word/grade
   */
  function setWordGrade(word, grade, nowMs = Date.now()) {
    if (grade !== null && !GRADES.includes(grade)) return false;
    const words = getSavedWords();
    const row = words.find((w) => w.word === word);
    if (!row) return false;
    row.grade = grade;
    row.gradedAt = grade ? nowMs : null;
    return setJSON(KEY_SAVED_WORDS, words) && words;
  }

  /** Reset every flashcard grade to ungraded (the "Unknown all words" action). */
  function resetAllGrades() {
    const words = getSavedWords().map((w) => ({ ...w, grade: null, gradedAt: null }));
    return setJSON(KEY_SAVED_WORDS, words) && words;
  }

  // --------------------------------------------------------------- settings

  /** @returns {object} settings merged over defaults */
  function getSettings() {
    return { ...defaultSettings(), ...getJSON(KEY_SETTINGS, {}) };
  }

  function saveSettings(settings) {
    return setJSON(KEY_SETTINGS, { ...getSettings(), ...settings });
  }

  return {
    listDocs,
    saveDoc,
    getDoc,
    deleteDoc,
    migrateSanitizedDocs,
    touchDoc,
    getBookmark,
    saveBookmark,
    getHighlights,
    saveHighlights,
    getSavedWords,
    saveSavedWords,
    addSavedWord,
    removeSavedWord,
    setWordGrade,
    resetAllGrades,
    getNamedBookmarks,
    addNamedBookmark,
    renameNamedBookmark,
    saveNamedBookmarks,
    getSettings,
    saveSettings,
    // exposed for the sync layer and tests
    _rawGet: rawGet,
    _rawSet: rawSet,
    _rawDel: rawDel,
    _keys: { KEY_DOCS, KEY_DOC, KEY_BOOKMARK, KEY_HIGHLIGHTS, KEY_SAVED_WORDS, KEY_SETTINGS },
  };
}

/** Map-based Storage shim for tests and non-browser use. */
export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
    // Storage-interface surface for key enumeration (boot sweeps iterate).
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
  };
}
