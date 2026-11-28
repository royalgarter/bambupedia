/**
 * Pure bamboo-taxonomy core: the hand-checked genus → tribe/subtribe map plus
 * the tree builder. Plain ESM so both the site (`src/lib/taxonomy.ts`) and the
 * gate script (`scripts/verify-taxonomy.mjs`) share one implementation.
 *
 * Inputs are plain objects shaped like the CMS nodes (`taxa` from
 * `listTaxa()`, `species` from `listSpecies()`), so the builder never touches
 * the data layer — callers decide where the arrays come from.
 */

/** Allowed ranks, lowercase — matches public/admin/config.yml options. */
export const RANKS = Object.freeze(['family', 'subfamily', 'tribe', 'subtribe', 'genus']);

/**
 * Hand-checked placement for every bamboo genus in content/species.
 * Used as fallback when a species' genus has no content/taxa node, and as the
 * expected answer in verify-taxonomy.
 * @type {Readonly<Record<string, { tribe: string, subtribe: string }>>}
 */
export const GENUS_TRIBE = Object.freeze({
	Bambusa: { tribe: 'Bambuseae', subtribe: 'Bambusinae' },
	Dendrocalamus: { tribe: 'Bambuseae', subtribe: 'Bambusinae' },
	Gigantochloa: { tribe: 'Bambuseae', subtribe: 'Bambusinae' },
	Guadua: { tribe: 'Bambuseae', subtribe: 'Guaduinae' },
	Valiha: { tribe: 'Bambuseae', subtribe: 'Hickeliinae' },
	Sokinochloa: { tribe: 'Bambuseae', subtribe: 'Hickeliinae' },
	Perrierbambus: { tribe: 'Bambuseae', subtribe: 'Hickeliinae' },
	Sirochloa: { tribe: 'Bambuseae', subtribe: 'Hickeliinae' },
	Phyllostachys: { tribe: 'Arundinarieae', subtribe: 'Phyllostachyinae' },
	Pseudosasa: { tribe: 'Arundinarieae', subtribe: 'Arundinariinae' },
	Chimonobambusa: { tribe: 'Arundinarieae', subtribe: 'Arundinariinae' },
});

/** @param {string | null | undefined} rank @returns {string | null} */
export function normalizeRank(rank) {
	const r = (rank || '').trim().toLowerCase();
	return RANKS.includes(r) ? r : null;
}

/**
 * Parent name from either shape: raw JSON stores the file path
 * ("content/taxa/bambusinae.json"), the CMS reference resolves to { name }.
 * @param {{ name?: string|null } | string | null | undefined} parent
 * @returns {string | null}
 */
export function parentName(parent) {
	if (!parent) return null;
	if (typeof parent === 'string') return parent.replace(/^.*\//, '').replace(/\.json$/, '').trim() || null;
	return (parent.name || '').trim() || null;
}

/** A species belongs to the bamboo scope when it is Poaceae/Bambusoideae. */
export function isBambooSpecies(species) {
	return (
		species.family === 'Poaceae' ||
		species.family === 'Bambusoideae' ||
		species.subfamily === 'Bambusoideae'
	);
}

/**
 * Build the Bambusoideae subtree with per-node species/genus counts.
 *
 * @param {Array<{ name?: string|null, rank?: string|null, order?: number|null,
 *   descriptionVi?: string|null, parent?: { name?: string|null } | string | null }>} taxa
 * @param {Array<{ name?: string|null, latin?: string|null, commonNameVi?: string|null,
 *   verified?: boolean|null, family?: string|null, subfamily?: string|null,
 *   genus?: string|null, _sys?: { filename?: string|null }|null }>} species
 * @returns {{
 *   root: any,
 *   stats: { species: number, placed: number, genera: number, tribes: number, subtribes: number },
 *   unplaced: string[],
 *   virtualGenera: string[],
 * }}
 */
export function buildBambooTaxonomy(taxa, species) {
	// Keys are lowercased: file basenames are lowercase ("bambusinae") while
	// display names are Title-case ("Bambusinae").
	/** @type {Map<string, any>} */
	const nodes = new Map();
	for (const t of taxa) {
		const name = (t.name || '').trim();
		const rank = normalizeRank(t.rank);
		if (!name || !rank) continue;
		const key = name.toLowerCase();
		if (nodes.has(key)) continue;
		nodes.set(key, {
			name,
			rank,
			descriptionVi: t.descriptionVi || null,
			order: typeof t.order === 'number' ? t.order : null,
			children: [],
			species: [],
			speciesCount: 0,
			genusCount: 0,
		});
	}

	for (const t of taxa) {
		const node = nodes.get((t.name || '').trim().toLowerCase());
		const parentKey = (parentName(t.parent) || '').toLowerCase();
		const parent = nodes.get(parentKey);
		if (node && parent && node !== parent) parent.children.push(node);
	}

	const root = nodes.get('bambusoideae');
	if (!root) throw new Error('content/taxa: node "Bambusoideae" missing');

	// Reachable set — anything outside (e.g. Zingiberaceae) stays off-page.
	/** @type {Set<any>} */
	const reachable = new Set();
	(function walk(n) {
		reachable.add(n);
		n.children.forEach(walk);
	})(root);

	const bamboo = species.filter(isBambooSpecies);
	const unplaced = [];
	const virtualGenera = [];

	for (const s of bamboo) {
		const genus = (s.genus || '').trim();
		const genusKey = genus.toLowerCase();
		let node = genus ? nodes.get(genusKey) : undefined;
		if ((!node || !reachable.has(node)) && genus && GENUS_TRIBE[genus]) {
			const subtribe = nodes.get(GENUS_TRIBE[genus].subtribe.toLowerCase());
			if (subtribe && reachable.has(subtribe)) {
				node = {
					name: genus,
					rank: 'genus',
					descriptionVi: null,
					order: null,
					children: [],
					species: [],
					speciesCount: 0,
					genusCount: 0,
					virtual: true,
				};
				nodes.set(genusKey, node);
				subtribe.children.push(node);
				reachable.add(node);
				virtualGenera.push(genus);
			}
		}
		if (!node || node.rank !== 'genus' || !reachable.has(node)) {
			unplaced.push(genus || '(thiếu chi)');
			continue;
		}
		node.species.push({
			slug: s._sys?.filename || '',
			name: s.name || '',
			latin: s.latin || null,
			commonNameVi: s.commonNameVi || null,
			verified: s.verified ?? null,
		});
	}

	const byOrderName = (a, b) =>
		(a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
		a.name.localeCompare(b.name);

	let tribes = 0;
	let subtribes = 0;
	(function finalize(n) {
		n.species.sort((a, b) => a.name.localeCompare(b.name));
		n.children.sort(byOrderName);
		n.speciesCount = n.species.length;
		n.genusCount = n.rank === 'genus' ? 1 : 0;
		for (const c of n.children) {
			finalize(c);
			n.speciesCount += c.speciesCount;
			n.genusCount += c.genusCount;
		}
		if (n.rank === 'tribe') tribes += 1;
		if (n.rank === 'subtribe') subtribes += 1;
	})(root);

	return {
		root,
		stats: {
			species: bamboo.length,
			placed: root.speciesCount,
			genera: root.genusCount,
			tribes,
			subtribes,
		},
		unplaced,
		virtualGenera,
	};
}
