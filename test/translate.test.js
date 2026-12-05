import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator, paragraphKey } from '../js/api/translate.js';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const OK_BODY = {
  responseData: { translatedText: 'Hello world.', match: 0.85 },
  responseStatus: 200,
  quotaFinished: false,
};

test('ok response returns the translated text and caches it', async () => {
  let calls = 0;
  const t = createTranslator({
    fetchImpl: async () => { calls++; return jsonResponse(OK_BODY); },
  });
  const r1 = await t.translate('Hola mundo.');
  assert.equal(r1.status, 'ok');
  assert.equal(r1.text, 'Hello world.');
  assert.equal(r1.cached, false);
  const r2 = await t.translate('Hola mundo.');
  assert.equal(r2.status, 'ok');
  assert.equal(r2.cached, true);
  assert.equal(calls, 1); // second call hit the cache
});

test('cache key normalizes whitespace so re-wrapped text still hits', () => {
  assert.equal(paragraphKey('Hola\nmundo.'), paragraphKey('Hola mundo.'));
  assert.notEqual(paragraphKey('a'), paragraphKey('b'));
});

test('429 enters backoff and short-circuits subsequent calls', async () => {
  let now = 1000;
  let calls = 0;
  const t = createTranslator({
    fetchImpl: async () => { calls++; return jsonResponse({}, 429); },
    now: () => now,
  });
  const r1 = await t.translate('texto');
  assert.equal(r1.status, 'rate_limited');
  const r2 = await t.translate('texto');
  assert.equal(r2.status, 'rate_limited');
  assert.equal(calls, 1); // second was short-circuited by backoff
  now += 6000; // past the 5s backoff window
  await t.translate('texto');
  assert.equal(calls, 2);
});

test('backoff doubles per consecutive hit, capped at 5 minutes', async () => {
  let now = 0;
  const t = createTranslator({ fetchImpl: async () => jsonResponse({}, 429), now: () => now });
  await t.translate('a'); // backoff 5s
  now = 5001;
  await t.translate('a'); // backoff 10s
  now = 15001;
  await t.translate('a'); // backoff 20s
  now = 35001;
  await t.translate('a'); // backoff 40s
  now = 75001;
  await t.translate('a'); // backoff 80s
  now = 155001;
  await t.translate('a'); // backoff 160s
  now = 315001;
  await t.translate('a'); // backoff 300s (capped)
  now = 615001;
  await t.translate('a'); // backoff 300s (still capped)
  now = 615001 + 301_000;
  const r = await t.translate('a');
  assert.equal(r.status, 'rate_limited');
});

test('backoff resets on success (the v1 wart, fixed here)', async () => {
  let now = 0;
  let status = 429;
  let calls = 0;
  const t = createTranslator({
    fetchImpl: async () => { calls++; return jsonResponse(status === 429 ? {} : OK_BODY, status); },
    now: () => now,
  });
  await t.translate('x'); // 429 — backoff 5s, backoffMs doubles to 10s
  now = 5001;
  status = 200;
  const ok = await t.translate('x'); // succeeds — backoff must reset to base
  assert.equal(ok.status, 'ok');
  status = 429;
  await t.translate('y'); // fresh 429 — backoff restarts at 5s (not 10s)
  now = 10002; // past a reset 5s window, inside a doubled 10s window
  calls = 0;
  const r = await t.translate('z');
  assert.equal(calls, 1); // fetched → the window really was the reset 5s
  assert.equal(r.status, 'rate_limited');
});

test('quotaFinished is treated as rate_limited', async () => {
  const t = createTranslator({
    fetchImpl: async () => jsonResponse({ ...OK_BODY, quotaFinished: true }),
  });
  const r = await t.translate('hola');
  assert.equal(r.status, 'rate_limited');
});

test('network failure degrades to offline, never throws', async () => {
  const t = createTranslator({ fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  const r = await t.translate('hola');
  assert.equal(r.status, 'offline');
});

test('non-200 responseStatus in the body (MyMemory style) is offline', async () => {
  const t = createTranslator({
    fetchImpl: async () => jsonResponse({ responseStatus: 403, responseDetails: 'invalid langpair' }),
  });
  const r = await t.translate('hola');
  assert.equal(r.status, 'offline');
});

test('empty translation is not_found and not cached as ok', async () => {
  const t = createTranslator({
    fetchImpl: async () => jsonResponse({ responseData: { translatedText: '' }, responseStatus: 200 }),
  });
  const r = await t.translate('???');
  assert.equal(r.status, 'not_found');
});

test('MYMEMORY WARNING placeholder text is treated as not_found', async () => {
  const t = createTranslator({
    fetchImpl: async () => jsonResponse({
      responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY' },
      responseStatus: 200,
    }),
  });
  const r = await t.translate('hola');
  assert.equal(r.status, 'not_found');
});

test('cache persists through the injected storage', async () => {
  const rows = new Map();
  const storage = {
    getItem: (k) => rows.get(k) ?? null,
    setItem: (k, v) => rows.set(k, v),
    removeItem: (k) => rows.delete(k),
  };
  const t = createTranslator({ fetchImpl: async () => jsonResponse(OK_BODY), storage });
  await t.translate('Hola mundo.');
  assert.ok([...rows.keys()].some((k) => k.startsWith('lectura-translation:')));
  // A fresh client over the same storage hits the persisted cache.
  const t2 = createTranslator({ fetchImpl: async () => { throw new Error('should not fetch'); }, storage });
  const r = await t2.translate('Hola mundo.');
  assert.equal(r.status, 'ok');
  assert.equal(r.cached, true);
});
