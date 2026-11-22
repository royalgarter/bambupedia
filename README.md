# Bambupedia

**Self-hosted TinaCMS on Astro** — the site and its CMS backend both run from this box.

Astro edition of the bamboo-encyclopedia: same content model and design system,
ported to the [tina-astro-starter](https://github.com/tinacms/tina-astro-starter)
layout (`tina/config.ts` + `tina/__generated__` client + `@tinacms/astro` integration).

- Site: `https://bambupedia.phamthanh.me` (proxied to port **34300**)
- Admin: `https://bambupedia.phamthanh.me/admin/index.html`
- Content API: `/api/tina/gql` (same-origin, auth-gated — mounted by `server.mjs`, not an Astro route)
- Login: username/password (Auth.js) — accounts live in `content/users/index.json`
  (default `admin` / `bamboo-admin-2026` — **change before exposing publicly**)
- Env: copy `.env.example` to `.env` (gitignored). `npm start` auto-generates
  `NEXTAUTH_SECRET` if missing — see `scripts/ensure-env.mjs`

## Quick start

```bash
npm install        # Node ≥ 22
npm run dev        # Tina dev server (4003) + datalayer (9003) + astro dev (34300)
```

- Site: http://localhost:34300
- Tina admin: http://localhost:34300/admin/index.html
- Tina dev GraphQL proxy: port 4003 (proxied through astro in dev)
- Datalayer: port 9003 (levelDB index — do not point the site/tunnel at this)

Local dev mode (`TINA_PUBLIC_IS_LOCAL=true`, already the dev default) skips auth entirely.

## Starting fresh (clone → running site)

Do these in order — the datalayer is empty until step 2, so the site cannot serve
content without it:

1. **Install + bootstrap** — `npm install` (Node ≥ 22). The `postinstall` hook
   auto-patches the Tina datalayer connection race — do not skip or remove it.
2. **Build the index** — `npm run build`. Runs `tinacms build` (levelDB index +
   admin assets + generated client) → `astro build` → bundles the Tina backend.
   If it hangs at "Indexing local files", see Troubleshooting below.
3. **Environment** — `cp .env.example .env`. `NEXTAUTH_SECRET` is auto-generated
   by `npm start`. Local dev (`TINA_PUBLIC_IS_LOCAL=true`, the default) skips auth.
   For public/prod: set `NEXTAUTH_URL` + `SITE_URL` and `TINA_PUBLIC_IS_LOCAL=false`.
4. **Run** — dev: `npm run dev`; prod: `npm start` (after a build). Same port,
   one origin: site at `/`, admin at `/admin/index.html`.
5. **Change the default CMS login** — `content/users/index.json` ships with
   `admin / bamboo-admin-2026`. Change it before exposing via tunnel
   (`cloudflared tunnel --url http://localhost:34300`).
6. **Optional: data enrichment** — the crawlers (see "Data crawlers" below) are
   independent of the site build and never block it:
   ```bash
   npm run crawl                      # enrich existing species → .data/
   npm run merge-crawl                # merge results into content/species frontmatter
   npm run build && npm start         # rebuild to see enriched cards
   npm run plantwiki -- <genus> all   # only when adding new genera
   ```

Sanity check after step 4: load `/`, open `/admin/index.html`, save one edit,
then rebuild (`npm run build`) and confirm the edit on the live page.

### Data enrichment workflow (crawling + merging)

`npm run crawl` walks every species in `content/species/*.mdx` through ~10
public APIs (OneZoom, GBIF, Wikidata, Wikipedia, EoL, …) with a 300ms polite
delay — expect **1.5–3 hours** for the full ~450 species on the first run.
It is interruptible and resumable: every response is cached in `.data/raw/`,
so re-running picks up where it left off and a partial crawl is fine.

```bash
npm run crawl                            # full run (resumable)
npm run crawl -- --names "Bambusa vulgaris"   # targeted run — minutes
npm run verify                           # report species with missing information
npm run verify -- --fix                  # recrawl affected species + fill missing fields
npm run verify -- --fix --dry            # preview the fix pass without changing anything
npm run merge-crawl -- --dry             # preview what would change
npm run merge-crawl                      # apply to content/species/*.mdx
```

`npm run verify` checks every `content/species/*.mdx` for missing
`imageUrl`, `commonNameEn`/`commonNameVi`, `family`, `genus`, `height`,
`diameter`, or a placeholder-only body. A gap is only reported as fixable when the crawled data
in `.data/species/` actually has a value for it — species whose sources simply
have no image are flagged but never chased. `--fix` re-runs the crawler for the
affected slugs only (`--force` when a record exists but is incomplete), then
writes the missing frontmatter fields (still never overwriting editor-written
values). Exit code is 1 when anything is missing, so it can gate CI.

`npm run merge-crawl` fills only MISSING frontmatter fields (never overwrites
what editors wrote): `height` parsed from the full Wikipedia article
(elevations are rejected: >50 m, thousands notation like "1,100 m" (=1100),
and "0–X m" ranges — plants have no zero lower bound), `diameter`
parsed from the same text ("10–15 cm in diameter"; the cm value must be
IMMEDIATELY followed by its keyword — a wide gap would capture unrelated
prose such as "internode length is 30–60 cm, and diameter is 0.8–1.2 cm" —
capped at 50 cm, the widest real culm), `size`
category derived from height (Khổng lồ ≥ 20 m, Lớn ≥ 8 m, else Vừa — drives
the explorer filter), and `commonNameEn`/`commonNameVi` from crawl
vernaculars. Junk candidates (wiki list-pages, cross-species redirect leaks)
are filtered. Species without height data in the sources keep `—` on the
cards — that is honest data, not a bug.

## Editing flow

Saves through the admin write to `content/` via the FilesystemBridge and update
the levelDB index. Public pages are **prerendered static HTML** (`output: 'static'`),
so a rebuild (`npm run build`) is needed for edits to appear on the live site.
Inside the admin preview iframe, pages re-fetch through the on-demand
`/tina-island/[name]` route (`prerender = false`) so the editor overlay works live.

The data layer requires the index built by `tinacms build` — always run
`npm run build` after cloning or changing the schema.

## Production

```bash
npm run build   # tinacms build (index + admin assets) → astro build → bundle dist/server/tina-backend.mjs
npm start       # server.mjs: serves dist/ + /api/tina/* on PORT (default 34300)
npm run prod    # build + start
```

`server.mjs` is a plain Node http server: it routes `/api/tina/*` to the
TinaNodeBackend (bundled to `dist/server/tina-backend.mjs` because it needs Node
req/res and the generated database client) and everything else to the
`@astrojs/node` standalone entry. Everything is served from **one origin on one
port** — exactly what a reverse proxy or tunnel wants.

### Cloudflare tunnel

Point the tunnel at the site port, not at Tina's internal ports:

```bash
cloudflared tunnel --url http://localhost:34300
```

- ✅ `34300` — site + `/admin` + `/api/tina` (dev and prod)
- ❌ `4003` — Tina dev GraphQL server (internal)
- ❌ `9003` — datalayer (internal)

For prod auth, set `NEXTAUTH_URL` and `SITE_URL` to your public URL in `.env`
and make sure `TINA_PUBLIC_IS_LOCAL=false` — `NEXTAUTH_SECRET` is generated
automatically by `npm start` when missing.

## Data crawlers (`scripts/`)

Five self-contained crawlers enrich the site with public biodiversity data.
None need npm dependencies (Node ≥ 18 built-in `fetch`). Their outputs are
data-prep artifacts and are gitignored — the site reads content through the
Tina datalayer; crawler output feeds it via targeted fields (e.g. `imageUrl`).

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

Output: `.data/index.json`, `.data/species/<slug>.json`, `.data/phylogeny.json`,
`.data/raw/` (response cache — re-runs skip the network unless `--force`).

Note: World Flora Online has no reachable public REST API and Kew POWO is
Cloudflare-gated, so neither is crawled; their data is effectively covered via
GBIF + IPNI ids (which OneZoom already cross-references). OneZoom's `API/getOTT`
is documented but not deployed on the live server — the GBIF `species/match`
endpoint covers the same id-fallback need. Wikimedia endpoints rate-limit
aggressively (429); the response cache + retries handle this — just re-run.
Source list per the team notes in `../public_api.md`.

```bash
npm run crawl                                  # all species from content/species/*.mdx
npm run crawl -- --names "Bambusa vulgaris"    # specific species
npm run crawl -- --langs en,vi,fr,zh           # extra languages
npm run crawl -- --force                       # bypass cache
npm run crawl -- --out /tmp/x --delay 500      # custom output dir / rate limit
```

The OneZoom public key (0) allows 5 taxa/request — pass a real key via
`--onezoom-key` for bigger batches.

### `plantwiki.js` — genus crawler + Astro exporter (predecessor, kept)

Larger, older crawler covering the same APIs plus NCBI Entrez and IPNI, with
429/503 retry + exponential backoff. It works on whole genera rather than the
species list, and can push results into the CMS:

- Crawls a genus → writes full JSON records to `data/plantwiki/species/`
- `--sync-map` — regenerates the map dataset `data/plantwiki/map/species_data.js`
- `--to-astro` — exports crawled records into `content/species/*.mdx` (Tina format)
- `--sync-map --to-astro` — both in one pass

```bash
npm run plantwiki -- Curcuma 3        # crawl 3 species of genus Curcuma
npm run plantwiki -- Curcuma all      # crawl the whole genus
npm run plantwiki:map                 # regenerate map dataset only
npm run plantwiki:astro               # sync map + export records into the CMS
```

### `plantwiki-phenomics.js` — AI phenomics extraction

Extracts phenotyping/phenomics data from a scientific paper PDF using the
Gemini API and merges it into a crawled species JSON record (skips fields
already populated unless `--force`). Requires `GEMINI_API_KEY` in the
environment (or `--key`). System prompt lives in `tasks/phenomics_extraction.md`.

```bash
npm run phenomics -- paper.pdf "Zingiber zerumbet"            # extract + merge
npm run phenomics -- paper.pdf 3946339 -o phenomics.json      # save to file only
npm run phenomics -- paper.pdf "Zingiber zerumbet" --dry-run  # preview changes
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
node scripts/fetch-sources.mjs --list .data/pilot.txt --force
node scripts/extract-sections.mjs --list .data/pilot.txt                    # report only (~5 min for 30)
node scripts/extract-sections.mjs --list .data/pilot.txt --write            # write bodies
node scripts/extract-sections.mjs --list .data/pilot.txt --concurrency 4    # parallel species
```

Sections never touch `tina/config.ts` — they live in the existing `body` field.
Plan + source matrix: `docs/.plan/seven-sections.md`.

### Other scripts

- `ensure-env.mjs` — auto-generates `NEXTAUTH_SECRET` (runs on `npm start`)
- `merge-crawl-data.mjs` — merge crawler output into CMS frontmatter (missing fields only)
- `enrich-species-use-cards.mjs` — hand-curated `applicationTags` + `useCards` map for industry sectors (dry-run default, `--write` to apply)
- `verify-crawl.mjs` — completeness check + targeted recrawl fix pass (`npm run verify`)
- `build-tina-backend.mjs` — esbuild bundle of the Tina backend (part of `npm run build`)
- `start-prod.mjs` — production launcher (`npm start`)
- `patch-tina-datalayer.mjs` — postinstall fix for the Tina datalayer connection race (see Troubleshooting)
- `kill.mjs` — stop dev servers (`npm run kill`)
- `screenshot.mjs` — page screenshots for visual checks

## Stack

- Astro 6 (`output: 'static'` + `@astrojs/node` standalone adapter)
- TinaCMS 3.x self-hosted: `@tinacms/datalayer` (levelDB + FilesystemBridge),
  `tinacms-authjs` (Auth.js username/password), `@tinacms/astro` integration
- Plain CSS design system ported from the approved wireframe
  (`../bamboo-template-reference.html`) — bamboo greens, cream paper,
  soft shadows, pill chips and bamboo-pattern photo placeholders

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
| `TinaUserCollection` | `content/users/index.json` | CMS login accounts (self-hosted auth) |

### Taxonomy data contract

Source-of-truth split for `/taxonomy` (plan: `docs/.plan/taxonomy.md`):

- **`species` frontmatter is authoritative for counts** — genus → species tallies
  come from `content/species/*.mdx`, never from hand-written `childrenSummary`.
- **`taxa` JSON is authoritative for hierarchy and prose** — ranks, `parent`
  references, `order` (display sort), `descriptionVi`.
- **Ranks are lowercase** (`family` / `subfamily` / `tribe` / `subtribe` /
  `genus`) — both in the JSON and in `tina/config.ts` options. Mixed-case ranks
  from older admin entries are normalised at read time in `src/lib/taxonomy.ts`.
- **Scope is bamboo only**: the page renders the `Poaceae › Bambusoideae`
  subtree. Non-bamboo nodes (e.g. `Zingiber` → `Zingiberaceae`) may exist in
  `content/taxa/` for data completeness but are excluded from the page.
- **Tribe/subtribe are derived, not scraped**: `GENUS_TRIBE` in
  `src/lib/taxonomy-map.mjs` (hand-checked, shared by the page via
  `src/lib/taxonomy.ts` and by `verify:taxonomy`) fills gaps left by species
  frontmatter (264/267 bamboo species have no `tribe` field).
- Verification gate: `npm run verify:taxonomy` (`scripts/verify-taxonomy.mjs`) —
  no orphan genera, no non-bamboo genus under `Bambusoideae`, resolvable
  parents, valid ranks, counts sum to the bamboo species total.

### Industry data contract

Source-of-truth split for `/industry` (plan: `docs/.plan/industry.md`):

- **Slug = file name** (`_sys.filename`). Every cross-reference between
  industry collections is a `string[]` of slugs (`sectorSlugs`) — Tina's
  `reference` type does not support `list: true` in this version (same
  constraint as `global.featuredSpecies`).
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
- Every industry loader passes `first: -1` (Tina's 50-document default).
- Verification gate: `node tests/industry.test.mjs` — unique sector slugs,
  resolvable `sectorSlugs`/`applicationTags`, ROI math tripwire.

### Map data contract

Source-of-truth split for `/map` (plan: `docs/.plan/map.md`):

- **`data/plantwiki/map/species_data.js` is authoritative for coordinates** —
  regenerated by `npm run plantwiki:map`. ~1.395 of ~1.762 records carry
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
- Verification gate: `node tests/map.test.mjs` — projection bounds,
  province normalisation, dataset↔slug join floor, region pin coverage.

## Pages

- `/` — hero, topic cards, featured species, map + stats, explorer teaser
- `/species` — database list
- `/species/[slug]` — species profile with tabs, quick facts, map, ID gallery
- `/taxonomy` — scientific tree browser (bamboo only: `Poaceae › Bambusoideae`;
  species-derived genus counts, interactive expand + search)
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

**`tinacms build`/`dev` hangs forever at "Indexing local files" (~0% CPU)**

Two causes, both addressed in this repo:
1. The datalayer port must match the one hardcoded in `tina/database.ts`
   (`createLocalDatabase()` defaults to 9000). A `--datalayer-port` flag pointing
   elsewhere makes the index client talk to a port nobody listens on and every
   operation queues silently. Keep the scripts on the default.
2. Upstream race: the CLI client connects before the datalayer server's
   `listen()` completes; a lost race (ECONNREFUSED) is swallowed with no retry
   (tinacms/tinacms#7294 — Node ≥25 loses it almost every run). Fixed by
   `scripts/patch-tina-datalayer.mjs`, which runs on `postinstall` and patches
   every installed `@tinacms/graphql` copy to retry the connection.

## Project layout

```
server.mjs                  # prod server: /api/tina/* → Tina backend, rest → Astro
server/tina-backend.mjs     # TinaNodeBackend + AuthJS provider (bundled by build)
scripts/                    # see "Data crawlers" + "Other scripts" above
  crawl-species.mjs         # biodiversity API crawler → .data/
  plantwiki.js              # genus crawler + exporter into content/species
  plantwiki-phenomics.js    # Gemini PDF → phenomics extractor
  screenshot.mjs            # page screenshots
tina/
  config.ts                 # schema + self-hosted config (admin → /api/tina/gql)
  database.ts               # createLocalDatabase() — levelDB + FilesystemBridge
  __generated__/            # generated client (gitignored — built by tinacms)
src/lib/data.ts             # per-collection loaders via the database client
src/pages/tina-island/      # on-demand island refetch route (live editing)
content/                    # all editable content
```
