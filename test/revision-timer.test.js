/** F3 — study timer: start/pause/resume/stop, session log, reload survival. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createState, addSubject, addTopic, topicSessions,
} from '../revision/js/state.js';
import {
  startTimer, pauseTimer, resumeTimer, stopTimer, elapsedMs, formatElapsed,
} from '../revision/js/timer.js';
import { createStorage, memoryStorage } from '../revision/js/storage.js';

function stateWithTopic() {
  let state = createState();
  state = addSubject(state, 'Chemistry');
  state = addTopic(state, state.subjects[0].id, 'Molar mass');
  return { state, topic: state.topics[0] };
}

test('F3: a 3-minute timer run logs a session with correct minutes', () => {
  const { state: s0, topic } = stateWithTopic();
  const t0 = 1_000_000;

  const s1 = startTimer(s0, topic.id, t0);
  // Simulated 3-minute run via the injected clock.
  const { state: s2, session } = stopTimer(s1, t0 + 3 * 60_000, '2026-12-07');

  assert.ok(session, 'a session was logged');
  assert.equal(session.topicId, topic.id);
  assert.equal(session.date, '2026-12-07');
  assert.equal(session.minutes, 3);
  assert.deepEqual(topicSessions(s2, topic.id), [session]);
  assert.equal(s2.timer, null, 'timer cleared after stop');
});

test('F3: pause banks elapsed time; resume continues from it', () => {
  const { state: s0, topic } = stateWithTopic();
  const t0 = 500_000;

  let state = startTimer(s0, topic.id, t0);
  state = pauseTimer(state, t0 + 60_000); // 1 min studied
  assert.equal(elapsedMs(state.timer, t0 + 600_000), 60_000, 'paused timer does not grow');

  state = resumeTimer(state, t0 + 120_000); // 1 min paused
  assert.equal(elapsedMs(state.timer, t0 + 180_000), 120_000, '1 min before pause + 1 min after');

  const { state: stopped, session } = stopTimer(state, t0 + 180_000, '2026-12-07');
  assert.equal(session.minutes, 2);
  assert.equal(stopped.timer, null);
});

test('F3: timer state survives a reload mid-session', () => {
  const impl = memoryStorage();
  let store = createStorage(impl);
  let state = store.loadState();
  state = addSubject(state, 'Chemistry');
  state = addTopic(state, state.subjects[0].id, 'Molar mass');
  const topic = state.topics[0];

  const t0 = 900_000;
  state = startTimer(state, topic.id, t0);
  store.saveState(state);

  // "Reload": fresh storage layer + fresh state load; 90 seconds have passed.
  const reloaded = createStorage(impl).loadState();
  assert.ok(reloaded.timer, 'timer persisted');
  assert.equal(reloaded.timer.startedAt, t0);
  assert.equal(elapsedMs(reloaded.timer, t0 + 90_000), 90_000);
});

test('F3: unassigned study logs a session without a topic; display formats mm:ss', () => {
  const { state: s0 } = stateWithTopic();
  const t0 = 0;
  let state = startTimer(s0, null, t0);
  assert.equal(formatElapsed(elapsedMs(state.timer, t0 + 65_000)), '01:05');

  const { session } = stopTimer(state, t0 + 65_000, '2026-12-07');
  assert.equal(session.topicId, null);
  assert.equal(session.minutes, 1);
});
