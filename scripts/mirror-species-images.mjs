#!/usr/bin/env node
/**
 * mirror-species-images.mjs — one-shot mirror of species photos onto Cloudflare R2.
 *
 * The species crawler stores whatever `imageUrl` it finds first, which in practice
 * means the *original* file: iNaturalist `original.jpg` (~1.4 MB), Flickr CDN
 * captures (14–22 MB), museum scans with no resize API at all. /explorer renders
 * those thumbnails at ~590 CSS px, so the browser downloads megabytes to show a
 * postage stamp. This script downloads each unique source image once, produces
 * two web-sized variants, uploads them to R2, and rewrites exactly one line of
 * each content/species/*.mdx — `imageUrl:` — to point at the CDN.
 *
 *   bun scripts/mirror-species-images.mjs            # dry run, prints a report
 *   bun scripts/mirror-species-images.mjs --apply    # upload + rewrite frontmatter
 *
 * Idempotent: objects are keyed by sha1(source URL) and skipped when the larger
 * variant already exists on the bucket, so re-running costs one HEAD per image.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPECIES_DIR = path.join(PROJECT_ROOT, 'content/species');

const WIDTHS = [400, 800];
const MAX_BYTES = 300 * 1024;
const QUALITY_STEPS = [78, 70, 62, 54];
const CONCURRENCY = 6;
const FETCH_TIMEOUT_MS = Number(process.env.MIRROR_TIMEOUT_MS || 60_000);

// Sources that already hand out a small file — the crawler picked a proper
// thumbnail, so there is nothing to gain by re-hosting them.
const ALREADY_SMALL = /thumb\.wikimedia\.org\//;
// Tracking params the Wikipedia REST API appends to thumbnail URLs.
const TRACKING_PARAMS = /[?&]utm_(source|campaign|content)=[^&]*/g;

const APPLY = process.argv.includes('--apply');
const ONLY = readArg('--only');
const CONCURRENCY_OVERRIDE = Number(readArg('--concurrency'));

function readArg(flag) {
	const hit = process.argv.find((a) => a.startsWith(`${flag}=`));
	return hit ? hit.slice(flag.length + 1) : null;
}

// ---------------------------------------------------------------------------
// .env — minimal reader (no dependency; `bun run start` uses the same convention)
// ---------------------------------------------------------------------------
function loadEnv() {
	const file = path.join(PROJECT_ROOT, '.env');
	if (!fs.existsSync(file)) return;
	for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
		const m = /^\s*([A-Za-z_0-9]+)\s*=\s*(.*)\s*$/.exec(line);
		if (!m) continue;
		const value = m[2].trim().replace(/^["']|["']$/g, '');
		if (process.env[m[1]] === undefined) process.env[m[1]] = value;
	}
}

function config() {
	loadEnv();
	const required = ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'IMAGE_CDN_BASE_URL'];
	const missing = required.filter((k) => !process.env[k]);
	if (missing.length) {
		throw new Error(`Missing env vars: ${missing.join(', ')} — add them to .env (see .env.example).`);
	}
	return {
		endpoint: process.env.R2_ENDPOINT.replace(/\/$/, ''),
		region: process.env.R2_REGION || 'auto',
		bucket: process.env.R2_BUCKET,
		accessKeyId: process.env.R2_ACCESS_KEY_ID,
		secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
		publicBase: process.env.IMAGE_CDN_BASE_URL.replace(/\/$/, ''),
	};
}

// ---------------------------------------------------------------------------
// AWS SigV4 — R2's S3-compatible API needs a signed request for every call.
// ---------------------------------------------------------------------------
const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

function signRequest(cfg, method, objectKey, body) {
	const now = new Date();
	const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
	const dateStamp = amzDate.slice(0, 8);
	// SigV4 signs the payload hash, so PUT must hash the real body — not an empty one.
	const payloadHash = sha256Hex(body ?? '');

	const canonicalUri = `/${cfg.bucket}/${objectKey.split('/').map(encodeURIComponent).join('/')}`;
	const canonicalQuery = '';
	const canonicalHeaders =
		`host:${new URL(cfg.endpoint).host}\n` +
		`x-amz-content-sha256:${payloadHash}\n` +
		`x-amz-date:${amzDate}\n`;
	const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
	const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');

	const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
	const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');

	const kDate = hmac(`AWS4${cfg.secretAccessKey}`, dateStamp);
	const kRegion = hmac(kDate, cfg.region);
	const kService = hmac(kRegion, 's3');
	const kSigning = hmac(kService, 'aws4_request');
	const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

	return {
		url: `${cfg.endpoint}${canonicalUri}`,
		headers: {
			Authorization:
				`AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, ` +
				`SignedHeaders=${signedHeaders}, Signature=${signature}`,
			'x-amz-content-sha256': payloadHash,
			'x-amz-date': amzDate,
		},
	};
}

