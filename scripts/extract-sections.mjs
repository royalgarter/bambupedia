#!/usr/bin/env node
/**
 * extract-sections.mjs — turn cached source text into the 7 species body
 * sections (docs/.plan/seven-sections.md).
 *
 * Input : .data/sources/<slug>/*.txt   (scripts/fetch-sources.mjs)
 * Output: .data/sections/<slug>.json   (cache)  +  content/species/<slug>.mdx
 *
 * Two Gemini calls per species keep each response small and give every call
 * only the sources that can answer it:
 *   gross → Sinh thái & phân bố · Công dụng · Hình thái · DNA Barcode
 *   micro → Hình thái giải phẫu · Bột dược liệu · Dược lý
 *
 * The model output is not trusted: every bullet must carry a `quote` found
 * verbatim in the source bundle, and every number in a bullet must appear in
 * that quote. Anything else is dropped, so a section with no evidence stays
 * empty (the Astro template hides empty sections) instead of being invented.
 *
 * Usage:
 *   node scripts/extract-sections.mjs --list .data/pilot.txt
 *   node scripts/extract-sections.mjs --list .data/pilot.txt --write --concurrency 4
 *   node scripts/extract-sections.mjs --names "Zingiber zerumbet" --write --force
 */

import { readFile, writeFile, mkdir, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONTENT_DIR = path.join(ROOT, 'content', 'species');
const SOURCE_DIR = path.join(ROOT, '.data', 'sources');
const SECTION_DIR = path.join(ROOT, '.data', 'sections');
const BASE_URL = 'https://generativelanguage.googleapis.com';
// Alias rather than a pinned version: gemini-2.5-flash retired for new keys.
const DEFAULT_MODEL = 'gemini-flash-latest';
const TODAY = new Date().toISOString().slice(0, 10);

/** Contract with src/components/SpeciesDetailTemplate.astro — order matters. */
export const HEADERS = [
	'Sinh thái & phân bố',
	'Công dụng',
	'Hình thái',
	'Hình thái giải phẫu',
	'Bột dược liệu',
	'Dược lý',
	'DNA Barcode / Fingerprinpt',
];

const GROSS = ['Sinh thái & phân bố', 'Công dụng', 'Hình thái', 'DNA Barcode / Fingerprinpt'];
const MICRO = ['Hình thái giải phẫu', 'Bột dược liệu', 'Dược lý'];

const GROSS_SOURCES = ['wikipedia-en', 'wikipedia-vi', 'pfaf', 'utp', 'ncbi', 'bold'];
const MICRO_SOURCES = ['epmc-uses', 'epmc-anatomy', 'epmc-anatomy-ft', 'epmc-powder', 'epmc-powder-ft', 'epmc-pharmacology'];
const SOURCE_LIMIT = 18000;

const SOURCE_LABEL = {
	'wikipedia-en': 'Wikipedia (en)',
	'wikipedia-vi': 'Wikipedia (vi)',
	pfaf: 'Plants For A Future',
	utp: 'Useful Tropical Plants',
	ncbi: 'NCBI Nucleotide',
	bold: 'BOLD Systems',
	'epmc-uses': 'Europe PMC',
	'epmc-anatomy': 'Europe PMC',
	'epmc-anatomy-ft': 'Europe PMC (full text)',
	'epmc-powder': 'Europe PMC',
	'epmc-powder-ft': 'Europe PMC (full text)',
	'epmc-pharmacology': 'Europe PMC',
};

/**
 * Convert a machine/API source URL into the human page it represents.
 * Unknown URLs pass through unchanged (pfaf, tropical.theferns.info …).
 */
export function humanUrl(raw) {
	let u;
	try {
		u = new URL(raw);
	} catch {
		return raw;
	}
	// Wikipedia action API → article page
	if (/^[a-z]{2,3}\.wikipedia\.org$/.test(u.hostname) && u.pathname === '/w/api.php') {
		const title = u.searchParams.get('titles');
		if (title) return `https://${u.hostname}/wiki/${title.replace(/ /g, '_')}`;
	}
	// Europe PMC REST search → UI search page
	if (u.hostname === 'www.ebi.ac.uk' && u.pathname.startsWith('/europepmc/webservices/rest/search')) {
		const q = u.searchParams.get('query');
		if (q) return `https://europepmc.org/search?query=${encodeURIComponent(q)}`;
	}
	// NCBI E-utilities esearch → nucleotide search UI
	if (u.hostname === 'eutils.ncbi.nlm.nih.gov' && u.pathname.includes('esearch.fcgi')) {
		const term = u.searchParams.get('term');
		const db = u.searchParams.get('db') || 'nuccore';
		if (term) return `https://www.ncbi.nlm.nih.gov/${db}/?term=${encodeURIComponent(term)}`;
	}
	return raw;
}

/** Human-readable label for a source URL (by host). */
export function labelForUrl(raw) {
	let host = '';
	try {
		host = new URL(raw).hostname;
	} catch {
		return 'Nguồn';
	}
	const map = {
		'en.wikipedia.org': 'Wikipedia (en)',
		'vi.wikipedia.org': 'Wikipedia (vi)',
		'www.ebi.ac.uk': 'Europe PMC',
		'europepmc.org': 'Europe PMC',
		'eutils.ncbi.nlm.nih.gov': 'NCBI Nucleotide',
		'www.ncbi.nlm.nih.gov': 'NCBI Nucleotide',
		'pfaf.org': 'Plants For A Future',
		'tropical.theferns.info': 'Useful Tropical Plants',
		'www.boldsystems.org': 'BOLD Systems',
		'portal.boldsystems.org': 'BOLD Systems',
	};
	return map[host] || host.replace(/^www\./, '');
}

/** One footer entry: `[Label](human-page-url)`. */
export function sourceLink(raw) {
	return `[${labelForUrl(raw)}](${humanUrl(raw)})`;
}

const SECTION_BRIEF = {
	'Sinh thái & phân bố': 'sinh cảnh (rừng, độ cao, đất, khí hậu), vùng phân bố tự nhiên theo quốc gia/tỉnh',
	'Công dụng': 'công dụng thực phẩm, dược liệu, thủ công, nghi lễ; bộ phận dùng; cách chế biến',
	'Hình thái': 'dạng sống, thân/giả thân, lá, cụm hoa, hoa, quả, thân rễ kèm kích thước đo được',
	'Hình thái giải phẫu': 'đặc điểm giải phẫu: khí khổng, biểu bì, lông, mô cứng, bó mạch, cấu tạo rễ/thân rễ',
	'Bột dược liệu': 'đặc điểm bột: màu, mùi, vị, hạt tinh bột, tế bào tinh dầu, calci oxalat, sợi, độ tro, dấu vân tay',
	'Dược lý': 'hoạt chất, tác dụng dược lý, cơ chế, kết quả in vitro/in vivo, độc tính',
	'DNA Barcode / Fingerprinpt': 'chỉ thị phân tử (ITS, matK, rbcL, psbA-trnH…) kèm mã số GenBank, số mẫu BOLD/BIN',
};

const SYSTEM_PROMPT = `Bạn là chuyên gia thực vật học và dược liệu học, viết nội dung bách khoa toàn thư tiếng Việt cho website về tre trúc và họ Gừng.

Bạn nhận được các đoạn văn bản thô (SOURCES) thu thập từ Wikipedia, Plants For A Future, Useful Tropical Plants, Europe PMC, NCBI Nucleotide và BOLD Systems về MỘT loài. Hãy viết lại thành các mục của hồ sơ loài.

QUY TẮC BẮT BUỘC:
1. Chỉ dùng thông tin có trong SOURCES. Không thêm kiến thức bên ngoài, không suy đoán, không bịa số liệu hay tên hợp chất.
2. Mỗi bullet phải kèm "quote": một đoạn trích NGUYÊN VĂN (copy chính xác từng ký tự, không sửa, không dịch) trong SOURCES làm bằng chứng. Bullet không có quote hợp lệ sẽ bị loại tự động.
3. Mọi con số trong "text" phải xuất hiện trong "quote" của chính bullet đó. Không làm tròn, không đổi đơn vị.
4. Nếu SOURCES không có thông tin cho một mục: trả về mục đó với "paragraph": "" và "bullets": []. TUYỆT ĐỐI không viết chung chung để lấp chỗ trống.
5. Văn phong: tiếng Việt, khách quan, cô đọng, câu hoàn chỉnh. Giữ tên khoa học và thuật ngữ Latin trong ngoặc khi cần. Không dùng markdown, không dùng tiêu đề con.
6. "paragraph": 1 đoạn 2–5 câu (tối đa 800 ký tự) tóm tắt mục. "bullets": 0–6 gạch đầu dòng, mỗi dòng tối đa 240 ký tự.
7. "source": chọn đúng nhãn của nguồn chứa quote, trong danh sách: ${[...new Set(Object.values(SOURCE_LABEL))].join(' · ')}.

Định dạng trả về (JSON hợp lệ, không kèm markdown):
{"sections":[{"header":"<đúng tên mục>","paragraph":"...","bullets":[{"text":"...","quote":"...","source":"..."}]}]}`;

// ── Pure helpers (unit-tested by tests/sections.test.mjs) ────────────────────

const normalise = (s) => String(s).replace(/\s+/g, ' ').replace(/[\u00ad\u200b]/g, '').trim().toLowerCase();

// Digits only, separators dropped, so Vietnamese "0,6 m" matches source "0.6 m".
function numbersIn(s) {
	return [...String(s).matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => m[0].replace(/[.,]/g, ''));
}

/**
 * Drop every bullet whose evidence quote is not verbatim in the bundle, and
 * every bullet whose digits do not occur in its own quote.
 */
export function validateBullets(bullets, bundle) {
	const haystack = normalise(bundle);
	const kept = [];
	const dropped = { noQuote: 0, quoteMissing: 0, numberMissing: 0 };
	for (const b of bullets || []) {
		if (!b || typeof b.text !== 'string' || typeof b.quote !== 'string' || normalise(b.quote).length < 20) { dropped.noQuote++; continue; }
		if (!haystack.includes(normalise(b.quote))) { dropped.quoteMissing++; continue; }
		const quoteDigits = new Set(numbersIn(b.quote));
		if (numbersIn(b.text).some((n) => !quoteDigits.has(n))) { dropped.numberMissing++; continue; }
		kept.push({ text: b.text.trim(), quote: b.quote.trim(), source: SOURCE_LABEL[b.source] ? b.source : null });
	}
	return { kept, dropped };
}

/** Vietnamese typography: "28°c" → "28 °C", "2,000 mét" → "2.000 mét", "15cm" → "15 cm". */
export function normaliseUnits(text) {
	return String(text)
		.replace(/\s*°\s*c\b/gi, ' °C')
		.replace(/(\d)(mm|cm|km|nm|µm|mg|kg|ml|bp|ha)\b/g, '$1 $2')
		.replace(/\b\d{1,3}(?:,\d{3})+\b/g, (n) => n.replace(/,/g, '.'));
}

export function renderSection(header, section, urls) {
	const paragraph = normaliseUnits(section.paragraph?.trim() || '');
	const bullets = section.bullets || [];
	if (!paragraph && !bullets.length) return '';
	const lines = [`## ${header}`, '', paragraph];
	if (bullets.length) {
		lines.push('');
		for (const b of bullets) lines.push(`- ${normaliseUnits(b.text)}${b.source ? ` (Nguồn: ${SOURCE_LABEL[b.source]})` : ''}`);
	}
	if (urls.length) lines.push('', `> Nguồn: ${[...new Set(urls)].map(sourceLink).join(' · ')} — ${TODAY}`);
	return lines.join('\n');
}

/** Split an MDX body on `## ` headers, keeping section order. */
export function splitSections(body) {
	const out = [];
	let current = { header: null, lines: [] };
	for (const line of body.split(/\r?\n/)) {
		const m = line.match(/^##\s+(.*)$/);
		if (m) {
			if (current.header !== null) out.push({ header: current.header, content: current.lines.join('\n').trim() });
			current = { header: m[1].trim(), lines: [] };
		} else if (current.header !== null) {
			current.lines.push(line);
		}
	}
	if (current.header !== null) out.push({ header: current.header, content: current.lines.join('\n').trim() });
	return out;
}

/**
 * Insert/replace sections in a body. Non-empty sections are kept unless
 * `force`; unknown headers are preserved after the canonical seven.
 */
/**
 * True when a section holds only crawler metadata (field lines, GBIF links,
 * record bullets, source footer) — no prose, so nothing authored is lost by
 * replacing it. Any ordinary sentence makes it false and the text is kept.
 */
export function isCrawlerMetadata(content) {
	const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
	if (!lines.length || !lines.some((l) => /^> .*crawl \d{4}-\d{2}-\d{2}/.test(l))) return false;
	return lines.every((l) => /^(\*\*[^*]+:\*\*|\[.*\]\(https?:\/\/|- |\*\*Ghi nhận)/.test(l) || /^> /.test(l));
}

/** Renderer output starts with its own `## Header` line; the splicer wants bare content. */
function stripHeader(text, header) {
	const [first, ...rest] = text.split('\n');
	if (first.trim() !== `## ${header}`) return text.trim();
	return rest.join('\n').trim();
}

export function spliceSections(body, rendered, { force = false, replace = [] } = {}) {
	const existing = splitSections(body);
	const byHeader = new Map(existing.map((s) => [s.header, s.content]));
	const changed = [];
	for (const header of HEADERS) {
		const incoming = stripHeader(rendered[header] || '', header);
		if (!incoming) continue;
		const old = byHeader.get(header) || '';
		if (old && !force && !replace.includes(header) && !isCrawlerMetadata(old)) continue;
		if (old === incoming) continue;
		byHeader.set(header, incoming);
		changed.push(header);
	}
	const extra = existing.filter((s) => !HEADERS.includes(s.header));
	const blocks = HEADERS.filter((h) => byHeader.get(h)).map((h) => `## ${h}\n\n${byHeader.get(h)}`);
	for (const s of extra) blocks.push(`## ${s.header}\n\n${s.content}`);
	return { body: `${blocks.join('\n\n')}\n`, changed };
}

// ── IO ───────────────────────────────────────────────────────────────────────

function arg(name, fallback = null) {
	const i = process.argv.indexOf(`--${name}`);
	return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const slugify = (name) => name.toLowerCase().replace(/\s+/g, '-');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readIf(p) {
	try { return await readFile(p, 'utf8'); } catch { return null; }
}

async function bundle(slug, ids, limit = SOURCE_LIMIT) {
	const parts = [];
	const urls = [];
	let manifest = {};
	try { manifest = JSON.parse(await readIf(path.join(SOURCE_DIR, slug, 'manifest.json'))); } catch { /* none */ }
	for (const id of ids) {
		const text = await readIf(path.join(SOURCE_DIR, slug, `${id}.txt`));
		if (!text || text.trim().length < 120) continue;
		parts.push(`<<<${SOURCE_LABEL[id]} | ${id}>>>\n${text.slice(0, limit)}`);
		if (manifest[id]?.url) urls.push(manifest[id].url.replace(/&?key=[^&]*/g, ''));
	}
	return { text: parts.join('\n\n'), urls: [...new Set(urls)] };
}

async function gemini(model, key, bundleText, speciesName, headers) {
	const briefs = headers.map((h) => `- "${h}": ${SECTION_BRIEF[h]}`).join('\n');
	const userPrompt = `Loài: ${speciesName}

Các mục cần viết (dùng đúng chuỗi header, đúng thứ tự):
${briefs}

SOURCES:
${bundleText}`;
	const res = await fetch(`${BASE_URL}/v1beta/models/${model}:generateContent?key=${key}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			contents: [{ parts: [{ text: `${SYSTEM_PROMPT}\n\n---\n\n${userPrompt}` }] }],
			generationConfig: { temperature: 0.1, maxOutputTokens: 16000, responseMimeType: 'application/json' },
		}),
		signal: AbortSignal.timeout(180000),
	});
	if (!res.ok) throw new Error(`Gemini ${res.status}: ${(await res.text()).slice(0, 300)}`);
	const json = await res.json();
	const text = (json.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
	try {
		return JSON.parse(text);
	} catch {
		const m = text.match(/\{[\s\S]*\}/);
		if (m) return JSON.parse(m[0]);
		throw new Error(`unparseable response: ${text.slice(0, 200)}`);
	}
}

/** Validate + render one Gemini answer against its bundle. */
function assemble(answer, headers, bundleText, urls) {
	const rendered = {};
	let dropped = 0;
	for (const header of headers) {
		const raw = (answer.sections || []).find((s) => s.header === header) || {};
		const { kept, dropped: d } = validateBullets(raw.bullets, bundleText);
		dropped += d.noQuote + d.quoteMissing + d.numberMissing;
		const section = { paragraph: raw.paragraph || '', bullets: kept };
		rendered[header] = renderSection(header, section, urls);
	}
	return { rendered, dropped };
}

async function namesFromList(listPath) {
	const text = await readFile(path.resolve(ROOT, listPath), 'utf8');
	return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

async function main() {
	const key = process.env.GEMINI_API_KEY;
	if (!key) throw new Error('GEMINI_API_KEY is not set');
	const model = arg('model', DEFAULT_MODEL);
	const WRITE = process.argv.includes('--write');
	const FORCE = process.argv.includes('--force');
	const DELAY = Number(arg('delay', '150'));
	const CONCURRENCY = Math.max(1, Number(arg('concurrency', '4')));
	// Rebuild only the named sections, keeping everything already cached.
	const ONLY_SECTIONS = arg('sections') ? arg('sections').split(',').map((s) => s.trim()).filter(Boolean) : null;
	await mkdir(SECTION_DIR, { recursive: true });

	const listArg = arg('list');
	const namesArg = arg('names');
	const names = listArg ? await namesFromList(listArg) : namesArg ? namesArg.split(',').map((s) => s.trim()) : null;
	if (!names) throw new Error('Pass --list <file> or --names "A,B"');

	/** One species: call Gemini for the two bundles, then splice the MDX body. */
	async function runOne(name) {
		const slug = slugify(name);
		const cachePath = path.join(SECTION_DIR, `${slug}.json`);
		const mdxPath = path.join(CONTENT_DIR, `${slug}.mdx`);
		const mdx = await readIf(mdxPath);
		if (!mdx) { console.log(`✕ ${slug}: no content/species/${slug}.mdx`); return null; }

		const cached = FORCE ? null : JSON.parse((await readIf(cachePath)) || 'null');
		const sections = cached ? cached.sections : {};
		let dropped = cached ? cached.droppedBullets || 0 : 0;
		let calls = 0;
		for (const [headers, ids] of [[GROSS, GROSS_SOURCES], [MICRO, MICRO_SOURCES]]) {
			const target = ONLY_SECTIONS ? headers.filter((h) => ONLY_SECTIONS.includes(h)) : cached ? [] : headers;
			if (!target.length) continue;
			const b = await bundle(slug, ids);
			if (b.text.length < 300) continue;
			try {
				const answer = await gemini(model, key, b.text, name, target);
				const out = assemble(answer, target, b.text, b.urls);
				Object.assign(sections, out.rendered);
				dropped += out.dropped;
				calls++;
			} catch (err) {
				console.log(`  ✕ ${slug}: ${err.message.slice(0, 140)}`);
			}
			await sleep(DELAY);
		}
		if (calls) await writeFile(cachePath, JSON.stringify({ name, model, generatedAt: new Date().toISOString(), droppedBullets: dropped, sections }, null, '\t') + '\n', 'utf8');

		const fm = mdx.match(/^---\r?\n([\s\S]*?)\r?\n---/);
		const body = mdx.slice(fm ? fm[0].length : 0);
		const { body: nextBody, changed } = spliceSections(body, sections, { force: FORCE, replace: ONLY_SECTIONS || [] });
		const present = splitSections(nextBody).filter((s) => HEADERS.includes(s.header) && s.content).map((s) => s.header);
		console.log(`▸ ${slug}: ${present.length}/7 sections filled, +${changed.length} written, ${dropped} bullets rejected`);

		const out = `${fm ? `${fm[0]}\n\n` : ''}${nextBody.trimStart()}`;
		if (WRITE && out !== mdx) await writeFile(mdxPath, out, 'utf8');
		return { slug, headers: present, changed: changed.length, dropped, path: path.relative(ROOT, mdxPath) };
	}

	const report = [];
	const queue = [...names];
	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
		while (queue.length) {
			const entry = await runOne(queue.shift()).catch((err) => {
				console.log(`✕ ${err.message.slice(0, 140)}`);
				return null;
			});
			if (entry) report.push(entry);
		}
	}));

	const full = report.filter((r) => r.headers.length === HEADERS.length).length;
	console.log(`\n${WRITE ? 'Written' : '[DRY] previewed'}: ${report.length} species · ${full} with 7/7 sections`);
	const avg = report.reduce((n, r) => n + r.headers.length, 0) / Math.max(report.length, 1);
	console.log(`avg filled: ${avg.toFixed(1)}/7`);
	for (const h of HEADERS) console.log(`  ${String(report.filter((r) => r.headers.includes(h)).length).padStart(2)}  ${h}`);
	console.log(`\n${report.map((r) => r.path).join('\n')}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
