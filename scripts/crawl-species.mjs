#!/usr/bin/env node
/**
 * crawl-species.mjs — public-API species crawler (OneZoom-first chain)
 *
 * Chain: scientific name
 *   → Open Tree of Life TNRS  → OTT ID
 *   → OneZoom API             → cross-DB ids (gbif, eol, wikidata, ncbi, iucn, ipni, worms, irmng)
 *                               → vernacular names (any language)
 *   → GBIF REST               → full taxonomy + vernacular names
 *   → Wikidata EntityData     → sitelinks (all languages) + image (P18)
 *   → Wikipedia REST          → summaries per language sitelink
 *   → EoL search              → page id + url
 *   → IUCN                    → redlist profile URL (no open token API)
 *   → iNaturalist             → photos (cc0/cc-by/cc-by-sa), phenology, points, similar species
 *                               + post-pass co-occurrence between our species (.data/inat-cooccurrence.json)
 *
 * Output:
 *   .data/index.json            master index of crawled species
 *   .data/species/<slug>.json   merged full record per species
 *   .data/raw/<source>/<id>.json  raw responses (cache; re-runs skip network)
 *
 * Usage:
 *   bun scripts/crawl-species.mjs                     # names from content/species/*.mdx
 *   bun scripts/crawl-species.mjs --names "Bambusa vulgaris, Phyllostachys edulis"
 *   bun scripts/crawl-species.mjs --force             # ignore raw cache
 *   bun scripts/crawl-species.mjs --langs en,vi,fr
 *   bun scripts/crawl-species.mjs --out /tmp/species-data
 *
 * Requires Node >= 18 (global fetch). Zero npm dependencies.
 */

import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const args = process.argv.slice(2);
function argOf(flag, fallback) {
  const i = args.indexOf(flag);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
}
const hasFlag = (f) => args.includes(f);

const FORCE = hasFlag('--force');
const LANGS = argOf('--langs', 'en,vi').split(',').map((s) => s.trim()).filter(Boolean);
const OUT_DIR = path.resolve(argOf('--out', path.join(PROJECT_ROOT, '.data')));
const RAW_DIR = path.join(OUT_DIR, 'raw');
const SPECIES_DIR = path.join(OUT_DIR, 'species');
const DELAY_MS = Number(argOf('--delay', '300')); // polite inter-request delay
const TIMEOUT_MS = Number(argOf('--timeout', '25000'));

// OneZoom public API key (0) is limited to 5 taxa per request.
const OZ_KEY = argOf('--onezoom-key', '0');
const OZ_BATCH = OZ_KEY === '0' ? 5 : 100;

const UA = 'bamboo-encyclopedia-crawler/1.0 (contact: local dev)';

// Recorded in .data/index.json — must be declared before main() uses it.
const SOURCE_LIST = ['opentree-tnrs', 'onezoom-otts2identifiers', 'onezoom-otts2vns', 'onezoom-node_images', 'onezoom-popularity', 'gbif', 'gbif-match-fallback', 'wikidata', 'wikipedia', 'eol', 'iucn-url', 'wikispecies', 'opentree-phylogeny', 'inaturalist'];

// ---------------------------------------------------------------------------
// Content sources
// ---------------------------------------------------------------------------
const SCIENTIFIC_NAMES = argOf('--names', null)?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function slugify(name) {
  return name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
}

async function exists(p) {
  try { await access(p); return true; } catch { return false; }
}

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}

async function writeJson(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2), 'utf8');
}