async function r2Head(cfg, objectKey) {
	const signed = signRequest(cfg, 'HEAD', objectKey);
	const res = await fetch(signed.url, { method: 'HEAD', headers: signed.headers });
	return res.status === 200;
}

async function r2Put(cfg, objectKey, body) {
	const signed = signRequest(cfg, 'PUT', objectKey, body);
	const res = await fetch(signed.url, {
		method: 'PUT',
		headers: { ...signed.headers, 'Content-Type': 'image/jpeg', 'Content-Length': String(body.length) },
		body,
	});
	if (!res.ok) throw new Error(`PUT ${objectKey} -> ${res.status} ${await res.text().catch(() => '')}`);
}

// ---------------------------------------------------------------------------
// Source discovery
// ---------------------------------------------------------------------------
function readSpecies() {
	return fs
		.readdirSync(SPECIES_DIR)
		.filter((f) => f.endsWith('.mdx'))
		.map((file) => {
			const full = path.join(SPECIES_DIR, file);
			const text = fs.readFileSync(full, 'utf8');
			const match = /^imageUrl:\s*"?([^"\n]+)"?\s*$/m.exec(text);
			const raw = match ? match[1].trim() : null;
			return {
				file,
				full,
				text,
				line: match ? match[0] : null,
				url: raw ? raw.replace(TRACKING_PARAMS, '').replace(/[?&]$/, '') : null,
			};
		});
}

const objectKeyFor = (url, width) => {
	const hash = crypto.createHash('sha1').update(url).digest('hex');
	return `species/${hash.slice(0, 2)}/${hash}-${width}.jpg`;
};

// ---------------------------------------------------------------------------
// Image processing
// ---------------------------------------------------------------------------
const RETRY_DELAYS_MS = [0, 1500, 4000];

async function download(url) {
	let lastError = 'unreachable';
	// Museums and Flickr ranges throttle hard; a few MB over a slow link fails
	// without a retry. Only give up once every attempt has been spent.
	for (const delay of RETRY_DELAYS_MS) {
		if (delay) await new Promise((r) => setTimeout(r, delay));
		try {
			const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'follow' });
			if (!res.ok) {
				lastError = `HTTP ${res.status}`;
				// 403/404 will not improve on retry — stop early.
				if (res.status === 403 || res.status === 404 || res.status === 410) break;
				continue;
			}
			const type = res.headers.get('content-type') || '';
			if (!type.startsWith('image/')) {
				lastError = `not an image (${type || 'unknown type'})`;
				break;
			}
			const buffer = Buffer.from(await res.arrayBuffer());
			if (!buffer.length) {
				lastError = 'empty body';
				continue;
			}
			return { ok: true, buffer };
		} catch (err) {
			lastError = err.name === 'TimeoutError' ? `timeout after ${FETCH_TIMEOUT_MS / 1000}s` : err.message;
		}
	}
	return { ok: false, reason: lastError };
}

/** Resize to `width`, stepping quality down until the file fits MAX_BYTES. */
async function makeVariant(buffer, width) {
	let current = await sharp(buffer).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
	for (const quality of QUALITY_STEPS) {
		if (current.length <= MAX_BYTES) break;
		current = await sharp(buffer).rotate().resize({ width, withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer();
	}
	return current;
}

async function mirrorOne(cfg, item, dry) {
	const largestKey = objectKeyFor(item.url, WIDTHS[WIDTHS.length - 1]);
	try {
		if (await r2Head(cfg, largestKey)) return { file: item.file, status: 'cached' };
	} catch {
		// HEAD failing is not fatal — fall through and let PUT report the truth.
	}

	const downloaded = await download(item.url);
	if (!downloaded.ok) return { file: item.file, status: 'dead', reason: downloaded.reason };

	if (dry) return { file: item.file, status: 'pending', bytes: downloaded.buffer.length };

	for (const width of WIDTHS) {
		const key = objectKeyFor(item.url, width);
		if (await r2Head(cfg, key)) continue;
		await r2Put(cfg, key, await makeVariant(downloaded.buffer, width));
	}
	return { file: item.file, status: 'uploaded', bytes: downloaded.buffer.length };
}

async function pool(items, worker) {
	const limit = Math.max(1, CONCURRENCY_OVERRIDE || CONCURRENCY);
	const results = new Array(items.length);
	let cursor = 0;
	let done = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (cursor < items.length) {
				const index = cursor++;
				results[index] = await worker(items[index]);
				done++;
				if (done % 10 === 0 || done === items.length) {
					process.stdout.write(`  ...${done}/${items.length} ảnh\r`);
				}
			}
		})
	);
	process.stdout.write('\n');
	return results;
}

// ---------------------------------------------------------------------------
// Frontmatter rewrite — exactly one line, everything else preserved.
// ---------------------------------------------------------------------------
const rewrite = (item, newUrl) => item.text.replace(item.line, `imageUrl: "${newUrl}"`);

