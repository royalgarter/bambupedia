import { defineSchema, defineConfig, LocalAuthProvider } from 'tinacms'
import { UsernamePasswordAuthJSProvider, TinaUserCollection } from 'tinacms-authjs/dist/tinacms'

// ---------------------------------------------------------------------------
// Bambupedia — Tina CMS schema (Astro edition)
// Same content model as the Next.js build (bamboo-encyclopedia), ported to
// the tina-astro-starter layout: tina/config.ts + tina/__generated__ client.
// Self-hosted backend: server/tina-backend.mjs (mounted by server.mjs at /api/tina)
// ---------------------------------------------------------------------------

const isLocal = process.env.TINA_PUBLIC_IS_LOCAL === 'true'

const speciesFilterOptions = {
  size: ['Nhỏ', 'Vừa', 'Lớn', 'Khổng lồ'],
  growthHabit: ['Bụi', 'Tản'],
  culmColor: ['Xanh', 'Vàng', 'Đen', 'Sọc'],
  uses: ['Măng', 'Vật liệu', 'Cảnh quan', 'Thủ công', 'Biochar'],
  climate: ['Nhiệt đới', 'Cận nhiệt', 'Ôn đới'],
  regions: ['Việt Nam', 'Đông Nam Á', 'Trung Quốc', 'Ấn Độ', 'Châu Mỹ'],
}

// Sector ↔ species link keys (README "Industry data contract").
const applicationTagOptions = ['construction', 'food', 'fiber', 'energy', 'craft', 'landscape']

const optionList = (name: string, options: string[], label: string) => [
  {
    name,
    label,
    type: 'string' as const,
    list: true,
    options,
  },
]

const speciesSchema = {
  label: 'Species',
  name: 'species',
  path: 'content/species',
  format: 'mdx' as const,
  ui: {
    defaultItem: () => ({ verified: false, photoTone: 'green' }),
  },
  fields: [
    { name: 'name', label: 'Species name', type: 'string' as const, isTitle: true, required: true },
    { name: 'latin', label: 'Latin / abbreviated name', type: 'string' as const },
    { name: 'commonNameVi', label: 'Common name (VI)', type: 'string' as const },
    { name: 'commonNameEn', label: 'Common name (EN)', type: 'string' as const },
    { name: 'verified', label: 'Verified', type: 'boolean' as const },
    {
      name: 'photoTone',
      label: 'Photo tone',
      type: 'string' as const,
      options: ['green', 'yellow', 'dark'],
    },
    // Hotlinked primary image (GBIF/iNaturalist/etc.) — populated by the
    // plantwiki crawler. Falls back to the 🎋 placeholder when absent.
    { name: 'imageUrl', label: 'Image URL (hotlinked)', type: 'string' as const },

    // --- taxonomy -----------------------------------------------------------
    { name: 'family', label: 'Family', type: 'string' as const },
    { name: 'subfamily', label: 'Subfamily', type: 'string' as const },
    { name: 'tribe', label: 'Tribe', type: 'string' as const },
    { name: 'genus', label: 'Genus', type: 'string' as const },
    { name: 'speciesEpithet', label: 'Species epithet', type: 'string' as const },
    { name: 'author', label: 'Author', type: 'string' as const },
    {
      name: 'nameStatus',
      label: 'Name status',
      type: 'string' as const,
      options: ['Accepted', 'Synonym', 'Doubtful'],
    },
    { name: 'synonyms', label: 'Synonyms', type: 'string' as const, list: true },

    // --- quick facts ----------------------------------------------------------
    { name: 'height', label: 'Height', type: 'string' as const },
    { name: 'diameter', label: 'Culm diameter', type: 'string' as const },
    ...optionList('size', speciesFilterOptions.size, 'Size'),
    ...optionList('growthHabit', speciesFilterOptions.growthHabit, 'Growth habit'),
    ...optionList('culmColor', speciesFilterOptions.culmColor, 'Culm color'),
    ...optionList('climate', speciesFilterOptions.climate, 'Climate'),
    ...optionList('regions', speciesFilterOptions.regions, 'Regions'),

    // --- uses cards -----------------------------------------------------------
    {
      name: 'useCards',
      label: 'Use cards',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: `${item?.icon ?? '🌿'} ${item?.title ?? 'Use'}` }) },
      fields: [
        { name: 'icon', label: 'Icon (emoji)', type: 'string' as const },
        { name: 'title', label: 'Title', type: 'string' as const },
        { name: 'subtitle', label: 'Subtitle', type: 'string' as const },
      ],
    },

    // --- industry application tags --------------------------------------------
    // Source of truth for the sector ↔ species link on /industry (README
    // "Industry data contract"); useCards stays display-only.
    ...optionList('applicationTags', applicationTagOptions, 'Application tags'),

    // --- profile (MDX body) ----------------------------------------------------
    {
      name: 'body',
      label: 'Profile',
      type: 'rich-text' as const,
      isBody: true,
    },

    // --- identification gallery -------------------------------------------------
    {
      name: 'identification',
      label: 'ID quick cards',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: item?.label ?? 'Card' }) },
      fields: [
        { name: 'label', label: 'Label', type: 'string' as const },
        { name: 'glyph', label: 'Glyph (emoji)', type: 'string' as const },
        {
          name: 'photoTone',
          label: 'Photo tone',
          type: 'string' as const,
          options: ['green', 'yellow', 'dark'],
        },
      ],
    },

    // --- distribution ------------------------------------------------------------
    {
      name: 'distributionPins',
      label: 'Distribution pins',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: item?.pinClass ?? 'pin' }) },
      fields: [
        {
          name: 'pinClass',
          label: 'Pin class',
          type: 'string' as const,
          options: ['pin--a', 'pin--b', 'pin--c', 'pin--d', 'pin--e', 'pin--f'],
        },
      ],
    },

    { name: 'relatedSpeciesNames', label: 'Related species (names)', type: 'string' as const, list: true },
    { name: 'contributorCount', label: 'Contributors', type: 'number' as const },
    { name: 'observationCount', label: 'Observations', type: 'number' as const },
    { name: 'verifiedCount', label: 'Verified records', type: 'number' as const },
    { name: 'seoDescription', label: 'SEO description', type: 'string' as const },
  ],
}