let requestCount = 0;
async function apiFetch(url, { method = 'GET', body = null, headers = {}, label = '', delay = DELAY_MS } = {}) {
  const cacheKey = url + (body ? '::' + JSON.stringify(body) : '');
  const cacheFile = path.join(RAW_DIR, '_urlhash', encodeURIComponent(hash(cacheKey)) + '.json');

  if (!FORCE && (await exists(cacheFile))) {
    const cached = await readJson(cacheFile);
    if (cached) return cached;
  }

  const doFetch = async () => {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(new Error('timeout')), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method,
        body: body ? JSON.stringify(body) : null,
        headers: { 'User-Agent': UA, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
        signal: ctrl.signal,
        redirect: 'follow',
      });
      const text = await res.text();
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} ${label || url}`);
        err.status = res.status;
        err.retryAfter = Number(res.headers.get('retry-after')) || 0;
        err.body = text.slice(0, 500);
        throw err;
      }
      try { return JSON.parse(text); } catch { return text; }
    } finally {
      clearTimeout(t);
    }
  };

  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const data = await doFetch();
      await writeJson(cacheFile, data);
      requestCount++;
      await sleep(delay);
      return data;
    } catch (e) {
      lastErr = e;
      const retriable = !e.status || e.status === 429 || e.status >= 500;
      console.warn(`  ⚠ ${label || url}: ${e.message}${retriable ? ` (retry ${attempt}/3)` : ''}`);
      if (!retriable) break;
      // Honour Retry-After (Wikimedia 429 windows are often longer than the default backoff).
      await sleep(e.retryAfter > 0 ? e.retryAfter * 1000 : 1000 * attempt * 2);
    }
  }
  throw lastErr;
}

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  return Math.abs(h).toString(36) + '-' + str.length.toString(36);
}

// ---------------------------------------------------------------------------
// Source fetchers
// ---------------------------------------------------------------------------

/** Open Tree of Life TNRS: scientific names → OTT ids. */
async function resolveOttIds(names) {
  const out = {};
  for (const n of names) {
    try {
      const res = await apiFetch('https://api.opentreeoflife.org/v3/tnrs/match_names', {
        method: 'POST',
        body: { names: [n], context: 'All life', do_approximate_matching: false },
        label: `tnrs:${n}`,
      });
      const match = res?.results?.[0]?.matches?.[0]?.taxon;
      out[n] = match
        ? { ottId: match.ott_id, ottName: match.name, uniqueName: match.unique_name ?? match.name, flags: match.flags ?? [] }
        : null;
    } catch (e) {
      console.warn(`  ✗ TNRS failed for "${n}": ${e.message}`);
      out[n] = null;
    }
  }
  return out;
}

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** OneZoom: OTT ids → identifiers in other databases. */
async function onezoomIdentifiers(ottIds) {
  const ids = {};
  for (const batch of chunk(ottIds, OZ_BATCH)) {
    const url = `https://www.onezoom.org/API/otts2identifiers?key=${OZ_KEY}&otts=${batch.join(',')}`;
    const res = await apiFetch(url, { label: `onezoom:idents(${batch.length})` });
    const headers = res?.headers ?? {};
    const inv = Object.fromEntries(Object.entries(headers).map(([k, v]) => [v, k]));
    for (const [ott, arr] of Object.entries(res?.ids ?? {})) {
      ids[ott] = {};
      arr.forEach((val, i) => { if (val !== null && inv[i]) ids[ott][inv[i]] = val; });
    }
  }
  return ids;
}

/** OneZoom: OTT ids → vernacular names per language. */
async function onezoomVernaculars(ottIds, langs) {
  const out = {};
  for (const lang of langs) {
    for (const batch of chunk(ottIds, OZ_BATCH)) {
      const url = `https://www.onezoom.org/API/otts2vns?key=${OZ_KEY}&otts=${batch.join(',')}&lang=${lang}&nulls=1`;
      const res = await apiFetch(url, { label: `onezoom:vns(${lang})` });
      for (const [ott, name] of Object.entries(res ?? {})) {
        if (ott === 'lang') continue;
        out[ott] ??= {};
        out[ott][lang] = name ?? null;
      }
    }
  }
  return out;
}

/** Normalize an ISO language code ("vie", "vi-VN", "eng") to a 2-letter code. */
function lang2(code) {
  try { return new Intl.Locale(code).language; } catch { return code; }
}

const VERNAC_SOURCE_SCORE = { wikipedia: 3, wikidata: 2, onezoom: 1.5, gbif: 1 };
const isAscii = (s) => /^[\x00-\x7F]*$/.test(s);

/** Pick the best vernacular name per language from ranked candidates. */
function pickVernacular(cands) {
  // OneZoom names are ASCII-folded ("tre mo", "mao zhu", "mosochiku"). Rules:
  //  - skip OneZoom for a lang if another source has a real-script (non-ASCII) name
  //  - skip OneZoom single-token forms when another source covers that lang at all
  //  - keep multi-word OneZoom names ("common bamboo") when others are generic/absent
  const langs = new Set(cands.map((c) => c.lang));
  const excluded = new Set();
  for (const lang of langs) {
    const others = cands.filter((c) => c.lang === lang && c.source !== 'onezoom');
    const realScript = others.some((c) => !isAscii(c.name));
    for (const c of cands) {
      if (c.lang !== lang || c.source !== 'onezoom') continue;
      if (realScript || (others.length > 0 && !c.name.includes(' '))) excluded.add(c);
    }
  }

  const best = {};
  for (const c of cands) {
    if (excluded.has(c)) continue;
    const name = (c.name ?? '').trim();
    if (!name || !/^[\p{L}]/u.test(name)) continue;
    const cur = best[c.lang];
    const score = (c.preferred ? 4 : 0) + (VERNAC_SOURCE_SCORE[c.source] ?? 0);
    if (!cur || score > cur.score) best[c.lang] = { name, score };
  }
  return Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.name]));
}

