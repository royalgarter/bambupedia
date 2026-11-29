# Bambupedia

**Static Astro site + [Sveltia CMS](https://github.com/sveltia/sveltia-cms)** — a
bamboo encyclopedia. The CMS is one static page (`public/admin/`) that edits the
files in `content/` through Git; there is no CMS server, database or index.

- Site: `https://bambupedia.phamthanh.me` (static `dist/`, served on port **34300**)
- Admin: `https://bambupedia.phamthanh.me/admin/` — schema in `public/admin/config.yml`
- Backend: GitHub repo `royalgarter/bambupedia` (`master`). Every save is a commit.
- Login: GitHub **personal access token** (fine-grained, this repo only,
  *Contents: read & write*). Editors must be collaborators on the repo.
- Env: copy `.env.example` to `.env` (gitignored). Only `SITE_URL` and the
  crawler/R2 keys live there — the CMS needs no secrets on the server.

## Quick start

```bash
bun install        # Bun ≥ 1.2
bun run dev        # astro dev on http://localhost:34300
```

- Admin locally: http://localhost:34300/admin/index.html (dev server needs the
  explicit file) → "Work with Local Repository"
  (Chromium) edits this checkout directly, or sign in with a PAT to edit GitHub.

## Starting fresh (clone → running site)

1. **Install** — `bun install` (Bun ≥ 1.2).
2. **Environment** — `cp .env.example .env`; set `SITE_URL` for production.
3. **Build** — `bun run build` (plain `astro build`; content is read straight
   from `content/` via Astro content collections, `src/content.config.ts`).
4. **Run** — dev: `bun run dev`; prod: `bun run start` serves `dist/` on 34300.
   All tooling runs on **Bun** (`bun run <script>`; scripts are plain ESM, Node ≥ 22.9
   also works). Build ≈ 12 s for ~460 pages; `bun run test` runs every tripwire
   in `tests/` + the taxonomy gate in ~1 s; `bun run check` type-checks.
5. **Optional: data enrichment** — the crawlers (see "Data crawlers" below) are
   independent of the site build and never block it:
   ```bash
   bun run crawl                      # enrich existing species → .data/
   bun run merge-crawl                # merge results into content/species frontmatter
   bun run build && bun run start         # rebuild to see enriched cards
   bun run plantwiki -- <genus> all   # only when adding new genera
   ```

### Data enrichment workflow (crawling + merging)

`bun run crawl` walks every species in `content/species/*.mdx` through ~10
public APIs (OneZoom, GBIF, Wikidata, Wikipedia, EoL, …) with a 300ms polite
delay — expect **1.5–3 hours** for the full ~450 species on the first run.
It is interruptible and resumable: every response is cached in `.data/raw/`,
so re-running picks up where it left off and a partial crawl is fine.

```bash
bun run crawl                            # full run (resumable)
bun run crawl -- --names "Bambusa vulgaris"   # targeted run — minutes
bun run verify                           # report species with missing information
bun run verify -- --fix                  # recrawl affected species + fill missing fields
bun run verify -- --fix --dry            # preview the fix pass without changing anything
bun run merge-crawl -- --dry             # preview what would change
bun run merge-crawl                      # apply to content/species/*.mdx
```

`bun run verify` checks every `content/species/*.mdx` for missing
`imageUrl`, `commonNameEn`/`commonNameVi`, `family`, `genus`, `height`,
`diameter`, or a placeholder-only body. A gap is only reported as fixable when the crawled data
in `.data/species/` actually has a value for it — species whose sources simply
have no image are flagged but never chased. `--fix` re-runs the crawler for the
affected slugs only (`--force` when a record exists but is incomplete), then
writes the missing frontmatter fields (still never overwriting editor-written
values). Exit code is 1 when anything is missing, so it can gate CI.

