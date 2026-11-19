# Plan: hoàn thiện tab Phân loại (`/taxonomy`)

<!-- [26-11-19] Created after user-approved scoping round. -->

## Goal

Biến tab "Phân loại" từ cây phẳng, thiếu/chính xác thấp thành cây phân loại
tre đáng tin cậy: đúng thứ bậc, đếm loài từ dữ liệu, tương tác (mở rộng chi →
danh sách loài, tìm kiếm).

## Decisions (user-confirmed)

- **Phạm vi: chỉ tre** — render subtree `Poaceae › Bambusoideae` (267/458 loài).
  `Zingiberaceae` ngoài phạm vi; `content/taxa/zingiber.json` được re-parent
  sang node `zingiberaceae` mới để không còn sai họ, nhưng không render.
- **Xác thực: nội bộ + mapping tay** — không crawl API bên ngoài.
- **UI: cây tương tác + danh sách loài** theo từng chi.

## Source of truth (see README "Taxonomy data contract")

- Species frontmatter → số đếm loài.
- `taxa` JSON → thứ bậc, mô tả, `order`.
- Ranks lowercase ở cả JSON lẫn schema; chuẩn hoá khi đọc.
- `GENUS_TRIBE` mapping tay trong `src/lib/taxonomy.ts` bù `tribe`/`subtribe`.

## Steps

### B0 — Documentation & data contract (done)

- [x] README: mục "Taxonomy data contract" + cập nhật Content model / Pages.
- [x] `docs/.plan/taxonomy.md` (file này).
- [x] `TODO.md` theo dõi các bước còn lại.
- Success: README mô tả đúng hợp đồng dữ liệu trước khi sửa code.

### B1 — Schema & loader (done)

<!-- [26-11-19] B1 done: lowercase ranks + `order` in tina/config.ts, `first: -1`
in listTaxa, client regenerated (`tinacms build --local`), `astro check` 0 errors.
Server stopped during regen and left stopped (user choice). -->

- [x] `tina/config.ts`: rank options lowercase (`family/subfamily/tribe/subtribe/genus`),
      thêm field `order` (number), `defaultItem` lowercase.
- [x] `src/lib/data.ts`: `listTaxa()` thêm `first: -1`.
- Success: `npm run type-check` pass; taxa tạo mới trong admin hiển thị trên trang.

### B2 — Data corrections (bamboo subtree) (done)

<!-- [26-11-19] B2 done: 8 new nodes (poaceae, zingiberaceae, guaduinae,
phyllostachyinae, arundinariinae, guadua, pseudosasa, chimonobambusa),
zingiber re-parented to zingiberaceae, sibling-level `order` on all 23 nodes,
bambuseae/bambusinae childrenSummary corrected, 1 species frontmatter family
fixed (phyllostachys-edulis-x…). Integrity check passed: 10 bamboo genera all
inside the Bambusoideae subtree, no cycles/orphans. -->

- [x] Thêm node: `poaceae`, `guadua`, `pseudosasa`, `chimonobambusa`,
      `guaduinae`, `phyllostachyinae`, `arundinariinae`, `zingiberaceae`.
- [x] Re-parent `zingiber` → `zingiberaceae`; gán `order` cho mọi node.
- [x] Thứ bậc: `Bambusinae` (Bambusa/Dendrocalamus/Gigantochloa),
      `Guaduinae` (Guadua), `Hickeliinae` (Valiha/Sokinochloa/Perrierbambus/Sirochloa),
      `Phyllostachyinae` (Phyllostachys), `Arundinariinae` (Pseudosasa/Chimonobambusa).
- [x] Bỏ logic phụ thuộc `childrenSummary` viết tay → chuyển sang B4 (trang).
- Success: mọi chi bamboo có node; không chi tre nào còn dưới `zingiberaceae`.

### B3 — Logic cây (`src/lib/taxonomy.ts`) (done)

<!-- [26-11-19] B3 done: pure builder in src/lib/taxonomy-map.mjs (shared with
verify script), thin loader taxonomy.ts. Handles parent as path (raw JSON) or
reference (CMS), lowercase keying, reachable-subtree filter, GENUS_TRIBE
fallback for missing genus nodes. Tripwire passed: 267/267 placed, 11 genera,
3 tribes, 5 subtribes, order sort OK; astro check 0 errors. -->

- [x] `normalizeRank`, constant `GENUS_TRIBE`.
- [x] Build cây đệ quy từ `parent`, lọc subtree `Bambusoideae`.
- [x] Hợp nhất chi từ species, đếm loài/chi/tông/phân tông, cảnh báo node mồ côi.
- [x] Danh sách loài theo chi (name, latin, commonNameVi, slug).
- Success: tổng đếm = 267; mọi chi trong species khớp cây.

### B4 — UI `/taxonomy` (done)

<!-- [26-11-19] B4 done: taxonomy.astro rewritten — root card, stats strip,
3-tier <details> tree with species lists, client-side search + tribe chips,
"Phạm vi & nguồn dữ liệu" sidebar (old unverified claims removed), unplaced/
virtual warnings. astro check 0 errors; user tested on live server: OK. -->

- [x] Breadcrumb `Poaceae › Bambusoideae` + thống kê độ phủ.
- [x] Cây `<details>` 3 tầng, mở chi → danh sách loài link `/species/[slug]`.
- [x] Search client-side (vanilla JS) theo tên chi/loài.
- [x] Sidebar: thay claim chưa kiểm chứng bằng "Phạm vi & nguồn dữ liệu".
- [x] Responsive + aria-expanded/keyboard/empty state.
- Success: screenshot desktop/mobile ổn; tìm kiếm và mở rộng hoạt động.

### B5 — Verification gate (done)

<!-- [26-11-19] B5 done: scripts/verify-taxonomy.mjs + npm run verify:taxonomy
shares builder with src/lib/taxonomy-map.mjs (parentName exported). Checks:
lowercase ranks, parent resolve/no cycle, Bambusoideae under Poaceae, bamboo
genera reachable, family sanity, GENUS_TRIBE tree match, builder 267/267,
floor MIN_BAMBOO_SPECIES=267. verify PASS + astro check 0 errors + build exit 0.
Note: Gigantochloa has genus node but 0 species files (allowed). -->

- [x] `scripts/verify-taxonomy.mjs` + `npm run verify:taxonomy`:
      chi không mồ côi, không chi tre sai họ, parent resolve, rank hợp lệ,
      tổng count = 267, mapping genus→tribe khớp.
- [x] Chạy `npm run verify:taxonomy`, `npm run type-check`, `npm run build`.
- Success: cả 3 pass, exit code 0.

### B6 — Acceptance (done)

<!-- [26-11-19] B6 done: user approved (bỏ screenshot, đi thẳng B6). CHANGELOG.md
created with the full entry; TODO.md wiped per working protocol. -->

- [x] Duyệt kết quả → `CHANGELOG.md`, xoá `TODO.md`.

## Out of scope

- Crawl Wikidata/GBIF để xác thực phân loại.
- Backfill `tribe`/`subfamily` vào 267 file MDX frontmatter (làm script riêng
  `--dry` nếu được yêu cầu).
- Trang `/species` hiển thị `tribe` (không đổi species schema).
- Zingiberaceae trên giao diện.

## Files touched

`content/taxa/*`, `tina/config.ts`, `src/lib/data.ts`,
`src/lib/taxonomy.ts` (new), `src/pages/taxonomy.astro`,
`scripts/verify-taxonomy.mjs` (new), `package.json`, `README.md`,
`TODO.md`, `CHANGELOG.md`.
