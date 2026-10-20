#!/usr/bin/env node
/**
 * Tripwire test for the frontmatter extractors — run: node tests/extraction.test.mjs
 *
 * 1. Asserts extractHeight() and extractDiameter() sources stay byte-identical
 *    between merge-crawl-data.mjs and verify-crawl.mjs (the "keep in sync" invariant).
 * 2. Asserts extraction behaviour on representative Wikipedia phrasings,
 *    including the >50 m / >50 cm elevation-and-non-culm guards, thousands
 *    notation ("1,100 m"), zero-lower-bound ranges, and the immediate-keyword
 *    gap rule that stops "internode length is 30–60 cm, and diameter is…"
 *    from being read as a diameter.
 */

import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const mergeSrc = await readFile(new URL('../scripts/merge-crawl-data.mjs', import.meta.url), 'utf8');
const verifySrc = await readFile(new URL('../scripts/verify-crawl.mjs', import.meta.url), 'utf8');

function loadSync(src, name) {
	const m = src.match(new RegExp(`function ${name}[\\s\\S]*?\\n}`));
	assert.ok(m, `${name} not found`);
	return m[0];
}

const extractHeight = new Function(`${loadSync(mergeSrc, 'extractHeight')}; return extractHeight;`)();
const extractDiameter = new Function(`${loadSync(mergeSrc, 'extractDiameter')}; return extractDiameter;`)();

// Sources must not drift between the two scripts.
assert.equal(
	loadSync(mergeSrc, 'extractHeight'),
	loadSync(verifySrc, 'extractHeight'),
	'extractHeight drifted between merge-crawl-data.mjs and verify-crawl.mjs'
);
assert.equal(
	loadSync(mergeSrc, 'extractDiameter'),
	loadSync(verifySrc, 'extractDiameter'),
	'extractDiameter drifted between merge-crawl-data.mjs and verify-crawl.mjs'
);

// -- extractHeight -----------------------------------------------------------
const HEIGHT_CASES = [
	['Culms 10–20 m in height.', '10–20 m'],
	['It reaches a height of 6–18 m.', '6–18 m'],
	['growing up to 15 m tall', '~15 m'],
	['plants can grow 3 meters tall', '~3 m'],
	['The bamboo is 800–900 m above sea level.', null],       // elevation guard
	['found at 2500 m in height? no keyword', null],           // single also capped
	['grows to 1,100 m in height', null],                      // thousands notation = 1100 m
	['found at 1.000–1.300 m', null],                          // EU thousands notation
	['elevation 0–20 m', null],                                // zero lower bound = elevation
	['Chồi lá cao tới 5 m, ở cao độ 0–20 m', '~5 m'],         // vi keyword; elevation range rejected first
	['leaves 10–30 cm long', null],
	['no measurements', null],
];
for (const [input, expected] of HEIGHT_CASES) {
	assert.equal(extractHeight(input), expected, `extractHeight(${JSON.stringify(input)})`);
}

// -- extractDiameter ---------------------------------------------------------
const DIAMETER_CASES = [
	['Culms 15–20 cm (6–8 in) in diameter.', '15–20 cm'],
	['The bamboo grows up to 30 cm diameter.', '~30 cm'],
	['with a diameter of 8–12 cm in maturity', '8–12 cm'],
	['đường kính thân 5–10 cm', '5–10 cm'],
	['The culms are 10 m tall and 15 cm in diameter.', '~15 cm'],
	['culms reaching a diameter of 6 cm', '~6 cm'],
	['leaves 10–30 cm long and 2 cm wide', null],
	['no measurements at all', null],
	['thick walls about 2.5 cm diameter', '~2.5 cm'],
	['diameter of 5,5 cm when mature', '~5.5 cm'],
	['a ring 150 cm in diameter', null],                      // >50 cm guard
	['trunk 250–300 cm in diameter', null],                   // >50 cm guard (range)
	['culms 60–70 cm in diameter', null],                     // >50 cm guard — widest real culm
	['Internode length is 30–60 cm, and diameter is 0.8–1.2 cm', '0.8–1.2 cm'], // internode trap
	['Internode length is 25–50 cm, and diameter is 2.0–10 cm', '2.0–10 cm'],   // internode trap
	['cao khoảng 50 cm, đường kính 1,5 cm', '~1.5 cm'],       // flower-stalk height ≠ diameter
];
for (const [input, expected] of DIAMETER_CASES) {
	assert.equal(extractDiameter(input), expected, `extractDiameter(${JSON.stringify(input)})`);
}

console.log(`✓ extraction: sources in sync, ${HEIGHT_CASES.length + DIAMETER_CASES.length} cases pass`);
