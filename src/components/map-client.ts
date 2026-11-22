// /map island: layer (world ↔ VN), view mode, region filter, pin tooltip/
// popup, sidebar + regional stats, and ?layer=&view=&region= deep links.
// Server markup renders the default world layer — this script owns all state.

import {
	densityClass,
	densityColor,
	climateColor,
	regionColor,
	aggregateByProvince,
	type MapPayload,
	type MapPoint,
	type MapRegionPin,
} from '../lib/map-data';

type Layer = 'world' | 'vn';
type View = 'habitat' | 'climate' | 'origins';

const root = document.getElementById('map-root') as HTMLElement | null;
const frame = document.getElementById('map-frame') as HTMLElement | null;

if (root && frame) {
	// Narrowed copies — TS does not keep null-checks inside nested closures.
	const page: HTMLElement = root;
	const mapFrame: HTMLElement = frame;
	const payload = JSON.parse(page.dataset.payload || 'null') as MapPayload | null;
	const regionList: string[] = JSON.parse(page.dataset.regionList || '[]');
	const pinsWorld = document.getElementById('map-pins-world') as HTMLElement;
	const pinsVn = document.getElementById('map-pins-vn') as HTMLElement;
	const basemapWorld = mapFrame.querySelector<HTMLElement>('[data-basemap="world"]');
	const basemapVn = mapFrame.querySelector<HTMLElement>('[data-basemap="vn"]');
	const tooltip = document.getElementById('map-tooltip') as HTMLElement;
	const popup = document.getElementById('map-popup') as HTMLElement;
	let lastPin: HTMLElement | null = null;
	const statVisible = page.querySelector<HTMLElement>('[data-stat-visible]');
	const statsBox = page.querySelector<HTMLElement>('[data-stats]');
	const statsPanel = document.querySelector<HTMLElement>('[data-stats-panel]');
	const statsCaption = document.querySelector<HTMLElement>('[data-stats-caption]');
	const legendEl = mapFrame.querySelector<HTMLElement>('[data-legend]');

	const nf = new Intl.NumberFormat('vi-VN');
	const esc = (v: unknown) =>
		String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

	// -- state ---------------------------------------------------------------
	const state: { layer: Layer; view: View; regions: Set<string> } = {
		layer: 'world',
		view: 'habitat',
		regions: new Set(),
	};

	// Deep links — the page is prerendered, so apply params client-side.
	const params = new URLSearchParams(window.location.search);
	if (params.get('layer') === 'vn') state.layer = 'vn';
	const v = params.get('view');
	if (v === 'climate' || v === 'origins') state.view = v;
	for (const r of (params.get('region') || '').split(',').map((s) => s.trim())) {
		if (r && regionList.includes(r)) state.regions.add(r);
	}

	// -- derived helpers ------------------------------------------------------
	const regionFiltered = <T extends { regions?: string[] }>(items: T[]) =>
		state.regions.size === 0
			? items
			: items.filter((it) => (it.regions || []).some((r) => state.regions.has(r)));

	const visibleRegionPins = (): MapRegionPin[] =>
		(payload?.regionPins || []).filter((p) => state.regions.size === 0 || state.regions.has(p.name));

	const visiblePoints = (): MapPoint[] => regionFiltered(payload?.points || []);

	// Province density drives the habitat colour on the VN layer.
	const provinceCounts = new Map<string, number>();
	for (const p of payload?.points || []) {
		provinceCounts.set(p.province, (provinceCounts.get(p.province) || 0) + 1);
	}

	const pinColor = (item: { name?: string; climate?: string | null; regions?: string[]; province?: string; count?: number }) => {
		if (state.view === 'climate') return climateColor(item.climate ?? null);
		if (state.view === 'origins') return regionColor(item.regions?.[0] || item.name || '');
		return densityColor(item.count ?? provinceCounts.get(item.province || '') ?? 0);
	};

	// -- URL sync -------------------------------------------------------------
	function syncUrl() {
		const p = new URLSearchParams();
		if (state.layer !== 'world') p.set('layer', state.layer);
		if (state.view !== 'habitat') p.set('view', state.view);
		if (state.regions.size) p.set('region', [...state.regions].join(','));
		const qs = p.toString();
		history.replaceState(null, '', qs ? `${location.pathname}?${qs}` : location.pathname);
	}

	// -- rendering ------------------------------------------------------------
	function renderPins() {
		pinsWorld.innerHTML = '';
		pinsVn.innerHTML = '';
		if (!payload) return;

		if (state.layer === 'world') {
			for (const p of visibleRegionPins()) {
				const el = document.createElement('button');
				el.type = 'button';
				el.className = 'group absolute cursor-pointer border-0 bg-transparent p-0';
				el.style.top = `${p.top}%`;
				el.style.left = `${p.left}%`;
				el.dataset.pinRegion = p.name;
				const cls =
					state.view === 'habitat' ? densityClass(p.count) : `w-7 h-7 ${pinColor(p)}`;
				el.innerHTML = `<div class="${cls} rounded-full border-4 border-white shadow-lg transition-transform hover:scale-125"></div>
					<span class="sr-only">${esc(p.name)}: ${p.count} loài</span>`;
				pinsWorld.appendChild(el);
			}
		} else {
			const frag = document.createDocumentFragment();
			for (const p of visiblePoints()) {
				const el = document.createElement('div');
				el.className = 'absolute';
				el.setAttribute('aria-hidden', 'true');
				el.style.top = `${p.top}%`;
				el.style.left = `${p.left}%`;
				el.dataset.pointSlug = p.slug || '';
				el.dataset.pointName = p.name;
				el.innerHTML = `<div class="h-2.5 w-2.5 cursor-pointer rounded-full border-2 border-white shadow transition-transform hover:scale-150 ${pinColor(p)}"></div>`;
				frag.appendChild(el);
			}
			pinsVn.appendChild(frag);
		}
	}

	function renderStats() {
		if (!payload) return;

		const isWorld = state.layer === 'world';
		const regions = isWorld ? visibleRegionPins() : [];
		const points = isWorld ? [] : visiblePoints();
		const total = isWorld ? regions.reduce((n, p) => n + p.count, 0) : points.length;

		if (statVisible) {
			statVisible.textContent = isWorld
				? `Đang hiển thị: ${nf.format(total)} lượt loài`
				: `Đang hiển thị: ${nf.format(total)} điểm`;
		}

		// Sidebar summary (compact preview).
		if (statsBox) {
			const rows = isWorld
				? regions.map((r) => ({ name: r.name, count: r.count }))
				: aggregateByProvince(points).slice(0, 12);
			statsBox.innerHTML =
				rows
					.map(
						(r) =>
							`<div class="flex items-center justify-between gap-2 text-sm"><span class="truncate font-medium text-stone-600">${esc(r.name)}</span><span class="font-bold text-stone-900">${nf.format(r.count)}</span></div>`,
					)
					.join('') ||
				`<p class="text-sm font-medium text-stone-400">${isWorld ? 'Không có khu vực nào khớp bộ lọc.' : 'Không có điểm nào khớp bộ lọc.'}</p>`;
		}

		// Regional stats panel (bottom section) — full breakdown of the pins.
		if (statsPanel && statsCaption) {
			const rows = isWorld
				? regions.map((r) => ({ name: r.name, count: r.count }))
				: aggregateByProvince(points);
			statsCaption.textContent = isWorld
				? `Số loài theo khu vực (lớp Loài theo vùng) · ${rows.length} khu vực · ${nf.format(total)} lượt loài.`
				: `Số điểm ghi nhận theo tỉnh thành (lớp Điểm tọa độ) · ${rows.length} tỉnh thành · ${nf.format(total)} điểm.`;
			const max = rows[0]?.count || 1;
			const body = statsPanel.querySelector<HTMLElement>('.grid');
			if (body) {
				body.innerHTML =
					rows
						.map(
							(r) => `<div class="flex items-center gap-3" data-province-row="${esc(r.name)}">
								<span class="w-36 shrink-0 truncate text-sm font-medium text-stone-600">${esc(r.name)}</span>
								<div class="h-2 flex-1 overflow-hidden rounded-full bg-stone-100" aria-hidden="true">
									<div class="h-full rounded-full bg-emerald-500" style="width:${Math.max(4, Math.round((r.count / max) * 100))}%" data-province-bar></div>
								</div>
								<span class="w-10 shrink-0 text-right text-sm font-bold text-stone-900" data-province-count>${nf.format(r.count)}</span>
							</div>`,
						)
						.join('') || '<p class="font-medium text-stone-400">Không có dữ liệu.</p>';
			}
		}
	}

	function renderChrome() {
		// basemap + pin container visibility
		basemapWorld?.classList.toggle('hidden', state.layer !== 'world');
		basemapVn?.classList.toggle('hidden', state.layer !== 'vn');
		pinsWorld.classList.toggle('hidden', state.layer !== 'world');
		pinsVn.classList.toggle('hidden', state.layer !== 'vn');
		mapFrame.dataset.layer = state.layer;
		mapFrame.dataset.view = state.view;

		// layer radios
		for (const btn of page.querySelectorAll<HTMLElement>('[data-layer-btn]')) {
			const active = btn.dataset.layerBtn === state.layer;
			btn.setAttribute('aria-checked', String(active));
			btn.classList.toggle('border-emerald-200', active);
			btn.classList.toggle('bg-emerald-50', active);
			btn.classList.toggle('border-stone-100', !active);
			btn.classList.toggle('bg-white', !active);
			const dot = btn.querySelector<HTMLElement>('span');
			if (dot) {
				dot.classList.toggle('border-4', active);
				dot.classList.toggle('border-emerald-600', active);
				dot.classList.toggle('border-2', !active);
				dot.classList.toggle('border-stone-300', !active);
			}
			const text = btn.querySelector<HTMLElement>('.text-sm');
			if (text) {
				text.classList.toggle('font-bold', active);
				text.classList.toggle('text-stone-700', active);
				text.classList.toggle('font-medium', !active);
				text.classList.toggle('text-stone-500', !active);
			}
		}

		// view buttons (header, outside #map-root)
		for (const btn of document.querySelectorAll<HTMLElement>('[data-view-btn]')) {
			const active = btn.dataset.viewBtn === state.view;
			btn.setAttribute('aria-pressed', String(active));
			btn.classList.toggle('bg-emerald-600', active);
			btn.classList.toggle('text-white', active);
			btn.classList.toggle('shadow-lg', active);
			btn.classList.toggle('shadow-emerald-600/20', active);
			btn.classList.toggle('text-stone-500', !active);
			btn.classList.toggle('hover:text-stone-900', !active);
		}

		// legend — only meaningful on the world layer
		legendEl?.classList.toggle('hidden', state.layer !== 'world');
		for (const ul of mapFrame.querySelectorAll<HTMLElement>('[data-legend-for]')) {
			ul.classList.toggle('hidden', ul.dataset.legendFor !== state.view);
		}
	}

	function renderAll(sync = true) {
		renderChrome();
		renderPins();
		renderStats();
		if (sync) syncUrl();
	}

	// -- tooltip / popup ------------------------------------------------------
	function place(el: HTMLElement, x: number, y: number) {
		const rect = mapFrame.getBoundingClientRect();
		el.style.left = `${Math.min(Math.max(x - rect.left, 80), rect.width - 80)}px`;
		el.style.top = `${Math.max(y - rect.top - 44, 8)}px`;
	}

	mapFrame.addEventListener('mouseover', (e) => {
		const t = (e.target as HTMLElement).closest<HTMLElement>('[data-pin-region],[data-point-slug]');
		if (!t || !tooltip) return;
		if (state.layer === 'world' && t.dataset.pinRegion) {
			const pin = (payload?.regionPins || []).find((p) => p.name === t.dataset.pinRegion);
			tooltip.textContent = `${pin?.name} (${nf.format(pin?.count || 0)} loài)`;
		} else if (t.dataset.pointName) {
			tooltip.textContent = t.dataset.pointName;
		} else return;
		tooltip.classList.remove('hidden');
		place(tooltip, (e as MouseEvent).clientX, (e as MouseEvent).clientY);
	});
	mapFrame.addEventListener('mouseout', (e) => {
		if (!(e.target as HTMLElement).closest('[data-pin-region],[data-point-slug]')) return;
		tooltip?.classList.add('hidden');
	});

	mapFrame.addEventListener('click', (e) => {
		const t = (e.target as HTMLElement).closest<HTMLElement>('[data-pin-region],[data-point-slug]');
		if (!t || !popup) return;
		e.stopPropagation();
		lastPin = t;
		if (state.layer === 'world' && t.dataset.pinRegion) {
			const pin = (payload?.regionPins || []).find((p) => p.name === t.dataset.pinRegion);
			popup.innerHTML = `<p class="mb-1 text-sm font-black text-stone-900">${esc(pin?.name)}</p>
				<p class="mb-3 text-xs font-medium text-stone-500">${nf.format(pin?.count || 0)} loài trong khu vực</p>
				<a class="text-xs font-bold text-emerald-700 hover:underline" href="/explorer?region=${encodeURIComponent(pin?.name || '')}">Xem trong Explorer →</a>`;
		} else if (t.dataset.pointName) {
			const slug = t.dataset.pointSlug;
			const href = slug ? `/species/${slug}` : `/explorer?q=${encodeURIComponent(t.dataset.pointName)}`;
			popup.innerHTML = `<p class="mb-1 text-sm font-black text-stone-900">${esc(t.dataset.pointName)}</p>
				<a class="text-xs font-bold text-emerald-700 hover:underline" href="${href}">Xem hồ sơ →</a>`;
		} else return;
		popup.classList.remove('hidden');
		const me = e as MouseEvent;
		if (me.detail) place(popup, me.clientX, me.clientY);
		else {
			const r = t.getBoundingClientRect();
			place(popup, r.left + r.width / 2, r.top);
		}
		// Keyboard activation (Enter/Space) has no pointer coords — move focus
		// into the popup so its link is reachable.
		if (!me.detail) popup.querySelector<HTMLElement>('a')?.focus();
	});
	document.addEventListener('click', (e) => {
		if (!(e.target as HTMLElement).closest('#map-popup')) popup?.classList.add('hidden');
	});
	document.addEventListener('keydown', (e) => {
		if (e.key === 'Escape' && popup && !popup.classList.contains('hidden')) {
			popup.classList.add('hidden');
			lastPin?.focus();
		}
	});

	// -- controls -------------------------------------------------------------
	for (const btn of page.querySelectorAll<HTMLElement>('[data-layer-btn]')) {
		btn.addEventListener('click', () => {
			state.layer = (btn.dataset.layerBtn as Layer) || 'world';
			popup?.classList.add('hidden');
			renderAll();
		});
	}
	// view buttons live in the header (outside #map-root)
	for (const btn of document.querySelectorAll<HTMLElement>('[data-view-btn]')) {
		btn.addEventListener('click', () => {
			state.view = (btn.dataset.viewBtn as View) || 'habitat';
			renderAll();
		});
	}
	for (const input of page.querySelectorAll<HTMLInputElement>('[data-region-check]')) {
		input.addEventListener('change', () => {
			if (input.checked) state.regions.add(input.value);
			else state.regions.delete(input.value);
			renderAll();
		});
	}

	// Apply deep-link state to the prerendered markup, then paint chrome/pins.
	for (const input of page.querySelectorAll<HTMLInputElement>('[data-region-check]')) {
		input.checked = state.regions.has(input.value);
	}
	renderAll(false);
}