/** GBIF: usageKey → full taxonomy + vernacular names. */
async function gbifSpecies(nubKey) {
  const sp = await apiFetch(`https://api.gbif.org/v1/species/${nubKey}`, { label: `gbif:${nubKey}` });
  let vernacular = [];
  try {
    vernacular = await apiFetch(`https://api.gbif.org/v1/species/${nubKey}/vernacularNames?limit=50`, { label: `gbif:vern:${nubKey}` });
  } catch { /* optional */ }
  return {
    key: sp?.key ?? nubKey,
    scientificName: sp?.scientificName,
    canonicalName: sp?.canonicalName,
    authorship: sp?.authorship,
    rank: sp?.rank,
    taxonomy: {
      kingdom: sp?.kingdom, phylum: sp?.phylum, class: sp?.class,
      order: sp?.order, family: sp?.family, genus: sp?.genus, species: sp?.species,
    },
    vernacularNames: (vernacular?.results ?? []).map((v) => ({ name: v.vernacularName, lang: lang2(v.language || ''), preferred: v.preferred ?? false })),
  };
}

/** Normalize a Wikidata id: OneZoom returns bare numbers (3219428) → "Q3219428". */
function normalizeQid(qid) {
  const s = String(qid).trim().toUpperCase();
  return s.startsWith('Q') ? s : 'Q' + s;
}

/** Wikidata: QID → sitelinks (all languages), image claim, and taxon id claims. */
async function wikidataEntity(qid) {
  const qidStr = normalizeQid(qid);
  const raw = await apiFetch(`https://www.wikidata.org/wiki/Special:EntityData/${qidStr}.json`, { label: `wikidata:${qidStr}` });
  const ent = raw?.entities?.[qidStr];
  if (!ent) return null;
  return {
    qid: qidStr,
    labels: ent.labels ?? {},
    descriptions: ent.descriptions ?? {},
    sitelinks: Object.fromEntries(
      Object.entries(ent.sitelinks ?? {}).map(([k, v]) => [k.replace('wiki', ''), v.title])
    ),
    claims: {
      image: ent.claims?.P18?.[0]?.mainsnak?.datavalue?.value ?? null,
      gbifId: ent.claims?.P846?.[0]?.mainsnak?.datavalue?.value ?? null,
      eolId: ent.claims?.P830?.[0]?.mainsnak?.datavalue?.value ?? null,
      iucnId: ent.claims?.P627?.[0]?.mainsnak?.datavalue?.value ?? null,
      ipniId: ent.claims?.P961?.[0]?.mainsnak?.datavalue?.value ?? null,
      ncbiId: ent.claims?.P685?.[0]?.mainsnak?.datavalue?.value ?? null,
      // biology facts from the member's public_api.md suggestion
      parentTaxon: ent.claims?.P171?.[0]?.mainsnak?.datavalue?.value?.id ?? null,
      taxonRank: ent.claims?.P105?.[0]?.mainsnak?.datavalue?.value?.id ?? null,
      iucnThreatStatus: ent.claims?.P141?.[0]?.mainsnak?.datavalue?.value?.id ?? null,
      endemicTo: (ent.claims?.P183 ?? []).map((c) => c.mainsnak?.datavalue?.value?.id).filter(Boolean),
      rangeMapImage: ent.claims?.P181?.[0]?.mainsnak?.datavalue?.value ?? null,
    },
  };
}

/** Wikipedia REST summary for a language + title. */
async function wikipediaSummary(lang, title) {
  const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replaceAll(' ', '_'))}?redirect=true`;
  const s = await apiFetch(url, { label: `wiki:${lang}:${title}` });
  if (!s || s.type === 'Internal error' || s.status === 404) return null;
  return {
    lang,
    title: s.titles?.normalized ?? title,
    pageid: s.pageid,
    extract: s.extract ?? null,
    extractFull: await wikipediaFullExtract(lang, s.titles?.normalized ?? title),
    description: s.description ?? null,
    thumbnail: s.thumbnail?.source ?? null,
    originalImage: s.originalimage?.source ?? null,
    url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(s.titles?.canonical ?? title.replaceAll(' ', '_'))}`,
  };
}

/**
 * Full plaintext article (lead + body) — the REST summary often omits
 * height/diameter, which usually appear deeper in the article.
 * Non-fatal: returns null on any failure so the lead extract still works.
 */
async function wikipediaFullExtract(lang, title) {
  try {
    const url = `https://${lang}.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(title)}`;
    const res = await apiFetch(url, { label: `wiki-full:${lang}:${title}` });
    return res?.query?.pages?.[0]?.extract ?? null;
  } catch {
    return null;
  }
}

/** OneZoom popularity: OTT ids → phylogenetically-informed popularity + global rank. */
async function onezoomPopularity(ottIds) {
  const out = {};
  for (const batch of chunk(ottIds, OZ_BATCH)) {
    const url = `https://www.onezoom.org/popularity/list?key=${OZ_KEY}&otts=${batch.join(',')}`;
    const res = await apiFetch(url, { label: `onezoom:pop(${batch.length})` });
    const h = res?.header ?? {};
    for (const row of res?.data ?? []) {
      out[row[h.ott]] = {
        score: row[h.popularity] ?? null,
        rank: h.popularity_rank != null ? row[h.popularity_rank] : null, // rank only valid for species
        totalSpecies: res?.tot_spp ?? null,
      };
    }
  }
  return out;
}

