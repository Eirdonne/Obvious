/**
 * App entry — wires import controls (PDF picker, paste dialog), PDF
 * extraction with page-by-page progress and clean cancel, the document
 * registry (save / resume / home list), the customization panel, the
 * saved-words list, and optional Supabase auth + sync into the reader.
 */

import { ingestText, ingestPaged, pageItemsToText, joinPages, sanitizeExtractedText } from './import.js';
import { createReader, applySettingsTo } from './reader.js';
import { createStorage, memoryStorage } from './storage.js';
import { readSyncConfig } from './api/sync.js';
import { panelToggle, anyPanelOpen } from './panels.js';
import { attachTts } from './tts.js';
import { deckFrom, statsFor, emphasizeOccurrence } from './flashcards.js';
import {
  drillableVerbs,
  buildDrillDeck,
  drillAnswerRow,
  markVerbsUnknown,
} from './drill.js';
import { fullTable, extractStem } from './conjugations/engine.js';
import { progressFraction, statsForDoc, bookmarksByPage } from './dashboard.js';

const contentEl = document.getElementById('content');
const tooltipEl = document.getElementById('tooltip');
const sidebarEl = document.getElementById('sidebar');
const emptyEl = document.getElementById('empty-state');
const homeListEl = document.getElementById('home-list');
const homeEl = document.getElementById('home');
const pdfInput = document.getElementById('pdf-input');
const pasteBtns = [...document.querySelectorAll('.paste-open')];
const pasteDialog = document.getElementById('paste-dialog');
const pasteArea = document.getElementById('paste-area');
const pasteConfirm = document.getElementById('paste-confirm');
const pasteCancel = document.getElementById('paste-cancel');
const progressEl = document.getElementById('progress');
const progressText = document.getElementById('progress-text');
const progressCancel = document.getElementById('progress-cancel');
const importError = document.getElementById('import-error');
const backBtn = document.getElementById('back-btn');
const gearBtn = document.getElementById('settings-btn');
const settingsPanel = document.getElementById('settings-panel');
const wordsBtn = document.getElementById('words-btn');
const wordsPanel = document.getElementById('words-panel');
const authBtn = document.getElementById('auth-btn');
const authDialog = document.getElementById('auth-dialog');
const authEmail = document.getElementById('auth-email');
const authPassword = document.getElementById('auth-password');
const authSignIn = document.getElementById('auth-signin');
const authSignUp = document.getElementById('auth-signup');
const authCancel = document.getElementById('auth-cancel');
const authMessage = document.getElementById('auth-message');

const storage = createStorage(typeof localStorage !== 'undefined' ? localStorage : memoryStorage());
const reader = createReader({ contentEl, tooltipEl, sidebarEl, storage, onLocalWrite: mirror });

// Read-aloud (browser speech synthesis): Play/Stop + Pause/Resume in the
// topbar, word highlighting with centered auto-scroll, word-click
// repositioning while speaking. Stopped on doc switch, home, flashcards,
// Escape and pagehide (the last one inside attachTts).
const tts = attachTts({
  reader,
  contentEl,
  playBtn: document.getElementById('tts-btn'),
  pauseBtn: document.getElementById('tts-pause'),
  unavailableEl: document.getElementById('tts-unavailable'),
});

function showEl(el, show) { el.hidden = !show; }

const islandZone = document.getElementById('island-zone');
const islandEl = document.getElementById('island');

/** The island only makes sense with a document open — the reader view
 *  shows the hover zone; every other view hides both. */
function setIslandVisible(visible) {
  islandZone.hidden = !visible;
  islandEl.hidden = !visible;
  if (!visible) islandEl.classList.remove('open');
  else renderIsland();
}

// ------------------------------------------------------------------ home

function showHome() {
  showEl(homeEl, true);
  showEl(contentEl, false);
  showEl(emptyEl, false);
  setIslandVisible(false);
  renderHomeList();
}

function showEmpty() {
  showEl(homeEl, false);
  showEl(emptyEl, true);
  showEl(contentEl, false);
  setIslandVisible(false);
}

function showReader() {
  showEl(homeEl, false);
  showEl(emptyEl, false);
  showEl(contentEl, true);
  setIslandVisible(true);
}

