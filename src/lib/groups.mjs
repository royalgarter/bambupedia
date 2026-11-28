/**
 * Plant groups the wiki is organised by. A species belongs to the group whose
 * `family` matches its frontmatter `family` (README "Group contract").
 */
export const GROUPS = Object.freeze([
	{ key: 'tre', label: 'Tre', family: 'Poaceae', root: 'Bambusoideae' },
	{ key: 'gung', label: 'Gừng', family: 'Zingiberaceae', root: 'Zingiberaceae' },
]);

/** @param {{ family?: string|null, subfamily?: string|null }} species */
export function groupOf(species) {
	if (species.subfamily === 'Bambusoideae') return GROUPS[0];
	return GROUPS.find((g) => g.family === species.family) ?? null;
}

/** Slug for a genus page: `/genus/<slug>`. */
export const genusSlug = (genus) => String(genus || '').trim().toLowerCase();

/**
 * Compact search index row per species (consumed by the nav search box).
 * @param {Array<any>} species
 */
export function buildSearchIndex(species) {
	return species.map((s) => ({
		s: s._sys?.filename,
		n: s.name || s.latin || '',
		l: s.latin || '',
		v: s.commonNameVi || '',
		e: s.commonNameEn || '',
		g: s.genus || '',
		k: groupOf(s)?.key ?? '',
	}));
}

/**
 * Genus index derived from species frontmatter, sorted by name.
 * @param {Array<any>} species
 * @returns {Array<{ name: string, slug: string, group: typeof GROUPS[number] | null, species: any[] }>}
 */
export function buildGenera(species) {
	const byGenus = new Map();
	for (const s of species) {
		const name = String(s.genus || '').trim();
		if (!name) continue;
		if (!byGenus.has(name)) byGenus.set(name, { name, slug: genusSlug(name), group: groupOf(s), species: [] });
		byGenus.get(name).species.push(s);
	}
	return [...byGenus.values()]
		.map((g) => ({ ...g, species: g.species.sort((a, b) => String(a.name).localeCompare(String(b.name))) }))
		.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Display title for lists: vernacular first, scientific name as subtitle
 * (suppressed when identical). `name` holds the full binomial; `latin` may be
 * abbreviated ("B. vulgaris").
 * @param {{ name?: string|null, latin?: string|null, commonNameVi?: string|null }} s
 */
export function displayName(s) {
	const scientific = s.name || s.latin || '';
	const title = s.commonNameVi || scientific;
	return { title, scientific: scientific === title ? '' : scientific };
}
