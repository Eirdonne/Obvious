/**
 * App entry — wires import controls (PDF picker, paste dialog), PDF
 * extraction with page-by-page progress and clean cancel, and the
 * destructive-import confirm into the reader.
 */

import { ingestText, pageItemsToText } from './import.js';
import { createReader } from './reader.js';

const contentEl = document.getElementById('content');
const tooltipEl = document.getElementById('tooltip');
const sidebarEl = document.getElementById('sidebar');
const emptyEl = document.getElementById('empty-state');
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

const reader = createReader({ contentEl, tooltipEl, sidebarEl });

function showEl(el, show) { el.hidden = !show; }

function showEmpty(show) {
  showEl(emptyEl, show);
  showEl(contentEl, !show);
}

function confirmReplace() {
  if (!reader.hasDocument()) return true;
  return window.confirm('Replace the current document with the new one?');
}

// ------------------------------------------------------------ PDF import

let importAbort = null;

async function importPdf(file) {
  if (!confirmReplace()) return;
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

  const paragraphs = [];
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
      const pageText = pageItemsToText(tc.items);
      paragraphs.push(...ingestText(pageText));
    } catch (err) {
      showEl(progressEl, false);
      importError.textContent = `Failed to extract page ${pageNum}: ${err.message}`;
      showEl(importError, true);
      return;
    }
  }

  showEl(progressEl, false);
  if (!paragraphs.length) {
    importError.textContent = 'No selectable text found — this looks like a scan. OCR is out of scope.';
    showEl(importError, true);
    return;
  }
  reader.load(paragraphs);
  showEmpty(false);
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
  if (!confirmReplace()) return;
  const paragraphs = ingestText(pasteArea.value);
  if (!paragraphs.length) {
    importError.textContent = 'Nothing to import — paste some Spanish text first.';
    showEl(importError, true);
    return;
  }
  pasteDialog.close();
  pasteArea.value = '';
  reader.load(paragraphs);
  showEmpty(false);
});
