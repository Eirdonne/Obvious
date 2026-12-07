/**
 * App — DOM wiring for Revision.
 *
 * All logic lives in the pure modules (state, plan, timer); this file only
 * reads inputs, calls transitions, persists and renders. The clock and
 * setInterval are the sole side effects here.
 */

import {
  createState, toISODate, addDays,
  addSubject, renameSubject, deleteSubject,
  addTopic, renameTopic, setTopicStatus, setTopicPercent, deleteTopic,
  subjectProgress, topicSessions,
  addExam, deleteExam, examCountdowns,
} from './state.js';
import { createStorage } from './storage.js';
import {
  scheduleTopic, removePlanEntry, setPlanEntryDone,
  todayView, rollover, planBoard,
} from './plan.js';
import {
  startTimer, pauseTimer, resumeTimer, stopTimer, elapsedMs, formatElapsed,
} from './timer.js';

const storage = createStorage(window.localStorage);
let state = storage.loadState();

const today = () => toISODate(new Date());

function persist() {
  const ok = storage.saveState(state);
  document.getElementById('storage-warning').hidden = ok;
}

// -------------------------------------------------------------- helpers

/** Build an element with attributes and children (textContent-safe). */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v);
  }
  for (const child of children) {
    if (child == null) continue;
    node.append(child instanceof Node ? child : document.createTextNode(child));
  }
  return node;
}

function topicById(id) {
  return state.topics.find((t) => t.id === id) || null;
}

function topicLabel(id) {
  const topic = topicById(id);
  if (!topic) return 'Unassigned';
  const subject = state.subjects.find((s) => s.id === topic.subjectId);
  return subject ? `${subject.name} — ${topic.name}` : topic.name;
}

// -------------------------------------------------------------- views

function showView(name) {
  for (const section of document.querySelectorAll('.view')) {
    section.hidden = section.id !== `view-${name}`;
  }
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === name);
  });
}

// -------------------------------------------------------------- today

function renderToday() {
  const list = document.getElementById('today-list');
  const empty = document.getElementById('today-empty');
  const entries = todayView(state, today());
  list.replaceChildren();
  empty.hidden = entries.length > 0;
  document.getElementById('today-date').textContent =
    new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

  for (const { entry, topic } of entries) {
    const row = el('div', { class: `card entry-card${entry.done ? ' entry-done' : ''}` },
      el('button', {
        class: `check-btn${entry.done ? ' checked' : ''}`,
        title: entry.done ? 'Mark not done' : 'Check off',
        'aria-label': entry.done ? 'Mark not done' : 'Check off',
        onclick: () => {
          state = setPlanEntryDone(state, entry.id, !entry.done);
          persist();
          render();
        },
      }, entry.done ? '✓' : ''),
      el('div', { class: 'entry-body' },
        el('span', { class: 'entry-title' }, topic ? topic.name : 'Unknown topic'),
        el('span', { class: 'entry-sub' }, topic ? state.subjects.find((s) => s.id === topic.subjectId)?.name ?? '' : '')),
      el('button', {
        class: 'icon-btn',
        title: 'Remove from plan',
        'aria-label': 'Remove from plan',
        onclick: () => {
          state = removePlanEntry(state, entry.id);
          persist();
          render();
        },
      }, '✕'),
    );
    list.append(row);
  }
}

// -------------------------------------------------------------- plan

