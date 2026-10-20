#!/usr/bin/env node

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OTOL_API_BASE = 'https://api.opentreeoflife.org/v3';
const ONEZOOM_API_BASE = 'https://www.onezoom.org/API';
const EOL_API_BASE = 'https://eol.org/api/pages/1.0';
const IPNI_API_BASE = 'https://www.ipni.org/api/1';
const GBIF_API_BASE = 'https://api.gbif.org/v1';
const NCBI_ENTREZ_BASE = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const WIKIDATA_API_BASE = 'https://www.wikidata.org/w/api.php';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const OUTPUT_DIR = path.join(PROJECT_ROOT, 'data/plantwiki/species');
const MAP_DATA_FILE = path.join(PROJECT_ROOT, 'data/plantwiki/map/species_data.js');

const RATE_CONFIG = {
	delay_ms: parseInt(process.env.RATE_DELAY_MS || '300', 10),
	max_retries: 4,
	initial_backoff_ms: 1000,
	user_agent: 'PlantWiki-Bot/1.2 (+https://github.com/royalgarter/one-cli)'
};

// OneZoom public API is deliberately rate-limited to 5 taxa/request on the
// public `key=0` endpoint. Batch in small chunks so every call resolves and
// we keep the original per-request delay. 100 was chosen for the non-public
// throttled endpoint (or when a real key is supplied), but the public path
// keeps 5. Fall back to 100 for any value <= 5 so the script works out of
// the box for the unthrottled endpoint while still being polite on `key=0`.
const OZ_BATCH = Math.max(5, parseInt(process.env.ONEZOOM_BATCH || '100', 10));

// If you want to keep crawling at the old speed, set this lower than 300ms.
// Example: RATE_DELAY_MS=100

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function slugify(text) {
	return text
		.toLowerCase()
		.trim()
		.replace(/[\s\W-]+/g, '_')
		.replace(/^-+|-+$/g, '');
}

async function fetchJson(url, options = {}) {
	return await fetchJsonWithRetry(url, options);
}

async function fetchJsonWithRetry(url, options = {}, retries = RATE_CONFIG.max_retries) {
	const headers = {
		'User-Agent': RATE_CONFIG.user_agent,
		...(options.headers || {})
	};

	let attempt = 0;
	let currentDelay = RATE_CONFIG.initial_backoff_ms;

	while (attempt <= retries) {
		try {
			const res = await fetch(url, { ...options, headers });
			if (res.status === 429 || res.status === 503) {
				const retryAfterHeader = res.headers.get('retry-after');
				let waitTime = currentDelay;
				if (retryAfterHeader) {
					const parsed = parseInt(retryAfterHeader, 10);
					if (!isNaN(parsed)) {
						waitTime = parsed * 1000;
					}
				}
				console.warn(`[WARN] HTTP ${res.status} rate limit from ${new URL(url).hostname}. Backing off for ${waitTime}ms (attempt ${attempt + 1}/${retries + 1})...`);
				await sleep(waitTime);
				attempt++;
				currentDelay *= 2;
				continue;
			}

			if (!res.ok) {
				throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
			}
			return await res.json();
		} catch (err) {
			if (attempt < retries && (err.message.includes('429') || err.message.includes('503') || err.message.includes('fetch failed'))) {
				console.warn(`[WARN] Request to ${url} failed (${err.message}). Retrying in ${currentDelay}ms...`);
				await sleep(currentDelay);
				attempt++;
				currentDelay *= 2;
			} else {
				throw err;
			}
		}
	}
	throw new Error(`Exceeded max retries for ${url}`);
}

function parseTaxonTarget(input) {
	if (!input) {
		return { type: 'name', value: '' };
	}
	const trimmed = input.trim();
	// Format: https://www.onezoom.org/life/@Zingiberaceae=207467 or @Zingiberaceae=207467
	const urlMatch = trimmed.match(/(?:onezoom\.org\/life\/)?@?([a-zA-Z0-9_.\-]+)=(\d+)/i);
	if (urlMatch) {
		return {
			type: 'ott_id',
			ott_id: parseInt(urlMatch[2], 10),
			hint_name: urlMatch[1].replace(/_/g, ' ')
		};
	}
	// Format: @207467 or pure number 207467
	const idMatch = trimmed.match(/^@?(\d+)$/);
	if (idMatch) {
		return {
			type: 'ott_id',
			ott_id: parseInt(idMatch[1], 10),
			hint_name: null
		};
	}
	return {
		type: 'name',
		value: trimmed
	};
}

async function matchTaxonName(taxonName) {
	try {
		const payload = { names: [taxonName] };
		const data = await fetchJson(`${OTOL_API_BASE}/tnrs/match_names`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(payload)
		});

		const match = data.results?.[0]?.matches?.[0]?.taxon;
		if (!match) {
			return null;
		}

		return {
			ott_id: match.ott_id,
			name: match.name,
			rank: match.rank,
			tax_sources: match.tax_sources || []
		};
	} catch (err) {
		console.warn(`[WARN] TNRS match failed for ${taxonName}:`, err.message);
		return null;
	}
}

async function getTaxonInfo(ottId) {
	const payload = {
		ott_id: Number(ottId),
		include_children: true,
		include_lineage: true
	};

	return await fetchJson(`${OTOL_API_BASE}/taxonomy/taxon_info`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(payload)
	});
}

function parseSubtreeLeaves(newick) {
	const seen = new Set();
	const leaves = [];
	const regex = /([(),])([a-zA-Z0-9_.\-]+)_ott(\d+)/g;
	let match;

	const startMatch = newick.match(/^\(+([a-zA-Z0-9_.\-]+)_ott(\d+)/);
	if (startMatch) {
		const rawName = startMatch[1].replace(/_/g, ' ');
		const ottId = parseInt(startMatch[2], 10);
		seen.add(ottId);
		leaves.push({ name: rawName, ott_id: ottId, rank: 'species' });
	}

	while ((match = regex.exec(newick)) !== null) {
		const delimiter = match[1];
		const rawName = match[2].replace(/_/g, ' ');
		const ottId = parseInt(match[3], 10);
		const isLeaf = delimiter !== ')';
		if (isLeaf && !seen.has(ottId)) {
			seen.add(ottId);
			leaves.push({ name: rawName, ott_id: ottId, rank: 'species' });
		}
	}
	return leaves;
}

async function getSubtreeSpecies(ottId) {
	try {
		const data = await fetchJson(`${OTOL_API_BASE}/taxonomy/subtree`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ ott_id: Number(ottId) })
		});
		if (!data || !data.newick) {
			return [];
		}
		const allLeaves = parseSubtreeLeaves(data.newick);
		return allLeaves.filter((l) => {
			const lower = l.name.toLowerCase();
			return !lower.startsWith('unclassified') && !lower.includes('environmental');
		});
	} catch (err) {
		console.warn(`[WARN] Subtree fetch failed for OTT ID ${ottId}:`, err.message);
		return [];
	}
}

async function getOneZoomIdentifiers(ottIds) {
	if (!ottIds || ottIds.length === 0) {
		return {};
	}

	const results = {};
	const chunkSize = 50;

	for (let i = 0; i < ottIds.length; i += chunkSize) {
		const chunk = ottIds.slice(i, i + chunkSize);
		const idsParam = chunk.join(',');
		const url = `${ONEZOOM_API_BASE}/otts2identifiers?key=0&otts=${idsParam}`;

		try {
			const data = await fetchJson(url);
			if (data && data.headers && data.ids) {
				const headerKeys = Object.entries(data.headers).reduce((acc, [k, idx]) => {
					acc[idx] = k;
					return acc;
				}, {});

				for (const [id, values] of Object.entries(data.ids)) {
					const mapped = {};
					values.forEach((val, idx) => {
						const key = headerKeys[idx] || `field_${idx}`;
						mapped[key] = val;
					});
					results[id] = mapped;
				}
			}
		} catch (err) {
			console.warn(`[WARN] OneZoom identifiers fetch failed for chunk ${idsParam}:`, err.message);
		}

		if (i + chunkSize < ottIds.length) {
			await sleep(RATE_CONFIG.delay_ms);
		}
	}

	return results;
}

