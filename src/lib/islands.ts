/**
 * Island registry — maps URL slugs under `/tina-island/...` to a fetcher +
 * component so the visual-editing bridge can refresh editable regions.
 * (Ported from the tina-astro-starter pattern.)
 */
import type { IslandRegistry } from '@tinacms/astro/experimental';
import { getConfig, getSpecies } from './data';

// Components re-exported for the registry (kept minimal: the global shell is
// the primary editable region; species bodies can be added per-page).
import Layout from '../layouts/Layout.astro';

export const islands: IslandRegistry = {
  global: {
    fetch: () => getConfig(),
    component: Layout,
    wrapper: { tag: 'div' },
    propsFromData: (data: any) => ({
      global: data?.data?.global ?? {},
      activePath: '/',
    }),
  },
  species: {
    fetch: (_request: Request, params: URLSearchParams) =>
      getSpecies(params.get('slug') ?? ''),
    component: Layout,
    wrapper: { tag: 'div' },
    propsFromData: (_data: any) => ({ global: {} }),
  },
};

export default islands;
