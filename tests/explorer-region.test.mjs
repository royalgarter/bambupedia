import assert from 'node:assert/strict';
import { matchesRegion, regionOptions } from '../src/lib/explorer-region.mjs';

const species = [
	{ name: 'Species A', regions: ['Đông Nam Á', 'Việt Nam'] },
	{ name: 'Species B', regions: ['Đông Nam Á'] },
	{ name: 'Species C', regions: ['Châu Phi'] },
];

assert.deepEqual(regionOptions(species), ['Châu Phi', 'Đông Nam Á', 'Việt Nam']);
assert.deepEqual(species.filter((item) => matchesRegion(item, 'Đông Nam Á')).map((item) => item.name), [
	'Species A',
	'Species B',
]);
assert.equal(species.filter((item) => matchesRegion(item, 'Châu Á')).length, 0);
assert.equal(species.filter((item) => matchesRegion(item, '')).length, species.length);

console.log('explorer-region.test.mjs: region options and exact filtering passed');
