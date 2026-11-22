# Plan: hoàn thiện tab Bản đồ (`/map`)

<!-- [26-11-21] Created after user-approved scoping round (B0). -->

## Goal

Biến tab "Bản đồ" từ trang dựng layout thành bản đồ phân bố hoạt động theo
sitemap trong `docs/design.jpeg`: 2 chế độ bản đồ (toàn cầu tổng hợp +
Việt Nam chi tiết), 3 view mode, bộ lọc khu vực, pin tương tác → hồ sơ loài,
thống kê theo khu vực, deep link. Zero-dependency (ảnh + vanilla JS island).

## Decisions (user-confirmed)

- **Kiến trúc: ảnh + JS nội tại** — không Leaflet, không thư viện bản đồ.
  Projection lat/lng → % tự viết; pin toàn cầu đặt % hand-tuned trên ảnh
  thế giới stylized (1376×768).
- **2 chế độ (layer):** "Loài theo vùng" → basemap thế giới + pin tổng hợp
  theo CMS `regions`; "Điểm tọa độ" → basemap Việt Nam (asset mới trong
  `public/images/`) + 1.395 điểm thật từ `species_data.js`. Chỉ 1 layer
  bật/lúc (radio dạng toggle).
- **3 view mode hoạt động:** Môi trường sống (màu mặc định), Khí hậu
  (màu theo `climate` + chip độ phủ "263/458 loài có dữ liệu"), Nguồn gốc
  (màu theo `regions`).
- **Lớp dữ liệu đổi sang data có sẵn** — bỏ "Loài bản địa/du nhập" (không
  có field native/introduced trong CMS hay plantwiki).
- **Pin tương tác:** hover tooltip đếm loài; click popup → link
  `/species/[slug]` (điểm VN, join slug) hoặc `/explorer?q=` (pin vùng).
- **Thống kê theo khu vực:** bảng + thanh bar, đổi theo mode (vùng ↔ tỉnh),
  số liệu filtered, cùng nguồn data với pin.
- **Bộ lọc hoạt động + deep link** `?layer=&view=&region=` theo pattern
  `explorer-client.ts` (static prerender → đọc URL client-side).
- **Số liệu thật:** bỏ "1.240 điểm" và "Cập nhật 2 giờ trước" giả → đếm
  theo state + timestamp từ header `species_data.js`.
- **Không đổi schema CMS.** Map chi tiết loài (`species/[slug].astro`)
  ngoài phạm vi; mismatch `pinClass` (`pin--a…f` vs `p1…p6`) đánh dấu
  `TODO:`.

## Source of truth

- `data/plantwiki/map/species_data.js` — **nguồn tọa độ**: 1.762 records,
  1.395 điểm có `coordinates [lat,lng]` (100% trong bbox VN), join slug
  CMS qua `scientific_name` (≥1.700 match). File track git; parse theo
  pattern `index.astro` (slice `[`…`]` → JSON.parse).
- `species.regions` (447 loài) — **nguồn pin tổng hợp toàn cầu**; list
  unique lấy lúc build (chứa cả giá trị ngoài schema options: Châu Á,
  Châu Phi).
- `species.climate` (263 loài, 262 "Nhiệt đới") — view mode Khí hậu,
  luôn kèm chỉ số độ phủ.
- `src/lib/map-data.mjs` — logic thuần (parse, normalize tỉnh, aggregate,
  projection) dùng chung cho page + test.
- Slug = tên file (`_sys.filename`); mọi loader dùng `first: -1`.

## Known data quirks

- `province` bẩn: dupaccent/case ("Bình Dương"/"Binh Duong", "Hà Nội"/
  "Hanoicity"/"Hà Nôi") → `normalizeProvince()` với alias map + bucket
  "Chưa phân tỉnh" cho giá trị "Việt Nam".
- Field `region` trong plantwiki uniformly "Toàn quốc" → không dùng.
- `distributionPins` content (`p1…p4`) ≠ schema options (`pin--a…pin--f`)
  ≠ `Map.astro` keys (`p1…p6`) → `TODO:` riêng, không sửa ở plan này.

## Steps

### Step 0 — Tài liệu trước (AGENTS.md working protocol)
- Viết plan này + cập nhật README (Pages `/map`, data contract mới).
- [x] Done — 26-11-21.

### Step 1 — Lib thuần `src/lib/map-data.mjs` + tripwire
- Parse `species_data.js`, join slug CMS, `normalizeProvince()`,
  `aggregateByRegion/ByProvince/ByClimate()`, `projectVn(lat,lng)`
  (bbox 8.1–23.5N / 102.0–110.0E + padding → %), vị trí pin region
  cho world map.
- Test `tests/map.test.mjs`: projection HN/TPHCM/ĐN hợp lý; alias tỉnh
  đúng; join ≥1.700; mọi region có vị trí pin hoặc allowlist stats-only.
- [ ] Pending.

### Step 2 — Asset bản đồ VN (parallel Step 1)
- Thêm ảnh/svg đường viền VN vào `public/images/` (public-domain, ghi
  nguồn README); xác định kích thước + tọa độ calibrate.
- [ ] Pending.

### Step 3 — Refactor `Map.astro` (rendering)
- Props data mới (`points`, `regionPins`, `view`, `layer`, legend
  data-driven); 2 basemap chuyển theo layer; pin sinh từ data; giữ
  prop `pins` cũ nhận nhưng tag `DEPRECATED`; giữ `minHeight/legend/
  showLabels` để `species/[slug].astro` không vỡ.
- [ ] Pending.

### Step 4 — Tái thiết `map.astro` (page wiring)
- Frontmatter build data (pattern `index.astro`); 2 layer radio; checkbox
  region từ data unique; 3 nút view; thẻ số liệu thật (count + timestamp
  từ header dataset); section Thống kê; `<script> import './map-client'`.
- [ ] Pending.

### Step 5 — Island `src/components/map-client.ts`
- State `{layer, view, regions[]}` + URL sync; filter → re-render pin +
  count (aria-live); 3 view mode đổi màu/legend; hover tooltip; click
  popup (link species/explorer); empty state 0 kết quả.
- [ ] Pending.

### Step 6 — Thống kê theo khu vực
- Bảng/bar từ aggregates, đổi theo mode, số filtered = số pin hiển thị.
- [ ] Pending.

### Step 7 — Polish responsive + a11y + regression
- Grid `h-[700px]` → cao động mobile; control là button thật (div hiện
  tại); focus-visible; legend theo layer.
- Gates: `node tests/map.test.mjs`, `npm run type-check`,
  `node scripts/screenshot.mjs` (entry `/map` sẵn), regression
  `/` + `/species/bambusa-vulgaris`.
- [ ] Pending.

### Step 8 — Bàn giao
- Duyệt → `CHANGELOG.md`, wipe `TODO.md`.
- [ ] Pending.

## Priority

- **P0:** Steps 1 → 2 → 3 → 4 → 5 (trang không dùng được nếu thiếu).
- **P1:** Step 6, view climate/origins đầy đủ.
- **P2:** Steps 7 → 8.

## Out of scope (đánh `TODO:`)

- Bật lại map chi tiết loài (`species/[slug].astro` bị comment).
- Sửa schema `pinClass` (`pin--a…f` vs `p1…p6`).
- Field native/introduced (cần schema + backfill).
- Tọa độ toàn cầu (cần crawler mới; plantwiki coordinates 100% VN).
