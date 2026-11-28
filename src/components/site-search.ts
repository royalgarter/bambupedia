// Nav search: lazy-loads /search.json, accent-insensitive match on
// name / latin / vernaculars / genus, keyboard navigable, `/` to focus.
import { displayName } from '../lib/groups.mjs';

type Row = { s: string; n: string; l: string; v: string; e: string; g: string; k: string };

const GROUP_LABEL: Record<string, string> = { tre: 'Tre', gung: 'Gừng' };
const MAX_RESULTS = 8;

const fold = (v: string) => v.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const input = document.getElementById('site-search-input') as HTMLInputElement | null;
const list = document.getElementById('site-search-results') as HTMLUListElement | null;
let rows: (Row & { hay: string })[] | null = null;
let active = -1;

async function _load() {
	if (rows) return rows;
	const data: Row[] = await fetch('/search.json').then((r) => r.json());
	rows = data.map((r) => ({ ...r, hay: fold(`${r.n} ${r.l} ${r.v} ${r.e} ${r.g}`) }));
	return rows;
}

function _results(q: string) {
	const needle = fold(q.trim());
	if (!needle || !rows) return [];
	// Prefix hits on any field (e.g. "nghe" → Nghệ) rank above substring hits.
	const isPrefix = (r: Row) => [r.n, r.l, r.v, r.e, r.g].some((f) => fold(f).startsWith(needle));
	const species = rows.filter((r) => r.hay.includes(needle)).sort((a, b) => Number(isPrefix(b)) - Number(isPrefix(a)));
	const genera = [...new Set(rows.filter((r) => fold(r.g).startsWith(needle)).map((r) => r.g))].slice(0, 2);
	return [
		...genera.map((g) => ({ href: `/genus/${g.toLowerCase()}`, title: g, meta: 'Chi', italic: true })),
		...species.slice(0, MAX_RESULTS).map((r) => {
			const { title, scientific } = displayName({ name: r.n, latin: r.l, commonNameVi: r.v });
			return {
				href: `/species/${r.s}`,
				title,
				meta: [scientific, GROUP_LABEL[r.k]].filter(Boolean).join(' · '),
				italic: false,
			};
		}),
	];
}

function _render() {
	if (!input || !list) return;
	const items = _results(input.value);
	active = -1;
	list.innerHTML = items.length
		? items
				.map(
					(it, i) =>
						`<li role="option" id="ss-${i}"><a href="${esc(it.href)}" class="block px-3 py-2 hover:bg-emerald-50"><span class="block text-sm font-semibold text-stone-900${it.italic ? ' italic' : ''}">${esc(it.title)}</span><span class="block text-sm text-stone-500">${esc(it.meta)}</span></a></li>`
				)
				.join('')
		: input.value.trim()
			? `<li class="px-3 py-2 text-sm text-stone-500">Không có kết quả. Enter để tra cứu toàn văn.</li>`
			: '';
	const open = list.innerHTML !== '';
	list.classList.toggle('hidden', !open);
	input.setAttribute('aria-expanded', String(open));
}

function _move(step: number) {
	const options = list?.querySelectorAll('[role="option"]') ?? [];
	if (!options.length || !input) return;
	active = (active + step + options.length) % options.length;
	options.forEach((o, i) => o.classList.toggle('bg-emerald-50', i === active));
	input.setAttribute('aria-activedescendant', `ss-${active}`);
}

input?.addEventListener('focus', () => void _load().then(_render));
input?.addEventListener('input', () => void _load().then(_render));
input?.addEventListener('keydown', (e) => {
	if (e.key === 'ArrowDown') return (e.preventDefault(), _move(1));
	if (e.key === 'ArrowUp') return (e.preventDefault(), _move(-1));
	if (e.key === 'Escape') return list?.classList.add('hidden');
	if (e.key !== 'Enter') return;
	e.preventDefault();
	const chosen = list?.querySelectorAll('a')[Math.max(active, 0)] as HTMLAnchorElement | undefined;
	window.location.href = chosen?.href ?? `/explorer?q=${encodeURIComponent(input!.value)}`;
});
document.addEventListener('click', (e) => {
	if (!(e.target as Element).closest('#site-search')) list?.classList.add('hidden');
});
document.addEventListener('keydown', (e) => {
	if (e.key !== '/' || (e.target as Element).closest('input, textarea, select, [contenteditable]')) return;
	e.preventDefault();
	input?.focus();
});
