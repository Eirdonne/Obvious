/**
 * Timer — pure study-timer logic for Revision.
 *
 * All timing flows through an injected `nowMs` (the clock lives at the
 * edge, in app.js and tests). Timer state rides inside the app state so a
 * reload mid-session resumes instead of losing the run.
 *
 * Timer shape: { topicId: string|null, startedAt: number,
 *                accumulatedMs: number, pausedAt: number|null }
 * - topicId null = unassigned study
 * - accumulatedMs = ms banked before the current (or last) run
 * - pausedAt non-null means paused (elapsed stops growing)
 */

import { nextId } from './state.js';

/**
 * Start a new session on a topic (or unassigned with null). Overwrites any
 * existing timer — app.js stops a running session first if one is live.
 */
export function startTimer(state, topicId, nowMs) {
  return { ...state, timer: { topicId, startedAt: nowMs, accumulatedMs: 0, pausedAt: null } };
}

export function pauseTimer(state, nowMs) {
  const timer = state.timer;
  if (!timer || timer.pausedAt !== null) return state;
  return {
    ...state,
    timer: {
      ...timer,
      accumulatedMs: timer.accumulatedMs + (nowMs - timer.startedAt),
      pausedAt: nowMs,
    },
  };
}

export function resumeTimer(state, nowMs) {
  const timer = state.timer;
  if (!timer || timer.pausedAt === null) return state;
  return { ...state, timer: { ...timer, startedAt: nowMs, pausedAt: null } };
}

/** Milliseconds elapsed across runs, honouring a paused state. */
export function elapsedMs(timer, nowMs) {
  if (!timer) return 0;
  const runMs = timer.pausedAt !== null ? 0 : nowMs - timer.startedAt;
  return timer.accumulatedMs + Math.max(0, runMs);
}

/** `mm:ss` for the timer pill display. */
export function formatElapsed(ms) {
  const totalSec = Math.floor(ms / 1000);
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/**
 * Stop the session: bank elapsed time, clear the timer and produce the
 * session record { topicId, date, minutes }. Minutes are rounded, so a
 * 3-second run logs 0 minutes and a 3-minute run logs 3 — the elapsed
 * seconds are honestly reported either way via the pill while running.
 *
 * @returns {{state: object, session: object}} new state and the logged session
 */
export function stopTimer(state, nowMs, today) {
  const timer = state.timer;
  if (!timer) return { state, session: null };
  const minutes = Math.round(elapsedMs(timer, nowMs) / 60000);
  const session = { id: nextId(state, 'n'), topicId: timer.topicId, date: today, minutes };
  return { state: { ...state, timer: null, sessions: [...state.sessions, session] }, session };
}
