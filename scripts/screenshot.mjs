/**
 * Screenshot every key page of bambupedia at desktop + mobile widths.
 * Output: .screenshots/<page>-<desktop|mobile>.png
 *
 * Uses puppeteer-core with a cached Chrome binary (no browser download).
 */
import puppeteer from 'puppeteer-core';
import { mkdirSync, existsSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, '..', '.screenshots');
mkdirSync(OUT, { recursive: true });

const BASE = process.env.BASE_URL || 'http://localhost:34300';
const PAGES = [
  { name: 'home', path: '/' },
  { name: 'explorer', path: '/explorer' },
  { name: 'explorer-filtered', path: '/explorer?filter=M%C4%83ng' },
  { name: 'species-detail', path: '/species/bambusa-vulgaris' },
  { name: 'taxonomy', path: '/taxonomy' },
  { name: 'map', path: '/map' },
  { name: 'gallery', path: '/gallery' },
  { name: 'community', path: '/community' },
  { name: 'industry', path: '/industry' },
  { name: 'industry-detail', path: '/industry/construction' },
  { name: 'research', path: '/research' },
  { name: '404', path: '/nonexistent-page' },
  { name: 'admin', path: '/admin/index.html' },
];

const VIEWPORTS = [
  { tag: 'desktop', width: 1440, height: 900 },
  { tag: 'mobile', width: 390, height: 844, isMobile: true, hasTouch: true },
];

// -- Locate a usable Chrome binary from the puppeteer cache ------------------
function findChrome() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return process.env.CHROME_PATH;
  }
  const cache = path.join(os.homedir(), '.cache', 'puppeteer');
  const candidates = [];
  for (const kind of ['chrome', 'chrome-headless-shell']) {
    const dir = path.join(cache, kind);
    if (!existsSync(dir)) continue;
    for (const ver of readdirSync(dir)) {
      for (const sub of readdirSync(path.join(dir, ver))) {
        const bin = path.join(dir, ver, sub, kind === 'chrome' ? 'chrome' : 'chrome-headless-shell');
        if (existsSync(bin)) candidates.push(bin);
      }
    }
  }
  // newest last — sort by mtime is overkill; alphabetical version sort is fine
  return candidates.sort().at(-1);
}

const executablePath = findChrome();
if (!executablePath) {
  console.error('No Chrome binary found in ~/.cache/puppeteer — set CHROME_PATH.');
  process.exit(1);
}
console.log(`Using browser: ${executablePath}`);

const browser = await puppeteer.launch({
  headless: true,
  executablePath,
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
      await new Promise((r) => setTimeout(r, 1200)); // settle fonts/images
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
