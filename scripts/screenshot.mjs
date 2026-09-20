/**
 * Screenshot every key page of bambupedia at desktop + mobile widths.
 * Output: .screenshots/<page>-<desktop|mobile>.png
 */
import puppeteer from 'puppeteer';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', '.screenshots');
mkdirSync(OUT, { recursive: true });

const BASE = process.env.BASE_URL || 'http://localhost:34300';
const PAGES = [
  { name: 'home', path: '/' },
  { name: 'species-list', path: '/species' },
  { name: 'species-detail', path: '/species/bambusa-vulgaris' },
  { name: 'taxonomy', path: '/taxonomy' },
  { name: 'explorer', path: '/explorer' },
  { name: 'explorer-filtered', path: '/explorer?filter=M%C4%83ng' },
  { name: 'map', path: '/map' },
  { name: 'gallery', path: '/gallery' },
  { name: 'community', path: '/community' },
  { name: 'economy', path: '/economy' },
  { name: 'admin', path: '/admin/index.html' },
];

const VIEWPORTS = [
  { tag: 'desktop', width: 1440, height: 900 },
  { tag: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
];

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
});

for (const vp of VIEWPORTS) {
  const page = await browser.newPage();
  await page.setViewport({
    width: vp.width,
    height: vp.height,
    deviceScaleFactor: 1,
    isMobile: !!vp.isMobile,
    hasTouch: !!vp.hasTouch,
  });

  for (const p of PAGES) {
    const url = BASE + p.path;
    try {
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
      await new Promise((r) => setTimeout(r, 1200)); // settle fonts/vite
      const file = path.join(OUT, `${p.name}-${vp.tag}.png`);
      await page.screenshot({ path: file, fullPage: !p.path.startsWith('/admin') });
      console.log(`✓ ${file}`);
    } catch (e) {
      console.error(`✗ ${p.name}-${vp.tag}: ${e.message}`);
    }
  }
  await page.close();
}

await browser.close();
console.log('done');
