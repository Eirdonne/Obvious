/** F5 — daily plan: schedule ahead, Today vs Tomorrow separation. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState, addSubject, addTopic } from '../revision/js/state.js';
import {
  scheduleTopic, removePlanEntry, setPlanEntryDone, todayView, planBoard,
} from '../revision/js/plan.js';
import { addDays } from '../revision/js/state.js';

function stateWithTopic() {
  let state = createState();
  state = addSubject(state, 'Mathematics');
  state = addTopic(state, state.subjects[0].id, 'Integrals');
  return { state, topic: state.topics[0] };
}

test('F5: a topic scheduled for tomorrow shows tomorrow, not today', () => {
  const { state: s0, topic } = stateWithTopic();
  const today = '2026-12-07';
  const tomorrow = addDays(today, 1);

  const state = scheduleTopic(s0, topic.id, tomorrow);
  assert.equal(todayView(state, today).length, 0, 'not in today plan');
  assert.equal(todayView(state, tomorrow).length, 1, 'in tomorrow plan');
  assert.equal(todayView(state, tomorrow)[0].topic.name, 'Integrals');
});

test('F5: check-off flips state and entries can be removed', () => {
  const { state: s0, topic } = stateWithTopic();
  const today = '2026-12-07';
  let state = scheduleTopic(s0, topic.id, today);
  const entry = state.plan[0];

  state = setPlanEntryDone(state, entry.id, true);
  assert.equal(state.plan[0].done, true);
  assert.equal(todayView(state, today)[0].entry.done, true);

  state = removePlanEntry(state, entry.id);
  assert.equal(state.plan.length, 0);
});

test('F5: plan board lays out a 7-day window with entries attached', () => {
  const { state: s0, topic } = stateWithTopic();
  const today = '2026-12-07';
  let state = scheduleTopic(s0, topic.id, addDays(today, 2));
  state = scheduleTopic(state, topic.id, addDays(today, 40)); // outside window

  const days = planBoard(state, today, 7);
  assert.equal(days.length, 7);
  assert.equal(days[0].date, today);
  assert.equal(days[2].entries.length, 1);
  assert.equal(days[2].entries[0].topic.id, topic.id);
  const inside = days.reduce((n, d) => n + d.entries.length, 0);
  assert.equal(inside, 1, 'entries outside the window are not shown');
});

test('F5: scheduling the same topic twice on one date is a no-op', () => {
  const { state: s0, topic } = stateWithTopic();
  const once = scheduleTopic(s0, topic.id, '2026-12-09');
  const twice = scheduleTopic(once, topic.id, '2026-12-09');
  assert.equal(twice, once);
});