function renderPlan() {
  const board = document.getElementById('plan-board');
  const empty = document.getElementById('plan-empty');
  board.replaceChildren();

  const days = planBoard(state, today(), 7);
  const totalEntries = days.reduce((n, day) => n + day.entries.length, 0);
  empty.hidden = totalEntries > 0;

  for (const day of days) {
    const dateObj = new Date(...day.date.split('-').map((n, i) => (i === 1 ? Number(n) - 1 : Number(n))));
    const label = dateObj.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    const col = el('div', { class: `plan-day${day.date === today() ? ' is-today' : ''}` },
      el('div', { class: 'plan-day-head' },
        el('span', { class: 'plan-day-title' }, label),
        el('button', {
          class: 'icon-btn',
          title: 'Schedule selected topic here',
          'aria-label': `Schedule selected topic on ${label}`,
          onclick: () => scheduleFromBoard(day.date),
        }, '+')),
    );
    for (const entry of day.entries) {
      col.append(el('div', { class: `plan-chip${entry.done ? ' entry-done' : ''}` },
        el('span', { class: 'plan-chip-title' }, entry.topic ? entry.topic.name : 'Unknown topic'),
        el('span', { class: 'plan-chip-actions' },
          el('button', {
            class: 'icon-btn',
            title: entry.done ? 'Mark not done' : 'Check off',
            'aria-label': entry.done ? 'Mark not done' : 'Check off',
            onclick: () => {
              state = setPlanEntryDone(state, entry.id, !entry.done);
              persist();
              render();
            },
          }, entry.done ? '↺' : '✓'),
          el('button', {
            class: 'icon-btn',
            title: 'Remove',
            'aria-label': 'Remove entry',
            onclick: () => {
              state = removePlanEntry(state, entry.id);
              persist();
              render();
            },
          }, '✕'))));
    }
    board.append(col);
  }
}

function scheduleFromBoard(date) {
  const topicId = document.getElementById('plan-topic').value || null;
  if (!topicId) return;
  state = scheduleTopic(state, topicId, date);
  persist();
  render();
}

// -------------------------------------------------------------- subjects

function renderSubjects() {
  const wrap = document.getElementById('subjects-list');
  const empty = document.getElementById('subjects-empty');
  wrap.replaceChildren();
  empty.hidden = state.subjects.length > 0;

  for (const subject of state.subjects) {
    wrap.append(subjectCard(subject));
  }
}

function subjectCard(subject) {
  const { done, total } = subjectProgress(state, subject.id);
  const topics = state.topics.filter((t) => t.subjectId === subject.id);

  const card = el('div', { class: 'card subject-card' },
    el('div', { class: 'subject-head' },
      el('h3', { class: 'subject-name' }, subject.name),
      el('span', { class: 'badge' }, total > 0 ? `${done}/${total} done` : 'No topics yet'),
      el('span', { class: 'spacer' }),
      el('button', {
        class: 'icon-btn',
        title: 'Rename subject',
        'aria-label': `Rename ${subject.name}`,
        onclick: (e) => beginInlineRename(e.currentTarget.closest('.subject-head').querySelector('.subject-name'), subject),
      }, '✎'),
      el('button', {
        class: 'icon-btn',
        title: 'Delete subject (removes its topics, plans and exams)',
        'aria-label': `Delete ${subject.name}`,
        onclick: () => {
          if (!window.confirm(`Delete "${subject.name}" and all its topics, plans and exams?`)) return;
          state = deleteSubject(state, subject.id);
          persist();
          render();
        },
      }, '🗑')),
    el('div', { class: 'progress-track', role: 'progressbar', 'aria-valuenow': total ? Math.round((done / total) * 100) : 0, 'aria-valuemin': '0', 'aria-valuemax': '100' },
      el('div', { class: 'progress-fill', style: `width:${total ? Math.round((done / total) * 100) : 0}%` })),
  );

  for (const topic of topics) {
    card.append(topicRow(topic));
  }
  card.append(el('form', { class: 'inline-form topic-form', onsubmit: (e) => {
    e.preventDefault();
    const input = e.target.querySelector('input');
    state = addTopic(state, subject.id, input.value);
    persist();
    render();
  } },
  el('input', { type: 'text', placeholder: 'Add topic…', 'aria-label': `New topic in ${subject.name}`, required: '' }),
  el('button', { type: 'submit', class: 'btn btn-sm' }, 'Add')));

  return card;
}

function beginInlineRename(nameEl, subject) {
  const input = el('input', { type: 'text', class: 'rename-input', value: subject.name, 'aria-label': 'Subject name' });
  const commit = () => {
    state = renameSubject(state, subject.id, input.value);
    persist();
    render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commit();
    if (e.key === 'Escape') render();
  });
  input.addEventListener('blur', commit);
  nameEl.replaceWith(input);
  input.focus();
  input.select();
}

