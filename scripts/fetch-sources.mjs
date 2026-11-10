#!/usr/bin/env node
/**
 * fetch-sources.mjs — cache the raw literature text for the 7 species body
 * sections (see docs/.plan/seven-sections.md).
 *
 * The identity crawler (crawl-species.mjs) never reaches narrative sources, so
 * five of the seven sections stay empty. This script fetches, per species:
 *
 *   wikipedia-en / wikipedia-vi — full plaintext article (prop=extracts)
 *   epmc-uses                   — Europe PMC: ethnobotany / traditional uses
 *   epmc-anatomy                — Europe PMC: anatomy, stomata, trichomes
 *   epmc-powder                 — Europe PMC: powder microscopy, pharmacognosy
 *   epmc-pharmacology           — Europe PMC: bioactivity, compounds, oils
 *   pfaf                        — Plants For A Future plant page
 *   utp                         — Useful Tropical Plants (theferns) page
 *   ncbi                        — Nucleotide records for barcode markers
 *   bold                        — BOLD specimen count for the taxon
 *
 * Output: .data/sources/<slug>/<source>.txt + manifest.json (url, fetchedAt,
 * chars). Data-prep only — gitignored, never read by the site.
 *
 * Usage:
 *   node scripts/fetch-sources.mjs --list .data/pilot.txt
 *   node scripts/fetch-sources.mjs --names "Zingiber zerumbet,Bambusa vulgaris"
 *   node scripts/fetch-sources.mjs --list .data/pilot.txt --force --only epmc
 *   node scripts/fetch-sources.mjs --all --delay 500
 */

import { readFile, writeFile, mkdir, readdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONTENT_DIR = path.join(ROOT, 'content', 'species');
const DATA_DIR = path.join(ROOT, '.data', 'species');
const UA = 'bambupedia-source-fetch/1.0 (+https://bambupedia.phamthanh.me)';
const EPMC = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function arg(name, fallback = null) {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const FORCE = process.argv.includes('--force');
const ALL = process.argv.includes('--all');
const ONLY = arg('only');
const DELAY = Number(arg('delay', '200'));
const OUT_DIR = path.resolve(ROOT, arg('out', '.data/sources'));
const FAILS = {};
let REQUESTS = 0;

// ── HTTP ─────────────────────────────────────────────────────────────────────

async function get(url, { as = 'text', tries = 3 } = {}) {
	for (let attempt = 1; ; attempt++) {
		let res;
		try {
			res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, signal: AbortSignal.timeout(30000) });
		} catch (err) {
			if (attempt >= tries) throw err;
			await sleep(1000 * attempt);
			continue;
		}
		if (res.ok) {
			REQUESTS++;
			return as === 'json' ? res.json() : res.text();
		}
		// 429/5xx are transient; everything else is a real answer (404 = no page).
		// 403 too: BOLD/PFAF answer it when the same client polls too fast.
		if ((res.status === 403 || res.status === 429 || res.status >= 500) && attempt < tries) {
			await sleep(1500 * attempt);
			continue;
		}
		const err = new Error(`HTTP ${res.status} ${url}`);
		err.status = res.status;
		throw err;
	}
}

function htmlToText(html) {
	return html
		.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, ' ')
		.replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6])[^>]*>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
		.replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
		.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
		.replace(/[ \t]+/g, ' ')
		.replace(/\n\s*\n+/g, '\n')
		.split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

// ── Sources ──────────────────────────────────────────────────────────────────

