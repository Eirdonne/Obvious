/**
 * Dictionary lookup client — API-first, nothing bundled.
 *
 * Primary: freedictionaryapi.com (keyless, CORS, ~1000 req/hour/IP).
 * Fallback: Wiktionary REST API (en.wiktionary.org/api/rest_v1) on 404/429.
 * Session cache: in-memory Map + localStorage, so repeat hovers are instant
 * and stretch the rate budget. 429 backs off rather than retrying hard.
 * Unknown/offline degrades to a quiet 'not in dictionary' state.
 *
 * Pure core with injected fetch — testable with node --test.
 */

const PRIMARY_BASE = 'https://freedictionaryapi.com/api/v1/entries/es';
const WIKT_BASE = 'https://en.wiktionary.org/api/rest_v1/core/page';

export const ATTRIBUTION = {
  primary: 'Dictionary data from freedictionaryapi.com (Wiktionary-derived, CC BY-SA 4.0)',
  fallback: 'Word data from Wiktionary (CC BY-SA 4.0)',
};

/** Backoff window after a 429 (ms); doubles per consecutive hit, capped. */
const BACKOFF_BASE_MS = 5000;
const BACKOFF_MAX_MS = 5 * 60 * 1000;

/**
 * Build a lookup client.
 * @param {object} opts
 * @param {typeof fetch} opts.fetchImpl — injectable fetch (default global)
 * @param {Storage|null} opts.storage — localStorage or a shim (null disables)
 * @param {number} opts.now — injectable clock for tests
 */
export function createDictionary({ fetchImpl = globalThis.fetch, storage = null, now = () => Date.now() } = {}) {
  const memory = new Map(); // word → entry
  let backoffUntil = 0;
  let backoffMs = BACKOFF_BASE_MS;

  const storageGet = (k) => {
    try { return storage?.getItem(k) ?? null; } catch { return null; }
  };
  const storageSet = (k, v) => {
    try { storage?.setItem(k, v); } catch { /* quota/private mode — cache stays in memory */ }
  };

  function cacheGet(word) {
    if (memory.has(word)) return memory.get(word);
    const raw = storageGet('lectura-dict:' + word);
    if (raw) {
      try {
        const entry = JSON.parse(raw);
        memory.set(word, entry);
        return entry;
      } catch { /* corrupt cache row — treat as miss */ }
    }
    return null;
  }

  function cacheSet(word, entry) {
    memory.set(word, entry);
    storageSet('lectura-dict:' + word, JSON.stringify(entry));
  }

  async function fetchPrimary(word) {
    const res = await fetchImpl(`${PRIMARY_BASE}/${encodeURIComponent(word)}`);
    if (res.status === 404) return { miss: true };
    if (res.status === 429) { const e = new Error('rate-limited'); e.rateLimited = true; throw e; }
    if (!res.ok) throw new Error('primary HTTP ' + res.status);
    const data = await res.json();
    return { entry: fromPrimary(word, data) };
  }

  async function fetchWiktionary(word) {
    const res = await fetchImpl(`${WIKT_BASE}/${encodeURIComponent(word)}`);
    if (res.status === 404) return { miss: true };
    if (res.status === 429) { const e = new Error('rate-limited'); e.rateLimited = true; throw e; }
    if (!res.ok) throw new Error('wiktionary HTTP ' + res.status);
    const data = await res.json();
    return { entry: fromWiktionary(word, data) };
  }

  /**
   * Look up a word. Resolves to:
   *  { status: 'ok', entry }        — gloss found
   *  { status: 'not_found' }        — both sources 404'd
   *  { status: 'offline' }          — network unreachable
   *  { status: 'rate_limited' }     — 429, backing off
   */
  async function lookup(word) {
    const cached = cacheGet(word);
    if (cached) {
      // Misses are cached too — but report their status honestly.
      return cached.found ? { status: 'ok', entry: cached, cached: true } : { status: 'not_found', cached: true };
    }

    if (backoffUntil && now() < backoffUntil) return { status: 'rate_limited' };

    try {
      const r = await fetchPrimary(word);
      if (r.entry) {
        cacheSet(word, r.entry);
        // A healthy response clears the rate-limit penalty.
        backoffUntil = 0;
        backoffMs = BACKOFF_BASE_MS;
        return { status: 'ok', entry: r.entry };
      }
      if (r.miss) {
        const w = await fetchWiktionary(word);
        if (w.entry) {
          cacheSet(word, w.entry);
          backoffUntil = 0;
          backoffMs = BACKOFF_BASE_MS;
          return { status: 'ok', entry: w.entry };
        }
        if (w.miss) { cacheSet(word, { word, found: false }); return { status: 'not_found' }; }
      }
    } catch (err) {
      if (err && err.rateLimited) {
        backoffUntil = now() + backoffMs;
        backoffMs = Math.min(backoffMs * 2, BACKOFF_MAX_MS);
        return { status: 'rate_limited' };
      }
      // Network failure (TypeError from fetch) or unexpected HTTP — quiet degrade.
      return { status: 'offline' };
    }
    return { status: 'not_found' };
  }

  return { lookup, _cacheGet: cacheGet, _resetBackoff: () => { backoffUntil = 0; backoffMs = BACKOFF_BASE_MS; } };
}

// ------------------------------------------------------- response shaping