function renderHomeList() {
  homeListEl.textContent = '';
  const docs = storage.listDocs();
  if (!docs.length) {
    const p = document.createElement('p');
    p.className = 'home-empty';
    p.textContent = 'No saved documents yet — import a PDF or paste text to begin.';
    homeListEl.appendChild(p);
    return;
  }
  const allWords = storage.getSavedWords();
  for (const doc of docs) {
    const row = document.createElement('div');
    row.className = 'home-row';

    const open = document.createElement('button');
    open.className = 'home-open';
    open.innerHTML = `<strong></strong><span class="home-meta"></span>` +
      `<span class="progress-track"><span class="progress-fill"></span></span>` +
      `<span class="fc-stats"></span>`;
    open.querySelector('strong').textContent = doc.title;
    open.querySelector('.home-meta').textContent =
      `page ${doc.lastPage} of ${doc.pages} · saved ${new Date(doc.lastOpenedAt).toLocaleDateString()}`;
    // Per-book reading progress (registry: lastPage / pages).
    open.querySelector('.progress-fill').style.width =
      `${Math.round(progressFraction(doc.lastPage, doc.pages) * 100)}%`;
    // Per-book flashcard stats (grades on saved words from this doc).
    const s = statsFor(statsForDoc(allWords, doc.id));
    open.querySelector('.fc-stats').textContent =
      `${s.toReview} to review · ${s.known} known`;
    open.addEventListener('click', () => openDoc(doc.id, { resume: false }));
    row.appendChild(open);

    const del = document.createElement('button');
    del.className = 'home-delete';
    del.textContent = '✕';
    del.title = 'Delete document';
    del.addEventListener('click', () => {
      if (window.confirm(`Delete “${doc.title}” and its highlights?`)) {
        storage.deleteDoc(doc.id);
        renderHomeList();
      }
    });
    row.appendChild(del);

    homeListEl.appendChild(row);
  }
}

function openDoc(id, { resume }) {
  const doc = storage.getDoc(id);
  if (!doc) return;
  const bm = storage.getBookmark(id);
  if (resume && bm) {
    const go = window.confirm(`Resume at page ${bm.page}?`);
    if (!go) {
      // Start from page 1 but keep the bookmark.
      launchDoc(doc, { page: 1, scroll: 0 });
      return;
    }
    launchDoc(doc, bm);
    return;
  }
  launchDoc(doc, bm ?? { page: 1, scroll: 0 });
}

function launchDoc(doc, position) {
  tts.stop();
  reader.load(doc.paragraphs, { id: doc.id, pages: doc.pageOfPara ?? [] });
  reader.restorePosition(position);
  showReader();
  storage.touchDoc(doc.id, { lastPage: position.page ?? 1 });
}

// ------------------------------------------------------------ PDF import

let importAbort = null;

async function importPdf(file) {
  const pdfjs = await import('../vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '../vendor/pdf.worker.min.mjs';
  const buf = await file.arrayBuffer();

  let doc;
  try {
    doc = await pdfjs.getDocument({ data: buf }).promise;
  } catch (err) {
    importError.textContent = 'Could not open this PDF — it may be corrupted or DRM-protected.';
    showEl(importError, true);
    return;
  }

  const pageTexts = [];
  importAbort = { cancelled: false };
  showEl(progressEl, true);
  showEl(importError, false);

  for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
    if (importAbort.cancelled) {
      showEl(progressEl, false);
      return; // keep previous document
    }
    progressText.textContent = `extracting page ${pageNum} of ${doc.numPages}…`;
    try {
      const page = await doc.getPage(pageNum);
      const tc = await page.getTextContent();
      pageTexts.push(pageItemsToText(tc.items));
    } catch (err) {
      showEl(progressEl, false);
      importError.textContent = `Failed to extract page ${pageNum}: ${err.message}`;
      showEl(importError, true);
      return;
    }
  }

  showEl(progressEl, false);
  const settings = storage.getSettings();
  const joined = joinPages(pageTexts);
  const { paragraphs, pageOfPara } = ingestPaged(joined, { reflow: settings.reflow });
  if (!paragraphs.length) {
    importError.textContent = 'No selectable text found — this looks like a scan. OCR is out of scope.';
    showEl(importError, true);
    return;
  }

  const title = file.name.replace(/\.pdf$/i, '');
  const { id, created } = storage.saveDoc({
    title,
    paragraphs,
    pageOfPara,
    pages: doc.numPages,
  });

  // Re-import of a known document offers to resume at its bookmark.
  const bm = storage.getBookmark(id);
  if (!created && bm) {
    const resume = window.confirm(`Resume at page ${bm.page}?`);
    launchDoc(storage.getDoc(id), resume ? bm : { page: 1, scroll: 0 });
  } else {
    launchDoc(storage.getDoc(id), { page: 1, scroll: 0 });
  }
}

