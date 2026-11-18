#!/usr/bin/env node
/**
 * verify-crawl.mjs — completeness check for species content.
 *
 * Scans every content/species/<slug>.mdx and flags MISSING information, using
 * the crawled data in .data/species/<slug>.json (when present) to judge what a
 * recrawl could actually fill — reporting a field as missing only counts when
 * the crawl data has a value for it, so we never chase unfixable gaps.
 *
 * Checks per species:
 *   - imageUrl (crawl: wikipedia thumbnail / wikidata P18 / onezoom image)
 *   - commonNameEn / commonNameVi (crawl: vernacular)
 *   - family / genus (crawl: GBIF taxonomy)
 *   - height (crawl: parsed from the full Wikipedia article, same rules as merge-crawl)
 *   - diameter (crawl: parsed from the full Wikipedia article, same rules as merge-crawl)
 *   - body content (non-placeholder MDX body)
 *   - crawl record exists at all (else slug is flagged "not-crawled")
 *   - body parses as MDX (a parse failure renders raw markdown on the page)
 *
 * Usage:
 *   node scripts/verify-crawl.mjs                 # report only
 *   node scripts/verify-crawl.mjs --fix           # recrawl affected species + merge missing fields
 *   node scripts/verify-crawl.mjs --fix --dry     # show what --fix would do, change nothing
 *   node scripts/verify-crawl.mjs --json          # machine-readable report
 *
 * Exit code: 0 when nothing is missing, 1 otherwise (CI-friendly).
 */

import { readFile, readdir, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMDX } from '@tinacms/mdx';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONTENT_DIR = path.join(ROOT, 'content', 'species');
const DATA_DIR = path.join(ROOT, '.data', 'species');

const DRY = process.argv.includes('--dry');
const JSON_OUT = process.argv.includes('--json');

// ---------------------------------------------------------------------------
// Frontmatter helpers (line-oriented, same conventions as merge-crawl-data.mjs)
// ---------------------------------------------------------------------------

function parseFrontmatter(text) {
	// \r? — core.autocrlf=true checks out files with CRLF endings.
	const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!m) return null;
	return { raw: m[1], body: text.slice(m[0].length) };
}

function getField(raw, key) {
	const re = new RegExp(`^${key}:\\s*(.*)$`, 'm');
	const m = raw.match(re);
	if (!m) return null;
	const inline = m[1].trim().replace(/^["']|["']$/g, '');
	if (inline) return inline;
	// block list: collect "- item" lines until the next key
	const lines = raw.split('\n');
	const start = lines.findIndex((l) => l.startsWith(`${key}:`));
	const list = [];
	for (let i = start + 1; i < lines.length; i++) {
		const lm = lines[i].match(/^\s+-\s*(.*)$/);
		if (!lm) break;
		list.push(lm[1].replace(/^["']|["']$/g, ''));
	}
	return list.length ? list.join(', ') : null;
}

// Height extraction — keep in sync with merge-crawl-data.mjs extractHeight().
// Values >50 m, thousands notation ("1,100 m"), and "0–X m" ranges are
// rejected: all three are elevations, not culm heights.
function extractHeight(text) {
	if (!text) return null;
	const num = (s) => (/^\d{1,3}([.,]\d{3})+$/.test(s) ? Number(s.replace(/[.,]/g, '')) : Number(s.replace(',', '.')));
	for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:–|-|—|tới|to)\s*(\d+(?:[.,]\d+)?)\s*m(?:et(?:er|re)s?)?\b/g)) {
		if (num(m[1]) > 0 && Math.max(num(m[1]), num(m[2])) <= 50) {
			return `${m[1].replace(',', '.')}–${m[2].replace(',', '.')} m`;
		}
	}
	for (const m of text.matchAll(/(?:grows? (?:up )?to|reaches?|height of|tall|cao (?:tới|khoảng|lên tới))[^\d]{0,20}(\d+(?:[.,]\d+)?)\s*m(?:et(?:er|re)s?)?\b/gi)) {
		if (num(m[1]) > 0 && num(m[1]) <= 50) return `~${m[1].replace(',', '.')} m`;
	}
	for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s*m(?:et(?:er|re)s?)?\s+(?:in height|tall|high)/gi)) {
		if (num(m[1]) > 0 && num(m[1]) <= 50) return `~${m[1].replace(',', '.')} m`;
	}
	return null;
}

