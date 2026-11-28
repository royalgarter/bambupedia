import { listSpecies } from '../lib/data';
import { buildSearchIndex } from '../lib/groups.mjs';

export async function GET() {
	return new Response(JSON.stringify(buildSearchIndex(await listSpecies())), {
		headers: { 'Content-Type': 'application/json' },
	});
}