/** GBIF backbone match: name → usageKey (fallback when TNRS fails). */
async function gbifMatch(name) {
  const res = await apiFetch(`https://api.gbif.org/v1/species/match?name=${encodeURIComponent(name)}`, { label: `gbif-match:${name}` });
  if (!res || res.matchType === 'NONE' || !res.usageKey) return null;
  return { usageKey: res.usageKey, scientificName: res.scientificName, matchType: res.matchType, confidence: res.confidence, status: res.status };
}

/** Wikidata wbgetentities: batch-resolve labels for claim QIDs. */
async function wbgetLabels(qids, langs) {
  const uniq = [...new Set(qids.filter(Boolean))];
  const out = {};
  for (const batch of chunk(uniq, 50)) {
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${batch.map(encodeURIComponent).join('%7C')}&props=labels&languages=${langs.map(encodeURIComponent).join('%7C')}&format=json&formatversion=2`;
    const res = await apiFetch(url, { label: `wbget:labels(${batch.length})` });
    for (const [qid, ent] of Object.entries(res?.entities ?? {})) {
      out[qid] = Object.fromEntries(langs.map((l) => [l, ent.labels?.[l]?.value ?? null]));
    }
  }
  return out;
}

/** OneZoom node_images: OTT ids → CC/PD representative images. */
async function onezoomNodeImages(ottIds) {
  const images = {};
  for (const batch of chunk(ottIds, OZ_BATCH)) {
    const url = `https://www.onezoom.org/API/node_images?key=${OZ_KEY}&otts=${batch.join(',')}`;
    const res = await apiFetch(url, { label: `onezoom:images(${batch.length})` });
    const h = res?.headers ?? {};
    const col = (arr, key) => arr[h[key]];
    for (const [ott, info] of Object.entries(res?.taxa ?? {})) {
      images[ott] = (info?.otts ?? []).map((imgOtt) => {
        const row = res?.images?.[String(imgOtt)];
        if (!row) return null;
        return {
          ott: imgOtt,
          scientificName: col(row, 'name'),
          url: col(row, 'url'),
          rights: col(row, 'rights'),
          licence: col(row, 'licence'),
          rating: col(row, 'rating'),
        };
      }).filter(Boolean);
    }
  }
  return images;
}

/** Wikispecies: wikitext excerpt for a scientific name (taxonomy repository). */
async function wikispeciesPage(scientificName) {
  const url = 'https://species.wikimedia.org/w/api.php?action=query&titles=' + encodeURIComponent(scientificName.replace(/ /g, '_')) +
    '&prop=revisions&rvprop=content&rvslots=main&format=json&formatversion=2&redirects=1';
  const res = await apiFetch(url, { label: `wikispecies:${scientificName}` });
  const page = res?.query?.pages?.[0];
  if (!page || page.missing) return null;
  const wikitext = page?.revisions?.[0]?.slots?.main?.content ?? '';
  return {
    pageid: page.pageid,
    title: page.title,
    url: `https://species.wikimedia.org/wiki/${encodeURIComponent(page.title.replaceAll(' ', '_'))}`,
    wikitextExcerpt: wikitext.slice(0, 4000),
  };
}

/** EoL page details for a known EoL id. */
async function eolPageDetails(eolId) {
  const res = await apiFetch(`https://eol.org/api/pages/1.0/${eolId}.json?details=false`, { label: `eol:page:${eolId}` });
  if (!res?.taxonConcept) return null;
  return {
    id: res.taxonConcept.identifier,
    scientificName: res.taxonConcept.scientificName,
    richnessScore: res.taxonConcept.richness_score ?? null,
  };
}

/**
 * Open Tree of Life phylogeny for the whole set:
 * induced_subtree (Newick connecting all species) + node_info (clade size) per species.
 */
async function opentreePhylogeny(ottIds) {
  const sub = await apiFetch('https://api.opentreeoflife.org/v3/tree_of_life/induced_subtree', {
    method: 'POST',
    body: { ott_ids: ottIds.map(Number) },
    label: `otl:subtree(${ottIds.length})`,
  });
  const nodeInfos = {};
  for (const id of ottIds) {
    try {
      const ni = await apiFetch('https://api.opentreeoflife.org/v3/tree_of_life/node_info', {
        method: 'POST',
        body: { ott_id: Number(id) },
        label: `otl:node:${id}`,
      });
      nodeInfos[id] = { numTips: ni?.num_tips ?? null, synthId: ni?.synth_id ?? null };
    } catch (e) {
      console.warn(`  ⚠ node_info ${id}: ${e.message}`);
    }
  }
  return { newick: sub?.newick ?? null, broken: sub?.broken ?? {}, nodeInfos };
}