function topicRow(topic) {
  const sessions = topicSessions(state, topic.id);
  const totalMin = sessions.reduce((n, s) => n + s.minutes, 0);

  return el('div', { class: 'topic-row' },
    el('span', { class: 'topic-name' }, topic.name),
    el('select', {
      class: 'status-select',
      'aria-label': `Status of ${topic.name}`,
      onchange: (e) => {
        state = setTopicStatus(state, topic.id, e.target.value);
        persist();
        render();
      },
    },
    ...['not-started', 'in-progress', 'done'].map((s) => {
      const opt = el('option', { value: s },
        s === 'not-started' ? 'Not started' : s === 'in-progress' ? 'In progress' : 'Done');
      if (s === topic.status) opt.selected = true;
      return opt;
    })),
    el('label', { class: 'percent-label' },
      el('input', {
        type: 'range', min: '0', max: '100', step: '5', value: String(topic.percent ?? 0),
        'aria-label': `Percent complete for ${topic.name}`,
        oninput: (e) => {
          state = setTopicPercent(state, topic.id, e.target.value);
          persist();
          e.target.closest('.topic-row').querySelector('.percent-value').textContent = `${e.target.value}%`;
        },
        onchange: () => render(),
      }),
      el('span', { class: 'percent-value' }, `${topic.percent ?? 0}%`)),
    el('button', {
      class: 'btn btn-sm',
      title: `Schedule ${topic.name} for a date`,
      onclick: () => {
        state = scheduleTopic(state, topic.id, window.prompt(`Date for "${topic.name}" (YYYY-MM-DD):`, addDays(today(), 1)) || '');
        persist();
        render();
      },
    }, 'Plan'),
    el('details', { class: 'session-log' },
      el('summary', {}, `${sessions.length} session${sessions.length === 1 ? '' : 's'} · ${totalMin} min`),
      el('ul', {}, ...sessions.slice(0, 10).map((s) => el('li', {}, `${s.date} — ${s.minutes} min`)))),
    el('button', {
      class: 'icon-btn',
      title: 'Delete topic',
      'aria-label': `Delete ${topic.name}`,
      onclick: () => {
        state = deleteTopic(state, topic.id);
        persist();
        render();
      },
    }, '🗑'));
}

// -------------------------------------------------------------- exams

