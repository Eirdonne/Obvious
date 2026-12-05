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

const contentEl = document.getElementById('content');
const tooltipEl = document.getElementById('tooltip');
const sidebarEl = document.getElementById('sidebar');
const emptyEl = document.getElementById('empty-state');
const translationEl = document.getElementById('translation-column');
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
const reader = createReader({ contentEl, tooltipEl, sidebarEl, translationEl, storage });

function showEl(el, show) { el.hidden = !show; }

// ------------------------------------------------------------------ home

function showHome() {
  showEl(homeEl, true);
  showEl(contentEl, false);
  showEl(emptyEl, false);
  renderHomeList();
}

function showEmpty() {
  showEl(homeEl, false);
  showEl(emptyEl, true);
  showEl(contentEl, false);
}

function showReader() {
  showEl(homeEl, false);
  showEl(emptyEl, false);
  showEl(contentEl, true);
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
  for (const doc of docs) {
    const row = document.createElement('div');
    row.className = 'home-row';

    const open = document.createElement('button');
    open.className = 'home-open';
    open.innerHTML = `<strong></strong><span class="home-meta"></span>`;
    open.querySelector('strong').textContent = doc.title;
    open.querySelector('.home-meta').textContent =
      `page ${doc.lastPage} of ${doc.pages} · saved ${new Date(doc.lastOpenedAt).toLocaleDateString()}`;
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

backBtn.addEventListener('click', () => {
  // Bookmark the position before leaving.
  if (reader.hasDocument() && reader.getDocId()) {
    const pos = reader.position();
    storage.saveBookmark(reader.getDocId(), pos);
    storage.touchDoc(reader.getDocId(), { lastPage: pos.page });
  }
  showHome();
});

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
  if (e.key === 'Escape' && anyPanelOpen(panelState)) {
    togglePanel('settings', false);
    togglePanel('words', false);
  }
});

function syncSettingsPanel() {
  const s = storage.getSettings();
  document.getElementById('set-line-height').value = String(s.lineHeight);
  document.getElementById('set-line-height-val').textContent = s.lineHeight.toFixed(2);
  document.getElementById('set-font-serif').checked = s.fontFamily === 'serif';
  document.getElementById('set-font-sans').checked = s.fontFamily === 'sans';
  document.getElementById('set-ink').value = s.readingInk || '#3a2f28';
  document.getElementById('set-translation').checked = s.translationColumn;
  document.getElementById('set-reflow').checked = s.reflow;
}

settingsPanel.addEventListener('input', () => {
  const lineHeight = parseFloat(document.getElementById('set-line-height').value);
  const fontFamily = document.getElementById('set-font-sans').checked ? 'sans' : 'serif';
  const readingInk = document.getElementById('set-ink').value;
  const translationColumn = document.getElementById('set-translation').checked;
  const reflow = document.getElementById('set-reflow').checked;
  document.getElementById('set-line-height-val').textContent = lineHeight.toFixed(2);

  storage.saveSettings({ lineHeight, fontFamily, readingInk, translationColumn, reflow });
  applySettingsTo(contentEl, storage.getSettings());
  reader.setTranslationColumn(translationColumn);
});

// ------------------------------------------------------ saved words panel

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

async function runInitialSync() {
  if (!supabaseClient) return;
  try {
    const { createSync } = await import('./api/sync.js');
    const sync = createSync({ storage, supabase: supabaseClient });
    const { pushed, applied } = await sync.initialSync();
    console.info(`sync: pushed ${pushed}, applied ${applied}`);
    // Re-render whatever is on screen with the synced data.
    if (!homeEl.hidden) renderHomeList();
  } catch (err) {
    console.error('sync failed:', err.message);
  }
}

// ------------------------------------------------------------------ boot

// Text hygiene landed after v2 shipped: documents stored with leaked
// matched-content tags migrate to sanitized content-addressed ids here,
// highlights and bookmarks moving with them (see migrateSanitizedDocs).
storage.migrateSanitizedDocs(sanitizeExtractedText);

updateAuthButton();
if (storage.listDocs().length) showHome();
else showEmpty();
