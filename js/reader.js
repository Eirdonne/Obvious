/**
 * Reader — renders the document as one continuous column of tokenized
 * word spans, preserves scroll position across re-renders, and wires
 * hover/click events to the tooltip and sidebar.
 */

import { tokenize, normalizeWord } from './tokenizer.js';
import { lemmatize } from './lemmatizer.js';
import { identifyForm, fullTable, extractStem } from './conjugations/engine.js';
import { createDictionary, tooltipText } from './api/dictionary.js';

export function createReader({ contentEl, tooltipEl, sidebarEl, onStatus }) {
  const dict = createDictionary({ storage: typeof localStorage !== 'undefined' ? localStorage : null });
  let paragraphs = [];
  let scrollSave = 0;

  function render() {
    scrollSave = contentEl.scrollTop;
    contentEl.textContent = '';
    for (const para of paragraphs) {
      const p = document.createElement('p');
      for (const tok of tokenize(para)) {
        if (tok.type === 'word') {
          const span = document.createElement('span');
          span.className = 'word';
          span.textContent = tok.text;
          p.appendChild(span);
        } else {
          p.appendChild(document.createTextNode(tok.text));
        }
      }
      contentEl.appendChild(p);
    }
    contentEl.scrollTop = scrollSave;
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
      paintTooltip(span, word, { status: 'ok', entry: cached }, verbInfo);
      return;
    }

    // Not cached: subtle placeholder, then update in place when it lands.
    tooltipEl.textContent = '…';
    tooltipEl.classList.add('visible');
    positionTooltip(span);

    const result = await dict.lookup(lookupKey);
    if (tooltipWord !== word) return; // hover moved on
    paintTooltip(span, word, result, verbInfo);
  }

  function paintTooltip(span, word, result, verbInfo) {
    const entry = result.status === 'ok' ? result.entry : null;
    tooltipEl.textContent = tooltipText({ word, entry, verbInfo });
    tooltipEl.classList.add('visible');
    positionTooltip(span);
  }

  function positionTooltip(span) {
    const r = span.getBoundingClientRect();
    const parent = contentEl.getBoundingClientRect();
    tooltipEl.style.left = Math.min(r.left - parent.left, parent.width - 260) + 'px';
    tooltipEl.style.top = r.bottom - parent.top + 6 + 'px';
  }

  // ------------------------------------------------------------- sidebar

  function openSidebar(span) {
    const word = normalizeWord(span.textContent);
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

  function hideSidebar() {
    sidebarEl.classList.remove('open');
  }

  // -------------------------------------------------------------- events

  contentEl.addEventListener('mouseover', (e) => {
    const span = e.target.closest('.word');
    if (span && span !== tooltipWord) showTooltip(span);
    else if (!span) hideTooltip();
  });
  contentEl.addEventListener('mouseout', (e) => {
    if (!e.relatedTarget || !e.relatedTarget.closest?.('.word')) hideTooltip();
  });
  contentEl.addEventListener('click', (e) => {
    const span = e.target.closest('.word');
    if (span) openSidebar(span);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { hideSidebar(); hideTooltip(); }
  });

  return {
    load(newParagraphs) {
      paragraphs = newParagraphs;
      render();
    },
    hasDocument: () => paragraphs.length > 0,
  };
}
