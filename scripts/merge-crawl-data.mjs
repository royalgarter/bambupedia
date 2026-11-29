#!/usr/bin/env node
/**
 * merge-crawl-data.mjs — merge crawler output into CMS species frontmatter.
 *
 * Reads .data/species/<slug>.json (from scripts/crawl-species.mjs) and fills
 * MISSING fields in content/species/<slug>.mdx frontmatter:
 *   - height      — parsed from the full Wikipedia article ("grows to 8 m in height"; elevations rejected: >50 m, "1,100 m" thousands notation, "0–X m" ranges)
 *   - diameter    — parsed from the full Wikipedia article ("10–15 cm in diameter"; keyword must follow the cm value immediately; >50 cm rejected)
 *   - size        — derived from height max (≥20 m Khổng lồ, ≥8 m Lớn, else Vừa)
 *   - commonNameEn / commonNameVi — from crawl vernacular names
 *   - relatedSpeciesNames — iNaturalist similar_species (top 6)
 *   - floweringMonths     — iNaturalist months with flowering records (≥3 records total)
 *   - observationCount / verifiedCount — iNaturalist all / research-grade counts
 *   - imageUrl + imageCredit — first open-licence iNaturalist photo (only when no image)
 *
 * Never overwrites existing non-empty frontmatter values. Run with --dry to
 * preview. Zero npm dependencies.
 *
 * Usage:
 *   bun scripts/merge-crawl-data.mjs           # apply
 *   bun scripts/merge-crawl-data.mjs --dry     # preview only
 */

import { readFile, writeFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, '.data', 'species');
const CONTENT_DIR = path.join(ROOT, 'content', 'species');
const DRY = process.argv.includes('--dry');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseFrontmatter(text) {
	// \r? — core.autocrlf=true checks out files with CRLF endings.
	const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	if (!m) return null;
	return { raw: m[1], body: text.slice(m[0].length) };
}