async function fetchOneZoomImages(ottIds) {
	if (!ottIds || ottIds.length === 0) {
		return {};
	}

	const results = {};
	const chunkSize = 50;

	for (let i = 0; i < ottIds.length; i += chunkSize) {
		const chunk = ottIds.slice(i, i + chunkSize);
		const idsParam = chunk.join(',');
		const url = `${ONEZOOM_API_BASE}/node_images?key=0&otts=${idsParam}`;

		try {
			const data = await fetchJson(url);
			// Response: { headers: { src: 0, ... }, images: { "<ottId>": [[src, ...], ...] } }
			if (data && data.headers && data.images) {
				const headerKeys = Object.entries(data.headers).reduce((acc, [k, idx]) => {
					acc[idx] = k;
					return acc;
				}, {});

				for (const [id, imgArrays] of Object.entries(data.images)) {
					results[id] = (imgArrays || []).filter(Array.isArray).map((vals) => {
						const mapped = {};
						vals.forEach((val, idx) => {
							mapped[headerKeys[idx] || `field_${idx}`] = val;
						});
						return {
							url: mapped.src || null,
							source: 'onezoom',
							attribution: mapped.rights || null,
							license: mapped.license || null
						};
					}).filter((img) => img.url);
				}
			}
		} catch (err) {
			console.warn(`[WARN] OneZoom node_images fetch failed for ${idsParam}:`, err.message);
		}

		if (i + chunkSize < ottIds.length) {
			await sleep(RATE_CONFIG.delay_ms);
		}
	}

	return results;
}

async function fetchWikipediaSummary(viTitle, enTitle) {
	const tryFetch = async (lang, title) => {
		if (!title) {
			return null;
		}
		try {
			const slug = encodeURIComponent(title.replace(/\s+/g, '_'));
			const url = `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${slug}`;
			const data = await fetchJson(url);
			return {
				extract: data.extract || null,
				image_url: data.thumbnail?.source || data.originalimage?.source || null
			};
		} catch {
			return null;
		}
	};

	const vi = await tryFetch('vi', viTitle);
	const en = vi ? null : await tryFetch('en', enTitle); // only fetch EN if VI missing

	return {
		description_vi: vi?.extract || null,
		description_en: en?.extract || null,
		thumbnail_url: vi?.image_url || en?.image_url || null
	};
}

async function fetchGbifMedia(gbifId) {
	if (!gbifId) {
		return [];
	}
	try {
		const url = `${GBIF_API_BASE}/occurrence/search?taxonKey=${gbifId}&mediaType=StillImage&limit=5`;
		const data = await fetchJson(url);
		const images = [];
		for (const occ of (data.results || [])) {
			for (const media of (occ.media || [])) {
				if (media.type === 'StillImage' && media.identifier) {
					images.push({
						url: media.identifier,
						source: 'gbif',
						license: media.license || null,
						attribution: media.rightsHolder || occ.institutionCode || null
					});
					if (images.length >= 5) {
						return images;
					}
				}
			}
		}
		return images;
	} catch (err) {
		console.warn(`[WARN] GBIF media fetch failed for ID ${gbifId}:`, err.message);
		return [];
	}
}

async function fetchWikidataData(wikidataId) {
	if (!wikidataId) {
		return null;
	}

	try {
		const qId = String(wikidataId).startsWith('Q') ? wikidataId : `Q${wikidataId}`;
		const url = `${WIKIDATA_API_BASE}?action=wbgetentities&ids=${qId}&props=labels|descriptions|claims|sitelinks&languages=vi|en&format=json`;
		const data = await fetchJson(url);
		const entity = data.entities?.[qId];
		if (!entity) {
			return null;
		}

		const viWikiTitle = entity.sitelinks?.viwiki?.title || null;
		const enWikiTitle = entity.sitelinks?.enwiki?.title || null;

		let imageUrl = null;
		const imageClaim = entity.claims?.P18?.[0]?.mainsnak?.datavalue?.value;
		if (imageClaim) {
			imageUrl = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(imageClaim)}`;
		}

		return {
			wikidata_id: qId,
			wikidata_url: `https://www.wikidata.org/wiki/${qId}`,
			label_vi: entity.labels?.vi?.value || null,
			label_en: entity.labels?.en?.value || null,
			description_vi: entity.descriptions?.vi?.value || null,
			description_en: entity.descriptions?.en?.value || null,
			wikipedia_vi: viWikiTitle ? {
				title: viWikiTitle,
				url: `https://vi.wikipedia.org/wiki/${encodeURIComponent(viWikiTitle.replace(/\s+/g, '_'))}`
			} : null,
			wikipedia_en: enWikiTitle ? {
				title: enWikiTitle,
				url: `https://en.wikipedia.org/wiki/${encodeURIComponent(enWikiTitle.replace(/\s+/g, '_'))}`
			} : null,
			commons_image_url: imageUrl
		};
	} catch (err) {
		console.warn(`[WARN] Wikidata fetch failed for ${wikidataId}:`, err.message);
		return null;
	}
}

async function fetchNcbiData(ncbiId) {
	if (!ncbiId) {
		return null;
	}

	try {
		const taxUrl = `${NCBI_ENTREZ_BASE}/esummary.fcgi?db=taxonomy&id=${ncbiId}&retmode=json`;
		const taxData = await fetchJson(taxUrl).catch(() => null);
		const taxInfo = taxData?.result?.[ncbiId] || {};

		const nucSearchUrl = `${NCBI_ENTREZ_BASE}/esearch.fcgi?db=nuccore&term=txid${ncbiId}[Organism:exp]&retmode=json&retmax=5`;
		const nucSearch = await fetchJson(nucSearchUrl).catch(() => null);
		const idList = nucSearch?.esearchresult?.idlist || [];

		let nucleotideSamples = [];
		if (idList.length > 0) {
			const sumUrl = `${NCBI_ENTREZ_BASE}/esummary.fcgi?db=nuccore&id=${idList.join(',')}&retmode=json`;
			const sumData = await fetchJson(sumUrl).catch(() => null);
			nucleotideSamples = Object.values(sumData?.result || {})
				.filter((item) => item.title && item.caption)
				.map((item) => ({
					accession: item.caption,
					title: item.title,
					sequence_length_bp: item.slen,
					ncbi_url: `https://www.ncbi.nlm.nih.gov/nuccore/${item.caption}`
				}));
		}

		return {
			ncbi_tax_id: ncbiId,
			scientific_name: taxInfo.scientificname || null,
			genbank_records_count: parseInt(nucSearch?.esearchresult?.count || '0', 10),
			sample_nucleotide_sequences: nucleotideSamples,
			taxonomy_url: `https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=${ncbiId}`
		};
	} catch (err) {
		console.warn(`[WARN] NCBI fetch failed for ID ${ncbiId}:`, err.message);
		return null;
	}
}

