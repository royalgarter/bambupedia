// Pure map core for /map: dataset parsing, province normalisation,
// build-time aggregation and the VN projection. Plain ESM with no I/O so the
// page (src/pages/map.astro), the island and tests/map.test.mjs share it.
//
// Sources of truth (README "Map data contract"):
//   - data/plantwiki/map/species_data.js → coordinates (Vietnam bbox only)
//   - species frontmatter (regions / climate) → world pins + view modes

const SLUG_RE = /[^a-z0-9]+/g;

/** Scientific name → content/species filename slug (Tina title-slug rules). */
export function slugify(name) {
	return String(name || '')
		.toLowerCase()
		.replace(SLUG_RE, '-')
		.replace(/^-+|-+$/g, '');
}

/**
 * Parse the plantwiki map dataset source (a `window.PLANTWIKI_SPECIES = [ … ]`
 * file). Returns { updated, records }; updated is the ISO stamp in the header
 * comment or null. Throws on unparseable content — callers catch.
 */
export function parseMapDataset(src) {
	const start = src.indexOf('[');
	const end = src.lastIndexOf(']');
	if (start === -1 || end === -1 || end < start) throw new Error('map dataset: no array found');
	const updated = (src.match(/Updated:\s*([0-9T:.-]+Z)/) || [])[1] || null;
	return { updated, records: JSON.parse(src.slice(start, end + 1)) };
}

// Province aliases observed in the dataset (mixed accent/case spellings).
const PROVINCE_ALIASES = {
	'binh duong': 'Bình Dương',
	'hoa binh': 'Hòa Bình',
	'lam dong': 'Lâm Đồng',
	'phu tho': 'Phú Thọ',
	'ninh thuan': 'Ninh Thuận',
	'hà nôi': 'Hà Nội',
	hanoicity: 'Hà Nội',
	'hồ chí minh city': 'Hồ Chí Minh',
	'ho chi minh city': 'Hồ Chí Minh',
	'thanh hoa': 'Thanh Hóa',
	'kien giang': 'Kiên Giang',
	'ha nam': 'Hà Nam',
	'ninh binh': 'Ninh Bình',
	'son la': 'Sơn La',
	'lang son': 'Lạng Sơn',
	'vinh phuc': 'Vĩnh Phúc',
	'lào cai prov.': 'Lào Cai',
};

const NO_PROVINCE = 'Chưa phân tỉnh';

/**
 * Normalise a raw `province` value. National/absent/junk values collapse into
 * the "Chưa phân tỉnh" bucket; known dirty spellings map to their accented
 * form; anything else passes through unchanged.
 */
export function normalizeProvince(raw) {
	const v = String(raw ?? '').trim();
	if (!v || v === 'Việt Nam' || /^\d+$/.test(v)) return NO_PROVINCE;
	return PROVINCE_ALIASES[v.toLowerCase()] || v;
}

export { NO_PROVINCE };

// Geographic limits of public/images/vietnam-map.svg (Wikimedia "Vietnam
// location map", equirectangular): N 24°, S 8°, W 101.8°, E 110.3° — the
// frame maps linearly to 0–100% of the rendered SVG box.
const VN_BBOX = { minLat: 8, maxLat: 24, minLng: 101.8, maxLng: 110.3 };

/**
 * Project WGS84 → container percentages for the Vietnam basemap.
 * The pins must sit inside a box with the SVG's aspect ratio (see Map.astro),
 * so % of that box = % of the image. Out-of-bbox input is clamped.
 * Returns { top, left } as numbers (percent).
 */
export function projectVn(lat, lng) {
	const la = Number(lat);
	const ln = Number(lng);
	const x = (ln - VN_BBOX.minLng) / (VN_BBOX.maxLng - VN_BBOX.minLng);
	const y = (la - VN_BBOX.minLat) / (VN_BBOX.maxLat - VN_BBOX.minLat);
	const clamp = (n) => Math.min(1, Math.max(0, n));
	return {
		top: +(100 - clamp(y) * 100).toFixed(2),
		left: +(clamp(x) * 100).toFixed(2),
	};
}

/**
 * Hand-tuned pin positions (%) on public/images/bamboo_world_map_*.jpg for
 * the world layer — the image is stylized (not equirectangular), so these are
 * visual anchors, not projections. Keys cover every CMS regions option plus
 * values observed in content.
 */
export const REGION_PINS = Object.freeze({
	'Việt Nam': { top: 52, left: 74 },
	'Đông Nam Á': { top: 58, left: 77 },
	'Trung Quốc': { top: 42, left: 72 },
	'Ấn Độ': { top: 50, left: 66 },
	'Châu Á': { top: 34, left: 76 },
	'Châu Phi': { top: 50, left: 52 },
	'Châu Mỹ': { top: 55, left: 27 },
	'Châu Đại Dương': { top: 72, left: 84 },
});

