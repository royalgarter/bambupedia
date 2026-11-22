#!/usr/bin/env node
/**
 * Tripwire for the /map data contract — run:
 *   node tests/map.test.mjs
 * Covers: dataset parsing, slug join floor, province normalisation,
 * VN projection bounds, region pin coverage, aggregates (README "Map data
 * contract").
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import {
	slugify,
	parseMapDataset,
	normalizeProvince,
	NO_PROVINCE,
	projectVn,
	regionPin,
	aggregateByRegion,
	aggregateByProvince,
	aggregateByClimate,
	buildMapData,
} from '../src/lib/map-data.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let checks = 0;
const ok = (cond, msg) => {
	assert.ok(cond, msg);
	checks++;
};

// -- dataset ------------------------------------------------------------------
const src = readFileSync(join(ROOT, 'data/plantwiki/map/species_data.js'), 'utf-8');
const { updated, records } = parseMapDataset(src);
ok(records.length >= 1700, `dataset has records (got ${records.length})`);
ok(/^\d{4}-\d{2}-\d{2}T/.test(updated || ''), `updated timestamp parsed (${updated})`);

const withCoords = records.filter((r) => Array.isArray(r.coordinates) && r.coordinates.length >= 2);
ok(withCoords.length >= 1300, `coordinate points (got ${withCoords.length})`);
for (const r of withCoords.slice(0, 50)) {
	const [lat, lng] = r.coordinates;
	ok(lat >= 8 && lat <= 24 && lng >= 102 && lng <= 110, `point inside VN bbox: ${r.scientific_name}`);
}

// -- slugify + CMS join ------------------------------------------------------
ok(slugify('Bambusa vulgaris') === 'bambusa-vulgaris', 'slugify basic');
ok(slugify('Phyllostachys sp. Hodkinson s.n.') === 'phyllostachys-sp-hodkinson-s-n', 'slugify punctuation');

const speciesFiles = readdirSync(join(ROOT, 'content/species')).filter((f) => f.endsWith('.mdx'));
const cmsSlugs = new Set(speciesFiles.map((f) => f.replace(/\.mdx$/, '')));
let joined = 0;
for (const r of records) {
	const s = slugify(r.scientific_name);
	if (cmsSlugs.has(s) || cmsSlugs.has(`${s}-`)) joined++;
}
ok(joined / records.length >= 0.98, `slug join floor ≥98% (got ${((joined / records.length) * 100).toFixed(1)}%)`);

// -- province normalisation --------------------------------------------------
ok(normalizeProvince('Binh Duong') === 'Bình Dương', 'alias unaccented province');
ok(normalizeProvince('Hanoicity') === 'Hà Nội', 'alias junk capitalisation');
ok(normalizeProvince('Hồ Chí Minh city') === 'Hồ Chí Minh', 'alias city suffix');
ok(normalizeProvince('Việt Nam') === NO_PROVINCE, 'national value → bucket');
ok(normalizeProvince('20') === NO_PROVINCE, 'numeric junk → bucket');
ok(normalizeProvince('') === NO_PROVINCE, 'empty → bucket');
ok(normalizeProvince('Khánh Hòa') === 'Khánh Hòa', 'clean value passes through');

// -- projection (bbox = vietnam-map.svg frame: N24/S8/W101.8/E110.3) --------
const hanoi = projectVn(21.03, 105.85);
const hcm = projectVn(10.77, 106.7);
const danang = projectVn(16.05, 108.21);
for (const [name, p] of [['HN', hanoi], ['HCM', hcm], ['DN', danang]]) {
	ok(p.top >= 0 && p.top <= 100 && p.left >= 0 && p.left <= 100, `${name} inside frame`);
}
ok(hanoi.top < danang.top && danang.top < hcm.top, 'latitude order north→south maps top→bottom');
ok(hanoi.left < danang.left, 'longitude order west→east maps left→right');
ok(projectVn(99, 120).top === 0 && projectVn(99, 120).left === 100, 'north-east out-of-bbox clamps');
ok(projectVn(0, 0).top === 100 && projectVn(0, 0).left === 0, 'south-west out-of-bbox clamps');

// -- region pins -------------------------------------------------------------
const regionList = ['Việt Nam', 'Đông Nam Á', 'Trung Quốc', 'Ấn Độ', 'Châu Mỹ'];
for (const r of regionList) ok(regionPin(r), `schema region "${r}" has a pin anchor`);

// -- aggregates --------------------------------------------------------------
const fakeSpecies = [
	{ regions: ['Việt Nam', 'Đông Nam Á'], climate: ['Nhiệt đới'], _sys: { filename: 'a' } },
	{ regions: ['Đông Nam Á'], climate: [], _sys: { filename: 'b' } },
	{ regions: ['Trung Quốc'], climate: ['Ôn đới'], _sys: { filename: 'c' } },
];
const byRegion = aggregateByRegion(fakeSpecies);
ok(byRegion[0].name === 'Đông Nam Á' && byRegion[0].count === 2, 'region aggregate sorted by count');
ok(byRegion.length === 3, 'multi-region species counted per region');

const byProv = aggregateByProvince([
	{ province: 'Binh Duong' },
	{ province: 'Bình Dương' },
	{ province: 'Việt Nam' },
]);
ok(byProv[0].name === 'Bình Dương' && byProv[0].count === 2, 'province aliases collapse');
ok(byProv.some((p) => p.name === NO_PROVINCE && p.count === 1), 'national → bucket in aggregate');

const climate = aggregateByClimate(fakeSpecies);
ok(climate.covered === 2 && climate.total === 3, 'climate coverage counts species with field');
ok(climate.buckets[0].name === 'Nhiệt đới', 'climate buckets present');

// -- buildMapData (real files) ----------------------------------------------
const species = speciesFiles.map((f) => {
	const text = readFileSync(join(ROOT, 'content/species', f), 'utf-8');
	const name = (text.match(/^name:\s*(.+)$/m) || [])[1] || '';
	const block = (key) => {
		// content/species files use CRLF — match \r?\n.
		const m = text.match(new RegExp(`^${key}:\\r?\\n((?:  - .+\\r?\\n?)+)`, 'm'));
		return m ? m[1].trim().split(/\r?\n/).map((l) => l.replace(/^\s+- /, '').trim()) : [];
	};
	return { name, regions: block('regions'), climate: block('climate'), _sys: { filename: f.replace(/\.mdx$/, '') } };
});

const payload = buildMapData(src, species);
ok(payload.points.length === withCoords.length, 'payload keeps every coordinate point');
ok(payload.points.filter((p) => p.slug).length / payload.points.length >= 0.98, '≥98% points joined to a CMS slug');
ok(payload.points.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)), 'points carry finite coords');
ok(payload.regionPins.length >= 5, `world pins built (got ${payload.regionPins.length})`);
ok(payload.regionPins.every((p) => typeof p.top === 'number' && typeof p.left === 'number'), 'pins carry anchors');
ok(payload.regionPins.every((p) => 'climate' in p), 'pins carry majority climate for the climate view');
ok(payload.climate.total === species.length, 'climate coverage total = species count');
ok(payload.updated === updated, 'payload carries dataset timestamp');

const provinces = aggregateByProvince(payload.points);
const totalByProv = provinces.reduce((n, p) => n + p.count, 0);
ok(totalByProv === payload.points.length, 'province stats sum = point count');

console.log(`map.test.mjs: ${checks} checks passed`);