progressCancel.addEventListener('click', () => {
  if (importAbort) importAbort.cancelled = true;
});

pdfInput.addEventListener('change', () => {
  const file = pdfInput.files[0];
  if (file) importPdf(file);
  pdfInput.value = '';
});

// ----------------------------------------------------------- paste import

pasteBtns.forEach((b) => b.addEventListener('click', () => pasteDialog.showModal()));
pasteCancel.addEventListener('click', () => pasteDialog.close());
pasteConfirm.addEventListener('click', () => {
  const settings = storage.getSettings();
  const paragraphs = ingestText(pasteArea.value, { reflow: settings.reflow });
  if (!paragraphs.length) {
    importError.textContent = 'Nothing to import — paste some Spanish text first.';
    showEl(importError, true);
    return;
  }
  pasteDialog.close();
  pasteArea.value = '';
  const { id } = storage.saveDoc({
    title: paragraphs[0].split('\n')[0].slice(0, 60) || 'Pasted text',
    paragraphs,
    pageOfPara: paragraphs.map(() => 1),
    pages: 1,
  });
  launchDoc(storage.getDoc(id), { page: 1, scroll: 0 });
});

// ------------------------------------------------------- back / home nav

function goHome() {
  tts.stop();
  // Bookmark the position before leaving.
  if (reader.hasDocument() && reader.getDocId()) {
    const pos = reader.position();
    storage.saveBookmark(reader.getDocId(), pos);
    storage.touchDoc(reader.getDocId(), { lastPage: pos.page });
    mirror('bookmarks', reader.getDocId());
  }
  if (storage.listDocs().length) showHome();
  else showEmpty();
}

// The back button and the home icon share one exit path.
backBtn.addEventListener('click', goHome);
document.getElementById('home-btn').addEventListener('click', goHome);

// ------------------------------------------------------ panels (settings + words)

// One state object drives both panels: at most one open, closed from the
// nav toggle, the panel's × button, or Escape.
let panelState = { settings: false, words: false };

function applyPanels() {
  showEl(settingsPanel, panelState.settings);
  showEl(wordsPanel, panelState.words);
}

function togglePanel(which, open) {
  panelState = panelToggle(panelState, which, open);
  if (panelState.settings) syncSettingsPanel();
  if (panelState.words) renderWordsPanel();
  applyPanels();
}

const settingsClose = document.getElementById('settings-close');
const wordsClose = document.getElementById('words-close');

gearBtn.addEventListener('click', () => togglePanel('settings', !panelState.settings));
wordsBtn.addEventListener('click', () => togglePanel('words', !panelState.words));
settingsClose.addEventListener('click', () => togglePanel('settings', false));
wordsClose.addEventListener('click', () => togglePanel('words', false));
document.addEventListener('keydown', (e) => {
  // Escape always stops read-aloud — speech never outlives its view.
  if (e.key === 'Escape') tts.stop();
  if (e.key === 'Escape' && anyPanelOpen(panelState)) {
    togglePanel('settings', false);
    togglePanel('words', false);
  }
  if (e.key === 'Escape' && !fcEl.hidden) closeFlashcards();
});

function syncSettingsPanel() {
  const s = storage.getSettings();
  document.getElementById('set-line-height').value = String(s.lineHeight);
  document.getElementById('set-line-height-val').textContent = s.lineHeight.toFixed(2);
  document.getElementById('set-font-serif').checked = s.fontFamily === 'serif';
  document.getElementById('set-font-sans').checked = s.fontFamily === 'sans';
  document.getElementById('set-ink').value = s.readingInk || '#3a2f28';
  document.getElementById('set-reflow').checked = s.reflow;
}

settingsPanel.addEventListener('input', () => {
  const lineHeight = parseFloat(document.getElementById('set-line-height').value);
  const fontFamily = document.getElementById('set-font-sans').checked ? 'sans' : 'serif';
  const readingInk = document.getElementById('set-ink').value;
  const reflow = document.getElementById('set-reflow').checked;
  document.getElementById('set-line-height-val').textContent = lineHeight.toFixed(2);

  storage.saveSettings({ lineHeight, fontFamily, readingInk, reflow });
  applySettingsTo(contentEl, storage.getSettings());
  mirror('settings', 'all');
});

// ------------------------------------------------------------- flashcards