async function fetchEolData(eolId) {
	if (!eolId) {
		return null;
	}

	try {
		const url = `${EOL_API_BASE}/${eolId}.json?details=true&images_per_page=5&texts_per_page=3&common_names=true&languages=vi,en`;
		const data = await fetchJson(url);
		const concept = data.taxonConcept || {};

		const vernaculars = (concept.vernacularNames || []).map((vn) => ({
			name: vn.vernacularName,
			language: vn.language
		}));

		const sources = (concept.taxonConcepts || []).map((tc) => ({
			source_name: tc.nameAccordingTo,
			source_id: tc.sourceIdentifier,
			rank: tc.taxonRank
		}));

		const dataObjects = concept.dataObjects || [];

		const images = dataObjects
			.filter((o) => o.dataType === 'http://purl.org/dc/dcmitype/StillImage' && o.eolMediaURL)
			.map((o) => ({
				url: o.eolMediaURL || o.mediaURL,
				source: 'eol',
				license: o.license || null,
				attribution: o.rightsHolder || o.agents?.[0]?.full_name || null
			}));

		const texts = dataObjects
			.filter((o) => o.dataType === 'http://purl.org/dc/dcmitype/Text' && o.description)
			.map((o) => ({
				language: o.language || 'en',
				body: o.description.replace(/<[^>]+>/g, '').trim()
			}));

		const descEn = texts.find((t) => t.language === 'en')?.body || null;
		const descVi = texts.find((t) => t.language === 'vi')?.body || null;

		return {
			eol_page_id: eolId,
			eol_url: `https://eol.org/pages/${eolId}`,
			scientific_name: concept.scientificName || null,
			vernacular_names: vernaculars,
			regional_checklists: sources,
			images,
			description_en: descEn,
			description_vi: descVi
		};
	} catch (err) {
		console.warn(`[WARN] EOL fetch failed for ID ${eolId}:`, err.message);
		return null;
	}
}

async function fetchKewPowoData(speciesName, ipniId = null) {
	if (!speciesName && !ipniId) {
		return null;
	}

	try {
		const url = `${IPNI_API_BASE}/search?q=${encodeURIComponent(speciesName)}`;
		const data = await fetchJson(url);
		if (!data.results || data.results.length === 0) {
			return null;
		}

		const match = data.results[0];
		const lsid = match.fqId || (match.id ? `urn:lsid:ipni.org:names:${match.id}` : null);

		return {
			ipni_id: match.id || ipniId,
			ipni_lsid: lsid,
			authorship: match.authors || match.publishingAuthor || null,
			publication: match.publication || null,
			publication_year: match.publicationYear || null,
			reference_collation: match.referenceCollation || null,
			wfo_id: match.wfoId || null,
			wfo_url: match.wfoId ? `https://www.worldfloraonline.org/taxon/${match.wfoId}` : null,
			in_powo: match.inPowo ?? true,
			powo_url: lsid ? `https://powo.science.kew.org/taxon/${lsid}` : null,
			bhl_link: match.bhlLink || null
		};
	} catch (err) {
		console.warn(`[WARN] Kew/IPNI fetch failed for ${speciesName}:`, err.message);
		return null;
	}
}

// GBIF name-match fallback: resolve a GBIF usageKey from the scientific name
// when OneZoom cross-identifiers are unavailable.
async function matchGbifSpecies(speciesName) {
	if (!speciesName) {
		return null;
	}
	try {
		const url = `${GBIF_API_BASE}/species/match?name=${encodeURIComponent(speciesName)}&strict=false&verbose=false`;
		const data = await fetchJson(url);
		if (data && data.usageKey && data.matchType && data.matchType !== 'NONE') {
			return {
				gbif_id: data.usageKey,
				match_type: data.matchType,
				confidence: data.confidence ?? null,
				matched_name: data.scientificName || null
			};
		}
		return null;
	} catch (err) {
		console.warn(`[WARN] GBIF name match failed for ${speciesName}:`, err.message);
		return null;
	}
}

async function fetchGbifData(gbifId) {
	if (!gbifId) {
		return null;
	}

	try {
		const [speciesInfo, vnOccurrences] = await Promise.all([
			fetchJson(`${GBIF_API_BASE}/species/${gbifId}`).catch(() => null),
			fetchJson(`${GBIF_API_BASE}/occurrence/search?taxonKey=${gbifId}&country=VN&limit=50`).catch(() => null)
		]);

		const coordinates = (vnOccurrences?.results || [])
			.filter((r) => r.decimalLatitude && r.decimalLongitude)
			.map((r) => ({
				latitude: r.decimalLatitude,
				longitude: r.decimalLongitude,
				locality: r.locality || r.verbatimLocality || r.stateProvince || null,
				province: r.stateProvince || null,
				year: r.year || null,
				basis_of_record: r.basisOfRecord || null,
				dataset_name: r.datasetName || null,
				gbif_occurrence_id: r.key || null
			}));

		return {
			gbif_id: gbifId,
			gbif_url: `https://www.gbif.org/species/${gbifId}`,
			taxonomic_status: speciesInfo?.taxonomicStatus || null,
			rank: speciesInfo?.rank || null,
			vn_occurrence_count: vnOccurrences?.count || 0,
			sample_occurrences: coordinates
		};
	} catch (err) {
		console.warn(`[WARN] GBIF fetch failed for ID ${gbifId}:`, err.message);
		return null;
	}
}

function detectPlantCategory(lineage, familyName) {
	const lineageNames = lineage.map((l) => l.name.toLowerCase());
	if (lineageNames.includes('bambusoideae') || lineageNames.includes('poaceae') || familyName.toLowerCase() === 'bambusoideae') {
		return { category: 'bamboo', family: 'Bambusoideae' };
	}
	if (lineageNames.includes('zingiberaceae') || lineageNames.includes('zingiberales') || familyName.toLowerCase() === 'zingiberaceae') {
		return { category: 'ginger', family: 'Zingiberaceae' };
	}
	return { category: 'plant', family: familyName };
}

// Section headers expected by src/components/SpeciesDetailTemplate.astro.
// Keep in sync with the template's `sectionHeaders` array.
const LAYOUT_SECTION_HEADERS = [
	'Sinh thái & phân bố',
	'Công dụng',
	'Hình thái',
	'Hình thái giải phẫu',
	'Bột dược liệu',
	'Dược lý',
	'DNA Barcode / Fingerprinpt'
];