// Get a scalar/list value's lines from raw frontmatter (line-oriented, flat keys).
function getField(raw, key) {
	const re = new RegExp(`^${key}:\\s*(.*)$`, 'm');
	const m = raw.match(re);
	if (!m) return { present: false, value: null, inline: true };
	const inline = m[1].trim();
	if (inline) return { present: true, value: inline, inline: true };
	// block list follows until next key
	const lines = raw.split('\n');
	const start = lines.findIndex((l) => l.startsWith(`${key}:`));
	const list = [];
	for (let i = start + 1; i < lines.length; i++) {
		const lm = lines[i].match(/^\s+-\s*(.*)$/);
		if (!lm) break;
		list.push(lm[1].replace(/^["']|["']$/g, ''));
	}
	return { present: true, value: list, inline: false };
}

function yamlStr(v) {
	return `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

// Extract a height phrase from a text. Returns e.g. "10–20 m" or "~8 m".
// Rejected as non-heights: values >50 m, thousands-notation numbers
// ("1,100 m" = 1100 m elevation), and ranges starting at 0 ("0–20 m" —
// plants have no zero lower bound). Keep in sync with verify-crawl.mjs.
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

function sizeFromHeight(height) {
	const m = String(height).match(/([\d.]+)/g);
	if (!m) return null;
	const maxM = Math.max(...m.map(Number));
	if (maxM >= 20) return 'Khổng lồ';
	if (maxM >= 8) return 'Lớn';
	return 'Vừa';
}

// Extract a culm-diameter phrase from a text. Returns e.g. "10–15 cm" or "~8 cm".
// Number-first matches require the keyword IMMEDIATELY after the cm value —
// a wide gap would capture unrelated numbers ("internode length is 30–60 cm,
// and diameter is 0.8–1.2 cm"). Values starting at 0 or >50 cm are rejected
// (no real culm that wide; thousands notation "1,500 cm" never passes).
// Keep in sync with verify-crawl.mjs extractDiameter().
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

const RELATED_LIMIT = 6;
const MIN_FLOWERING_RECORDS = 3;

export function relatedNames(rec) {
	return (rec.inat?.similarSpecies ?? []).map((s) => s.name).filter(Boolean).slice(0, RELATED_LIMIT);
}

export function floweringMonths(rec) {
	const hist = rec.inat?.floweringMonthly ?? {};
	const total = Object.values(hist).reduce((a, n) => a + n, 0);
	if (total < MIN_FLOWERING_RECORDS) return [];
	return Object.entries(hist).filter(([, n]) => n > 0).map(([m]) => Number(m)).sort((a, b) => a - b);
}

const isEmptyField = (f) => !f.present || (Array.isArray(f.value) ? !f.value.length : !f.value.trim() || f.value.trim() === '[]');

function insertAfter(raw, anchorKey, newLines) {
	const lines = raw.split('\n');
	const idx = lines.findIndex((l) => l.startsWith(`${anchorKey}:`));
	if (idx === -1) return [...lines, ...newLines].join('\n');
	// skip block-list continuation lines of the anchor
	let end = idx + 1;
	while (end < lines.length && /^\s+-\s/.test(lines[end])) end++;
	return [...lines.slice(0, end), ...newLines, ...lines.slice(end)].join('\n');
}

async function main() {
	const slugs = (await readdir(DATA_DIR)).filter((f) => f.endsWith('.json'));
	let updated = 0, skipped = 0, noContent = 0;
	const summary = { height: 0, diameter: 0, size: 0, nameEn: 0, nameVi: 0, related: 0, flowering: 0 };

	for (const file of slugs) {
		const slug = file.replace(/\.json$/, '');
		const mdxPath = path.join(CONTENT_DIR, `${slug}.mdx`);
		let text;
		try {
			text = await readFile(mdxPath, 'utf8');
		} catch {
			noContent++;
			continue;
		}
		const fm = parseFrontmatter(text);
		if (!fm) { skipped++; continue; }

		let rec;
		try {
			rec = JSON.parse(await readFile(path.join(DATA_DIR, file), 'utf8'));
		} catch { skipped++; continue; }

		const wikiEn = (rec.wikipedia || []).find((w) => w.lang === 'en');
		const wikiVi = (rec.wikipedia || []).find((w) => w.lang === 'vi');
		// Full article first (lead + body); fall back to the REST summary.
		const wikiText = [wikiEn?.extractFull || wikiEn?.extract, wikiVi?.extractFull || wikiVi?.extract].filter(Boolean).join(' ');
		const height = extractHeight([wikiText, rec.wikispecies?.excerpt].filter(Boolean).join(' '));
		const diameter = extractDiameter([wikiText, rec.wikispecies?.excerpt].filter(Boolean).join(' '));
		const size = height ? sizeFromHeight(height) : null;
		const nameEn = rec.vernacular?.en || rec.inat?.vernacular?.en?.[0] || null;
		const nameVi = rec.vernacular?.vi || null;

		let raw = fm.raw;
		const changes = [];

		const h = getField(raw, 'height');
		if (height && (!h.present || !String(h.value).trim())) {
			raw = insertAfter(raw, 'photoTone', [`height: ${yamlStr(height)}`]);
			changes.push(`height=${height}`); summary.height++;
		}
		const d = getField(raw, 'diameter');
		if (diameter && (!d.present || !String(d.value).trim())) {
			raw = insertAfter(raw, 'height', [`diameter: ${yamlStr(diameter)}`]);
			changes.push(`diameter=${diameter}`); summary.diameter++;
		}
		const s = getField(raw, 'size');
		if (size && (!s.present || !(Array.isArray(s.value) ? s.value.length : String(s.value).trim()))) {
			raw = insertAfter(raw, 'height', ['size:', `  - ${yamlStr(size)}`]);
			changes.push(`size=${size}`); summary.size++;
		}
		if (nameEn && !/^commonNameEn:\s*".+"/m.test(raw) && !getField(raw, 'commonNameEn').value) {
			// skip junk candidates: wiki list-pages and names identical to the scientific name
			// (covers "Bambusa vulgaris" leaking into auriculata via wiki redirects).
			const junk = /^list of /i.test(nameEn)
				|| nameEn.toLowerCase() === String(rec.scientificName || '').toLowerCase();
			if (!junk) {
				raw = insertAfter(raw, 'height', [`commonNameEn: ${yamlStr(nameEn)}`]);
				changes.push(`commonNameEn=${nameEn}`); summary.nameEn++;
			}
		}
		if (nameVi && !getField(raw, 'commonNameVi').value) {
			raw = insertAfter(raw, 'commonNameEn', [`commonNameVi: ${yamlStr(nameVi)}`]);
			changes.push(`commonNameVi=${nameVi}`); summary.nameVi++;
		}

		const related = relatedNames(rec);
		if (related.length && isEmptyField(getField(raw, 'relatedSpeciesNames'))) {
			raw = raw.replace(/^relatedSpeciesNames:.*\n?/m, '');
			raw = insertAfter(raw, 'regions', ['relatedSpeciesNames:', ...related.map((n) => `  - ${yamlStr(n)}`)]);
			changes.push(`relatedSpeciesNames=${related.length}`); summary.related++;
		}
		const months = floweringMonths(rec);
		if (months.length && isEmptyField(getField(raw, 'floweringMonths'))) {
			raw = raw.replace(/^floweringMonths:.*\n?/m, '');
			raw = insertAfter(raw, 'regions', ['floweringMonths:', ...months.map((m) => `  - ${m}`)]);
			changes.push(`floweringMonths=${months.join(',')}`); summary.flowering++;
		}

		for (const [key, value] of [['observationCount', rec.inat?.observationsCount], ['verifiedCount', rec.inat?.researchPointsTotal]]) {
			if (!Number.isInteger(value) || !isEmptyField(getField(raw, key))) continue;
			raw = raw.replace(new RegExp(`^${key}:.*\\n?`, 'm'), '');
			raw = insertAfter(raw, 'regions', [`${key}: ${value}`]);
			changes.push(`${key}=${value}`); summary[key] = (summary[key] ?? 0) + 1;
		}
		const photo = rec.inat?.photos?.[0];
		if (photo && isEmptyField(getField(raw, 'imageUrl'))) {
			raw = raw.replace(/^imageUrl:.*\n?/m, '').replace(/^imageCredit:.*\n?/m, '');
			raw = insertAfter(raw, 'photoTone', [`imageUrl: ${yamlStr(photo.url)}`, `imageCredit: ${yamlStr(`${photo.attribution} · iNaturalist`)}`]);
			changes.push('imageUrl=inat'); summary.image = (summary.image ?? 0) + 1;
		}

		if (!changes.length) { skipped++; continue; }
		console.log(`▸ ${slug}: ${changes.join(', ')}`);
		if (!DRY) await writeFile(mdxPath, `---\n${raw}\n---${fm.body}`, 'utf8');
		updated++;
	}

	console.log(`\n${DRY ? '[DRY] would update' : 'Updated'}: ${updated}, skipped: ${skipped}, no matching mdx: ${noContent}`);
	console.log(`fields: ${JSON.stringify(summary)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
