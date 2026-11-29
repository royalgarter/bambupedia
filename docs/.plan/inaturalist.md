# iNaturalist enrichment [26-11-29]

Extend `scripts/crawl-species.mjs` with an iNaturalist step (public API, no key).
Output is data-prep only (`.data/`); nothing reaches the site without a later,
explicit CMS-field step.

## Calls per species (≈6, ≥1 s apart — iNat asks ≤60 req/min)

| Call | Gives |
|---|---|
| `GET /v1/taxa?q=<name>&rank=species` | taxon id (exact-name match only), `observations_count`, `wikipedia_url` |
| `GET /v1/taxa/{id}?all_names=true` | `taxon_photos` (licence filter), vernacular names (en/vi) |
| `GET /v1/observations/histogram?interval=month_of_year` | observations per month |
| same + `term_id=12&term_value_id=13` | flowering observations per month |
| `GET /v2/observations?quality_grade=research&geo=true&per_page=200&fields=id,location,observed_on,obscured` | sample of ≤200 global points (obscured dropped) |
| `GET /v1/identifications/similar_species` | species iNat users confuse with this one |

Post-pass (zero calls): **co-occurrence** between our own species = shared
1° grid cells of their points (Jaccard), top 10 per species →
`.data/inat-cooccurrence.json` + `inat.cooccurring` on each record.

## Rules
- Photos: keep only `cc0`, `cc-by`, `cc-by-sa` (no NC/ND).
- Taxon match must equal the scientific name (case-insensitive); else `inat: null`.
- Points are a sample (latest 200 research-grade), not full range.

## Success criteria
1. `bun run crawl -- --names "Bambusa vulgaris"` writes `inat` block with id 122530,
   ≥1 permitted photo, 12-month histograms, points, similar species.
2. `bun tests/inat.test.mjs` passes (licence filter, taxon pick, co-occurrence math).
3. `bun run test` stays green.

## Omitted (later step)
Site rendering / CMS fields (`imageUrl` fallback, map layer, phenology chart, related species).
