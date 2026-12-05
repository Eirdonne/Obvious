import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDictionary, fromPrimary, fromWiktionary, tooltipText,
} from '../js/api/dictionary.js';

/** Mock fetch: routes URL → { status, body }. */
function mockFetch(routes) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    for (const [pattern, resp] of routes) {
      if (url.includes(pattern)) {
        if (resp instanceof Error) throw resp;
        return { status: resp.status, ok: resp.status < 400, json: async () => resp.body };
      }
    }
    return { status: 404, ok: false, json: async () => ({}) };
  };
  fn.calls = calls;
  return fn;
}

const noopStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

const PRIMARY_ENTRY = {
  word: 'casa',
  entries: [{ partOfSpeech: 'noun', senses: [{ definition: 'house' }] }],
};

test('lookup hits primary API and caches the result', async () => {
  const fetchImpl = mockFetch([['freedictionaryapi.com', { status: 200, body: PRIMARY_ENTRY }]]);
  const dict = createDictionary({ fetchImpl, storage: noopStorage() });
  const r = await dict.lookup('casa');
  assert.equal(r.status, 'ok');
  assert.equal(r.entry.senses[0].definitions[0], 'house');
  // second call served from cache — no new fetch
  const r2 = await dict.lookup('casa');
  assert.equal(r2.cached, true);
  assert.equal(fetchImpl.calls.length, 1);
});

test('404 on primary falls back to Wiktionary', async () => {
  const fetchImpl = mockFetch([
    ['freedictionaryapi.com', { status: 404, body: {} }],
    ['wiktionary', { status: 200, body: { title: 'sereno', source: '== Spanish ==\n# {{l|es|calm}}\n' } }],
  ]);
  const dict = createDictionary({ fetchImpl, storage: noopStorage() });
  const r = await dict.lookup('sereno');
  assert.equal(r.status, 'ok');
  assert.equal(r.entry.source, 'Wiktionary');
  assert.equal(r.entry.senses[0].definitions[0], 'calm');
  assert.equal(fetchImpl.calls.length, 2);
});

test('404 on both sources → not_found, cached as a miss', async () => {
  const fetchImpl = mockFetch([]); // everything 404
  const dict = createDictionary({ fetchImpl, storage: noopStorage() });
  const r = await dict.lookup('zzz');
  assert.equal(r.status, 'not_found');
  const r2 = await dict.lookup('zzz');
  assert.equal(r2.status, 'not_found');
  assert.equal(fetchImpl.calls.length, 2); // no refetch
});

test('429 backs off and reports rate_limited without refetching', async () => {
  let clock = 1000;
  const fetchImpl = mockFetch([['freedictionaryapi.com', { status: 429, body: {} }]]);
  const dict = createDictionary({ fetchImpl, storage: noopStorage(), now: () => clock });
  const r1 = await dict.lookup('casa');
  assert.equal(r1.status, 'rate_limited');
  const r2 = await dict.lookup('otra');
  assert.equal(r2.status, 'rate_limited');
  assert.equal(fetchImpl.calls.length, 1); // no retry storm
  // after backoff expires, fetches resume
  clock += 6000;
  await dict.lookup('otra');
  assert.equal(fetchImpl.calls.length, 2);
});

test('network failure degrades to offline status, never throws', async () => {
  const fetchImpl = mockFetch([['freedictionaryapi.com', new Error('fetch failed')]]);
  const dict = createDictionary({ fetchImpl, storage: noopStorage() });
  const r = await dict.lookup('casa');
  assert.equal(r.status, 'offline');
});

test('localStorage cache persists across client instances', async () => {
  const fetchImpl = mockFetch([['freedictionaryapi.com', { status: 200, body: PRIMARY_ENTRY }]]);
  const storage = noopStorage();
  const d1 = createDictionary({ fetchImpl, storage });
  await d1.lookup('casa');
  const d2 = createDictionary({ fetchImpl, storage });
  const r = await d2.lookup('casa');
  assert.equal(r.cached, true);
  assert.equal(fetchImpl.calls.length, 1);
});

// ------------------------------------------------------ response shaping

test('fromPrimary extracts senses', () => {
  const e = fromPrimary('casa', PRIMARY_ENTRY);
  assert.equal(e.found, true);
  assert.equal(e.senses[0].partOfSpeech, 'noun');
});

test('fromWiktionary parses the Spanish section', () => {
  const e = fromWiktionary('casa', {
    title: 'casa',
    source: '== English ==\n# case\n\n== Spanish ==\n# {{lb|es|architecture}} house\n# second-person of casar\n\n== Portuguese ==\n# house\n',
  });
  assert.equal(e.found, true);
  assert.equal(e.senses.length, 2);
  assert.equal(e.senses[0].definitions[0], 'house');
});

// ------------------------------------------------------- tooltip builder

test('tooltipText appends tense for verb forms', () => {
  assert.equal(
    tooltipText({ word: 'hubieron', entry: null, verbInfo: { lemma: 'haber', tenseLabel: 'pretérito perfecto simple' } }),
    'haber · verb · pretérito perfecto simple',
  );
});

test('tooltipText uses plain gloss for non-verbs', () => {
  assert.equal(
    tooltipText({ word: 'casa', entry: { found: true, senses: [{ partOfSpeech: 'noun', definitions: ['house'] }] }, verbInfo: null }),
    'casa · noun · house',
  );
});

test('tooltipText degrades quietly for unknown words', () => {
  assert.equal(tooltipText({ word: 'zzz', entry: { found: false, senses: [] }, verbInfo: null }), 'zzz · not in dictionary');
  assert.equal(tooltipText({ word: 'zzz', entry: null, verbInfo: null }), 'zzz · not in dictionary');
});