`bun run merge-crawl` fills only MISSING frontmatter fields (never overwrites
what editors wrote): `height` parsed from the full Wikipedia article
(elevations are rejected: >50 m, thousands notation like "1,100 m" (=1100),
and "0–X m" ranges — plants have no zero lower bound), `diameter`
parsed from the same text ("10–15 cm in diameter"; the cm value must be
IMMEDIATELY followed by its keyword — a wide gap would capture unrelated
prose such as "internode length is 30–60 cm, and diameter is 0.8–1.2 cm" —
capped at 50 cm, the widest real culm), `size`
category derived from height (Khổng lồ ≥ 20 m, Lớn ≥ 8 m, else Vừa — drives
the explorer filter), and `commonNameEn`/`commonNameVi` from crawl
vernaculars, `relatedSpeciesNames` from iNat `similar_species` (top 6),
and `floweringMonths` (ints 1–12) from iNat flowering observations — only
months with ≥1 record, only when the species has ≥3 flowering records in total.
Also from iNat (missing only): `observationCount` (all observations),
`verifiedCount` (research-grade), `commonNameEn` (first English name) and,
when no image exists, `imageUrl` + `imageCredit` from the first
`cc0`/`cc-by`/`cc-by-sa` photo (credit shown under the profile photo).
On `/species/[slug]` a related name links to our profile when one exists
(matched on `name`/`latin`), otherwise to its iNaturalist search page; the
"Mùa hoa" quick fact credits iNaturalist. Junk candidates (wiki list-pages, cross-species redirect leaks)
are filtered. Species without height data in the sources keep `—` on the
cards — that is honest data, not a bug.

## Editing flow

1. Editor opens `/admin/`, signs in with a GitHub PAT, edits an entry.
2. Sveltia commits the changed file to `master` on GitHub.
3. On the server: `git pull && bun run build && bun run start` (manual — no webhook).

Public pages are **prerendered static HTML** (`output: 'static'`), so step 3 is
what publishes an edit. There is no live preview/overlay on the site itself;
Sveltia's own preview pane shows the entry while editing.

Species bodies are MDX rendered by `@astrojs/mdx`. The remark plugin
`src/lib/remark-sources.mjs` lifts `> Nguồn:` footers out of the body into the
"Nguồn tham khảo" list (see below).

## GitHub Pages (`zingbambu.staas.io`)

`.github/workflows/pages.yml` builds on every push to `master` (so every CMS
save redeploys, no manual pull) with `SITE_URL=https://zingbambu.staas.io` and
publishes `dist/`. `public/CNAME` pins the custom domain. DNS: `CNAME
zingbambu → royalgarter.github.io`, then tick "Enforce HTTPS" in repo
Settings → Pages. Admin: `https://zingbambu.staas.io/admin/` (PAT login — no
OAuth server needed).

## Production

```bash
bun run build   # astro build → dist/
bun run start       # server.mjs: static file server for dist/ on PORT (default 34300)
bun run prod    # build + start
```

### Keep it running across reboots (pm2)

pm2 runs through `bunx pm2` — no install, no project dependency.

```bash
bun run pm2:start     # build, start server.mjs as "bambupedia" under bun, pm2 save
bun run pm2:startup   # prints a sudo command — run it once to install the systemd unit
bun run pm2:restart   # after git pull: rebuild + restart + save
bun run pm2:stop      # stop + save, so it stays stopped after reboot
```

`pm2 startup` needs systemd (on WSL: `systemd=true` in `/etc/wsl.conf`).
`PORT` is taken from the environment at `pm2:start` (default 34300).

`server.mjs` is a dependency-free static server (Node `http` + `fs`). Point the
reverse proxy / tunnel at it:

```bash
cloudflared tunnel --url http://localhost:34300
```

## Data crawlers (`scripts/`)

Five self-contained crawlers enrich the site with public biodiversity data.
None need dependencies (built-in `fetch`; run with `bun`). Their outputs are
data-prep artifacts and are gitignored — the site reads content through the
content collections; crawler output feeds it via targeted fields (e.g. `imageUrl`).

### `crawl-species.mjs` — primary species crawler (OneZoom-first chain)

Crawls public biodiversity APIs for the species in `content/species/*.mdx`:


1. **Open Tree of Life TNRS** — scientific name → OTT id (+ GBIF `species/match` backbone fallback for unresolvable names)
2. **OneZoom** `otts2identifiers` — OTT id → cross-DB ids (GBIF, Wikidata, EoL, NCBI, IPNI, WoRMS, IUCN…)
3. **OneZoom** `otts2vns` — vernacular names per language
4. **OneZoom** `node_images` — CC/PD representative images with licence + rights
5. **OneZoom** `popularity/list` — phylogenetically-informed popularity score + global species rank (of ~2.23M species)
6. **GBIF** — full taxonomy + vernacular names
7. **Wikidata** — labels, sitelinks, P18 image, id claims, and biology facts (parent taxon P171, rank P105, IUCN threat status P141, endemism P183, range map P181) with claim QIDs batch-resolved to labels via `wbgetentities`
8. **Wikipedia REST** — per-language summaries (titles from Wikidata sitelinks) + full plaintext article (`prop=extracts`) so height/diameter buried outside the lead are found too
9. **EoL** — search + page details · **IUCN** — redlist link
10. **Wikispecies** — wikitext excerpt for the scientific name
11. **Open Tree phylogeny** — `induced_subtree` Newick connecting all crawled species + per-species `node_info` → `.data/phylogeny.json`
12. **iNaturalist** (no key, ≥1 s between calls) — exact-name taxon match, photos
    filtered to `cc0`/`cc-by`/`cc-by-sa` (NC/ND dropped), monthly observation +
    flowering histograms, ≤200 research-grade global points (obscured dropped),
    `similar_species` (commonly confused taxa) → `inat` block per record. Post-pass:
    **co-occurrence** between our species = shared 1° grid cells of those points
    (Jaccard, top 10) → `.data/inat-cooccurrence.json` + `inat.cooccurring`.
    Plan: `docs/.plan/inaturalist.md`. Not rendered on the site yet.