/** Fallback: MediaWiki search when no sitelink exists. */
async function wikipediaSearch(lang, query) {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=1&origin=*`;
  const res = await apiFetch(url, { label: `wiki-search:${lang}:${query}` });
  const hit = res?.query?.search?.[0];
  return hit ? { title: hit.title, pageid: hit.pageid } : null;
}

/** EoL: scientific name → page id + url. */
async function eolSearch(scientificName) {
  const url = `https://eol.org/api/search/1.0.json?q=${encodeURIComponent(scientificName)}&limit=1`;
  const res = await apiFetch(url, { label: `eol:${scientificName}` });
  const hit = res?.results?.[0];
  return hit ? { id: hit.id, title: hit.title, url: hit.link } : null;
}

// ---------------------------------------------------------------------------
// Pipeline
// ---------------------------------------------------------------------------

// --- iNaturalist ---------------------------------------------------------------
const INAT = 'https://api.inaturalist.org';
const INAT_DELAY_MS = Math.max(DELAY_MS, 1000); // iNat asks ≤60 req/min
const INAT_OPEN_LICENSES = new Set(['cc0', 'cc-by', 'cc-by-sa']);
const INAT_POINT_LIMIT = 200;
const COOCCUR_TOP = 10;

const inatFetch = (pathAndQuery, label) => apiFetch(INAT + pathAndQuery, { label: `inat:${label}`, delay: INAT_DELAY_MS });

/** Exact scientific-name match only — iNat search is fuzzy. */
export function pickInatTaxon(results, scientificName) {
  const want = scientificName.trim().toLowerCase();
  return (results ?? []).find((t) => t.rank === 'species' && t.name?.toLowerCase() === want) ?? null;
}

/** Keep only photos whose licence allows reuse incl. commercial (no NC/ND). */
export function openInatPhotos(taxonPhotos) {
  return (taxonPhotos ?? [])
    .map((tp) => tp.photo)
    .filter((p) => p && INAT_OPEN_LICENSES.has(p.license_code))
    .map((p) => ({
      id: p.id,
      license: p.license_code,
      attribution: p.attribution,
      url: p.medium_url ?? p.url?.replace('/square.', '/medium.'),
      largeUrl: p.large_url ?? p.url?.replace('/square.', '/large.'),
      pageUrl: `https://www.inaturalist.org/photos/${p.id}`,
    }));
}

/** v2 "lat,lng" strings → [lat, lng, obsId]; obscured coordinates are dropped. */
export function inatPoints(observations) {
  return (observations ?? [])
    .filter((o) => o.location && !o.obscured)
    .map((o) => {
      const [lat, lng] = o.location.split(',').map(Number);
      return [lat, lng, o.id];
    })
    .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));
}

/** Species sharing 1° grid cells, ranked by Jaccard of their cell sets. */
export function cooccurrence(pointsBySlug, top = COOCCUR_TOP) {
  const cells = Object.fromEntries(Object.entries(pointsBySlug).map(([slug, pts]) =>
    [slug, new Set(pts.map(([lat, lng]) => `${Math.floor(lat)},${Math.floor(lng)}`))]));
  const slugs = Object.keys(cells).filter((s) => cells[s].size);
  const out = Object.fromEntries(slugs.map((s) => [s, []]));
  for (let i = 0; i < slugs.length; i++) {
    for (let j = i + 1; j < slugs.length; j++) {
      const a = cells[slugs[i]], b = cells[slugs[j]];
      let shared = 0;
      for (const c of a) if (b.has(c)) shared++;
      if (!shared) continue;
      const jaccard = Math.round((shared / (a.size + b.size - shared)) * 1000) / 1000;
      out[slugs[i]].push({ slug: slugs[j], sharedCells: shared, jaccard });
      out[slugs[j]].push({ slug: slugs[i], sharedCells: shared, jaccard });
    }
  }
  for (const s of slugs) out[s] = out[s].sort((x, y) => y.jaccard - x.jaccard || y.sharedCells - x.sharedCells).slice(0, top);
  return out;
}

const monthHistogram = (res) => res?.results?.month_of_year ?? null;

async function inaturalist(scientificName) {
  const search = await inatFetch(`/v1/taxa?q=${encodeURIComponent(scientificName)}&rank=species&per_page=10`, `taxa:${scientificName}`);
  const hit = pickInatTaxon(search?.results, scientificName);
  if (!hit) return null;
  const id = hit.id;
  const detail = (await inatFetch(`/v1/taxa/${id}?all_names=true`, `taxon:${id}`))?.results?.[0] ?? hit;
  const months = await inatFetch(`/v1/observations/histogram?taxon_id=${id}&interval=month_of_year&quality_grade=research`, `hist:${id}`);
  const flowering = await inatFetch(`/v1/observations/histogram?taxon_id=${id}&interval=month_of_year&term_id=12&term_value_id=13`, `flower:${id}`);
  const obs = await inatFetch(`/v2/observations?taxon_id=${id}&quality_grade=research&geo=true&per_page=${INAT_POINT_LIMIT}&fields=id,location,observed_on,obscured`, `obs:${id}`);
  const similar = await inatFetch(`/v1/identifications/similar_species?taxon_id=${id}`, `similar:${id}`);
  const names = (detail.names ?? []).filter((n) => n.is_valid && LANGS.includes(n.locale));
  return {
    id,
    url: `https://www.inaturalist.org/taxa/${id}`,
    name: detail.name,
    ancestorIds: detail.ancestor_ids ?? [],
    observationsCount: detail.observations_count ?? null,
    researchPointsTotal: obs?.total_results ?? null,
    wikipediaUrl: detail.wikipedia_url ?? null,
    vernacular: Object.fromEntries(LANGS.map((l) => [l, names.filter((n) => n.locale === l).map((n) => n.name)])),
    photos: openInatPhotos(detail.taxon_photos),
    monthly: monthHistogram(months),
    floweringMonthly: monthHistogram(flowering),
    points: inatPoints(obs?.results),
    similarSpecies: (similar?.results ?? []).slice(0, 10).map((r) => ({ id: r.taxon.id, name: r.taxon.name, count: r.count })),
    cooccurring: [],
  };
}

