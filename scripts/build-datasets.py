#!/usr/bin/env python3
"""Build-time derivation: es-Wiktionary harvest → bundled JS dataset.

Reads the harvest file produced by harvest.py (action-API wikitext over a
frequency-ordered candidate list) and emits js/data/related-words.js:
  export const RELATED = { lemma: [related lemmas] }

Run in the sandbox during the build only — this script is not shipped as
runtime code. Source content: Spanish Wiktionary, CC BY-SA 4.0
(see THIRD_PARTY_LICENSES.md).

Usage: python3 scripts/build-datasets.py [harvest.json]
"""
import json
import re
import sys

HARVEST = sys.argv[1] if len(sys.argv) > 1 else '/home/user/work/wikt/harvest.json'
OUT = 'js/data/related-words.js'
MAX_RELATED = 8
WORD_OK = re.compile(r"^[a-záéíóúüñ]{3,}$")


def clean(words, self_lemma):
    """Drop self-references, non-words and duplicates; cap the list."""
    out, seen = [], {self_lemma.lower()}
    for w in words or []:
        w = w.strip().lower()
        if not WORD_OK.match(w) or w in seen:
            continue
        seen.add(w)
        out.append(w)
        if len(out) >= MAX_RELATED:
            break
    return out


def main():
    with open(HARVEST, encoding='utf-8') as f:
        data = json.load(f)

    related = {}
    for lemma, entry in data.items():
        cleaned = clean(entry.get('related'), lemma)
        if cleaned:
            related[lemma.lower()] = cleaned

    keys = sorted(related)
    lines = [
        '/**',
        ' * Bundled related-words dataset — GENERATED at build time by',
        ' * scripts/build-datasets.py from the Spanish Wiktionary',
        ' * (https://es.wiktionary.org), CC BY-SA 4.0.',
        ' * Shape: { lemma: [related lemmas] } — synonyms, antonyms, compounds,',
        ' * derivations and related terms harvested from inline relation',
        ' * templates, self-references removed, capped at %d per lemma.' % MAX_RELATED,
        ' * Do not edit by hand — regenerate.',
        ' */',
        '',
        'export const RELATED = {',
    ]
    for k in keys:
        words = ', '.join('"%s"' % w for w in related[k])
        lines.append('  "%s": [%s],' % (k, words))
    lines += ['};', '']
    body = '\n'.join(lines)

    with open(OUT, 'w', encoding='utf-8') as f:
        f.write(body)

    import os
    size = os.path.getsize(OUT)
    print('wrote %s: %d lemmas, %d related links, %d bytes' % (
        OUT, len(keys), sum(len(v) for v in related.values()), size))


if __name__ == '__main__':
    main()
