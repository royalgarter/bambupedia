#!/usr/bin/env node

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const SPECIES_DIR = path.join(PROJECT_ROOT, 'data/plantwiki/species');
const SYSTEM_PROMPT_PATH = path.join(PROJECT_ROOT, 'tasks/phenomics_extraction.md');

const BASE_URL = 'https://generativelanguage.googleapis.com';
const DEFAULT_MODEL = 'gemini-2.5-flash';

// ── Helpers ──────────────────────────────────────────────────────────────────

async function apiRequest(url, options = {}, apiKey = process.env.GEMINI_API_KEY) {
	const finalUrl = new URL(url);
	if (!finalUrl.searchParams.has('key')) {
		finalUrl.searchParams.append('key', apiKey);
	}
	if (options.headers?.['Content-Type'] === 'application/json' && typeof options.body === 'object') {
		options.body = JSON.stringify(options.body);
	}
	const res = await fetch(finalUrl.toString(), options);
	if (!res.ok) {
		const text = await res.text();
		throw new Error(`API ${res.status} ${res.statusText}: ${text}`);
	}
	return res.json();
}

function printHelp() {
	console.log(`
Usage: plantwiki-phenomics <pdf_path> <species_identifier> [options]

Extract phenomics/phenotyping data from a scientific paper (PDF) and merge
it into the species JSON record.

Arguments:
  pdf_path               Path to the scientific paper PDF
  species_identifier     Species name (e.g. "Zingiber zerumbet") or OTT ID (e.g. 3946339)

Options:
  --model, -m <model>    Gemini model to use (default: ${DEFAULT_MODEL})
  --key, -k <key>        Gemini API Key (or set GEMINI_API_KEY env var)
  --output, -o <path>    Write extracted JSON to file instead of merging
  --dry-run              Show what would be merged without writing
  --force                Overwrite existing phenomics data (default: skip if non-null fields exist)
  --verbose, -v          Show detailed API logs
  --help, -h             Show this help message

Examples:
  # Extract from a PDF and merge into species record
  node cli/plantwiki-phenomics.js paper.pdf "Zingiber zerumbet"

  # Extract and save to separate file (don't merge)
  node cli/plantwiki-phenomics.js paper.pdf 3946339 --output phenomics.json

  # Dry run — show what would change
  node cli/plantwiki-phenomics.js paper.pdf "Zingiber zerumbet" --dry-run
`);
}

// ── Gemini File Upload ───────────────────────────────────────────────────────

async function uploadPdfToGemini(apiKey, filePath, verbose) {
	const stats = await fs.stat(filePath);
	const fileSize = stats.size;
	const displayName = path.basename(filePath);

	if (verbose) console.log(`[Upload] Uploading "${displayName}" (${(fileSize / 1024 / 1024).toFixed(1)} MB)...`);

	// 1. Start resumable upload
	const initialRes = await fetch(`${BASE_URL}/upload/v1beta/files?key=${apiKey}`, {
		method: 'POST',
		headers: {
			'X-Goog-Upload-Protocol': 'resumable',
			'X-Goog-Upload-Command': 'start',
			'X-Goog-Upload-Header-Content-Length': fileSize.toString(),
			'X-Goog-Upload-Header-Content-Type': 'application/pdf',
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({ file: { display_name: displayName } })
	});

	if (!initialRes.ok) {
		const text = await initialRes.text();
		throw new Error(`Upload start failed: ${initialRes.status} — ${text}`);
	}

	const uploadUrl = initialRes.headers.get('x-goog-upload-url');
	if (!uploadUrl) throw new Error('No upload URL returned');

	// 2. Upload bytes
	const fileContent = await fs.readFile(filePath);
	const uploadRes = await fetch(uploadUrl, {
		method: 'POST',
		headers: {
			'Content-Length': fileSize.toString(),
			'X-Goog-Upload-Offset': '0',
			'X-Goog-Upload-Command': 'upload, finalize'
		},
		body: fileContent
	});

	if (!uploadRes.ok) {
		const text = await uploadRes.text();
		throw new Error(`Upload failed: ${uploadRes.status} — ${text}`);
	}

	const resJson = await uploadRes.json();
	const rawName = resJson.file.name; // e.g. files/xxxxx
	const fileUri = rawName.startsWith('http') ? rawName : `https://generativelanguage.googleapis.com/v1beta/${rawName}`;
	if (verbose) console.log(`[Upload] Success: ${fileUri}`);
	return fileUri;
}

// ── Gemini Generate Content ──────────────────────────────────────────────────

async function extractPhenomics(apiKey, fileUri, systemPrompt, speciesName, model, verbose) {
	const url = `${BASE_URL}/v1beta/models/${model}:generateContent`;

	const userPrompt = `Extract phenomics data for the species "${speciesName}" from the attached scientific paper.

If the paper describes multiple species, focus on the one matching "${speciesName}".
If the paper is a genus/family overview, extract data specifically for "${speciesName}".
If no data is available for "${speciesName}", return an empty JSON object with all null values.`;

	const body = {
		contents: [
			{
				parts: [
					{ text: systemPrompt + '\n\n---\n\n' + userPrompt },
					{ file_data: { mime_type: 'application/pdf', file_uri: fileUri } }
				]
			}
		],
		generationConfig: {
			temperature: 0.1,
			maxOutputTokens: 16384,
			responseMimeType: 'application/json'
		}
	};

	if (verbose) {
		console.log('[Request] Sending PDF to Gemini...');
	}

	const res = await apiRequest(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body
	});

	const candidate = res.candidates?.[0];
	if (!candidate?.content?.parts) {
		throw new Error('No content in Gemini response: ' + JSON.stringify(res, null, 2));
	}

	const text = candidate.content.parts.map((p) => p.text).join('');
	if (verbose) console.log('[Response] Raw length:', text.length);

	// Parse JSON from response
	let extracted;
	try {
		extracted = JSON.parse(text);
	} catch {
		// Try to find JSON block in markdown
		const jsonMatch = text.match(/```json\n([\s\S]*?)\n```/);
		const jsonStr = jsonMatch ? jsonMatch[1] : text;
		try {
			// Fix trailing commas (common Gemini output issue)
			let cleaned = jsonStr.replace(/,\s*([}\]])/g, '$1');
			// Fix unescaped newlines in string values
			cleaned = cleaned.replace(/"([^"]*)"/g, (match) => {
				return match.replace(/\n/g, '\\n');
			});
			extracted = JSON.parse(cleaned);
		} catch (parseErr) {
			// Save raw response for debugging
			const debugPath = '/tmp/plantwiki_gemini_raw.json';
			await fs.writeFile(debugPath, text, 'utf-8');
			throw new Error(`Failed to parse JSON from Gemini response (saved to ${debugPath}): ${parseErr.message}\n\nFirst 500 chars:\n${text.slice(0, 500)}`);
		}
	}

	return extracted;
}

