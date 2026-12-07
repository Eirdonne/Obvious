/**
 * Storage — namespaced persistence for Revision.
 *
 * Pure core with an injected Storage implementation (localStorage in the
 * browser, a Map shim in tests). All keys live under the `revision-`
 * namespace. Writes are quota/private-mode safe: a failed write surfaces
 * as a `false` return, never a throw. The persisted blob is the whole app
 * state, versioned by SCHEMA_VERSION; migrateState upgrades older shapes
 * on load instead of crashing on unknown fields.
 */

import { SCHEMA_VERSION, createState } from './state.js';

const KEY_STATE = 'revision-state';

/** Map-backed Storage-like shim for tests and non-browser runs. */
export function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

/**
 * Normalize a loaded (possibly old or partial) state blob into the current
 * schema. Unknown collections are dropped, missing ones defaulted, and the
 * version stamped. Pure — exported for tests.
 */
export function migrateState(raw) {
  const fresh = createState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fresh;
  const list = (v) => (Array.isArray(v) ? v : []);
  return {
    ...fresh,
    subjects: list(raw.subjects),
    topics: list(raw.topics),
    sessions: list(raw.sessions),
    exams: list(raw.exams),
    plan: list(raw.plan),
    timer: raw.timer && typeof raw.timer === 'object' ? raw.timer : null,
    schemaVersion: SCHEMA_VERSION,
  };
}

/**
 * Build the storage layer.
 * @param {Storage|null} storageImpl — localStorage or a shim; null disables persistence
 */
export function createStorage(storageImpl) {
  const mem = new Map(); // in-memory fallback when persistence is unavailable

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

  function getJSON(key, fallback) {
    const raw = rawGet(key);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback; // corrupt row — behave as missing
    }
  }

  /** @returns {object} current app state, migrated to the current schema */
  function loadState() {
    return migrateState(getJSON(KEY_STATE, null));
  }

  /** Persist the whole state. @returns {boolean} false when the write failed */
  function saveState(state) {
    return rawSet(KEY_STATE, JSON.stringify(state));
  }

  return { loadState, saveState };
}