// Full-page view over the saved-word deck: flip to reveal, grade and
// advance, reverse sides, reset everything. Grades live on saved-word
// rows (D2) and mirror through the existing saved_words sync row.
const fcEl = document.getElementById('flashcards');
const fcStackEl = document.getElementById('fc-stack');
const fcListEl = document.getElementById('fc-list');
const fcCounterEl = document.getElementById('fc-counter');
const fcReverseEl = document.getElementById('fc-reverse');
const fcKnownBtn = document.getElementById('fc-known');
const fcNotKnownBtn = document.getElementById('fc-not-known');
const fcResetBtn = document.getElementById('fc-reset');
const fcCloseBtn = document.getElementById('fc-close');
const fcModeCardsBtn = document.getElementById('fc-mode-cards');
const fcModeListBtn = document.getElementById('fc-mode-list');
const fcModeDrillBtn = document.getElementById('fc-mode-drill');

let fcDeck = [];
let fcIndex = 0;
let fcMode = 'cards'; // 'cards' | 'list' | 'drill'
let drillDeck = []; // current drill session: one prompt per drillable verb
let drillIndex = 0;
let fcReturn = 'home'; // view to restore on close: 'home' | 'empty' | 'reader'

function openFlashcards() {
  tts.stop();
  fcReturn = !homeEl.hidden ? 'home' : (!emptyEl.hidden ? 'empty' : 'reader');
  fcIndex = 0;
  fcReverseEl.checked = storage.getSettings().flashcardsReverse;
  showEl(fcEl, true);
  showEl(homeEl, false);
  showEl(emptyEl, false);
  showEl(contentEl, false);
  setIslandVisible(false);
  renderFlashcards();
}

function closeFlashcards() {
  showEl(fcEl, false);
  if (fcReturn === 'reader') showReader();
  else if (fcReturn === 'empty') showEmpty();
  else showHome();
}

document.getElementById('flashcards-btn').addEventListener('click', () => {
  togglePanel('words', false);
  openFlashcards();
});
fcCloseBtn.addEventListener('click', closeFlashcards);

function setFcMode(mode) {
  fcMode = mode;
  fcModeCardsBtn.classList.toggle('active', mode === 'cards');
  fcModeListBtn.classList.toggle('active', mode === 'list');
  fcModeDrillBtn.classList.toggle('active', mode === 'drill');
  renderFlashcards();
}
fcModeCardsBtn.addEventListener('click', () => setFcMode('cards'));
fcModeListBtn.addEventListener('click', () => setFcMode('list'));
fcModeDrillBtn.addEventListener('click', () => setFcMode('drill'));

fcReverseEl.addEventListener('change', () => {
  // The reverse direction is a persisted reader setting (spec default:
  // English front; the toggle keeps whichever side was chosen last).
  storage.saveSettings({ flashcardsReverse: fcReverseEl.checked });
  fcIndex = 0;
  mirror('settings', 'all');
  renderFlashcards();
});

function gradeCurrent(grade) {
  if (fcMode === 'drill') {
    // Drill grades write the same grade/gradedAt fields as flashcards (D7):
    // one grade per word, sync and stats come free.
    const drill = drillDeck[drillIndex];
    if (!drill) return;
    storage.setWordGrade(drill.word, grade);
    mirror('saved_words', 'all');
    drillIndex += 1;
    renderFlashcards();
    return;
  }
  const card = fcDeck[fcIndex];
  if (!card) return;
  storage.setWordGrade(card.word, grade);
  mirror('saved_words', 'all');
  advance();
}

function advance() {
  fcIndex += 1;
  renderFlashcards();
}

fcKnownBtn.addEventListener('click', () => gradeCurrent('known'));
fcNotKnownBtn.addEventListener('click', () => gradeCurrent('not_known'));

fcResetBtn.addEventListener('click', () => {
  if (fcMode === 'drill') {
    // Same destructive-confirm pattern; drill verbs share flashcard grades (D7).
    if (!confirm('Mark every drillable verb as not known? These grades are shared with the flashcards.')) return;
    storage.saveSavedWords(markVerbsUnknown(storage.getSavedWords()));
    drillDeck = [];
    drillIndex = 0;
    mirror('saved_words', 'all');
    renderFlashcards();
    return;
  }
  // Same destructive-confirm pattern as document deletion.
  if (!confirm('Reset the grade of every saved word? This cannot be undone.')) return;
  storage.resetAllGrades();
  fcIndex = 0;
  mirror('saved_words', 'all');
  renderFlashcards();
});

