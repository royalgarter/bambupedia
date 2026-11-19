#!/usr/bin/env node
/**
 * verify-taxonomy.mjs — gate for the bamboo taxonomy data contract
 * (README "Taxonomy data contract", plan B5).
 *
 * Reads content/taxa/*.json + content/species/*.mdx frontmatter directly
 * (no data layer) and checks:
 *   - ranks are lowercase and inside the allowed set
 *   - every parent resolves (no dangling parent, no self-parent, no cycles)
 *   - the Bambusoideae subtree hangs under Poaceae
 *   - every bamboo species' genus has a taxa node reachable from Bambusoideae
 *     (no bamboo genus under the wrong family, no missing node)
 *   - species whose genus is a bamboo genus are actually Poaceae/Bambusoideae
 *   - GENUS_TRIBE matches the real tree (genus → subtribe → tribe)
 *   - the shared builder places 100% of bamboo species (unplaced/virtual = 0,
 *     total ≥ MIN_BAMBOO_SPECIES floor)
 *
 * Shares the builder with the site: src/lib/taxonomy-map.mjs.
 *
 * Usage:
 *   node scripts/verify-taxonomy.mjs     # or: npm run verify:taxonomy
 *
 * Exit code: 0 when every check passes, 1 otherwise (CI-friendly).
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	GENUS_TRIBE,
	RANKS,
	buildBambooTaxonomy,
	isBambooSpecies,
	parentName,
} from '../src/lib/taxonomy-map.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TAXA_DIR = path.join(ROOT, 'content', 'taxa');
const SPECIES_DIR = path.join(ROOT, 'content', 'species');

// Floor from plan B2/B5 (267 bamboo species at the time of writing). Catches
// accidental data loss without breaking when new species are added — update
// deliberately when the floor should move.
const MIN_BAMBOO_SPECIES = 267;

const failures = [];
const fail = (msg) => {
	failures.push(msg);
};

function parseFrontmatter(text) {
	// \r? — core.autocrlf=true checks out files with CRLF endings.
	const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
	return m ? m[1] : null;
}

function getField(raw, key) {
	const m = raw.match(new RegExp(`^${key}:\\s*(.*)$`, 'm'));
	if (!m) return null;
	return m[1].trim().replace(/^["']|["']$/g, '') || null;
}

// ---------------------------------------------------------------------------
// Load taxa nodes
// ---------------------------------------------------------------------------

const taxaFiles = (await readdir(TAXA_DIR)).filter((f) => f.endsWith('.json')).sort();
const taxa = [];
for (const file of taxaFiles) {
	try {
		taxa.push(JSON.parse(await readFile(path.join(TAXA_DIR, file), 'utf8')));
	} catch (err) {
		fail(`taxa/${file}: không parse được JSON (${err.message})`);
	}
}

// key -> { name, key, parentKey, rank }
const nodes = new Map();
for (const t of taxa) {
	const name = (t.name || '').trim();
	const key = name.toLowerCase();
	if (!name) {
		fail(`taxa: node thiếu name (${JSON.stringify(t).slice(0, 80)}…)`);
		continue;
	}
	if (nodes.has(key)) {
		fail(`taxa: trùng tên node "${name}"`);
		continue;
	}
	if (typeof t.rank !== 'string' || t.rank !== t.rank.toLowerCase()) {
		fail(`taxa/${name}: rank phải viết thường ("${t.rank}")`);
	} else if (!RANKS.includes(t.rank)) {
		fail(`taxa/${name}: rank "${t.rank}" không thuộc {${RANKS.join(', ')}}`);
	}
	nodes.set(key, {
		name,
		key,
		rank: t.rank,
		parentKey: (parentName(t.parent) || '').toLowerCase(),
	});
}

// Parent resolution + cycles (covers every node, incl. Zingiberaceae).
for (const node of nodes.values()) {
	if (!node.parentKey) continue;
	if (node.parentKey === node.key) {
		fail(`taxa/${node.name}: parent trỏ chính nó`);
		continue;
	}
	if (!nodes.has(node.parentKey)) {
		fail(`taxa/${node.name}: parent "${node.parentKey}" không tồn tại`);
		continue;
	}
	const seen = new Set([node.key]);
	let cur = node.parentKey;
	while (cur) {
		if (seen.has(cur)) {
			fail(`taxa/${node.name}: vòng lặp parent (${[...seen, cur].join(' → ')})`);
			break;
		}
		seen.add(cur);
		cur = nodes.get(cur)?.parentKey || null;
		if (cur && !nodes.has(cur)) {
			fail(`taxa/${node.name}: chuỗi parent đứt ở "${cur}"`);
			break;
		}
	}
}

// Subtree root: Bambusoideae under Poaceae.
const root = nodes.get('bambusoideae');
if (!root) {
	fail('taxa: thiếu node "Bambusoideae"');
} else if (root.parentKey !== 'poaceae') {
	fail(`taxa/Bambusoideae: parent phải là poaceae, đang là "${root.parentKey || 'null'}"`);
}

// Reachable set from Bambusoideae (siblings like Zingiberaceae stay outside).
const children = new Map();
for (const node of nodes.values()) {
	if (!node.parentKey) continue;
	const list = children.get(node.parentKey) || [];
	list.push(node.key);
	children.set(node.parentKey, list);
}
const reachable = new Set();
if (root) {
	const queue = [root.key];
	while (queue.length) {
		const k = queue.shift();
		if (reachable.has(k)) continue;
		reachable.add(k);
		queue.push(...(children.get(k) || []));
	}
}

// ---------------------------------------------------------------------------
// Load species frontmatter
// ---------------------------------------------------------------------------

const speciesFiles = (await readdir(SPECIES_DIR)).filter((f) => f.endsWith('.mdx')).sort();
const species = [];
for (const file of speciesFiles) {
	const text = await readFile(path.join(SPECIES_DIR, file), 'utf8');
	const raw = parseFrontmatter(text);
	if (!raw) {
		fail(`species/${file}: thiếu frontmatter`);
		continue;
	}
	const slug = file.replace(/\.mdx$/, '');
	species.push({
		slug,
		name: getField(raw, 'name') || slug,
		latin: getField(raw, 'latin'),
		commonNameVi: getField(raw, 'commonNameVi'),
		family: getField(raw, 'family'),
		subfamily: getField(raw, 'subfamily'),
		genus: getField(raw, 'genus'),
		verified: getField(raw, 'verified') === 'true',
	});
}

const bamboo = species.filter(isBambooSpecies);

// ---------------------------------------------------------------------------
// Placement + mapping checks
// ---------------------------------------------------------------------------

for (const s of species) {
	if (s.genus && GENUS_TRIBE[s.genus] && !isBambooSpecies(s)) {
		fail(
			`species/${s.slug}: chi tre "${s.genus}" nhưng family="${s.family}" subfamily="${s.subfamily}" không phải Poaceae/Bambusoideae`,
		);
	}
}

for (const s of bamboo) {
	const genus = (s.genus || '').trim();
	if (!genus) {
		fail(`species/${s.slug}: loài bamboo thiếu field genus`);
		continue;
	}
	const node = nodes.get(genus.toLowerCase());
	if (!node) {
		fail(`species/${s.slug}: chi "${genus}" không có node trong content/taxa`);
		continue;
	}
	if (root && !reachable.has(node.key)) {
		fail(`species/${s.slug}: chi "${genus}" nằm ngoài subtree Bambusoideae (parent chain sai họ)`);
	}
}

for (const [genus, exp] of Object.entries(GENUS_TRIBE)) {
	const node = nodes.get(genus.toLowerCase());
	if (!node) {
		fail(`GENUS_TRIBE: chi "${genus}" chưa có node trong content/taxa`);
		continue;
	}
	if (root && !reachable.has(node.key)) {
		fail(`GENUS_TRIBE: chi "${genus}" không nằm trong subtree Bambusoideae`);
		continue;
	}
	if (node.parentKey !== exp.subtribe.toLowerCase()) {
		fail(`GENUS_TRIBE: "${genus}" nằm dưới "${node.parentKey}" thay vì phân tông ${exp.subtribe}`);
		continue;
	}
	const tribe = nodes.get(node.parentKey)?.parentKey;
	if (tribe !== exp.tribe.toLowerCase()) {
		fail(`GENUS_TRIBE: tông của "${genus}" là "${tribe}" thay vì ${exp.tribe}`);
	}
}

// ---------------------------------------------------------------------------
// Builder tripwire — same code the page renders from
// ---------------------------------------------------------------------------

let stats = null;
try {
	const built = buildBambooTaxonomy(taxa, species);
	stats = built.stats;
	if (built.unplaced.length > 0) {
		fail(`builder: ${built.unplaced.length} loài chưa đặt (${built.unplaced.join(', ')})`);
	}
	if (built.virtualGenera.length > 0) {
		fail(`builder: chi ảo từ GENUS_TRIBE (thiếu node taxa): ${built.virtualGenera.join(', ')}`);
	}
	if (built.stats.placed !== built.stats.species) {
		fail(`builder: placed ${built.stats.placed} ≠ tổng loài bamboo ${built.stats.species}`);
	}
	if (built.stats.species < MIN_BAMBOO_SPECIES) {
		fail(`builder: chỉ ${built.stats.species} loài bamboo (floor ${MIN_BAMBOO_SPECIES})`);
	}
} catch (err) {
	fail(`builder: ${err.message}`);
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

console.log('verify-taxonomy');
console.log(`  taxa: ${taxa.length} node · ranks ∈ {${RANKS.join(', ')}} · parent resolve`);
console.log(`  species: ${species.length} file · ${bamboo.length} bamboo (Poaceae/Bambusoideae)`);
console.log(`  bamboo genera: ${new Set(bamboo.map((s) => (s.genus || '').trim()).filter(Boolean)).size} · GENUS_TRIBE: ${Object.keys(GENUS_TRIBE).length}`);
if (stats) {
	console.log(`  builder: placed ${stats.placed}/${stats.species} · genera ${stats.genera} · tribes ${stats.tribes} · subtribes ${stats.subtribes}`);
}

if (failures.length > 0) {
	for (const f of failures) console.error(`  FAIL: ${f}`);
	console.error(`FAIL (${failures.length} lỗi)`);
	process.exit(1);
}
console.log('PASS');
