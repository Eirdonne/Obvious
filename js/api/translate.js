/**
 * Translation client — MyMemory, paragraph-level, nothing bundled.
 *
 * Mirrors the dictionary client's factory shape: injectable fetch/storage/
 * clock, two-tier cache (in-memory Map + localStorage), a status contract
 * that never throws to the caller, and 429 backoff that RESETS on success
 * (the v1 dictionary wart, fixed here and there).
 *
 * MyMemory response shape (verified live 2026-12-05):
 *   { responseData: { translatedText, match }, responseStatus: 200,
 *     quotaFinished: false, responseDetails: "", matches: [...] }
 * Errors ride in `responseStatus` (e.g. 403) with a message in
 * `responseDetails` — the HTTP status is 200 either way.
 *
 * Pure core with injected fetch — testable with node --test.
 */

const MYMEMORY_URL = 'https://api.mymemory.translated.net/get';

/** Backoff window after a rate-limit hit (ms); doubles per consecutive hit. */
const BACKOFF_BASE_MS = 5000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;

/** FNV-1a 32-bit fingerprint — cache keys only, not security. */
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Cache key for a paragraph: hash of the source text (line breaks
 * normalized so a re-import with different wrapping still hits).
 * @param {string} text
 * @returns {string}
 */
export function paragraphKey(text) {
  return fnv1a(text.replace(/\s+/g, ' ').trim());
}

/**
 * Build a translation client.
 * @param {object} opts
 * @param {typeof fetch} opts.fetchImpl — injectable fetch (default global)
 * @param {Storage|null} opts.storage — localStorage or a shim (null disables persistence)
 * @param {() => number} opts.now — injectable clock for tests
 */
export function createTranslator({ fetchImpl = globalThis.fetch, storage = null, now = () => Date.now() } = {}) {
  const memory = new Map(); // key → { status, text? }
  let backoffUntil = 0;
  let backoffMs = BACKOFF_BASE_MS;

  const storageGet = (k) => {
    try { return storage?.getItem(k) ?? null; } catch { return null; }
  };
  const storageSet = (k, v) => {
    try { storage?.setItem(k, v); } catch { /* quota/private mode — memory only */ }
  };

  function cacheGet(key) {
    if (memory.has(key)) return memory.get(key);
    const raw = storageGet('lectura-translation:' + key);
    if (raw) {
      try {
        const row = JSON.parse(raw);
        memory.set(key, row);
        return row;
      } catch { /* corrupt cache row — treat as miss */ }
    }
    return null;
  }

  function cacheSet(key, row) {
    memory.set(key, row);
    storageSet('lectura-translation:' + key, JSON.stringify(row));
  }

  /**
   * Translate one paragraph. Resolves to:
   *  { status: 'ok', text }      — translation available
   *  { status: 'not_found' }     — empty translation returned
   *  { status: 'offline' }       — network unreachable / unexpected HTTP
   *  { status: 'rate_limited' }  — 429 or quota exhausted, backing off
   * @param {string} text — source paragraph (Spanish)
   */
  async function translate(text) {
    const key = paragraphKey(text);
    const cached = cacheGet(key);
    if (cached) return { ...cached, cached: true };

    if (backoffUntil && now() < backoffUntil) return { status: 'rate_limited' };

    let data;
    try {
      const url = `${MYMEMORY_URL}?q=${encodeURIComponent(text)}&langpair=es|en`;
      const res = await fetchImpl(url);
      if (res.status === 429) {
        backoffUntil = now() + backoffMs;
        backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
        return { status: 'rate_limited' };
      }
      if (!res.ok) return { status: 'offline' };
      data = await res.json();
    } catch {
      return { status: 'offline' }; // network failure — quiet degrade
    }

    // MyMemory signals errors in the body, not the HTTP status.
    if (data?.quotaFinished) {
      backoffUntil = now() + backoffMs;
      backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
      return { status: 'rate_limited' };
    }
    const status = data?.responseStatus;
    if (status !== 200) {
      // 403 = invalid params; other non-200 = upstream problem.
      return { status: 'offline' };
    }

    const translated = (data?.responseData?.translatedText || '').trim();
    if (!translated || /^MYMEMORY WARNING/i.test(translated)) {
      return { status: 'not_found' };
    }

    const row = { status: 'ok', text: translated };
    cacheSet(key, row);
    // Success resets backoff — a healthy response clears the penalty.
    backoffUntil = 0;
    backoffMs = BACKOFF_BASE_MS;
    return { ...row, cached: false };
  }

  return { translate, _cacheGet: cacheGet, _resetBackoff: () => { backoffUntil = 0; backoffMs = BACKOFF_BASE_MS; } };
}