// Diameter extraction — keep in sync with merge-crawl-data.mjs extractDiameter().
// Values starting at 0 or >50 cm rejected; the number-first keyword gap must
// be immediate (see function comment).
function extractDiameter(text) {
	if (!text) return null;
	const num = (s) => (/^\d{1,3}([.,]\d{3})+$/.test(s) ? Number(s.replace(/[.,]/g, '')) : Number(s.replace(',', '.')));
	const ok = (v) => num(v) > 0 && num(v) <= 50;
	// Range, number first: "10–15 cm (4–6 in) in diameter" / "15 cm diameter"
	for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:–|-|—)\s*(\d+(?:[.,]\d+)?)\s*cm\s*(?:\([^)]*\))?\s*(?:in\s+)?(?:diameter|thick(?:ness)?|across|đường kính)/gi)) {
		if (ok(m[1]) && ok(m[2])) return `${m[1].replace(',', '.')}–${m[2].replace(',', '.')} cm`;
	}
	// Range, keyword first: "diameter of 10–15 cm" / "đường kính 10–15 cm"
	for (const m of text.matchAll(/(?:diameter|thick(?:ness)?|across|đường kính)[^\d]{0,30}?(\d+(?:[.,]\d+)?)\s*(?:–|-|—)\s*(\d+(?:[.,]\d+)?)\s*cm/gi)) {
		if (ok(m[1]) && ok(m[2])) return `${m[1].replace(',', '.')}–${m[2].replace(',', '.')} cm`;
	}
	// Single, number first: "10 cm in diameter" / "10 cm diameter"
	for (const m of text.matchAll(/(\d+(?:[.,]\d+)?)\s*cm\s*(?:\([^)]*\))?\s*(?:in\s+)?(?:diameter|thick(?:ness)?|across|đường kính)/gi)) {
		if (ok(m[1])) return `~${m[1].replace(',', '.')} cm`;
	}
	// Single, keyword first: "diameter of 10 cm" / "đường kính 10 cm"
	for (const m of text.matchAll(/(?:diameter|thick(?:ness)?|across|đường kính)[^\d]{0,30}?(\d+(?:[.,]\d+)?)\s*cm/gi)) {
		if (ok(m[1])) return `~${m[1].replace(',', '.')} cm`;
	}
	return null;
}

// ---------------------------------------------------------------------------
// Crawl-data derived values (what a recrawl CAN provide)
// ---------------------------------------------------------------------------