function renderFlashcards() {
  if (fcMode === 'drill') {
    renderDrill();
    return;
  }
  setDrillControlsEnabled(true);
  const words = storage.getSavedWords();
  fcDeck = deckFrom(words, fcReverseEl.checked);
  const s = statsFor(words);
  fcIndex = Math.min(fcIndex, Math.max(0, fcDeck.length - 1));

  fcCounterEl.textContent = fcDeck.length
    ? `Card ${fcIndex + 1} of ${fcDeck.length} — ${s.toReview} to review · ${s.known} known`
    : `0 to review · 0 known`;

  fcStackEl.textContent = '';
  fcStackEl.hidden = fcMode !== 'cards';
  fcListEl.hidden = fcMode !== 'list';

  if (!fcDeck.length) {
    const p = document.createElement('p');
    p.className = 'home-empty';
    p.textContent = 'No saved words yet — click a word in the reader and press “Save word”.';
    (fcMode === 'cards' ? fcStackEl : fcListEl).appendChild(p);
    return;
  }

  if (fcMode === 'list') {
    for (const w of words) {
      const row = document.createElement('div');
      row.className = 'fc-row';
      const word = document.createElement('span');
      word.className = 'fc-row-word';
      word.textContent = w.word;
      const gloss = document.createElement('span');
      gloss.className = 'fc-row-gloss';
      gloss.textContent = w.gloss || '';
      const badge = document.createElement('span');
      badge.className = `fc-badge ${w.grade ?? 'none'}`;
      badge.textContent = w.grade === 'known' ? 'known' : w.grade === 'not_known' ? 'not known' : '—';
      row.append(word, gloss, badge);
      fcListEl.appendChild(row);
    }
    return;
  }

  if (fcIndex >= fcDeck.length) {
    // Last card graded — summary replaces the stack.
    const box = document.createElement('div');
    box.className = 'fc-card';
    const inner = document.createElement('div');
    inner.className = 'fc-face';
    const label = document.createElement('span');
    label.className = 'fc-face-label';
    label.textContent = 'Deck complete';
    const text = document.createElement('span');
    text.className = 'fc-face-text';
    text.textContent = `${s.known} known · ${s.notKnown} not known · ${s.ungraded} ungraded`;
    const again = document.createElement('button');
    again.className = 'btn';
    again.textContent = 'Review again';
    again.addEventListener('click', () => { fcIndex = 0; renderFlashcards(); });
    inner.append(label, text, again);
    box.appendChild(inner);
    fcStackEl.appendChild(box);
    return;
  }

  const card = fcDeck[fcIndex];
  const box = document.createElement('div');
  box.className = 'fc-card';
  const inner = document.createElement('div');
  inner.className = 'fc-card-inner';

  const frontFace = document.createElement('div');
  frontFace.className = 'fc-face front';
  const frontLabel = document.createElement('span');
  frontLabel.className = 'fc-face-label';
  frontLabel.textContent = fcReverseEl.checked ? 'Español' : 'English';
  const frontText = document.createElement('span');
  frontText.className = 'fc-face-text';
  frontText.textContent = card.front;
  frontFace.append(frontLabel, frontText);
  if (card.glossMissing) {
    const hint = document.createElement('span');
    hint.className = 'fc-face-hint';
    hint.textContent = 'No English gloss yet — look the word up in the reader to fill it in.';
    frontFace.appendChild(hint);
  }

  const backFace = document.createElement('div');
  backFace.className = 'fc-face back';
  const backLabel = document.createElement('span');
  backLabel.className = 'fc-face-label';
  backLabel.textContent = fcReverseEl.checked ? 'English' : 'Español';
  const backText = document.createElement('span');
  backText.className = 'fc-face-text';
  backText.textContent = card.back;
  backFace.append(backLabel, backText);

  // Context sentence rides the Spanish face (front when reversed, back
  // otherwise) with the saved occurrence bolded. Old saves without a
  // context render unchanged.
  if (card.context) {
    const spanishFace = fcReverseEl.checked ? frontFace : backFace;
    const block = document.createElement('span');
    block.className = 'fc-face-context';
    for (const seg of emphasizeOccurrence(card.context, card.word, card.contextIndex)) {
      const node = document.createElement(seg.bold ? 'strong' : 'span');
      node.textContent = seg.text;
      block.appendChild(node);
    }
    spanishFace.appendChild(block);
  }

  inner.append(frontFace, backFace);
  box.appendChild(inner);
  box.addEventListener('click', () => box.classList.toggle('flipped'));
  fcStackEl.appendChild(box);
}

