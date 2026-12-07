/**
 * State — pure state model for Revision.
 *
 * Every transition takes the current state and returns a new one: no I/O,
 * no mutation of inputs. Persistence lives in storage.js, DOM wiring in
 * app.js. Date strings are local-time `YYYY-MM-DD` so plans compare
 * lexicographically and survive reloads.
 */

export const SCHEMA_VERSION = 1;

export const TOPIC_STATUSES = ['not-started', 'in-progress', 'done'];

/** Fresh, empty application state. */
export function createState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    subjects: [],
    topics: [],
    sessions: [],
    exams: [],
    plan: [],
    timer: null,
  };
}

/** Local-date `YYYY-MM-DD` for a Date — matches what the user sees on the clock. */
export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** `n` days after an ISO date string (month-end safe via Date rollover). */
export function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + n);
  return toISODate(dt);
}

/** Whole days from `fromIso` to `toIso` (positive when toIso is later). */
export function daysBetween(fromIso, toIso) {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const from = new Date(fy, fm - 1, fd);
  const to = new Date(ty, tm - 1, td);
  return Math.round((to - from) / 86400000);
}

/**
 * Smallest unused id with the given prefix, e.g. `s3` when s1/s2 exist.
 * Deterministic so tests need no randomness.
 */
export function nextId(state, prefix) {
  let max = 0;
  for (const list of [state.subjects, state.topics, state.sessions, state.exams, state.plan]) {
    for (const item of list) {
      const n = typeof item.id === 'string' && item.id.startsWith(prefix)
        ? Number(item.id.slice(prefix.length))
        : NaN;
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return `${prefix}${max + 1}`;
}

// ------------------------------------------------------------- subjects

export function addSubject(state, name) {
  const trimmed = name.trim();
  if (!trimmed) return state;
  const subject = { id: nextId(state, 's'), name: trimmed };
  return { ...state, subjects: [...state.subjects, subject] };
}

export function renameSubject(state, subjectId, name) {
  const trimmed = name.trim();
  if (!trimmed) return state;
  return {
    ...state,
    subjects: state.subjects.map((s) => (s.id === subjectId ? { ...s, name: trimmed } : s)),
  };
}

/**
 * Delete a subject and everything hanging off it — its topics plus the
 * plan entries, sessions and exams that reference them. Nothing survives
 * pointing at a removed id.
 */
export function deleteSubject(state, subjectId) {
  const topicIds = new Set(state.topics.filter((t) => t.subjectId === subjectId).map((t) => t.id));
  return {
    ...state,
    subjects: state.subjects.filter((s) => s.id !== subjectId),
    topics: state.topics.filter((t) => t.subjectId !== subjectId),
    plan: state.plan.filter((p) => !topicIds.has(p.topicId)),
    sessions: state.sessions.filter((se) => !topicIds.has(se.topicId)),
    exams: state.exams.filter((e) => e.subjectId !== subjectId),
    timer: state.timer && state.timer.topicId && topicIds.has(state.timer.topicId) ? null : state.timer,
  };
}

// --------------------------------------------------------------- topics

export function addTopic(state, subjectId, name) {
  const trimmed = name.trim();
  if (!trimmed) return state;
  if (!state.subjects.some((s) => s.id === subjectId)) return state;
  const topic = { id: nextId(state, 't'), subjectId, name: trimmed, status: 'not-started', percent: 0 };
  return { ...state, topics: [...state.topics, topic] };
}

/** Edit a topic's name; empty names are rejected (state unchanged). */
export function renameTopic(state, topicId, name) {
  const trimmed = name.trim();
  if (!trimmed) return state;
  return {
    ...state,
    topics: state.topics.map((t) => (t.id === topicId ? { ...t, name: trimmed } : t)),
  };
}

/** Set topic status; unknown statuses are rejected. */
export function setTopicStatus(state, topicId, status) {
  if (!TOPIC_STATUSES.includes(status)) return state;
  return {
    ...state,
    topics: state.topics.map((t) => (t.id === topicId ? { ...t, status } : t)),
  };
}

/** Optional percent-complete; clamped to 0–100 and rounded to an integer. */
export function setTopicPercent(state, topicId, percent) {
  const n = Math.round(Number(percent));
  if (!Number.isFinite(n)) return state;
  const clamped = Math.min(100, Math.max(0, n));
  return {
    ...state,
    topics: state.topics.map((t) => (t.id === topicId ? { ...t, percent: clamped } : t)),
  };
}

export function deleteTopic(state, topicId) {
  return {
    ...state,
    topics: state.topics.filter((t) => t.id !== topicId),
    plan: state.plan.filter((p) => p.topicId !== topicId),
    sessions: state.sessions.filter((se) => se.topicId !== topicId),
    exams: state.exams,
    timer: state.timer && state.timer.topicId === topicId ? null : state.timer,
  };
}

/** Computed subject summary, e.g. { done: 4, total: 7 } → "4/7 done". */
export function subjectProgress(state, subjectId) {
  const topics = state.topics.filter((t) => t.subjectId === subjectId);
  return { done: topics.filter((t) => t.status === 'done').length, total: topics.length };
}

// -------------------------------------------------------------- exams

export function addExam(state, subjectId, name, date) {
  const trimmed = name.trim();
  if (!trimmed || !date) return state;
  if (!state.subjects.some((s) => s.id === subjectId)) return state;
  const exam = { id: nextId(state, 'e'), subjectId, name: trimmed, date };
  return { ...state, exams: [...state.exams, exam] };
}

export function deleteExam(state, examId) {
  return { ...state, exams: state.exams.filter((e) => e.id !== examId) };
}

/**
 * Exams split for the countdown strip: upcoming first (sorted by date),
 * past exams after — they render "Done" and leave the active strip.
 */
export function examCountdowns(state, today) {
  const withDays = state.exams.map((e) => ({ ...e, daysLeft: daysBetween(today, e.date) }));
  const upcoming = withDays
    .filter((e) => e.daysLeft >= 0)
    .sort((a, b) => a.date.localeCompare(b.date));
  const past = withDays.filter((e) => e.daysLeft < 0).sort((a, b) => b.date.localeCompare(a.date));
  return { upcoming, past };
}

// ------------------------------------------------------------- sessions

/** Session log for one topic, most recent first. */
export function topicSessions(state, topicId) {
  return state.sessions
    .filter((s) => s.topicId === topicId)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.id > a.id ? 1 : -1));
}
