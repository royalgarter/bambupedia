# Changelog

## [26-11-20] Tab Ứng dụng — hub ngành tre + chi tiết sector (B0–B6)

- **Docs**: plan `docs/.plan/industry.md`; README thêm "Industry data contract" (nguồn sự thật: `sectorSlugs` + `applicationTags`, không dùng `useCards` để join), mô tả `/industry`, `/industry/[slug]` và script enrich.
- **Schema**: `tina/config.ts` — 5 collection industry (`industrySector` mở rộng + `industryProduct`/`industryOrganization`/`industryProject`/`industryReport`), `species.applicationTags[]`; `src/lib/data.ts` thêm `listIndustry*()` (`first: -1`), deprecate `fetchEconomy`; migrate `content/economy/*` → `content/industry/_archive/`.
- **Dữ liệu**: seed 6 sector (construction/food/fiber/energy/craft/landscape) + 18 sản phẩm / 11 tổ chức / 8 dự án / 8 báo cáo (số liệu minh hoạ, có `sources`/`sourceUrl`); `scripts/enrich-species-use-cards.mjs` → 37 loài có `applicationTags` + `useCards`.
- **Logic**: `src/lib/industry.mjs` — `pickSpeciesForNeeds`, `calcRoi`, `groupBySector`, `resolveRefs` (featured phải mang tag); gate `tests/industry.test.mjs` 372 checks.
- **UI hub** `src/components/Industry.astro` + `industry-client.ts`: hero + số liệu INBAR, tabs 5 mục (ARIA + roving keys), lọc sector/khu vực/loại + search đồng bộ query string, gợi ý loài theo nhu cầu, máy tính ROI (query `roi*`), chi tiết item qua `<dialog>`, CTA case-studies/`/community`; server-render đọc được khi tắt JS.
- **Chi tiết** `src/pages/industry/[slug].astro`: breadcrumbs, chỉ số thị trường, quy trình giá trị, sản phẩm/tổ chức/dự án/báo cáo của ngành, loài phù hợp (`SpeciesCard`, featured đầu), ngành liên quan, nguồn, CTA; slug sai → 404.
- **Verify**: type-check 0 errors; 372 test checks; build pass; puppeteer smoke 33/33; 6 slug 200 / 161 internal link 0 dead; 26 screenshot desktop/mobile; round-trip content → rebuild → live.

## [26-11-19] Tab Phân loại — dữ liệu + cây phân loại tương tác (B0–B6)

- **Docs**: README thêm mục "Taxonomy data contract" (nguồn sự thật: frontmatter → đếm loài, `taxa` JSON → thứ bậc/mô tả).
- **Schema**: `tina/config.ts` — ranks lowercase (`family/subfamily/tribe/subtribe/genus`), thêm field `order`; `listTaxa()` truyền `first: -1`.
- **Dữ liệu**: 8 node mới (`poaceae`, `zingiberaceae`, `guaduinae`, `phyllostachyinae`, `arundinariinae`, `guadua`, `pseudosasa`, `chimonobambusa`); re-parent `zingiber` → `zingiberaceae`, `phyllostachys` → `phyllostachyinae`, `bambusoideae` → `poaceae`; `order` cấp sibling cho 23 node; sửa `family` của 1 loài lai Phyllostachys.
- **Logic**: `src/lib/taxonomy-map.mjs` (builder thuần ESM, `GENUS_TRIBE`, `parentName` — dùng chung với gate) + `src/lib/taxonomy.ts` (loader); subtree `Poaceae › Bambusoideae`, 267/267 loài bamboo đặt đúng chi.
- **UI** `src/pages/taxonomy.astro`: breadcrumb + stats strip, cây `<details>` 3 tầng (tông → phân tông → chi → danh sách loài), search client-side + chip lọc theo tông, sidebar "Phạm vi & nguồn dữ liệu" thay claim chưa kiểm chứng, cảnh báo `unplaced`/`virtualGenera`.
- **Gate**: `scripts/verify-taxonomy.mjs` + `npm run verify:taxonomy` — rank lowercase, parent resolve/no cycle, chi tre đúng họ, `GENUS_TRIBE` khớp cây, builder 267/267 (floor 267); `type-check` 0 errors; `build` exit 0.