// ------------------------------------------------------------- drill mode

function setDrillControlsEnabled(on) {
  fcKnownBtn.disabled = !on;
  fcNotKnownBtn.disabled = !on;
  fcResetBtn.disabled = !on;
}

/**
 * Drill card: random saved verb + tense prompt, click reveals the full
 * conjugation table (fullTable shape + conj-* CSS vocabulary), grading via
 * the shared .fc-actions buttons (D7).
 */
function renderDrill() {
  const words = storage.getSavedWords();
  const pool = drillableVerbs(words);
  const s = statsFor(words);
  fcStackEl.textContent = '';
  fcStackEl.hidden = false;
  fcListEl.hidden = true;

  if (!pool.length) {
    // Honest empty state — controls disabled, no silent no-ops.
    setDrillControlsEnabled(false);
    fcCounterEl.textContent = `0 drillable verbs — ${s.known} known · ${s.notKnown} not known`;
    const p = document.createElement('p');
    p.className = 'home-empty';
    p.textContent = 'No saved verbs to drill yet — save a verb from the reader sidebar, then come back.';
    fcStackEl.appendChild(p);
    return;
  }
  setDrillControlsEnabled(true);

  if (drillIndex >= drillDeck.length) {
    if (drillDeck.length) {
      // Deck exhausted: every drillable verb has been shown this session.
      const box = document.createElement('div');
      box.className = 'fc-card';
      const inner = document.createElement('div');
      inner.className = 'fc-face';
      const label = document.createElement('span');
      label.className = 'fc-face-label';
      label.textContent = 'Drill complete';
      const text = document.createElement('span');
      text.className = 'fc-face-text';
      text.textContent = `${s.known} known · ${s.notKnown} not known`;
      const again = document.createElement('button');
      again.className = 'btn';
      again.textContent = 'Shuffle again';
      again.addEventListener('click', () => { drillDeck = []; drillIndex = 0; renderFlashcards(); });
      inner.append(label, text, again);
      box.appendChild(inner);
      fcStackEl.appendChild(box);
      return;
    }
    drillDeck = buildDrillDeck(words);
    drillIndex = 0;
  }

  const card = drillDeck[drillIndex];
  fcCounterEl.textContent = `Drill ${drillIndex + 1} of ${drillDeck.length} — ${s.known} known · ${s.notKnown} not known`;

  const box = document.createElement('div');
  box.className = 'fc-card fc-drill';
  const inner = document.createElement('div');
  inner.className = 'fc-face';

  const label = document.createElement('span');
  label.className = 'fc-face-label';
  label.textContent = card.tenseLabel;

  // Verb head with the dark-red stem treatment from the sidebar.
  const text = document.createElement('span');
  text.className = 'fc-face-text';
  const { stem, suffix } = extractStem(card.lemma);
  const stemEl = document.createElement('span');
  stemEl.className = 'stem';
  stemEl.textContent = stem;
  const suffixEl = document.createElement('span');
  suffixEl.textContent = suffix;
  text.append(stemEl, suffixEl);

  // Context sentence when the save carried one (same treatment as cards).
  if (card.context) {
    const block = document.createElement('span');
    block.className = 'fc-face-context';
    for (const seg of emphasizeOccurrence(card.context, card.word, card.contextIndex)) {
      const node = document.createElement(seg.bold ? 'strong' : 'span');
      node.textContent = seg.text;
      block.appendChild(node);
    }
    inner.appendChild(block);
  }

  const hint = document.createElement('span');
  hint.className = 'fc-face-hint';
  hint.textContent = 'Click to reveal the conjugation';

  // The answer: the full conjugation table, target tense's rows highlighted.
  const tableWrap = document.createElement('div');
  tableWrap.className = 'fc-drill-table';
  tableWrap.hidden = true;
  const conj = fullTable(card.lemma, null);
  if (conj) {
    for (const group of conj.groups) {
      const g = document.createElement('div');
      g.className = 'conj-group';
      const h = document.createElement('h3');
      h.textContent = group.name;
      g.appendChild(h);
      for (const row of group.rows) {
        const r = document.createElement('div');
        r.className = 'conj-row' + (row.label === card.tenseLabel ? ' highlighted' : '');
        const lbl = document.createElement('span');
        lbl.className = 'conj-label';
        lbl.textContent = row.label;
        const forms = document.createElement('span');
        forms.className = 'conj-forms';
        forms.textContent = (Array.isArray(row.forms) ? row.forms : [row.forms]).join(' · ');
        r.append(lbl, forms);
        g.appendChild(r);
      }
      tableWrap.appendChild(g);
    }
  } else {
    tableWrap.textContent = 'No conjugation table available for this form.';
  }

  box.addEventListener('click', () => {
    tableWrap.hidden = !tableWrap.hidden;
    hint.textContent = tableWrap.hidden ? 'Click to reveal the conjugation' : 'Click to hide';
  });

  inner.append(label, text, hint);
  box.appendChild(inner);
  box.appendChild(tableWrap);
  fcStackEl.appendChild(box);
}