function speciesFromMdx(file, raw) {
  const fm = (line) => raw.match(new RegExp(`^${line}:\\s*(.+)$`, 'm'))?.[1]?.trim();
  // `name` is the full scientific name (e.g. "Bambusa vulgaris"); `latin` is the
  // display abbreviation (e.g. "B. vulgaris") — never use it for API lookups.
  return { slug: path.basename(file, '.mdx'), name: fm('name'), latin: fm('latin') };
}

async function main() {
  console.log(`🌿 species crawler → ${OUT_DIR}`);
  await mkdir(RAW_DIR, { recursive: true });
  await mkdir(SPECIES_DIR, { recursive: true });

  // --- collect input names -------------------------------------------------
  let inputs = [];
  if (SCIENTIFIC_NAMES) {
    inputs = SCIENTIFIC_NAMES.map((n) => ({ slug: slugify(n), name: n, latin: n }));
  } else {
    const dir = path.join(PROJECT_ROOT, 'content', 'species');
    if (existsSync(dir)) {
      const { readdir } = await import('node:fs/promises');
      const files = (await readdir(dir)).filter((f) => f.endsWith('.mdx'));
      for (const f of files) {
        const raw = await readFile(path.join(dir, f), 'utf8');
        const s = speciesFromMdx(f, raw);
        if (s.name) inputs.push(s);
      }
    }
  }
  if (!inputs.length) {
    console.error('No species found. Pass --names "A, B, C" or add content/species/*.mdx files.');
    process.exit(1);
  }
  console.log(`▸ ${inputs.length} species: ${inputs.map((s) => s.name).join(', ')}`);

  const index = (await readJson(path.join(OUT_DIR, 'index.json'))) ?? { generatedAt: null, sources: SOURCE_LIST, count: 0, species: {} };

  // --- 1. resolve OTT ids (TNRS) -------------------------------------------
  console.log('\n▸ [1/11] Open Tree TNRS — resolving OTT ids…');
  const byName = {};
  for (const s of inputs) byName[s.name] ??= s; // full scientific name is the lookup key
  const tnrs = await resolveOttIds(Object.keys(byName));

  const resolved = inputs.map((s) => ({ ...s, ottId: tnrs[s.name]?.ottId ?? null, ottName: tnrs[s.name]?.ottName ?? null, flags: tnrs[s.name]?.flags ?? [] }));
  const missing = resolved.filter((s) => !s.ottId);
  if (missing.length) console.warn(`  ⚠ no OTT id for: ${missing.map((s) => s.latin).join(', ')}`);

  // GBIF backbone fallback for names TNRS could not resolve
  for (const s of missing) {
    try {
      const m = await gbifMatch(s.name);
      if (m) {
        s.gbifFallback = m.usageKey;
        console.log(`  ↳ gbif fallback for ${s.name}: usageKey ${m.usageKey} (${m.matchType}, conf ${m.confidence})`);
      }
    } catch { /* best effort */ }
  }

  // --- 2. OneZoom identifiers ----------------------------------------------
  const withOtt = resolved.filter((s) => s.ottId);
  console.log(`\n▸ [2/11] OneZoom identifiers — ${withOtt.length} otts (key=${OZ_KEY}, batch=${OZ_BATCH})…`);
  const ozIds = await onezoomIdentifiers(withOtt.map((s) => String(s.ottId)));

  // --- 3. OneZoom vernacular names -----------------------------------------
  console.log(`\n▸ [3/11] OneZoom vernacular names — langs: ${LANGS.join(',')}…`);
  const ozVns = await onezoomVernaculars(withOtt.map((s) => String(s.ottId)), LANGS);

  // --- 3b. OneZoom representative images ------------------------------------
  console.log(`\n▸ [4/11] OneZoom representative images…`);
  const ozImages = await onezoomNodeImages(withOtt.map((s) => String(s.ottId)));

  // --- 3c. OneZoom popularity index -----------------------------------------
  console.log(`\n▸ [5/11] OneZoom popularity index…`);
  const ozPop = await onezoomPopularity(withOtt.map((s) => String(s.ottId)));

  let ozPhylo = null; // filled in step 11 (needs the full OTT set)

  // --- per-species fan-out ---------------------------------------------------
  let done = 0;
  for (const sp of resolved) {
    const key = String(sp.ottId ?? sp.slug);

    const vernacCands = [];
    const pushVernac = (lang, name, source, preferred = false) => {
      if (!lang || !name) return;
      const n = String(name).trim();
      // skip names identical to the scientific name / bare genus (useless as vernacular)
      if (n.toLowerCase() === sp.name.toLowerCase() || n.toLowerCase() === sp.name.split(' ')[0].toLowerCase()) return;
      vernacCands.push({ lang, name: n, source, preferred });
    };

    const rec = {
      slug: sp.slug,
      scientificName: sp.name,
      latin: sp.latin,
      resolvedAt: new Date().toISOString(),
      ott: sp.ottId
        ? { id: sp.ottId, name: sp.ottName, flags: sp.flags, oneZoomUrl: `https://www.onezoom.org/life/@${sp.ottId}` }
        : null,
      // gbif, eol, wikidata, ncbi, iucn, ipni, worms, irmng, ifung
      ids: Object.fromEntries(Object.entries({ ott: sp.ottId ?? null, ...(ozIds[key] ?? {}) }).map(([k, v]) => [k, k === 'wikidata' && v != null ? normalizeQid(v) : v])),
      vernacular: {},                                              // merged best per-lang name
      vernacularOneZoom: ozVns[key] ?? {},                         // raw OneZoom (ASCII-folded)
      gbif: null, wikidata: null, wikipedia: [], eol: null, iucn: null,
      oneZoomImages: ozImages[key] ?? [],
      popularity: ozPop[key] ?? null,
      wikispecies: null,
      inat: null,
      phylo: sp.ottId ? (ozPhylo?.nodeInfos?.[String(sp.ottId)] ?? null) : null,
      errors: [],
    };
    console.log(`\n▸ ${sp.name}${sp.ottId ? ` (ott ${sp.ottId})` : ' — unresolved'}${sp.gbifFallback ? ` [gbif ${sp.gbifFallback}]` : ''}`);
    if (sp.ottId) console.log(`  ids: ${JSON.stringify(rec.ids)}`);

    // --- 6. GBIF (uses OTT-cross-referenced id, else the name-match fallback) ---
    const gbifKey = rec.ids.gbif ?? sp.gbifFallback ?? null;
    if (gbifKey) {
      try {
        console.log(`  ▸ [6/11] GBIF ${gbifKey}…`);
        rec.gbif = await gbifSpecies(gbifKey);
        for (const v of rec.gbif.vernacularNames ?? []) pushVernac(v.lang, v.name, 'gbif', v.preferred);
      } catch (e) { rec.errors.push(`gbif: ${e.message}`); }
    }

    // --- 7. Wikidata ---------------------------------------------------------
    if (rec.ids.wikidata) {
      try {
        console.log(`  ▸ [7/11] Wikidata ${rec.ids.wikidata}…`);
        rec.wikidata = await wikidataEntity(rec.ids.wikidata);
        pushVernac(LANGS[0], rec.wikidata?.labels?.[LANGS[0]]?.value, 'wikidata');
        // resolve biology-fact claim QIDs (parent taxon, rank, threat status, endemism)
        const cl = rec.wikidata?.claims ?? {};
        const claimQids = [cl.parentTaxon, cl.taxonRank, cl.iucnThreatStatus, ...cl.endemicTo].filter(Boolean);
        if (claimQids.length) rec.wikidata.claimLabels = await wbgetLabels(claimQids, LANGS);
      } catch (e) { rec.errors.push(`wikidata: ${e.message}`); }
    }

    // --- 8. Wikipedia --------------------------------------------------------
    try {
      console.log(`  ▸ [8/11] Wikipedia (${LANGS.join(',')})…`);
      for (const lang of LANGS) {
        let title = rec.wikidata?.sitelinks?.[lang] ?? null;
        if (!title && lang === 'en') {
          const hit = await wikipediaSearch(lang, sp.name); // fallback search
          title = hit?.title ?? null;
        }
        if (!title) continue;
        const sum = await wikipediaSummary(lang, title);
        if (sum) {
          rec.wikipedia.push(sum);
          pushVernac(lang, sum.title, 'wikipedia'); // a clean wiki title is a strong vernacular candidate
        }
      }
    } catch (e) { rec.errors.push(`wikipedia: ${e.message}`); }

    // OneZoom vernaculars are ASCII-folded ("cay-che-tau") — lowest-priority candidates
    for (const [lang, name] of Object.entries(rec.vernacularOneZoom)) {
      pushVernac(lang, name, 'onezoom');
    }
    rec.vernacular = pickVernacular(vernacCands);

    // --- 9. EoL (search + page details) + IUCN -------------------------------
    try {
      console.log(`  ▸ [9/11] EoL…`);
      rec.eol = await eolSearch(sp.name);
      if (rec.eol?.id) rec.eol.details = await eolPageDetails(rec.eol.id);
    } catch (e) { rec.errors.push(`eol: ${e.message}`); }
    if (rec.ids.iucn) {
      rec.iucn = { id: rec.ids.iucn, url: `https://www.iucnredlist.org/species/${rec.ids.iucn}/0` };
    }

    // --- 10. Wikispecies ------------------------------------------------------
    try {
      console.log(`  ▸ [10/11] Wikispecies…`);
      rec.wikispecies = await wikispeciesPage(sp.name);
    } catch (e) { rec.errors.push(`wikispecies: ${e.message}`); }

    // --- 12. iNaturalist ---------------------------------------------------------
    try {
      console.log(`  ▸ [12/12] iNaturalist…`);
      rec.inat = await inaturalist(sp.name);
      if (!rec.inat) console.log('    no exact iNat taxon match');
    } catch (e) { rec.errors.push(`inaturalist: ${e.message}`); }

    // --- 11. OneZoom images ---------------------------------------------------
    if (rec.oneZoomImages.length) {
      console.log(`  ▸ [11/11] OneZoom images: ${rec.oneZoomImages.length}`);
    }

    await writeJson(path.join(SPECIES_DIR, `${sp.slug}.json`), rec);
    index.species[sp.slug] = {
      scientificName: sp.name,
      ottId: sp.ottId ?? null,
      gbifId: rec.ids.gbif ?? null,
      wikidataQid: rec.ids.wikidata ?? null,
      eolId: rec.eol?.id ?? null,
      wikipediaTitles: Object.fromEntries(rec.wikipedia.map((w) => [w.lang, w.title])),
      vernacular: rec.vernacular,
      errors: rec.errors,
      crawledAt: rec.resolvedAt,
    };
    console.log(`  ✓ saved species/${sp.slug}.json${rec.errors.length ? ` (errors: ${rec.errors.length})` : ''}`);
    done++;
  }

  // --- write index -----------------------------------------------------------
  index.count = Object.keys(index.species).length;
  index.generatedAt = new Date().toISOString();
  await writeJson(path.join(OUT_DIR, 'index.json'), index);

  // --- 11. Open Tree phylogeny for the whole set -----------------------------
  const allOtt = withOtt.map((s) => String(s.ottId));
  if (allOtt.length) {
    console.log(`\n▸ [11/11] Open Tree phylogeny — ${allOtt.length} otts…`);
    try {
      ozPhylo = await opentreePhylogeny(allOtt);
      await writeJson(path.join(OUT_DIR, 'phylogeny.json'), {
        generatedAt: new Date().toISOString(),
        synthId: Object.values(ozPhylo.nodeInfos)[0]?.synthId ?? null,
        newick: ozPhylo.newick,
        broken: ozPhylo.broken,
        species: withOtt.map((s) => ({ slug: s.slug, ottId: s.ottId, numTips: ozPhylo.nodeInfos[String(s.ottId)]?.numTips ?? null })),
      });
      console.log(`  ✓ saved phylogeny.json (newick ${ozPhylo.newick?.length ?? 0} chars)`);
      // attach node_info to already-saved records
      for (const s of withOtt) {
        const file = path.join(SPECIES_DIR, `${s.slug}.json`);
        const saved = await readJson(file);
        if (saved) {
          saved.phylo = ozPhylo.nodeInfos[String(s.ottId)] ?? null;
          await writeJson(file, saved);
        }
      }
    } catch (e) {
      console.warn(`  ⚠ phylogeny failed: ${e.message}`);
    }
  }

  // --- iNat co-occurrence across every saved record (not just this run) -------
  try {
    const { readdir } = await import('node:fs/promises');
    const records = {};
    for (const f of (await readdir(SPECIES_DIR)).filter((x) => x.endsWith('.json'))) {
      const r = await readJson(path.join(SPECIES_DIR, f));
      if (r?.inat?.points?.length) records[r.slug] = r;
    }
    const related = cooccurrence(Object.fromEntries(Object.entries(records).map(([s, r]) => [s, r.inat.points])));
    await writeJson(path.join(OUT_DIR, 'inat-cooccurrence.json'), { generatedAt: new Date().toISOString(), gridDeg: 1, species: related });
    for (const [slug, r] of Object.entries(records)) {
      r.inat.cooccurring = related[slug] ?? [];
      await writeJson(path.join(SPECIES_DIR, `${slug}.json`), r);
    }
    console.log(`\n▸ iNat co-occurrence — ${Object.keys(records).length} species with points → inat-cooccurrence.json`);
  } catch (e) {
    console.warn(`  ⚠ co-occurrence failed: ${e.message}`);
  }

  console.log(`\n✅ done — ${done} species crawled, ${requestCount} HTTP requests → ${OUT_DIR}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch((e) => {
  console.error('\n✗ fatal:', e);
  process.exit(1);
});