// ---------------------------------------------------------------------------
async function main() {
	const cfg = config();
	const mode = APPLY ? 'APPLY' : 'DRY RUN';
	console.log(`\nmirror-species-images — ${mode}`);
	console.log(`bucket ${cfg.bucket} @ ${cfg.endpoint}`);
	console.log(`cdn   ${cfg.publicBase}\n`);

	let species = readSpecies();
	if (ONLY) species = species.filter((s) => s.file.includes(ONLY));

	const withImage = species.filter((s) => s.url);
	// Already mirrored — leave the CDN URL alone so re-runs are true no-ops.
	const alreadyMirrored = withImage.filter((s) => s.url.startsWith(cfg.publicBase));
	const pending = withImage.filter((s) => !s.url.startsWith(cfg.publicBase));
	const skipSmall = pending.filter((s) => ALREADY_SMALL.test(s.url));
	const toMirror = pending.filter((s) => !ALREADY_SMALL.test(s.url));
	const unique = [...new Set(toMirror.map((s) => s.url))];

	console.log(`tổng file .mdx      : ${species.length}`);
	console.log(`có imageUrl         : ${withImage.length}`);
	console.log(`đã trên CDN         : ${alreadyMirrored.length}`);
	console.log(`bỏ qua (đã nhỏ)     : ${skipSmall.length}`);
	console.log(`cần mirror          : ${toMirror.length} file / ${unique.length} URL duy nhất`);
	console.log(`kích cướt           : ${WIDTHS.join(' + ')}px, ≤ ${MAX_BYTES / 1024} KB\n`);

	const tally = { cached: 0, uploaded: 0, pending: 0, dead: 0, error: 0 };
	const results = await pool(unique, (url) =>
		mirrorOne(cfg, { file: url, url }, !APPLY).catch((err) => ({ file: url, status: 'error', reason: err.message }))
	);
	const byUrl = new Map(results.map((r) => [r.file, r]));
	for (const r of results) tally[r.status] = (tally[r.status] || 0) + 1;

	if (!APPLY) {
		console.log('KẾT QUẢ (chưa ghi gì):');
		console.log(`  đã có trên R2   : ${tally.cached}`);
		console.log(`  sẽ upload       : ${tally.pending}`);
		console.log(`  URL chết/hỏng   : ${tally.dead}`);
		console.log(`  lỗi             : ${tally.error}`);
		if (tally.pending) console.log(`\n  dung lượng tải về: ${(results.reduce((s, r) => s + (r.bytes || 0), 0) / 1e9).toFixed(2)} GB`);
		if (tally.dead) {
			console.log('\n  các URL sẽ bị xoá imageUrl (loài hiện placeholder 🎋):');
			for (const r of results.filter((x) => x.status === 'dead')) console.log(`    ${r.file}  (${r.reason})`);
		}
		if (tally.error) {
			console.log('\n  lỗi:');
			for (const r of results.filter((x) => x.status === 'error')) console.log(`    ${r.file}  ${r.reason}`);
		}
		console.log('\nChạy lại với --apply để upload và ghi vào content/.');
		return;
	}

	let rewritten = 0;
	let dropped = 0;
	let keptSmall = 0;
	let keptMirrored = 0;
	let untouched = 0;
	for (const item of species) {
		if (!item.url || item.url.startsWith(cfg.publicBase)) {
			if (item.url) keptMirrored++;
			continue;
		}
		if (ALREADY_SMALL.test(item.url)) {
			keptSmall++;
			continue;
		}
		const result = byUrl.get(item.url);
		if (!result) continue;
		if (result.status === 'uploaded' || result.status === 'cached') {
			fs.writeFileSync(item.full, rewrite(item, `${cfg.publicBase}/${objectKeyFor(item.url, WIDTHS[WIDTHS.length - 1])}`));
			rewritten++;
		} else if (result.status === 'dead') {
			// Only a confirmed-unreachable URL may lose its photo. A transport error
			// must never delete frontmatter — keep it and retry on the next run.
			fs.writeFileSync(item.full, item.text.replace(item.line, ''));
			dropped++;
		} else {
			untouched++;
		}
	}

	console.log(`ghi imageUrl -> R2   : ${rewritten}`);
	console.log(`giữ URL nhỏ sẵn     : ${keptSmall}`);
	console.log(`giữ URL CDN         : ${keptMirrored}`);
	console.log(`xoá imageUrl (chết) : ${dropped}`);
	console.log(`giữ nguyên (lỗi mạng): ${untouched}`);
	console.log(`upload mới          : ${tally.uploaded} · đã có sẵn: ${tally.cached} · lỗi: ${tally.error}`);
	console.log('\nXong. Chạy `bun run build` để áp dụng lên site.');
}

main().catch((err) => {
	console.error('\nFatal:', err.message);
	process.exit(1);
});