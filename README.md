# Lectura

Read Spanish in the browser, look up any word on hover, open its full
conjugation table on click — free, offline-capable, no backend, no accounts.

## Run it

```sh
python3 -m http.server 8080
# open http://localhost:8080
```

That's it — a static site, no build step. (Any static file server works.)

## Use it

1. **Import** a PDF (file picker) or paste plain text. Import replaces the
   current document after a one-line confirm.
2. **Read** the single continuous column. Hover a word for a quick gloss.
3. **Click** a word to open the sidebar: lemma, gloss, and — for verbs — the
   full conjugation table grouped by mood, with the clicked form's row
   highlighted dark red and labeled with tense and person. The verb root is
   rendered dark red.

## How it works

| Module | Owns |
| --- | --- |
| `js/tokenizer.js` | Splits text into word spans, preserving whitespace/punctuation |
| `js/import.js` | Text ingest (paragraph normalization, pdf.js item joining) |
| `js/api/dictionary.js` | freedictionaryapi.com primary, Wiktionary REST fallback, in-memory + localStorage cache, 429 backoff, tooltip text builder |
| `js/lemmatizer.js` | Surface form → candidate lemmas (verb index, clitics, plurals) |
| `js/conjugations/engine.js` | Rule-based conjugator + irregular table, form→lemma, form→tense/person, full mood-grouped tables, compound tenses, stem extraction |
| `js/reader.js` | Rendering, tooltip, sidebar |
| `js/app.js` | Import wiring, PDF extraction with progress + cancel |
| `data/irregulars.js` | Compact irregular-verb table (Jehle-derived, CC BY-NC-SA 3.0) |
| `vendor/` | pdf.js, vendored locally so the app runs offline |

## Online vs offline

- **Works offline:** import (PDF/text), reading, clicking, every conjugation
  table. pdf.js is vendored; the conjugation engine is local.
- **Needs internet:** the *first* hover lookup of an unseen word. Lookups go
  to freedictionaryapi.com, falling back to the Wiktionary REST API; results
  are cached in `localStorage` so repeat hovers are instant and the rate
  budget (~1000 req/hour/IP) stretches. Unknown words and network failures
  degrade to a quiet "not in dictionary" — never a hanging spinner.

## Tests

```sh
npm test        # node --test test/
```

Covers the tokenizer, dictionary client (cache, fallback, backoff, offline
degradation — with mocked fetch), conjugation engine (regular, irregular,
pronominal, stem-changing fixtures; form→tense/person; stem extraction), and
the tooltip text builder.

## Licenses

See `THIRD_PARTY_LICENSES.md`. Personal, noncommercial use: the verb dataset
is CC BY-NC-SA 3.0; dictionary content fetched at runtime is Wiktionary
(CC BY-SA 4.0).
