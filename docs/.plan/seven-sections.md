<!-- [26-11-10] Approved by user (Gemini provider, 30-species pilot). -->

# Plan — fill all 7 species sections from literature (LLM normalisation)

## Goal

Every `content/species/<slug>.mdx` body should carry the 7 sections rendered by
`src/components/SpeciesDetailTemplate.astro` (`sectionHeaders`, lines 31–38):

1. `Sinh thái & phân bố`
2. `Công dụng`
3. `Hình thái`
4. `Hình thái giải phẫu`
5. `Bột dược liệu`
6. `Dược lý`
7. `DNA Barcode / Fingerprinpt`

Header strings are the contract: the template splits the body on `^## ` and
renders a section only when its content is non-empty. Output must therefore be
exactly these 7 headers, in this order, and nothing else.

## Baseline (measured 2026-11-10, 458 species)

| Section | Filled |
|---|---|
| Sinh thái & phân bố | 448 |
| DNA Barcode / Fingerprinpt | 445 |
| Công dụng | 3 |
| Hình thái | 0 |
| Hình thái giải phẫu | 0 |
| Bột dược liệu | 0 |
| Dược lý | 0 |

The crawler only reaches identity endpoints (OTT, GBIF, Wikidata, Wikipedia,
EoL, IUCN, Wikispecies). Sections 3–6 need *literature*, which no current
source touches. Also: every `wikipedia[].extractFull` in `.data/` is `null`
(stale cache) — a `--force` run repopulates it (11.9k chars for *Bambusa
vulgaris*).

## Sources (all probed live, 2026-11-10)

| Source | Endpoint | Feeds |
|---|---|---|
| Wikipedia | `api.php?action=query&prop=extracts&explaintext=1&exlimit=1` (en + vi) | 1, 2, 3 |
| Europe PMC | `search?query=…&resultType=core` (title + abstract, DOI/PMCID) | 2, 4, 5, 6 |
| PFAF | `pfaf.org/user/Plant.aspx?LatinName=…` | 2 |
| Useful Tropical Plants | `tropical.theferns.info/viewtropical.php?id=…` | 2, 3 |
| e-Flora of Thailand | `botany.mainframedevoop.com/botany/eflora/controller/species/showdetailspecies.aspx?tdcode=…` (+ autocomplete lookup) | 1, 3 |
| NCBI Nucleotide | `eutils/esearch` + `esummary` (`nuccore`, barcode markers) | 7 |
| BOLD | `portal.boldsystems.org/api/summary?query=tax:species:…` | 7 |
| GBIF | already in `.data/` (occurrences) | 1 |

Known dead/gated: BOLD v4 + v5 `API_Public` (404), EoL `pages/1.0` (`dataObjects: 0`),
Kew POWO / GrassBase (403 Cloudflare), eFloras / Tropicos / WFO (unreachable from
the dev sandbox). They are not used.

Coverage is uneven by nature: well-studied medicinal gingers return thousands of
Europe PMC hits, obscure *Zingiber* species return none. A section with no
supporting text stays **empty** (the template hides it) — never invented.

## Architecture

Three stages, each resumable, raw data gitignored under `.data/`:

```
.data/species/<slug>.json        (existing: ids, GBIF, Wikipedia summaries)
        │
        ▼
.data/sources/<slug>/<source>.txt   ← scripts/fetch-sources.mjs   (network)
        + manifest.json (url, fetchedAt, chars)
        │
        ▼
.data/sections/<slug>.json          ← scripts/extract-sections.mjs (Gemini)
        {section: {paragraph, bullets[], sources[]}}
        │
        ▼
content/species/<slug>.mdx          ← same script, --write
```

### Stage 1 — `scripts/fetch-sources.mjs`

Collects raw text per species into `.data/sources/<slug>/`. One file per
source, header comment with the URL and retrieval date. Skips existing files
unless `--force`. Flags: `--list <file>`, `--names "A,B"`, `--only <source>`,
`--delay <ms>`, `--out <dir>`.

### Stage 2 — `scripts/extract-sections.mjs`

Two Gemini calls per species (keeps output under the token budget and gives each
call only the relevant sources):

- **gross** → 1, 2, 3, 7 (wikipedia, pfaf, utp, eflora, ncbi, bold)
- **micro** → 4, 5, 6 (europe pmc extracts)

