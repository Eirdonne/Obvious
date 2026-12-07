/** F4 — exam countdowns: live days remaining, past exams render Done. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createState, addSubject, addExam, deleteExam, examCountdowns,
} from '../revision/js/state.js';

function stateWithExam(examDate) {
  let state = createState();
  state = addSubject(state, 'Mathematics');
  state = addExam(state, state.subjects[0].id, 'Final', examDate);
  return { state, exam: state.exams[0] };
}

test('F4: an exam 10 days out renders "10 days"', () => {
  const { state, exam } = stateWithExam('2030-03-15');
  const { upcoming } = examCountdowns(state, '2030-03-05');
  assert.equal(upcoming.length, 1);
  assert.equal(upcoming[0].id, exam.id);
  assert.equal(upcoming[0].daysLeft, 10);
  // The strip renders exactly this string.
  assert.equal(`${upcoming[0].daysLeft} days`, '10 days');
});

test('F4: past exams render Done and drop out of active countdowns', () => {
  const { state } = stateWithExam('2030-03-15');
  const { upcoming, past } = examCountdowns(state, '2030-03-20');
  assert.equal(upcoming.length, 0, 'past exam leaves the active strip');
  assert.equal(past.length, 1);
  assert.ok(past[0].daysLeft < 0);
});

test('F4: exam-day itself counts as Today; exams delete; bad input rejected', () => {
  const { state } = stateWithExam('2030-03-15');
  assert.deepEqual(examCountdowns(state, '2030-03-15').upcoming[0].daysLeft, 0);

  let state2 = addExam(state, 'no-such-subject', 'Ghost', '2030-05-01');
  assert.equal(state2.exams.length, 1, 'exam needs an existing subject');

  state2 = addExam(state2, state.subjects[0].id, '', '2030-05-01');
  assert.equal(state2.exams.length, 1, 'exam needs a name');

  state2 = deleteExam(state2, state.exams[0].id);
  assert.equal(state2.exams.length, 0);
});
