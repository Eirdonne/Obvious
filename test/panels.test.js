import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panelToggle, anyPanelOpen } from '../js/panels.js';

const CLOSED = { settings: false, words: false };

test('opening settings opens it and keeps words closed', () => {
  assert.deepEqual(panelToggle(CLOSED, 'settings', true), { settings: true, words: false });
});

test('opening words while settings is open closes settings (mutual exclusion)', () => {
  const s = panelToggle(CLOSED, 'settings', true);
  assert.deepEqual(panelToggle(s, 'words', true), { settings: false, words: true });
});

test('nav toggle on an open panel closes it', () => {
  const s = panelToggle(CLOSED, 'settings', true);
  assert.deepEqual(panelToggle(s, 'settings', false), CLOSED);
});

test('× button close path works from either panel', () => {
  const w = panelToggle(CLOSED, 'words', true);
  assert.deepEqual(panelToggle(w, 'words', false), CLOSED);
});

test('Escape path: closing both yields the closed state from any state', () => {
  const s = panelToggle(CLOSED, 'words', true);
  assert.deepEqual(panelToggle(panelToggle(s, 'settings', false), 'words', false), CLOSED);
});

test('opening an already-open panel keeps it open', () => {
  const s = panelToggle(CLOSED, 'settings', true);
  assert.deepEqual(panelToggle(s, 'settings', true), { settings: true, words: false });
});

test('closing an already-closed panel is a no-op', () => {
  assert.deepEqual(panelToggle(CLOSED, 'words', false), CLOSED);
});

test('unknown panel names are ignored', () => {
  assert.deepEqual(panelToggle(CLOSED, 'nope', true), CLOSED);
});

test('anyPanelOpen tracks both panels', () => {
  assert.equal(anyPanelOpen(CLOSED), false);
  assert.equal(anyPanelOpen(panelToggle(CLOSED, 'words', true)), true);
});
