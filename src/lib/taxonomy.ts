/**
 * Bamboo taxonomy loader for /taxonomy — thin wrapper around the pure
 * builder in taxonomy-map.mjs (shared with scripts/verify-taxonomy.mjs).
 * Resolves the CMS arrays through the data layer, then builds the tree.
 */
import { listSpecies, listTaxa } from './data';
import { buildBambooTaxonomy, GENUS_TRIBE, normalizeRank, RANKS, isBambooSpecies } from './taxonomy-map.mjs';

export type TaxonRank = 'family' | 'subfamily' | 'tribe' | 'subtribe' | 'genus';

export interface TaxonomySpecies {
	slug: string;
	name: string;
	latin: string | null;
	commonNameVi: string | null;
	verified: boolean | null;
}

export interface TaxonNode {
	name: string;
	rank: TaxonRank;
	descriptionVi: string | null;
	order: number | null;
	children: TaxonNode[];
	species: TaxonomySpecies[];
	speciesCount: number;
	genusCount: number;
	virtual?: boolean;
}

export interface BambooTaxonomy {
	root: TaxonNode;
	stats: {
		species: number;
		placed: number;
		genera: number;
		tribes: number;
		subtribes: number;
	};
	unplaced: string[];
	virtualGenera: string[];
}

export { GENUS_TRIBE, normalizeRank, RANKS, isBambooSpecies };

export async function loadBambooTaxonomy(): Promise<BambooTaxonomy> {
	const [taxa, species] = await Promise.all([listTaxa(), listSpecies()]);
	return buildBambooTaxonomy(taxa, species) as BambooTaxonomy;
}
