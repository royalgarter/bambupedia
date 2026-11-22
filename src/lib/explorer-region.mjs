export function regionOptions(species) {
	const regions = new Set();
	for (const item of species || []) {
		for (const region of item?.regions || []) {
			if (typeof region === 'string' && region.trim()) regions.add(region);
		}
	}
	return [...regions].sort((a, b) => a.localeCompare(b, 'vi'));
}

export function matchesRegion(species, region) {
	return !region || (species?.regions || []).includes(region);
}
