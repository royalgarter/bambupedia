# Plan: hoàn thiện tab Ứng dụng (`/industry`)

<!-- [26-11-19] Created after user-approved scoping round (B0). -->

## Goal

Biến tab "Ứng dụng" từ trang dựng layout thành hub ngành tre đầy đủ chức năng
theo sitemap trong `docs/design.jpeg`: ứng dụng theo ngành, sản phẩm, thị
trường/doanh nghiệp, dự án/đầu tư, báo cáo/phân tích, gắn kết ngành ↔ loài —
có tìm kiếm, lọc, deep link, gợi ý loài theo nhu cầu và máy tính ROI. Nội dung
quản trị hoàn toàn qua TinaCMS.

## Decisions (user-confirmed)

- **Phạm vi: full hub + detail pages** — không phải single-page:
  4 collection mới + mở rộng `economySector` (→ `industrySector`), route
  `/industry/[slug]` cho từng ngành.
- **Seed đầy đủ + làm giàu loài** — 6 ngành mẫu + ~18 sản phẩm, ~12 doanh
  nghiệp, ~8 dự án, ~8 báo cáo; gắn `applicationTags` cho ~40 loài tiêu biểu.
- **Tương tác bắt buộc:** tìm kiếm + lọc + deep link (`?tab=&sector=&q=`),
  gợi ý loài theo nhu cầu, máy tính đầu tư/ROI. Không làm so sánh.
- **Chi tiết item:** drawer/modal mở rộng trên hub & trang ngành (không thêm
  route riêng cho từng sản phẩm/doanh nghiệp/dự án/báo cáo).
- **Không framework mới** — island vanilla JS theo chuẩn repo (pattern của
  `explorer-client.ts`).

## Source of truth (see README "Industry data contract")

- `industrySector` → nội dung ngành (mô tả, quy trình, chỉ số thị trường).
- `industryProduct` / `industryOrganization` / `industryProject` /
  `industryReport` → item hub, trỏ ngành bằng `sectorSlugs` (slug dạng
  `string[]` — Tina không hỗ trợ reference list).
- `species.frontmatter.applicationTags` → **source of truth cho liên kết
  ngành–loài** (`construction/food/fiber/energy/craft/landscape`);
  `useCards` giữ vai trò hiển thị trên card/hồ sơ.
- Slug = tên file (`_sys.filename`); mọi loader dùng `first: -1`.
- Số liệu seed là **dữ liệu minh hoạ có nguồn** (`sources` + nhãn UI),
  không phải số kiểm toán.

## Steps

### B0 — Documentation & data contract

<!-- [26-11-19] B0 created: docs/.plan/industry.md, README Industry section,
TODO.md seeded. -->

- [x] `docs/.plan/industry.md` (file này).
- [x] `README.md`: Content model (5 collection mới/mở rộng), Pages
      (`/industry` + `/industry/[slug]` thay `/economy`), mục
      "Industry data contract".
- [x] `TODO.md` theo dõi B1–B6.
- Success: README mô tả đúng hợp đồng dữ liệu trước khi sửa code.

### B1 — Schema & loaders

<!-- [26-11-19] B1 done: tina/config.ts has industrySector (12 fields) +
industryProduct/Organization/Project/Report + species.applicationTags;
content/economy archived to content/industry/_archive/; data.ts loaders with
first: -1 (listAll helper) + deprecated fetchEconomy; industry.astro interim
shell with empty state. Client regenerated (tinacms build --local),
npm run build + type-check 0 errors, prod probe: /industry 200 +
/economy 301 redirect intact. -->

- [x] `tina/config.ts`: `economySectorSchema` → `industrySectorSchema`
      (path `content/industry/sectors`, thêm `iconKey`, `summary`,
      `processSteps`, `marketStats`, `standards`, `featuredSpecies`,
      `sources`, `seoDescription`); thêm 4 collection
      (`industryProduct`, `industryOrganization`, `industryProject`,
      `industryReport` tại `content/industry/{products,organizations,
      projects,reports}`); `species` thêm `applicationTags[]` (options
      6 slug ứng dụng).
- [x] `src/lib/data.ts`: `listIndustry*()` (mọi connection `first: -1`),
      type mới, deprecate alias `fetchEconomy` (→ `listIndustrySectors`).
- [x] Migrate: `content/economy/*.json` → `content/industry/_archive/`
      (không nằm trong path collection); regenerate Tina client
      (`tinacms build --local`).
- Success: `npm run type-check` pass; collection mới hiện trong admin.

### B2 — Seed content + enrich species (done <!-- [26-11-19] -->)