// Map crawled data into markdown content for each template section.
// Returns { [header]: markdownString|null } — only sections with content.
function buildLayoutSections(record) {
	const t = record.taxonomy;
	const pheno = record.phenomics || {};
	const macro = pheno.macro_morphology || {};
	const micro = pheno.micro_anatomy || {};
	const powder = pheno.powder_microscopy || {};
	const mol = pheno.molecular_barcode || {};
	const phyto = pheno.phytochemistry || {};
	const dist = record.vietnam_distribution || {};
	const wiki = record.external_data_sources?.wikidata;
	const gbif = record.external_data_sources?.gbif;
	const eol = record.external_data_sources?.eol;
	const kew = record.external_data_sources?.kew_powo;

	const sections = {};

	// --- Sinh thái & phân bố ---
	{
		const lines = [];
		const desc = record.media?.description_vi || record.media?.description_en;
		if (desc) lines.push(desc, '');
		if (t.family) lines.push(`**Họ:** ${t.family} · **Chi:** *${t.genus}* · **Loài:** *${t.scientific_name}*`);
		if (kew?.authorship) lines.push(`**Tác giả mô tả:** ${kew.authorship}${kew.publication_year ? ` (${kew.publication_year})` : ''}`);
		if (dist.native_status) lines.push(`**Tình trạng tại Việt Nam:** ${dist.native_status}`);
		const pts = dist.occurrence_points || [];
		if (pts.length > 0) {
			lines.push('', '**Ghi nhận phân bố (GBIF):**');
			for (const pt of pts.slice(0, 10)) {
				const place = pt.province || pt.locality || 'Việt Nam';
				const year = pt.year ? ` (${pt.year})` : '';
				lines.push(`- ${place}${year} — ${pt.latitude?.toFixed?.(3) ?? pt.latitude}, ${pt.longitude?.toFixed?.(3) ?? pt.longitude}`);
			}
		} else if (gbif?.gbif_url) {
			lines.push('', `[Xem dữ liệu phân bố trên GBIF](${gbif.gbif_url})`);
		}
		if (lines.length) sections[LAYOUT_SECTION_HEADERS[0]] = lines.join('\n');
	}

	// --- Công dụng ---
	{
		const uses = phyto.traditional_uses || [];
		const vernacular = (eol?.vernacular_names || []).filter((v) => v.language === 'vi' || v.language === 'en');
		const lines = [];
		for (const u of uses) lines.push(`- ${u}`);
		if (uses.length === 0 && eol?.description_en) {
			// fall back to EOL text if no structured uses exist
			sections[LAYOUT_SECTION_HEADERS[1]] = eol.description_en;
		} else if (lines.length) {
			sections[LAYOUT_SECTION_HEADERS[1]] = lines.join('\n');
		}
		if (vernacular.length && !sections[LAYOUT_SECTION_HEADERS[1]]) {
			sections[LAYOUT_SECTION_HEADERS[1]] = `**Tên thường gọi:** ${vernacular.map((v) => v.name).join(', ')}`;
		}
	}

	// --- Hình thái ---
	{
		const habit = macro.habit || {};
		const leaf = macro.leaf || {};
		const lines = [];
		if (habit.growth_form) lines.push(`**Dạng mọc:** ${habit.growth_form}`);
		if (habit.height_cm) lines.push(`**Chiều cao:** ${habit.height_cm} cm`);
		if (leaf.blade?.shape) lines.push(`**Phiến lá:** ${leaf.blade.shape}${leaf.blade.length_cm ? ` (${leaf.blade.length_cm} cm)` : ''}`);
		if (leaf.sheath?.color) lines.push(`**Bẹ lá:** màu ${leaf.sheath.color}`);
		if (lines.length) sections[LAYOUT_SECTION_HEADERS[2]] = lines.join('\n');
	}

	// --- Hình thái giải phẫu ---
	{
		const lp = micro.leaf_and_petiole || {};
		const rr = micro.rhizome_and_root || {};
		const lines = [];
		if (lp.stomata_type) lines.push(`**Khí khổng:** ${lp.stomata_type}${lp.stomata_distribution ? ` (${lp.stomata_distribution})` : ''}`);
		if (lp.trichome_type) lines.push(`**Lông che phủ:** ${lp.trichome_type}`);
		if (rr.cortex_stele_ratio) lines.push(`**Tỷ lệ vỏ/trụ giữa:** ${rr.cortex_stele_ratio}`);
		if (lines.length) sections[LAYOUT_SECTION_HEADERS[3]] = lines.join('\n');
	}

	// --- Bột dược liệu ---
	{
		const lines = [];
		for (const [key, p] of Object.entries(powder)) {
			const label = key === 'leaf_powder' ? 'Bột lá' : 'Bột thân rễ';
			if (p && (p.color || p.scent)) {
				const parts = [];
				if (p.color) parts.push(`màu ${p.color}`);
				if (p.scent) parts.push(`mùi ${p.scent}`);
				lines.push(`**${label}:** ${parts.join(', ')}`);
			}
		}
		if (lines.length) sections[LAYOUT_SECTION_HEADERS[4]] = lines.join('\n');
	}

	// --- Dược lý ---
	{
		const acts = phyto.pharmacological_activities || [];
		const compounds = phyto.major_active_compounds || [];
		const lines = [];
		if (compounds.length) lines.push(`**Hoạt chất chính:** ${compounds.join(', ')}`);
		for (const a of acts) lines.push(`- ${a}`);
		if (lines.length) sections[LAYOUT_SECTION_HEADERS[5]] = lines.join('\n');
	}

	// --- DNA Barcode / Fingerprinpt ---
	{
		const lines = [];
		if (mol.gene_target) lines.push(`**Chỉ thị phân tử:** ${mol.gene_target}`);
		if (mol.amplicon_bp) lines.push(`**Kích thước amplicon:** ${mol.amplicon_bp} bp`);
		const hits = mol.genbank_blast_hits || [];
		if (hits.length) {
			lines.push('', '**Trình tự GenBank tham chiếu:**');
			for (const h of hits.slice(0, 5)) {
				lines.push(`- [${h.accession}](https://www.ncbi.nlm.nih.gov/nuccore/${h.accession}) — ${h.title}${h.sequence_length_bp ? ` (${h.sequence_length_bp} bp)` : ''}`);
			}
		}
		if (lines.length) sections[LAYOUT_SECTION_HEADERS[6]] = lines.join('\n');
	}

	return sections;
}

