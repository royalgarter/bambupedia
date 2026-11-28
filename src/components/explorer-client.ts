// Client-side filtering logic for the Explorer island (new template design).
// Reads the species dataset + initial state from #explorer-root data
// attributes, then renders species cards on every state change.
import { matchesRegion } from '../lib/explorer-region.mjs';
import { displayName, speciesBlurb, speciesTraits } from '../lib/groups.mjs';

const root = document.getElementById('explorer-root') as HTMLElement | null;
if (root) {
  const species = JSON.parse(root.dataset.species || '[]');
  const initialSelected = JSON.parse(root.dataset.initialSelected || '{}');
  const initialQuery = root.dataset.initialQuery || '';

  // The page is statically prerendered, so /explorer?filter=… deep links can't
  // be resolved server-side — read the query string here instead.
  const urlParams = new URLSearchParams(window.location.search);
  const urlFilter = urlParams.get('filter') || '';
  const urlQuery = urlParams.get('q') || '';

  const FILTER_VALUE_MAP_URL: Record<string, { key: string; value: string }> = {
    'Tre': { key: 'group', value: 'Tre' },
    'Gừng': { key: 'group', value: 'Gừng' },
    'Mọc bụi': { key: 'growthHabit', value: 'Bụi' },
    'Mọc tản': { key: 'growthHabit', value: 'Tản' },
    'Khổng lồ': { key: 'size', value: 'Khổng lồ' },
    'Lớn': { key: 'size', value: 'Lớn' },
    'Măng': { key: 'useTags', value: 'Măng' },
    'Vật liệu': { key: 'useTags', value: 'Vật liệu' },
    'Cảnh quan': { key: 'useTags', value: 'Cảnh quan' },
    'Thủ công': { key: 'useTags', value: 'Thủ công' },
    'Biochar': { key: 'useTags', value: 'Biochar' },
    'Xanh': { key: 'culmColor', value: 'Xanh' },
    'Vàng': { key: 'culmColor', value: 'Vàng' },
    'Đen': { key: 'culmColor', value: 'Đen' },
    'Sọc': { key: 'culmColor', value: 'Sọc' },
    'Nhiệt đới': { key: 'climate', value: 'Nhiệt đới' },
    'Cận nhiệt': { key: 'climate', value: 'Cận nhiệt' },
    'Ôn đới': { key: 'climate', value: 'Ôn đới' },
  };

  // Numbered pagination — 24 cards per page.
  const PAGE_SIZE = 24;
  let page = 1;

  let selected: Record<string, string[]> = { ...initialSelected };
  if (urlFilter) {
    const mapped = FILTER_VALUE_MAP_URL[urlFilter];
    if (mapped) selected[mapped.key] = [mapped.value];
  }
  // Every filter group is its own comma-separated param (?size=Lớn,Khổng lồ) so F5 restores it.
  const GROUP_KEYS = [...root.querySelectorAll<HTMLElement>('.filter-group[data-group]')].map((g) => g.dataset.group!);
  for (const key of GROUP_KEYS) {
    const values = (urlParams.get(key) || '').split(',').filter(Boolean);
    if (values.length) selected[key] = values;
  }
  page = Math.max(1, parseInt(urlParams.get('page') || '1', 10) || 1);
  let region = urlParams.get('region') || '';
  let query = (urlQuery || initialQuery).trim().toLowerCase();
  const regionSelect = root.querySelector('#region-select') as HTMLSelectElement | null;
  if (regionSelect) regionSelect.value = region;

  function esc(v: any): string {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
  }

  // The mirror script writes two widths per photo to the CDN; only those URLs can
  // build a srcset. Cards are ~450px wide inside the results column, so mobile
  // never needs more than the 400px variant.
  function srcsetFor(url: string): string {
    if (!/-800\.jpg$/.test(url)) return '';
    const small = url.replace(/-800\.jpg$/, '-400.jpg');
    return `${small} 400w, ${url} 800w`;
  }

  function cardHtml(s: any): string {
    const tone = s.photoTone === 'dark' ? 'dark' : s.photoTone === 'yellow' ? 'yellow' : '';
    const href = `/species/${s._sys?.filename || ''}`;
    const label = displayName(s);
    const uses: string[] = s.useTags || [];
    const useBadges = uses
      .slice(0, 2)
      .map((u: string) => `<span class="rounded-md bg-emerald-50 px-2 py-1 text-xs font-bold text-emerald-700">${esc(u)}</span>`)
      .join('');
    const more = uses.length > 2 ? `<span class="rounded-md bg-stone-100 px-2 py-1 text-xs font-bold text-stone-500">+${uses.length - 2}</span>` : '';
    const image = s.imageUrl || s.photo || '';
    const srcset = image ? srcsetFor(image) : '';
    const sizeLabel = ((s.size as string[]) || []).join(', ');
    const blurb = speciesBlurb(s);
    const traits = speciesTraits(s) as string[];
    const imageHtml = image
      ? `<img src="${esc(image)}"${srcset ? ` srcset="${esc(srcset)}" sizes="(min-width: 1024px) 30vw, 92vw"` : ''} alt="${esc(s.name || '')}" width="800" height="600" class="h-full w-full object-cover transition-transform duration-500 group-hover:scale-110" loading="lazy" decoding="async" />`
      : `<div class="photo ${tone} flex h-full w-full items-center justify-center" aria-hidden="true">🎋</div>`;
    return `
      <div class="group overflow-hidden rounded-2xl border border-stone-200 bg-white transition-all duration-300 hover:border-emerald-200 hover:shadow-xl hover:shadow-emerald-900/5">
        <a href="${href}" class="relative block aspect-[4/3] overflow-hidden">
          ${imageHtml}
          <div class="absolute inset-0 flex items-end bg-gradient-to-t from-stone-900/60 to-transparent p-6 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
            <span class="flex items-center gap-2 font-medium text-white">Xem chi tiết →</span>
          </div>
        </a>
        <div class="p-5">
          <div class="mb-4 flex flex-col">
            <h3 class="mb-0 line-clamp-1 text-xl font-bold text-stone-900">${esc(label.title)}</h3>
            ${label.scientific ? `<p class="m-0 font-serif text-sm italic text-stone-500">${esc(label.scientific)}</p>` : ''}
          </div>
          ${blurb ? `<p class="mb-3 line-clamp-3 text-sm leading-relaxed text-stone-600">${esc(blurb)}</p>` : ''}
          ${traits.length ? `<p class="mb-4 text-sm tabular-nums text-stone-500">${traits.map(esc).join('<span class="px-1.5 text-stone-300" aria-hidden="true">·</span>')}</p>` : ''}
          ${uses.length ? `<div class="flex flex-wrap gap-2">${useBadges}${more}</div>` : ''}
        </div>
      </div>`;
  }

  function syncUrl() {
    const p = new URLSearchParams();
    for (const key of GROUP_KEYS) {
      if (selected[key]?.length) p.set(key, selected[key].join(','));
    }
    if (region) p.set('region', region);
    const q = searchInput?.value.trim() || '';
    if (q) p.set('q', q);
    if (page > 1) p.set('page', String(page));
    const qs = p.toString();
    history.replaceState(null, '', qs ? `${location.pathname}?${qs}` : location.pathname);
  }

  function apply() {
    // reflect selected options in the sidebar
    root!.querySelectorAll('.filter-group[data-group]').forEach((group) => {
      const key = (group as HTMLElement).dataset.group!;
      const chosen = selected[key] || [];
      group.querySelectorAll('.opt').forEach((btn) => {
        const v = (btn as HTMLElement).dataset.value!;
        btn.classList.toggle('selected', chosen.includes(v));
      });
    });

    const list = species.filter((s: any) => {
      for (const [key, values] of Object.entries(selected)) {
        if (!values.length) continue;
        let itemValues: string[] = (s[key] as string[]) || [];
        if (key === 'useTags') itemValues = s.useTags || [];
        if (!values.some((v) => itemValues.includes(v))) return false;
      }
      if (!matchesRegion(s, region)) return false;
      if (query) {
        const hay = `${s.name} ${s.latin} ${s.commonNameVi}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    if (page > totalPages) page = totalPages;
    syncUrl();
    const pageItems = list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    const grid = root!.querySelector('#result-grid') as HTMLElement;
    grid.innerHTML = pageItems.map(cardHtml).join('');
    const count = root!.querySelector('#result-count') as HTMLElement;
    count.innerHTML = `Đang hiển thị <span class="font-bold text-stone-900">${list.length}</span> kết quả`;
    const none = root!.querySelector('#no-results') as HTMLElement;
    none.style.display = list.length === 0 ? 'block' : 'none';

    renderPager(totalPages);
  }

  // Numbered pager: ‹ 1 … 4 5 [6] 7 8 … 20 ›  (window of 5 around current page)
  function renderPager(totalPages: number) {
    const holder = root!.querySelector('#result-pager') as HTMLElement;
    if (!holder) return;
    if (totalPages <= 1) {
      holder.innerHTML = '';
      holder.style.display = 'none';
      return;
    }
    holder.style.display = 'flex';

    const btn = (label: string, target: number, opts: { disabled?: boolean; current?: boolean; ariaLabel?: string } = {}) => {
      const cls = opts.current
        ? 'bg-emerald-600 text-white border-emerald-600'
        : 'bg-white text-stone-700 border-stone-200 hover:border-emerald-300 hover:text-emerald-700';
      const dis = opts.disabled ? 'disabled style="opacity:.4;cursor:not-allowed"' : '';
      return `<button type="button" data-page="${target}" aria-label="${opts.ariaLabel || `Trang ${target}`}" class="pager-btn min-w-10 h-10 px-3 rounded-xl border font-bold text-sm transition-all ${cls}" ${dis}>${label}</button>`;
    };

    const parts: string[] = [];
    parts.push(btn('‹', page - 1, { disabled: page === 1, ariaLabel: 'Trang trước' }));

    const windowSize = 5;
    let start = Math.max(1, page - Math.floor(windowSize / 2));
    const end = Math.min(totalPages, start + windowSize - 1);
    start = Math.max(1, end - windowSize + 1);

    if (start > 1) {
      parts.push(btn('1', 1));
      if (start > 2) parts.push('<span class="px-1 text-stone-400">…</span>');
    }
    for (let p = start; p <= end; p++) parts.push(btn(String(p), p, { current: p === page }));
    if (end < totalPages) {
      if (end < totalPages - 1) parts.push('<span class="px-1 text-stone-400">…</span>');
      parts.push(btn(String(totalPages), totalPages));
    }

    parts.push(btn('›', page + 1, { disabled: page === totalPages, ariaLabel: 'Trang sau' }));
    parts.push(`<span class="ml-3 self-center text-sm text-stone-500">Trang <b class="text-stone-900">${page}</b> / ${totalPages}</span>`);

    holder.innerHTML = parts.join('');
    holder.querySelectorAll<HTMLButtonElement>('.pager-btn:not([disabled])').forEach((b) => {
      b.addEventListener('click', () => {
        page = parseInt(b.dataset.page || '1', 10);
        apply();
        // scroll back to the top of the results grid
        (root!.querySelector('#result-grid') as HTMLElement)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  root.querySelectorAll('.filter-group[data-group] .opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = (btn.closest('.filter-group') as HTMLElement).dataset.group!;
      const value = (btn as HTMLElement).dataset.value!;
      const list = selected[key] || [];
      selected = {
        ...selected,
        [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
      };
      page = 1;
      apply();
    });
  });

  regionSelect?.addEventListener('change', (e) => {
    region = (e.target as HTMLSelectElement).value;
    page = 1;
    apply();
  });

  const searchInput = root.querySelector('#quick-search') as HTMLInputElement | null;
  if (searchInput && urlQuery) searchInput.value = urlQuery;
  searchInput?.addEventListener('input', () => {
    query = searchInput.value.trim().toLowerCase();
    page = 1;
    apply();
  });

  const reset = () => {
    selected = {};
    region = '';
    query = '';
    page = 1;
    if (searchInput) searchInput.value = '';
    const sel = regionSelect;
    if (sel) sel.value = '';
    apply();
  };
  (root.querySelector('#reset-filters') as HTMLElement)?.addEventListener('click', reset);
  (root.querySelector('#clear-all') as HTMLElement)?.addEventListener('click', reset);

  apply();
}