function crawlImage(rec) {
	if (!rec) return null;
	const sci = String(rec.scientificName || '');
	const genus = sci.split(' ')[0]?.toLowerCase() || '';
	// Wikipedia image: skip redirect/list-page leaks where the filename clearly
	// belongs to a different species (e.g. "Bambusa-vulgaris.web.jpg" landing on
	// a Dendrocalamus record via the en-wiki search fallback).
	const wikiImg = (rec.wikipedia || []).find((w) => w.thumbnail)?.thumbnail?.split('?')[0] ?? null;
	const wikiImgOk = !wikiImg || !genus
		|| decodeURIComponent(wikiImg).toLowerCase().replaceAll('_', '-').replaceAll(' ', '-')
			.includes(genus.replaceAll(' ', '-'));
	return (wikiImg && wikiImgOk ? wikiImg : null)
		|| (rec.wikidata?.claims?.image
			? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(rec.wikidata.claims.image)}`
			: null)
		|| rec.oneZoomImages?.[0]?.url
		|| null;
}

function crawlVernacular(rec, lang) {
	const name = rec?.vernacular?.[lang] || null;
	if (!name) return null;
	// Same junk filter as merge-crawl-data.mjs: wiki list-pages and names
	// identical to the scientific name are useless as common names.
	if (/^list of /i.test(name)) return null;
	if (name.toLowerCase() === String(rec.scientificName || '').toLowerCase()) return null;
	return name;
}

function crawlTaxonomy(rec) {
	return rec?.gbif?.taxonomy ?? {};
}

// Full article first (lead + body); fall back to the REST summary — same as merge.
function wikiText(rec, lang) {
	const w = (rec?.wikipedia || []).find((x) => x.lang === lang);
	return w?.extractFull || w?.extract || null;
}

function crawlHeight(rec) {
	if (!rec) return null;
	return extractHeight([wikiText(rec, 'en'), wikiText(rec, 'vi')].filter(Boolean).join(' '));
}

function crawlDiameter(rec) {
	if (!rec) return null;
	return extractDiameter([wikiText(rec, 'en'), wikiText(rec, 'vi'), rec.wikispecies?.excerpt].filter(Boolean).join(' '));
}

function crawlBody(rec) {
	const en = (rec?.wikipedia || []).find((w) => w.lang === 'en')?.extract;
	return en || null;
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const CHECKS = [
	{ key: 'imageUrl', field: 'imageUrl', crawl: crawlImage },
	{ key: 'commonNameEn', field: 'commonNameEn', crawl: (r) => crawlVernacular(r, 'en') },
	{ key: 'commonNameVi', field: 'commonNameVi', crawl: (r) => crawlVernacular(r, 'vi') },
	{ key: 'family', field: 'family', crawl: (r) => crawlTaxonomy(r).family },
	{ key: 'genus', field: 'genus', crawl: (r) => crawlTaxonomy(r).genus },
	{ key: 'height', field: 'height', crawl: crawlHeight },
	{ key: 'diameter', field: 'diameter', crawl: crawlDiameter },
];

const BODY_PLACEHOLDER = /_\(Chưa có nội dung[^)]*\)_/;

// MDX parse tripwire: a body that fails remark-mdx (e.g. bare `<850`, `KYUM<JPN>`)
// becomes Tina's invalid_markdown node and renders as raw markdown in a <pre>.
function mdxParseError(body) {
	try {
		const tree = parseMDX(body, { name: 'body', type: 'rich-text', isBody: true });
		const bad = JSON.stringify(tree).includes('"invalid_markdown"');
		return bad ? 'body is not valid MDX (will render raw markdown)' : null;
	} catch (e) {
		return `body MDX parse failed: ${e.message}`;
	}
}

function verifySpecies(slug, mdxText, rec) {
	const fm = parseFrontmatter(mdxText);
	if (!fm) return { slug, errors: ['no-frontmatter'], fixable: [] };

	const missing = [];
	for (const c of CHECKS) {
		if (!getField(fm.raw, c.field) && c.crawl(rec)) missing.push(c.key);
	}
	// Body: missing when empty or only the placeholder line.
	const bodyMissing = !fm.body.replace(/^>.*$/gm, '').trim()
		|| (BODY_PLACEHOLDER.test(fm.body) && fm.body.replace(BODY_PLACEHOLDER, '').replace(/^>.*$/gm, '').trim() === '');
	if (bodyMissing && crawlBody(rec)) missing.push('body');

	const mdxError = mdxParseError(fm.body);

	// A missing field is only fixable if the crawl record actually has a value.
	const fixable = missing.filter((k) => {
		const c = CHECKS.find((x) => x.key === k);
		return c ? Boolean(c.crawl(rec)) : Boolean(crawlBody(rec));
	});
	if (!rec) fixable.unshift('not-crawled');

	return { slug, missing, fixable, fm, errors: mdxError ? [`mdx: ${mdxError}`] : undefined };
}

// ---------------------------------------------------------------------------
// Remediation (--fix)
// ---------------------------------------------------------------------------

function yamlStr(v) {
	return `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function insertAfter(raw, anchorKey, newLines) {
	const lines = raw.split('\n');
	const idx = lines.findIndex((l) => l.startsWith(`${anchorKey}:`));
	if (idx === -1) return [...lines, ...newLines].join('\n');
	let end = idx + 1;
	while (end < lines.length && /^\s+-\s/.test(lines[end])) end++;
	return [...lines.slice(0, end), ...newLines, ...lines.slice(end)].join('\n');
}

const FIELD_ANCHOR = {
	imageUrl: 'photoTone',
	commonNameEn: 'height',
	commonNameVi: 'commonNameEn',
	family: 'imageUrl',
	genus: 'family',
	height: 'photoTone',
	diameter: 'height',
};

function applyFixes(fm, fixes, rec) {
	let raw = fm.raw;
	const applied = [];

	for (const key of fixes) {
		if (key === 'not-crawled') continue;
		const c = CHECKS.find((x) => x.key === key);
		const value = c?.crawl(rec);
		if (!value || getField(raw, c.field)) continue;
		raw = insertAfter(raw, FIELD_ANCHOR[key] ?? 'photoTone', [`${c.field}: ${yamlStr(value)}`]);
		applied.push(`${key}=${value}`);
	}

	let body = fm.body;
	if (fixes.includes('body')) {
		const text = crawlBody(rec);
		if (text) {
			const prov = body.match(/^>.*$/gm)?.join('\n') ?? '';
			const cleaned = prov
				? body.replace(/^>.*$/gm, '').replace(/\n{3,}/g, '\n\n').trim()
				: '';
			body = `\n\n## Mô tả\n\n${text}\n${prov ? `\n${prov}` : ''}`;
			if (cleaned && !BODY_PLACEHOLDER.test(fm.body)) body = `\n\n${cleaned}${body}`;
			applied.push('body');
		}
	}

	return { raw, body, applied };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
	const files = (await readdir(CONTENT_DIR)).filter((f) => f.endsWith('.mdx'));
	const crawledSlugs = new Set(
		(await readdir(DATA_DIR).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))
	);

	const report = [];
	for (const file of files) {
		const slug = file.replace(/\.mdx$/, '');
		const text = await readFile(path.join(CONTENT_DIR, file), 'utf8');
		const recPath = path.join(DATA_DIR, `${slug}.json`);
		let rec = null;
		if (crawledSlugs.has(slug)) {
			try { rec = JSON.parse(await readFile(recPath, 'utf8')); } catch { /* treated as not-crawled */ }
		}
		const r = verifySpecies(slug, text, rec);
		if (r.missing?.length || r.errors) report.push(r);
	}

	if (JSON_OUT) {
		console.log(JSON.stringify(report, null, 2));
	} else {
		if (report.length === 0) {
			console.log(`✅ all ${files.length} species complete — nothing missing`);
		} else {
			console.log(`⚠ ${report.length}/${files.length} species have missing information:\n`);
			for (const r of report) {
				console.log(`  ${r.slug}:`);
				if (r.errors) console.log(`    ✗ ${r.errors.join(', ')}`);
				for (const k of r.missing) console.log(`    - ${k}`);
			}
			const fixableCount = report.filter((r) => r.fixable?.length).length;
			console.log(`\n→ ${fixableCount} fixable via recrawl: npm run verify -- --fix`);
		}
	}

	if (!process.argv.includes('--fix')) {
		process.exitCode = report.length ? 1 : 0;
		return;
	}

	// --- fix path ------------------------------------------------------------
	const toFix = report.filter((r) => r.fixable?.length);
	const notCrawled = toFix.filter((r) => r.fixable.includes('not-crawled'));
	const recrawlSlugs = [...new Set(toFix.flatMap((r) => (r.fixable.includes('not-crawled') ? [] : [r.slug])))];

	if (notCrawled.length) {
		console.log(`\n▸ ${notCrawled.length} species have no crawl record — crawling them first…`);
		if (!DRY) {
			const res = spawnSync('node', [
				path.join(__dirname, 'crawl-species.mjs'),
				'--names', notCrawled.map((r) => r.slug.replace(/-/g, ' ')).join(','),
			], { stdio: 'inherit' });
			if (res.status !== 0) {
				console.error('✗ crawl failed — aborting fix pass');
				process.exitCode = 1;
				return;
			}
		} else {
			console.log(`  [DRY] would run: crawl-species.mjs --names "${notCrawled.map((r) => r.slug.replace(/-/g, ' ')).join(',')}"`);
		}
	}

	if (recrawlSlugs.length) {
		console.log(`\n▸ re-crawling ${recrawlSlugs.length} species with stale/missing data (--force)…`);
		if (!DRY) {
			const names = recrawlSlugs.map((s) => s.replace(/-/g, ' ')).join(',');
			spawnSync('node', [path.join(__dirname, 'crawl-species.mjs'), '--force', '--names', names], { stdio: 'inherit' });
		} else {
			console.log(`  [DRY] would run: crawl-species.mjs --force --names "${recrawlSlugs.map((s) => s.replace(/-/g, ' ')).join(',')}"`);
		}
	}

	// Re-apply missing fields from crawl data (fresh or existing).
	let fixed = 0;
	for (const r of toFix) {
		const mdxPath = path.join(CONTENT_DIR, `${r.slug}.mdx`);
		let rec = null;
		try { rec = JSON.parse(await readFile(path.join(DATA_DIR, `${r.slug}.json`), 'utf8')); } catch { continue; }
		const text = await readFile(mdxPath, 'utf8');
		const fm = parseFrontmatter(text);
		if (!fm) continue;
		const { raw, body, applied } = applyFixes(fm, r.fixable.filter((k) => k !== 'not-crawled'), rec);
		if (!applied.length) continue;
		console.log(`  ✓ ${r.slug}: ${applied.join(', ')}`);
		if (!DRY) await writeFile(mdxPath, `---\n${raw}\n---${body}`, 'utf8');
		fixed++;
	}
	console.log(`\n${DRY ? '[DRY] would fix' : 'Fixed'}: ${fixed} species`);
	process.exitCode = report.length ? 1 : 0;
}

await main();