/** Regions missing a pin anchor are stats-only (excluded from the map). */
export function regionPin(region) {
	return REGION_PINS[region] || null;
}

/** Pin colour by species count (world layer) — Tailwind classes. */
export function densityColor(count) {
	if (count >= 100) return 'bg-emerald-600';
	if (count >= 10) return 'bg-emerald-500';
	return 'bg-emerald-400';
}

/** Pin size + colour together (world layer default view). */
export function densityClass(count) {
	const size = count >= 100 ? 'w-10 h-10' : count >= 10 ? 'w-7 h-7' : 'w-5 h-5';
	return `${size} ${densityColor(count)}`;
}

/** Point colour for the climate view mode. */
export function climateColor(climate) {
	if (climate === 'Nhiệt đới') return 'bg-emerald-500';
	if (climate === 'Cận nhiệt') return 'bg-amber-500';
	if (climate === 'Ôn đới') return 'bg-sky-500';
	return 'bg-stone-300';
}

const REGION_COLORS = {
	'Việt Nam': 'bg-emerald-600',
	'Đông Nam Á': 'bg-emerald-500',
	'Trung Quốc': 'bg-teal-600',
	'Ấn Độ': 'bg-cyan-600',
	'Châu Á': 'bg-lime-600',
	'Châu Phi': 'bg-amber-600',
	'Châu Mỹ': 'bg-orange-600',
	'Châu Đại Dương': 'bg-sky-600',
};

/** Point/pin colour for the origins view mode (fallback: neutral density). */
export function regionColor(region) {
	return REGION_COLORS[region] || 'bg-stone-400';
}

/** Count species per regions value (multi-region species count once each). */
export function aggregateByRegion(species) {
	const counts = new Map();
	for (const s of species || []) {
		for (const r of s?.regions || []) {
			if (r) counts.set(r, (counts.get(r) || 0) + 1);
		}
	}
	return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/** Count coordinate points per normalised province. */
export function aggregateByProvince(points) {
	const counts = new Map();
	for (const p of points || []) {
		const prov = normalizeProvince(p.province);
		counts.set(prov, (counts.get(prov) || 0) + 1);
	}
	return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/** Count species per climate value; coverage = species carrying the field. */
export function aggregateByClimate(species) {
	const counts = new Map();
	let covered = 0;
	for (const s of species || []) {
		const cl = s?.climate || [];
		if (cl.length) covered++;
		for (const v of cl) {
			if (v) counts.set(v, (counts.get(v) || 0) + 1);
		}
	}
	return {
		covered,
		total: (species || []).length,
		buckets: [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
	};
}

/**
 * Build the embeddable payload for /map from the dataset source text and the
 * CMS species list (listSpecies()). Points keep only what the island needs;
 * a point without a CMS match still renders (slug null → explorer fallback).
 */
export function buildMapData(datasetSrc, species) {
	const { updated, records } = parseMapDataset(datasetSrc);
	const bySlug = new Map();
	for (const s of species || []) {
		const slug = s?._sys?.filename;
		if (slug) bySlug.set(slug, s);
	}

	const points = [];
	for (const r of records) {
		if (!Array.isArray(r.coordinates) || r.coordinates.length < 2) continue;
		const [lat, lng] = r.coordinates;
		if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
		const slug =
			[slugify(r.scientific_name), `${slugify(r.scientific_name)}-`].find((c) => bySlug.has(c)) || null;
		const cms = slug ? bySlug.get(slug) : null;
		const { top, left } = projectVn(lat, lng);
		points.push({
			lat,
			lng,
			top,
			left,
			slug,
			name: cms?.name || r.scientific_name || '',
			province: normalizeProvince(r.province),
			regions: cms?.regions || [],
			climate: (cms?.climate || [])[0] || null,
		});
	}

	// Majority climate per region — drives the climate view on the world layer.
	const climateByRegion = new Map();
	for (const s of species || []) {
		const cl = (s?.climate || [])[0];
		if (!cl) continue;
		for (const r of s?.regions || []) {
			if (!r) continue;
			const m = climateByRegion.get(r) || new Map();
			m.set(cl, (m.get(cl) || 0) + 1);
			climateByRegion.set(r, m);
		}
	}
	const majorityClimate = (region) => {
		const m = climateByRegion.get(region);
		if (!m) return null;
		return [...m].sort((a, b) => b[1] - a[1])[0][0];
	};

	return {
		updated,
		recordCount: records.length,
		points,
		regionPins: aggregateByRegion(species)
			.map((r) => ({ ...r, climate: majorityClimate(r.name), ...(regionPin(r.name) || {}) }))
			.filter((r) => r.top !== undefined),
		climate: aggregateByClimate(species),
	};
}