function buildSpeciesRecord(speciesNode, lineage, ozIdentifiers, sources = {}) {
	const { eol, kew, gbif, wikidata, ncbi, ozImages = [], wikiSummary = {}, gbifMedia = [] } = sources;
	const ottId = String(speciesNode.ott_id);
	const ids = ozIdentifiers[ottId] || {};

	const detectedFamily = lineage.find((l) => l.rank === 'family')?.name || 'Plantae';
	const { category, family } = detectPlantCategory(lineage, detectedFamily);
	const genus = lineage.find((l) => l.rank === 'genus')?.name || speciesNode.name.split(' ')[0];

	const vernacularVi = wikidata?.wikipedia_vi?.title || wikidata?.label_vi || null;
	const genusSlug = slugify(genus);
	const speciesSlug = slugify(speciesNode.name);
	const wikiUrl = `/${category}/${genusSlug}/${speciesSlug}`;

	// Aggregate images from all sources (priority: onezoom > wikidata_p18 > wikipedia thumbnail > eol > gbif)
	const allImages = [
		...ozImages,
		...(wikidata?.commons_image_url ? [{ url: wikidata.commons_image_url, source: 'wikidata', license: null, attribution: null }] : []),
		...(wikiSummary?.thumbnail_url ? [{ url: wikiSummary.thumbnail_url, source: 'wikipedia', license: null, attribution: null }] : []),
		...(eol?.images || []),
		...gbifMedia
	].filter((img) => img?.url);

	const primaryImageUrl = allImages[0]?.url || null;

	const descVi = wikiSummary?.description_vi || eol?.description_vi || wikidata?.description_vi || null;
	const descEn = wikiSummary?.description_en || eol?.description_en || wikidata?.description_en || null;

	const record = {
		schema_version: '1.3.0',
		taxonomy: {
			ott_id: speciesNode.ott_id,
			scientific_name: speciesNode.name,
			authority: kew?.authorship || null,
			genus: genus,
			family: family,
			category: category,
			rank: speciesNode.rank || 'species',
			taxonomic_status: gbif?.taxonomic_status || 'ACCEPTED',
			vernacular_names: {
				vi: vernacularVi,
				en: wikidata?.label_en || null
			},
			tax_sources: speciesNode.tax_sources || [],
			synonyms: speciesNode.synonyms || [],
			lineage: lineage.map((item) => ({
				ott_id: item.ott_id,
				name: item.name,
				rank: item.rank
			}))
		},
		media: {
			primary_image_url: primaryImageUrl,
			images: allImages,
			description_vi: descVi,
			description_en: descEn
		},
		cross_identifiers: {
			ncbi_id: ids.ncbi || null,
			gbif_id: ids.gbif || null,
			ipni_lsid: kew?.ipni_lsid || (ids.ipni ? `urn:lsid:ipni.org:names:${ids.ipni}-1` : null),
			wfo_id: kew?.wfo_id || null,
			eol_id: ids.eol || null,
			wikidata_id: ids.wikidata ? (String(ids.wikidata).startsWith('Q') ? ids.wikidata : `Q${ids.wikidata}`) : null,
			iucn_id: ids.iucn || null,
			powo_url: kew?.powo_url || (ids.ipni ? `https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:${ids.ipni}-1` : null),
			wfo_url: kew?.wfo_url || null,
			eol_url: eol?.eol_url || (ids.eol ? `https://eol.org/pages/${ids.eol}` : null),
			gbif_url: gbif?.gbif_url || (ids.gbif ? `https://www.gbif.org/species/${ids.gbif}` : null),
			wikidata_url: wikidata?.wikidata_url || null,
			ncbi_taxonomy_url: ncbi?.taxonomy_url || null,
			iucn_url: ids.iucn ? `https://www.iucnredlist.org/species/${ids.iucn}` : null,
			wikipedia_vi_url: wikidata?.wikipedia_vi?.url || null,
			wikipedia_en_url: wikidata?.wikipedia_en?.url || null,
			wiki_monograph_url: wikiUrl
		},
		nomenclatural_citation: {
			publication: kew?.publication || null,
			publication_year: kew?.publication_year || null,
			reference_collation: kew?.reference_collation || null,
			bhl_link: kew?.bhl_link || null
		},
		external_data_sources: {
			eol: eol,
			kew_powo: kew,
			gbif: gbif,
			wikidata: wikidata,
			ncbi_genbank: ncbi
		},
		provenance: {
			curation_status: 'crawled_scaffold',
			source: 'Open Tree of Life + OneZoom + Kew IPNI/POWO + EOL + GBIF + NCBI + Wikidata + Wikipedia',
			last_crawled_at: new Date().toISOString(),
			vouchers: []
		},
		phenomics: {
			macro_morphology: {
				habit: {
					growth_form: null,
					height_cm: null,
					leaf_count: null
				},
				leaf: {
					blade: {
						shape: null,
						length_cm: null,
						width_cm: null,
						adaxial_pattern: null,
						abaxial_pubescence: null
					},
					petiole: {
						length_cm: null,
						cross_section_shape: null,
						color: null
					},
					sheath: {
						length_cm: null,
						color: null,
						pubescence: null
					},
					ligule: {
						length_mm: null,
						color: null,
						pubescence: null
					}
				},
				rhizome_and_roots: {
					rhizome_diameter_cm: null,
					segment_length_cm: null,
					internal_color_young: null,
					internal_color_mature_bark: null,
					internal_color_mature_core: null,
					tuberous_roots: {
						present: null,
						dimensions_cm: null,
						interior_color: null
					}
				},
				inflorescence_and_flower: {
					position: null,
					peduncle_length_cm: null,
					bracts: {
						shape: null,
						dimensions_cm: null,
						color_upper: null,
						color_lower: null
					},
					calyx: {
						color: null,
						dimensions_cm: null,
						lobes: null
					},
					corolla: {
						tube_length_cm: null,
						dorsal_lobe_color: null,
						lateral_lobes_color: null
					},
					labellum: {
						shape: null,
						dimensions_cm: null,
						split_depth_mm: null,
						color: null,
						split_area_color: null
					},
					lateral_staminodes: {
						shape: null,
						color_upper: null,
						color_lower: null
					},
					stamen_and_anther: {
						anther_color: null,
						spurs_present: null,
						spurs_shape: null,
						spurs_length_mm: null,
						common_crest_shape: null
					},
					pollen: {
						shape: null,
						diameter_um: null,
						color: null
					},
					pistil_and_ovary: {
						carpel_count: null,
						ovary_pubescence: null,
						epigynous_glands_length_cm: null,
						style_length_cm: null,
						stigma_shape: null
					}
				}
			},
			micro_anatomy: {
				leaf_and_petiole: {
					petiole_cross_section_geometry: null,
					air_cavity_geometry: null,
					trichome_type: null,
					stomata_type: null,
					stomata_distribution: null
				},
				rhizome_and_root: {
					cortex_stele_ratio: null,
					periderm_layers: null,
					cortical_vascular_bundles_count: null,
					endodermis_casparian_strip: null,
					starch_distribution: null
				}
			},
			powder_microscopy: {
				leaf_powder: {
					color: null,
					scent: null,
					diagnostic_fragments: []
				},
				rhizome_powder: {
					color: null,
					scent: null,
					diagnostic_fragments: []
				}
			},
			molecular_barcode: {
				gene_target: 'ITS rDNA',
				amplicon_bp: null,
				fasta_sequence: null,
				genbank_blast_hits: (ncbi?.sample_nucleotide_sequences || []).map((seq) => ({
					accession: seq.accession,
					title: seq.title,
					sequence_length_bp: seq.sequence_length_bp
				}))
			},
			phytochemistry: {
				essential_oils_volatile_compounds_count: null,
				major_active_compounds: [],
				pharmacological_activities: [],
				traditional_uses: []
			}
		},
		vietnam_distribution: {
			native_status: (gbif?.vn_occurrence_count > 0) ? 'Recorded in Vietnam' : null,
			agro_ecological_zones: [],
			provinces: [],
			protected_areas: [],
			occurrence_points: gbif?.sample_occurrences || []
		}
	};

	// Sections keyed by the headers in SpeciesDetailTemplate.astro so the site
	// can render crawled content directly in the template's section slots.
	record.layout_sections = buildLayoutSections(record);

	return record;
}

const BATCH_SIZE = 200;

async function pullSpeciesList(speciesList, lineage, limit = 5) {
	if (!speciesList || speciesList.length === 0) {
		console.warn('[WARN] No species to crawl.');
		return;
	}
	const effectiveLimit = (Number.isFinite(limit) && limit > 0) ? limit : speciesList.length;
	const selectedSpecies = speciesList.slice(0, effectiveLimit);

	const pendingSpecies = selectedSpecies;
	const totalBatches = Math.ceil(pendingSpecies.length / BATCH_SIZE);
	let processedCount = 0;
	let errorCount = 0;

	for (let batchIdx = 0; batchIdx < totalBatches; batchIdx++) {
		const batchStart = batchIdx * BATCH_SIZE;
		const batch = pendingSpecies.slice(batchStart, batchStart + BATCH_SIZE);
		const batchOttIds = batch.map((s) => s.ott_id);

		console.log(`\n--- Batch ${batchIdx + 1}/${totalBatches}: Species ${batchStart + 1}-${batchStart + batch.length} of ${pendingSpecies.length} ---`);
		console.log(`Fetching OneZoom cross-identifiers for ${batchOttIds.length} taxa...`);

		const [ozIdentifiers, ozImages] = await Promise.all([
			getOneZoomIdentifiers(batchOttIds),
			fetchOneZoomImages(batchOttIds)
		]);

		for (let i = 0; i < batch.length; i++) {
			const species = batch[i];
			const globalIdx = batchStart + i + 1;
			console.log(`\n  [${globalIdx}/${pendingSpecies.length}] Crawling: ${species.name} (OTT: ${species.ott_id})`);
			const ottId = String(species.ott_id);
			const ids = ozIdentifiers[ottId] || {};

			try {					// Resolve a GBIF ID even when OneZoom is down, via GBIF's own
					// name-matching API.
					let gbifId = ids.gbif || null;
					if (!gbifId) {
						const gbifMatch = await matchGbifSpecies(species.name);
						gbifId = gbifMatch?.gbif_id || null;
						if (gbifId) {
							console.log(`    -> GBIF name-match: ${gbifMatch.matched_name} (key ${gbifId}, ${gbifMatch.match_type})`);
						}
					}

					const [eol, kew, gbif, wikidata, ncbi] = await Promise.all([
						ids.eol ? fetchEolData(ids.eol) : null,
						fetchKewPowoData(species.name, ids.ipni),
						gbifId ? fetchGbifData(gbifId) : null,
						ids.wikidata ? fetchWikidataData(ids.wikidata) : null,
						ids.ncbi ? fetchNcbiData(ids.ncbi) : null
					]);					// Wikipedia summary fallback: try the scientific name directly
					// (VI first, then EN) so we always get a description + thumbnail.
					const wikiSummary = await fetchWikipediaSummary(
						wikidata?.wikipedia_vi?.title || species.name,
						wikidata?.wikipedia_en?.title || species.name
					);

					const gbifMedia = gbifId ? await fetchGbifMedia(gbifId) : [];

				const record = buildSpeciesRecord(species, lineage, ozIdentifiers, {
					eol,
					kew,
					gbif,
					wikidata,
					ncbi,
					ozImages: ozImages[ottId] || [],
					wikiSummary,
					gbifMedia
				});

				const familySlug = slugify(record.taxonomy.family);
				const genusSlug = slugify(record.taxonomy.genus);
				const speciesSlug = slugify(species.name);

				const targetFolder = path.join(OUTPUT_DIR, familySlug, genusSlug);
				await fs.mkdir(targetFolder, { recursive: true });

				const filePath = path.join(targetFolder, `${species.ott_id}_${speciesSlug}.json`);

				// Preserve existing expert-verified records
				try {
					const existingContent = await fs.readFile(filePath, 'utf-8');
					const existing = JSON.parse(existingContent);
					if (existing.provenance?.curation_status === 'expert_verified') {
						console.log(`    -> Preserving expert-verified record: ${path.relative(process.cwd(), filePath)}`);
						processedCount++;
						continue;
					}
				} catch {
					// file doesn't exist yet, proceed with write
				}

				await fs.writeFile(filePath, JSON.stringify(record, null, 2), 'utf-8');

				console.log(`    -> Saved: ${path.relative(process.cwd(), filePath)}`);
				console.log(`    -> Primary Image  : ${record.media?.primary_image_url || 'N/A'}`);
				console.log(`    -> Images found   : ${record.media?.images?.length ?? 0}`);
				console.log(`    -> Kew POWO LSID  : ${kew?.ipni_lsid || 'N/A'}`);
				console.log(`    -> EOL Page       : ${eol ? eol.eol_url : 'N/A'}`);
				console.log(`    -> GBIF Occurrences: ${gbif?.vn_occurrence_count ?? 0}`);
				console.log(`    -> Wikidata VI    : ${wikidata?.wikipedia_vi?.title || 'N/A'}`);
				console.log(`    -> NCBI GenBank   : ${ncbi?.genbank_records_count ?? 0} sequences`);

				processedCount++;
			} catch (err) {
				errorCount++;
				console.error(`    [ERROR] Failed to crawl ${species.name}: ${err.message}`);
			}

			await sleep(RATE_CONFIG.delay_ms);
		}

		console.log(`\nBatch ${batchIdx + 1}/${totalBatches} done. Progress: ${processedCount}/${pendingSpecies.length} crawled, ${errorCount} errors.`);
	}

	console.log(`\n=== Crawl complete: ${processedCount} species processed, ${errorCount} errors ===`);
}