function renderExams() {
  const list = document.getElementById('exam-list');
  const pastWrap = document.getElementById('exams-past-wrap');
  const pastList = document.getElementById('exams-past');
  const empty = document.getElementById('exams-empty');
  const { upcoming, past } = examCountdowns(state, today());

  list.replaceChildren();
  pastList.replaceChildren();
  empty.hidden = state.exams.length > 0;
  pastWrap.hidden = past.length === 0;

  for (const exam of upcoming) {
    const days = exam.daysLeft;
    const countdown = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days`;
    list.append(examCard(exam, countdown, false));
  }
  for (const exam of past) {
    pastList.append(examCard(exam, 'Done', true));
  }
}

function examCard(exam, countdown, isPast) {
  const subject = state.subjects.find((s) => s.id === exam.subjectId);
  return el('div', { class: `card exam-card${isPast ? ' exam-past' : ''}` },
    el('div', { class: 'entry-body' },
      el('span', { class: 'entry-title' }, exam.name),
      el('span', { class: 'entry-sub' }, `${subject ? subject.name : ''} · ${exam.date}`)),
    el('span', { class: `badge${isPast ? '' : ' badge-accent'}` }, countdown),
    el('button', {
      class: 'icon-btn',
      title: 'Delete exam',
      'aria-label': `Delete ${exam.name}`,
      onclick: () => {
        state = deleteExam(state, exam.id);
        persist();
        render();
      },
    }, '🗑'));
}

// -------------------------------------------------------------- timer

const timerEls = () => ({
  topic: document.getElementById('timer-topic'),
  display: document.getElementById('timer-display'),
  start: document.getElementById('timer-start'),
  pause: document.getElementById('timer-pause'),
  resume: document.getElementById('timer-resume'),
  stop: document.getElementById('timer-stop'),
});

function renderTimer() {
  const els = timerEls();
  const running = state.timer && state.timer.pausedAt === null;
  const active = Boolean(state.timer);

  els.display.textContent = formatElapsed(elapsedMs(state.timer, Date.now()));
  els.start.hidden = active;
  els.pause.hidden = !running;
  els.resume.hidden = !(active && !running);
  els.stop.hidden = !active;
  els.topic.disabled = active;
}

function tickTimer() {
  if (state.timer) timerEls().display.textContent = formatElapsed(elapsedMs(state.timer, Date.now()));
}

function wireTimer() {
  const els = timerEls();
  els.start.addEventListener('click', () => {
    const topicId = els.topic.value || null;
    state = startTimer(state, topicId, Date.now());
    persist();
    renderTimer();
  });
  els.pause.addEventListener('click', () => {
    state = pauseTimer(state, Date.now());
    persist();
    renderTimer();
  });
  els.resume.addEventListener('click', () => {
    state = resumeTimer(state, Date.now());
    persist();
    renderTimer();
  });
  els.stop.addEventListener('click', () => {
    const result = stopTimer(state, Date.now(), today());
    state = result.state;
    persist();
    render();
  });
  setInterval(tickTimer, 1000);
}

// -------------------------------------------------------- topic pickers

function renderTopicPickers() {
  const groups = new Map();
  for (const subject of state.subjects) {
    const topics = state.topics.filter((t) => t.subjectId === subject.id);
    if (topics.length) groups.set(subject.name, topics);
  }

  for (const selectId of ['timer-topic', 'plan-topic']) {
    const select = document.getElementById(selectId);
    const previous = select.value;
    select.replaceChildren(
      el('option', { value: '' }, selectId === 'timer-topic' ? 'Unassigned' : 'Pick a topic…'),
      ...[...groups.entries()].map(([subjectName, topics]) =>
        el('optgroup', { label: subjectName },
          ...topics.map((t) => {
            const opt = el('option', { value: t.id }, t.name);
            if (t.id === previous) opt.selected = true;
            return opt;
          }))),
    );
  }

  const examSubject = document.getElementById('exam-subject');
  const prevSubject = examSubject.value;
  examSubject.replaceChildren(
    el('option', { value: '' }, 'Subject…'),
    ...state.subjects.map((s) => {
      const opt = el('option', { value: s.id }, s.name);
      if (s.id === prevSubject) opt.selected = true;
      return opt;
    }));
}

// -------------------------------------------------------------- render

function render() {
  renderTopicPickers();
  renderToday();
  renderPlan();
  renderSubjects();
  renderExams();
  renderTimer();
}

// -------------------------------------------------------------- boot

document.getElementById('main-nav').addEventListener('click', (e) => {
  const btn = e.target.closest('.nav-btn');
  if (btn) showView(btn.dataset.view);
});

document.getElementById('today-list').addEventListener('click', (e) => {
  const goto = e.target.closest('[data-goto]');
  if (goto) showView(goto.dataset.goto);
});

document.getElementById('subject-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('subject-name');
  state = addSubject(state, input.value);
  input.value = '';
  persist();
  render();
});

document.getElementById('plan-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const topicId = document.getElementById('plan-topic').value;
  const date = document.getElementById('plan-date').value;
  state = scheduleTopic(state, topicId, date);
  persist();
  render();
});

document.getElementById('exam-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const subjectId = document.getElementById('exam-subject').value;
  const name = document.getElementById('exam-name').value;
  const date = document.getElementById('exam-date').value;
  state = addExam(state, subjectId, name, date);
  document.getElementById('exam-name').value = '';
  document.getElementById('exam-date').value = '';
  persist();
  render();
});

wireTimer();

// Rollover on load: unfinished past entries move to today (idempotent).
const rolled = rollover(state, today());
if (rolled.moved > 0) {
  state = rolled.state;
  persist();
}

const dateInput = document.getElementById('plan-date');
dateInput.value = dateInput.min = today();

showView('today');
render();
