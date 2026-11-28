# Replace TinaCMS with Sveltia CMS <!-- [26-11-28] -->

## Context
Tina self-hosting costs: levelDB datalayer, GraphQL client generation, Auth.js backend, esbuild bundle, postinstall patch (tinacms#7294), custom server shim, port juggling. Sveltia CMS = one static `admin/index.html` + `config.yml`, edits files in Git directly. Content files (`content/**/*.mdx|json`) already plain files → keep as-is.

Decisions (user):
- Backend: GitHub `royalgarter/bambupedia`, sign-in with PAT. Saves = commits.
- Deploy: manual `git pull && npm run build && restart`.
- Drop visual editing overlay, `tina-island`, Node adapter → pure static Astro.

## Steps (README.md updated FIRST per AGENTS.md; plan copy to `docs/.plan/sveltia.md` after approval)

1. **README.md** — rewrite CMS sections: Sveltia, GitHub PAT login, edit→commit→pull→build flow, remove Tina troubleshooting/ports/users. Mark old Tina notes DEPRECATED.

2. **Admin** — `public/admin/index.html` (Sveltia script, pinned version via unpkg) + `public/admin/config.yml`:
   - `backend: { name: github, repo: royalgarter/bambupedia, branch: master }`
   - `media_folder: public/uploads`, `public_folder: /uploads`
   - Collections ported 1:1 from `tina/config.ts`: species (folder, `extension: mdx`, `format: frontmatter`, body `widget: markdown`), taxa (`parent` → `relation` widget to taxa, value = filename slug), gallery, community, 5 industry collections, global (file collection). `optionList` → `select` multiple. Object lists → `list` + `fields`.
   - Drop `TinaUserCollection`; archive `content/users/` (DEPRECATED note, no secrets in repo).

3. **Data layer** — `src/lib/data.ts`: replace Tina client with Astro content collections (`src/content.config.ts`, `glob` loader per folder; `file`/glob for global). Same exported function names + return shapes (`_sys.filename` → keep a `slug`/filename field compat so pages change minimally). Removes 50-doc default bug for gallery/community.
   - Taxa `parent`: Tina stored path `content/taxa/x.json`; normalize to slug at read time (accept both) so existing JSON stays valid.

4. **Species body** — add `@astrojs/mdx`; render via `render(entry)`. Port `src/lib/extractSources.mjs` to a remark plugin: lift `> Nguồn:` blockquotes out of mdast, expose via `remarkPluginFrontmatter.sources` (mdast shape ≈ Tina AST: blockquote/text/link `url`). `MdxBody.astro` → `<Content />`.

5. **Strip Tina from pages** — remove `tinaField`/`data-tina-field` in `Layout.astro`, `index.astro`, `species/[slug].astro`, `MdxBody.astro`; comment out (DEPRECATED) `src/pages/tina-island/`, `src/lib/islands.ts`, `server/tina-backend.mjs`, `tina/`, `scripts/build-tina-backend.mjs`, `scripts/patch-tina-datalayer.mjs`.

6. **Build/serve** — `astro.config.mjs`: drop node adapter + tina integration, `output: 'static'`. `package.json`: `dev: astro dev --port 34300`, `build: astro build`, `start`: serve `dist/` on 34300 (`astro preview --port 34300 --host`, or trim `server.mjs` to static file serving if preview unfit for prod). Remove deps `tinacms`, `@tinacms/*`, `tinacms-authjs`, `next-auth`, `esbuild`, `@astrojs/node`, vite override, `postinstall`. `ensure-env.mjs` keep only `SITE_URL`; `.env.example` trimmed.

7. **Scripts** — `scripts/verify-crawl.mjs`: replace `@tinacms/mdx` `parseMDX` with `@mdx-js/mdx` `compile` (transitive via `@astrojs/mdx`) as MDX-parse tripwire.

8. **Tests** — `tests/cms.test.mjs`: every `config.yml` collection folder exists; every content file field key is declared in config (catch schema drift); extractSources remark plugin lifts sample footer.

## Risks
- MDX bodies valid for Tina may fail stricter MDX compile (`<`, `{`). Tripwire in step 7 runs over all ~458 files before cutover.
- Sveltia markdown widget may reformat MDX bodies on save (escaping). Verify on one species round-trip.
- PAT grants repo write; editors need GitHub collaborator access. Fine-grained token, contents:write only.

## Verification
1. `npm install && npm run build` — no Tina, all pages build, page count = before (compare `dist/` html count vs current build).
2. `node scripts/verify-crawl.mjs` MDX tripwire passes; `node tests/cms.test.mjs`, `tests/industry.test.mjs`, `tests/map.test.mjs`, `npm run verify:taxonomy` pass.
3. Spot-check `/species/bambusa-vulgaris`: body + "Nguồn tham khảo" list rendered; `/taxonomy`, `/industry/<slug>`, `/gallery` (>50 items shown if present).
4. `npm start`, open `/admin/`, sign in with PAT, edit one species field → commit appears on GitHub; `git pull && npm run build` → change live. Diff the commit: only intended field changed.
