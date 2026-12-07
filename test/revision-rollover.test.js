/** F6 — rollover: unfinished past entries move to today; completed stay put. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, addSubject, addTopic } from '../revision/js/state.js';
import { scheduleTopic, rollover, todayView } from '../revision/js/plan.js';
import { createStorage, memoryStorage, migrateState } from '../revision/js/storage.js';
import { SCHEMA_VERSION } from '../revision/js/state.js';

function stateWithTwoScheduled() {
  let state = createState();
  state = addSubject(state, 'Mathematics');
  state = addTopic(state, state.subjects[0].id, 'Integrals');
  state = addTopic(state, state.subjects[0].id, 'Series');
  const yesterday = '2026-12-06';
  state = scheduleTopic(state, state.topics[0].id, yesterday);
  state = scheduleTopic(state, state.topics[1].id, yesterday);
  // One of yesterday's two entries was completed.
  state = { ...state, plan: state.plan.map((p, i) => (i === 0 ? { ...p, done: true } : p)) };
  return { state, yesterday };
}

test('F6: rollover moves only the unfinished entry; completed stays in history', () => {
  const { state, yesterday } = stateWithTwoScheduled();
  const today = '2026-12-07';

  const { state: rolled, moved } = rollover(state, today);
  assert.equal(moved, 1);

  const doneEntry = rolled.plan.find((p) => p.done);
  const openEntry = rolled.plan.find((p) => !p.done);
  assert.equal(doneEntry.date, yesterday, 'completed entry keeps its date (history)');
  assert.equal(openEntry.date, today, 'unfinished entry moved to today');
  assert.equal(openEntry.topicId, state.plan.find((p) => !p.done).topicId, 'topic link kept');

  assert.equal(todayView(rolled, today).length, 1);
});

test('F6: rollover is idempotent and leaves future entries alone', () => {
  const { state } = stateWithTwoScheduled();
  const today = '2026-12-07';
  const withFuture = scheduleTopic(state, state.topics[0].id, '2026-12-10');

  const { state: rolled } = rollover(withFuture, today);
  const { state: rolledAgain, moved } = rollover(rolled, today);
  assert.equal(moved, 0, 'second run moves nothing');
  assert.deepEqual(rolledAgain.plan, rolled.plan);

  assert.ok(rolled.plan.some((p) => p.date === '2026-12-10'), 'future entry untouched');
});

test('F6: storage layer migrates old/partial/corrupt blobs to the current schema', () => {
  assert.equal(migrateState(null).schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(migrateState('garbage{'), createState(), 'corrupt JSON → fresh state');

  const partial = migrateState({ subjects: [{ id: 's1', name: 'X' }], plan: 'not-a-list' });
  assert.deepEqual(partial.subjects, [{ id: 's1', name: 'X' }]);
  assert.deepEqual(partial.plan, [], 'non-list collections reset');
  assert.equal(partial.schemaVersion, SCHEMA_VERSION);

  // Round trip through a Map-backed shim: corrupt row behaves as missing.
  const impl = memoryStorage();
  const store = createStorage(impl);
  assert.deepEqual(store.loadState(), createState(), 'empty storage → fresh state');
  impl.setItem('revision-state', '{broken json');
  assert.deepEqual(store.loadState(), createState(), 'corrupt row → fresh state');
});