const taxaSchema = {
  label: 'Taxa',
  name: 'taxa',
  path: 'content/taxa',
  format: 'json' as const,
  ui: {
    defaultItem: () => ({ rank: 'genus' }),
  },
  fields: [
    { name: 'name', label: 'Name', type: 'string' as const, isTitle: true, required: true },
    {
      // Lowercase — matches content/taxa/*.json and the filters in
      // src/pages/taxonomy.astro (mixed-case ranks never rendered).
      name: 'rank',
      label: 'Rank',
      type: 'string' as const,
      options: ['family', 'subfamily', 'tribe', 'subtribe', 'genus'],
    },
    { name: 'order', label: 'Order (display sort)', type: 'number' as const },
    { name: 'descriptionVi', label: 'Description (VI)', type: 'string' as const, ui: { component: 'textarea' } },
    { name: 'parent', label: 'Parent taxon', type: 'reference' as const, collections: ['taxa'] },
    { name: 'childrenSummary', label: 'Children summary', type: 'string' as const },
  ],
}

const galleryItemSchema = {
  label: 'Gallery',
  name: 'galleryItem',
  path: 'content/gallery',
  format: 'json' as const,
  fields: [
    { name: 'title', label: 'Title', type: 'string' as const, isTitle: true, required: true },
    {
      name: 'photoTone',
      label: 'Photo tone',
      type: 'string' as const,
      options: ['green', 'yellow', 'dark'],
    },
    { name: 'glyph', label: 'Glyph (emoji)', type: 'string' as const },
    { name: 'metadata', label: 'Metadata line', type: 'string' as const },
  ],
}

const communityNoteSchema = {
  label: 'Community',
  name: 'communityNote',
  path: 'content/community',
  format: 'json' as const,
  fields: [
    { name: 'title', label: 'Title', type: 'string' as const, isTitle: true, required: true },
    { name: 'icon', label: 'Icon (emoji)', type: 'string' as const },
    { name: 'body', label: 'Body', type: 'string' as const, ui: { component: 'textarea' } },
  ],
}

// -- Industry hub (/industry) --------------------------------------------------
// Slug = file name. Cross-references are string[] of slugs (Tina reference
// lists are unsupported) — see README "Industry data contract".

const sectorSlugsField = {
  name: 'sectorSlugs',
  label: 'Sector slugs',
  type: 'string' as const,
  list: true,
  options: applicationTagOptions,
}

const sourcesField = {
  name: 'sources',
  label: 'Sources (label + URL)',
  type: 'object' as const,
  list: true,
  ui: { itemProps: (item: any) => ({ label: item?.label ?? 'Source' }) },
  fields: [
    { name: 'label', label: 'Label', type: 'string' as const },
    { name: 'url', label: 'URL (human-readable page)', type: 'string' as const },
  ],
}

