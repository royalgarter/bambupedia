#!/usr/bin/env node
/**
 * Tripwire test for scripts/extract-sections.mjs — run: bun tests/sections.test.mjs
 *
 * 1. The quote gate drops bullets without verbatim evidence and bullets whose
 *    numbers do not appear in their own quote (the anti-hallucination rule).
 * 2. The renderer emits exactly the header strings
 *    SpeciesDetailTemplate.astro splits the body on, in contract order.
 * 3. spliceSections never overwrites existing editor text without force, and
 *    preserves unknown headers.
 */

import assert from 'node:assert/strict';
import { HEADERS, validateBullets, renderSection, spliceSections, splitSections, isCrawlerMetadata, humanUrl, labelForUrl, sourceLink } from '../scripts/extract-sections.mjs';
import { extractSources } from '../src/lib/extractSources.mjs';
import { migrateFooterLine } from '../scripts/migrate-source-links.mjs';

const BUNDLE = `Zingiber zerumbet is a perennial herb 0.6-2 m tall with a rhizome.
The leaves are lanceolate, 15-30 cm long. Rhizome rich in zerumbone (30%).
BOLD records 10 specimens. GenBank accessions for ITS are available.`;

// ── 1. Quote gate ────────────────────────────────────────────────────────────
{
	const { kept, dropped } = validateBullets(
		[
			{ text: 'Cây thân thảo cao 0,6–2 m.', quote: 'a perennial herb 0.6-2 m tall', source: 'wikipedia-en' },
			{ text: 'Thân rễ chứa zerumbone.', quote: 'this sentence is nowhere in the sources at all', source: 'epmc-pharmacology' },
			{ text: 'Hàm lượng zerumbone 45% trong thân rễ.', quote: 'Rhizome rich in zerumbone (30%)', source: 'epmc-pharmacology' },
			{ text: 'No quote given.', source: 'utp' },
			{ text: 'Lá 15–30 cm.', quote: 'The leaves are lanceolate, 15-30 cm long', source: 'wikipedia-vi' }
		],
		BUNDLE
	);
	assert.equal(kept.length, 2, 'only evidence-backed bullets survive');
	assert.equal(dropped.quoteMissing, 1, 'fabricated quote rejected');
	assert.equal(dropped.numberMissing, 1, 'number absent from quote rejected');
	assert.equal(dropped.noQuote, 1, 'missing quote rejected');
	assert.equal(kept[0].source, 'wikipedia-en');
	assert.equal(kept[0].text, 'Cây thân thảo cao 0,6–2 m.');
	// Case/whitespace differences inside the quote are tolerated.
	assert.deepEqual(validateBullets([{ text: 'Rhizome.', quote: 'rhizome   RICH in zerumbone' }], BUNDLE).kept.length, 1);
}

// ── 2. Renderer contract ─────────────────────────────────────────────────────
{
	const md = renderSection('Công dụng', { paragraph: 'Dùng làm thuốc.', bullets: [{ text: 'Chữa đau bụng.', source: 'pfaf' }] }, ['https://pfaf.org/x']);
	assert.ok(md.startsWith('## Công dụng\n'), 'header line first');
	assert.ok(md.includes('- Chữa đau bụng. (Nguồn: Plants For A Future)'), 'bullet cites a readable source');
	assert.ok(md.includes('> Nguồn: [Plants For A Future](https://pfaf.org/x)'), 'source footer is a labeled human link');
	assert.equal(renderSection('Dược lý', { paragraph: '', bullets: [] }, []), '', 'empty section renders nothing');

	// Vietnamese typography: unit case, thousand separators, glued units.
	const units = renderSection('Sinh thái & phân bố', { paragraph: 'Nhiệt độ 20 - 28°c, mưa 1,000 - 2,000mm, độ cao 2,000 mét.', bullets: [] }, []);
	assert.ok(units.includes('28 °C'), '°c is upper-cased');
	assert.ok(units.includes('1.000 - 2.000 mm'), 'thousands take dots and units a space');
	assert.ok(units.includes('2.000 mét'), 'thousands separator fixed');

	// Round trip: every rendered header must parse back to the same string.
	for (const h of HEADERS) {
		const one = renderSection(h, { paragraph: 'x', bullets: [] }, []);
		assert.deepEqual(splitSections(`\n${one}\n`).map((s) => s.header), [h], `header "${h}" survives the template splitter`);
	}
}