Output: `.data/index.json`, `.data/species/<slug>.json`, `.data/phylogeny.json`, `.data/inat-cooccurrence.json`,
`.data/raw/` (response cache — re-runs skip the network unless `--force`).

Note: World Flora Online has no reachable public REST API and Kew POWO is
Cloudflare-gated, so neither is crawled; their data is effectively covered via
GBIF + IPNI ids (which OneZoom already cross-references). OneZoom's `API/getOTT`
is documented but not deployed on the live server — the GBIF `species/match`
endpoint covers the same id-fallback need. Wikimedia endpoints rate-limit
aggressively (429); the response cache + retries handle this — just re-run.
Source list per the team notes in `../public_api.md`.

```bash
bun run crawl                                  # all species from content/species/*.mdx
bun run crawl -- --names "Bambusa vulgaris"    # specific species
bun run crawl -- --langs en,vi,fr,zh           # extra languages
bun run crawl -- --force                       # bypass cache
bun run crawl -- --out /tmp/x --delay 500      # custom output dir / rate limit
```

The OneZoom public key (0) allows 5 taxa/request — pass a real key via
`--onezoom-key` for bigger batches.

### `plantwiki.js` — genus crawler + Astro exporter (predecessor, kept)

Larger, older crawler covering the same APIs plus NCBI Entrez and IPNI, with
429/503 retry + exponential backoff. It works on whole genera rather than the
species list, and can push results into the CMS:

- Crawls a genus → writes full JSON records to `data/plantwiki/species/`
- `--sync-map` — regenerates the map dataset `data/plantwiki/map/species_data.js`
- `--to-astro` — exports crawled records into `content/species/*.mdx` (frontmatter MDX)
- `--sync-map --to-astro` — both in one pass

```bash
bun run plantwiki -- Curcuma 3        # crawl 3 species of genus Curcuma
bun run plantwiki -- Curcuma all      # crawl the whole genus
bun run plantwiki:map                 # regenerate map dataset only
bun run plantwiki:astro               # sync map + export records into the CMS
```

### `plantwiki-phenomics.js` — AI phenomics extraction

Extracts phenotyping/phenomics data from a scientific paper PDF using the
Gemini API and merges it into a crawled species JSON record (skips fields
already populated unless `--force`). Requires `GEMINI_API_KEY` in the
environment (or `--key`). System prompt lives in `tasks/phenomics_extraction.md`.

```bash
bun run phenomics -- paper.pdf "Zingiber zerumbet"            # extract + merge
bun run phenomics -- paper.pdf 3946339 -o phenomics.json      # save to file only
bun run phenomics -- paper.pdf "Zingiber zerumbet" --dry-run  # preview changes
```

### `fetch-sources.mjs` + `extract-sections.mjs` — fill all 7 body sections

The seven body sections rendered by `src/components/SpeciesDetailTemplate.astro`
(`Sinh thái & phân bố`, `Công dụng`, `Hình thái`, `Hình thái giải phẫu`,
`Bột dược liệu`, `Dược lý`, `DNA Barcode / Fingerprinpt`) need literature, which
the identity crawler never reaches. Two stages fill them:

1. `fetch-sources.mjs` — per species, caches raw text from Wikipedia (en+vi full
text), Europe PMC (uses / anatomy / powder-microscopy / pharmacology queries),
PFAF, Useful Tropical Plants, NCBI Nucleotide and BOLD into
`.data/sources/<slug>/<source>.txt` (+ `manifest.json` with urls).
2. `extract-sections.mjs` — sends those bundles to Gemini (`GEMINI_API_KEY`,
model `gemini-flash-latest`) and renders the answer into the MDX body. Every
bullet must carry a `quote` found verbatim in the sources and every number must
appear in that quote, otherwise the bullet is dropped — sections with no evidence
stay empty instead of being invented. Body sections that already hold prose are
left alone; sections holding only crawler metadata are regenerated. `--force`
replaces both and re-calls Gemini.

