/** F2 — progress tracking: statuses, percent, subject summary. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createState, addSubject, addTopic, setTopicStatus, setTopicPercent, subjectProgress,
} from '../revision/js/state.js';
import { createStorage, memoryStorage } from '../revision/js/storage.js';

function stateWithTwoTopics() {
  let state = createState();
  state = addSubject(state, 'History');
  const subject = state.subjects[0];
  state = addTopic(state, subject.id, 'Ancient Rome');
  state = addTopic(state, subject.id, 'The Renaissance');
  return { state, subject };
}

test('F2: topic status changes update the subject summary', () => {
  let { state } = stateWithTwoTopics();
  assert.deepEqual(subjectProgress(state, state.subjects[0].id), { done: 0, total: 2 });

  state = setTopicStatus(state, state.topics[0].id, 'done');
  assert.deepEqual(subjectProgress(state, state.subjects[0].id), { done: 1, total: 2 });
  assert.equal(`${subjectProgress(state, state.subjects[0].id).done}/${subjectProgress(state, state.subjects[0].id).total} done`, '1/2 done');

  state = setTopicStatus(state, state.topics[1].id, 'done');
  assert.deepEqual(subjectProgress(state, state.subjects[0].id), { done: 2, total: 2 });
});

test('F2: marking a topic Done persists after reload', () => {
  const impl = memoryStorage();
  let store = createStorage(impl);
  let state = store.loadState();
  state = addSubject(state, 'Biology');
  state = addTopic(state, state.subjects[0].id, 'Cell division');
  state = setTopicStatus(state, state.topics[0].id, 'done');
  store.saveState(state);

  store = createStorage(impl);
  const reloaded = store.loadState();
  assert.equal(reloaded.topics[0].status, 'done');
  assert.deepEqual(subjectProgress(reloaded, reloaded.subjects[0].id), { done: 1, total: 1 });
});

test('F2: unknown statuses are rejected; percent clamps to 0-100', () => {
  let { state } = stateWithTwoTopics();
  const topicId = state.topics[0].id;

  const before = state;
  state = setTopicStatus(state, topicId, 'finished'); // not a valid status
  assert.equal(state, before);

  state = setTopicPercent(state, topicId, 250);
  assert.equal(state.topics[0].percent, 100);
  state = setTopicPercent(state, topicId, -10);
  assert.equal(state.topics[0].percent, 0);
  state = setTopicPercent(state, topicId, 45);
  assert.equal(state.topics[0].percent, 45);
});