async function syncMapDataset() {
	console.log('\n=== Aggregating all species JSON into Map Dataset ===');
	const allSpecies = [];

	async function walkDir(dir) {
		let entries;
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}

		for (const entry of entries) {
			const fullPath = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				await walkDir(fullPath);
			} else if (entry.isFile() && entry.name.endsWith('.json')) {
				try {
					const content = await fs.readFile(fullPath, 'utf-8');
					const data = JSON.parse(content);

					const occurrencePoints = data.vietnam_distribution?.occurrence_points || [];

					const baseRecord = {
						ott_id: data.taxonomy?.ott_id,
						scientific_name: data.taxonomy?.scientific_name,
						vernacular_vi: data.taxonomy?.vernacular_names?.vi || data.taxonomy?.scientific_name,
						family: data.taxonomy?.family,
						genus: data.taxonomy?.genus,
						category: data.taxonomy?.category || (data.taxonomy?.family === 'Bambusoideae' ? 'bamboo' : 'ginger'),
						status: data.provenance?.curation_status || 'crawled_scaffold',
						wiki_url: data.cross_identifiers?.wiki_monograph_url || `/${data.taxonomy?.genus?.toLowerCase()}/${slugify(data.taxonomy?.scientific_name)}`,
						image_url: data.media?.primary_image_url || data.external_data_sources?.wikidata?.commons_image_url || 'https://images.unsplash.com/photo-1516214104703-d870798883c5?auto=format&fit=crop&w=600&q=80',
						description_vi: data.media?.description_vi || null,
						description_en: data.media?.description_en || null,
						powo_url: data.cross_identifiers?.powo_url,
						gbif_id: data.cross_identifiers?.gbif_id,
						ncbi_id: data.cross_identifiers?.ncbi_id,
						eol_id: data.cross_identifiers?.eol_id,
						region: data.vietnam_distribution?.agro_ecological_zones?.[0] || 'Toàn quốc',
						traits: {
							habit: data.phenomics?.macro_morphology?.habit?.growth_form || data.phenomics?.macro_morphology?.habit?.height_cm || 'Chưa cập nhật',
							rhizome_color: data.phenomics?.macro_morphology?.rhizome_and_roots?.internal_color_mature_core || 'Chưa cập nhật',
							rhizome_type: data.phenomics?.macro_morphology?.rhizome_and_roots?.rhizome_type || 'Chưa cập nhật',
							inflorescence_pos: data.phenomics?.macro_morphology?.inflorescence_and_flower?.position || 'Chưa cập nhật',
							anther_spurs: data.phenomics?.macro_morphology?.inflorescence_and_flower?.stamen_and_anther?.spurs_shape || 'Chưa cập nhật',
							leaf_marking: data.phenomics?.macro_morphology?.leaf?.blade?.adaxial_pattern || 'Chưa cập nhật',
							dna_marker: data.phenomics?.molecular_barcode?.gene_target || 'ITS rDNA',
							uses: data.phenomics?.phytochemistry?.traditional_uses?.[0] || 'Dược liệu & nguồn gen'
						}
					};

					if (occurrencePoints.length > 0) {
						// Emit one map entry per real occurrence point
						for (const pt of occurrencePoints) {
							const lat = pt.latitude ?? pt.decimalLatitude;
							const lng = pt.longitude ?? pt.decimalLongitude;
							if (!lat || !lng) continue;
							allSpecies.push({
								...baseRecord,
								province: pt.province || pt.stateProvince || 'Việt Nam',
								locality: pt.locality || 'Ghi nhận phân bố',
								coordinates: [lat, lng],
								elevation_m: pt.elevation_m || 0
							});
						}
					} else {
						// No real coords — emit one fallback entry so species still appears in counter
						allSpecies.push({
							...baseRecord,
							province: data.vietnam_distribution?.provinces?.[0] || 'Việt Nam',
							locality: 'Ghi nhận phân bố',
							coordinates: null,
							elevation_m: 0
						});
					}
				} catch (e) {
					console.warn(`[WARN] Failed to parse ${fullPath}:`, e.message);
				}
			}
		}
	}

	await walkDir(OUTPUT_DIR);
	console.log(`Aggregated ${allSpecies.length} total species records.`);

	await fs.mkdir(path.dirname(MAP_DATA_FILE), { recursive: true });
	const jsContent = `// PlantWiki Auto-Generated Map Dataset (Updated: ${new Date().toISOString()})\nwindow.PLANTWIKI_SPECIES = ${JSON.stringify(allSpecies, null, '\t')};\n`;
	await fs.writeFile(MAP_DATA_FILE, jsContent, 'utf-8');
	console.log(`-> Map dataset synced to: ${path.relative(process.cwd(), MAP_DATA_FILE)}`);

	// Generate static route stubs under map/ to guarantee zero 404s on static servers
	const mapDir = path.dirname(MAP_DATA_FILE);
	const indexHtmlContent = await fs.readFile(path.join(mapDir, 'index.html'), 'utf-8').catch(() => null);

	if (indexHtmlContent) {
		for (const sp of allSpecies) {
			if (sp.wiki_url && sp.wiki_url.startsWith('/')) {
				const routeRelPath = sp.wiki_url.slice(1); // remove leading slash
				const routeDir = path.join(mapDir, routeRelPath);
				await fs.mkdir(routeDir, { recursive: true });
				const routeHtmlPath = path.join(routeDir, 'index.html');
				await fs.writeFile(routeHtmlPath, indexHtmlContent, 'utf-8');
			}
		}
		console.log(`-> Generated ${allSpecies.length} static route handlers under map directory.`);
	}
}

