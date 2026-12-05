import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSync, readSyncConfig, SYNC_TABLES } from '../js/api/sync.js';
import { createStorage, memoryStorage } from '../js/storage.js';

/** Minimal Supabase client mock: from(table).upsert(rows)/select() with captured rows. */
function mockSupabase() {
  const cloud = new Map(); // table → Map(key → row)
  let failUpserts = false;
  const client = {
    from(table) {
      if (!cloud.has(table)) cloud.set(table, new Map());
      const rows = cloud.get(table);
      return {
        async upsert(items) {
          if (failUpserts) return { error: new Error('network down') };
          for (const item of items) rows.set(item.key, item);
          return { error: null };
        },
        async select() {
          return { data: [...rows.values()], error: null };
        },
      };
    },
    _cloud: cloud,
    _failUpserts(v) { failUpserts = v; },
  };
  return client;
}

function setup() {
  const storage = createStorage(memoryStorage());
  const { id } = storage.saveDoc(
    { title: 'Doc', paragraphs: ['Hola mundo.'], pageOfPara: [1], pages: 1 },
    1000,
  );
  storage.saveBookmark(id, { page: 2, scroll: 100 }, 2000);
  return { storage, docId: id };
}

test('readSyncConfig returns null when nothing is configured', () => {
  assert.equal(readSyncConfig({ windowConfig: null, env: {} }), null);
  assert.equal(readSyncConfig({ windowConfig: null, env: undefined }), null);
});

test('readSyncConfig reads from window config or env, never literals', () => {
  assert.deepEqual(
    readSyncConfig({ windowConfig: { SUPABASE_URL: 'https://w.supabase.co', SUPABASE_ANON_KEY: 'wk' }, env: {} }),
    { url: 'https://w.supabase.co', anonKey: 'wk' },
  );
  assert.deepEqual(
    readSyncConfig({ windowConfig: null, env: { SUPABASE_URL: 'https://e.supabase.co', SUPABASE_ANON_KEY: 'ek' } }),
    { url: 'https://e.supabase.co', anonKey: 'ek' },
  );
});

test('readSyncConfig normalizes REST-path URLs to the project root', () => {
  assert.deepEqual(
    readSyncConfig({ windowConfig: { SUPABASE_URL: 'https://x.supabase.co/rest/v1/', SUPABASE_ANON_KEY: 'k' }, env: {} }),
    { url: 'https://x.supabase.co', anonKey: 'k' },
  );
  assert.deepEqual(
    readSyncConfig({ windowConfig: { SUPABASE_URL: 'https://x.supabase.co/rest/v1', SUPABASE_ANON_KEY: 'k' }, env: {} }),
    { url: 'https://x.supabase.co', anonKey: 'k' },
  );
});

test('missing config disables sync; app data stays local', async () => {
  const { storage } = setup();
  const sync = createSync({ storage, supabase: null });
  assert.equal(sync.enabled(), false);
  const r = await sync.initialSync();
  assert.equal(r.disabled, true);
  // Local data untouched and readable.
  assert.equal(storage.listDocs().length, 1);
  const bm = storage.getBookmark(storage.listDocs()[0].id);
  assert.equal(bm.page, 2);
});

test('initialSync pushes local rows to the cloud', async () => {
  const { storage, docId } = setup();
  const supabase = mockSupabase();
  const sync = createSync({ storage, supabase });
  const { pushed } = await sync.initialSync();
  assert.ok(pushed >= 2); // bookmark + settings at minimum
  const bookmarks = supabase._cloud.get('bookmarks');
  assert.ok(bookmarks.get(docId));
  assert.equal(bookmarks.get(docId).data.page, 2);
});

test('last-write-wins: newer cloud row applies, older is ignored', async () => {
  const { storage, docId } = setup();
  const supabase = mockSupabase();
  // Cloud has a NEWER bookmark (page 5).
  supabase._cloud.set('bookmarks', new Map([
    [docId, { table: 'bookmarks', key: docId, data: { docId, page: 5, scroll: 0 }, updatedAt: 3000 }],
  ]));
  const sync = createSync({ storage, supabase });
  // Skip the push phase by calling the internal apply path via initialSync —
  // the push overwrites with local (2000) — so assert the pull semantics directly.
  const applied = sync._applyCloudRow('bookmarks', {
    key: docId, data: { docId, page: 5, scroll: 0 }, updatedAt: 3000,
  });
  assert.equal(applied, true);
  assert.equal(storage.getBookmark(docId).page, 5);

  // An OLDER cloud row must not clobber local.
  const ignored = sync._applyCloudRow('bookmarks', {
    key: docId, data: { docId, page: 1, scroll: 0 }, updatedAt: 1000,
  });
  assert.equal(ignored, false);
  assert.equal(storage.getBookmark(docId).page, 5);
});

test('offline writes queue and flush on reconnect', async () => {
  const { storage, docId } = setup();
  const supabase = mockSupabase();
  const sync = createSync({ storage, supabase });
  sync.setOnline(false);
  const r = await sync.mirrorWrite('bookmarks', docId);
  assert.equal(r.queued, true);
  assert.equal(sync._queue().length, 1);

  sync.setOnline(true);
  const flushed = await sync.flushQueue();
  assert.equal(flushed, 1);
  assert.equal(sync._queue().length, 0);
  assert.ok(supabase._cloud.get('bookmarks').get(docId));
});

test('failed upsert re-queues instead of dropping the write', async () => {
  const { storage, docId } = setup();
  const supabase = mockSupabase();
  const sync = createSync({ storage, supabase });
  supabase._failUpserts(true);
  const r = await sync.mirrorWrite('bookmarks', docId);
  assert.equal(r.queued, true);
  assert.equal(sync._queue().length, 1);
  // Recover and flush.
  supabase._failUpserts(false);
  assert.equal(await sync.flushQueue(), 1);
  assert.ok(supabase._cloud.get('bookmarks').get(docId));
});

test('mirrorWrite is a no-op when sync is disabled', async () => {
  const { storage, docId } = setup();
  const sync = createSync({ storage, supabase: null });
  const r = await sync.mirrorWrite('bookmarks', docId);
  assert.equal(r.disabled, true);
  assert.equal(sync._queue().length, 0);
});

test('SYNC_TABLES covers the four mirrored kinds', () => {
  assert.deepEqual(Object.keys(SYNC_TABLES).sort(), ['bookmarks', 'highlights', 'saved_words', 'settings']);
});
