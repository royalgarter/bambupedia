// Pure helpers for the industry hub (/industry), sector pages and tests.
// No I/O, no framework — node and the browser both import this file directly.

export const SECTOR_SLUGS = ['construction', 'food', 'fiber', 'energy', 'craft', 'landscape'];

const hasTag = (item, tag) => Array.isArray(item?.sectorSlugs) && item.sectorSlugs.includes(tag);

/** Bucket items by their sectorSlugs; every sector key is always present. */
export function groupBySector(items) {
	const groups = Object.fromEntries(SECTOR_SLUGS.map((slug) => [slug, []]));
	for (const item of items || []) {
		for (const slug of SECTOR_SLUGS) {
			if (hasTag(item, slug)) groups[slug].push(item);
		}
	}
	return groups;
}

/**
 * Species suggestions for the hub's "gợi ý loài the nhu cầu" widget.
 * needs: { purpose?, climate?, habit?, size? } — purpose is an application
 * tag; the other three match species frontmatter values verbatim
 * ('Nhiệt đới', 'Bụi', 'Khổng lồ'…). Criteria combine with AND.
 * Species without applicationTags are never returned; no criteria → [].
 */
export function pickSpeciesForNeeds(needs, species) {
	const { purpose, climate, habit, size } = needs || {};
	if (!purpose && !climate && !habit && !size) return [];
	if (purpose && !SECTOR_SLUGS.includes(purpose)) return [];

	return (species || []).filter((s) => {
		const tags = s?.applicationTags;
		if (!Array.isArray(tags) || tags.length === 0) return false;
		if (purpose && !tags.includes(purpose)) return false;
		if (climate && !(s.climate || []).includes(climate)) return false;
		if (habit && !(s.growthHabit || []).includes(habit)) return false;
		if (size && !(s.size || []).includes(size)) return false;
		return true;
	});
}

const toNum = (v) => {
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
};
const clamp = (n, min, max) => Math.min(Math.max(n, min), max);

/**
 * Illustrative ROI estimate — UI must label the result as an estimate.
 * areaHa (ha), yieldPerHa (t/ha/năm), pricePerTon (đ/t), capex & opexAnnual
 * (đ), lossPct (hao hụt %, clamped 0–100).
 * paybackYears is null when the annual profit does not cover CAPEX.
 */
export function calcRoi({ areaHa, yieldPerHa, pricePerTon, capex, opexAnnual, lossPct } = {}) {
	const area = toNum(areaHa);
	const yieldPer = toNum(yieldPerHa);
	const price = toNum(pricePerTon);
	const capexNum = toNum(capex);
	const opex = toNum(opexAnnual);
	const loss = clamp(toNum(lossPct), 0, 100);

	const grossYieldTon = area * yieldPer;
	const netYieldTon = grossYieldTon * (1 - loss / 100);
	const revenue = netYieldTon * price;
	const annualProfit = revenue - opex;
	const paybackYears = annualProfit > 0 ? capexNum / annualProfit : null;

	return { grossYieldTon, netYieldTon, revenue, annualProfit, paybackYears };
}

/**
 * Resolve a sector's cross-references. `slug` is the sector filename;
 * `refs` holds the loaded collections plus the sector's featuredSpecies
 * (display order). Featured species must still carry the tag —
 * applicationTags is the source of truth (README industry contract).
 * Species list = tagged featured first, then every other tagged species,
 * deduplicated.
 */
export function resolveRefs(slug, { featuredSpecies, products, organizations, projects, reports, species } = {}) {
	const byTag = (list) => (list || []).filter((item) => hasTag(item, slug));
	const isMember = (doc) =>
		doc?._sys?.filename &&
		Array.isArray(doc.applicationTags) &&
		doc.applicationTags.includes(slug);

	const speciesOut = [];
	const seen = new Set();
	for (const s of featuredSpecies || []) {
		const doc = (species || []).find((d) => d?._sys?.filename === s);
		if (doc && isMember(doc) && !seen.has(s)) {
			seen.add(s);
			speciesOut.push(doc);
		}
	}
	for (const doc of species || []) {
		const key = doc?._sys?.filename;
		if (!key || seen.has(key)) continue;
		if (isMember(doc)) {
			seen.add(key);
			speciesOut.push(doc);
		}
	}

	return {
		products: byTag(products),
		organizations: byTag(organizations),
		projects: byTag(projects),
		reports: byTag(reports),
		species: speciesOut,
	};
}
