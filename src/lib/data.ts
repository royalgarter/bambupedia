/**
 * Per-collection data loaders over Astro content collections
 * (src/content.config.ts reads content/ directly — no CMS server).
 *
 * Every record keeps the `_sys.filename` shape the pages already use for
 * slugs. Lists return every file (no pagination).
 */
import { getCollection, getEntry, render, type CollectionKey } from 'astro:content';

const withSys = (entry: { id: string; data: any }) => ({ ...entry.data, _sys: { filename: entry.id } });

async function listAll(name: CollectionKey, sortKey?: string) {
	const rows = (await getCollection(name)).map(withSys);
	if (!sortKey) return rows;
	return rows.sort((a: any, b: any) => String(a[sortKey] ?? '').localeCompare(String(b[sortKey] ?? '')));
}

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
  floweringMonths?: number[] | null;
  imageCredit?: string | null;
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
  parent?: string | null;
  childrenSummary?: string | null;
  _sys?: { filename?: string | null } | null;
};

// -- Global ------------------------------------------------------------------
export async function fetchGlobal() {
	const entry = await getEntry('global', 'index');
	return entry ? withSys(entry) : null;
}

// -- Species -------------------------------------------------------------------
export const listSpecies = () => listAll('species', 'name');

/** Species record plus its rendered MDX body (`Content`), body `headings` (TOC) and lifted sources. */
export async function fetchSpeciesDetail(slug: string) {
	const entry = await getEntry('species', slug);
	if (!entry) return null;
	const { Content, headings, remarkPluginFrontmatter } = await render(entry);
	return { ...withSys(entry), Content, headings, sourceList: remarkPluginFrontmatter.sourceList ?? { sources: [], updated: null } };
}

// -- Taxa / gallery / community ---------------------------------------------------
export const listTaxa = () => listAll('taxa', 'name');
export const listGallery = () => listAll('gallery');
export const listCommunityNotes = () => listAll('community');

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

export const listIndustrySectors = () => listAll('industrySectors');
export const listIndustryProducts = () => listAll('industryProducts');
export const listIndustryOrganizations = () => listAll('industryOrganizations');
export const listIndustryProjects = () => listAll('industryProjects');
export const listIndustryReports = () => listAll('industryReports');

export const fetchIndustrySectors = () => listIndustrySectors();
export const fetchIndustryProducts = () => listIndustryProducts();
export const fetchIndustryOrganizations = () => listIndustryOrganizations();
export const fetchIndustryProjects = () => listIndustryProjects();
export const fetchIndustryReports = () => listIndustryReports();

/** @deprecated economySector was renamed industrySector; use listIndustrySectors. */
export const fetchEconomy = async () => await listIndustrySectors();

// Convenience aliases matching the old Next.js fetcher names
export const fetchSpeciesList = async () => await listSpecies();
export const fetchTaxa = async () => await listTaxa();
export const fetchGallery = async () => await listGallery();
export const fetchCommunity = async () => await listCommunityNotes();
