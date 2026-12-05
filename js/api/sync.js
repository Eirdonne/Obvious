/**
 * Sync — optional Supabase mirror for bookmarks, highlights, saved words
 * and settings. Local-first: every feature works signed out; sync adds a
 * signed-in mirror, never a dependency.
 *
 * Config is injected (window.__LECTURA_CONFIG__ or process.env at serve
 * time) — never a literal in code. Missing config → sync disabled, app
 * fully functional.
 *
 * Model: one-time local→cloud push on sign-in, then bidirectional mirror.
 * Last-write-wins per item by `updatedAt`; on conflict local is
 * authoritative (a reading app, not a ledger). Offline signed-in writes
 * queue and flush on reconnect. PDF binaries are NOT synced.
 */

/** Tables mirrored, and the storage key each maps to. */
export const SYNC_TABLES = {
  bookmarks: 'lectura-bookmarks',
  highlights: 'lectura-highlights',
  saved_words: 'lectura-saved-words',
  settings: 'lectura-settings',
};

/**
 * Read sync config from the environment. Never contains literals.
 * @param {{windowConfig?: object, env?: object}} [opts]
 * @returns {{url: string, anonKey: string}|null} null when unconfigured
 */
export function readSyncConfig({ windowConfig = globalThis.__LECTURA_CONFIG__, env = globalThis.process?.env } = {}) {
  let url = windowConfig?.SUPABASE_URL || env?.SUPABASE_URL || '';
  const anonKey = windowConfig?.SUPABASE_ANON_KEY || env?.SUPABASE_ANON_KEY || '';
  if (!url || !anonKey) return null;
  // Accept both project-root and REST-path forms; supabase-js wants the root.
  url = url.replace(/\/rest\/v1\/?$/, '').replace(/\/+$/, '');
  return { url, anonKey };
}

/**
 * Build the sync layer.
 * @param {object} opts
 * @param {import('../storage.js').createStorage} storage — the local storage layer
 * @param {object|null} opts.supabase — Supabase client (injected; null = disabled)
 * @param {() => number} [opts.now]
 */