/**
 * Normalize a freedictionaryapi.com response into a display entry.
 * Shape (Wiktionary-derived): { word, meanings: [{ partOfSpeech, definitions:[{definition}] }] }
 */
export function fromPrimary(word, data) {
  const w = data?.word || word;
  // freedictionaryapi.com /entries shape: { word, entries: [{ partOfSpeech, senses: [{ definition }] }] }
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  const senses = [];
  for (const e of entries.slice(0, 4)) {
    const defs = (e.senses || []).map((s) => s.definition).filter(Boolean);
    if (defs.length) senses.push({ partOfSpeech: e.partOfSpeech || '', definitions: defs.slice(0, 3) });
  }
  return { word: w, found: senses.length > 0, senses, source: 'freedictionaryapi.com' };
}

/**
 * Normalize a Wiktionary REST core/page response into a display entry.
 * Only the Spanish section is used; English glosses come from the
 * "translation"-style template lines when present.
 */
export function fromWiktionary(word, data) {
  const w = data?.title || word;
  const source = typeof data?.source === 'string' ? data.source : '';
  const senses = [];
  // The REST core endpoint returns wikitext; pull the Spanish section and
  // extract gloss lines from definition lists.
  const esIdx = source.search(/^==\s*Spanish\s*==$/m);
  if (esIdx !== -1) {
    const rest = source.slice(esIdx);
    const nextLang = rest.slice(4).search(/^==[^=]/m);
    const section = nextLang === -1 ? rest : rest.slice(0, nextLang + 4);
    const lines = section.split('\n').filter((l) => /^#\s/.test(l) && !/^#\s*\*/.test(l));
    for (const line of lines.slice(0, 3)) {
      const gloss = line
        .replace(/^#\s*/, '')
        .replace(/\{\{l\|[^}]*\|([^}|]*)\}\}/gi, '$1')   // link templates keep the target
        .replace(/\{\{[^}]*\}\}/g, '')                    // label/metadata templates dropped
        .replace(/\[\[([^\]|]*)(\|([^\]]*))?\]\]/g, (_, __, ___, alt) => alt || _)
        .trim();
      if (gloss) senses.push({ partOfSpeech: '', definitions: [gloss] });
    }
  }
  return { word: w, found: senses.length > 0, senses, source: 'Wiktionary' };
}

/**
 * Tooltip text builder — pure, tested.
 * Verb forms get the tense appended: "hablar · verb · pretérito".
 * Non-verbs get a plain gloss: "casa · noun · house".
 */
export function tooltipText({ word, entry, verbInfo }) {
  if (verbInfo && verbInfo.lemma) {
    const parts = [verbInfo.lemma, 'verb'];
    if (verbInfo.tenseLabel) parts.push(verbInfo.tenseLabel);
    return parts.join(' · ');
  }
  if (entry && entry.found && entry.senses.length) {
    const s = entry.senses[0];
    const pos = s.partOfSpeech || '';
    const gloss = (s.definitions[0] || '').slice(0, 80);
    return [word, pos, gloss].filter(Boolean).join(' · ');
  }
  return `${word} · not in dictionary`;
}

// --------------------------------------------------- structured tooltip

/** POS abbreviation map: full word → tooltip abbreviation. */
export const POS_ABBREV = {
  noun: 'n.',
  verb: 'v.',
  adjective: 'adj.',
  adverb: 'adv.',
};

/** Abbreviate a POS string; unknown or empty POS passes through untouched. */
export function abbreviatePos(pos) {
  if (!pos) return '';
  return POS_ABBREV[pos.toLowerCase()] ?? pos;
}

/**
 * Structured tooltip content — pure, tested sibling of tooltipText.
 * Returns { main, pos, gender, plain }:
 *  main   — text for .tooltip-word (the English meaning; the lemma when
 *           no gloss is available; the not-in-dictionary line when plain)
 *  pos    — plain-text POS abbreviation for .tooltip-pos ('' hides it)
 *  gender — 'f' | 'm' | null: colorization hint for .tooltip-word.
 *           Only nouns colorize, and only when the bundled lexicon knows
 *           the lemma; verbs and everything else never get a gender color.
 *  plain  — true for the not-in-dictionary state: render as one default
 *           string, no structured cells.
 * @param {{word: string, entry: object|null, verbInfo: object|null, gender?: 'f'|'m'|null}} args
 */
export function tooltipParts({ word, entry, verbInfo, gender = null }) {
  if (verbInfo && verbInfo.lemma) {
    const gloss = entry && entry.found && entry.senses.length
      ? (entry.senses[0].definitions[0] || '').slice(0, 80)
      : '';
    return {
      main: gloss || verbInfo.lemma,
      pos: verbInfo.tenseLabel ? `v. · ${verbInfo.tenseLabel}` : 'v.',
      gender: null,
      plain: false,
    };
  }
  if (entry && entry.found && entry.senses.length) {
    const s = entry.senses[0];
    const posFull = (s.partOfSpeech || '').toLowerCase();
    const gloss = (s.definitions[0] || '').slice(0, 80);
    const isNoun = posFull === 'noun';
    return {
      main: gloss || word,
      pos: abbreviatePos(posFull),
      gender: isNoun && (gender === 'f' || gender === 'm') ? gender : null,
      plain: false,
    };
  }
  return { main: `${word} · not in dictionary`, pos: '', gender: null, plain: true };
}