- [x] Seed `content/industry/sectors/` 6 ngành: `construction` (Xây dựng &
      kết cấu), `food` (Thực phẩm & măng), `fiber` (Sợi – dệt may – giấy),
      `energy` (Năng lượng & biochar), `craft` (Thủ công & nội thất),
      `landscape` (Cảnh quan & sinh thái).
- [x] Seed 18 sản phẩm, 11 doanh nghiệp, 8 dự án, 8 báo cáo — số liệu
      dùng khoảng có nguồn (INBAR, FAO…); sector `sources` bắt buộc,
      project/report `sourceUrl`, organization `website`.
- [x] `scripts/enrich-species-use-cards.mjs`: map tay slug →
      `applicationTags` + `useCards` cho 37 loài; mặc định `--dry`,
      ghi khi `--write`.
- [x] Kiểm tra toàn vẹn: mọi `sectorSlugs` khớp sector slug; mọi
      `applicationTags` thuộc 6 slug hợp lệ.
- Success: `node scripts/enrich-species-use-cards.mjs --dry` sạch;
      37 loài có tag; 37 file species diff = đúng MAP, không loài ngoài
      danh sách bị đụng.

### B3 — Pure logic + tripwire (done <!-- [26-11-19] -->)

- [x] `src/lib/industry.mjs`: `pickSpeciesForNeeds(needs, species)`,
      `calcRoi(params)`, `groupBySector(items)`, `resolveRefs(slug, refs)` —
      dùng chung cho hub, trang ngành và test.
- [x] `tests/industry.test.mjs`: toàn vẹn dữ liệu (slug, ref, tag,
      featured-theo-tag, sourceUrl), công thức ROI (payback, hao hụt),
      gợi ý loài (không trả loài thiếu tag).
- Success: `node tests/industry.test.mjs` pass — 372 checks.

### B4 — Hub UI `/industry` (done <!-- [26-11-19] -->)

- [x] `src/components/Industry.astro` + `industry-client.ts` (vanilla):
      hero + số liệu thật, tabs 5 mục, lọc theo sector/khu vực/loại, tìm
      kiếm, đồng bộ query string, empty state, a11y (tabs `aria-selected`,
      focus visible, roving arrow keys).
- [x] Gợi ý loài theo nhu cầu (mục đích, khí hậu, dạng mọc, quy mô) → card
      loài link `/species/[slug]` (dùng chung `pickSpeciesForNeeds`).
- [x] Máy tính ROI (diện tích, năng suất, giá, CAPEX, OPEX, hao hụt) →
      sản lượng/doanh thu/lợi nhuận/hoàn vốn; nhãn "ước tính minh hoạ",
      tham số lưu trên query string.
- [x] CTA đối tác → `/community`; "Case studies" cuộn tới mục dự án.
- Success: server-render vẫn đọc được khi tắt JS; filter/deep link/
      suggestion/ROI hoạt động — puppeteer smoke 33/33 pass
      (5 panel visible no-JS, 51 items, 37 species, ROI default 180 t).

### B5 — Detail page `/industry/[slug]` (done <!-- [26-11-20] -->)

- [x] `src/pages/industry/[slug].astro` (`getStaticPaths` from sectors,
      props gồm `resolveRefs(...)`): breadcrumbs, hero, chỉ số thị trường,
      quy trình giá trị, tiêu chuẩn, sản phẩm/doanh nghiệp/dự án/báo cáo
      của ngành, loài phù hợp (`SpeciesCard`, featured đứng đầu), ngành
      liên quan, nguồn, CTA (case-studies → `/industry?tab=projects`,
      bảng tổng hợp → `/industry`).
- Success: 6 slug render đúng (200), slug sai → 404, không link chết
      (crawl 161 internal links, 0 bad), card loài tái dùng `SpeciesCard`;
      type-check 0 errors, `tests/industry.test.mjs` 372 pass, build pass.

### B6 — Verify & polish (done <!-- [26-11-20] -->)

- [x] `npm run type-check` (0 errors), `node tests/industry.test.mjs`
      (372 pass), `npm run build` pass.
- [x] Screenshot desktop/mobile (`node scripts/screenshot.mjs`, thêm
      `industry-detail` vào PAGES — 26 ảnh), vòng content → rebuild →
      live (marker xuất hiện rồi revert sạch).
- [x] Dọn `TODO.md` → `CHANGELOG.md` khi user duyệt hoàn thành
      (entry `[26-11-20]`).
- Success: 0 lỗi astro check, test pass, build pass.

## Out of scope (explicit)

- Route riêng cho từng sản phẩm/doanh nghiệp/dự án/báo cáo (drawer/modal).
- So sánh ngành/sản phẩm; backend tính toán (ROI chạy client-side).
- Đổi explorer/`useCards` filter hiện tại; crawl thêm dữ liệu thị trường.