async function runCrawler(targetInput, limit = 5) {
	console.log(`=== Resolving Taxon: "${targetInput}" ===`);
	const parsed = parseTaxonTarget(targetInput);

	let taxonInfo = null;
	let match = null;

	if (parsed.type === 'ott_id') {
		console.log(`Parsed OneZoom/OTT ID: ${parsed.ott_id}${parsed.hint_name ? ` (Hint: ${parsed.hint_name})` : ''}`);
		taxonInfo = await getTaxonInfo(parsed.ott_id).catch(() => null);
		if (taxonInfo) {
			match = {
				ott_id: taxonInfo.ott_id,
				name: taxonInfo.name,
				rank: taxonInfo.rank,
				tax_sources: taxonInfo.tax_sources || []
			};
		}
	}

	if (!match && parsed.value) {
		match = await matchTaxonName(parsed.value);
		if (match) {
			taxonInfo = await getTaxonInfo(match.ott_id).catch(() => null);
		}
	}

	if (!match || !taxonInfo) {
		console.error(`Could not resolve taxon "${targetInput}" in Open Tree of Life.`);
		return;
	}

	console.log(`Resolved: ${match.name} (Rank: ${match.rank}, OTT: ${match.ott_id})`);

	const higherRanks = ['family', 'subfamily', 'order', 'tribe', 'subgenus', 'superfamily', 'class', 'kingdom'];
	const isHigherRank = higherRanks.includes(match.rank);

	if (match.rank === 'genus') {
		const speciesList = (taxonInfo.children || []).filter((c) => c.rank === 'species');
		const pullCount = limit === 0 ? speciesList.length : Math.min(limit, speciesList.length);
		console.log(`Found ${speciesList.length} species under genus ${match.name}. Crawling ${pullCount}...`);
		await pullSpeciesList(speciesList, taxonInfo.lineage || [], pullCount);
	} else if (isHigherRank) {
		console.log(`Target is higher taxon (${match.rank}). Fetching full taxonomic subtree for OTT ID ${match.ott_id}...`);
		const subtreeSpecies = await getSubtreeSpecies(match.ott_id);
		console.log(`Discovered ${subtreeSpecies.length} children species under ${match.name} subtree.`);

		const pullCount = limit === 0 ? subtreeSpecies.length : Math.min(limit, subtreeSpecies.length);
		console.log(`Crawling ${pullCount} species records...`);
		await pullSpeciesList(subtreeSpecies, taxonInfo.lineage || [{ name: match.name, rank: match.rank, ott_id: match.ott_id }], pullCount);
	} else if (match.rank === 'species') {
		console.log(`Single species match. Crawling: ${match.name}...`);
		await pullSpeciesList([match], taxonInfo.lineage || [], 1);
	} else {
		console.log(`Processing node with ${taxonInfo.children?.length || 0} direct children...`);
		const speciesList = (taxonInfo.children || []).filter((c) => c.rank === 'species');
		if (speciesList.length > 0) {
			const pullCount = limit === 0 ? speciesList.length : Math.min(limit, speciesList.length);
			await pullSpeciesList(speciesList, taxonInfo.lineage || [], pullCount);
		} else {
			const subtreeSpecies = await getSubtreeSpecies(match.ott_id);
			if (subtreeSpecies.length > 0) {
				const pullCount = limit === 0 ? subtreeSpecies.length : Math.min(limit, subtreeSpecies.length);
				console.log(`Found ${subtreeSpecies.length} subtree species. Crawling ${pullCount}...`);
				await pullSpeciesList(subtreeSpecies, taxonInfo.lineage || [], pullCount);
			}
		}
	}

	// Automatically sync map dataset after crawling
	await syncMapDataset();
}

// -- Astro/Tina export --------------------------------------------------------
// Converts crawled species JSON into content/species/<slug>.mdx files matching
// tina/config.ts `speciesSchema`. The MDX body is assembled from
// `layout_sections` so SpeciesDetailTemplate.astro renders the sections.

const ASTRO_CONTENT_DIR = path.join(PROJECT_ROOT, 'content/species');