Each section ends with a source footer written as **labeled markdown links to
human pages** (never raw API endpoints — those respond with JSON):

```md
> Nguồn: [Wikipedia (en)](https://en.wikipedia.org/wiki/Bambusa_vulgaris) · [Europe PMC](https://europepmc.org/search?query=…) — 2026-11-10
```

API URLs are converted by `humanUrl()` (exported from `extract-sections.mjs`):
Wikipedia `api.php` → `/wiki/<title>`, Europe PMC REST → `europepmc.org/search`,
NCBI `esearch.fcgi` → `ncbi.nlm.nih.gov/nuccore`. Existing footers were migrated
by `scripts/migrate-source-links.mjs` (dry-run default, `--write` to apply).
At render time the detail page lifts every `> Nguồn:` blockquote out of the body
AST and shows them as one **"Nguồn tham khảo"** list at the bottom of
`/species/[slug]` (date kept once in the section header). `> Nguồn dữ liệu:`
crawler footers stay inline in the body.

```bash
bun scripts/fetch-sources.mjs --list .data/pilot.txt --force
bun scripts/extract-sections.mjs --list .data/pilot.txt                    # report only (~5 min for 30)
bun scripts/extract-sections.mjs --list .data/pilot.txt --write            # write bodies
bun scripts/extract-sections.mjs --list .data/pilot.txt --concurrency 4    # parallel species
```

Sections never touch `public/admin/config.yml` — they live in the existing `body` field.
Plan + source matrix: `docs/.plan/seven-sections.md`.

### Other scripts

- `merge-crawl-data.mjs` — merge crawler output into CMS frontmatter (missing fields only)
- `enrich-species-use-cards.mjs` — hand-curated `applicationTags` + `useCards` map for industry sectors (dry-run default, `--write` to apply)
- `verify-crawl.mjs` — completeness check + targeted recrawl fix pass (`bun run verify`)
- `kill.mjs` — stop dev servers (`bun run kill`)
- `screenshot.mjs` — page screenshots for visual checks
- `mirror-species-images.mjs` — one-shot mirror of species photos to Cloudflare R2
  (400 + 800 px variants), rewrites `imageUrl` to `IMAGE_CDN_BASE_URL`; dry run
  by default, `--apply` to upload + write (`bun run mirror-images`, R2 keys in `.env`)
- `migrate-source-links.mjs` — one-shot migration of `> Nguồn:` footers to human links
- `help.mjs` — list every `bun run` script (`bun run help`)

## Stack

- Astro 6 (`output: 'static'`, content collections + `@astrojs/mdx`)
- Sveltia CMS (static admin, GitHub backend, PAT login) — loaded from unpkg,
  version pinned in `public/admin/index.html`
- Plain CSS design system ported from the approved wireframe
  (`../bamboo-template-reference.html`) — bamboo greens, cream paper,
  soft shadows, pill chips and bamboo-pattern photo placeholders
- Type: serif-only — Playfair Display (h1–h3, scientific names) + Source Serif 4
  (body/UI, optical sizing), Noto Serif fallback; both loaded with the Google
  `vietnamese` subset. Clipped text (`truncate`/`line-clamp`) is forced to
  line-height 1.5 so stacked diacritics (Ẩ, Ỗ) are not cut.

## Content model

| Collection | Path | Description |
|---|---|---|
| `species` | `content/species/*.mdx` | Species profile: morphology, ecology, uses, distribution |
| `taxa` | `content/taxa/*.json` | Taxonomy tree nodes (family → subfamily → tribe → sub-tribe → genus) — see "Taxonomy data contract" |
| `galleryItem` | `content/gallery/*.json` | Photo library records with metadata |
| `communityNote` | `content/community/*.json` | Community contribution cards |
| `industrySector` | `content/industry/sectors/*.json` | Industry/application sectors for `/industry` (was `economySector`) — see "Industry data contract" |
| `industryProduct` | `content/industry/products/*.json` | Products made from bamboo, linked to sectors via `sectorSlugs` |
| `industryOrganization` | `content/industry/organizations/*.json` | Companies, brands, certifiers and research partners |
| `industryProject` | `content/industry/projects/*.json` | Projects, pilots and investment cases |
| `industryReport` | `content/industry/reports/*.json` | Market/technical reports and analyses |
| `global` | `content/global/index.json` | Site title, tagline, hero, stats, nav |

