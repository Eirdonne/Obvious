/** Storage contract: namespaced keys, versioned schema, safe write failures. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, addSubject, SCHEMA_VERSION } from '../revision/js/state.js';
import { createStorage, memoryStorage, migrateState } from '../revision/js/storage.js';

const KEY_STATE = 'revision-state';

test('state persists under the namespaced revision- key', () => {
  const impl = memoryStorage();
  const store = createStorage(impl);
  store.saveState(addSubject(createState(), 'History'));
  assert.ok(impl.getItem(KEY_STATE)?.includes('History'), 'revision-state key holds the blob');
});

test('a failed write returns false instead of throwing', () => {
  const throwing = {
    getItem: () => null,
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => {},
  };
  const store = createStorage(throwing);
  assert.equal(store.saveState(createState()), false, 'write failure surfaces as false');
  // The memory fallback still serves the session.
  assert.ok(store.loadState().subjects instanceof Array);
});

test('null storage disables persistence without crashing (memory copy serves the session)', () => {
  const store = createStorage(null);
  assert.equal(store.saveState(createState()), true, 'nothing failed — memory fallback holds the state');
  assert.deepEqual(store.loadState(), createState());
});

test('loaded states are stamped with the current schema version', () => {
  const raw = JSON.stringify({ subjects: [], topics: [] }); // no version field
  const impl = memoryStorage();
  impl.setItem(KEY_STATE, raw);
  const loaded = createStorage(impl).loadState();
  assert.equal(loaded.schemaVersion, SCHEMA_VERSION);
  assert.equal(migrateState({ timer: 'broken' }).timer, null, 'malformed timer reset');
});