export function createSync({ storage, supabase = null, now = () => Date.now() } = {}) {
  let queue = []; // pending cloud writes when offline
  let online = true;

  const enabled = () => supabase !== null;

  /** Local rows for a table, normalized to { key, data, updatedAt }. */
  function localRows(table) {
    switch (table) {
      case 'bookmarks': {
        // Bookmarks are per-doc; the registry lists the docs we know of.
        // Named bookmarks ride the same row as an additive `named` field
        // (D7) — v2 clients ignore it. When no resume bookmark exists yet,
        // page stays null so the cloud apply never fabricates one.
        return storage.listDocs().flatMap((d) => {
          const bm = storage.getBookmark(d.id);
          const named = storage.getNamedBookmarks(d.id);
          if (!bm && !named.length) return [];
          const base = bm ?? { page: null, scroll: null, updatedAt: 0 };
          const namedAt = Math.max(0, ...named.map((b) => b.updatedAt ?? 0));
          const data = { page: base.page, scroll: base.scroll };
          if (named.length) data.named = named;
          return [{ key: d.id, data, updatedAt: Math.max(base.updatedAt, namedAt) }];
        });
      }
      case 'highlights': {
        return storage.listDocs().flatMap((d) => {
          const rows = storage.getHighlights(d.id);
          return rows.length ? [{ key: d.id, data: rows, updatedAt: rows[0].createdAt }] : [];
        });
      }
      case 'saved_words': {
        const rows = storage.getSavedWords();
        if (!rows.length) return [];
        // updatedAt covers grades too: a grade write without any createdAt
        // change still moves the row's conflict timestamp forward.
        const gradedAt = Math.max(...rows.map((w) => w.gradedAt ?? 0));
        return [{ key: 'all', data: rows, updatedAt: Math.max(rows[0].createdAt, gradedAt) }];
      }
      case 'settings': {
        const s = storage.getSettings();
        return [{ key: 'all', data: s, updatedAt: s.updatedAt ?? 0 }];
      }
      default:
        return [];
    }
  }

  /** Apply a cloud row to local storage if it is newer (last-write-wins). */
  function applyCloudRow(table, row) {
    const local = localRows(table).find((r) => r.key === row.key);
    if (local && (local.updatedAt ?? 0) >= (row.updatedAt ?? 0)) return false; // local authoritative
    switch (table) {
      case 'bookmarks':
        // Only apply a real resume position — a named-bookmarks-only row
        // (page null) must not fabricate one on this device.
        if (typeof row.data?.page === 'number') {
          storage.saveBookmark(row.key, { page: row.data.page, scroll: row.data.scroll }, row.updatedAt);
        }
        if (Array.isArray(row.data?.named)) {
          storage.saveNamedBookmarks(row.key, row.data.named);
        }
        break;
      case 'highlights':
        storage.saveHighlights(row.key, row.data, row.updatedAt);
        break;
      case 'saved_words':
        storage.saveSavedWords(row.data, row.updatedAt);
        break;
      case 'settings':
        storage.saveSettings(row.data);
        break;
    }
    return true;
  }

  /** Push one table's local rows to the cloud. Returns rows written. */
  async function pushTable(table) {
    const rows = localRows(table).map((r) => ({
      table,
      key: r.key,
      data: r.data,
      updatedAt: r.updatedAt ?? now(),
      device: 'local',
    }));
    if (!rows.length) return 0;
    const { error } = await supabase.from(table).upsert(rows, { onConflict: 'table,key' });
    if (error) throw error;
    return rows.length;
  }

  /** Pull all tables from the cloud and apply newer rows locally. */
  async function pullAll() {
    let applied = 0;
    for (const table of Object.keys(SYNC_TABLES)) {
      const { data, error } = await supabase.from(table).select('*');
      if (error) throw error;
      for (const row of data || []) applied += applyCloudRow(table, row) ? 1 : 0;
    }
    return applied;
  }

  /**
   * One-time local→cloud push after sign-in, then pull the cloud down.
   * Local wins on conflict (its rows are upserted; the pull only applies
   * rows newer than local).
   */
  async function initialSync() {
    if (!enabled()) return { pushed: 0, applied: 0, disabled: true };
    let pushed = 0;
    for (const table of Object.keys(SYNC_TABLES)) {
      pushed += await pushTable(table);
    }
    const applied = await pullAll();
    return { pushed, applied };
  }

  /**
   * Mirror one local write to the cloud. Offline (or on failure) the
   * write is queued and flushed on the next flushQueue().
   */
  async function mirrorWrite(table, key) {
    if (!enabled()) return { queued: false, disabled: true };
    const row = localRows(table).find((r) => r.key === key);
    if (!row) return { queued: false };
    const payload = { table, key, data: row.data, updatedAt: now(), device: 'local' };
    if (!online) {
      queue.push(payload);
      return { queued: true };
    }
    try {
      const { error } = await supabase.from(table).upsert([payload], { onConflict: 'table,key' });
      if (error) throw error;
      return { queued: false };
    } catch {
      queue.push(payload);
      return { queued: true };
    }
  }

  /** Flush queued writes (called on reconnect). */
  async function flushQueue() {
    if (!enabled() || !queue.length) return 0;
    const batch = queue;
    queue = [];
    let flushed = 0;
    try {
      for (const row of batch) {
        const { error } = await supabase.from(row.table).upsert([row], { onConflict: 'table,key' });
        if (error) throw error;
        flushed++;
      }
      return flushed;
    } catch (err) {
      // Still offline (or a row failed) — keep the unflushed tail queued.
      queue = batch.slice(flushed);
      throw err;
    }
  }

  /** Simulate connectivity for tests; real callers use online/offline events. */
  function setOnline(isOnline) {
    online = isOnline;
  }

  return {
    enabled,
    initialSync,
    mirrorWrite,
    flushQueue,
    setOnline,
    _queue: () => [...queue],
    _localRows: localRows,
    _applyCloudRow: applyCloudRow,
  };
}