// --------------------------------------------------------- bookmark island

// Left-anchored bar holding the doc's named bookmarks. Reveals on pointer
// hover over the left edge strip (or on focus, for keyboard parity) and
// hides on pointer-leave. The auto-resume bookmark stays a separate,
// unlisted control (D3).
const islandListEl = document.getElementById('island-list');

function renderIsland() {
  islandListEl.textContent = '';
  const docId = reader.getDocId?.();
  if (!docId) return;
  const list = bookmarksByPage(storage.getNamedBookmarks(docId));
  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'island-empty';
    p.textContent = 'No bookmarks yet.';
    islandListEl.appendChild(p);
    return;
  }
  for (const bm of list) {
    const row = document.createElement('div');
    row.className = 'island-row';

    // Icon click renames.
    const icon = document.createElement('button');
    icon.className = 'island-icon';
    icon.textContent = '🔖';
    icon.title = 'Rename bookmark';
    icon.addEventListener('click', () => {
      const name = prompt('Rename bookmark', bm.name);
      if (name === null) return;
      storage.renameNamedBookmark(docId, bm.id, name);
      mirror('bookmarks', docId);
      renderIsland();
    });

    // Row click jumps.
    const jump = document.createElement('button');
    jump.className = 'island-jump';
    jump.textContent = bm.name;
    jump.title = `Jump to ${bm.name}`;
    jump.addEventListener('click', () => {
      reader.restorePosition({ page: bm.page, scroll: bm.scroll });
      islandEl.classList.remove('open');
    });

    const page = document.createElement('span');
    page.className = 'island-page';
    page.textContent = `p. ${bm.page}`;

    row.append(icon, jump, page);
    islandListEl.appendChild(row);
  }
}

document.getElementById('island-add').addEventListener('click', () => {
  const docId = reader.getDocId?.();
  if (!docId) return;
  const pos = reader.position();
  const name = prompt('Bookmark name', `Page ${pos.page}`);
  if (name === null) return;
  storage.addNamedBookmark(docId, { name, page: pos.page, scroll: pos.scroll });
  mirror('bookmarks', docId);
  renderIsland();
});

islandZone.addEventListener('pointerenter', () => islandEl.classList.add('open'));
islandEl.addEventListener('pointerleave', () => islandEl.classList.remove('open'));
// Keyboard parity: focus reveals, focus-out hides.
islandEl.addEventListener('focusin', () => islandEl.classList.add('open'));
islandEl.addEventListener('focusout', (e) => {
  if (!islandEl.contains(e.relatedTarget)) islandEl.classList.remove('open');
});

// ------------------------------------------------------------- saved words panel

function renderWordsPanel() {
  const list = document.getElementById('words-list');
  list.textContent = '';
  const words = storage.getSavedWords();
  if (!words.length) {
    const p = document.createElement('p');
    p.className = 'home-empty';
    p.textContent = 'No saved words yet — click a word in the reader and press “Save word”.';
    list.appendChild(p);
    return;
  }
  for (const w of words) {
    const row = document.createElement('div');
    row.className = 'word-row';
    const main = document.createElement('div');
    main.className = 'word-main';
    const strong = document.createElement('strong');
    strong.textContent = w.word;
    main.appendChild(strong);
    if (w.lemma && w.lemma !== w.word) {
      const lem = document.createElement('span');
      lem.className = 'word-lemma';
      lem.textContent = ` ← ${w.lemma}`;
      main.appendChild(lem);
    }
    const gloss = document.createElement('div');
    gloss.className = 'word-gloss';
    gloss.textContent = w.gloss || '';
    row.appendChild(main);
    row.appendChild(gloss);
    const del = document.createElement('button');
    del.className = 'home-delete';
    del.textContent = '✕';
    del.title = 'Remove from list';
    del.addEventListener('click', () => {
      storage.removeSavedWord(w.word);
      renderWordsPanel();
      mirror('saved_words', 'all');
    });
    row.appendChild(del);
    list.appendChild(row);
  }
}

