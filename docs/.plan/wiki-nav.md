<!-- [26-11-28] approved -->
# Wiki navigation: Bamboo & Ginger

Goal: treat Tre (Poaceae) and Gừng (Zingiberaceae) as two equal groups with
wiki-grade navigation.

## Decisions
- Group derives from species `family` (no schema change): `src/lib/groups.mjs`.
- Ginger tree is flat (Zingiberaceae › genus) — no hand-checked tribe map yet.
- Brand stays "Bambupedia"; hero/copy covers both groups.

## Steps / success criteria
1. `groups.mjs` — every species maps to exactly one group (tripwire `tests/groups.test.mjs`).
2. `/search.json` built from species; covers every slug (same tripwire).
3. Nav: brand, group links, links, search box with keyboard `/` focus; single line ≥ lg.
4. `/taxonomy` renders both trees; `verify:taxonomy` still green.
5. `/genus/[slug]` page per genus: breadcrumb, description, species list.
6. Species page: breadcrumb Họ › Chi › Loài, taxobox, TOC.
7. `bun run test` + `bun run build` green; screenshots desktop + 390×844.
