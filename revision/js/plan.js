/**
 * Plan — pure planning logic for Revision.
 *
 * Scheduling, the Today view, the plan board and the day rollover are all
 * pure functions over state: inputs in, new state out. Date strings are
 * local `YYYY-MM-DD` and compare lexicographically.
 */

import { nextId } from './state.js';

/**
 * Schedule a topic onto a date. Idempotent — re-scheduling the same topic
 * for the same date is a no-op. Accepts any date (today, future, past).
 */
export function scheduleTopic(state, topicId, date) {
  if (!date) return state;
  if (!state.topics.some((t) => t.id === topicId)) return state;
  const exists = state.plan.some((p) => p.topicId === topicId && p.date === date);
  if (exists) return state;
  const entry = { id: nextId(state, 'p'), topicId, date, done: false };
  return { ...state, plan: [...state.plan, entry] };
}

export function removePlanEntry(state, entryId) {
  return { ...state, plan: state.plan.filter((p) => p.id !== entryId) };
}

/** Check off / un-check a plan entry. */
export function setPlanEntryDone(state, entryId, done) {
  return {
    ...state,
    plan: state.plan.map((p) => (p.id === entryId ? { ...p, done } : p)),
  };
}

/** Entries scheduled on a given date, checked-off last for scannability. */
export function entriesForDate(state, date) {
  return state.plan
    .filter((p) => p.date === date)
    .sort((a, b) => Number(a.done) - Number(b.done));
}

/** The Today view: today's entries with their topics attached. */
export function todayView(state, today) {
  return entriesForDate(state, today).map((entry) => ({
    entry,
    topic: state.topics.find((t) => t.id === entry.topicId) || null,
  }));
}

/**
 * Rollover: on a new day, any plan entry dated before today that was not
 * checked off moves to today, keeping its topic link. Completed entries
 * stay where they happened (history); future entries are untouched.
 * Idempotent — safe to run on every load.
 *
 * @returns {{state: object, moved: number}} new state and how many entries moved
 */
export function rollover(state, today) {
  let moved = 0;
  const plan = state.plan.map((entry) => {
    if (entry.done || entry.date >= today) return entry;
    moved += 1;
    return { ...entry, date: today };
  });
  return moved === 0 ? { state, moved } : { state: { ...state, plan }, moved };
}

/**
 * Plan board data: consecutive days from `startIso` (usually today) for
 * `dayCount` columns, each with its entries and topic names attached.
 */
export function planBoard(state, startIso, dayCount) {
  const byDate = new Map();
  for (let i = 0; i < dayCount; i += 1) {
    const [y, m, d] = startIso.split('-').map(Number);
    const dt = new Date(y, m - 1, d + i);
    const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    byDate.set(iso, []);
  }
  for (const entry of state.plan) {
    if (byDate.has(entry.date)) byDate.get(entry.date).push(entry);
  }
  return [...byDate.entries()].map(([date, entries]) => ({
    date,
    entries: entries.map((entry) => ({ ...entry, topic: state.topics.find((t) => t.id === entry.topicId) || null })),
  }));
}
