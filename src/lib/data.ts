/**
 * Per-collection data loaders.
 *
 * Uses the generated *database* client, which resolves GraphQL against the
 * local Tina data layer (levelDB index + filesystem) directly — no HTTP hop.
 * This works at build time (astro build) and at runtime (server.mjs), and
 * reflects admin edits because the backend updates the index on save.
 *
 * Results are piped through `requestWithMetadata()` so the editor overlay
 * flows in when a page renders inside the admin iframe.
 */
import { requestWithMetadata } from '@tinacms/astro/data';
import databaseClient from '../../tina/__generated__/databaseClient';

const client = databaseClient as any;

// -- Generated types -----------------------------------------------------------
export type CmsGlobal = {
  siteTitle?: string | null;
  siteSubtitle?: string | null;
  brandGlyph?: string | null;
  hero?: {
    eyebrow?: string | null;
    heading?: string | null;
    subheading?: string | null;
    searchPlaceholder?: string | null;
  } | null;
  chips?: { icon?: string | null; label?: string | null; filterValue?: string | null }[] | null;
  topics?: {
    title?: string | null;
    subtitle?: string | null;
    glyph?: string | null;
    photoTone?: string | null;
    filterValue?: string | null;
  }[] | null;
  statsNote?: string | null;
  stats?: { value?: string | null; label?: string | null }[] | null;
  nav?: { label?: string | null; icon?: string | null; href?: string | null }[] | null;
};

export type CmsSpecies = {
  name?: string | null;
  latin?: string | null;
  commonNameVi?: string | null;
  commonNameEn?: string | null;
  verified?: boolean | null;
  photoTone?: string | null;
  family?: string | null;
  subfamily?: string | null;
  tribe?: string | null;
  genus?: string | null;
  speciesEpithet?: string | null;
  author?: string | null;
  nameStatus?: string | null;
  synonyms?: string[] | null;
  height?: string | null;
  diameter?: string | null;
  size?: string[] | null;
  growthHabit?: string[] | null;
  culmColor?: string[] | null;
  climate?: string[] | null;
  regions?: string[] | null;
  body?: any;
  identification?: { label?: string | null; glyph?: string | null; photoTone?: string | null }[] | null;
  useCards?: { icon?: string | null; title?: string | null; subtitle?: string | null }[] | null;
  // Sector ↔ species link keys (README "Industry data contract").
  applicationTags?: string[] | null;
  distributionPins?: { pinClass?: string | null }[] | null;
  relatedSpeciesNames?: string[] | null;
  contributorCount?: number | null;
  observationCount?: number | null;
  verifiedCount?: number | null;
  seoDescription?: string | null;
  _sys?: { filename?: string | null } | null;
};

export type CmsTaxon = {
  name?: string | null;
  rank?: string | null;
  order?: number | null;
  descriptionVi?: string | null;
  parent?: { name?: string | null } | null;
  childrenSummary?: string | null;
  _sys?: { filename?: string | null } | null;
};

// -- Global ------------------------------------------------------------------
export const getConfig = () =>
  requestWithMetadata(client.queries.global({ relativePath: 'index.json' }));

// -- Species -------------------------------------------------------------------
export const getSpecies = (slug: string) =>
  requestWithMetadata(client.queries.species({ relativePath: `${slug}.mdx` }));

export async function listSpecies() {
  // Tina's data layer defaults to a 50-document page when `first` is omitted.
  // Pass -1 to fetch every species — needed now that the site has 450+.
  const result = await client.queries.speciesConnection({ sort: 'name', first: -1 });
  return ((result as any).data.speciesConnection.edges ?? [])
    .flatMap((edge: any) => (edge?.node ? [edge.node] : []));
}

// -- Taxa -----------------------------------------------------------------------
export async function listTaxa() {
  // Same 50-document default as species — pass -1 so the taxonomy tree never
  // silently truncates once content/taxa grows past 50 nodes.
  const result = await client.queries.taxaConnection({ sort: 'name', first: -1 });
  return ((result as any).data.taxaConnection.edges ?? [])
    .flatMap((edge: any) => (edge?.node ? [edge.node] : []));
}