// ── Species File Finder ──────────────────────────────────────────────────────

async function findSpeciesFile(identifier) {
	// Try OTT ID match first (numeric)
	if (/^\d+$/.test(identifier)) {
		const ottId = parseInt(identifier, 10);
		const { stdout } = await execAsync(`find "${SPECIES_DIR}" -name '${ottId}_*.json' | head -5`);
		const files = stdout.trim().split('\n').filter(Boolean);
		if (files.length === 1) return files[0];
		if (files.length > 1) {
			console.log(`Multiple files match OTT ${ottId}:`);
			files.forEach((f) => console.log(`  ${path.relative(PROJECT_ROOT, f)}`));
			return files[0]; // pick first
		}
		return null;
	}

	// Try name match — search all species files
	const slug = identifier.toLowerCase().replace(/[\s_]+/g, '_');
	const { stdout } = await execAsync(`grep -rl '"scientific_name": "${identifier}"' "${SPECIES_DIR}" 2>/dev/null | head -5`);
	const files = stdout.trim().split('\n').filter(Boolean);
	if (files.length === 1) return files[0];
	if (files.length > 1) {
	console.log(`Multiple files match "${identifier}":`);
	files.forEach((f) => console.log(`  ${path.relative(PROJECT_ROOT, f)}`));
	return files[0];
	}

	// Fallback: fuzzy search by filename
	const { stdout: fuzzy } = await execAsync(`find "${SPECIES_DIR}" -iname '*${slug}*' -name '*.json' | head -5`);
	const fuzzyFiles = fuzzy.trim().split('\n').filter(Boolean);
	return fuzzyFiles[0] || null;
}

// Simple exec helper
async function execAsync(cmd) {
	const { exec } = await import('node:child_process');
	return new Promise((resolve, reject) => {
		exec(cmd, (err, stdout, stderr) => {
			if (err) return reject(err);
			resolve({ stdout, stderr });
		});
	});
}

// ── Merge Logic ──────────────────────────────────────────────────────────────

function deepMergePhenomics(existing, extracted) {
	const result = JSON.parse(JSON.stringify(existing)); // deep clone

	for (const [section, data] of Object.entries(extracted)) {
		if (!result[section]) {
			result[section] = data;
			continue;
		}
		result[section] = mergeSection(result[section], data);
	}

	return result;
}