function sourceList(name) {
	const q = encodeURIComponent(name);
	const plus = name.replace(/\s+/g, '+');
	// Title/abstract only: the default Europe PMC field searches full text,
	// which matches "histology"/"calcium" in unrelated papers.
	const anatomyQuery = fields(['anatomy', 'anatomical', 'stomata', 'trichome', 'histology', 'histological']);
	const powderQuery = fields(['powder', 'pharmacognosy', 'pharmacognostic', 'micromorphology', 'starch grain', 'calcium oxalate', 'ash value', 'physicochemical']);
	// Full text is where anatomy/powder descriptions actually live; abstracts only
	// mention the species (e.g. turmeric as a histology stain).
	const anatomyFt = topical(ANATOMY_TERMS);
	const powderFt = topical(POWDER_TERMS);
	return [
		{
			id: 'wikipedia-en',
			url: `https://en.wikipedia.org/w/api.php?action=query&format=json&prop=extracts&explaintext=1&exlimit=1&redirects=1&titles=${q}`,
			as: 'json',
			parse: (j) => Object.values(j.query?.pages || {})[0]?.extract || '',
		},
		{
			id: 'wikipedia-vi',
			url: `https://vi.wikipedia.org/w/api.php?action=query&format=json&prop=extracts&explaintext=1&exlimit=1&redirects=1&titles=${q}`,
			as: 'json',
			parse: (j) => Object.values(j.query?.pages || {})[0]?.extract || '',
		},
		{
			id: 'epmc-uses',
			url: epmcUrl(`"${name}" AND (ethnobotany OR ethnomedicine OR "traditional uses" OR "medicinal uses" OR "folk medicine")`),
			as: 'json',
			parse: (j) => epmcText(j),
		},
		{
			id: 'epmc-anatomy',
			url: epmcUrl(`"${name}" AND (${anatomyQuery})`),
			as: 'json',
			parse: (j) => epmcText(j),
		},
		{
			id: 'epmc-powder',
			url: epmcUrl(`"${name}" AND (${powderQuery})`),
			as: 'json',
			parse: (j) => epmcText(j),
		},
		{
			id: 'epmc-anatomy-ft',
			url: epmcUrl(`TITLE:"${name}" AND (${anatomyFt})`),
			as: 'json',
			parse: (j) => openAccessIds(j),
			expand: (ids) => fullTextBundle(ids, ANATOMY_TERMS, name, { structural: true }),
		},
		{
			id: 'epmc-powder-ft',
			url: epmcUrl(`TITLE:"${name}" AND (${powderFt})`),
			as: 'json',
			parse: (j) => openAccessIds(j),
			expand: (ids) => fullTextBundle(ids, POWDER_TERMS, name),
		},
		{
			id: 'epmc-pharmacology',
			url: epmcUrl(`"${name}" AND (pharmacological OR antioxidant OR antimicrobial OR "anti-inflammatory" OR cytotoxic OR "essential oil" OR "bioactive compounds")`),
			as: 'json',
			parse: (j) => epmcText(j),
		},
		{ id: 'pfaf', url: `https://pfaf.org/user/Plant.aspx?LatinName=${plus}`, parse: htmlToText },
		{ id: 'utp', url: `https://tropical.theferns.info/viewtropical.php?id=${plus}`, parse: htmlToText },
		{
			id: 'ncbi',
			url: `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=nuccore&retmode=json&retmax=60&term=${encodeURIComponent(`"${name}"[Organism] AND (ITS OR matK OR rbcL OR "psbA-trnH" OR trnL OR "internal transcribed spacer")`)}`,
			as: 'json',
			parse: (j) => (j.esearchresult?.idlist || []).join(','),
			// esearch only yields ids; a second call turns them into summaries.
			expand: async (ids) => {
				if (!ids) return '';
				const sum = await get(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=nuccore&retmode=json&id=${ids}`, { as: 'json' });
				const rows = Object.values(sum.result || {})
					.filter((r) => r && r.accessionversion)
					.map((r) => `${r.accessionversion}\t${r.slen} bp\t${r.title}`);
				return [`${rows.length} records`, ...rows].join('\n');
			},
		},
		{
			id: 'bold',
			url: `https://portal.boldsystems.org/api/summary?query=${encodeURIComponent(`tax:species:${name}`)}&fields=specimens`,
			as: 'json',
			parse: (j) => JSON.stringify(j, null, 1),
		},
	];
}

const ANATOMY_TERMS = ['anatomy', 'anatomical', 'epidermis', 'epidermal', 'stomata', 'stomatal', 'trichome', 'mesophyll', 'parenchyma', 'vascular bundle', 'transverse section', 'cuticle', 'sclerenchyma', 'palisade'];
const POWDER_TERMS = ['powder', 'microscopic', 'pharmacognos', 'total ash', 'acid-insoluble', 'extractive', 'moisture content', 'starch grain', 'physicochemical', 'organoleptic', 'fluorescence'];

/** Plain OR of terms, for searching the indexed full text. */
function topical(terms) {
	return terms.map((t) => (t.includes(' ') ? `"${t}"` : t)).join(' OR ');
}

/** Europe PMC article ids of the open-access hits (full text is fetchable). */
function openAccessIds(json) {
	return [...new Set((json?.resultList?.result || []).map((h) => h.pmcid).filter(Boolean))].slice(0, 5).join(',');
}

/** Structural terms only — "Staphylococcus epidermis" must not score as anatomy. */
const STRUCTURE_TERMS = ['transverse section', 'vascular bundle', 'parenchyma', 'sclerenchyma', 'mesophyll', 'stomata', 'stomatal', 'trichome', 'palisade', 'cuticle', 'endodermis', 'periderm', 'collenchyma', 'xylem', 'phloem', 'sieve tube', 'epidermal cell'];
/** Author-list / front-matter lines that match every keyword by accident. */
const FRONT_MATTER = /Conceptualization|Formal Analysis|Writing –|Writing -|Supervision|Data Curation|Funding Acquisition|Methodology,|Investigation,|PMC\d{6,}/;

/**
 * Download the open-access full texts and keep only substantive paragraphs
 * about this taxon's anatomy or powder: 2+ distinct topical terms including at
 * least one structural term, with author lists and reference noise dropped.
 */
async function fullTextBundle(ids, terms, name, { structural = false } = {}) {
	if (!ids) return '';
	const genus = name.split(' ')[0].toLowerCase();
	const minScore = 2;
	const chunks = [];
	for (const id of ids.split(',').filter(Boolean)) {
		let xml;
		try {
			xml = await get(`https://www.ebi.ac.uk/europepmc/webservices/rest/${id}/fullTextXML`);
		} catch {
			continue;
		}
		const scored = [...xml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
			.map((m) => htmlToText(m[1]).replace(/\s+/g, ' ').trim())
			.filter((p) => p.length >= 120 && p.length <= 1600)
			.filter((p) => (p.match(/et al\./g) || []).length < 3)
			.filter((p) => !FRONT_MATTER.test(p))
			.map((p) => {
				const low = p.toLowerCase();
				const hits = terms.filter((t) => low.includes(t)).length;
				const structural = STRUCTURE_TERMS.some((t) => low.includes(t));
				const named = low.includes(name.toLowerCase()) ? 2 : low.includes(genus) ? 1 : 0;
				return { p, score: hits + named, structural };
			})
			.filter((x) => x.score >= minScore && (!structural || x.structural))
			.sort((a, b) => b.score - a.score);
		if (!scored.length) continue;
		let used = 0;
		const kept = [];
		for (const s of scored) {
			if (used + s.p.length > 6000) break;
			kept.push(s.p);
			used += s.p.length;
		}
		chunks.push(`[${id}] ${kept.join(' ')}`);
		await sleep(DELAY / 2);
	}
	return chunks.join('\n\n');
}

/** OR the terms across TITLE and ABSTRACT (Europe PMC field syntax). */
function fields(terms) {
	return terms
		.flatMap((t) => (t.includes(' ') ? [`TITLE:"${t}"`, `ABSTRACT:"${t}"`] : [`TITLE:${t}`, `ABSTRACT:${t}`]))
		.join(' OR ');
}

function epmcUrl(query) {
	return `${EPMC}?query=${encodeURIComponent(query)}&format=json&resultType=core&pageSize=15`;
}

function epmcText(json) {
	const hits = json?.resultList?.result || [];
	if (!hits.length) return '';
	const lines = [`hitCount: ${json.hitCount}`];
	for (const h of hits) {
		if (!h.abstractText) continue;
		lines.push(
			`[${h.pubYear || 'n.d.'}] ${h.title} — ${h.journalTitle || ''} (${h.authorString || ''}) doi:${h.doi || '—'} pmcid:${h.pmcid || '—'}`,
			htmlToText(h.abstractText)
		);
	}
	return lines.join('\n');
}

// ── Species list ─────────────────────────────────────────────────────────────

async function namesFrom(entry) {
	if (/[\\/]/.test(entry) || entry.endsWith('.mdx')) {
		const text = await readFile(path.resolve(ROOT, entry), 'utf8');
		const m = text.match(/^name:\s*(.+)$/m);
		return (m ? m[1] : path.basename(entry, '.mdx')).trim();
	}
	return entry.trim();
}

async function collectNames() {
	const list = arg('list');
	if (list) {
		const text = await readFile(path.resolve(ROOT, list), 'utf8');
		return Promise.all(text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map(namesFrom));
	}
	const named = arg('names');
	if (named) return named.split(',').map((s) => s.trim()).filter(Boolean);
	if (ALL) return (await readdir(CONTENT_DIR)).filter((f) => f.endsWith('.mdx')).map((f) => path.join('content/species', f)).reduce(
		async (acc, file) => [...(await acc), ...(await namesFrom(file))], Promise.resolve([]));
	throw new Error('Pass --list <file>, --names "A,B" or --all');
}

const slugify = (name) => name.toLowerCase().replace(/\s+/g, '-');

async function exists(p) {
	try { await access(p); return true; } catch { return false; }
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
	const names = await collectNames();
	const report = [];

	for (const name of names) {
		const slug = slugify(name);
		const dir = path.join(OUT_DIR, slug);
		await mkdir(dir, { recursive: true });
		let manifest = {};
		try { manifest = JSON.parse(await readFile(path.join(dir, 'manifest.json'), 'utf8')); } catch { /* first run */ }

		for (const src of sourceList(name)) {
			if (ONLY && !src.id.startsWith(ONLY)) continue;
			const file = path.join(dir, `${src.id}.txt`);
			if (!FORCE && (await exists(file))) continue;
			try {
				let text = await get(src.url, { as: src.as });
				if (src.parse) text = src.parse(text);
				else text = htmlToText(String(text));
				if (src.expand) text = await src.expand(String(text).trim());
				await writeFile(file, text + (text.endsWith('\n') ? '' : '\n'), 'utf8');
				manifest[src.id] = { url: src.url, fetchedAt: new Date().toISOString(), chars: text.length };
				if (text.length < 200) console.log(`  ⚠ ${slug}/${src.id}: only ${text.length} chars`);
			} catch (err) {
				FAILS[src.id] = (FAILS[src.id] || 0) + 1;
				manifest[src.id] = { url: src.url, error: err.message, fetchedAt: new Date().toISOString() };
				console.log(`  ✕ ${slug}/${src.id}: ${err.message.slice(0, 80)}`);
			}
			await sleep(DELAY);
		}

		await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, '\t') + '\n', 'utf8');
		const chars = Object.values(manifest).reduce((n, m) => n + (m.chars || 0), 0);
		report.push({ slug, chars, sources: Object.keys(manifest).length });
		console.log(`▸ ${slug}: ${chars} chars from ${report.at(-1).sources} sources`);
	}

	console.log(`\nFetched into ${path.relative(ROOT, OUT_DIR)}: ${report.length} species, ${REQUESTS} requests`);
	if (Object.keys(FAILS).length) console.log(`Errors: ${JSON.stringify(FAILS)}`);
}

await main();
