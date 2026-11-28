// Industry hub island: tabs, sector chips, facet, search, species
// suggestions, ROI and the detail dialog. Server markup already renders all
// content — this script only toggles state and syncs the query string.

import { pickSpeciesForNeeds, calcRoi } from '../lib/industry.mjs';

const root = document.getElementById('industry-root') as HTMLElement | null;
if (root) {
	const TAB_IDS = ['sectors', 'products', 'organizations', 'projects', 'reports'];
	const SECTOR_SLUGS = ['construction', 'food', 'fiber', 'energy', 'craft', 'landscape'];
	const ROI_PARAM: Record<string, string> = {
		areaHa: 'roiArea',
		yieldPerHa: 'roiYield',
		pricePerTon: 'roiPrice',
		capex: 'roiCapex',
		opexAnnual: 'roiOpex',
		lossPct: 'roiLoss',
	};
	const ROI_DEFAULTS: Record<string, number> = {
		areaHa: 10,
		yieldPerHa: 20,
		pricePerTon: 1500000,
		capex: 500000000,
		opexAnnual: 150000000,
		lossPct: 10,
	};
	const nfInt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
	const nfOne = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
	const fmtInt = (n: number) => nfInt.format(Math.round(n));
	const fmtOne = (n: number) => nfOne.format(n);
	const esc = (v: string) =>
		String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

	const facetConfig: Record<string, { param: string; label: string; options: { value: string; label: string }[] }> =
		JSON.parse(root.dataset.facetConfig || '{}');
	const suggestionData: any[] = JSON.parse(root.dataset.suggestions || '[]');

	const url = new URLSearchParams(window.location.search);
	const tabParam = url.get('tab') || '';
	const state = {
		tab: TAB_IDS.includes(tabParam) ? tabParam : 'sectors',
		sectors: new Set((url.get('sector') || '').split(',').filter((s) => SECTOR_SLUGS.includes(s))),
		region: url.get('region') || '',
		type: url.get('type') || '',
		q: (url.get('q') || '').trim().toLowerCase(),
	};

	const tabs = [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
	const panels = [...root.querySelectorAll<HTMLElement>('[role="tabpanel"]')];
	const chips = [...root.querySelectorAll<HTMLButtonElement>('.sector-chip')];
	const searchInput = root.querySelector('#industry-search') as HTMLInputElement;
	const facetWrap = root.querySelector('#facet-wrap') as HTMLElement;
	const facetLabel = root.querySelector('#facet-label') as HTMLElement;
	const facetSelect = root.querySelector('#facet-select') as HTMLSelectElement;
	const dialog = root.querySelector<HTMLDialogElement>('#industry-dialog');
	const dialogBody = root.querySelector('#industry-dialog-body');

	const facetCfg = () => facetConfig[state.tab] || { param: '', label: '', options: [] };
	const facetValue = () => (facetCfg().param === 'region' ? state.region : facetCfg().param === 'type' ? state.type : '');

	// --- tabs ---------------------------------------------------------------
	function setFacetUi() {
		const cfg = facetCfg();
		if (!cfg.param) {
			facetWrap.hidden = true;
			return;
		}
		facetWrap.hidden = false;
		facetLabel.textContent = cfg.label;
		facetSelect.innerHTML =
			'<option value="">Tất cả</option>' +
			cfg.options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
		facetSelect.value = facetValue();
	}

	function setTab(id: string, opts: { resetFacet?: boolean; sync?: boolean } = {}) {
		state.tab = id;
		if (opts.resetFacet) {
			state.region = '';
			state.type = '';
		}
		for (const t of tabs) {
			const active = t.dataset.tab === id;
			t.setAttribute('aria-selected', active ? 'true' : 'false');
			t.tabIndex = active ? 0 : -1;
		}
		for (const p of panels) p.hidden = p.dataset.panel !== id;
		setFacetUi();
		applyAll();
		if (opts.sync !== false) syncUrl();
	}

	// --- filtering ----------------------------------------------------------
	function itemMatches(el: HTMLElement): boolean {
		const ds = el.dataset;
		if (state.sectors.size) {
			const itemSectors = (ds.sectors || '').split(',').filter(Boolean);
			if (![...state.sectors].some((s) => itemSectors.includes(s))) return false;
		}
		const fv = facetValue();
		if (fv) {
			const attr = facetCfg().param === 'region' ? ds.region || '' : ds.type || '';
			if (!attr.split(',').filter(Boolean).includes(fv)) return false;
		}
		if (state.q && !(ds.text || '').includes(state.q)) return false;
		return true;
	}

	function applyAll() {
		for (const panel of panels) {
			const items = [...panel.querySelectorAll<HTMLElement>('[data-item]')];
			let visible = 0;
			for (const item of items) {
				const match = itemMatches(item);
				item.hidden = !match;
				if (match) visible++;
			}
			const empty = panel.querySelector<HTMLElement>(`[data-empty-for="${panel.dataset.panel}"]`);
			if (empty) empty.hidden = visible > 0;
			const count = root!.querySelector(`[data-count-for="${panel.dataset.panel}"]`);
			if (count) count.textContent = `${visible} / ${items.length} mục`;
		}
	}

	// --- query string -------------------------------------------------------
	function syncUrl() {
		const p = new URLSearchParams();
		if (state.tab !== 'sectors') p.set('tab', state.tab);
		if (state.sectors.size) p.set('sector', [...state.sectors].join(','));
		const q = searchInput.value.trim();
		if (q) p.set('q', q);
		const param = facetCfg().param;
		if (param === 'region' && state.region) p.set('region', state.region);
		if (param === 'type' && state.type) p.set('type', state.type);
		for (const [key, input] of Object.entries(roiInputs)) {
			if (Number(input.value) !== ROI_DEFAULTS[key]) p.set(ROI_PARAM[key], input.value);
		}
		for (const sel of root!.querySelectorAll<HTMLSelectElement>('select[id^="need-"]')) {
			if (sel.value) p.set(sel.id, sel.value);
		}
		const qs = p.toString();
		history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
	}

	// --- tabs: click + roving arrow keys ------------------------------------
	for (const t of tabs) {
		t.addEventListener('click', () => setTab(t.dataset.tab!, { resetFacet: true }));
	}
	root.querySelector('#industry-tablist')?.addEventListener('keydown', (e) => {
		const key = (e as KeyboardEvent).key;
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
		e.preventDefault();
		const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
		const next = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1 : key === 'ArrowRight' ? (i + 1) % tabs.length : (i - 1 + tabs.length) % tabs.length;
		tabs[next].focus();
		setTab(tabs[next].dataset.tab!, { resetFacet: true });
	});

	// --- chips --------------------------------------------------------------
	for (const chip of chips) {
		const slug = chip.dataset.sector!;
		chip.setAttribute('aria-pressed', state.sectors.has(slug) ? 'true' : 'false');
		chip.addEventListener('click', () => {
			if (state.sectors.has(slug)) state.sectors.delete(slug);
			else state.sectors.add(slug);
			chip.setAttribute('aria-pressed', state.sectors.has(slug) ? 'true' : 'false');
			applyAll();
			syncUrl();
		});
	}

	// --- facet + search -----------------------------------------------------
	facetSelect.addEventListener('change', () => {
		const param = facetCfg().param;
		if (param === 'region') state.region = facetSelect.value;
		else if (param === 'type') state.type = facetSelect.value;
		applyAll();
		syncUrl();
	});
	searchInput.addEventListener('input', () => {
		state.q = searchInput.value.trim().toLowerCase();
		applyAll();
		syncUrl();
	});

	// --- species suggestions ------------------------------------------------
	const needPurpose = root.querySelector('#need-purpose') as HTMLSelectElement;
	const needClimate = root.querySelector('#need-climate') as HTMLSelectElement;
	const needHabit = root.querySelector('#need-habit') as HTMLSelectElement;
	const needSize = root.querySelector('#need-size') as HTMLSelectElement;
	const suggestionCount = root.querySelector('#suggestion-count') as HTMLElement;
	const suggestionEmpty = root.querySelector('#suggestion-empty') as HTMLElement;

	function renderSuggestions() {
		const needs = {
			purpose: needPurpose.value,
			climate: needClimate.value,
			habit: needHabit.value,
			size: needSize.value,
		};
		const any = needs.purpose || needs.climate || needs.habit || needs.size;
		// No criteria → show the full tagged set (matches the server render).
		const slugs = any
			? new Set(pickSpeciesForNeeds(needs, suggestionData).map((s: any) => s?._sys?.filename))
			: null;
		let visible = 0;
		for (const card of root!.querySelectorAll<HTMLElement>('[data-species-slug]')) {
			const show = !slugs || slugs.has(card.dataset.speciesSlug);
			card.hidden = !show;
			if (show) visible++;
		}
		suggestionCount.textContent = `${visible} loài phù hợp`;
		suggestionEmpty.hidden = visible > 0;
	}
	const needSelects = [needPurpose, needClimate, needHabit, needSize];
	for (const sel of needSelects) {
		const fromUrl = url.get(sel.id) || '';
		if ([...sel.options].some((o) => o.value === fromUrl)) sel.value = fromUrl;
		sel.addEventListener('change', () => {
			renderSuggestions();
			syncUrl();
		});
	}
	if (needSelects.some((sel) => sel.value)) renderSuggestions();
	root.querySelector('#need-reset')?.addEventListener('click', () => {
		for (const sel of needSelects) sel.value = '';
		renderSuggestions();
		syncUrl();
	});

	// --- ROI ----------------------------------------------------------------
	const roiInputs: Record<string, HTMLInputElement> = {};
	for (const el of root.querySelectorAll<HTMLInputElement>('[data-roi]')) {
		roiInputs[el.dataset.roi as string] = el;
		const fromUrl = url.get(ROI_PARAM[el.dataset.roi as string]);
		if (fromUrl !== null && fromUrl !== '' && Number.isFinite(Number(fromUrl))) el.value = fromUrl;
	}
	const roiSet = (id: string, text: string) => {
		const el = root!.querySelector(`#${id}`);
		if (el) el.textContent = text;
	};
	function renderRoi() {
		const params: Record<string, number> = {};
		for (const [key, input] of Object.entries(roiInputs)) params[key] = Number(input.value);
		const r = calcRoi(params);
		roiSet('roi-net', fmtOne(r.netYieldTon));
		roiSet('roi-gross', fmtOne(r.grossYieldTon));
		roiSet('roi-revenue', fmtInt(r.revenue));
		roiSet('roi-profit', fmtInt(r.annualProfit));
		roiSet('roi-payback', r.paybackYears !== null ? fmtOne(r.paybackYears) : '—');
	}
	for (const input of Object.values(roiInputs)) {
		input.addEventListener('input', () => {
			renderRoi();
			syncUrl();
		});
	}

	// --- detail dialog ------------------------------------------------------
	root.addEventListener('click', (e) => {
		const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-detail]');
		if (!btn || !dialog || !dialogBody) return;
		const tpl = document.getElementById(btn.dataset.detail || '') as HTMLTemplateElement | null;
		if (!tpl) return;
		dialogBody.replaceChildren(tpl.content.cloneNode(true));
		dialog.showModal();
	});
	root.querySelector('#industry-dialog-close')?.addEventListener('click', () => dialog?.close());
	dialog?.addEventListener('click', (e) => {
		if (e.target === dialog) dialog.close();
	});

	// --- case studies CTA → projects tab ------------------------------------
	root.querySelector('[data-case-studies]')?.addEventListener('click', (e) => {
		e.preventDefault();
		setTab('projects', { resetFacet: true });
		root.querySelector('#industry-tablist')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	});

	// --- init ---------------------------------------------------------------
	searchInput.value = url.get('q') || '';
	setTab(state.tab, { resetFacet: false, sync: false });
	renderSuggestions();
	renderRoi();
}
