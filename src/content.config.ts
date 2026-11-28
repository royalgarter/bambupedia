import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

// Keep ids identical to file names: every page slug and cross-reference
// (`sectorSlugs`, `featuredSpecies`, taxa `parent`) is a file name.
const fromFolder = (folder: string, ext: 'mdx' | 'json') =>
	defineCollection({
		loader: glob({
			pattern: `*.${ext}`,
			base: `./content/${folder}`,
			generateId: ({ entry }) => entry.replace(/\.(mdx|json)$/, ''),
		}),
	});

export const collections = {
	species: fromFolder('species', 'mdx'),
	taxa: fromFolder('taxa', 'json'),
	gallery: fromFolder('gallery', 'json'),
	community: fromFolder('community', 'json'),
	global: fromFolder('global', 'json'),
	industrySectors: fromFolder('industry/sectors', 'json'),
	industryProducts: fromFolder('industry/products', 'json'),
	industryOrganizations: fromFolder('industry/organizations', 'json'),
	industryProjects: fromFolder('industry/projects', 'json'),
	industryReports: fromFolder('industry/reports', 'json'),
};