// ------------------------------------------------------------------ auth

const syncConfig = readSyncConfig();
let supabaseClient = null;
let currentUser = null;

if (syncConfig) {
  import('../vendor/supabase/supabase.mjs')
    .then(({ createClient }) => {
      supabaseClient = createClient(syncConfig.url, syncConfig.anonKey, {
        auth: { persistSessionInLocalStorage: true },
      });
      supabaseClient.auth.getSession().then(({ data }) => {
        currentUser = data?.session?.user ?? null;
        updateAuthButton();
      });
      supabaseClient.auth.onAuthStateChange((_event, session) => {
        currentUser = session?.user ?? null;
        updateAuthButton();
      });
    })
    .catch((err) => console.error('sync disabled:', err.message));
}

function updateAuthButton() {
  authBtn.textContent = currentUser
    ? `Sign out (${currentUser.email})`
    : 'Sign in';
}

authBtn.addEventListener('click', async () => {
  if (!syncConfig) {
    authMessage.textContent = 'Sync is not configured on this server — the app works fully without it.';
    authDialog.showModal();
    return;
  }
  if (!supabaseClient) return;
  if (currentUser) {
    await supabaseClient.auth.signOut();
    currentUser = null;
    updateAuthButton();
    return;
  }
  authMessage.textContent = '';
  authDialog.showModal();
});

authCancel.addEventListener('click', () => authDialog.close());

authSignIn.addEventListener('click', async () => {
  authMessage.textContent = 'Signing in…';
  const { error } = await supabaseClient.auth.signInWithPassword({
    email: authEmail.value,
    password: authPassword.value,
  });
  if (error) { authMessage.textContent = error.message; return; }
  authDialog.close();
  await runInitialSync();
});

authSignUp.addEventListener('click', async () => {
  authMessage.textContent = 'Creating account…';
  const { error } = await supabaseClient.auth.signUp({
    email: authEmail.value,
    password: authPassword.value,
  });
  if (error) { authMessage.textContent = error.message; return; }
  authMessage.textContent = 'Check your email for the confirmation link, then sign in.';
});

// One sync instance for the session; created lazily at the first sign-in.
let sync = null;

async function runInitialSync() {
  if (!supabaseClient) return;
  try {
    if (!sync) {
      const { createSync } = await import('./api/sync.js');
      sync = createSync({ storage, supabase: supabaseClient });
    }
    const { pushed, applied } = await sync.initialSync();
    console.info(`sync: pushed ${pushed}, applied ${applied}`);
    // Re-render whatever is on screen with the synced data.
    if (!homeEl.hidden) renderHomeList();
    if (!fcEl.hidden) renderFlashcards();
    if (panelState.words) renderWordsPanel();
  } catch (err) {
    console.error('sync failed:', err.message);
  }
}

// Mirror local writes to the cloud while signed in. v2 exported this path
// but never called it — sign-in ran initialSync once and nothing else
// ever pushed. Every local write below mirrors through here.
function mirror(table, key) {
  if (!sync || !currentUser) return;
  sync.mirrorWrite(table, key).catch((err) => console.error('sync:', err.message));
}

// Reconnect: flush whatever queued while offline.
window.addEventListener('online', () => {
  if (!sync) return;
  sync.setOnline(true);
  if (!currentUser) return;
  sync.flushQueue()
    .then((n) => { if (n) console.info(`sync: flushed ${n} queued writes`); })
    .catch((err) => console.error('sync flush failed:', err.message));
});
window.addEventListener('offline', () => { if (sync) sync.setOnline(false); });

// ------------------------------------------------------------------ boot

// Text hygiene landed after v2 shipped: documents stored with leaked
// matched-content tags migrate to sanitized content-addressed ids here,
// highlights and bookmarks moving with them (see migrateSanitizedDocs).
const migrated = storage.migrateSanitizedDocs(sanitizeExtractedText);
if (migrated.length) {
  console.info(`[lectura] migrated ${migrated.length} document(s) to sanitized ids:`,
    migrated.map((m) => m.oldId.slice(0, 8) + '… → ' + m.newId.slice(0, 8) + '…').join(', '));
}

updateAuthButton();
if (storage.listDocs().length) showHome();
else showEmpty();