// ── 3. Splice safety ─────────────────────────────────────────────────────────
{
	const body = '\n## Công dụng\n\nEditor text that must survive.\n\n## Mục lạ\n\nkeep me\n';
	const rendered = {
		'Công dụng': '## Công dụng\n\nGENERATED',
		'Dược lý': '## Dược lý\n\nGENERATED',
	};
	const dry = spliceSections(body, rendered);
	assert.deepEqual(dry.changed, ['Dược lý'], 'non-empty section is not replaced');
	assert.ok(dry.body.includes('Editor text that must survive.'), 'editor text preserved');
	assert.ok(dry.body.includes('## Mục lạ\n\nkeep me'), 'unknown header preserved');
	assert.ok(dry.body.indexOf('## Dược lý') > dry.body.indexOf('## Công dụng'), 'canonical order kept');
	assert.equal(dry.body.match(/^## Dược lý$/gm).length, 1, 'renderer header is not duplicated');

	const forced = spliceSections(body, rendered, { force: true });
	assert.ok(forced.body.includes('GENERATED'), 'force replaces');
	assert.ok(!forced.body.includes('Editor text that must survive.'), 'force is explicit about replacing');

	// Idempotent: splicing the same build twice changes nothing the second time.
	const once = spliceSections(body, rendered).body;
	assert.deepEqual(spliceSections(once, rendered).changed, [], 'second run is a no-op');

	// Crawler metadata is regenerable; authored prose is not.
	const meta = '**Họ:** Bambusoideae · **Chi:** *Bambusa*\n- Đồng Nai (2025) — 11.425, 107.430\n> Nguồn dữ liệu: OTT 352217 — crawl 2026-09-24';
	const prose = 'Bambusa affinis là một loài thực vật có hoa trong họ Hòa thảo.\n\n> Nguồn dữ liệu: OTT 352217 — crawl 2026-09-24';
	assert.equal(isCrawlerMetadata(meta), true, 'metadata block is replaceable');
	assert.equal(isCrawlerMetadata(prose), false, 'prose is not');
	assert.deepEqual(spliceSections(`\n## Hình thái\n\n${meta}\n`, { 'Hình thái': '## Hình thái\n\nGENERATED' }).changed, ['Hình thái']);
	assert.deepEqual(spliceSections(`\n## Hình thái\n\n${prose}\n`, { 'Hình thái': '## Hình thái\n\nGENERATED' }).changed, []);
}

// ── 4. Source link humanisation + footer extraction ──────────────────────────
{
	// API endpoints become human pages; unknown hosts pass through.
	assert.equal(
		humanUrl('https://en.wikipedia.org/w/api.php?action=query&format=json&titles=Bambusa%20vulgaris'),
		'https://en.wikipedia.org/wiki/Bambusa_vulgaris'
	);
	assert.equal(
		humanUrl('https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=%22X%22&format=json&resultType=core'),
		'https://europepmc.org/search?query=%22X%22'
	);
	assert.equal(
		humanUrl('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=nuccore&retmode=json&term=%22X%22'),
		'https://www.ncbi.nlm.nih.gov/nuccore/?term=%22X%22'
	);
	assert.equal(humanUrl('https://pfaf.org/user/Plant.aspx?LatinName=X'), 'https://pfaf.org/user/Plant.aspx?LatinName=X');
	assert.equal(labelForUrl('https://vi.wikipedia.org/w/api.php?titles=X'), 'Wikipedia (vi)');
	assert.equal(sourceLink('https://pfaf.org/x'), '[Plants For A Future](https://pfaf.org/x)');

	// extractSources lifts `> Nguồn:` blockquotes, keeps `> Nguồn dữ liệu:`.
	const footer = {
		type: 'blockquote',
		children: [
			{ type: 'text', value: 'Nguồn: ' },
			{ type: 'link', url: 'https://en.wikipedia.org/w/api.php?titles=X', children: [{ type: 'text', value: 'Wikipedia (en)' }] },
			{ type: 'text', value: ' — 2026-11-10' },
		],
	};
	const crawler = { type: 'blockquote', children: [{ type: 'text', value: 'Nguồn dữ liệu: OTT 1 — crawl 2026-09-24' }] };
	const root = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'text', value: 'prose' }] }, footer, crawler] };
	const { ast, sources, updated } = extractSources(root);
	assert.equal(sources.length, 1, 'one source lifted');
	assert.equal(sources[0].url, 'https://en.wikipedia.org/wiki/X', 'human url in extracted source');
	assert.equal(updated, '2026-11-10', 'footer date kept');
	assert.equal(ast.children.length, 2, 'footer removed, prose + crawler footer kept');
	assert.ok(JSON.stringify(ast.children).includes('Nguồn dữ liệu'), 'crawler footer untouched');
	assert.equal(extractSources(root).sources.length, 1, 'input AST not mutated');

	// Migration rewrites raw-URL footers, idempotent on new format.
	const raw = '> Nguồn: https://pfaf.org/x · https://en.wikipedia.org/w/api.php?titles=Y — 2026-11-10';
	const migrated = migrateFooterLine(raw);
	assert.equal(migrated, '> Nguồn: [Plants For A Future](https://pfaf.org/x) · [Wikipedia (en)](https://en.wikipedia.org/wiki/Y) — 2026-11-10');
	assert.equal(migrateFooterLine(migrated), null, 'migration is idempotent');
	assert.equal(migrateFooterLine('> Nguồn dữ liệu: OTT 1 — crawl 2026-09-24'), null, 'crawler footers untouched');
}

console.log('tests/sections.test.mjs — all assertions passed');
