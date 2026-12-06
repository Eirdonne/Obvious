/**
 * Reader — renders the document as a column of tokenized word spans,
 * preserves scroll position across re-renders, and wires hover/click
 * events to the cursor-anchored tooltip and sidebar.
 *
 * v2 adds: stable token position identity (`docId:paraIndex:wordIndex`)
 * for highlights, settings application (line height / font family / ink),
 * and a saved-words action.
 */

import { tokenize, normalizeWord, occurrenceIndexOf } from './tokenizer.js';
import { lemmatize } from './lemmatizer.js';
import { identifyForm, fullTable, extractStem } from './conjugations/engine.js';
import { createDictionary, tooltipParts } from './api/dictionary.js';
import { attachTooltip } from './tooltip.js';
import { defaultSettings } from './storage.js';
import { genderOf } from './data/gender.js';
import { relatedFor, shouldShowRelated } from './related.js';

export function createReader({
  contentEl,
  tooltipEl,
  sidebarEl,
  onStatus,
  storage = null,
  onLocalWrite = null, // (table, key) — fired after local writes so app.js can mirror them
}) {
  const dict = createDictionary({ storage: typeof localStorage !== 'undefined' ? localStorage : null });
  let paragraphs = [];
  let pageOfPara = [];
  let docId = null;
  let scrollSave = 0;
  let settings = { ...defaultSettings() };
  let highlights = new Map(); // pos → true
  let wordIndexById = new Map(); // span → wordIndex within its paragraph
  let wordClickHook = null; // set by app.js (TTS repositioning); runs after the sidebar opens

  // ------------------------------------------------------------- rendering

  function render() {
    scrollSave = contentEl.scrollTop;
    contentEl.textContent = '';
    wordIndexById = new Map();

    paragraphs.forEach((para, paraIndex) => {
      const p = document.createElement('p');
      let wordIndex = 0;
      for (const tok of tokenize(para)) {
        if (tok.type === 'word') {
          const span = document.createElement('span');
          span.className = 'word';
          span.textContent = tok.text;
          span.dataset.para = String(paraIndex);
          span.dataset.wordIndex = String(wordIndex);
          span.dataset.pos = `${docId ?? 'doc'}:${paraIndex}:${wordIndex}`;
          wordIndexById.set(span, wordIndex);
          if (highlights.has(span.dataset.pos)) span.classList.add('highlighted');
          p.appendChild(span);
          wordIndex++;
        } else if (tok.type === 'space') {
          // Soft-wrap newlines inside a paragraph render as line breaks.
          if (tok.text.includes('\n')) {
            for (const ch of tok.text) {
              p.appendChild(ch === '\n'
                ? document.createElement('br')
                : document.createTextNode(' '));
            }
          } else {
            p.appendChild(document.createTextNode(tok.text));
          }
        } else {
          p.appendChild(document.createTextNode(tok.text));
        }
      }
      contentEl.appendChild(p);
    });

    contentEl.scrollTop = scrollSave;
  }

  // ------------------------------------------------------------- settings

  /** Apply settings to the reader DOM. Pure mapping, testable via applySettingsTo. */
  function applySettings() {
    applySettingsTo(contentEl, settings);
  }

  // ------------------------------------------------------------- tooltip

  let tooltipTimer = null;
  let tooltipWord = null;

  function hideTooltip() {
    clearTimeout(tooltipTimer);
    tooltipEl.classList.remove('visible');
    tooltipWord = null;
  }

  async function showTooltip(span) {
    const word = normalizeWord(span.textContent);
    if (!word) return;
    tooltipWord = word;

    const verbInfo = identifyForm(word);
    // Dictionaries index lemmas, not inflected forms — look up the lemma for verbs.
    const lookupKey = verbInfo ? verbInfo.lemma : word;
    const cached = dict._cacheGet(lookupKey);
    if (cached) {
      paintTooltip(word, { status: 'ok', entry: cached }, verbInfo);
      return;
    }

    // Not cached: subtle placeholder, then update in place when it lands.
    tooltipEl.textContent = '…';
    tooltipEl.classList.add('visible');

    const result = await dict.lookup(lookupKey);
    if (tooltipWord !== word) return; // hover moved on
    paintTooltip(word, result, verbInfo);
  }

  function paintTooltip(word, result, verbInfo) {
    const entry = result.status === 'ok' ? result.entry : null;
    // Gender colors nouns only, keyed on the lemma (inflected plurals and
    // adjective forms resolve through the lemmatizer).
    const lemma = verbInfo?.lemma || lemmatize(word)[0] || word;
    const parts = tooltipParts({ word, entry, verbInfo, gender: genderOf(lemma) });
    tooltipEl.classList.remove('gender-f', 'gender-m');
    if (parts.plain) {
      tooltipEl.textContent = parts.main;
    } else {
      tooltipEl.textContent = '';
      const main = document.createElement('span');
      main.className = 'tooltip-word';
      main.textContent = parts.main;
      tooltipEl.appendChild(main);
      if (parts.pos) {
        const pos = document.createElement('span');
        pos.className = 'tooltip-pos';
        pos.textContent = parts.pos;
        tooltipEl.appendChild(pos);
      }
      if (parts.gender) tooltipEl.classList.add(`gender-${parts.gender}`);
    }
    tooltipEl.classList.add('visible');
  }

  // ------------------------------------------------------------- sidebar

  function openSidebar(span) {
    const word = normalizeWord(span.textContent);
    if (word) openSidebarFor(word, span);
  }

  function openSidebarFor(word, span = null) {
    if (!word) return;
    const verbInfo = identifyForm(word);
    const lemma = verbInfo?.lemma || lemmatize(word)[0] || word;
    sidebarEl.innerHTML = '';

    const close = document.createElement('button');
    close.className = 'sidebar-close';
    close.textContent = '×';
    close.addEventListener('click', hideSidebar);
    sidebarEl.appendChild(close);

    const head = document.createElement('h2');
    head.className = 'sidebar-word';
    const stemInfo = extractStem(lemma);
    if (verbInfo) {
      // Root dark red, ending normal.
      const s = document.createElement('span');
      s.className = 'stem';
      s.textContent = stemInfo.stem;
      const e = document.createElement('span');
      e.textContent = stemInfo.suffix + ((verbInfo.pronominal || stemInfo.pronominal) ? 'se' : '');
      head.appendChild(s);
      head.appendChild(e);
    } else {
      head.textContent = lemma;
    }
    sidebarEl.appendChild(head);

    const sub = document.createElement('div');
    sub.className = 'sidebar-sub';
    sub.textContent = verbInfo
      ? `${word} — ${verbInfo.tenseLabel}${verbInfo.person && verbInfo.person !== '—' ? ', ' + verbInfo.person : ''}`
      : word;
    sidebarEl.appendChild(sub);

    // Gloss (async, fills in).
    const glossEl = document.createElement('div');
    glossEl.className = 'sidebar-gloss';
    glossEl.textContent = '…';
    sidebarEl.appendChild(glossEl);
    // Dictionaries index lemmas — look up the lemma for verb forms.
    dict.lookup(verbInfo ? verbInfo.lemma : word).then((result) => {
      if (result.status === 'ok' && result.entry.found) {
        glossEl.textContent = '';
        for (const s of result.entry.senses.slice(0, 3)) {
          const line = document.createElement('p');
          line.textContent = (s.partOfSpeech ? s.partOfSpeech + ' — ' : '') + s.definitions[0];
          glossEl.appendChild(line);
        }
      } else if (verbInfo) {
        glossEl.textContent = 'verb — conjugation below (no gloss available)';
      } else {
        glossEl.textContent = 'not in dictionary';
      }
    });

    // Save-word action — collects into the revision list.
    const saveBtn = document.createElement('button');
    saveBtn.className = 'btn sidebar-save-word';
    saveBtn.textContent = '★ Save word';
    saveBtn.addEventListener('click', () => {
      // Capture the source paragraph (the sentence the word lives in) so the
      // flashcard can show it. Only word-loaded views with a source span
      // have one — related-word saves omit context (no source sentence).
      let context;
      let contextIndex;
      if (span) {
        const para = paragraphs[Number(span.dataset.para)];
        if (typeof para === 'string') {
          context = para;
          contextIndex = occurrenceIndexOf(para, Number(span.dataset.wordIndex));
        }
      }
      saveWord({ word, lemma, gloss: glossEl.textContent.trim(), docId, context, contextIndex });
      saveBtn.textContent = '★ Saved';
      saveBtn.disabled = true;
    });
    sidebarEl.appendChild(saveBtn);

    // Highlight toggle for this word occurrence (word-loaded views without
    // a source span — related-word navigation — skip it).
    if (span) {
      const hlBtn = document.createElement('button');
      hlBtn.className = 'btn sidebar-highlight';
      const pos = span.dataset.pos;
      const isHl = highlights.has(pos);
      hlBtn.textContent = isHl ? 'Remove highlight' : 'Highlight word';
      hlBtn.addEventListener('click', () => {
        toggleHighlight(span);
        hlBtn.textContent = highlights.has(pos) ? 'Remove highlight' : 'Highlight word';
      });
      sidebarEl.appendChild(hlBtn);
    }

    // Related words (bundled dataset) — non-verbs only, hit-or-omit.
    const related = shouldShowRelated(verbInfo, relatedFor(lemma));
    if (related) renderRelated(sidebarEl, related);

    // Conjugation table for verbs.
    if (verbInfo) {
      const table = fullTable(verbInfo.lemma, word);
      if (table) renderConjugation(sidebarEl, table, word);
    }

    sidebarEl.classList.add('open');
  }

  function renderConjugation(root, table, clickedForm) {
    const note = document.createElement('div');
    note.className = 'sidebar-note';
    note.innerHTML = '';
    const stemSpan = document.createElement('span');
    stemSpan.className = 'stem';
    stemSpan.textContent = table.stem;
    note.appendChild(stemSpan);
    note.appendChild(document.createTextNode(table.ending + ' — root in dark red'));
    root.appendChild(note);

    for (const group of table.groups) {
      const g = document.createElement('div');
      g.className = 'conj-group';
      const h = document.createElement('h3');
      h.textContent = group.name;
      g.appendChild(h);
      for (const row of group.rows) {
        const rowEl = document.createElement('div');
        rowEl.className = 'conj-row' + (row.highlight ? ' highlighted' : '');
        const label = document.createElement('span');
        label.className = 'conj-label';
        label.textContent = row.label;
        const forms = document.createElement('span');
        forms.className = 'conj-forms';
        forms.textContent = row.forms.join(', ');
        rowEl.appendChild(label);
        rowEl.appendChild(forms);
        g.appendChild(rowEl);
      }
      root.appendChild(g);
    }
  }

  /** Related-words section: each word shows its English gloss, loads on
   *  click, and saves into saved words. */
  function renderRelated(root, lemmas) {
    const sec = document.createElement('div');
    sec.className = 'sidebar-related';
    const h = document.createElement('h3');
    h.textContent = 'Related words';
    sec.appendChild(h);
    for (const rw of lemmas) {
      const row = document.createElement('div');
      row.className = 'related-row';

      const wordBtn = document.createElement('button');
      wordBtn.className = 'related-word';
      wordBtn.textContent = rw;
      wordBtn.title = `Open “${rw}” in the sidebar`;
      wordBtn.addEventListener('click', () => openSidebarFor(rw));

      const glossEl = document.createElement('span');
      glossEl.className = 'related-gloss';
      glossEl.textContent = '…';
      let glossText = '';
      dict.lookup(rw).then((result) => {
        if (result.status === 'ok' && result.entry.found) {
          glossText = result.entry.senses[0]?.definitions[0] ?? '';
          glossEl.textContent = glossText;
        } else {
          glossEl.textContent = '';
        }
      });

      const saveBtn = document.createElement('button');
      saveBtn.className = 'btn related-save';
      saveBtn.textContent = '★';
      saveBtn.title = 'Save word';
      saveBtn.addEventListener('click', () => {
        saveWord({ word: rw, lemma: rw, gloss: glossText, docId });
        saveBtn.textContent = '★ Saved';
        saveBtn.disabled = true;
      });

      row.append(wordBtn, glossEl, saveBtn);
      sec.appendChild(row);
    }
    root.appendChild(sec);
  }

  function hideSidebar() {
    sidebarEl.classList.remove('open');
  }

  // -------------------------------------------------- highlights / saved words

  function toggleHighlight(span) {
    const pos = span.dataset.pos;
    if (highlights.has(pos)) {
      highlights.delete(pos);
      span.classList.remove('highlighted');
    } else {
      highlights.set(pos, true);
      span.classList.add('highlighted');
    }
    persistHighlights();
  }

  function persistHighlights() {
    if (!storage || !docId) return;
    storage.saveHighlights(docId, [...highlights.keys()].map((pos) => ({
      pos,
      word: pos.split(':').pop(),
    })));
    onLocalWrite?.('highlights', docId);
  }

  function saveWord({ word, lemma, gloss, context, contextIndex }) {
    if (!storage) return;
    storage.addSavedWord({ word, lemma, gloss, docId, context, contextIndex });
    onLocalWrite?.('saved_words', 'all');
  }

  // -------------------------------------------------------------- events

  attachTooltip(tooltipEl, showTooltip, hideTooltip);

  contentEl.addEventListener('mouseout', (e) => {
    if (!e.relatedTarget || !e.relatedTarget.closest?.('.word')) hideTooltip();
  });
  contentEl.addEventListener('click', (e) => {
    const span = e.target.closest('.word');
    if (span) {
      openSidebar(span);
      // D1 — while speaking, the same click also moves the speech position.
      wordClickHook?.(span);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { hideSidebar(); hideTooltip(); }
  });

  return {
    load(newParagraphs, { id = null, pages = [] } = {}) {
      paragraphs = newParagraphs;
      docId = id;
      pageOfPara = pages;
      highlights = new Map();
      if (storage && docId) {
        for (const h of storage.getHighlights(docId)) highlights.set(h.pos, true);
      }
      settings = storage ? storage.getSettings() : { ...defaultSettings() };
      render();
      applySettings();
    },
    hasDocument: () => paragraphs.length > 0,
    getDocId: () => docId,
    getPageOfPara: () => pageOfPara,
    getSettings: () => settings,
    applySettings,
    saveWord,
    toggleHighlight,
    setWordClickHook(fn) { wordClickHook = fn; },
    /** Paragraph texts of the loaded document (TTS chunking). */
    getParagraphs: () => paragraphs,
    /** Index of the first paragraph whose top is at/below the scroll
     *  position — where Play starts reading. */
    firstVisiblePara() {
      const children = [...contentEl.children];
      const scrollTop = contentEl.scrollTop;
      for (let i = 0; i < children.length; i++) {
        if (children[i].offsetTop >= scrollTop) return i;
      }
      return Math.max(0, children.length - 1);
    },
    /** Current scroll position + page, for bookmarking. */
    position() {
      const scrollTop = contentEl.scrollTop;
      // Find the paragraph nearest the top of the viewport.
      let page = 1;
      for (const p of contentEl.children) {
        if (p.offsetTop >= scrollTop) {
          const idx = Number(p.dataset?.paraIndex ?? 0);
          page = pageOfPara[idx] || 1;
          break;
        }
      }
      return { page, scroll: scrollTop };
    },
    /** Jump to a saved position. */
    restorePosition({ page, scroll }) {
      if (scroll) contentEl.scrollTop = scroll;
      else if (page && pageOfPara.length) {
        const idx = pageOfPara.indexOf(page);
        if (idx >= 0) contentEl.children[idx]?.scrollIntoView();
      }
    },
  };
}

/**
 * Apply reader settings to a content element via CSS custom properties.
 * Pure mapping — exported for tests. Never touches the global --ink:
 * chrome and hardcoded error colors depend on it.
 */
export function applySettingsTo(el, settings) {
  el.style.setProperty('--line-height', String(settings.lineHeight ?? 1.85));
  el.style.setProperty('--font-reading',
    settings.fontFamily === 'sans'
      ? "'Segoe UI', 'Helvetica Neue', Arial, sans-serif"
      : "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', serif");
  el.style.setProperty('--reading-ink', settings.readingInk || '');
}
