@README.md

> Read this `README.md` first — it is the authoritative project map (architecture,
> content model, pages, crawlers, troubleshooting). This file adds the working rules.

---

# Project Orientation (read before any task)

**Bambupedia** — a bamboo encyclopedia: Astro 6 static site + self-hosted TinaCMS,
served from ONE origin/port (34300) by `server.mjs`.

**Data flow:** `tina/config.ts` (schema) → `content/` files (species MDX, taxa JSON,
…) → levelDB datalayer index (built by `npm run build`) → `src/lib/data.ts` loaders
→ static pages. Admin edits update `content/` + the index; a rebuild is needed to
show on the live site (preview iframe uses on-demand `/tina-island/[name]` instead).

**Hard-won facts — do not relearn them:**
- Datalayer port must stay the default 9000 (hardcoded in `tina/database.ts`); a
  mismatch silently hangs "Indexing local files".
- `scripts/patch-tina-datalayer.mjs` (postinstall) patches an upstream connection
  race in `@tinacms/graphql` (tinacms#7294) — do not remove it.
- `listSpecies()` must pass `first: -1` (Tina defaults to 50 docs; there are 450+).
- Astro's own listener is redirected to port 0 in `server.mjs` so only the custom
  server binds `$PORT` — do not "fix" this.
- `.env` is gitignored; no custom API-key UI. Use `.env.example` conventions.

**Data enrichment:** `scripts/crawl-species.mjs` (primary crawler, output `.data/`),
`scripts/plantwiki.js` (genus crawler, can export into `content/species/`),
`scripts/plantwiki-phenomics.js` (Gemini PDF extraction, needs `GEMINI_API_KEY`).
Crawler output is data-prep, gitignored; it reaches the site only through
CMS fields (e.g. `imageUrl`) or explicit export (`plantwiki --to-astro`).

---

# Coding Guidelines

Behavioral guidelines to ensure high-quality, maintainable, and minimalistic code. Bias toward caution over speed.

## 1. Development Workflow & Planning

* **Plan First:** Draft multi-step plans with verifiable success criteria in `docs/.plan/<feature_name>.md` prior to implementation. Loop until verified.
* **Think Before Coding:** State assumptions explicitly. Present multiple interpretations if they exist.
* **Proactive Minimal Payload:** Ship the minimal working version first for complex requests and question the complexity. If the user insists, build it without debate. Explicitly state omitted elements.
* **Clarify & Push Back:** Stop and ask if a request is ambiguous. Suggest simpler approaches.
* **Goal-Driven Execution:** Transform tasks into concrete, verifiable goals.

### 1.1 The Execution Ladder

Stop at the first true statement:

1. Does this need to be built at all? No? Skip it.
2. Does it already exist in this codebase? Reuse the helper, util, or pattern.
3. Does the standard library do it? Use it.
4. Does a native platform feature cover it? Use it.
5. Does an already-installed dependency solve it? Use it.
6. Can this be one line? Do it.
7. Only then write the minimum code that works.

## 2. Simplicity & Minimalism

* **Minimum Viable Code:** Write only what is required to solve the problem. Default to the edge-case-correct option for ties.
* **No Speculation:** Zero unrequested features, single-use abstractions, or speculative flexibility.
* **Boundary Definition (When not to be lazy):** Never cut validation, error handling, security, accessibility, or data-loss protection. Never skip understanding; blind edits are prohibited.
* **Clean Logic:** Keep core logic linear and push implementation details to the edges. Boring beats clever.
* **Vanilla JS First:** Strictly avoid new frameworks or heavy libraries.

## 3. Surgical & Iterative Changes

* **Iterate:** Implement step-by-step. Ban sweeping modifications. Touch the fewest files possible.
* **Minimal Footprint:** Every modified line must trace directly to the task. The shortest working diff wins.
* **Do not Fix Unbroken Things:** Never refactor adjacent code or reformat unrelated lines. Tag pre-existing issues with `TODO:`.
* **Preserve Code (Deprecate):** Never delete unused code outright. Comment it out and tag as `DEPRECATED`.
* **Debug:** Fix root causes, not symptoms. Grep every caller end-to-end before editing. Fix the routing bottleneck once.
* **Testing:** Non-trivial logic requires exactly one runnable check (a tripwire). No bloated suites. Trivial one-liners require zero tests.

## 4. Coding Best Practices

* **Self-Documenting Code:** Code must explain itself. Omit comments if a senior developer can deduce the logic.
* **Functional & Stateless:** Default to functional, immutable, and stateless patterns.
* **Control Flow:** Enforce early returns. Ban deep nesting.
* **DRY (Don't Repeat Yourself):** Eradicate duplication via reusable components.
* **Constants:** Prefer constants over functions.

## 5. Formatting & Naming Conventions

* **Strict Formatting:**
* **Indentation:** Tabs only.
* **Semicolons:** Mandatory.
* **Braces:** One True Brace Style (1TBS).

* **Naming Conventions:**
* `camelCase`: Variables and functions. Make them instantly readable.
* `UPPER_SNAKE_CASE`: Constants and globals.
* `_prefix`: Internal or private functions.

## 6. HTML & CSS Design Philosophy

* **Utilitarian UI/UX:** Enforce a deeply clean, low-effect minimalist design.
* **Strict Standard Utilities:** Use predefined utility classes exclusively. NEVER use arbitrary, custom, or bracketed values.
* **Zero Costly Effects:** Ban purely cosmetic or performance-heavy CSS properties.

## 7. Deployment


## 8. Project Structure & Environment

* **Zero-Build Architecture:** Ban build systems, bundlers, and transpilers.
* **Native Quick Start:** Serve natively via vanilla Node.js, Deno, or Bun.
* **Browser-Native ES Modules:** Enforce native browser standards for frontend JS.
* **Flat & Shallow Directories:** Maintain a strictly flat folder structure.
* **Minimal Dependencies:** Ban bloated `package.json` files and massive `node_modules`.

---

## Documentation Location

All documentation and architecture diagrams reside in `docs/`.

**Agent Modification Policy:** Request user approval before editing any file in `docs/`. Append a `[YY-MM-DD]` comment to all approved edits.

---

# Working Protocol

Before modifying codebase logic, databases, routes, or assets:

1. You MUST read `/README.md` first (architecture, content model, crawler docs).
2. You MUST update `/README.md` for any intended schema, color palette, or logic shift BEFORE touching the active code.
3. Ensure no custom UI for API keys is generated. Rely strictly on standard `.env.example` configurations.
4. Do not delete or rename this file. Maintain architectural transparency.
5. Plan first and ask clarifying questions. Upon approval, track the plan in `TODO.md` and prepare unit tests in `tests/`; update `TODO.md` as items finish.
6. When done, request final approval; then move completed items into `CHANGELOG.md` and wipe `TODO.md`.
7. **Communication Protocol:** concise, decisive, fluff-free. Stop guessing; state the facts.

---
