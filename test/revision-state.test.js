/** F1 — subjects and topics: CRUD, persistence, cascade delete. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createState, addSubject, renameSubject, deleteSubject,
  addTopic, renameTopic, deleteTopic, addExam,
} from '../revision/js/state.js';
import { scheduleTopic } from '../revision/js/plan.js';
import { createStorage, memoryStorage } from '../revision/js/storage.js';

test('F1: creating a subject and two topics persists across a reload', () => {
  const impl = memoryStorage();
  const store = createStorage(impl);

  let state = store.loadState();
  state = addSubject(state, 'Mathematics');
  const subject = state.subjects[0];
  state = addTopic(state, subject.id, 'Integrals');
  state = addTopic(state, subject.id, 'Series');

  assert.equal(store.saveState(state), true);

  // "Reload": a fresh storage layer over the same impl.
  const reloaded = createStorage(impl).loadState();
  assert.equal(reloaded.subjects.length, 1);
  assert.equal(reloaded.subjects[0].name, 'Mathematics');
  assert.equal(reloaded.topics.length, 2);
  assert.deepEqual(reloaded.topics.map((t) => t.name).sort(), ['Integrals', 'Series']);
});

test('F1: subjects and topics rename and delete cleanly', () => {
  let state = createState();
  state = addSubject(state, 'Old name');
  const subject = state.subjects[0];
  state = addTopic(state, subject.id, 'Topic A');
  const topic = state.topics[0];

  state = renameSubject(state, subject.id, 'New name');
  assert.equal(state.subjects[0].name, 'New name');

  state = renameTopic(state, topic.id, 'Topic B');
  assert.equal(state.topics[0].name, 'Topic B');

  state = deleteTopic(state, topic.id);
  assert.equal(state.topics.length, 0);
});

test('F1: deleting a subject leaves no orphaned references', () => {
  let state = createState();
  state = addSubject(state, 'Physics');
  const subject = state.subjects[0];
  state = addTopic(state, subject.id, 'Mechanics');
  const topic = state.topics[0];
  state = addTopic(state, subject.id, 'Optics');
  state = addExam(state, subject.id, 'Midterm', '2030-01-10');
  state = scheduleTopic(state, topic.id, '2030-01-05');
  state = deleteSubject(state, subject.id);

  assert.equal(state.subjects.length, 0);
  assert.equal(state.topics.length, 0);
  assert.equal(state.plan.length, 0);
  assert.equal(state.sessions.length, 0);
  assert.equal(state.exams.length, 0);
  // Every remaining reference points at an existing entity.
  for (const t of state.topics) {
    assert.ok(state.subjects.some((s) => s.id === t.subjectId), 'topic subject exists');
  }
  for (const p of state.plan) {
    assert.ok(state.topics.some((t) => t.id === p.topicId), 'plan topic exists');
  }
});