Both use `responseMimeType: application/json`, `temperature: 0.1`, and a
Vietnamese-output system prompt (scientific terms kept in Latin).

**Anti-hallucination gate (hard requirement):** every bullet must carry a
`quote` that appears verbatim in the source bundle. A bullet whose quote is
absent is dropped; a bullet containing a numeric value absent from its quote is
dropped. No valid bullets ⇒ section omitted. This is what makes the output
trustworthy enough to write into the CMS.

Model: `gemini-2.5-flash` (same as `plantwiki-phenomics.js`), key from
`GEMINI_API_KEY` — no key UI, env only.

### Stage 3 — render + write

Deterministic renderer (`renderBody`) turns the JSON into:

```md
## Công dụng

<paragraph>

- <bullet> (Nguồn: PFAF)
- <bullet> (Nguồn: Europe PMC)

> Nguồn: <labeled markdown links to human pages> — 2026-11-XX
```

<!-- [26-11-11] Footer URLs must be human pages (labeled markdown links), not
raw API endpoints; the detail page extracts these blockquotes into a single
"Nguồn tham khảo" section at the bottom. See README "fetch-sources +
extract-sections". -->

`spliceSections()` writes a section only when the MDX body section is empty
(missing or whitespace). `--force` overwrites. Existing editor text is never
silently replaced. `--dry` prints the diff summary only.

## Pilot scope

30 species (`--list .data/pilot.txt`): 12 Zingiberaceae medicinals + 18 bamboos,
chosen as the species with real literature so the 7-section output can be judged
before spending on the 428-species long tail.

## Verification

1. `node tests/sections.test.mjs` — pure-function tripwire: quote gate rejects
   fabricated bullets and fabricated numbers, renderer emits exactly the 7
   contract headers, splice never overwrites editor text.
2. `node scripts/extract-sections.mjs --list .data/pilot.txt --dry` — per-section
   fill report for the pilot.
3. `node scripts/extract-sections.mjs --list .data/pilot.txt --write` then
   re-count sections across the pilot MDX files; expect 7/7 where sources exist.
4. `npm run build` — Astro must still build with the rewritten bodies.

## Pilot result [26-11-10]

30/30 species written, average 5.0/7 sections, 4 bullets rejected by the quote
number gate (0 fabricated sections). Per-section fill:

| Section | Filled | Why the rest are empty |
|---|---|---|
| Sinh thái & phân bố | 30 | — |
| Công dụng | 24 | PFAF/parent sources have no use note for 6 bamboos |
| Hình thái | 29 | 1 species has no descriptive source text |
| Hình thái giải phẫu | 11 | Europe PMC `hitCount: 0` for most bamboo taxa |
| Bột dược liệu | 6 | pharmacognosy literature exists only for the medicinals |
| Dược lý | 20 | same — except 10 species whose paragraph has no extractable bullet |
| DNA Barcode / Fingerprinpt | 30 | — |

Sections 4–6 are biology-limited, not code-limited: `"<species>"` returns
`hitCount: 0` on Europe PMC for `Bambusa lako`, `Zingiber angustifolium` etc.
Empty sections are the honest outcome and the template hides them.

Defects found and fixed during the pilot, all covered by `tests/sections.test.mjs`:

1. The splicer re-emitted the `## Header` line that the renderer already
   included, producing duplicated headings.
2. The CLI passed the cache wrapper (`{name, model, sections}`) to the splicer
   instead of its `sections` map, so every run reported `+0 written`.
3. The closing `---` of the frontmatter was written glued to the first heading
   (`---## Sinh thái`), which breaks YAML parsing; writes now compare the whole
   file instead of only the changed-header list.

Serially the pipeline ran ~2 min/species; `--concurrency 4` brings the pilot to
~5 min wall clock, with the per-species cache making runs resumable.

## Out of scope

- The remaining 428 species (later run, same commands).
- Vietnamese-language sources (`tracuuduoclieu.vn`, `trungtamthuoc.com`) — reachable
  but unstructured; add only if the pilot shows sections 2/3 under-filled.
- Pharmacopoeial monographs (ĐĐVN V, Thai HP) — PDF only, needs the
  `plantwiki-phenomics.js` upload path.
- No `tina/config.ts` change: sections live in the existing `body` field.