function mergeSection(target, source) {
	if (typeof source !== 'object' || source === null) return source ?? target;

	const result = { ...target };
	for (const [key, value] of Object.entries(source)) {
		if (value === null || value === undefined) {
			// Don't overwrite existing non-null with null
			continue;
		}
		if (Array.isArray(value)) {
			if (value.length > 0) {
				const existing = Array.isArray(result[key]) ? result[key] : [];
				result[key] = mergeArrays(existing, value);
			}
		} else if (typeof value === 'object') {
			result[key] = mergeSection(result[key] || {}, value);
		} else {
			// Scalar: overwrite only if target is null/empty
			if (result[key] === null || result[key] === undefined || result[key] === '') {
				result[key] = value;
			}
		}
	}
	return result;
}

/** Merge two arrays, deduplicating intelligently. */
function mergeArrays(existing, incoming) {
	// If both are strings, deduplicate case-insensitively
	const allStrings = [...existing, ...incoming].every((v) => typeof v === 'string');
	if (allStrings) {
		const seen = new Set();
		const result = [];
		for (const item of existing) {
			const key = item.toLowerCase().trim();
			if (!seen.has(key)) {
				seen.add(key);
				result.push(item);
			}
	}
		for (const item of incoming) {
			const key = item.toLowerCase().trim();
			if (!seen.has(key)) {
				seen.add(key);
				result.push(item);
			}
	}
		return result;
	}

	// If both are objects, deduplicate by a key field
	const allObjects = [...existing, ...incoming].every((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
	if (allObjects) {
		const getKey = (obj) => {
			// Try common key fields
			for (const k of ['name', 'accession', 'activity', 'use', 'title']) {
				if (obj[k]) return String(obj[k]).toLowerCase().trim();
			}
			return JSON.stringify(obj);
		};
		const seen = new Set();
		const result = [];
		for (const item of [...existing, ...incoming]) {
			const key = getKey(item);
			if (!seen.has(key)) {
				seen.add(key);
				result.push(item);
			}
	}
		return result;
	}

	// Mixed types (strings + objects): prefer objects, deduplicate strings
	const stringItems = [];
	const objectItems = [];
	for (const item of existing) {
		if (typeof item === 'string') stringItems.push(item);
		else if (typeof item === 'object' && item !== null) objectItems.push(item);
	}
	for (const item of incoming) {
		if (typeof item === 'string') stringItems.push(item);
		else if (typeof item === 'object' && item !== null) objectItems.push(item);
	}

	// Deduplicate strings case-insensitively
	const seenStrings = new Set();
	const dedupedStrings = [];
	for (const s of stringItems) {
		const key = s.toLowerCase().trim();
		if (!seenStrings.has(key)) {
			seenStrings.add(key);
			dedupedStrings.push(s);
		}
	}

	// Deduplicate objects by key field
	const seenKeys = new Set();
	const dedupedObjects = [];
	for (const obj of objectItems) {
		const key = (() => {
			for (const k of ['name', 'accession', 'activity', 'use', 'title']) {
				if (obj[k]) return String(obj[k]).toLowerCase().trim();
			}
			return JSON.stringify(obj);
		})();
		if (!seenKeys.has(key)) {
			seenKeys.add(key);
			dedupedObjects.push(obj);
		}
	}

	// Prefer objects over strings: if we have object versions, drop the string versions
	if (dedupedObjects.length > 0 && dedupedStrings.length > 0) {
		return dedupedObjects;
	}
	return [...dedupedStrings, ...dedupedObjects];
}

// ── Cleanup ──────────────────────────────────────────────────────────────────

async function deleteGeminiFile(apiKey, fileUri, verbose) {
	try {
		// fileUri may be full URL or just files/xxxxx
		const deleteUrl = fileUri.startsWith('http')
			? `${fileUri}?key=${apiKey}`
			: `${BASE_URL}/upload/v1beta/${fileUri}?key=${apiKey}`;
		await fetch(deleteUrl, { method: 'DELETE' });
		if (verbose) console.log(`[Cleanup] Deleted: ${fileUri}`);
	} catch {
		if (verbose) console.warn(`[Cleanup] Failed to delete ${fileUri}`);
	}
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
	const args = process.argv.slice(2);

	if (args.includes('--help') || args.includes('-h') || args.length === 0) {
		printHelp();
		return;
	}

	// Parse flags
	const flags = {};
	const positional = [];
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--model' || args[i] === '-m') { flags.model = args[++i]; }
		else if (args[i] === '--key' || args[i] === '-k') { flags.key = args[++i]; }
		else if (args[i] === '--output' || args[i] === '-o') { flags.output = args[++i]; }
		else if (args[i] === '--dry-run') { flags.dryRun = true; }
		else if (args[i] === '--force') { flags.force = true; }
		else if (args[i] === '--verbose' || args[i] === '-v') { flags.verbose = true; }
		else if (!args[i].startsWith('-')) { positional.push(args[i]); }
	}

	const pdfPath = positional[0];
	const speciesId = positional[1];

	if (!pdfPath || !speciesId) {
		console.error('Error: Both <pdf_path> and <species_identifier> are required.');
		printHelp();
		process.exit(1);
	}

	const apiKey = flags.key || process.env.GEMINI_API_KEY;
	if (!apiKey) {
		console.error('Error: GEMINI_API_KEY is required. Set it in environment or use --key.');
		process.exit(1);
	}

	const model = flags.model || DEFAULT_MODEL;
	const verbose = flags.verbose;

	// Validate PDF exists
	try {
		await fs.access(pdfPath);
	} catch {
		console.error(`Error: PDF not found: ${pdfPath}`);
		process.exit(1);
	}

	// 1. Upload PDF to Gemini
	console.log(`\n=== Phenomics Extraction ===`);
	console.log(`PDF: ${pdfPath}`);
	console.log(`Species: ${speciesId}`);
	console.log(`Model: ${model}\n`);

	const fileUri = await uploadPdfToGemini(apiKey, pdfPath, verbose);

	try {
		// 2. Load system prompt
		const systemPrompt = await fs.readFile(SYSTEM_PROMPT_PATH, 'utf-8');

		// 3. Extract phenomics
		console.log('[Extract] Analyzing PDF with Gemini...');
		const extracted = await extractPhenomics(apiKey, fileUri, systemPrompt, speciesId, model, verbose);

		// Count non-null fields
		const fieldCount = countNonNullFields(extracted);
		console.log(`[Extract] Found ${fieldCount} non-null fields.`);

		if (flags.output) {
			// Save to separate file
			await fs.writeFile(flags.output, JSON.stringify(extracted, null, 2), 'utf-8');
			console.log(`\n-> Saved extracted phenomics to: ${flags.output}`);
			return;
		}

		// 4. Find species file
		const speciesFile = await findSpeciesFile(speciesId);
		if (!speciesFile) {
			console.error(`\nError: No species record found for "${speciesId}".`);
			console.error('Crawl the species first with: node cli/plantwiki.js <species> 1');
			console.error('Or use --output to save extracted data to a file.');
			process.exit(1);
		}

		console.log(`[Merge] Target: ${path.relative(PROJECT_ROOT, speciesFile)}`);

		// 5. Load existing record
		const existing = JSON.parse(await fs.readFile(speciesFile, 'utf-8'));

		// Check if phenomics already has data
		if (!flags.force && hasPhenomicsData(existing.phenomics)) {
			console.log('\n[Skip] Species record already has phenomics data.');
			console.log('Use --force to overwrite, or --output to save separately.');
			return;
		}

		if (flags.dryRun) {
			console.log('\n[Dry Run] Would merge:');
			console.log(JSON.stringify(extracted, null, 2).slice(0, 2000));
			if (JSON.stringify(extracted).length > 2000) console.log('  ... (truncated)');
			return;
		}

		// 6. Snapshot before merge for comparison
		const beforeCount = countNonNullFields(existing.phenomics);

		// 7. Merge
		existing.phenomics = deepMergePhenomics(existing.phenomics, extracted);
		existing.provenance.last_crawled_at = new Date().toISOString();

		// 8. Write
		await fs.writeFile(speciesFile, JSON.stringify(existing, null, 2), 'utf-8');
		const afterCount = countNonNullFields(existing.phenomics);
		const newFields = afterCount - beforeCount;
		console.log(`\n-> Updated: ${path.relative(PROJECT_ROOT, speciesFile)}`);
		console.log(`-> Phenomics: ${beforeCount} existing → ${afterCount} total (+${newFields} new)`);

	} finally {
		// Cleanup uploaded file
		await deleteGeminiFile(apiKey, fileUri, verbose);
	}
}

function countNonNullFields(obj) {
	let count = 0;
	if (!obj || typeof obj !== 'object') return count;
	for (const [, value] of Object.entries(obj)) {
		if (value === null || value === undefined) continue;
		if (Array.isArray(value)) {
			if (value.length > 0) count++;
		} else if (typeof value === 'object') {
			count += countNonNullFields(value);
		} else {
			count++;
		}
	}
	return count;
}

function hasPhenomicsData(phenomics) {
	if (!phenomics) return false;
	// Check if any major section has non-null data
	for (const section of Object.values(phenomics)) {
		if (typeof section === 'object' && section !== null) {
			for (const value of Object.values(section)) {
				if (value !== null && value !== undefined) {
					if (Array.isArray(value) && value.length > 0) return true;
					if (typeof value === 'object' && value !== null) {
						for (const v of Object.values(value)) {
							if (v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)) return true;
						}
					} else if (typeof value !== 'object') {
						return true;
					}
				}
			}
		}
	}
	return false;
}

main().catch((err) => {
	console.error('Fatal error:', err.message);
	process.exit(1);
});
