# Changelog

## [26-11-28] Audit giao diện + responsive mobile

- **Mobile**: `/taxonomy` hết tràn ngang (grid `grid-cols-1` + `min-w-0`); trang chủ mobile 13.855px → 6.629px.
- **Trang chủ**: loài tiêu biểu chỉ lấy loài có ảnh, tối đa 6 (`FEATURED_MAX`); bỏ section "Hai nhóm thực vật" (trùng switch nav), bỏ quick-link trong hero, bỏ ghi chú "số liệu minh họa" (số liệu đã là thật).
- **Typography**: chữ 9–11px → `text-xs`; bỏ nhãn `uppercase`/tracking rộng; bỏ `<code>` thuật ngữ dev trên trang công khai (hết font monospace).
- **Hiệu ứng**: bỏ blob `blur-2xl/3xl` và `backdrop-blur` trang trí.
- **UX**: chip lọc Explorer ≥ 40px; trang loài hiện 5 nguồn đầu, phần còn lại trong `<details>`.
- **Còn lại**: thẻ lồng thẻ ở `/taxonomy`; taxobox chiếm màn đầu trên mobile trang loài.

## [26-11-28] Wiki navigation — Tre & Gừng hai nhóm ngang hàng

- **Nhóm**: `src/lib/groups.mjs` (`GROUPS`, `groupOf`, `buildGenera`, `buildSearchIndex`, `displayName`) — nhóm suy ra từ `family`, không đổi schema CMS.
- **Nav**: brand lớn hơn, switch `Tre | Gừng` → `/explorer?filter=`, một dòng ≥ xl, ô tìm kiếm (`src/components/site-search.ts` + `/search.json`: bỏ dấu, ưu tiên prefix, `/` để focus, gợi ý chi).
- **Trang**: `/genus/[slug]` (16 trang chi); `/taxonomy` thêm Zingiberaceae phẳng theo chi (`#gung`); species thành bài wiki (breadcrumb, mục lục từ `##`, taxobox, nguồn đánh số); Explorer thêm bộ lọc "Nhóm thực vật"; thẻ Tre/Gừng trên trang chủ thành link + số loài thật.
- **Nội dung**: `siteTitle` = Bambupedia, hero/placeholder phủ cả hai nhóm, mô tả Zingiberaceae cập nhật; tên hiển thị ưu tiên tên Việt (hết lặp "Alpinia galanga / Alpinia galanga").
- **Verify**: `tests/groups.test.mjs` (458 loài có nhóm, search index đủ slug); test + cms + check 0 lỗi + build pass; screenshot desktop + 390px.
- **Còn lại**: `verify:taxonomy` chỉ gate tre; `topics`/`chips` trong global chưa trang nào dùng; placeholder search bị cắt trên mobile.

## [26-11-28] Thay TinaCMS bằng Sveltia CMS + chuyển sang Bun

- **CMS**: `public/admin/index.html` (Sveltia 0.265.1) + `config.yml` — backend GitHub `royalgarter/bambupedia`, đăng nhập bằng PAT, mỗi lần lưu là một commit; 10 collection port 1:1 từ schema Tina.
- **Dữ liệu**: `src/content.config.ts` (Astro content collections) + `src/lib/data.ts` giữ nguyên API/`_sys.filename`; hết giới hạn 50 bản ghi cho gallery/community. Taxa `parent` chuyển từ đường dẫn sang slug; sửa YAML frontmatter `etlingera-elatior.mdx`.
- **Render**: `@astrojs/mdx` + `src/lib/remark-sources.mjs` tách footer `> Nguồn:` (`extractSources.mjs` chuyển sang mdast).
- **Gỡ Tina**: xoá `tina/`, backend/Auth.js, tina-island, datalayer patch, adapter `@astrojs/node`, `next-auth`, `content/users/`; `server.mjs` thành static server cho `dist/`.
- **Bun**: mọi script chạy bằng `bun`; thêm `bun run test` (~1 s) và `bun run check`; build ~12 s.
- **Verify**: `tests/cms.test.mjs` (schema drift); `verify-crawl` dùng `@mdx-js/mdx`; check 0 lỗi; 6 test + taxonomy gate pass; 476 trang; admin mở tới màn đăng nhập (headless Chrome).
- **Còn lại**: thử thủ công đăng nhập PAT, sửa 1 loài, kiểm diff commit (thứ tự frontmatter, escape MDX).

## [26-11-20] Tab Ứng dụng — hub ngành tre + chi tiết sector (B0–B6)

