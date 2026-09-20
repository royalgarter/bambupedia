// Client-side filtering logic for the Explorer island.
// Reads the species dataset + initial state from #explorer-root data
// attributes, then renders species cards on every state change.

const FILTER_VALUE_MAP: Record<string, { key: string; value: string }> = {
  'Mọc bụi': { key: 'growthHabit', value: 'Bụi' },
  'Mọc tản': { key: 'growthHabit', value: 'Tản' },
  'Khổng lồ': { key: 'size', value: 'Khổng lồ' },
  'Lớn': { key: 'size', value: 'Lớn' },
  'Măng': { key: 'useTags', value: 'Măng' },
  'Vật liệu': { key: 'useTags', value: 'Vật liệu' },
  'Cảnh quan': { key: 'useTags', value: 'Cảnh quan' },
  'Thủ công': { key: 'useTags', value: 'Thủ công' },
  'Biochar': { key: 'useTags', value: 'Biochar' },
};

const root = document.getElementById('explorer-root') as HTMLElement | null;
if (root) {
  const species = JSON.parse(root.dataset.species || '[]');
  const initialSelected = JSON.parse(root.dataset.initialSelected || '{}');
  const initialQuery = root.dataset.initialQuery || '';

  let selected: Record<string, string[]> = { ...initialSelected };
  let region = '';
  const query = initialQuery.trim().toLowerCase();

  function cardHtml(s: any): string {
    const tone = s.photoTone === 'dark' ? 'dark' : s.photoTone === 'yellow' ? 'yellow' : '';
    const href = `/species/${s._sys?.filename || ''}`;
    const sub = `${s.commonNameVi || ''}${s.height ? ' · ' + s.height : ''}`;
    return `
      <a href="${href}" class="species-card" style="display:block">
        <div class="photo ${tone}" aria-hidden="true">🎋</div>
        <h4>${s.name || ''}</h4>
        <div class="latin">${s.latin || ''}</div>
        <div class="tiny muted" style="margin-top:5px">${sub}</div>
      </a>`;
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

    let list = species.filter((s: any) => {
      for (const [key, values] of Object.entries(selected)) {
        if (!values.length) continue;
        let itemValues: string[] = (s[key] as string[]) || [];
        if (key === 'useTags') itemValues = s.useTags || [];
        if (!values.some((v) => itemValues.includes(v))) return false;
      }
      if (region && !((s.regions as string[]) || []).includes(region)) return false;
      if (query) {
        const hay = `${s.name} ${s.latin} ${s.commonNameVi}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });

    const grid = root!.querySelector('#result-grid') as HTMLElement;
    grid.innerHTML = list.map(cardHtml).join('');
    const count = root!.querySelector('#result-count') as HTMLElement;
    count.textContent = `Kết quả tìm kiếm (${list.length} loài)`;
    const none = root!.querySelector('#no-results') as HTMLElement;
    none.style.display = list.length === 0 ? 'block' : 'none';
  }

  root!.querySelectorAll('.filter-group[data-group] .opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = (btn.closest('.filter-group') as HTMLElement).dataset.group!;
      const value = (btn as HTMLElement).dataset.value!;
      const list = selected[key] || [];
      selected = {
        ...selected,
        [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
      };
      apply();
    });
  });

  (root!.querySelector('#region-select') as HTMLSelectElement)?.addEventListener('change', (e) => {
    region = (e.target as HTMLSelectElement).value;
    apply();
  });

  (root!.querySelector('#reset-filters') as HTMLElement)?.addEventListener('click', () => {
    selected = {};
    region = '';
    const sel = root!.querySelector('#region-select') as HTMLSelectElement;
    if (sel) sel.value = '';
    apply();
  });

  apply();
}
