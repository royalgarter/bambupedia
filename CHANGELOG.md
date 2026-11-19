# Changelog

## [26-11-19] Tab Phân loại — dữ liệu + cây phân loại tương tác (B0–B6)

- **Docs**: README thêm mục "Taxonomy data contract" (nguồn sự thật: frontmatter → đếm loài, `taxa` JSON → thứ bậc/mô tả).
- **Schema**: `tina/config.ts` — ranks lowercase (`family/subfamily/tribe/subtribe/genus`), thêm field `order`; `listTaxa()` truyền `first: -1`.
- **Dữ liệu**: 8 node mới (`poaceae`, `zingiberaceae`, `guaduinae`, `phyllostachyinae`, `arundinariinae`, `guadua`, `pseudosasa`, `chimonobambusa`); re-parent `zingiber` → `zingiberaceae`, `phyllostachys` → `phyllostachyinae`, `bambusoideae` → `poaceae`; `order` cấp sibling cho 23 node; sửa `family` của 1 loài lai Phyllostachys.
- **Logic**: `src/lib/taxonomy-map.mjs` (builder thuần ESM, `GENUS_TRIBE`, `parentName` — dùng chung với gate) + `src/lib/taxonomy.ts` (loader); subtree `Poaceae › Bambusoideae`, 267/267 loài bamboo đặt đúng chi.
- **UI** `src/pages/taxonomy.astro`: breadcrumb + stats strip, cây `<details>` 3 tầng (tông → phân tông → chi → danh sách loài), search client-side + chip lọc theo tông, sidebar "Phạm vi & nguồn dữ liệu" thay claim chưa kiểm chứng, cảnh báo `unplaced`/`virtualGenera`.
- **Gate**: `scripts/verify-taxonomy.mjs` + `npm run verify:taxonomy` — rank lowercase, parent resolve/no cycle, chi tre đúng họ, `GENUS_TRIBE` khớp cây, builder 267/267 (floor 267); `type-check` 0 errors; `build` exit 0.
