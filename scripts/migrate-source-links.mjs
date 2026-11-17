#!/usr/bin/env node
/**
 * migrate-source-links.mjs — one-off rewrite of existing `> Nguồn:` footers
 * in content/species/*.mdx from raw API URLs to labeled human-page links:
 *
 *   before: > Nguồn: https://en.wikipedia.org/w/api.php?…&titles=X · … — 2026-11-10
 *   after : > Nguồn: [Wikipedia (en)](https://en.wikipedia.org/wiki/X) · … — 2026-11-10
 *
 * Only footer lines are touched; body prose and `> Nguồn dữ liệu:` crawler
 * footers are left alone. Dry-run by default — pass --write to apply.
 *
 * Usage: node scripts/migrate-source-links.mjs [--write]
 */

import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { humanUrl, labelForUrl } from './extract-sections.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTENT_DIR = path.resolve(__dirname, '..', 'content', 'species');
const WRITE = process.argv.includes('--write');

/** Rewrite one `> Nguồn: …` line; returns null when nothing changes. */
export function migrateFooterLine(rawLine) {
	// CRLF files: `\r` breaks the date regex (and can end up inside a link).
	const cr = rawLine.endsWith('\r');
	const line = rawLine.replace(/\r/g, '');
	if (!line.startsWith('> Nguồn: ')) return null;
	let body = line.slice('> Nguồn: '.length);
	// Peel the trailing date — also repairs a date trapped inside a link by an
	// earlier CRLF-broken run (`[Label](url — DATE)`).
	let date = null;
	const dm = body.match(/^(.*) — (\d{4}-\d{2}-\d{2})(\))?$/);
	if (dm) {
		body = dm[1] + (dm[3] || '');
		date = dm[2];
	}
	const items = body.split(' · ');
	const converted = items.map((item) => {
		// Label has no `]`; URL may contain `(...)` — take everything up to the last `)`.
		const already = item.match(/^\[([^\]]+)\]\((.*)\)$/);
		const url = already ? already[2] : item;
		return `[${labelForUrl(url)}](${humanUrl(url)})`;
	});
	const next = `> Nguồn: ${converted.join(' · ')}${date ? ` — ${date}` : ''}`;
	if (next === line) return null;
	return cr ? `${next}\r` : next;
}

async function main() {
	const files = (await readdir(CONTENT_DIR)).filter((f) => f.endsWith('.mdx')).sort();
	let footers = 0;
	let changedFiles = 0;
	for (const file of files) {
		const p = path.join(CONTENT_DIR, file);
		const text = await readFile(p, 'utf8');
		let fileChanged = false;
		const out = text.split('\n').map((line) => {
			const next = migrateFooterLine(line);
			if (!next) return line;
			footers++;
			fileChanged = true;
			return next;
		});
		if (!fileChanged) continue;
		changedFiles++;
		console.log(`${WRITE ? '✓' : '~'} ${file}`);
		if (WRITE) await writeFile(p, out.join('\n'), 'utf8');
	}
	console.log(
		`${WRITE ? 'Rewrote' : 'Would rewrite'} ${footers} footers in ${changedFiles} files` +
			(WRITE ? '' : ' (dry-run — pass --write to apply)'),
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main();
}