function yamlString(value) {
	if (value === null || value === undefined || value === '') return '';
	const s = String(value);
	if (/[:#\-\n]|^\s|\s$|["']/.test(s)) {
		return JSON.stringify(s);
	}
	return s;
}

function yamlList(values) {
	if (!values || values.length === 0) return [];
	return values.map((v) => `  - ${yamlString(v)}`);
}

function buildMdxBody(record) {
	const sections = record.layout_sections || {};
	const parts = [];
	for (const header of LAYOUT_SECTION_HEADERS) {
		const content = sections[header];
		if (!content) continue;
		parts.push(`## ${header}\n\n${content}`);
	}
	return parts.join('\n\n');
}

function recordToMdx(record) {
	const t = record.taxonomy || {};
	const ids = record.cross_identifiers || {};
	const kew = record.external_data_sources?.kew_powo || {};
	const wiki = record.external_data_sources?.wikidata || {};
	const media = record.media || {};
	const gbif = record.external_data_sources?.gbif || {};

	const scientificName = t.scientific_name || '';
	const genus = t.genus || scientificName.split(' ')[0] || '';
	// Correct epithet: everything after the genus word (e.g. "purpureum"),
	// falling back to the full name for binomials we can't split.
	const epithet = scientificName.split(' ').slice(1).join(' ') || scientificName;

	// --- family / subfamily normalization ------------------------------
	// The crawler stores the subfamily (e.g. Bambusoideae, Zingiberaceae) in
	// taxonomy.family. Map known subfamilies → their parent family so the
	// site's frontmatter is correct.
	const SUBFAMILY_TO_FAMILY = {
		bambusoideae: { family: 'Poaceae', subfamily: 'Bambusoideae' },
		zingiberaceae: { family: 'Zingiberaceae', subfamily: null }
	};
	const famKey = (t.family || '').toLowerCase();
	const famMap = SUBFAMILY_TO_FAMILY[famKey] || null;
	const familyOut = famMap ? famMap.family : (t.family || null);
	const subfamilyOut = famMap ? famMap.subfamily : null;

	// --- derived quick-fact / filter fields ----------------------------
	// The crawled data has no structured morphology, so derive coarse filter
	// values from names + descriptions so the Explorer filters aren't dead.
	const descAll = `${media.description_vi || ''} ${media.description_en || ''}`.toLowerCase();

	// regions: Vietnam from GBIF occurrences, else broad guess from description
	const regions = [];
	const occPoints = record.vietnam_distribution?.occurrence_points || [];
	const vnCount = gbif?.vn_occurrence_count || occPoints.length;
	if (vnCount > 0) regions.push('Việt Nam');
	const regionHints = [
		['đông nam á', 'Đông Nam Á'], ['southeast asia', 'Đông Nam Á'], ['asia', 'Châu Á'],
		['trung quốc', 'Trung Quốc'], ['china', 'Trung Quốc'], ['africa', 'Châu Phi'],
		['madagascar', 'Châu Phi'], ['america', 'Châu Mỹ']
	];
	for (const [needle, label] of regionHints) {
		if (descAll.includes(needle) && !regions.includes(label)) regions.push(label);
	}
	if (regions.length === 0) regions.push('Đông Nam Á');

	// climate: crude keyword estimate
	const climate = [];
	if (/nhiệt đới|tropical/.test(descAll)) climate.push('Nhiệt đới');
	if (/ôn đới|temperate/.test(descAll)) climate.push('Ôn đới');
	if (climate.length === 0 && familyOut === 'Poaceae') climate.push('Nhiệt đới');

	// growth habit / size: keyword scan of description (bamboo-specific terms)
	const growthHabit = [];
	if (/mọc bụi|clump|bụi rậm/.test(descAll)) growthHabit.push('Bụi');
	if (/mọc tản|running|rhizome.*leap|dọc|tản/.test(descAll)) growthHabit.push('Tản');
	if (growthHabit.length === 0 && familyOut === 'Poaceae') growthHabit.push('Bụi');

	const size = [];
	const heightM = (media.description_en || media.description_vi || '').match(/(\d+(?:[.,]\d+)?)\s*(?:–|-|tới|to)?\s*(\d+)?\s*m\b/);
	if (/khổng lồ|gigantic|giống lớn/.test(descAll)) size.push('Khổng lồ');
	else if (heightM) {
		const maxM = parseFloat((heightM[2] || heightM[1]).replace(',', '.'));
		if (maxM >= 20) size.push('Khổng lồ');
		else if (maxM >= 8) size.push('Lớn');
		else size.push('Vừa');
	}

	// height text for the quick-fact card
	let height = null;
	if (heightM) height = heightM[2] ? `${heightM[1]}–${heightM[2]} m` : `~${heightM[1]} m`;

	// useCards: infer from vernacular name / description keywords
	const useCards = [];
	const nameAll = `${t.vernacular_names?.vi || ''} ${t.vernacular_names?.en || ''} ${descAll}`;
	if (/măng|shoot|măng lá|food|thực phẩm|ăn/.test(nameAll)) useCards.push({ icon: '🥗', title: 'Măng', subtitle: 'Thực phẩm' });
	if (/vật liệu|construction|xây dựng|công trình|timber|dựng/.test(nameAll)) useCards.push({ icon: '🏠', title: 'Vật liệu', subtitle: 'Xây dựng' });
	if (/thủ công|craft|mỹ nghệ|đan|lót/.test(nameAll)) useCards.push({ icon: '🧵', title: 'Thủ công', subtitle: 'Đồ dùng' });
	if (/cảnh|ornamental|cây cảnh|vườn/.test(nameAll)) useCards.push({ icon: '🌿', title: 'Cảnh quan', subtitle: 'Trang trí' });
	if (/dược|thuốc|medicinal|y học/.test(nameAll)) useCards.push({ icon: '💊', title: 'Dược liệu', subtitle: 'Y học cổ truyền' });
	if (useCards.length === 0) useCards.push({ icon: '🌿', title: 'Nguồn gen', subtitle: 'Bảo tồn & nghiên cứu' });

	const frontmatter = [];
	frontmatter.push(`name: ${yamlString(scientificName || t.ott_id)}`);
	frontmatter.push(`latin: ${yamlString(scientificName)}`);
	if (t.vernacular_names?.vi) frontmatter.push(`commonNameVi: ${yamlString(t.vernacular_names.vi)}`);
	if (t.vernacular_names?.en) frontmatter.push(`commonNameEn: ${yamlString(t.vernacular_names.en)}`);
	frontmatter.push(`verified: false`);
	frontmatter.push(`photoTone: green`);
	if (media.primary_image_url) frontmatter.push(`imageUrl: ${yamlString(media.primary_image_url)}`);
	if (familyOut) frontmatter.push(`family: ${yamlString(familyOut)}`);
	if (subfamilyOut) frontmatter.push(`subfamily: ${yamlString(subfamilyOut)}`);
	if (genus) frontmatter.push(`genus: ${yamlString(genus)}`);
	frontmatter.push(`speciesEpithet: ${yamlString(epithet)}`);
	if (kew.authorship) frontmatter.push(`author: ${yamlString(kew.authorship)}`);
	const status = (t.taxonomic_status || 'ACCEPTED') === 'ACCEPTED' ? 'Accepted' : 'Doubtful';
	frontmatter.push(`nameStatus: ${status}`);
	if (Array.isArray(t.synonyms) && t.synonyms.length > 0) {
		frontmatter.push('synonyms:');
		for (const syn of t.synonyms) frontmatter.push(`  - ${yamlString(syn)}`);
	}
	// --- derived filter fields (only when meaningful) ---
	if (height) frontmatter.push(`height: ${yamlString(height)}`);
	if (size.length) frontmatter.push(`size:\n${size.map((v) => `  - ${yamlString(v)}`).join('\n')}`);
	if (growthHabit.length) frontmatter.push(`growthHabit:\n${growthHabit.map((v) => `  - ${yamlString(v)}`).join('\n')}`);
	if (climate.length) frontmatter.push(`climate:\n${climate.map((v) => `  - ${yamlString(v)}`).join('\n')}`);
	if (regions.length) frontmatter.push(`regions:\n${regions.map((v) => `  - ${yamlString(v)}`).join('\n')}`);
	frontmatter.push(`useCards:\n${useCards.map((u) => `  - icon: ${u.icon}\n    title: ${yamlString(u.title)}\n    subtitle: ${yamlString(u.subtitle)}`).join('\n')}`);

	if (media.description_en || media.description_vi) {
		frontmatter.push(`seoDescription: ${yamlString((media.description_en || media.description_vi || '').slice(0, 160))}`);
	}

	// Provenance note as plain markdown (MDX does not support <!-- --> comments
	// in the body — they break the parser and the body renders as plain text).
	const body = buildMdxBody(record);
	const provenanceLine = `> Nguồn dữ liệu: Open Tree of Life (OTT ${t.ott_id})${ids.gbif_id ? ` · GBIF ${ids.gbif_id}` : ''}${ids.powo_url ? ` · [POWO](${ids.powo_url})` : ''} — crawl ${record.provenance?.last_crawled_at?.slice(0, 10) || 'N/A'}`;
	const contentParts = [body || '_(Chưa có nội dung — cần biên tập bổ sung.)_', '', provenanceLine];

	return `---\n${frontmatter.filter(Boolean).join('\n')}\n---\n\n${contentParts.join('\n')}\n`;
}

async function exportToAstro() {
	console.log('\n=== Exporting crawled species to content/species/*.mdx ===');
	let exported = 0;
	let skipped = 0;
	let errors = 0;

	await fs.mkdir(ASTRO_CONTENT_DIR, { recursive: true });

	async function walk(dir) {
		let entries;
		try {
			entries = await fs.readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const fullPath = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				await walk(fullPath);
			} else if (entry.isFile() && entry.name.endsWith('.json')) {
				try {
					const record = JSON.parse(await fs.readFile(fullPath, 'utf-8'));
					const t = record.taxonomy || {};
					if (!t.scientific_name) {
						skipped++;
						continue;
					}
					// Match existing content naming: bambusa-vulgaris.mdx
					const slug = slugify(t.scientific_name).replace(/_/g, '-');
					const outPath = path.join(ASTRO_CONTENT_DIR, `${slug}.mdx`);

					if (fsSync.existsSync(outPath)) {
						skipped++;
						continue;
					}

					await fs.writeFile(outPath, recordToMdx(record), 'utf-8');
					console.log(`  -> ${path.relative(process.cwd(), outPath)}`);
					exported++;
				} catch (err) {
					errors++;
					console.warn(`[WARN] Failed to export ${fullPath}: ${err.message}`);
				}
			}
		}
	}

	await walk(OUTPUT_DIR);
	console.log(`\nExport complete: ${exported} files created, ${skipped} skipped (exist or no name), ${errors} errors.`);
	// Exported records carry whatever original image URL the sources offered —
	// some are 20 MB. `npm run mirror-images` re-encodes them onto the CDN.
	if (exported > 0) {
		console.log('Next: run `npm run mirror-images -- --apply` to put those photos on the CDN.');
	}
}

async function main() {
	const args = process.argv.slice(2);

	if (args.includes('--sync-map')) {
		await syncMapDataset();
		if (args.includes('--to-astro')) {
			await exportToAstro();
		}
		return;
	}

	if (args.includes('--to-astro')) {
		// Export existing crawled records without crawling again
		await exportToAstro();
		return;
	}

	const target = args[0] || 'Curcuma';
	const limitArg = args[1] || '3';
	let limit = limitArg.toLowerCase() === 'all' ? 0 : parseInt(limitArg, 10);
	if (isNaN(limit) || limit < 0) {
		console.warn(`[WARN] Invalid limit "${limitArg}", defaulting to 3`);
		limit = 3;
	}

	await runCrawler(target, limit);
}

main().catch((err) => {
	console.error('Fatal error in PlantWiki runner:', err);
	process.exit(1);
});