const industrySectorSchema = {
  label: 'Industry sectors',
  name: 'industrySector',
  path: 'content/industry/sectors',
  format: 'json' as const,
  fields: [
    { name: 'title', label: 'Title', type: 'string' as const, isTitle: true, required: true },
    {
      name: 'iconKey',
      label: 'Icon key',
      type: 'string' as const,
      options: ['hardhat', 'utensils', 'layers', 'flame', 'hammer', 'trees'],
    },
    { name: 'subtitle', label: 'Subtitle', type: 'string' as const },
    { name: 'summary', label: 'Summary', type: 'string' as const, ui: { component: 'textarea' } },
    { name: 'imageUrl', label: 'Image URL (hotlinked)', type: 'string' as const },
    { name: 'seoDescription', label: 'SEO description', type: 'string' as const },
    {
      name: 'processSteps',
      label: 'Value-chain steps',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: item?.title ?? 'Step' }) },
      fields: [
        { name: 'title', label: 'Title', type: 'string' as const },
        { name: 'body', label: 'Body', type: 'string' as const, ui: { component: 'textarea' } },
      ],
    },
    {
      name: 'marketStats',
      label: 'Market stats (illustrative + source noted)',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: `${item?.value ?? '?'} ${item?.label ?? ''}`.trim() }) },
      fields: [
        { name: 'label', label: 'Label', type: 'string' as const },
        { name: 'value', label: 'Value', type: 'string' as const },
        { name: 'note', label: 'Note / estimate caveat', type: 'string' as const },
      ],
    },
    { name: 'standards', label: 'Standards / certifications', type: 'string' as const, list: true },
    {
      // Display order for the species rail on the sector page; the actual
      // sector ↔ species link is species.applicationTags (contract).
      name: 'featuredSpecies',
      label: 'Featured species (filenames, display order)',
      type: 'string' as const,
      list: true,
    },
    sourcesField,
  ],
}

const industryProductSchema = {
  label: 'Industry products',
  name: 'industryProduct',
  path: 'content/industry/products',
  format: 'json' as const,
  fields: [
    { name: 'name', label: 'Name', type: 'string' as const, isTitle: true, required: true },
    sectorSlugsField,
    { name: 'form', label: 'Product form', type: 'string' as const },
    { name: 'description', label: 'Description', type: 'string' as const, ui: { component: 'textarea' } },
    { name: 'imageUrl', label: 'Image URL (hotlinked)', type: 'string' as const },
    { name: 'regions', label: 'Market regions', type: 'string' as const, list: true },
    { name: 'standards', label: 'Standards / certifications', type: 'string' as const, list: true },
    { name: 'externalUrl', label: 'External URL', type: 'string' as const },
  ],
}

const industryOrganizationSchema = {
  label: 'Industry organizations',
  name: 'industryOrganization',
  path: 'content/industry/organizations',
  format: 'json' as const,
  fields: [
    { name: 'name', label: 'Name', type: 'string' as const, isTitle: true, required: true },
    {
      name: 'type',
      label: 'Type',
      type: 'string' as const,
      options: ['manufacturer', 'brand', 'certifier', 'research', 'retailer', 'cooperative'],
    },
    sectorSlugsField,
    { name: 'country', label: 'Country', type: 'string' as const },
    { name: 'website', label: 'Website', type: 'string' as const },
    { name: 'summary', label: 'Summary', type: 'string' as const, ui: { component: 'textarea' } },
    { name: 'verified', label: 'Verified', type: 'boolean' as const },
  ],
}

const industryProjectSchema = {
  label: 'Industry projects',
  name: 'industryProject',
  path: 'content/industry/projects',
  format: 'json' as const,
  fields: [
    { name: 'title', label: 'Title', type: 'string' as const, isTitle: true, required: true },
    sectorSlugsField,
    {
      name: 'type',
      label: 'Type',
      type: 'string' as const,
      options: ['pilot', 'investment', 'case-study', 'policy', 'infrastructure'],
    },
    { name: 'location', label: 'Location', type: 'string' as const },
    {
      name: 'status',
      label: 'Status',
      type: 'string' as const,
      options: ['planned', 'active', 'completed'],
    },
    { name: 'year', label: 'Year', type: 'number' as const },
    { name: 'capacity', label: 'Capacity / scale', type: 'string' as const },
    { name: 'investmentUsd', label: 'Investment (USD)', type: 'number' as const },
    { name: 'summary', label: 'Summary', type: 'string' as const, ui: { component: 'textarea' } },
    { name: 'sourceUrl', label: 'Source URL', type: 'string' as const },
  ],
}

