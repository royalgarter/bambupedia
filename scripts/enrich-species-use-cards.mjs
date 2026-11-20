#!/usr/bin/env node
/**
 * Hand-curated enricher for species ↔ industry links (README "Industry data
 * contract", plan docs/.plan/industry.md B2).
 *
 * Writes `applicationTags` (source of truth for sector pages) and, only when
 * every existing useCard title is the placeholder "Nguồn gen", regenerates
 * `useCards` (display-only badges). Files outside MAP are never touched.
 *
 * Usage:
 *   node scripts/enrich-species-use-cards.mjs           # dry-run (default)
 *   node scripts/enrich-species-use-cards.mjs --write   # apply changes
 *
 * Always runs an integrity pass: sectorSlugs / applicationTags must resolve
 * to one of the 6 sector slugs.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SPECIES_DIR = join(ROOT, 'content/species');
const INDUSTRY_DIR = join(ROOT, 'content/industry');
const SECTOR_DIRS = ['sectors', 'products', 'organizations', 'projects', 'reports'];
const VALID_TAGS = ['construction', 'food', 'fiber', 'energy', 'craft', 'landscape'];
const WRITE = process.argv.includes('--write');

const TAG_ORDER = ['food', 'construction', 'fiber', 'energy', 'craft', 'landscape'];
const CARD_BY_TAG = {
	food: { icon: '🥗', title: 'Măng', subtitle: 'Thực phẩm' },
	construction: { icon: '🏠', title: 'Vật liệu', subtitle: 'Xây dựng & nội thất' },
	fiber: { icon: '🧵', title: 'Sợi & giấy', subtitle: 'Sợi, giấy & bột' },
	energy: { icon: '🔥', title: 'Năng lượng', subtitle: 'Than, viên nén & biochar' },
	craft: { icon: '🧵', title: 'Thủ công', subtitle: 'Đồ dùng & mỹ nghệ' },
	landscape: { icon: '🌿', title: 'Cảnh quan', subtitle: 'Trang trí & phục hồi' },
};
const TITLE_TO_TAG = {
	'Măng': 'food',
	'Vật liệu': 'construction',
	'Sợi & giấy': 'fiber',
	'Fiber': 'fiber',
	'Năng lượng': 'energy',
	'Biochar': 'energy',
	'Thủ công': 'craft',
	'Cảnh quan': 'landscape',
};

// slug → explicit tags, or 'from-cards' (real useCards exist: keep them and
// derive applicationTags from the card titles so display and tags agree).
const MAP = {
	'from-cards': [
		'bambusa-balcooa',
		'bambusa-tulda',
		'bambusa-vulgaris',
		'dendrocalamus-asper',
		'phyllostachys-edulis',
		'phyllostachys-reticulata',
	],
	// construction
	'guadua-angustifolia': ['construction', 'craft'],
	'dendrocalamus-giganteus': ['construction', 'fiber', 'energy'],
	'dendrocalamus-strictus': ['construction', 'fiber', 'energy'],
	'dendrocalamus-poilanei': ['construction'],
	'dendrocalamus-membranaceus': ['construction', 'food'],
	'dendrocalamus-brandisii': ['construction', 'food', 'energy'],
	'bambusa-blumeana': ['construction', 'food', 'fiber', 'energy'],
	'bambusa-utilis': ['construction'],
	'bambusa-bambos': ['construction', 'energy'],
	'phyllostachys-bambusoides': ['construction', 'food', 'craft', 'landscape'],
	'phyllostachys-vivax': ['construction', 'food'],
	'phyllostachys-heteroclada': ['construction', 'fiber'],
	// food
	'dendrocalamus-latiflorus': ['food'],
	'dendrocalamus-hamiltonii': ['food'],
	'dendrocalamus-sinicus': ['food'],
	'bambusa-oldhamii': ['food', 'landscape'],
	'bambusa-tuldoides': ['food', 'craft'],
	'bambusa-multiplex': ['food', 'craft', 'landscape'],
	// fiber
	'bambusa-textilis': ['fiber', 'craft', 'landscape'],
	'bambusa-nutans': ['fiber', 'craft'],
	'bambusa-cacharensis': ['fiber'],
	'bambusa-farinacea': ['fiber'],
	'dendrocalamus-farinosus': ['food', 'fiber'],
	'phyllostachys-makinoi': ['fiber'],
	// energy (non from-cards)
	// craft (non from-cards)
	'bambusa-ventricosa': ['craft', 'landscape'],
	'phyllostachys-aurea': ['craft', 'landscape'],
	// landscape
	'bambusa-chungii': ['landscape'],
	'bambusa-albolineata': ['landscape'],
	'phyllostachys-nigra': ['landscape'],
	'phyllostachys-sulphurea': ['landscape'],
	'pseudosasa-japonica': ['landscape'],
};

// ---------------------------------------------------------------------------
// Integrity pass (always runs — plan B2 "kiểm tra toàn vẹn")
// ---------------------------------------------------------------------------
let errors = [];

function checkTag(tag, where) {
	if (!VALID_TAGS.includes(tag)) errors.push(`${where}: invalid tag "${tag}"`);
}

for (const dir of SECTOR_DIRS) {
	const base = join(INDUSTRY_DIR, dir);
	if (!existsSync(base)) continue;
	// sector files are the link targets themselves — no sectorSlugs on them
	if (dir === 'sectors') continue;
	for (const f of readdirSync(base)) {
		if (!f.endsWith('.json')) continue;
		let data;
		try {
			data = JSON.parse(readFileSync(join(base, f), 'utf8'));
		} catch (e) {
			errors.push(`content/industry/${dir}/${f}: invalid JSON (${e.message})`);
			continue;
		}
		const slugs = data.sectorSlugs;
		if (!Array.isArray(slugs) || slugs.length === 0) {
			errors.push(`content/industry/${dir}/${f}: missing sectorSlugs`);
			continue;
		}
		for (const s of slugs) checkTag(s, `content/industry/${dir}/${f}`);
	}
}

const sectorFiles = existsSync(join(INDUSTRY_DIR, 'sectors'))
	? readdirSync(join(INDUSTRY_DIR, 'sectors')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))
	: [];
for (const s of sectorFiles) checkTag(s, `sector filename ${s}`);

// ---------------------------------------------------------------------------
// Frontmatter helpers (CRLF-safe: normalise → edit → restore)
// ---------------------------------------------------------------------------
function findBlock(lines, key) {
	const start = lines.findIndex((l) => l === `${key}:`);
	if (start < 0) return null;
	let end = start + 1;
	while (end < lines.length && !/^[A-Za-z-]/.test(lines[end])) end++;
	return { start, end };
}

function parseCards(lines, block) {
	const cards = [];
	for (let i = block.start + 1; i < block.end; i++) {
		const icon = lines[i].match(/^  - icon: (.*)$/);
		if (!icon) continue;
		const title = (lines[i + 1] || '').match(/^    title: (.*)$/);
		const subtitle = (lines[i + 2] || '').match(/^    subtitle: (.*)$/);
		cards.push({ icon: icon[1], title: title ? title[1] : null, subtitle: subtitle ? subtitle[1] : null });
	}
	return cards;
}

function useCardsLines(tags) {
	const out = ['useCards:'];
	for (const t of TAG_ORDER.filter((x) => tags.includes(x))) {
		const c = CARD_BY_TAG[t];
		out.push(`  - icon: ${c.icon}`, `    title: ${c.title}`, `    subtitle: ${c.subtitle}`);
	}
	return out;
}

function appTagsLines(tags) {
	return ['applicationTags:', ...TAG_ORDER.filter((x) => tags.includes(x)).map((t) => `  - ${t}`)];
}

function deriveTagsFromCards(cards) {
	const tags = [];
	const unknown = [];
	for (const card of cards) {
		const tag = card.title ? TITLE_TO_TAG[card.title] : undefined;
		if (!tag) {
			unknown.push(card.title);
			continue;
		}
		if (!tags.includes(tag)) tags.push(tag);
	}
	if (unknown.length) throw new Error(`unmapped useCard title(s): ${unknown.join(', ')}`);
	if (!tags.length) throw new Error('no tags derived from useCards');
	return tags;
}

function planFile(slug, mapEntry) {
	const file = join(SPECIES_DIR, `${slug}.mdx`);
	if (!existsSync(file)) throw new Error(`species file not found: content/species/${slug}.mdx`);
	const raw = readFileSync(file, 'utf8');
	const eol = raw.includes('\r\n') ? '\r\n' : '\n';
	const lines = raw.replace(/\r\n/g, '\n').split('\n');

	const ucBlock = findBlock(lines, 'useCards');
	const cards = ucBlock ? parseCards(lines, ucBlock) : [];
	const placeholder = !ucBlock || (cards.length > 0 && cards.every((c) => c.title === 'Nguồn gen'));

	let tags;
	if (mapEntry === 'from-cards') {
		if (!cards.length) throw new Error("'from-cards' but no useCards found");
		tags = deriveTagsFromCards(cards);
	} else {
		tags = mapEntry;
		for (const t of tags) checkTag(t, `MAP ${slug}`);
	}

	return { slug, raw, eol, lines, ucBlock, cards, placeholder, tags, mapEntry };
}

// ---------------------------------------------------------------------------
// Dry-run report
// ---------------------------------------------------------------------------
const fromCards = MAP['from-cards'];
const explicit = Object.entries(MAP).filter(([k]) => k !== 'from-cards');
const jobs = [];
let dryErrors = 0;

for (const slug of fromCards) {
	try {
		jobs.push(planFile(slug, 'from-cards'));
	} catch (e) {
		errors.push(`${slug}: ${e.message}`);
		dryErrors++;
	}
}
for (const [slug, tags] of explicit) {
	try {
		jobs.push(planFile(slug, tags));
	} catch (e) {
		errors.push(`${slug}: ${e.message}`);
		dryErrors++;
	}
}

for (const job of jobs) {
	const tagStr = `[${job.tags.join(', ')}]`;
	let action;
	if (job.mapEntry === 'from-cards') {
		action = `KEEP ${job.cards.length} real useCards → tags ${tagStr}`;
	} else if (job.placeholder) {
		action = `REPLACE ${job.ucBlock ? job.cards.length : 0} placeholder useCards → ${useCardsLines(job.tags).length - 1} cards, tags ${tagStr}`;
	} else {
		action = `KEEP ${job.cards.length} real useCards (explicit MAP) → tags ${tagStr}`;
	}
	console.log(`${WRITE ? 'write' : 'dry '} ${job.slug}: ${action}`);
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------
if (WRITE && !dryErrors) {
	for (const job of jobs) {
		const lines = [...job.lines];
		const edits = [];

		// applicationTags: replace existing block or insert after useCards /
		// before frontmatter close.
		const atBlock = findBlock(lines, 'applicationTags');
		if (atBlock) {
			edits.push({ start: atBlock.start, end: atBlock.end, lines: appTagsLines(job.tags) });
		} else {
			const at = job.ucBlock ? job.ucBlock.end : lines.findIndex((l, i) => i > 0 && l === '---');
			edits.push({ start: at, end: at, lines: appTagsLines(job.tags) });
		}

		// useCards: only when placeholder (or absent) and not from-cards.
		if (job.mapEntry !== 'from-cards' && job.placeholder) {
			const start = job.ucBlock ? job.ucBlock.start : (edits[0].start > 0 ? edits[0].start : lines.findIndex((l, i) => i > 0 && l === '---'));
			const end = job.ucBlock ? job.ucBlock.end : start;
			edits.push({ start, end, lines: useCardsLines(job.tags) });
		}

		edits.sort((a, b) => b.start - a.start);
		for (const e of edits) lines.splice(e.start, e.end - e.start, ...e.lines);

		const out = lines.join('\n').replace(/\n/g, job.eol);
		writeFileSync(join(SPECIES_DIR, `${job.slug}.mdx`), out, 'utf8');
	}
	console.log(`\nwrote ${jobs.length} species files`);
}

// ---------------------------------------------------------------------------
const uniqueSlugs = new Set([...fromCards, ...explicit.map(([s]) => s)]);
console.log(`\nmapped species: ${uniqueSlugs.size} (${fromCards.length} from-cards, ${explicit.length} explicit)`);
console.log(`sector files: ${sectorFiles.length} [${sectorFiles.join(', ')}]`);

if (errors.length) {
	console.error(`\n${errors.length} error(s):`);
	for (const e of errors) console.error(`  - ${e}`);
	process.exit(1);
}
console.log(WRITE ? 'integrity: OK (written)' : 'integrity: OK (dry-run)');
