export interface RegionSpecies {
	regions?: string[] | null;
}

export function regionOptions(species: RegionSpecies[]): string[];
export function matchesRegion(species: RegionSpecies, region: string): boolean;
