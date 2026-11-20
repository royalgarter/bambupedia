#!/usr/bin/env node
/**
 * Tripwire for the industry hub data contract + pure logic — run:
 *   node tests/industry.test.mjs
 * Covers: sector/refs/tag integrity (README "Industry data contract"),
 * pickSpeciesForNeeds, calcRoi math, groupBySector / resolveRefs.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import {
	SECTOR_SLUGS,
	groupBySector,
	pickSpeciesForNeeds,
	calcRoi,
	resolveRefs,
} from '../src/lib/industry.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SECTORS_DIR = join(ROOT, 'content/industry/sectors');
const TAG_DIRS = ['products', 'organizations', 'projects', 'reports'];
const SPECIES_DIR = join(ROOT, 'content/species');

let checks = 0;
const ok = (cond, msg) => {
	assert.ok(cond, msg);
	checks++;
};

// --- 1. Data integrity -----------------------------------------------------

const sectorFiles = readdirSync(SECTORS_DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
assert.deepEqual([...sectorFiles].sort(), [...SECTOR_SLUGS].sort(), 'sector files must be exactly the 6 slugs');
checks++;
assert.equal(new Set(sectorFiles).size, sectorFiles.length, 'sector slugs unique');

const sectors = {};
for (const slug of sectorFiles) {
	const data = JSON.parse(readFileSync(join(SECTORS_DIR, `${slug}.json`), 'utf8'));
	sectors[slug] = data;
	ok(typeof data.title === 'string' && data.title.length > 0, `${slug}: title required`);
	ok(Array.isArray(data.sources) && data.sources.length > 0, `${slug}: sources required (plan B2)`);
	for (const src of data.sources) {
		ok(/^https?:\/\//.test(src.url || ''), `${slug}: source url "${src.url}" must be http(s)`);
	}
	for (const ref of data.featuredSpecies || []) {
		ok(existsSync(join(SPECIES_DIR, `${ref}.mdx`)), `${slug}: featuredSpecies "${ref}" must exist`);
	}
}

for (const dir of TAG_DIRS) {
	for (const f of readdirSync(join(ROOT, 'content/industry', dir)).filter((x) => x.endsWith('.json'))) {
		const data = JSON.parse(readFileSync(join(ROOT, 'content/industry', dir, f), 'utf8'));
		const slugs = data.sectorSlugs;
		ok(Array.isArray(slugs) && slugs.length > 0, `${dir}/${f}: sectorSlugs required`);
		for (const s of slugs) ok(SECTOR_SLUGS.includes(s), `${dir}/${f}: unknown sectorSlugs "${s}"`);
		if (dir === 'projects' || dir === 'reports') {
			ok(/^https?:\/\//.test(data.sourceUrl || ''), `${dir}/${f}: sourceUrl required`);
		}
	}
}

// Species applicationTags: valid slugs only, never an unknown value.
function frontmatter(raw) {
	const norm = raw.replace(/\r\n/g, '\n');
	const end = norm.indexOf('\n---', 1);
	return end > 0 ? norm.slice(0, end) : norm;
}
function listValues(fm, key) {
	const m = fm.match(new RegExp(`^${key}:\\n((?:  - .+\\n?)+)`, 'm'));
	if (!m) return null;
	return m[1]
		.split('\n')
		.filter((l) => l.trim().length > 0)
		.map((l) => l.replace(/^\s+- /, '').replace(/^["']|["']$/g, ''));
}

let tagged = 0;
const speciesTags = new Map();
for (const f of readdirSync(SPECIES_DIR).filter((x) => x.endsWith('.mdx'))) {
	const fm = frontmatter(readFileSync(join(SPECIES_DIR, f), 'utf8'));
	const tags = listValues(fm, 'applicationTags');
	speciesTags.set(f.replace(/\.mdx$/, ''), tags);
	if (!tags) continue;
	tagged++;
	for (const t of tags) ok(SECTOR_SLUGS.includes(t), `${f}: invalid applicationTags "${t}"`);
}
ok(tagged >= 30, `expected ≥30 tagged species, got ${tagged}`);

// featuredSpecies must actually carry the sector's tag (source of truth).
for (const slug of sectorFiles) {
	for (const ref of sectors[slug].featuredSpecies || []) {
		const tags = speciesTags.get(ref) || [];
		ok(tags.includes(slug), `${slug}: featured "${ref}" lacks applicationTags "${slug}"`);
	}
}

// --- 2. pickSpeciesForNeeds ------------------------------------------------

const fx = [
	{ name: 'A', applicationTags: ['construction', 'food'], climate: ['Nhiệt đới'], growthHabit: ['Bụi'], size: ['Khổng lồ'], _sys: { filename: 'a' } },
	{ name: 'B', applicationTags: ['fiber'], climate: ['Ôn đới'], growthHabit: ['Tản'], size: ['Lớn'], _sys: { filename: 'b' } },
	{ name: 'C', applicationTags: [], climate: ['Nhiệt đới'], growthHabit: ['Bụi'], size: ['Lớn'], _sys: { filename: 'c' } },
	{ name: 'D', applicationTags: ['landscape'], climate: ['Cận nhiệt'], growthHabit: ['Tản'], size: ['Vừa'], _sys: { filename: 'd' } },
];

assert.deepEqual(pickSpeciesForNeeds({}, fx), [], 'no criteria → []');
assert.deepEqual(pickSpeciesForNeeds(null, fx), [], 'null needs → []');
assert.deepEqual(pickSpeciesForNeeds({ purpose: 'food' }, fx).map((s) => s.name), ['A'], 'purpose filter');
assert.deepEqual(pickSpeciesForNeeds({ purpose: 'energy' }, fx), [], 'no species with that tag');
assert.deepEqual(pickSpeciesForNeeds({ purpose: 'nope' }, fx), [], 'invalid purpose → []');
assert.deepEqual(pickSpeciesForNeeds({ climate: 'Nhiệt đới' }, fx).map((s) => s.name), ['A'], 'untagged C dropped when purpose absent');
assert.deepEqual(
	pickSpeciesForNeeds({ purpose: 'construction', climate: 'Nhiệt đới', habit: 'Bụi', size: 'Khổng lồ' }, fx).map((s) => s.name),
	['A'],
	'AND across all criteria',
);
assert.deepEqual(pickSpeciesForNeeds({ purpose: 'construction', climate: 'Ôn đới' }, fx), [], 'AND with no match');
assert.deepEqual(pickSpeciesForNeeds({ habit: 'Tản' }, fx).map((s) => s.name), ['B', 'D'], 'habit matches frontmatter value');
checks += 9;

// --- 3. calcRoi tripwire ---------------------------------------------------

const roi = calcRoi({ areaHa: 10, yieldPerHa: 20, pricePerTon: 100, capex: 50000, opexAnnual: 5000, lossPct: 10 });
assert.equal(roi.grossYieldTon, 200, 'gross yield');
assert.equal(roi.netYieldTon, 180, 'net yield after 10% loss');
assert.equal(roi.revenue, 18000, 'revenue');
assert.equal(roi.annualProfit, 13000, 'annual profit');
assert.equal(roi.paybackYears, 50000 / 13000, 'payback = capex / annualProfit');
checks += 5;

assert.equal(calcRoi({ areaHa: 10, yieldPerHa: 10, pricePerTon: 10, capex: 100, opexAnnual: 2000 }).paybackYears, null, 'loss-making → null payback');
assert.equal(calcRoi({ areaHa: 2, yieldPerHa: 5, pricePerTon: 100, capex: 0, opexAnnual: 0, lossPct: 0 }).netYieldTon, 10, 'lossPct 0');
assert.equal(calcRoi({ areaHa: 2, yieldPerHa: 5, pricePerTon: 100, capex: 0, opexAnnual: 0, lossPct: 250 }).netYieldTon, 0, 'lossPct clamped to 100');
assert.deepEqual(calcRoi(), { grossYieldTon: 0, netYieldTon: 0, revenue: 0, annualProfit: 0, paybackYears: null }, 'missing params → zeros');
checks += 4;

// --- 4. groupBySector / resolveRefs ---------------------------------------

const items = [
	{ title: 'p1', sectorSlugs: ['construction', 'food'] },
	{ title: 'p2', sectorSlugs: ['food'] },
	{ title: 'p3', sectorSlugs: null },
];
const groups = groupBySector(items);
assert.deepEqual(Object.keys(groups), SECTOR_SLUGS, 'all 6 buckets present');
assert.deepEqual(groups.construction.map((i) => i.title), ['p1']);
assert.deepEqual(groups.food.map((i) => i.title), ['p1', 'p2']);
assert.deepEqual(groups.energy, [], 'empty bucket for unused sector');
assert.equal(groups.craft.length + groups.fiber.length + groups.landscape.length, 0);
checks += 5;

const all = {
	featuredSpecies: ['b', 'missing-slug'],
	products: [{ name: 'x', sectorSlugs: ['food'] }, { name: 'y', sectorSlugs: ['fiber'] }],
	organizations: [{ name: 'o', sectorSlugs: ['food'] }],
	projects: [{ title: 'j', sectorSlugs: ['food'] }],
	reports: [{ title: 'r', sectorSlugs: ['food'] }],
	species: [
		{ name: 'B', _sys: { filename: 'b' }, applicationTags: ['fiber'] },
		{ name: 'A', _sys: { filename: 'a' }, applicationTags: ['food', 'construction'] },
		{ name: 'U', _sys: { filename: 'u' }, applicationTags: [] },
	],
};
const refs = resolveRefs('food', all);
assert.deepEqual(refs.products.map((p) => p.name), ['x'], 'non-member product excluded');
assert.equal(refs.organizations.length, 1);
assert.equal(refs.projects.length, 1);
assert.equal(refs.reports.length, 1);
assert.deepEqual(refs.species.map((s) => s.name), ['A'], 'featured "b" is not food-tagged; untagged U never listed');
const refs2 = resolveRefs('fiber', all);
assert.deepEqual(refs2.species.map((s) => s.name), ['B'], 'featured first when it matches the tag');
checks += 8;

console.log(`industry.test.mjs: ${checks} checks passed`);
