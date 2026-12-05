/**
 * Panel open/close state — pure core, testable with node --test.
 *
 * The settings and saved-words panels share one rule: at most one is
 * open, and it can be closed from three places (nav toggle, the panel's
 * own × button, Escape). One state object is the single source of truth;
 * app.js renders it onto the `hidden` attributes.
 */

/**
 * @param {{settings: boolean, words: boolean}} state
 * @param {'settings'|'words'} which
 * @param {boolean} open
 * @returns {{settings: boolean, words: boolean}} next state
 */
export function panelToggle(state, which, open) {
  if (which !== 'settings' && which !== 'words') return state;
  const next = { ...state, [which]: Boolean(open) };
  // Mutual exclusion: opening one panel closes the other.
  if (next[which]) next[which === 'settings' ? 'words' : 'settings'] = false;
  return next;
}

/** True when any panel is open (for the Escape handler). */
export function anyPanelOpen(state) {
  return state.settings || state.words;
}