const industryReportSchema = {
  label: 'Industry reports',
  name: 'industryReport',
  path: 'content/industry/reports',
  format: 'json' as const,
  fields: [
    { name: 'title', label: 'Title', type: 'string' as const, isTitle: true, required: true },
    sectorSlugsField,
    {
      name: 'category',
      label: 'Category',
      type: 'string' as const,
      options: ['market', 'policy', 'technical', 'environmental'],
    },
    { name: 'publishedAt', label: 'Published (YYYY-MM-DD)', type: 'string' as const },
    { name: 'summary', label: 'Summary', type: 'string' as const, ui: { component: 'textarea' } },
    { name: 'keyFindings', label: 'Key findings', type: 'string' as const, list: true },
    { name: 'sourceUrl', label: 'Source URL', type: 'string' as const },
  ],
}

const globalSchema = {
  label: 'Global',
  name: 'global',
  path: 'content/global',
  format: 'json' as const,
  ui: {
    global: true,
  },
  fields: [
    { name: 'siteTitle', label: 'Site title', type: 'string' as const },
    { name: 'siteSubtitle', label: 'Site subtitle', type: 'string' as const },
    { name: 'brandGlyph', label: 'Brand glyph (emoji)', type: 'string' as const },

    {
      name: 'hero',
      label: 'Hero',
      type: 'object' as const,
      fields: [
        { name: 'eyebrow', label: 'Eyebrow', type: 'string' as const },
        { name: 'heading', label: 'Heading', type: 'string' as const },
        { name: 'subheading', label: 'Subheading', type: 'string' as const, ui: { component: 'textarea' } },
        { name: 'searchPlaceholder', label: 'Search placeholder', type: 'string' as const },
      ],
    },
    {
      name: 'chips',
      label: 'Quick filter chips',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: `${item?.icon ?? ''} ${item?.label ?? ''}` }) },
      fields: [
        { name: 'icon', label: 'Icon (emoji)', type: 'string' as const },
        { name: 'label', label: 'Label', type: 'string' as const },
        { name: 'filterValue', label: 'Filter value (deep link)', type: 'string' as const },
      ],
    },
    {
      name: 'topics',
      label: 'Topic cards',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: item?.title ?? 'Topic' }) },
      fields: [
        { name: 'title', label: 'Title', type: 'string' as const },
        { name: 'subtitle', label: 'Subtitle', type: 'string' as const },
        { name: 'glyph', label: 'Glyph (emoji)', type: 'string' as const },
        {
          name: 'photoTone',
          label: 'Photo tone',
          type: 'string' as const,
          options: ['green', 'yellow', 'dark'],
        },
        { name: 'filterValue', label: 'Filter value (deep link)', type: 'string' as const },
      ],
    },
    { name: 'statsNote', label: 'Stats note', type: 'string' as const },
    {
      name: 'stats',
      label: 'Stats',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: item?.label ?? 'Stat' }) },
      fields: [
        { name: 'value', label: 'Value', type: 'string' as const },
        { name: 'label', label: 'Label', type: 'string' as const },
      ],
    },
    {
      // NOTE: Tina's `reference` type does not support list:true in this
      // version, so store species filenames (e.g. "bambusa-vulgaris") instead.
      name: 'featuredSpecies',
      label: 'Featured species (filenames)',
      type: 'string' as const,
      list: true,
    },
    {
      name: 'nav',
      label: 'Navigation',
      type: 'object' as const,
      list: true,
      ui: { itemProps: (item: any) => ({ label: item?.label ?? 'Item' }) },
      fields: [
        { name: 'label', label: 'Label', type: 'string' as const },
        { name: 'icon', label: 'Icon (emoji)', type: 'string' as const },
        { name: 'href', label: 'Href', type: 'string' as const },
      ],
    },
  ],
}

export const schema = defineSchema({
  // Type assertion keeps the plain-object schema definitions simple;
  // the Tina CLI validates the real structure at build time.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  collections: [
    // Built-in collection storing CMS login accounts (self-hosted auth)
    TinaUserCollection as any,
    speciesSchema,
    taxaSchema,
    galleryItemSchema,
    communityNoteSchema,
    industrySectorSchema,
    industryProductSchema,
    industryOrganizationSchema,
    industryProjectSchema,
    industryReportSchema,
    globalSchema,
  ] as any,
})

const branch = process.env.TINA_BRANCH || ''

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export default defineConfig({
  schema,
  branch: branch ? branch : undefined,
  clientId: process.env.NEXT_PUBLIC_TINA_CLIENT_ID,
  token: process.env.TINA_TOKEN,
  // Self-hosted: the admin talks to our own backend at /api/tina (server.mjs)
  contentApiUrlOverride: '/api/tina/gql',
  authProvider: isLocal ? new LocalAuthProvider() : new UsernamePasswordAuthJSProvider(),
  build: {
    outputFolder: 'admin',
    publicFolder: 'public',
  },
  media: {
    tina: {
      mediaRoot: 'uploads',
      publicFolder: 'public',
    },
  },
})