- **Docs**: plan `docs/.plan/industry.md`; README thêm "Industry data contract" (nguồn sự thật: `sectorSlugs` + `applicationTags`, không dùng `useCards` để join), mô tả `/industry`, `/industry/[slug]` và script enrich.
- **Schema**: `tina/config.ts` — 5 collection industry (`industrySector` mở rộng + `industryProduct`/`industryOrganization`/`industryProject`/`industryReport`), `species.applicationTags[]`; `src/lib/data.ts` thêm `listIndustry*()` (`first: -1`), deprecate `fetchEconomy`; migrate `content/economy/*` → `content/industry/_archive/`.
- **Dữ liệu**: seed 6 sector (construction/food/fiber/energy/craft/landscape) + 18 sản phẩm / 11 tổ chức / 8 dự án / 8 báo cáo (số liệu minh hoạ, có `sources`/`sourceUrl`); `scripts/enrich-species-use-cards.mjs` → 37 loài có `applicationTags` + `useCards`.
- **Logic**: `src/lib/industry.mjs` — `pickSpeciesForNeeds`, `calcRoi`, `groupBySector`, `resolveRefs` (featured phải mang tag); gate `tests/industry.test.mjs` 372 checks.
- **UI hub** `src/components/Industry.astro` + `industry-client.ts`: hero + số liệu INBAR, tabs 5 mục (ARIA + roving keys), lọc sector/khu vực/loại + search đồng bộ query string, gợi ý loài theo nhu cầu, máy tính ROI (query `roi*`), chi tiết item qua `<dialog>`, CTA case-studies/`/community`; server-render đọc được khi tắt JS.
- **Chi tiết** `src/pages/industry/[slug].astro`: breadcrumbs, chỉ số thị trường, quy trình giá trị, sản phẩm/tổ chức/dự án/báo cáo của ngành, loài phù hợp (`SpeciesCard`, featured đầu), ngành liên quan, nguồn, CTA; slug sai → 404.
- **Verify**: type-check 0 errors; 372 test checks; build pass; puppeteer smoke 33/33; 6 slug 200 / 161 internal link 0 dead; 26 screenshot desktop/mobile; round-trip content → rebuild → live.

## [26-11-22] Tab Bản đồ — bản đồ phân bố hoạt động (B0–B8)

- **Docs**: `docs/.plan/map.md` viết kế hoạch 9 bước, README thêm mục "Map data contract" (nguồn tọa độ, nguồn regions, climate coverage, join slug, province normalization, zero libraries, gate `node tests/map.test.mjs`).
- **Lib thuần**: `src/lib/map-data.mjs` — parse, normalize tỉnh, `aggregateByRegion/ByProvince/ByClimate()`, `projectVn(lat,lng)` (bbox 8–24N / 101.8–110.3E), `REGION_PINS`, `densityClass/Color`, `climateColor`, `regionColor`, `buildMapData(datasetSrc, species)`.
- **Kiểm tra**: `tests/map.test.mjs` 90 checks pass; `npm run type-check` 0 lỗi; `npm run industry.test.mjs` 372 checks pass.
- **Map.astro**: 2 basemap (thế giới/JPG ↔ Việt Nam/SVG), pin data-driven, 3 legend variant, tooltip/popup; tint `pointer-events-none`, pin `z-10`; dữ liệu gốc server embed qua `data-payload` + `data-region-list`.
- **Island `map-client.ts`**: state `{layer, view, regions[]}` + URL sync `?layer=&view=&region=`; 3 view mode đổi màu/legend; hover tooltip; click popup (link `/species/[slug]` hoặc `/explorer?q=`); empty state; caption "lượt loài"; sidebar thống kê province/region.
- **Responsive + a11y**: min-height `min-h-96` mobile / 700px desktop qua `<style>` scoped; nút view/layer `flex-wrap py-2 sm:px-4`; pin thế giới `<button>` (focus-visible global `:focus-visible`); điểm VN `aria-hidden`; popup `role="dialog"` + `lastPin` focus quản lý Escape; legend ẩn lớp VN.
- **Data quirks**: 1.395 điểm trong bbox VN (100%), join slug 100%, province aliases `normalizeProvince()`, `Climate: 263/458`, `regions: Đông Nam Á 337/447`, `verifiedCount/observationCount` chỉ 3 loài; `Chưa phân tỉnh` 716 bản ghi.
- **Out of scope**: `pinClass` mismatch (`pin--a…f` vs `p1…p6`), field native/introduced, map chi tiết loài (`species/[slug].astro`).

## [26-11-21] Tab Bản đồ — kế hoạch và scoping (B0)
- Viết plan này + cập nhật README (Pages `/map`, data contract mới).
- [x] Done — 26-11-21.

## [26-11-19] Tab Phân loại — dữ liệu + cây phân loại tương tác (B0–B6)

- **Docs**: README thêm mục "Taxonomy data contract" (nguồn sự thật: frontmatter → đếm loài, `taxa` JSON → thứ bậc/mô tả).
- **Schema**: `tina/config.ts` — ranks lowercase (`family/subfamily/tribe/subtribe/genus`), thêm field `order`; `listTaxa()` truyền `first: -1`.
- **Dữ liệu**: 8 node mới (`poaceae`, `zingiberaceae`, `guaduinae`, `phyllostachyinae`, `arundinariinae`, `guadua`, `pseudosasa`, `chimonobambusa`); re-parent `zingiber` → `zingiberaceae`, `phyllostachys` → `phyllostachyinae`, `bambusoideae` → `poaceae`; `order` cấp sibling cho 23 node; sửa `family` của 1 loài lai Phyllostachys.
- **Logic**: `src/lib/taxonomy-map.mjs` (builder thuần ESM, `GENUS_TRIBE`, `parentName` — dùng chung với gate) + `src/lib/taxonomy.ts` (loader); subtree `Poaceae › Bambusoideae`, 267/267 loài bamboo đặt đúng chi.
- **UI** `src/pages/taxonomy.astro`: breadcrumb + stats strip, cây `<details>` 3 tầng (tông → phân tông → chi → danh sách loài), search client-side + chip lọc theo tông, sidebar "Phạm vi & nguồn dữ liệu" thay claim chưa kiểm chứng, cảnh báo `unplaced`/`virtualGenera`.
- **Gate**: `scripts/verify-taxonomy.mjs` + `npm run verify:taxonomy` — rank lowercase, parent resolve/no cycle, chi tre đúng họ, `GENUS_TRIBE` khớp cây, builder 267/267 (floor 267); `type-check` 0 errors; `build` exit 0.