### Taxonomy data contract

Source-of-truth split for `/taxonomy` (plan: `docs/.plan/taxonomy.md`):

- **`species` frontmatter is authoritative for counts** — genus → species tallies
  come from `content/species/*.mdx`, never from hand-written `childrenSummary`.
- **`taxa` JSON is authoritative for hierarchy and prose** — ranks, `parent`
  references, `order` (display sort), `descriptionVi`.
- **Ranks are lowercase** (`family` / `subfamily` / `tribe` / `subtribe` /
  `genus`) — both in the JSON and in `public/admin/config.yml` options. Mixed-case ranks
  from older admin entries are normalised at read time in `src/lib/taxonomy.ts`.
- **Scope is two groups** (see "Group contract"): the full
  `Poaceae › Bambusoideae` hierarchy, plus `Zingiberaceae` rendered flat
  (family › genus) — ginger tribes/subfamilies are not hand-checked yet, so
  no `GENUS_TRIBE`-style map exists for them. `verify:taxonomy` gates bamboo only.
- **Tribe/subtribe are derived, not scraped**: `GENUS_TRIBE` in
  `src/lib/taxonomy-map.mjs` (hand-checked, shared by the page via
  `src/lib/taxonomy.ts` and by `verify:taxonomy`) fills gaps left by species
  frontmatter (264/267 bamboo species have no `tribe` field).
- Verification gate: `bun run verify:taxonomy` (`scripts/verify-taxonomy.mjs`) —
  no orphan genera, no non-bamboo genus under `Bambusoideae`, resolvable
  parents, valid ranks, counts sum to the bamboo species total.

### Group contract

Plan: `docs/.plan/wiki-nav.md`. The wiki is organised by two equal plant
groups, defined once in `src/lib/groups.mjs` (`GROUPS`):

- **`tre`** = `family: Poaceae` (or `subfamily: Bambusoideae`), **`gung`** = `family: Zingiberaceae`.
  Group is derived from species frontmatter — no CMS field.
- Nav carries a `Tre | Gừng` switch → `/explorer?filter=Tre|Gừng` (Explorer
  filter group `group`).
- `/search.json` (build-time, `buildSearchIndex`) feeds the nav search box
  (`src/components/site-search.ts`: accent-insensitive, `/` focuses, genus hits
  link to `/genus/<slug>`).
- `/genus/[slug]` pages come from `buildGenera` (slug = lowercase genus).
- Verification gate: `bun tests/groups.test.mjs` — every species has a group,
  the search index covers every slug.

### Industry data contract

Source-of-truth split for `/industry` (plan: `docs/.plan/industry.md`):

- **Slug = file name** (`_sys.filename`). Every cross-reference between
  industry collections is a `string[]` of slugs (`sectorSlugs`), edited in the CMS as `relation` widgets
  (same pattern as `global.featuredSpecies`).
- **`industrySector` is authoritative for sector content** — `title`,
  `iconKey`, `summary`, `processSteps`, `marketStats`, `standards`,
  `featuredSpecies` (display order for the species rail), `sources`.
- **`species.frontmatter.applicationTags` is authoritative for the
  sector ↔ species link** (`construction`, `food`, `fiber`, `energy`,
  `craft`, `landscape`). The sector detail page derives its species list
  from those tags; `useCards` keeps its display-only role on cards and
  profile pages. Tags are written by `scripts/enrich-species-use-cards.mjs`
  (hand-curated map, `--dry` by default, `--write` to apply).
- **Market figures are illustrative with sources** — seed data carries
  `sources` (human-readable links, never raw API endpoints) and the UI
  labels estimates as such. Never present seed numbers as audited figures.
- Loaders read every file (no pagination limits).
- Verification gate: `bun tests/industry.test.mjs` — unique sector slugs,
  resolvable `sectorSlugs`/`applicationTags`, ROI math tripwire.

### Map data contract

Source-of-truth split for `/map` (plan: `docs/.plan/map.md`):

- **`data/plantwiki/map/species_data.js` is authoritative for coordinates** —
  regenerated by `bun run plantwiki:map`. ~1.395 of ~1.762 records carry
  `coordinates: [lat, lng]`, **all inside the Vietnam bbox** (no global
  coordinates exist yet). Parse pattern: slice the `[`…`]` array out of the
  `window.PLANTWIKI_SPECIES = …` file (same as the homepage point count).
