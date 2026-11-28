#!/usr/bin/env node
/** Tripwire: every species maps to one group; search index covers every slug. */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { groupOf, buildSearchIndex } from '../src/lib/groups.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'content', 'species');
const species = readdirSync(DIR).filter((f) => f.endsWith('.mdx')).map((f) => ({
	...parse(readFileSync(join(DIR, f), 'utf8').split(/^---$/m)[1]),
	_sys: { filename: f.replace(/\.mdx$/, '') },
}));

const orphans = species.filter((s) => !groupOf(s)).map((s) => s._sys.filename);
assert.deepEqual(orphans, [], `species without group: ${orphans.join(', ')}`);

const index = buildSearchIndex(species);
assert.equal(new Set(index.map((r) => r.s)).size, species.length, 'search index misses slugs');
assert.ok(index.every((r) => r.n && r.k), 'search rows need name + group');

console.log(`groups.test: ${species.length} species, ok`);