// -- Gallery ----------------------------------------------------------------------
export async function listGallery() {
  const result = await client.queries.galleryItemConnection();
  return ((result as any).data.galleryItemConnection.edges ?? [])
    .flatMap((edge: any) => (edge?.node ? [edge.node] : []));
}

// -- Community ----------------------------------------------------------------------
export async function listCommunityNotes() {
  const result = await client.queries.communityNoteConnection();
  return ((result as any).data.communityNoteConnection.edges ?? [])
    .flatMap((edge: any) => (edge?.node ? [edge.node] : []));
}

// -- Industry hub (/industry) --------------------------------------------------
export type CmsIndustrySector = {
  title?: string | null;
  iconKey?: string | null;
  subtitle?: string | null;
  summary?: string | null;
  imageUrl?: string | null;
  seoDescription?: string | null;
  processSteps?: { title?: string | null; body?: string | null }[] | null;
  marketStats?: { label?: string | null; value?: string | null; note?: string | null }[] | null;
  standards?: string[] | null;
  featuredSpecies?: string[] | null;
  sources?: { label?: string | null; url?: string | null }[] | null;
  _sys?: { filename?: string | null } | null;
};

export type CmsIndustryProduct = {
  name?: string | null;
  sectorSlugs?: string[] | null;
  form?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  regions?: string[] | null;
  standards?: string[] | null;
  externalUrl?: string | null;
  _sys?: { filename?: string | null } | null;
};

export type CmsIndustryOrganization = {
  name?: string | null;
  type?: string | null;
  sectorSlugs?: string[] | null;
  country?: string | null;
  website?: string | null;
  summary?: string | null;
  verified?: boolean | null;
  _sys?: { filename?: string | null } | null;
};

export type CmsIndustryProject = {
  title?: string | null;
  sectorSlugs?: string[] | null;
  type?: string | null;
  location?: string | null;
  status?: string | null;
  year?: number | null;
  capacity?: string | null;
  investmentUsd?: number | null;
  summary?: string | null;
  sourceUrl?: string | null;
  _sys?: { filename?: string | null } | null;
};

export type CmsIndustryReport = {
  title?: string | null;
  sectorSlugs?: string[] | null;
  category?: string | null;
  publishedAt?: string | null;
  summary?: string | null;
  keyFindings?: string[] | null;
  sourceUrl?: string | null;
  _sys?: { filename?: string | null } | null;
};

// Every connection passes `first: -1` — Tina defaults to 50 documents.
async function listAll(query: (args: any) => any, key: string) {
  const result = await query({ first: -1 });
  return ((result as any).data[key].edges ?? []).flatMap((edge: any) =>
    edge?.node ? [edge.node] : [],
  );
}

export const listIndustrySectors = () =>
  listAll((a) => client.queries.industrySectorConnection(a), 'industrySectorConnection');
export const listIndustryProducts = () =>
  listAll((a) => client.queries.industryProductConnection(a), 'industryProductConnection');
export const listIndustryOrganizations = () =>
  listAll((a) => client.queries.industryOrganizationConnection(a), 'industryOrganizationConnection');
export const listIndustryProjects = () =>
  listAll((a) => client.queries.industryProjectConnection(a), 'industryProjectConnection');
export const listIndustryReports = () =>
  listAll((a) => client.queries.industryReportConnection(a), 'industryReportConnection');

export const fetchIndustrySectors = () => listIndustrySectors();
export const fetchIndustryProducts = () => listIndustryProducts();
export const fetchIndustryOrganizations = () => listIndustryOrganizations();
export const fetchIndustryProjects = () => listIndustryProjects();
export const fetchIndustryReports = () => listIndustryReports();

/** @deprecated economySector was renamed industrySector; use listIndustrySectors. */
export const fetchEconomy = async () => await listIndustrySectors();

// Convenience aliases matching the old Next.js fetcher names
export const fetchGlobal = async () => (await getConfig() as any).data.global;
export const fetchSpeciesList = async () => await listSpecies();
export const fetchTaxa = async () => await listTaxa();
export const fetchGallery = async () => await listGallery();
export const fetchCommunity = async () => await listCommunityNotes();

export async function fetchSpeciesDetail(slug: string) {
  const res = await getSpecies(slug);
  return (res as any).data.species;
}
