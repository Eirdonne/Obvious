# Third-party licenses

Lectura is a personal, noncommercial reading tool. It builds on these
generously licensed resources:

## pdf.js (vendored in `vendor/`)

- Source: https://github.com/mozilla/pdf.js (Apache-2.0)
- Files: `vendor/pdf.min.mjs`, `vendor/pdf.worker.min.mjs`
- Copyright: Mozilla and pdf.js contributors
- License text: https://www.apache.org/licenses/LICENSE-2.0

## Dictionary API content

Word lookups are fetched at runtime from:

- **freedictionaryapi.com** (primary) — https://freedictionaryapi.com
  Keyless, CORS-enabled API serving Wiktionary-derived dictionary data.
- **Wiktionary REST API** (fallback) — https://en.wiktionary.org/api/rest_v1/

Dictionary definitions retrieved through these APIs derive from
**Wiktionary**, licensed under **Creative Commons Attribution-ShareAlike 4.0
(CC BY-SA 4.0)** — https://creativecommons.org/licenses/by-sa/4.0/.
Definitions shown in the tooltip and sidebar are attributed to their source
in the interface (`fromPrimary`/`fromWiktionary` set `entry.source`, and the
`ATTRIBUTION` strings in `js/api/dictionary.js` carry the full credit).

No dictionary content is bundled with this app; all definitions are fetched
live and cached only in the user's own browser session.

## Translation API

Paragraph translations are fetched at runtime from:

- **MyMemory** — https://mymemory.translated.net
  Keyless, CORS-enabled translation memory API by Translated Srl.
  Free tier, rate-limited per IP; the client backs off on 429/quota
  responses and caches results locally (`lectura-translation:*` keys).
  No translation content is bundled with this app; translations are
  fetched live and cached only in the user's own browser session.

## Supabase client (`vendor/supabase/`)

- Source: https://github.com/supabase/supabase-js (MIT)
- File: `vendor/supabase/supabase.mjs` — self-contained ESM bundle of
  `@supabase/supabase-js@2` (built with esbuild; no runtime dependencies).
- License text: https://opensource.org/licenses/MIT

## Verb conjugation data (`data/irregulars.js`)

The compact irregular-verb table is derived from the **Fred Jehle Spanish
verb conjugation dataset** (600+ verbs), licensed **CC BY-NC-SA 3.0** —
https://creativecommons.org/licenses/by-nc-sa/3.0/.

- Original dataset: Fred Jehle's Spanish verb forms collection
  (https://www.columbia.edu/~fj5/spanish/verbs/), distributed via
  the `spanish-verbs` data projects.
- This app keeps only a reduced, hand-curated subset (~50 high-frequency
  irregular verbs) re-encoded for the local rule engine.
- **Noncommercial use only.** If this app is ever distributed commercially,
  this table must be replaced with a CC BY-SA-licensed verb dataset — it is
  a single data file, not an architectural dependency.

## Related-words dataset (`js/data/related-words.js`)

The bundled related-words dataset (synonyms, antonyms, compounds,
derivations and related terms) is derived at build time from the
**Spanish Wiktionary** (https://es.wiktionary.org), licensed
**Creative Commons Attribution-ShareAlike 4.0 (CC BY-SA 4.0)** —
https://creativecommons.org/licenses/by-sa/4.0/.

- Harvested from inline relation templates in the Spanish-language block
  of each entry via the MediaWiki action API; the derivation script
  (`scripts/build-datasets.py`) runs in the build sandbox and is not
  shipped as runtime code.
- Modification notice: dataset entries are excerpts (capped lists of
  related lemmas), not whole articles.
- The noun gender lexicon (`js/data/gender.js`) is a hand-curated seed of
  the same kind of headword-template data; regenerate or extend it from
  the same source under the same license.
