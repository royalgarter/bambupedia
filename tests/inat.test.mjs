#!/usr/bin/env node
/**
 * Tripwire for the iNaturalist step of scripts/crawl-species.mjs — run: bun tests/inat.test.mjs
 *
 * 1. Taxon pick accepts only an exact scientific-name species match.
 * 2. Photo filter drops NC/ND licences.
 * 3. Points drop obscured / malformed coordinates.
 * 4. Co-occurrence: Jaccard over 1° cells, symmetric, no self links.
 * 5. Merge: floweringMonths needs ≥3 records; relatedSpeciesNames capped at 6.
 */

import assert from 'node:assert/strict';
import { pickInatTaxon, openInatPhotos, inatPoints, cooccurrence } from '../scripts/crawl-species.mjs';
import { floweringMonths, relatedNames } from '../scripts/merge-crawl-data.mjs';

assert.equal(pickInatTaxon([
	{ id: 1, rank: 'species', name: 'Bambusa vulgaris-x' },
	{ id: 2, rank: 'genus', name: 'Bambusa vulgaris' },
	{ id: 3, rank: 'species', name: 'Bambusa Vulgaris' },
], 'Bambusa vulgaris')?.id, 3);
assert.equal(pickInatTaxon([{ id: 1, rank: 'species', name: 'Bambusa tulda' }], 'Bambusa vulgaris'), null);

const photos = openInatPhotos([
	{ photo: { id: 1, license_code: 'cc-by-nc', url: 'https://x/1/square.jpg' } },
	{ photo: { id: 2, license_code: 'cc-by-sa', url: 'https://x/2/square.jpg' } },
	{ photo: { id: 3, license_code: 'cc-by-nd', url: 'https://x/3/square.jpg' } },
	{ photo: { id: 4, license_code: null, url: 'https://x/4/square.jpg' } },
]);
assert.deepEqual(photos.map((p) => p.id), [2]);
assert.equal(photos[0].url, 'https://x/2/medium.jpg');

assert.deepEqual(inatPoints([
	{ id: 1, location: '10.5,106.2', obscured: false },
	{ id: 2, location: '11,107', obscured: true },
	{ id: 3, location: null },
	{ id: 4, location: 'a,b' },
]), [[10.5, 106.2, 1]]);

const rel = cooccurrence({
	a: [[10.1, 106.1], [11.5, 107.5]],
	b: [[10.9, 106.9], [20, 100]],
	c: [[-5, 30]],
	d: [],
});
assert.deepEqual(rel.a, [{ slug: 'b', sharedCells: 1, jaccard: 0.333 }]);
assert.deepEqual(rel.b, [{ slug: 'a', sharedCells: 1, jaccard: 0.333 }]);
assert.deepEqual(rel.c, []);
assert.equal(rel.d, undefined);

assert.deepEqual(floweringMonths({ inat: { floweringMonthly: { 1: 0, 4: 2, 3: 1 } } }), [3, 4]);
assert.deepEqual(floweringMonths({ inat: { floweringMonthly: { 3: 1, 4: 1 } } }), []);
assert.deepEqual(floweringMonths({}), []);
assert.equal(relatedNames({ inat: { similarSpecies: Array.from({ length: 9 }, (_, i) => ({ name: `S ${i}` })) } }).length, 6);

console.log('✓ inat tripwire passed');
