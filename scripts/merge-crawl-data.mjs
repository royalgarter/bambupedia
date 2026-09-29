#!/usr/bin/env node
/**
 * merge-crawl-data.mjs — merge crawler output into CMS species frontmatter.
 *
 * Reads .data/species/<slug>.json (from scripts/crawl-species.mjs) and fills
 * MISSING fields in content/species/<slug>.mdx frontmatter:
 *   - height      — parsed from the Wikipedia extract ("grows to 8 m in height")
 *   - size        — derived from height max (≥20 m Khổng lồ, ≥8 m Lớn, else Vừa)
 *   - commonNameEn / commonNameVi — from crawl vernacular names
 *
 * Never overwrites existing non-empty frontmatter values. Run with --dry to
 * preview. Zero npm dependencies.
 *
 * Usage:
 *   node scripts/merge-crawl-data.mjs           # apply
 *   node scripts/merge-crawl-data.mjs --dry     # preview only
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
	const m = text.match(/^---\n([\s\S]*?)\n---/);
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
function extractHeight(text) {
	if (!text) return null;
	const m = text.match(/(\d+(?:[.,]\d+)?)\s*(?:–|-|—|tới|to)\s*(\d+(?:[.,]\d+)?)\s*m\b/);
	if (m) return `${m[1].replace(',', '.')}–${m[2].replace(',', '.')} m`;
	const single = text.match(/(?:grows? (?:up )?to|reaches?|height of|tall)[^\d]{0,20}(\d+(?:[.,]\d+)?)\s*m\b/i)
		|| text.match(/(\d+(?:[.,]\d+)?)\s*m\s+(?:in height|tall|high)/i);
	if (single) return `~${single[1].replace(',', '.')} m`;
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
	const summary = { height: 0, size: 0, nameEn: 0, nameVi: 0 };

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
		const height = extractHeight([wikiEn?.extract, wikiVi?.extract, rec.wikispecies?.excerpt].filter(Boolean).join(' '));
		const size = height ? sizeFromHeight(height) : null;
		const nameEn = rec.vernacular?.en || null;
		const nameVi = rec.vernacular?.vi || null;

		let raw = fm.raw;
		const changes = [];

		const h = getField(raw, 'height');
		if (height && (!h.present || !String(h.value).trim())) {
			raw = insertAfter(raw, 'photoTone', [`height: ${yamlStr(height)}`]);
			changes.push(`height=${height}`); summary.height++;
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

		if (!changes.length) { skipped++; continue; }
		console.log(`▸ ${slug}: ${changes.join(', ')}`);
		if (!DRY) await writeFile(mdxPath, `---\n${raw}\n---${fm.body}`, 'utf8');
		updated++;
	}

	console.log(`\n${DRY ? '[DRY] would update' : 'Updated'}: ${updated}, skipped: ${skipped}, no matching mdx: ${noContent}`);
	console.log(`fields: ${JSON.stringify(summary)}`);
}

await main();
