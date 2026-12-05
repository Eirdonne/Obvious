/**
 * Lemmatizer — local pipeline: irregular-table index → suffix stripping.
 *
 * Pure module. Resolves a normalized surface word to a candidate lemma for
 * dictionary lookup. The conjugation engine's reverse index handles verb
 * forms exactly; this module handles nouns/adjectives (plurals, feminine
 * forms) and clitic pronouns (dímelo → decir).
 */

import { resolveForm } from './conjugations/engine.js';

const CLITICS = ['me', 'te', 'se', 'lo', 'la', 'le', 'nos', 'os', 'los', 'las', 'les'];

/**
 * Candidate lemmas for a surface word, best first.
 * @param {string} word — normalized (lowercase) word
 * @returns {string[]} candidate lemmas
 */
export function lemmatize(word) {
  const w = word.toLowerCase();
  const out = [];

  // 1. Verb-form index (exact).
  const verbHit = resolveForm(w);
  if (verbHit.length) {
    for (const h of verbHit) out.push(h.lemma);
    return out;
  }

  // 2. Direct lemma.
  out.push(w);

  // 3. Clitic stripping: dímelo → dime → di (verb index), levantando → levantar.
  for (const c of CLITICS) {
    if (w.endsWith(c) && w.length > c.length + 1) {
      const stem = w.slice(0, -c.length);
      const inner = resolveForm(stem);
      if (inner.length) out.push(inner[0].lemma);
      else if (stem.endsWith('ar') || stem.endsWith('er') || stem.endsWith('ir')) out.push(stem);
    }
  }

  // 4. Plural / feminine stripping.
  if (w.endsWith('es') && w.length > 4) {
    const sing = w.slice(0, -2);
    out.push(sing); // casas → casa (also -és adjectives)
    // words ending -ces → -z (lápis → no; luces → luz)
    if (w.endsWith('ces')) out.push(w.slice(0, -3) + 'z');
    // -ses → -s (mases → mas)? keep simple: also try plain -s
    out.push(w.slice(0, -1));
  } else if (w.endsWith('s') && w.length > 3) {
    out.push(w.slice(0, -1));
  }

  // 5. Feminine -a stripping for adjective/adverb forms.
  if (w.endsWith('mente')) out.push(w.slice(0, -6) + 'o', w.slice(0, -6) + 'a');

  return [...new Set(out)];
}