- **`species.regions` frontmatter is authoritative for the world layer** —
  the page aggregates species counts per region at build time and pins them
  on the stylized world map at hand-tuned percentages. The region list is
  derived from the data (includes values outside the schema options, e.g.
  `Châu Á`, `Châu Phi`).
- **`species.climate` powers the climate view mode** — coverage is sparse
  (~263/458 species, almost all `Nhiệt đới`), so the UI must show the
  coverage ratio alongside the filter instead of implying dense data.
- **Slug join**: `scientific_name` in the dataset → species file slug
  (≥1.700/1.762 match). Pins link to `/species/[slug]`; region pins link
  to `/explorer?region=`. Explorer `q` remains a free-text search, while
  `region` filters the authoritative `species.regions` values.
- **Province labels are dirty** (mixed accent/case: `Binh Duong`,
  `Hanoicity`) — normalised through `normalizeProvince()` in
  `src/lib/map-data.mjs`; unmapped values fall into a `Chưa phân tỉnh`
  bucket. Field `region` in the dataset is uniformly `Toàn quốc` and is
  never used.
- **Zero map libraries** — image backgrounds + a vanilla-JS island
  (`src/components/map-client.ts`), deep links `?layer=&view=&region=`.
- Known debt (`TODO:`): `distributionPins` schema options (`pin--a…pin--f`)
  disagree with content values (`p1…p4`) and `Map.astro` keys (`p1…p6`);
  the distribution map on species profiles is commented out.
- Verification gate: `bun tests/map.test.mjs` — projection bounds,
  province normalisation, dataset↔slug join floor, region pin coverage.

## Pages

- `/` — hero, topic cards, featured species, map + stats, explorer teaser
- `/species` — database list
- `/species/[slug]` — wiki article: breadcrumb (group › family › genus), sticky
  table of contents from body `##` headings, floated taxobox (photo,
  classification, traits), references list
- `/taxonomy` — scientific tree browser (Tre: `Poaceae › Bambusoideae`;
  Gừng: `Zingiberaceae` flat by genus at `#gung`; species-derived counts,
  interactive expand + search)
- `/genus/[slug]` — wiki category page: every species of one genus
- `/search.json` — nav search index (one row per species)
- `/explorer` — filterable species discovery tool
- `/map` — geographic distribution view (vanilla-JS island): 2 layers
  (world aggregate pins ↔ Vietnam coordinate points), 3 view modes
  (habitat / climate / origins), region filters, interactive pins →
  species/explorer, regional stats, deep links `?layer=&view=&region=`
- `/gallery` — visual database
- `/community` — contributions
- `/industry` — industry hub: sectors, products, organizations, projects,
  reports with search/filter/deep links, species recommender and ROI
  calculator (vanilla-JS island)
- `/industry/[slug]` — sector detail: value chain, market stats, products,
  partners, projects, reports and matching species

## Troubleshooting

**Admin: "Work with Local Repository" button missing** — needs a Chromium browser
(File System Access API). Use the PAT sign-in elsewhere.

**Build fails "Could not parse MDX"** — a species body has raw `<` or `{`. Escape
it; `bun run verify` runs the same MDX compile as a tripwire.

## Project layout

```
server.mjs                  # prod static server for dist/
public/admin/               # Sveltia CMS: index.html + config.yml (schema)
scripts/                    # see "Data crawlers" + "Other scripts" above
  crawl-species.mjs         # biodiversity API crawler → .data/
  plantwiki.js              # genus crawler + exporter into content/species
  plantwiki-phenomics.js    # Gemini PDF → phenomics extractor
  screenshot.mjs            # page screenshots
tests/                      # tripwires, run all with `bun run test`
  cms.test.mjs              # config.yml ↔ content keys/values (no CMS data loss)
  groups.test.mjs · industry.test.mjs · map.test.mjs · explorer-region.test.mjs
  extraction.test.mjs · sections.test.mjs   # seven-sections pipeline
  inat.test.mjs             # iNat taxon pick, licence filter, co-occurrence
data/plantwiki/             # plantwiki crawl output + map dataset (tracked)
src/content.config.ts       # Astro content collections over content/
src/lib/data.ts             # per-collection loaders (getCollection)
content/                    # all editable content
docs/.plan/                 # per-feature plans (historical; approval to edit)
PROBE_SPECIES.md            # 30-species pilot of the seven-sections pipeline
```
