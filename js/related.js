/**
 * Related words — dataset lookup and display gating (pure, testable).
 *
 * The dataset is generated at build time from the Spanish Wiktionary
 * (CC BY-SA 4.0 — see THIRD_PARTY_LICENSES.md). The section renders only
 * on a dataset hit; misses omit it entirely (honest empty state, D4).
 */

import { RELATED } from './data/related-words.js';

/**
 * @param {string} lemma
 * @returns {string[]|null} related lemmas, or null on a dataset miss
 */
export function relatedFor(lemma) {
  const key = String(lemma ?? '').trim().toLowerCase();
  if (!key) return null;
  const list = RELATED[key];
  return Array.isArray(list) && list.length ? list : null;
}

/**
 * The section shows for non-verbs only, and only when the lemma hits the
 * dataset. Verbs (and their forms) never get it, hit or miss.
 * @param {object|null} verbInfo — truthy when the word resolved as a verb form
 * @param {string[]|null} list — relatedFor() result
 */
export function shouldShowRelated(verbInfo, list) {
  return verbInfo ? null : list;
}
