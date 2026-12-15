// Browser smoke tests: serves the repo over HTTP, loads index.html,
// lng.html and agri.html at desktop and phone sizes in headless Chromium, clicks through
// every control and fails on any console error, page error, failed request,
// horizontal page overflow or broken expectation. Screenshots go to
// tests/screenshots/ (gitignored). CDN scripts and map files are served from
// node_modules, so the tests run offline and pin the same versions as the pages.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = path.join(ROOT, 'tests', 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const CDN = [
  [/cdn\.jsdelivr\.net\/npm\/d3@7\.9\.0\/dist\/(.+)$/, 'node_modules/d3/dist/'],
  [/cdn\.jsdelivr\.net\/npm\/topojson-client@3\.1\.0\/dist\/(.+)$/, 'node_modules/topojson-client/dist/'],
  [/cdn\.jsdelivr\.net\/npm\/world-atlas@2\.0\.2\/(.+)$/, 'node_modules/world-atlas/'],
];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(p)] || 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// npm run shots (--shots, or README_SHOTS=1) also saves the README's images to docs/img/ as JPEGs.
const SHOTS_MODE = process.argv.includes('--shots') || !!process.env.README_SHOTS;
const README_IMG = path.join(ROOT, 'docs', 'img');
async function readmeShot(target, name, opts = {}) {
  if (!SHOTS_MODE) return;
  fs.mkdirSync(README_IMG, { recursive: true });
  await target.screenshot({ path: path.join(README_IMG, `${name}.jpg`), type: 'jpeg', quality: 78, ...opts });
}

const VIEWPORTS = [['desktop', 1440, 900], ['phone', 390, 844]];
const failures = [];
let checks = 0;
let lastErrors = [];
function check(ok, msg) { checks++; if (!ok) failures.push(msg); }

// PW_CHROMIUM: use a preinstalled Chromium when it doesn't match the pinned Playwright build
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});

async function openPage(file, vp, hash = '', setup = null) {
  const [name, width, height] = vp;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: name === 'phone' });
  const page = await ctx.newPage();
  const errors = [];
  lastErrors = errors;
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
  await page.route(/^https?:\/\//, (route) => {
    const url = route.request().url();
    if (url.startsWith(BASE)) return route.continue();
    for (const [re, dir] of CDN) {
      const m = url.match(re);
      if (m) return route.fulfill({ path: path.join(ROOT, dir, m[1]) });
    }
    errors.push(`unexpected external request: ${url}`);
    return route.abort();
  });
  if (setup) await setup(page); // e.g. a route that serves altered data (registered last, so it wins)
  await page.goto(`${BASE}/${file}${hash}`);
  return { page, ctx, errors, tag: `${file.replace('.html', '')}-${name}` };
}

async function noOverflow(page, tag, where) {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, w: window.innerWidth }));
  check(o.sw <= o.w + 1, `${tag} ${where}: page scrolls horizontally (${o.sw}px content in ${o.w}px viewport)`);
  // elements poking out of the viewport (hidden by a parent's overflow or not)
  const out = await page.evaluate(() => {
    const W = window.innerWidth;
    const clipped = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true; } return false; };
    return [...document.body.querySelectorAll('*')].filter((el) => {
      if (el.closest('svg') && el.tagName !== 'svg') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > W + 1 && getComputedStyle(el).position !== 'fixed' && !clipped(el);
    }).slice(0, 5).map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}`);
  });
  check(!out.length, `${tag} ${where}: elements extend past the ${o.w}px viewport: ${out.join(', ')}`);
}

// Pairs of visible globe labels whose boxes overlap by more than a few px.
async function labelOverlaps(page, selector) {
  return page.evaluate((sel) => {
    const boxes = [...document.querySelectorAll(sel)].filter((t) => {
      const cs = getComputedStyle(t);
      return t.textContent.trim() && cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05 && +(t.getAttribute('opacity') ?? 1) > 0.05;
    }).map((t) => ({ t: t.textContent.trim(), b: t.getBoundingClientRect() })).filter((x) => x.b.width > 0);
    const hits = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i].b, b = boxes[j].b;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 3 && oy > 3) hits.push(`${boxes[i].t} × ${boxes[j].t}`);
    }
    return hits;
  }, selector);
}

// Shared top nav: all three pages listed, the current one marked, nothing overflowing.
const NAV_PAGES = ['index.html', 'lng.html', 'agri.html'];
async function topNav(page, tag, file) {
  const nav = await page.evaluate(() => [...document.querySelectorAll('nav.topnav a')].map((a) => [a.getAttribute('href'), a.getAttribute('aria-current')]));
  const missing = NAV_PAGES.filter((f) => !nav.some(([h]) => h === f));
  check(!missing.length, `${tag}: top nav must link every page (missing ${missing.join(', ')})`);
  const brand = await page.evaluate(() => document.querySelector('nav.topnav .brand')?.textContent.trim());
  check(brand === 'Commodity Trade Flows', `${tag}: top nav brand is "${brand}", expected "Commodity Trade Flows"`);
  check(nav.filter(([, c]) => c === 'page').length === 1 && nav.find(([, c]) => c === 'page')?.[0] === file, `${tag}: top nav must mark ${file} as the current page`);
}

// ------------------------------------------------------------------ lng.html
async function testLng(vp) {
  const { page, ctx, errors, tag } = await openPage('lng.html', vp);
  await page.waitForFunction(() => /shipping legs/.test(document.querySelector('#meta-row')?.textContent || ''), null, { timeout: 15000 });
  await page.waitForTimeout(800);
  check(await page.locator('#globe path').count() > 50, `${tag}: globe did not draw`);
  await topNav(page, tag, 'lng.html');
  check(await page.locator('#kpis .kpi').count() >= 5, `${tag}: KPIs missing`);
  for (const id of ['#c-exp', '#c-imp', '#c-choke', '#c-gap', '#c-expo', '#c-wave', '#c-scen', '#c-prices', '#c-storage', '#c-charter', '#c-fleet', '#c-tonmile', '#c-tmlegs', '#c-regas', '#c-euutil', '#c-fsru', '#c-fsru-table', '#chain', '#timeline', '#gloss']) {
    check((await page.locator(id).innerHTML()).length > 50, `${tag}: ${id} is empty`);
  }
  // regression: the voyage calculator must not draw its default route on load
  // (that dims every leg and hides their volume labels)
  const legLabels = await page.evaluate(() => [...document.querySelectorAll('#globe text')]
    .filter((t) => t.__data__?.kind === 'leg' && t.style.display !== 'none').length);
  check(legLabels >= 3, `${tag}: only ${legLabels} leg volume labels visible on load`);
  check(!(await page.locator('#voy-clear').isVisible()), `${tag}: a voyage route is drawn on the globe at load`);
  await page.screenshot({ path: `${SHOTS}/${tag}-load.png`, fullPage: false });
  await readmeShot(page, vp[0] === 'desktop' ? 'lng-desktop' : 'lng-phone');
  await noOverflow(page, tag, 'on load');
  const ov = await labelOverlaps(page, '#globe text');
  if (ov.length) console.log(`  note ${tag}: ${ov.length} overlapping globe labels at default view: ${ov.slice(0, 6).join('; ')}`);
  check(ov.length <= 3, `${tag}: ${ov.length} overlapping globe labels at default view (${ov.slice(0, 4).join('; ')})`);

  // scenario toggle
  await page.click('#scenario button[data-s="2026"]');
  check(await page.locator('#scen-banner.now').count() === 1, `${tag}: 2026 scenario banner did not switch`);
  await page.waitForTimeout(300);
  await page.locator('.globe-pane').screenshot({ path: `${SHOTS}/${tag}-globe-2026.png` });
  if (vp[0] === 'desktop') await readmeShot(page.locator('main'), 'lng-2026');
  await page.click('#scenario button[data-s="2025"]');

  // every tab, select first row (and a few more), detail panel must fill
  const tabs = await page.locator('#tabs .tab').evaluateAll((els) => els.map((e) => e.dataset.t));
  check(tabs.length === 6, `${tag}: expected 6 tabs, got ${tabs.length}`);
  for (const t of tabs) {
    await page.click(`#tabs .tab[data-t="${t}"]`);
    const rows = page.locator('#list .row');
    const n = await rows.count();
    check(n > 0, `${tag}: tab ${t} has no rows`);
    for (const i of [...new Set([0, Math.floor(n / 2), n - 1])]) {
      await rows.nth(i).scrollIntoViewIfNeeded();
      await rows.nth(i).click();
      await page.waitForTimeout(250);
      const det = await page.locator('#detail').innerText();
      check(!/^Select a leg/.test(det.trim()) && det.length > 30, `${tag}: tab ${t} row ${i}: detail panel did not fill`);
    }
    await page.locator('main').screenshot({ path: `${SHOTS}/${tag}-tab-${t}.png` });
    await noOverflow(page, tag, `tab ${t}`);
  }

  // click a marker on the globe directly (a leg path)
  await page.click('#zreset'); await page.waitForTimeout(900);

  // zoom
  // the projection scale shows up in the sphere outline's width
  const scaleOf = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('#globe path')].map((p) => p.getBBox().width)));
  const before = await scaleOf();
  await page.click('#zin'); await page.waitForTimeout(500);
  await page.click('#zin'); await page.waitForTimeout(500);
  check((await scaleOf()) !== before, `${tag}: zoom in did not change the globe`);
  await page.locator('.globe-pane').screenshot({ path: `${SHOTS}/${tag}-zoomed.png` });
  const ovz = await labelOverlaps(page, '#globe text');
  if (ovz.length) console.log(`  note ${tag}: ${ovz.length} overlapping globe labels when zoomed: ${ovz.slice(0, 6).join('; ')}`);
  await page.click('#zout'); await page.waitForTimeout(500);
  await page.click('#zreset'); await page.waitForTimeout(900);

  // voyage calculator: Sabine Pass -> Tokyo with default (Oct 2026) passages
  const voyFrom = page.locator('#voy-in select').nth(0), voyTo = page.locator('#voy-in select').nth(1);
  await voyFrom.selectOption('Sabine Pass'); await voyTo.selectOption('Tokyo Bay terminals');
  await page.waitForTimeout(200);
  check(await page.locator('#voy-out table.voy tr').count() >= 2, `${tag}: Sabine Pass→Tokyo gave no route table`);
  // textContent, not innerText: the "Via" column is hidden at phone width
  const firstRow = await page.locator('#voy-out table.voy tr').nth(1).textContent();
  check(/Panama/.test(firstRow), `${tag}: Sabine Pass→Tokyo shortest route should go via Panama, got "${firstRow.replace(/\s+/g, ' ')}"`);
  await page.locator('#voy-out table.voy tr').nth(1).click();
  await page.waitForTimeout(900);
  check(await page.locator('#voy-clear').isVisible(), `${tag}: voyage clear button not shown after picking a route`);
  await page.locator('#voy-in').locator('..').screenshot({ path: `${SHOTS}/${tag}-voyage.png` });
  await noOverflow(page, tag, 'voyage table');
  await voyFrom.selectOption('Ras Laffan (14 trains)');
  await page.waitForTimeout(200);
  check(/No open route/.test(await page.locator('#voy-out').innerText()), `${tag}: Ras Laffan→Tokyo with Hormuz closed should say "No open route"`);
  await page.locator('#voy-in input[data-k="hormuz"]').check();
  check(await page.locator('#voy-out table.voy tr').count() >= 2, `${tag}: Ras Laffan→Tokyo with Hormuz open gave no route`);
  await page.locator('#voy-in .presets:not(.charter) button').first().click();
  check(/No open route/.test(await page.locator('#voy-out').innerText()), `${tag}: "Oct 2026 conditions" preset did not close Hormuz`);
  await voyFrom.selectOption('Sabine Pass');
  await page.click('#voy-clear');

  // arbitrage sliders: push JKM down so Europe wins, then up so Asia wins
  const slider = async (i, v) => page.locator('#arb-inputs input[type=range]').nth(i).evaluate((el, val) => {
    el.value = val; el.dispatchEvent(new Event('input', { bubbles: true }));
  }, v);
  await slider(2, 6);
  check(/NW Europe[\s\S]*✓ best/.test(await page.locator('#arb-out').innerText()), `${tag}: low JKM should make Europe the best destination`);
  await slider(2, 40);
  check(/Japan via Panama[\s\S]*✓ best/.test(await page.locator('#arb-out').innerText()), `${tag}: high JKM should make Japan via Panama the best destination`);
  await page.locator('#arb-inputs button').first().click();
  check(/\$10\.50/.test(await page.locator('#arb-inputs').innerText()), `${tag}: pre-crisis preset did not set prices`);
  // "Latest month" preset reads the newest month from data/prices.json
  const prices = await page.evaluate(() => fetch('data/prices.json').then((r) => r.json()));
  const lm = prices.monthly.at(-1);
  await page.locator('#arb-inputs button').nth(1).click();
  const arbText = await page.locator('#arb-inputs').innerText();
  check(arbText.includes(`$${lm.ttf.toFixed(2)}`) && arbText.includes(`$${lm.hh.toFixed(2)}`), `${tag}: latest-month preset did not load TTF/HH for ${lm.month}`);
  await page.locator('#arb-inputs').locator('..').locator('..').screenshot({ path: `${SHOTS}/${tag}-arbitrage.png` });

  // fleet & freight: charter default = latest Atlantic print, Pacific preset, tooltips, sourced Panama toll
  const fleet = await page.evaluate(() => fetch('data/fleet.json').then((r) => r.json()));
  const lastA = fleet.charter.prints.filter((p) => p.atlantic != null).at(-1), lastP = fleet.charter.prints.filter((p) => p.pacific != null).at(-1);
  const fmtUsd = (v) => '$' + v.toLocaleString('en-US');
  await voyFrom.selectOption('Sabine Pass'); await voyTo.selectOption('Tokyo Bay terminals');
  check((await page.locator('#voy-in').innerText()).includes(fmtUsd(lastA.atlantic)), `${tag}: voyage charter default is not the latest Atlantic print (${lastA.atlantic})`);
  check(/ACP toll/.test(await page.locator('#voy-out').innerText()), `${tag}: voyage note does not cite the ACP Panama toll`);
  const freightA = await page.locator('#voy-out table.voy tr').nth(1).locator('td').nth(5).textContent();
  await page.locator('#voy-in .presets.charter button').nth(1).click();
  check((await page.locator('#voy-in').innerText()).includes(fmtUsd(lastP.pacific)), `${tag}: Pacific spot preset did not set the charter rate`);
  const freightP = await page.locator('#voy-out table.voy tr').nth(1).locator('td').nth(5).textContent();
  check(freightA !== freightP, `${tag}: changing the charter rate did not change freight (${freightA})`);
  await page.click('#voy-clear').catch(() => {});
  const nPrints = fleet.charter.prints.reduce((n, p) => n + (p.atlantic != null) + (p.pacific != null), 0);
  check(await page.locator('#c-charter svg .pt').count() === nPrints, `${tag}: charter chart should draw ${nPrints} prints`);
  check(/Hormuz closed/.test(await page.locator('#c-charter').innerText()), `${tag}: charter chart missing the Hormuz annotation`);
  check(await page.locator('#c-fleet svg rect').count() >= fleet.fleet.deliveries.length, `${tag}: deliveries bars missing`);
  check(/Ships kept busy/.test(await page.locator('#c-tonmile').innerText()), `${tag}: ton-mile table missing`);
  await page.locator('#c-charter').scrollIntoViewIfNeeded();
  await page.locator('#c-charter svg .hit').last().hover();
  check(/Spark|Reuters/.test(await page.locator('#tip').innerText()), `${tag}: charter tooltip did not show a source`);
  await page.locator('#c-tmlegs svg g rect').last().hover();
  check(/bn t·nm/.test(await page.locator('#tip').innerText()), `${tag}: ton-mile bar tooltip did not show`);
  await page.mouse.move(0, 0);
  await page.locator('#c-charter').locator('..').locator('..').screenshot({ path: `${SHOTS}/${tag}-fleet-freight.png` });
  const fov = await labelOverlaps(page, '#c-charter svg text, #c-fleet svg text, #c-tmlegs svg text');
  check(fov.length === 0, `${tag}: overlapping fleet/freight chart labels: ${fov.slice(0, 4).join('; ')}`);

  // import side: one utilisation bar per country, EU trend, FSRU chart + table, tooltips with sources, terminal capacity in the detail panel
  const lngData = await page.evaluate(() => fetch('data/lng.json').then((r) => r.json()));
  const RC = lngData.regasCapacity;
  check(await page.locator('#c-regas .hb .track').count() === RC.countries.length, `${tag}: regas chart should have ${RC.countries.length} country bars`);
  check(await page.locator('#c-euutil svg rect').count() === RC.euUtilisation.length, `${tag}: EU utilisation chart should have ${RC.euUtilisation.length} bars`);
  check(await page.locator('#c-fsru svg rect.seg').count() === RC.fsrus.filter((f) => f.capacityBcm != null).length, `${tag}: FSRU chart segments missing`);
  check(await page.locator('#c-fsru-table tr').count() === RC.fsrus.length + 1, `${tag}: FSRU table should list ${RC.fsrus.length} units`);
  check((await page.locator('#c-regas-glob').innerText()).includes('1,247 Mtpa'), `${tag}: world regas tile missing`);
  await page.locator('#c-regas').scrollIntoViewIfNeeded();
  await page.locator('#c-regas .hb .track').first().hover();
  check(/Imports .* Mt ÷ capacity/.test(await page.locator('#tip').innerText()) && /Capacity: /.test(await page.locator('#tip').innerText()), `${tag}: regas bar tooltip did not show the calculation and source`);
  await page.locator('#c-fsru svg rect.seg').first().hover();
  check(/bcm\/yr/.test(await page.locator('#tip').innerText()), `${tag}: FSRU tooltip did not show`);
  await page.mouse.move(0, 0);
  await page.locator('#c-regas').locator('..').locator('..').screenshot({ path: `${SHOTS}/${tag}-regas.png` });
  const rov = await labelOverlaps(page, '#c-euutil svg text, #c-fsru svg text');
  check(rov.length === 0, `${tag}: overlapping regas chart labels: ${rov.slice(0, 4).join('; ')}`);
  await page.click('#tabs .tab[data-t="regas"]');
  const dahej = page.locator('#list .row', { hasText: 'Dahej' });
  await dahej.scrollIntoViewIfNeeded(); await dahej.click(); await page.waitForTimeout(250);
  const det = await page.locator('#detail').innerText();
  check(/Terminal regas capacity: 17\.5 Mtpa/.test(det) && /import capacity used in 2025/.test(det), `${tag}: Dahej detail panel lacks capacity/utilisation`);
  const marmara = page.locator('#list .row', { hasText: 'Marmara' });
  await marmara.scrollIntoViewIfNeeded(); await marmara.click(); await page.waitForTimeout(250);
  check(/Turkey as a whole: .*% of/.test(await page.locator('#detail').innerText()), `${tag}: Turkey terminal does not find the Türkiye capacity row`);
  await page.click('#tabs .tab[data-t="legs"]');
  await noOverflow(page, tag, 'regas');

  // prices & storage charts: one line per series, both shock annotations, hover tooltips
  check(await page.locator('#c-prices svg path').count() >= 3, `${tag}: price chart lines missing`);
  const pricesText = await page.locator('#c-prices').innerText();
  check(/Hormuz closed/.test(pricesText) && /Ras Laffan/.test(pricesText), `${tag}: price chart is missing the 28 Feb / 18 Mar annotations`);
  check(await page.locator('#c-storage svg circle').count() >= prices.storage.fill2026.length, `${tag}: storage chart points missing`);
  await page.locator('#c-prices').scrollIntoViewIfNeeded();
  const box = await page.locator('#c-prices svg rect').last().boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.15);
  check(/TTF \(Europe\): \$/.test(await page.locator('#tip').innerText()), `${tag}: price chart hover tooltip did not show`);
  await page.mouse.move(0, 0);
  await page.locator('#c-prices').locator('..').locator('..').screenshot({ path: `${SHOTS}/${tag}-prices-storage.png` });
  if (vp[0] === 'desktop') await readmeShot(page.locator('#c-prices').locator('..').locator('..'), 'lng-prices');
  const pov = await labelOverlaps(page, '#c-prices svg text, #c-storage svg text');
  check(pov.length === 0, `${tag}: overlapping chart labels: ${pov.slice(0, 4).join('; ')}`);
  await noOverflow(page, tag, 'arbitrage');

  // tooltips on chart rows / globe
  const hb = page.locator('#c-exp .hb > *').nth(1);
  if (await hb.count()) await hb.hover();

  // layer toggles
  for (const l of ['proj', 'labels', 'seas', 'events']) await page.locator(`#layers input[data-l="${l}"]`).click();
  await page.waitForTimeout(200);
  for (const l of ['proj', 'labels', 'seas', 'events']) await page.locator(`#layers input[data-l="${l}"]`).click();

  // spin on and off
  await page.click('#spin'); await page.waitForTimeout(400); await page.click('#spin');

  await page.screenshot({ path: `${SHOTS}/${tag}-full.png`, fullPage: true });
  await noOverflow(page, tag, 'end');
  for (const e of errors) failures.push(`${tag}: ${e}`);
  await ctx.close();
}

// ------------------------------------------------------------------ agri.html
async function testAgri(vp) {
  const agri = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri.json'), 'utf8'));
  const { page, ctx, errors, tag } = await openPage('agri.html', vp);
  const ready = await page.waitForFunction(() => { const t = document.querySelector('#meta-row')?.textContent || ''; return t.trim() && !/loading/i.test(t); }, null, { timeout: 15000 }).then(() => true, () => false);
  check(ready, `${tag}: page did not finish loading (#meta-row still empty or "loading")`);
  if (!ready) { for (const e of errors) failures.push(`${tag}: ${e}`); await ctx.close(); return; }
  await page.waitForTimeout(800);
  check(await page.locator('#globe path').count() > 50, `${tag}: globe did not draw`);
  check(agri.legs.length >= 30 && agri.legs.length <= 40, `${tag}: expected 30–40 legs, data has ${agri.legs.length}`);
  await topNav(page, tag, 'agri.html');
  check(await page.locator('#globe g.legs path').count() === agri.legs.length, `${tag}: expected ${agri.legs.length} leg paths, got ${await page.locator('#globe g.legs path').count()}`);
  for (const g of ['legs', 'hubs', 'chokes', 'regions', 'anchorages', 'events']) check(await page.locator(`#globe g.${g}`).count() === 1, `${tag}: layer group g.${g} missing`);
  check(await page.locator('#globe g.hubs > g').count() === agri.hubs.length, `${tag}: expected ${agri.hubs.length} hub markers`);
  await page.screenshot({ path: `${SHOTS}/${tag}-load.png`, fullPage: false });
  await noOverflow(page, tag, 'on load');
  const ov = await labelOverlaps(page, '#globe text');
  if (ov.length) console.log(`  note ${tag}: ${ov.length} overlapping globe labels at default view: ${ov.slice(0, 6).join('; ')}`);
  check(ov.length <= 3, `${tag}: ${ov.length} overlapping globe labels at default view (${ov.slice(0, 4).join('; ')})`);

  // commodity filter: a segmented control with aria-pressed; legs of other commodities leave the globe
  const commodities = await page.locator('#commodity button').evaluateAll((els) => els.map((e) => e.dataset.c));
  check(commodities.join() === 'all,soy,corn,wheat,fert', `${tag}: commodity filter buttons are ${commodities.join()}`);
  for (const c of commodities) {
    await page.click(`#commodity button[data-c="${c}"]`);
    await page.waitForTimeout(150);
    check(await page.locator(`#commodity button[aria-pressed="true"]`).getAttribute('data-c') === c && await page.locator('#commodity button[aria-pressed="true"]').count() === 1, `${tag}: filter ${c} not marked pressed`);
    const want = agri.legs.filter((l) => c === 'all' || l.commodity === c).length;
    check(await page.locator('#globe g.legs path').count() === want, `${tag}: filter ${c} should draw ${want} legs`);
  }
  await page.click('#commodity button[data-c="all"]');

  // every commodity keeps enough legs on the globe (fertiliser counts its direction legs)
  for (const c of ['soy', 'corn', 'wheat', 'fert']) check(agri.legs.filter((l) => l.commodity === c).length >= 4, `${tag}: commodity ${c} has fewer than 4 legs`);
  // a direction leg says "main trade direction" and shows no tonnage
  const dir = agri.legs.find((l) => l.kind === 'direction');
  await page.evaluate((id) => select('leg', id, { noRotate: true }), dir.id);
  check(/main trade direction/.test(await page.locator('#detail').innerText()), `${tag}: direction leg detail lacks "main trade direction"`);
  check(!/\bMt\b/.test(await page.locator('#detail .fig').innerText()), `${tag}: direction leg detail shows a tonnage`);
  // a flow leg shows tonnes, year, reported side and a source link
  const flow = agri.legs.find((l) => l.kind === 'flow' && l.commodity === 'soy');
  await page.evaluate((id) => select('leg', id, { noRotate: true }), flow.id);
  const flowFig = await page.locator('#detail .fig').innerText();
  check(/Mt/.test(flowFig) && flowFig.includes(String(flow.year)) && flowFig.includes(`${flow.reported}-reported`), `${tag}: flow leg detail lacks tonnes/year/reported side: ${flowFig}`);
  check(await page.locator('#detail .src a[href^="http"]').count() > 0, `${tag}: leg detail has no source link`);
  // filter hides the selection: the soy leg is dropped when the filter switches to wheat (Review Focus 3)
  await page.click('#commodity button[data-c="wheat"]');
  await page.waitForTimeout(150);
  check(await page.evaluate(() => state.selected) === null, `${tag}: selected soy leg survived the wheat filter`);
  check(await page.locator('#detail .placeholder').count() === 1, `${tag}: detail panel did not reset after the filter hid the selection`);
  // Fertiliser + 2026 still draws its legs (halted ones dashed grey, not removed)
  await page.click('#commodity button[data-c="fert"]');
  await page.click('#scenario button[data-s="2026"]');
  await page.waitForTimeout(200);
  const fertShown = await page.evaluate(() => [...document.querySelectorAll('#globe g.legs path')].filter((p) => p.getAttribute('d') && getComputedStyle(p).display !== 'none' && +p.getAttribute('opacity') > 0.05).length);
  check(fertShown > 0, `${tag}: Fertiliser + 2026 draws no legs`);
  await page.click('#scenario button[data-s="2025"]');
  await page.click('#commodity button[data-c="all"]');
  // hub detail shows its sourced export totals
  const hubWithTotals = agri.hubs.find((h) => h.exportsMt);
  await page.evaluate((id) => select('hub', id, { noRotate: true }), hubWithTotals.id);
  check(/exports/.test(await page.locator('#detail .fig').innerText()), `${tag}: hub detail lacks its export totals`);
  await page.evaluate(() => { state.selected = null; refresh(); });

  // scenario toggle
  await page.click('#scenario button[data-s="2026"]');
  check(await page.locator('#scen-banner.now').count() === 1, `${tag}: 2026 scenario banner did not switch`);
  check(await page.evaluate(() => state.scenario) === '2026', `${tag}: state.scenario did not switch`);
  await page.waitForTimeout(300);
  await page.locator('.globe-pane').screenshot({ path: `${SHOTS}/${tag}-globe-2026.png` });
  // 2026: US Gulf → China soy is drawn round the Cape of Good Hope (south of 30°S), not through Panama
  const usChinaMinLat = await page.evaluate(() => {
    const p = [...document.querySelectorAll('#globe g.legs path')].find((n) => n.__data__?.key === 'us-china-soy');
    return p ? Math.min(...p.__data__.line.coordinates.map((c) => c[1])) : null;
  });
  check(usChinaMinLat != null && usChinaMinLat < -30, `${tag}: 2026 US Gulf → China soy should pass south of 30°S (Cape), min lat ${usChinaMinLat}`);
  // Gulf fertiliser legs through Hormuz are halted: dashed and grey
  const gulfFert = agri.legs.filter((l) => l.commodity === 'fert' && l.via.includes('hormuz') && l.status2026 === 'halted').map((l) => l.id);
  check(gulfFert.length >= 2, `${tag}: expected halted Gulf fertiliser legs through Hormuz, data has ${gulfFert.length}`);
  const gulfStyle = await page.evaluate((ids) => [...document.querySelectorAll('#globe g.legs path')].filter((n) => ids.includes(n.__data__?.key))
    .map((n) => ({ id: n.__data__.key, dash: n.getAttribute('stroke-dasharray'), stroke: n.getAttribute('stroke') })), gulfFert);
  check(gulfStyle.length === gulfFert.length && gulfStyle.every((s) => s.dash && s.stroke === '#8a96a3'), `${tag}: 2026 Gulf fertiliser legs should be dashed grey: ${JSON.stringify(gulfStyle)}`);
  // disrupted legs turn amber (STATUS.disrupted)
  const disrupted = agri.legs.find((l) => l.status2026 === 'disrupted');
  const disStroke = await page.evaluate((id) => [...document.querySelectorAll('#globe g.legs path')].find((n) => n.__data__?.key === id)?.getAttribute('stroke'), disrupted.id);
  check(disStroke === '#ec835a', `${tag}: 2026 disrupted leg ${disrupted.id} should be amber, stroke ${disStroke}`);
  // 2026 shows the event markers and the closure / attack zones; the baseline shows neither
  check(await page.locator('#globe g.events g.ev').count() > 10, `${tag}: 2026 shows too few event markers`);
  check(agri.zones.length >= 3 && await page.locator('#globe g.zones path').count() === agri.zones.length, `${tag}: 2026 should draw the ${agri.zones.length} zones`);
  await page.click('#scenario button[data-s="2025"]');
  await page.waitForTimeout(150);
  check(await page.locator('#globe g.zones path').count() === 0, `${tag}: 2025 baseline should draw no 2026 zones`);
  check(await page.locator('#globe g.events g.ev').count() === 0, `${tag}: 2025 baseline should draw no 2026 event markers`);

  // chokepoint ids used by the voyage calculator and the chokepoint charts
  const chokeIds = agri.chokepoints.map((c) => c.id);
  for (const id of ['hormuz', 'redsea', 'suez', 'panama', 'cape', 'malacca', 'turkish', 'kerch', 'gibraltar']) check(chokeIds.includes(id), `${tag}: chokepoint ${id} missing`);

  // side panel: every tab fills the list; the first row fills the detail panel
  const tabs = await page.locator('#tabs .tab').evaluateAll((els) => els.map((e) => e.dataset.mode));
  check(tabs.join() === 'legs,hubs,chokes,regions,events', `${tag}: tabs are ${tabs.join()}, expected legs,hubs,chokes,regions,events`);
  for (const t of tabs) {
    await page.click(`#tabs .tab[data-mode="${t}"]`);
    const rows = page.locator('#list .row');
    check(await rows.count() > 0, `${tag}: tab ${t} has no rows`);
    if (!(await rows.count())) continue;
    await rows.first().scrollIntoViewIfNeeded();
    await rows.first().click({ position: { x: 8, y: 8 } }); // the title, not an event row's source link
    await page.waitForTimeout(250);
    const det = (await page.locator('#detail').innerText()).trim();
    check(!(await page.locator('#detail .placeholder').count()) && det.length > 30, `${tag}: tab ${t}: detail panel did not fill`);
    check(/Source/.test(det), `${tag}: tab ${t}: detail panel has no source`);
    await page.locator('main').screenshot({ path: `${SHOTS}/${tag}-tab-${t}.png` });
    await noOverflow(page, tag, `tab ${t}`);
  }

  // events tab: >= 20 dated 2026 events, each row with a source link; one with a location flies the globe there
  await page.click('#zreset'); await page.waitForTimeout(1100);
  await page.click('#tabs .tab[data-mode="events"]');
  const evRows = page.locator('#list .row');
  check(await evRows.count() >= 20, `${tag}: events tab lists ${await evRows.count()} rows, expected >= 20`);
  const noLink = await evRows.evaluateAll((rows) => rows.filter((r) => !r.querySelector('a[href^="http"]')).length);
  check(noLink === 0, `${tag}: ${noLink} event rows without a source link`);
  const located = agri.events.findIndex((e) => e.lat != null);
  check(await page.evaluate(() => state.k) < 1.01, `${tag}: zoom not reset before the event click`);
  if (located >= 0 && await evRows.count() > located) {
    await evRows.nth(located).scrollIntoViewIfNeeded();
    await evRows.nth(located).click({ position: { x: 8, y: 8 } });
    await page.waitForTimeout(1300);
    check(await page.evaluate(() => state.k) > 1.01, `${tag}: clicking a located event did not fly the globe (k ${await page.evaluate(() => state.k)})`);
    check((await page.locator('#detail').innerText()).includes(agri.events[located].title), `${tag}: event detail lacks its title`);
    check(await page.locator('#detail .src a[href^="http"]').count() > 0, `${tag}: event detail has no source link`);
  }

  // zoom changes the globe
  await page.click('#zreset'); await page.waitForTimeout(900);
  const scaleOf = () => page.evaluate(() => Math.max(...[...document.querySelectorAll('#globe path')].map((p) => p.getBBox().width)));
  const before = await scaleOf();
  await page.click('#zin'); await page.waitForTimeout(500);
  check((await scaleOf()) !== before, `${tag}: zoom in did not change the globe`);
  await page.click('#zreset'); await page.waitForTimeout(900);

  // section 2, "Who exports, who imports": per-crop bars, year toggle, fertiliser exporters, tables, as-of dates
  const psd = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/psd.json'), 'utf8'));
  const fert = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/fert.json'), 'utf8'));
  const chartCount = await page.locator('#who .chart').count();
  check(chartCount === 7, `${tag}: section 2 should have 7 charts (3 crops x exporters/importers + fertiliser), has ${chartCount}`);
  for (const id of await page.locator('#who .chart').evaluateAll((els) => els.map((e) => e.id))) {
    check(await page.locator(`#${id} .asof`).count() === 1 && /\d{4}-\d\d-\d\d/.test(await page.locator(`#${id} .asof`).innerText()), `${tag}: #${id} lacks an ISO as-of date`);
    check(await page.locator(`#${id} .hb .track`).count() >= 5, `${tag}: #${id} draws fewer than 5 bars`);
  }
  check(await page.locator('#who details.tview').count() === 4, `${tag}: each of the 4 cards needs a table view`);
  const topSoy = async () => (await page.locator('#bars-soy-exp .val').first().innerText()).trim();
  check(await topSoy() === `${psd.crops.soy.exporters[0].mt[psd.years[1]].toFixed(1)} Mt`, `${tag}: soy top exporter bar should read the latest year (got "${await topSoy()}")`);
  await page.locator(`#my button[data-y="${psd.years[0]}"]`).click();
  const us24 = psd.crops.soy.exporters.find((e) => e.name === 'United States').mt[psd.years[0]];
  check(await topSoy() === `${psd.crops.soy.exporters.slice().sort((a, b) => b.mt[psd.years[0]] - a.mt[psd.years[0]])[0].mt[psd.years[0]].toFixed(1)} Mt`, `${tag}: year toggle did not change the soy bars (US ${us24})`);
  check((await page.locator('#bars-soy-exp .lab').allInnerTexts()).includes('United States'), `${tag}: soy exporters lack the United States`);
  await page.locator('#fert-product button[data-p="ammonia"]').click();
  check((await page.locator('#bars-fert-exp .lab').first().innerText()) === fert.products.ammonia.exporters[0].name, `${tag}: fertiliser product toggle did not switch to ammonia`);
  await page.locator('#fert-product button[data-p="urea"]').click();
  const xRows = fert.products.urea.exporters.slice(0, 8).some((r) => r.flag === 'X');
  check(xRows === (await page.locator('#ch-fert-exp .flagnote').count() === 1), `${tag}: the FAOSTAT flag X note must show exactly when a flag-X row is displayed`);
  if (xRows) check(/FAOSTAT flag X: from international organisations/.test(await page.locator('#ch-fert-exp .flagnote').innerText()), `${tag}: flag X note wording`);
  await page.locator('#card-fert details.tview summary').click();
  check(/FAOSTAT flag/.test(await page.locator('#card-fert details.tview').innerText()) && /X: from international organisations/.test(await page.locator('#card-fert details.tview').innerText()), `${tag}: fertiliser table lacks the flag column`);
  await page.locator('#who').scrollIntoViewIfNeeded();
  await page.locator('#who').screenshot({ path: `${SHOTS}/${tag}-who.png` });
  await page.locator(`#my button[data-y="${psd.years[1]}"]`).click();

  // section 3, "Prices and fertiliser affordability": three monthly groups with event marks, urea ÷ maize since 2000
  const prices = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/prices.json'), 'utf8'));
  const priceIds = await page.locator('#prices .chart').evaluateAll((els) => els.map((e) => e.id));
  check(JSON.stringify(priceIds) === JSON.stringify(['ch-price-grains', 'ch-price-oilseeds', 'ch-price-fertiliser', 'ch-afford']), `${tag}: section 3 charts are ${priceIds}`);
  for (const id of priceIds) {
    check(await page.locator(`#${id} .asof`).count() === 1 && /\d{4}-\d\d-\d\d/.test(await page.locator(`#${id} .asof`).innerText()), `${tag}: #${id} lacks an ISO as-of date`);
    check(await page.locator(`#${id} svg path.line`).count() >= 1, `${tag}: #${id} draws no line`);
    check(/creativecommons|CC BY 4\.0/.test(await page.locator(`#${id} .foot`).innerText()), `${tag}: #${id} foot lacks the licence`);
  }
  for (const id of ['ch-price-grains', 'ch-price-oilseeds', 'ch-price-fertiliser']) {
    check(await page.locator(`#${id} svg path.line`).count() === 3, `${tag}: #${id} should draw 3 series`);
    const marks = await page.locator(`#${id} .mark-g`).evaluateAll((els) => els.map((e) => e.dataset.mark));
    for (const l of ['Hormuz closes', 'QAFCO shuts', 'Panama draft cut']) check(marks.includes(l), `${tag}: #${id} lacks the "${l}" annotation`);
  }
  check(await page.locator('#ch-price-oilseeds .mark-g[data-mark^="basis change"]').count() === 1, `${tag}: oilseeds chart lacks the Jan 2025 basis-change mark`);
  check(/Jan 2025/.test(await page.locator('#ch-price-oilseeds .flagnote').innerText()), `${tag}: oilseeds basis note`);
  const afford = Number(await page.locator('#ch-afford path.line-afford').getAttribute('data-points'));
  check(afford > 300, `${tag}: affordability chart has ${afford} points, needs > 300`);
  check(await page.locator('#ch-afford line.median').count() === 1, `${tag}: affordability chart lacks the median line`);
  const d3fmt = (v) => Math.round(v).toLocaleString('en-US');
  // page-vs-file consistency (not value pins: the data moves every month)
  const lastU = prices.series.urea.points.at(-1), lastM = prices.series.maize.points.at(-1);
  check(lastU[0] === prices.latest && lastM[0] === prices.latest && lastU[1] > 0 && lastM[1] > 0, `${tag}: urea and maize should both reach ${prices.latest}`);
  const ratio = (lastU[1] / lastM[1]).toFixed(2);
  check((await page.locator('#cap-afford').innerText()).includes(`: ${ratio};`), `${tag}: affordability caption lacks the latest ratio ${ratio}`);
  const kclNote = await page.locator('#ch-price-fertiliser .flagnote').allInnerTexts();
  check(kclNote.some((t) => /Jan 2020.*Vancouver/.test(t)) && kclNote.some((t) => /Mar 2022.*Black Sea/.test(t)), `${tag}: fertiliser notes lack the potash (Jan 2020) and urea (Mar 2022) basis changes`);
  check(await page.locator('#prices details.tview').count() === 4, `${tag}: each of the 4 price cards needs a table view`);
  await page.locator('#card-afford details.tview summary').click();
  check((await page.locator('#card-afford table.tv tbody tr').first().innerText()).startsWith(prices.latest), `${tag}: affordability table should start at the latest month`);
  const cells = await page.locator('#card-afford table.tv tbody tr').first().locator('td').allInnerTexts();
  check(cells[1] === d3fmt(lastU[1]) && cells[2] === lastM[1].toFixed(1) && cells[3] === ratio, `${tag}: affordability table first row ${cells} disagrees with prices.json`);
  await page.locator('#ch-price-fertiliser .hit').hover({ position: { x: 200, y: 100 } });
  check(/\$/.test(await page.locator('#tip').innerText()) && /Urea/.test(await page.locator('#tip').innerText()), `${tag}: hovering the fertiliser chart shows no values`);
  await page.mouse.move(0, 0);
  await page.locator('#prices').scrollIntoViewIfNeeded();
  await page.locator('#prices').screenshot({ path: `${SHOTS}/${tag}-prices.png` });

  // section 4, "Ocean freight": Gulf and PNW to Japan since 2015, their spread, the latest GTR fixtures table
  const freight = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/freight.json'), 'utf8'));
  const frIds = await page.locator('#freight .chart').evaluateAll((els) => els.map((e) => e.id));
  check(JSON.stringify(frIds) === JSON.stringify(['ch-freight-rates', 'ch-freight-spread', 'ch-fixtures']), `${tag}: section 4 charts are ${frIds}`);
  for (const id of frIds) {
    check(await page.locator(`#${id} .asof`).count() === 1 && /\d{4}-\d\d-\d\d/.test(await page.locator(`#${id} .asof`).innerText()), `${tag}: #${id} lacks an ISO as-of date`);
    const foot = await page.locator(`#${id} .foot`).innerText();
    check(/USDA|ams\.usda\.gov/.test(foot) && /public domain/.test(foot), `${tag}: #${id} foot lacks the USDA source and licence`);
  }
  const nFrom2015 = freight.monthly.gulf_japan.filter((p) => p[0] >= '2015-01').length;
  check(await page.locator('#ch-freight-rates path.line').count() === 2, `${tag}: freight chart should draw 2 lines`);
  check(Number(await page.locator('#ch-freight-rates path.line-gulf_japan').getAttribute('data-points')) === nFrom2015, `${tag}: freight chart should plot ${nFrom2015} months`);
  check(await page.locator('#ch-freight-rates .mark-g[data-mark="Hormuz closes"]').count() === 1, `${tag}: freight chart lacks the Hormuz annotation`);
  check(await page.locator('#ch-freight-spread path.line-spread').count() === 1 && await page.locator('#ch-freight-spread line.median').count() === 1, `${tag}: spread chart lacks its line or median`);
  const lastG = freight.monthly.gulf_japan.at(-1), lastP = freight.monthly.pnw_japan.at(-1);
  check(lastG[0] === lastP[0], `${tag}: Gulf and PNW series end in different months`);
  check((await page.locator('#cap-spread').innerText()).includes(`$${(lastG[1] - lastP[1]).toFixed(2)};`), `${tag}: spread caption lacks the latest spread`);
  const fxRows = await page.locator('#fixtures-table tbody tr').count();
  check(fxRows >= 3 && fxRows === freight.fixtures.rows.length, `${tag}: fixtures table has ${fxRows} rows, file has ${freight.fixtures.rows.length}`);
  check((await page.locator('#fixtures-table tbody tr').first().innerText()).includes(freight.fixtures.rows[0].usdPerT.toFixed(2)), `${tag}: first fixture row disagrees with freight.json`);
  check(await page.locator(`#card-fixtures a[href="${freight.fixtures.pdf}"]`).count() >= 1, `${tag}: fixtures table lacks its PDF link`);
  check(await page.locator('#freight details.tview').count() === 2, `${tag}: the two freight charts need table views`);
  await page.locator('#ch-freight-rates .hit').hover({ position: { x: 200, y: 100 } });
  check(/US Gulf/.test(await page.locator('#tip').innerText()), `${tag}: hovering the freight chart shows no values`);
  await page.mouse.move(0, 0);
  await page.locator('#freight').scrollIntoViewIfNeeded();
  await page.locator('#freight').screenshot({ path: `${SHOTS}/${tag}-freight.png` });

  // section 5, "Chokepoint traffic and the BSGI": one mini chart per chokepoint (page vs file, no pinned values), BSGI bars
  const cp = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/chokepoints.json'), 'utf8'));
  const bsgi = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/bsgi.json'), 'utf8'));
  const trIds = await page.locator('#traffic .chart').evaluateAll((els) => els.map((e) => e.id));
  check(JSON.stringify(trIds) === JSON.stringify(['ch-choke-traffic', 'ch-bsgi-monthly', 'ch-bsgi-commodity']), `${tag}: section 5 charts are ${trIds}`);
  for (const id of trIds) {
    check(await page.locator(`#${id} .asof`).count() === 1 && /\d{4}-\d\d-\d\d/.test(await page.locator(`#${id} .asof`).innerText()), `${tag}: #${id} lacks an ISO as-of date`);
  }
  check((await page.locator('#ch-choke-traffic .asof').innerText()).includes(cp.asOf) && /IMF|International Monetary Fund/.test(await page.locator('#ch-choke-traffic .foot').innerText()), `${tag}: traffic chart as-of/source disagrees with chokepoints.json`);
  check((await page.locator('#ch-bsgi-monthly .asof').innerText()).includes(bsgi.asOf) && /CC BY/.test(await page.locator('#ch-bsgi-monthly .foot').innerText()), `${tag}: BSGI chart as-of/licence disagrees with bsgi.json`);
  const nMini = Object.keys(cp.chokepoints).length;
  check(await page.locator('#ch-choke-traffic .mini').count() === nMini + cp.missing.length, `${tag}: expected ${nMini} mini charts (+${cp.missing.length} missing notes)`);
  for (const id of Object.keys(cp.chokepoints)) {
    const nComplete = cp.chokepoints[id].weekly.filter((w) => !w[2]).length;
    check(Number(await page.locator(`#ch-choke-traffic .mini[data-choke="${id}"] path.spark-line`).getAttribute('data-points')) === nComplete, `${tag}: mini chart ${id} should plot ${nComplete} complete weeks`);
  }
  check(await page.locator('#ch-choke-traffic .mini line.baseline').count() === nMini, `${tag}: each mini chart needs its 2023 baseline`);
  check(await page.locator('#ch-bsgi-monthly rect.bsgi-bar').count() >= bsgi.months.length, `${tag}: BSGI bars missing`);
  check((await page.locator('#cap-bsgi').innerText()).includes((bsgi.total_t / 1e6).toFixed(2)), `${tag}: BSGI caption lacks the file's total`);
  check(await page.locator('#bars-bsgi-commodity .hb .track').count() === 7, `${tag}: BSGI commodity chart should have 6 + other bars`);
  check(await page.locator('#traffic details.tview').count() === 3, `${tag}: the three section 5 charts need table views`);
  await page.locator('#ch-choke-traffic .mini .hit').first().hover({ position: { x: 100, y: 30 } });
  check(/dry-bulk ships a day/.test(await page.locator('#tip').innerText()), `${tag}: hovering a mini chart shows no values`);
  await page.mouse.move(0, 0);
  await page.locator('#traffic').scrollIntoViewIfNeeded();
  await page.locator('#traffic').screenshot({ path: `${SHOTS}/${tag}-traffic.png` });
  // section 6, rivers: three gauge panels, each with its own as-of date (page vs file, no pinned values)
  const riv = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/rivers.json'), 'utf8'));
  const rvIds = await page.locator('#rivers .chart').evaluateAll((els) => els.map((e) => e.id));
  check(JSON.stringify(rvIds) === JSON.stringify(['ch-river-stlouis_stage', 'ch-river-memphis_flow', 'ch-river-rosario_level']), `${tag}: section 6 charts are ${rvIds}`);
  for (const [gid, g] of Object.entries(riv.gauges)) {
    const ch = `#ch-river-${gid}`;
    check((await page.locator(`${ch} .asof`).innerText()).includes(g.last), `${tag}: ${gid} as-of disagrees with rivers.json (${g.last})`);
    check(Number(await page.locator(`${ch} path.line-cur`).getAttribute('data-points')) === g.series.filter((p) => p[0].startsWith(String(g.year))).length, `${tag}: ${gid} plots the wrong number of points for ${g.year}`);
    check(await page.locator(`${ch} path.band`).count() === 1 && await page.locator(`${ch} path.median`).count() === 1, `${tag}: ${gid} lacks its p10-p90 band or median`);
    check((await page.locator(`${ch} .foot`).innerText()).includes(g.source), `${tag}: ${gid} footer lacks its source link`);
  }
  check(await page.locator('#rivers details.tview').count() === 3, `${tag}: the three section 6 charts need table views`);
  check(/no licence or terms statement/i.test(await page.locator('#card-river-rosario_level').innerText()) && /Instituto Nacional del Agua/.test(await page.locator('#ch-river-rosario_level .foot').innerText()), `${tag}: INA panel must say there is no licence statement and attribute INA`);
  check(/no daily stage series at Memphis/.test(await page.locator('#card-river-memphis_flow').innerText()), `${tag}: Memphis panel must say it shows discharge, not stage`);
  await page.locator('#ch-river-stlouis_stage .hit').hover({ position: { x: 150, y: 60 } });
  check(/earlier years/.test(await page.locator('#tip').innerText()), `${tag}: hovering a river chart shows no band values`);
  await page.mouse.move(0, 0);
  await page.locator('#rivers').scrollIntoViewIfNeeded();
  await page.locator('#rivers').screenshot({ path: `${SHOTS}/${tag}-rivers.png` });
  // crop health regions (Task 10): tab, markers coloured by VHI minus the same-week mean, detail chart, section 7
  const vhi = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/vhi.json'), 'utf8'));
  const usdm = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/usdm.json'), 'utf8'));
  check(agri.regions.length === 15, `${tag}: agri.json should list 15 regions, has ${agri.regions.length}`);
  await page.evaluate(() => { location.hash = ''; });
  await page.waitForTimeout(300);
  await page.click('#tabs .tab[data-mode="regions"]');
  check(await page.locator('#list .row').count() === 15, `${tag}: regions tab lists ${await page.locator('#list .row').count()} rows, expected 15`);
  check(await page.locator('#list .row .pill').count() >= 15 && /[+−-]\d/.test(await page.locator('#list .row .n').first().innerText()), `${tag}: region rows need their VHI minus normal`);
  check(await page.locator('#globe g.regions > g').count() === 15, `${tag}: expected 15 region markers, got ${await page.locator('#globe g.regions > g').count()}`);
  const fills = await page.locator('#globe g.regions > g circle.m').evaluateAll((els) => els.map((e) => e.getAttribute('fill')));
  check(fills.length === 15 && fills.every((f) => /^#[0-9a-f]{6}$/i.test(f)), `${tag}: every region marker needs a hex fill, got ${fills.join()}`);
  const expect = Object.fromEntries(agri.regions.map((r) => { const g = vhi.regions[r.id], wk = Number(g.last.slice(6)); return [r.id, g.weeks.at(-1)[1] - g.normal.find((n) => n[0] === wk)[1]]; }));
  const colourOf = await page.evaluate((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, vhiColor(v)])), expect);
  const marked = await page.locator('#globe g.regions > g').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.id, e.querySelector('circle.m').getAttribute('fill')])));
  check(agri.regions.every((r) => marked[r.id] === colourOf[r.id]), `${tag}: marker fills disagree with vhiColor(VHI − normal) from vhi.json`);
  const colours = await page.evaluate(() => [vhiColor(-30), vhiColor(-10), vhiColor(0), vhiColor(10), vhiColor(30), vhiColor(null)]);
  check(colours[0] === colours[1] && colours[3] === colours[4] && new Set(colours).size === 4, `${tag}: vhiColor must clamp at ±10, differ across the scale and give no-data its own grey (${colours})`);
  const lg = page.locator('#legend .vhi-legend');
  check(await lg.count() === 1 && (await lg.locator('.asof').innerText()).includes(vhi.asOf) && /1982/.test(await lg.innerText()), `${tag}: crop-health legend needs the as-of date and the 1982–2025 normal`);
  await page.locator('#list .row').nth(4).click({ position: { x: 8, y: 8 } });
  await page.waitForTimeout(1300);
  const sel = (await page.evaluate(() => state.selected)).id, rg = vhi.regions[sel], rYear = rg.last.slice(0, 4);
  check(await page.locator('#detail #region-chart svg').count() === 1, `${tag}: region detail has no chart`);
  check(Number(await page.locator('#detail #region-chart path.line-cur').getAttribute('data-points')) === rg.weeks.filter((w) => w[0].startsWith(rYear)).length, `${tag}: region chart plots the wrong number of weeks for ${rYear}`);
  check(await page.locator('#detail #region-chart path.normal').count() === 1 && await page.locator('#detail #region-chart path.line-prev').count() === 1, `${tag}: region chart lacks the normal or last year's line`);
  const rdet = await page.locator('#detail').innerText();
  check(rdet.includes(rg.last) && /experimental/i.test(rdet) && /NOAA/.test(rdet) && /Source/.test(rdet), `${tag}: region detail needs the latest week, the experimental label and the NOAA source`);
  check(/\d{4}-\d{2}-\d{2}/.test(await page.locator('#detail #region-chart .asof').innerText()), `${tag}: region chart has no ISO as-of date`);
  await page.locator('#detail').screenshot({ path: `${SHOTS}/${tag}-region-detail.png` });
  await page.evaluate(() => { location.hash = '#region=iowa'; });
  await page.waitForTimeout(1300);
  check(await page.locator('#tabs .tab.on').getAttribute('data-mode') === 'regions' && /Iowa/.test(await page.locator('#detail h4').innerText()), `${tag}: #region=iowa did not open the Regions tab on Iowa`);
  await page.evaluate(() => { location.hash = ''; });
  // section 7: small multiples for all 15 regions, then the Drought Monitor chart
  check(await page.locator('#crophealth .mini[data-region]').count() === 15, `${tag}: section 7 needs 15 small multiples`);
  for (const r of agri.regions) {
    const g = vhi.regions[r.id], yr = g.last.slice(0, 4);
    check(Number(await page.locator(`#crophealth .mini[data-region="${r.id}"] path.line-cur`).getAttribute('data-points')) === g.weeks.filter((w) => w[0].startsWith(yr)).length, `${tag}: small multiple ${r.id} plots the wrong number of weeks`);
  }
  check((await page.locator('#ch-vhi-grid .asof').innerText()).includes(vhi.asOf) && /experimental/i.test(await page.locator('#ch-vhi-grid .foot').innerText()) && /public domain/i.test(await page.locator('#ch-vhi-grid .foot').innerText()), `${tag}: VHI grid footer: as-of, "experimental" and licence`);
  check((await page.locator('#ch-usdm .asof').innerText()).includes(usdm.asOf) && /National Drought Mitigation Center/.test(await page.locator('#ch-usdm .foot').innerText()), `${tag}: Drought Monitor footer: as-of and the required credit`);
  check(await page.locator('#ch-usdm path.usdm-state').count() === 6 && await page.locator('#ch-usdm path.usdm-mean').count() === 1, `${tag}: Drought Monitor chart needs 6 state lines and the mean`);
  check(await page.locator('#crophealth details.tview').count() === 2, `${tag}: the two section 7 charts need table views`);
  await page.locator('#ch-usdm .hit').hover({ position: { x: 150, y: 60 } });
  check(/Iowa|IA/.test(await page.locator('#tip').innerText()), `${tag}: hovering the Drought Monitor chart lists no states`);
  await page.mouse.move(0, 0);
  await page.locator('#crophealth').scrollIntoViewIfNeeded();
  await page.locator('#crophealth').screenshot({ path: `${SHOTS}/${tag}-crophealth.png` });
  // ships at anchor (Task 12): five markers with the latest count, a detail with the series (>= 10 passes) and the
  // quicklook image for each, section 8 with one small chart per port, credit and as-of from the same file
  const anch = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/anchorage.json'), 'utf8'));
  check(agri.anchorages.length === 5, `${tag}: agri.json should list 5 anchorages, has ${agri.anchorages.length}`);
  check(await page.locator('#globe g.anchorages > g').count() === 5, `${tag}: expected 5 anchorage markers, got ${await page.locator('#globe g.anchorages > g').count()}`);
  const anchTags = await page.locator('#globe g.anchorages > g').evaluateAll((els) => Object.fromEntries(els.map((e) => [e.dataset.id, e.querySelector('text.n').textContent])));
  check(agri.anchorages.every((a) => anchTags[a.id] === String(anch.ports[a.id].passes.at(-1).count)), `${tag}: anchorage markers ${JSON.stringify(anchTags)} disagree with the latest counts in anchorage.json`);
  check((await page.locator('#legend .anch-legend .asof').innerText()).includes(anch.asOf), `${tag}: the anchorage legend needs the newest pass date as its as-of`);
  const tabBefore = await page.evaluate(() => state.tab);
  for (const a of agri.anchorages) {
    await page.evaluate((id) => { location.hash = `#port=${id}`; }, a.id);
    await page.waitForTimeout(300);
    const ps = anch.ports[a.id].passes;
    check(await page.evaluate(() => state.selected && `${state.selected.kind}:${state.selected.id}`) === `anchorage:${a.id}`, `${tag}: #port=${a.id} did not select it`);
    const n = Number(await page.locator('#detail #anchor-chart path.anch-line').getAttribute('data-points'));
    check(n === ps.length && n >= 10, `${tag}: ${a.id} detail plots ${n} passes, anchorage.json has ${ps.length} (need >= 10)`);
    const img = await page.waitForFunction(() => { const i = document.querySelector('#detail figure.quicklook img'); return i && i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 }).then(() => true, () => false);
    check(img && (await page.locator('#detail figure.quicklook img').getAttribute('src')) === `data/agri/eo/${ps.at(-1).quicklook}`, `${tag}: ${a.id} detail has no loaded quicklook image`);
    const det = await page.locator('#detail').innerText();
    check(det.includes(ps.at(-1).date) && det.includes(anch.credit) && /ships of every type/i.test(det) && /snapshot/i.test(det) && /platforms/i.test(det), `${tag}: ${a.id} detail needs the latest pass date, the Copernicus credit and the caveats`);
    check(/\d{4}-\d{2}-\d{2}/.test(await page.locator('#detail #anchor-chart .asof').innerText()), `${tag}: ${a.id} chart has no ISO as-of date`);
  }
  check(await page.evaluate(() => state.tab) === tabBefore, `${tag}: selecting an anchorage should not change the side-panel tab`);
  await page.locator('#detail').screenshot({ path: `${SHOTS}/${tag}-anchorage-detail.png` });
  // section 8
  check(await page.locator('#anchorage .mini[data-anchorage]').count() === 5, `${tag}: section 8 needs 5 small charts`);
  for (const a of agri.anchorages) check(Number(await page.locator(`#anchorage .mini[data-anchorage="${a.id}"] path.anch-line`).getAttribute('data-points')) === anch.ports[a.id].passes.length, `${tag}: section 8 chart ${a.id} plots the wrong number of passes`);
  check((await page.locator('#ch-anchorage .asof').innerText()).includes(anch.asOf) && (await page.locator('#ch-anchorage .foot').innerText()).includes(anch.credit), `${tag}: section 8 footer needs the as-of and the Copernicus credit`);
  const s8 = await page.locator('#anchorage').innerText();
  check(/ships of every type/i.test(s8) && /every 6 days/.test(s8) && /snapshot/i.test(s8) && /platforms/i.test(s8) && s8.includes(anch.credit), `${tag}: section 8 must state all ship types, the ~6-day revisit, snapshot not queue, platform/coast false positives and the credit`);
  check(await page.locator('#anchorage details.tview').count() === 1, `${tag}: section 8 needs a table view`);
  await page.locator('#anchorage .mini[data-anchorage="paranagua"]').click();
  await page.waitForTimeout(300);
  check(await page.evaluate(() => state.selected?.id) === 'paranagua', `${tag}: clicking a section 8 chart should select its anchorage`);
  await page.locator('#anchorage').scrollIntoViewIfNeeded();
  await page.locator('#anchorage').screenshot({ path: `${SHOTS}/${tag}-anchorage.png` });

  // chokepoint detail: sparkline from the same file, plus the 2026 status text
  await page.evaluate(() => { location.hash = '#choke=panama'; });
  await page.waitForTimeout(600);
  const agriD = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri.json'), 'utf8'));
  check(await page.locator('#detail #choke-spark svg path.spark-line').count() === 1, `${tag}: Panama detail has no sparkline`);
  check((await page.locator('#detail').innerText()).includes(agriD.chokepoints.find((c) => c.id === 'panama').statusText.slice(0, 40)), `${tag}: Panama detail lacks its 2026 status text`);
  check((await page.locator('#detail #choke-spark .cap').innerText()).includes(cp.asOf), `${tag}: sparkline caption lacks the file's as-of date`);
  check(Number(await page.locator('#detail #choke-spark path.spark-line').getAttribute('data-points')) === cp.chokepoints.panama.weekly.filter((w) => !w[2]).length, `${tag}: sparkline points disagree with chokepoints.json`);
  await page.locator('#detail').screenshot({ path: `${SHOTS}/${tag}-choke-detail.png` });

  // EO raster layers (Task 11): switcher, canvas under the SVG globe, legend with as-of, ½ resolution while dragging,
  // alignment after a phone resize (Review Focus 5), "none" clears the canvas
  const eo = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/eo/layers.json'), 'utf8'));
  const opts = await page.locator('#layers input[name="layer"]').evaluateAll((els) => els.map((e) => ({ id: e.value, off: e.disabled, text: e.closest('label').textContent.trim() })));
  check(opts.map((o) => o.id).join() === 'none,vhi,gdo_fpanv,gdo_smang', `${tag}: layer switcher options are ${opts.map((o) => o.id).join()}`);
  check(opts.map((o) => o.text).join('|') === 'None|Crop health|Vegetation anomaly|Soil moisture anomaly', `${tag}: layer switcher labels are ${opts.map((o) => o.text).join('|')}`);
  check(opts.every((o) => o.off === (o.id !== 'none' && !eo[o.id])), `${tag}: a layer option should be disabled exactly when its PNG is missing`);
  const rasterInfo = () => page.evaluate(() => {
    const c = document.querySelector('#raster'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let opaque = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i]) opaque++;
    return { opaque, ...window.__raster };
  });
  const rasterIdle = (id) => page.waitForFunction((l) => window.__raster?.layer === l && window.__raster.scale === 1, id, { timeout: 5000 }).then(() => true, () => false);
  check(await page.evaluate(() => JSON.stringify(vhiScale.range())) === JSON.stringify(eo.vhi.legend.colors), `${tag}: the VHI raster legend colours must be the marker ramp vhiScale.range()`);
  // the raster's closed-form inverse is projection.invert (current view, a rotated + zoomed one too)
  const invErr = await page.evaluate(() => {
    let worst = 0;
    for (const [rot, k] of [[projection.rotate(), state.k], [[-123.4, 37.8, 0], 3.2], [[200, -70, 0], 0.9]]) {
      const r0 = projection.rotate(), s0 = projection.scale();
      projection.rotate(rot).scale(BASE_SCALE * k);
      const inv = rasterInverse();
      for (let x = 13; x < W; x += 47) for (let y = 7; y < H; y += 41) {
        const a = projection.invert([x, y]), b = inv(x, y), d = Math.hypot(x - W / 2, y - H / 2) / projection.scale();
        if (d > 0.999) continue;
        worst = Math.max(worst, Math.abs(((a[0] - b[0] + 540) % 360) - 180), Math.abs(a[1] - b[1]));
      }
      projection.rotate(r0).scale(s0);
    }
    return worst;
  });
  check(invErr < 1e-6, `${tag}: rasterInverse() differs from projection.invert by ${invErr}°`);
  for (const id of Object.keys(eo)) {
    await page.check(`#layers input[value="${id}"]`);
    check(await rasterIdle(id), `${tag}: layer ${id} never drew at full resolution`);
    const r = await rasterInfo();
    check(r.opaque > 0 && r.drawn > 0, `${tag}: layer ${id}: canvas has no raster pixels (${JSON.stringify(r)})`);
    check(await page.evaluate(() => state.layer) === id && new URL(page.url()).hash.includes(`layer=${id}`), `${tag}: layer ${id}: state.layer or #layer= not set`);
    const lg = page.locator('#layer-legend');
    check(await lg.isVisible() && (await lg.locator('.asof').innerText()).includes(eo[id].date), `${tag}: layer ${id}: legend needs an .asof with ${eo[id].date}`);
    check((await lg.innerText()).includes(eo[id].licence.slice(0, 12)), `${tag}: layer ${id}: legend lacks the licence`);
    console.log(`  ${tag}: drawRaster ${id} ${r.ms.toFixed(1)} ms at full resolution (${r.drawn} raster px)`);
    await page.locator('.globe-wrap').screenshot({ path: `${SHOTS}/${tag}-layer-${id}.png` });
  }
  // while dragging: ½ resolution; on release: full again
  const gb = await page.locator('#globe').boundingBox();
  await page.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2);
  await page.mouse.down();
  await page.mouse.move(gb.x + gb.width / 2 + 60, gb.y + gb.height / 2 + 15, { steps: 8 });
  const mid = await page.evaluate(() => ({ ...window.__raster }));
  await page.mouse.up();
  check(mid.scale === 0.5, `${tag}: raster should draw at ½ resolution while dragging (scale ${mid.scale})`);
  console.log(`  ${tag}: drawRaster while dragging ${mid.ms.toFixed(1)} ms at ½ resolution`);
  check(mid.ms < 50, `${tag}: drawRaster at ½ resolution took ${mid.ms.toFixed(1)} ms (target < 50)`);
  check(await rasterIdle(Object.keys(eo).at(-1)), `${tag}: raster did not return to full resolution after the drag`);
  // Review Focus 5: phone size, drag, canvas stays on top of the SVG globe
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const pb = await page.locator('#globe').boundingBox();
  await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
  await page.mouse.down();
  await page.mouse.move(pb.x + pb.width / 2 - 40, pb.y + pb.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const rects = await page.evaluate(() => [document.querySelector('#raster'), document.querySelector('#globe')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; }));
  check(rects[0].every((v, i) => Math.abs(v - rects[1][i]) <= 1), `${tag}: raster canvas ${rects[0].map(Math.round)} not aligned with the SVG globe ${rects[1].map(Math.round)} at 390 px`);
  const after = await rasterInfo();
  check(after.scale === 1 && after.opaque > 0 && Math.abs(after.cssW - rects[1][2]) <= 1, `${tag}: raster not redrawn at full resolution for the 390 px globe (${JSON.stringify(after)})`);
  await noOverflow(page, tag, 'raster layer at 390 px');
  await page.locator('.globe-wrap').screenshot({ path: `${SHOTS}/${tag}-layer-390.png` });
  await page.setViewportSize({ width: vp[1], height: vp[2] });
  // none: canvas cleared, legend hidden, the SVG paints ocean and land again
  await page.check('#layers input[value="none"]');
  await page.waitForTimeout(250);
  const cleared = await rasterInfo();
  check(cleared.opaque === 0 && cleared.layer === 'none', `${tag}: layer none should clear the canvas (${cleared.opaque} opaque px)`);
  check(!(await page.locator('#layer-legend').isVisible()) && !new URL(page.url()).hash.includes('layer='), `${tag}: layer none should hide the layer legend and drop #layer=`);
  check(await page.evaluate(() => getComputedStyle(document.querySelector('#globe > circle:nth-of-type(2)')).fillOpacity) === '1', `${tag}: layer none should restore the SVG ocean fill`);
  // deep link
  await page.evaluate(() => { location.hash = '#layer=gdo_fpanv'; });
  check(await rasterIdle('gdo_fpanv'), `${tag}: #layer=gdo_fpanv did not switch the layer`);
  await page.evaluate(() => { location.hash = '#layer=nope'; });
  await page.waitForTimeout(300);
  check(await page.evaluate(() => state.layer) === 'none' && (await rasterInfo()).opaque === 0, `${tag}: #layer=nope should fall back to none`);

  // section 9: voyage calculator. Distances are read from the page, never pinned.
  const voyRow = async (n = 0) => page.evaluate((i) => { const tr = document.querySelectorAll('#voy-out table.voy tbody tr')[i]; if (!tr) return null; const td = [...tr.querySelectorAll('td')].map((c) => c.textContent); return { nm: +td[1].replace(/[^0-9]/g, ''), days: +td[2], via: td[6], text: td.join(' | ') }; }, n);
  const setOpen = (k, on) => page.evaluate(([key, v]) => { const el = document.querySelector(`#voy-in .toggles input[data-k="${key}"]`); el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, [k, on]);
  await page.evaluate(() => document.querySelector('#voyage').scrollIntoView());
  check(await page.locator('#voy-in select[data-k="from"]').inputValue() === 'us-gulf' && await page.locator('#voy-in select[data-k="to"]').inputValue() === 'china-north', `${tag}: voyage calculator should open on US Gulf → northern China`);
  const open0 = await voyRow();
  check(open0 && open0.nm > 5000 && open0.days > 10, `${tag}: voyage open route row looks wrong: ${open0?.text}`);
  check(/Panama/.test(open0.via) && /\$[\d,.]+ laden/.test(open0.text), `${tag}: US Gulf → N. China with every passage open should go via Panama and show a toll (${open0.text})`);
  const gulfRate = agri.voyage.routeRates.find((r) => r.from === 'us-gulf' && r.to === 'china-north').usdPerT.toFixed(2);
  check(open0.text.includes(`$${gulfRate}/t`) && !open0.text.includes(`≈ $${gulfRate}`), `${tag}: the sourced US Gulf → N. China rate ($${gulfRate} in agri.json) should show exactly, not as ≈ (${open0.text})`);
  check(/^as of \d{4}-\d{2}-\d{2}$/.test((await page.locator('#voy-out .asof').first().innerText()).trim()), `${tag}: the calculator output needs an as-of date`);
  check(/Suez Canal toll is not modelled/.test(await page.locator('#voy-out .note').innerText()), `${tag}: the calculator note should say the Suez toll is not modelled`);
  check(await page.locator('#voy-in .why').count() >= 5 && /assumption, not sourced/.test(await page.locator('#voy-in').innerText()), `${tag}: voyage inputs should say which defaults are assumptions`);
  await setOpen('panama', false);
  const shut0 = await voyRow();
  check(shut0 && shut0.nm > open0.nm && shut0.days > open0.days && !/Panama/.test(shut0.via), `${tag}: with Panama closed the route should be longer and avoid Panama (${shut0?.text})`);
  check(/≈ \$[\d.]+\/t/.test(shut0.text), `${tag}: a rerouted voyage's freight should be a scaled ≈ rate (${shut0.text})`);
  check(new URL(page.url()).hash.includes('from=us-gulf') && /open=[a-z,]*/.test(new URL(page.url()).hash) && !new URL(page.url()).hash.split('open=')[1].split('&')[0].split(',').includes('panama'), `${tag}: voyage state should be mirrored in #from=&to=&open=`);
  await setOpen('cape', false);
  const shut1 = await voyRow();
  check(shut1 && /Suez|Red Sea/.test(shut1.via) && shut1.nm > open0.nm, `${tag}: with Panama and the Cape closed the route should go through Suez (${shut1?.text})`);
  await setOpen('redsea', false);
  check(/No open route/.test(await page.locator('#voy-out').innerText()), `${tag}: Panama, the Cape and the Red Sea closed should say "No open route"`);
  await page.click('#voy-open-all');
  check((await voyRow()).nm === open0.nm, `${tag}: "All open" should restore the first route`);
  await page.evaluate(() => { location.hash = '#from=santos&to=japan&open=panama,cape,suez,redsea'; });
  await page.waitForTimeout(250);
  const dl = await page.evaluate(() => [document.querySelector('#voy-in select[data-k="from"]').value, document.querySelector('#voy-in select[data-k="to"]').value, document.querySelectorAll('#voy-in .toggles input:checked').length]);
  check(dl[0] === 'santos' && dl[1] === 'japan' && dl[2] === 4, `${tag}: voyage deep link not applied (${dl})`);
  await page.evaluate(() => { location.hash = '#from=nope&to=nowhere&open=bogus'; });
  await page.waitForTimeout(250);
  const unk = await page.evaluate(() => [document.querySelector('#voy-in select[data-k="from"]').value, document.querySelector('#voy-in select[data-k="to"]').value, document.querySelectorAll('#voy-in .toggles input:checked').length]);
  check(unk[0] === 'santos' && unk[1] === 'japan' && unk[2] === 4, `${tag}: unknown #from=/#to=/#open= values should be dropped, leaving the previous inputs (${unk})`);
  await page.evaluate(() => { location.hash = ''; });
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('#voy-open-all').click());
  await page.locator('#voyage').screenshot({ path: `${SHOTS}/${tag}-voyage.png` });
  // section 10: origin card
  const og = await page.locator('#card-origin').innerText();
  check(await page.locator('#cap-origin-snap').innerText().then((x) => /Cape of Good Hope/.test(x) && /in 2026/.test(x)), `${tag}: origin caption should show the Cape alternative and the 2026 passage status`);
  check(og.includes('FOB prices are not compared'), `${tag}: origin card lacks the sentence "FOB prices are not compared"`);
  check(await page.locator('#origin-table tbody tr').count() === 3, `${tag}: origin table needs the US Gulf, PNW and Brazil rows`);
  const us = agri.tariffs.chinaOnUsSoy.at(-1), br = agri.tariffs.chinaOnBrazilSoy.at(-1);
  const rows = await page.locator('#origin-table tbody tr').allInnerTexts();
  check(rows[0].includes(`${us.ratePct}%`) && rows[2].includes(`${br.ratePct}%`), `${tag}: origin table tariffs disagree with agri.json`);
  check(await page.locator('#origin-view button').count() === 2, `${tag}: origin card needs a freight/tariff toggle`);
  await page.click('#origin-view button[data-v="tariff"]');
  await page.waitForTimeout(150);
  check(await page.locator('#tariff-table tbody tr').count() === agri.tariffs.chinaOnUsSoy.length + agri.tariffs.chinaOnBrazilSoy.length, `${tag}: tariff table should list every sourced level`);
  check(await page.locator('#tariff-sources li a[href^="http"]').count() >= agri.tariffs.chinaOnUsSoy.length && await page.locator('#tariff-sources li').count() === await page.locator('#tariff-table tbody tr').count(), `${tag}: every tariff level should link its source`);
  check(await page.locator('#ch-origin-tariff text.mark').count() === agri.tariffs.chinaOnUsSoy.length + agri.tariffs.chinaOnBrazilSoy.length, `${tag}: tariff chart should label every sourced level`);
  check(await page.locator('#ch-origin-tariff .foot').count() === 1, `${tag}: tariff chart should have exactly one foot`);
  check(await page.locator('#ch-origin-tariff path.line').count() === 2 && await page.locator('#ch-origin-tariff .asof').count() === 1, `${tag}: tariff chart should draw 2 step lines with an as-of`);
  await page.locator('#card-origin').screenshot({ path: `${SHOTS}/${tag}-origin.png` });
  await page.click('#origin-view button[data-v="freight"]');
  await page.locator('#card-origin').screenshot({ path: `${SHOTS}/${tag}-origin-freight.png` });
  await noOverflow(page, tag, 'voyage and origin sections');

  await page.screenshot({ path: `${SHOTS}/${tag}-full.png`, fullPage: true });
  await noOverflow(page, tag, 'end');
  for (const e of errors) failures.push(`${tag}: ${e}`);
  await ctx.close();
}

// Task 15: chain + calendar, timeline, primer, data & method (every manifest source with its licence), briefing links, README shots
async function testAgriDocs(vp) {
  const agri = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/manifest.json'), 'utf8'));
  const { page, ctx, errors, tag } = await openPage('agri.html', vp);
  await agriReady(page); await page.waitForTimeout(1200);
  const P = agri.primer;
  check(P.chain.length >= 5 && P.calendar.length >= 4 && P.glossary.length >= 8 && P.units.length >= 3, `${tag}: primer needs chain (>=5), calendar (>=4), glossary (>=8) and units (>=3)`);
  check(P.calendar.every((c) => /https?:\/\//.test(c.source ?? '')) && P.chain.every((c) => c.text.length > 20), `${tag}: every calendar row needs a source URL`);
  check(await page.locator('#chain-steps .step').count() === P.chain.length, `${tag}: chain section should show ${P.chain.length} steps`);
  check(await page.locator('#calendar tbody tr').count() === P.calendar.length && await page.locator('#calendar a[href^="http"]').count() >= P.calendar.length, `${tag}: calendar should list every row with its source link`);
  check(await page.locator('#timeline li').count() === agri.timeline.length, `${tag}: timeline should list every entry`);
  check(await page.locator('#timeline li a[href^="#event="]').count() >= agri.timeline.length, `${tag}: each timeline entry should link its event`);
  check(await page.locator('#gloss dt').count() === P.glossary.length, `${tag}: glossary should list every term`);
  check(await page.locator('#units tbody tr').count() === P.units.length, `${tag}: units table should list every conversion`);
  // data & method: every manifest source id with its licence and status, every agri.json source, the required credit lines
  const ids = Object.keys(manifest.sources);
  check(await page.locator('#method-sources tbody tr[data-src]').count() === ids.length, `${tag}: method table should have ${ids.length} source rows`);
  for (const id of ids) {
    const row = page.locator(`#method-sources tr[data-src="${id}"]`);
    const t = await row.count() ? await row.innerText() : '';
    check(t.includes(id) && t.includes(manifest.sources[id].licence.slice(0, 30)) && t.includes(manifest.sources[id].status), `${tag}: method row for "${id}" lacks its id, licence or status`);
  }
  const mtxt = await page.locator('#method').count() ? await page.locator('#method').innerText() : '';
  for (const src of agri.sources) check(mtxt.replace(/\s+/g, ' ').includes(src.replace(/\s+/g, ' ').slice(0, 60)), `${tag}: method section lacks agri.json source "${src.slice(0, 40)}"`);
  for (const credit of [JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/anchorage.json'), 'utf8')).credit, 'IMF PortWatch', 'U.S. Drought Monitor', 'exactly as', 'experimental', 'CC BY-ND 3.0'])
    check(mtxt.includes(credit), `${tag}: method section lacks the credit text "${credit}"`);
  // every rendered external link equals a URL that is literally in the data (agri.json, data/agri/*.json incl. the manifest) or in agri.html
  {
    await import('../agri-links.js');
    const known = new Set();
    const walk = (v) => { if (typeof v === 'string') globalThis.agriUrls(v).forEach((u) => known.add(u.url)); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
    walk(agri);
    for (const f of fs.readdirSync(path.join(ROOT, 'data/agri')).filter((n) => n.endsWith('.json'))) walk(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri', f), 'utf8')));
    for (const m of fs.readFileSync(path.join(ROOT, 'agri.html'), 'utf8').matchAll(/href="(https?:[^"]+)"/g)) known.add(m[1]);
    // page constants in agri.js that cite a source's base URL (the data files carry the full query URL)
    for (const m of fs.readFileSync(path.join(ROOT, 'agri.js'), 'utf8').matchAll(/https?:\/\/[^\s'"`;,)]+/g)) known.add(m[0]);
    const hrefs = await page.locator('a[href^="http"]').evaluateAll((as) => as.map((x) => x.getAttribute('href')));
    check(hrefs.length > 50, `${tag}: expected many external links on the page, found ${hrefs.length}`);
    const bad = [...new Set(hrefs.filter((h) => !known.has(h)))];
    check(bad.length === 0, `${tag}: rendered links that are not a URL in the data: ${bad.slice(0, 5).join(' | ')}`);
  }
  for (const t of ['agtransport.usda.gov', 'DEXBZUS', 'Public domain', 'estimate']) check(mtxt.includes(t), `${tag}: method section lacks the new-source text "${t}"`);
  {
    const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
    for (const img of ['agri-chain', 'agri-drivers']) check(readme.includes(`docs/img/${img}.jpg`) && fs.existsSync(path.join(ROOT, 'docs/img', `${img}.jpg`)), `README must show docs/img/${img}.jpg and the file must exist`);
  }
  check(/AI coding agent/i.test(await page.locator('#method .agent-note').count() ? await page.locator('#method .agent-note').innerText() : ''), `${tag}: agent-built disclosure missing`);
  for (const id of ['chain', 'primer', 'method']) await page.locator(`#${id}`).screenshot({ path: `${SHOTS}/${tag}-${id}.png` });
  await noOverflow(page, tag, 'chain, primer and method sections');
  for (const e of errors) failures.push(`${tag} docs: ${e}`);
  await ctx.close();

  if (vp[0] === 'desktop') {
    // every deep link in docs/AGRI_BRIEFING.md resolves (an unknown value would be dropped from the hash)
    const brief = fs.readFileSync(path.join(ROOT, 'docs/AGRI_BRIEFING.md'), 'utf8');
    const bl = [...new Set([...brief.matchAll(/\(\.\.\/agri\.html(#[^)]+)\)/g)].map((m) => m[1]))];
    check(bl.length >= 5, `AGRI_BRIEFING.md: expected at least 5 deep links into agri.html, found ${bl.length}`);
    for (const hash of bl) {
      const o = await openPage('agri.html', vp, hash);
      await agriReady(o.page); await o.page.waitForTimeout(1300);
      check((await hashOf(o.page)) === hash, `${o.tag} AGRI_BRIEFING.md link ${hash}: hash rewritten to ${await hashOf(o.page)}`);
      for (const e of o.errors) failures.push(`${o.tag} briefing link ${hash}: ${e}`);
      await o.ctx.close();
    }
    // README screenshots (npm run shots)
    const a = await openPage('agri.html', vp, '#scenario=2026&leg=us-china-soy');
    await agriReady(a.page); await a.page.waitForTimeout(1800);
    await readmeShot(a.page, 'agri-2026');
    await a.ctx.close();
  }
  const b = await openPage('agri.html', vp, '#commodity=soy');
  await agriReady(b.page); await b.page.waitForTimeout(1800);
  await readmeShot(b.page, vp[0] === 'desktop' ? 'agri-desktop' : 'agri-phone');
  if (vp[0] === 'desktop') {
    for (const [id, name] of [['chain', 'agri-chain'], ['drivers', 'agri-drivers'], ['crophealth', 'agri-crop-health'], ['voyage', 'agri-voyage'], ['prices', 'agri-prices']]) {
      // the drivers image shows a reading: the Brazilian real selected, as #driver=fx opens it
      if (id === 'drivers') await b.page.evaluate(() => selectDriver('fx'));
      await b.page.locator(`#${id}`).scrollIntoViewIfNeeded(); await b.page.waitForTimeout(300);
      await readmeShot(b.page.locator(`#${id}`), name);
      if (id === 'drivers') await b.page.evaluate(() => selectDriver(null));
    }
  }
  await b.ctx.close();
}

// --------------------------------------------- lng.html: links, search, keys, tables, print
const hashOf = (page) => page.evaluate(() => decodeURIComponent(location.hash));
const lngReady = (page) => page.waitForFunction(() => /shipping legs/.test(document.querySelector('#meta-row')?.textContent || ''), null, { timeout: 15000 });
async function agriReady(page) {
  await page.waitForFunction(() => { const t = document.querySelector('#meta-row')?.textContent || ''; return t.trim() && !/loading/i.test(t); }, null, { timeout: 15000 });
}
const agriSel = (page) => page.evaluate(() => state.selected && `${state.selected.kind}:${state.selected.id}`);

// Section 1: the visual chain ("trace a tonne"): route switch, quarter, tariff, calculator link, deep links, phone layout.
// SMOKE_ONLY=agri-chain limits a run to this test.
async function testAgriChain(vp) {
  const BAD = /\$0\.00|NaN|undefined|Infinity/;
  const chainText = (page) => page.locator('#chain-steps').innerText();
  const { page, ctx, errors, tag: t0 } = await openPage('agri.html', vp);
  const tag = `${t0}-chain`;
  await agriReady(page); await page.waitForTimeout(800);
  const steps = page.locator('#chain-steps .step');
  const stepText = (i) => steps.nth(i).innerText();
  check(await steps.count() === 6, `${tag}: expected 6 chain steps, found ${await steps.count()}`);
  check(await page.locator('#chain-steps .step svg.ico').count() === 6, `${tag}: every chain step needs an svg.ico icon`);
  check(await page.evaluate(() => `${state.chainRoute}|${state.chainQ}`) === 'us-davenport|2025Q4', `${tag}: default view is ${await page.evaluate(() => `${state.chainRoute}|${state.chainQ}`)}, expected us-davenport|2025Q4`);
  check((await stepText(0)).includes('$376.26'), `${tag}: farm step lacks the 2025Q4 farm value $376.26`);
  {
    const last = await stepText(5);
    for (const s of ['$482.02', 'sum of USDA figures', '13%', '≈ $544.68']) check(last.includes(s), `${tag}: last step lacks "${s}" (${last.replace(/\s+/g, ' ').slice(0, 200)})`);
  }
  check(!BAD.test(await chainText(page)), `${tag}: default chain shows $0.00, NaN, undefined or Infinity`);
  // the calculator calls back on load: the US ocean step invites closing Panama
  check((await stepText(4)).includes('Close the Panama Canal'), `${tag}: default ocean step lacks the "Close the Panama Canal" prompt (calculator callback on load)`);
  // every route, every common quarter offered: nothing reads $0.00 / NaN
  for (const r of ['br-mt-santos-truck', 'br-mt-santos-rail', 'br-mt-santarem', 'us-davenport']) {
    await page.click(`#chain-route button[data-r="${r}"]`); await page.waitForTimeout(150);
    check(await page.evaluate(() => state.chainRoute) === r, `${tag}: route button ${r} did not select it`);
    check(await page.locator(`#chain-route button[data-r="${r}"]`).getAttribute('aria-pressed') === 'true', `${tag}: route button ${r} not marked pressed`);
    const t = await chainText(page);
    check(!BAD.test(t), `${tag}: route ${r} shows $0.00, NaN, undefined or Infinity`);
    if (r === 'br-mt-santos-truck') check((await stepText(2)).includes('not used on this route'), `${tag}: Santos-by-truck river/rail step should say "not used on this route"`);
    if (r === 'br-mt-santos-truck') check((await hashOf(page)) === `#route=${r}`, `${tag}: route switch should write #route=${r} (hash is ${await hashOf(page)})`);
  }
  // keyboard: a bar of the stacked chart is a button
  await page.locator('#bars-chain-stack g.chain-row[data-r="br-mt-santarem"]').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(150);
  check(await page.evaluate(() => state.chainRoute) === 'br-mt-santarem', `${tag}: Enter on the Santarém bar did not select that route`);
  await page.click(`#chain-route button[data-r="us-davenport"]`); await page.waitForTimeout(150);
  // quarter picker: the first quarter offered redraws the steps
  {
    const q0 = await page.locator('#chain-q option').last().getAttribute('value'); // options run latest first
    await page.selectOption('#chain-q', q0); await page.waitForTimeout(150);
    check(await page.evaluate(() => state.chainQ) === q0, `${tag}: quarter picker did not set ${q0}`);
    check(!(await stepText(0)).includes('$376.26') && !BAD.test(await chainText(page)), `${tag}: quarter ${q0} did not redraw the farm step cleanly`);
    // a quarter before the tariff series starts (10 Mar 2025): no rate, no incl.-tariff figure
    await page.selectOption('#chain-q', '2024Q4'); await page.waitForTimeout(150);
    const last = await stepText(5);
    check(last.includes('tariff not shown for this quarter') && !last.includes('incl. tariff'), `${tag}: 2024 Q4 should say "tariff not shown for this quarter" and show no incl.-tariff figure`);
    await page.selectOption('#chain-q', '2025Q4'); await page.waitForTimeout(150);
  }
  // evidence links resolve
  const hrefs = await page.locator('#chain-steps a[href^="#"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  check(hrefs.length >= 6, `${tag}: expected an evidence link per step, found ${hrefs.length}`);
  const dead = await page.evaluate((hs) => hs.filter((h) => !document.getElementById(h.slice(1))), hrefs);
  check(!dead.length, `${tag}: chain links without a target: ${dead.join(', ')}`);
  // charts
  check(await page.locator('#chain-charts .chart').count() === 2, `${tag}: expected 2 chain charts`);
  for (const id of await page.locator('#chain-charts .chart').evaluateAll((els) => els.map((e) => e.id))) {
    const asof = await page.locator(`#${id} .asof`).first().innerText().catch(() => '');
    check(/\d{4}-\d\d-\d\d/.test(asof), `${tag}: chart ${id} lacks an ISO as-of date ("${asof}")`);
    check(await page.locator(`#${id} svg`).count() >= 1, `${tag}: chart ${id} has no svg`);
  }
  // calculator: close Panama → the US ocean step shows the calculator estimate; close everything → no route
  const box = (k) => page.locator(`#voy-in .toggles input[data-k="${k}"]`);
  await box('panama').scrollIntoViewIfNeeded(); await box('panama').uncheck(); await page.waitForTimeout(300);
  {
    const t = await stepText(4);
    check(t.includes('calculator estimate') && t.includes('Panama'), `${tag}: ocean step lacks the calculator estimate with Panama closed (${t.replace(/\s+/g, ' ').slice(0, 200)})`);
    check(t.includes('$55.32'), `${tag}: the USDA ocean figure must stay $55.32 with Panama closed`);
  }
  await page.locator('#chain').scrollIntoViewIfNeeded();
  await page.locator('#chain').screenshot({ path: `${SHOTS}/${tag}-steps.png` }); // only Panama closed; ${tag}.png is the docs test's shot
  for (const k of await page.locator('#voy-in .toggles input').evaluateAll((els) => els.map((e) => e.dataset.k))) await box(k).uncheck();
  await page.waitForTimeout(300);
  {
    const t = await stepText(4);
    check(t.includes('no open route in the calculator'), `${tag}: ocean step should say "no open route in the calculator" with every passage closed`);
    check(!BAD.test(await chainText(page)), `${tag}: chain shows $0.00, NaN, undefined or Infinity with every passage closed`);
  }
  await page.click(`#chain-route button[data-r="br-mt-santos-rail"]`); await page.waitForTimeout(150);
  check(await page.locator('#chain-calc').count() === 0 && !(await stepText(4)).includes('calculator estimate'), `${tag}: Brazil routes get no calculator line`);
  await page.click(`#chain-route button[data-r="us-davenport"]`); await page.waitForTimeout(150);
  // phone: steps stack vertically
  if (vp[0] === 'phone') {
    const boxes = await steps.evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left }; }));
    const stacked = boxes.every((b, i) => i === 0 || (b.top >= boxes[i - 1].bottom - 1 && Math.abs(b.left - boxes[0].left) < 2));
    check(stacked, `${tag}: chain steps do not stack vertically on a phone`);
  }
  await noOverflow(page, tag, 'chain section');
  for (const e of errors) failures.push(`${tag}: ${e}`);
  await ctx.close();

  // deep links
  for (const [hash, want, extra] of [
    ['#route=br-mt-santarem', 'br-mt-santarem|2025Q4', null],
    ['#route=us-davenport&quarter=2026Q2', 'us-davenport|2026Q2', 'nofigure'],
    ['#route=nope', 'us-davenport|2025Q4', null],
  ]) {
    const o = await openPage('agri.html', vp, hash);
    await agriReady(o.page); await o.page.waitForTimeout(900);
    const got = await o.page.evaluate(() => `${state.chainRoute}|${state.chainQ}`);
    check(got === want, `${o.tag} ${hash}: chain state is ${got}, expected ${want}`);
    const t = await chainText(o.page);
    check(!BAD.test(t), `${o.tag} ${hash}: chain shows $0.00, NaN, undefined or Infinity`);
    if (extra === 'nofigure') {
      check(t.includes('no USDA figure for this quarter'), `${o.tag} ${hash}: steps should say "no USDA figure for this quarter"`);
      check(await o.page.locator('#chain-charts .chart svg').count() >= 2, `${o.tag} ${hash}: charts should still draw`);
      check((await hashOf(o.page)) === hash, `${o.tag} ${hash}: hash rewritten to ${await hashOf(o.page)}`);
      if (vp[0] === 'desktop') await o.page.locator('#chain').screenshot({ path: `${SHOTS}/${o.tag}-chain-nofigure.png` });
    }
    if (hash === '#route=nope') check((await hashOf(o.page)) === '', `${o.tag} ${hash}: unknown route should be dropped (hash is ${await hashOf(o.page)})`);
    for (const e of o.errors) failures.push(`${o.tag} ${hash}: ${e}`);
    await o.ctx.close();
  }
  // a route missing from soycost.json (here the default one) is left out; the chain and the rest of section 1 still render
  {
    const soy = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/soycost.json'), 'utf8'));
    delete soy.routes['us-davenport'];
    const o = await openPage('agri.html', vp, '', (p) => p.route('**/data/agri/soycost.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(soy) })));
    await agriReady(o.page); await o.page.waitForTimeout(900);
    check(await o.page.locator('#chain-steps .step').count() === 6 && await o.page.locator('#chain-route button').count() === 3, `${o.tag} missing route: expected 6 steps and 3 route buttons`);
    check(await o.page.evaluate(() => state.chainRoute) === 'br-mt-santos-truck', `${o.tag} missing route: should fall back to the first route in the data`);
    check(!BAD.test(await chainText(o.page)) && await o.page.locator('#chain-charts .chart svg').count() >= 2, `${o.tag} missing route: chain shows bad text or charts did not draw`);
    check(await o.page.locator('#calendar tbody tr').count() >= 4 && await o.page.locator('#timeline li').count() > 0, `${o.tag} missing route: calendar or timeline blank`);
    for (const e of o.errors) failures.push(`${o.tag} missing route: ${e}`);
    await o.ctx.close();
  }
}

// Section 2: the price-drivers diagram ("What moves prices"): nodes, signed edges, loops, readings, commodity switch,
// deep links, phone cards, and the anti-goal checks (no red/green or arrows on readings, no verdict words).
// SMOKE_ONLY=agri-drivers limits a run to this test.
async function drvColours(page) {
  return page.evaluate(() => {
    const probe = (v) => { const s = document.createElement('span'); s.style.color = v; document.body.append(s); const c = getComputedStyle(s).color; s.remove(); return c; };
    const allowed = new Set([probe('var(--ink)'), probe('var(--ink-soft)')]);
    const rgb = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const hue = (c) => { const [r, g, b] = rgb(c); return r >= 150 && r - Math.max(g, b) >= 60 ? 'red' : g >= 100 && g - Math.max(r, b) >= 40 ? 'green' : null; };
    const shown = (el) => el.getClientRects().length > 0;
    const notWhite = [...document.querySelectorAll('#drivers .reading, #drivers .reading *')].filter((el) => shown(el) && el.tagName !== 'A' && !allowed.has(getComputedStyle(el).color))
      .map((el) => `${el.className || el.tagName}: ${getComputedStyle(el).color}`);
    const hued = [...document.querySelectorAll('#drivers *')].filter((el) => shown(el) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()))
      .map((el) => [el, hue(el.closest('svg') ? getComputedStyle(el).fill : getComputedStyle(el).color)]).filter(([, h]) => h).map(([el, h]) => `${h}: ${el.textContent.trim().slice(0, 30)}`);
    return { notWhite: notWhite.slice(0, 5), hued: hued.slice(0, 5), text: document.querySelector('#drivers').innerText };
  });
}
async function testAgriDrivers(vp) {
  const DRV = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri.json'), 'utf8')).drivers;
  const VERDICT = /bullish|bearish|↑|↓/i;
  const phone = vp[0] === 'phone';
  const { page, ctx, errors, tag: t0 } = await openPage('agri.html', vp);
  const tag = `${t0}-drivers`;
  await agriReady(page); await page.waitForTimeout(800);
  check(await page.evaluate(() => document.querySelector('#chain')?.nextElementSibling?.id) === 'drivers', `${tag}: #drivers should follow #chain`);
  check(await page.evaluate(() => state.driver === null && state.drvCommodity === 'soy'), `${tag}: default state should be no driver, commodity soy`);
  const detail = () => page.locator('#drv-detail').innerText();
  const anti = async (where) => {
    const c = await drvColours(page);
    check(!c.notWhite.length, `${tag} ${where}: reading text must use the ink or soft text colour only (${c.notWhite.join('; ')})`);
    check(!c.hued.length, `${tag} ${where}: red-ish or green-ish text in #drivers (${c.hued.join('; ')})`);
    check(!VERDICT.test(c.text), `${tag} ${where}: #drivers text has an arrow or a verdict word`);
  };
  if (!phone) {
    check(await page.locator('#drv-svg').isVisible(), `${tag}: diagram should show on a desktop`);
    check(await page.locator('#drv-svg g.node').count() === DRV.nodes.length, `${tag}: expected ${DRV.nodes.length} nodes, found ${await page.locator('#drv-svg g.node').count()}`);
    check(await page.locator('#drv-svg path.edge').count() === DRV.edges.length, `${tag}: expected ${DRV.edges.length} edges, found ${await page.locator('#drv-svg path.edge').count()}`);
    const signs = await page.locator('#drv-svg text.sign').evaluateAll((ts) => ts.map((t) => ({ s: t.textContent.trim(), w: t.getBoundingClientRect().width })));
    check(signs.length === DRV.edges.length && signs.every((x) => /^[+−]$/.test(x.s) && x.w > 0), `${tag}: every edge needs a visible + or − mark (${signs.length} marks)`);
    check(signs.map((x) => x.s).join('') === DRV.edges.map((e) => (e.sign === '+' ? '+' : '−')).join(''), `${tag}: edge marks do not match the data's signs`);
    // labels legible (≥ 11 px effective) and not overlapping
    const small = await page.evaluate(() => {
      const s = document.querySelector('#drv-svg'), k = s.getBoundingClientRect().width / s.viewBox.baseVal.width;
      return [...s.querySelectorAll('g.node text')].filter((t) => parseFloat(getComputedStyle(t).fontSize) * k < 11).map((t) => t.textContent);
    });
    check(!small.length, `${tag}: node labels under 11 px: ${small.join(', ')}`);
    const ov = await labelOverlaps(page, '#drv-svg text');
    check(ov.length === 0, `${tag}: overlapping diagram labels (${ov.slice(0, 4).join('; ')})`);
    // every node: a reading with a date, or its note, plus a link to a section that exists
    for (const n of DRV.nodes) {
      await page.locator(`#drv-svg g.node[data-id="${n.id}"]`).click(); await page.waitForTimeout(60);
      check(await page.evaluate(() => state.driver) === n.id, `${tag}: clicking ${n.id} did not select it`);
      const t = await detail();
      check(t.includes(n.label), `${tag}: ${n.id} detail lacks its label`);
      if (n.reading) {
        const date = await page.locator('#drv-detail .reading .date').innerText().catch(() => '');
        check(/\d{4}/.test(date), `${tag}: ${n.id} reading lacks a date ("${date}")`);
        const src = await page.locator('#drv-detail .src').first().innerText().catch(() => '');
        check(/https?:\/\//.test(src) && /Licence: \S/.test(src), `${tag}: ${n.id} reading lacks a source URL and licence ("${src.slice(0, 80)}")`);
      } else check(t.includes(n.readingNote), `${tag}: ${n.id} detail lacks its readingNote`);
      if (n.id === 'biofuel') check(/not measured on this page/i.test(t), `${tag}: biofuel should say "not measured on this page"`);
      const href = await page.locator('#drv-detail a.go').getAttribute('href').catch(() => null);
      check(href === n.link && await page.evaluate((h) => !!document.getElementById(h.slice(1)), n.link), `${tag}: ${n.id} detail link is ${href}, expected ${n.link} with a target`);
      if (n.id === 'energy' || n.id === 'fx') {
        const pts = Number(await page.locator('#drv-detail svg.spark path').getAttribute('data-points').catch(() => 0));
        check(pts > 12, `${tag}: ${n.id} card needs a sparkline of its series (${pts} points)`);
        check(/\d{4}/.test(await page.locator('#drv-detail .spark-cap').innerText().catch(() => '')), `${tag}: ${n.id} sparkline needs a dated caption`);
      }
      if (n.id === 'fx') {
        check((await hashOf(page)) === '#driver=fx', `${tag}: selecting fx should write #driver=fx (hash ${await hashOf(page)})`);
        await page.locator('#drivers').screenshot({ path: `${SHOTS}/${tag}-fx.png` });
      }
    }
    // edge hover shows its explanation
    // hover a point that lies on an edge (a curved path's bounding-box centre may not), then expect the text of whichever edge is under the cursor
    const onEdge = await page.evaluate(() => {
      for (const p of document.querySelectorAll('#drv-svg path.edge-hit')) {
        const L = p.getTotalLength();
        for (const f of [0.5, 0.4, 0.6, 0.3, 0.7]) {
          const pt = p.getPointAtLength(L * f).matrixTransform(p.getScreenCTM());
          const hit = document.elementFromPoint(pt.x, pt.y);
          if (hit && hit.matches('#drv-svg path.edge-hit')) return { x: pt.x, y: pt.y, text: hit.__data__.e.text };
        }
      }
      return null;
    });
    check(!!onEdge, `${tag}: no point on any edge is reachable by the cursor`);
    if (onEdge) {
      await page.mouse.move(onEdge.x - 3, onEdge.y); await page.mouse.move(onEdge.x, onEdge.y); await page.waitForTimeout(80);
      check((await page.locator('#tip').innerText()).includes(onEdge.text), `${tag}: hovering an edge should show its text`);
    }
    // loops: exactly the path's nodes are on, the rest dimmed
    for (const L of DRV.loops) {
      await page.click(`#drv-loops button[data-loop="${L.id}"]`); await page.waitForTimeout(60);
      const cls = await page.locator('#drv-svg g.node').evaluateAll((gs) => gs.map((g) => ({ id: g.dataset.id, on: g.classList.contains('on'), dim: g.classList.contains('dim') })));
      const on = cls.filter((c) => c.on).map((c) => c.id).sort();
      check(JSON.stringify(on) === JSON.stringify([...L.path].sort()), `${tag}: loop ${L.id} lit ${on.join(',')}, expected ${[...L.path].sort().join(',')}`);
      check(cls.filter((c) => !L.path.includes(c.id)).every((c) => c.dim && !c.on), `${tag}: loop ${L.id}: nodes off the path should be dimmed`);
      check((await page.locator('#drv-loop-text').innerText()).includes(L.text.slice(0, 40)), `${tag}: loop ${L.id} text not shown`);
      if (L.id === 'supply-response') await page.locator('#drivers').screenshot({ path: `${SHOTS}/${tag}-loop.png` });
    }
    await page.click(`#drv-loops button[data-loop="${DRV.loops.at(-1).id}"]`); await page.waitForTimeout(60);
    check(await page.locator('#drv-svg g.node.dim').count() === 0, `${tag}: clicking the lit loop again should clear the highlight`);
    // commodity switch: the stocks reading changes, the structure does not
    await page.locator('#drv-svg g.node[data-id="stocks"]').click(); await page.waitForTimeout(60);
    const soy = await page.locator('#drv-detail .reading').innerText();
    await page.click('#drv-commodity button[data-c="wheat"]'); await page.waitForTimeout(80);
    const wheat = await page.locator('#drv-detail .reading').innerText();
    check(soy !== wheat && /\d/.test(wheat), `${tag}: switching to wheat should change the stocks reading ("${soy}" → "${wheat}")`);
    check(await page.locator('#drv-svg g.node').count() === DRV.nodes.length, `${tag}: commodity switch changed the node count`);
    check(await page.locator('#drv-commodity button[data-c="wheat"]').getAttribute('aria-pressed') === 'true', `${tag}: wheat button not marked pressed`);
    await page.locator('#drv-svg g.node[data-id="tariffs"]').click(); await page.waitForTimeout(60);
    check(/not measured on this page/i.test(await detail()), `${tag}: tariffs under wheat should say "not measured on this page"`);
    await anti('wheat');
    await page.click('#drv-commodity button[data-c="soy"]'); await page.waitForTimeout(80);
    await anti('soy');
    // keyboard: a node is a button
    await page.locator('#drv-svg g.node[data-id="rivers"]').focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(60);
    check(await page.evaluate(() => state.driver) === 'rivers', `${tag}: Enter on a node should select it`);
    await page.locator('#drivers').scrollIntoViewIfNeeded();
    await page.locator('#drivers').screenshot({ path: `${SHOTS}/${tag}.png` });
  } else {
    check(!(await page.locator('#drv-svg').isVisible()), `${tag}: the diagram should be replaced by cards on a phone`);
    check(await page.locator('#drv-cards .card').count() === DRV.nodes.length, `${tag}: expected ${DRV.nodes.length} cards, found ${await page.locator('#drv-cards .card').count()}`);
    const groups = await page.locator('#drv-cards .drv-group').evaluateAll((gs) => gs.map((g) => ({ h: g.querySelector('h3')?.textContent || '', n: g.querySelectorAll('.card').length })));
    check(groups.length === DRV.loops.length && groups.every((g, i) => g.h.includes(DRV.loops[i].label) && g.n > 0), `${tag}: cards should be grouped under the ${DRV.loops.length} loop headings (${groups.map((g) => g.h).join(' | ')})`);
    check(groups.reduce((s, g) => s + g.n, 0) === DRV.nodes.length, `${tag}: every card should sit under a loop heading`);
    // every card shows a dated reading or its note without opening
    for (const n of DRV.nodes) {
      const t = await page.locator(`#drv-cards .card[data-id="${n.id}"] .reading`).innerText().catch(() => '');
      check(n.reading ? /\d{4}/.test(t) : t.includes(n.readingNote), `${tag}: card ${n.id} lacks its reading or note ("${t.slice(0, 60)}")`);
    }
    await page.locator('#drv-cards .card[data-id="stocks"] button.drv-head').click(); await page.waitForTimeout(80);
    check(await page.locator('#drv-cards .card[data-id="stocks"]').evaluate((c) => c.classList.contains('open')), `${tag}: tapping a card should open it`);
    check(/https?:\/\//.test(await page.locator('#drv-cards .card[data-id="stocks"] .src').first().innerText().catch(() => '')), `${tag}: an open card should show the reading's source`);
    check(await page.locator('#drv-cards .card[data-id="stocks"] a.go').getAttribute('href') === '#who', `${tag}: stocks card should link #who`);
    await anti('phone');
    await page.locator('#drivers').screenshot({ path: `${SHOTS}/${tag}.png` });
  }
  await noOverflow(page, tag, 'drivers section');
  for (const e of errors) failures.push(`${tag}: ${e}`);
  await ctx.close();

  // deep links: #driver=fx opens the fx card (and on a phone scrolls to it); an unknown id is dropped quietly
  for (const hash of ['#driver=fx', '#driver=nope']) {
    const o = await openPage('agri.html', vp, hash);
    await agriReady(o.page); await o.page.waitForTimeout(1000);
    const got = await o.page.evaluate(() => state.driver);
    if (hash === '#driver=fx') {
      check(got === 'fx', `${o.tag} ${hash}: state.driver is ${got}`);
      if (phone) {
        const c = o.page.locator('#drv-cards .card[data-id="fx"]');
        check(await c.evaluate((el) => el.classList.contains('open')), `${o.tag} ${hash}: fx card not open`);
        const inView = await c.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= -2 && r.top < window.innerHeight; });
        check(inView, `${o.tag} ${hash}: fx card not scrolled into view`);
        check(await o.page.locator('#drv-cards .card[data-id="fx"] svg.spark path').count() === 1, `${o.tag} ${hash}: fx card lacks its sparkline`);
        await o.page.screenshot({ path: `${SHOTS}/${o.tag}-drivers-fx-link.png` });
        await noOverflow(o.page, o.tag, `${hash}`);
      } else check((await o.page.locator('#drv-detail').innerText()).includes('BRL per USD'), `${o.tag} ${hash}: detail does not show the fx card`);
      check((await hashOf(o.page)) === hash, `${o.tag} ${hash}: hash rewritten to ${await hashOf(o.page)}`);
    } else {
      check(got === null, `${o.tag} ${hash}: unknown driver should be ignored (state.driver ${got})`);
      check((await hashOf(o.page)) === '', `${o.tag} ${hash}: unknown driver should be dropped from the hash (${await hashOf(o.page)})`);
    }
    for (const e of o.errors) failures.push(`${o.tag} ${hash}: ${e}`);
    await o.ctx.close();
  }
  // a flagged source and a missing file: the node says so, the diagram still renders
  {
    const man = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/manifest.json'), 'utf8'));
    man.sources['fred-dexbzus'] = { ...man.sources['fred-dexbzus'], status: 'flag', note: 'test flag note' };
    const o = await openPage('agri.html', vp, '#driver=fx', (p) => p.route('**/data/agri/manifest.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(man) })));
    await agriReady(o.page); await o.page.waitForTimeout(900);
    const t = await o.page.locator(phone ? '#drv-cards .card[data-id="fx"]' : '#drv-detail').innerText();
    check(t.includes('no reading (source flagged, see method)') && t.includes('test flag note'), `${o.tag} flagged fx: should say "no reading (source flagged, see method)" with the manifest note`);
    check(await o.page.locator(phone ? '#drv-cards .card' : '#drv-svg g.node').count() === DRV.nodes.length, `${o.tag} flagged fx: diagram did not render`);
    for (const e of o.errors) failures.push(`${o.tag} flagged fx: ${e}`);
    await o.ctx.close();
  }
  {
    const o = await openPage('agri.html', vp, '#driver=fx', (p) => p.route('**/data/agri/fx.json', (r) => r.fulfill({ status: 404, contentType: 'text/plain', body: 'Not found' })));
    await agriReady(o.page); await o.page.waitForTimeout(900);
    const t = await o.page.locator(phone ? '#drv-cards .card[data-id="fx"]' : '#drv-detail').innerText();
    check(/not measured on this page/i.test(t) && !/NaN|undefined/.test(t), `${o.tag} fx.json missing: fx should say "not measured on this page" (${t.slice(0, 80)})`);
    check(await o.page.locator(phone ? '#drv-cards .card' : '#drv-svg g.node').count() === DRV.nodes.length, `${o.tag} fx.json missing: diagram did not render`);
    for (const e of o.errors.filter((e) => !/404/.test(e))) failures.push(`${o.tag} fx.json missing: ${e}`);
    await o.ctx.close();
  }
  // common laptop and tablet widths: the diagram's labels stay ≥ 11 px effective, or the cards replace it
  // (cards up to 860 px, detail panel below the diagram up to 1240 px); 861 and 1241 are the narrowest diagram widths
  if (!phone) {
    for (const w of [768, 861, 1180, 1241, 1440]) {
      const o = await openPage('agri.html', ['desktop', w, 900]);
      await agriReady(o.page); await o.page.waitForTimeout(600);
      const r = await o.page.evaluate(() => {
        const s = document.querySelector('#drv-svg'), sw = s.getBoundingClientRect().width;
        const k = sw / s.viewBox.baseVal.width;
        return { svg: sw > 0, cards: getComputedStyle(document.querySelector('#drv-cards')).display !== 'none',
          small: sw > 0 ? [...s.querySelectorAll('g.node text')].filter((t) => parseFloat(getComputedStyle(t).fontSize) * k < 11).map((t) => t.textContent) : [] };
      });
      const tw = `${o.tag} @${w}px drivers`;
      if (w <= 860) check(!r.svg && r.cards, `${tw}: cards should replace the diagram up to 860 px (svg ${r.svg}, cards ${r.cards})`);
      else {
        check(r.svg && !r.cards, `${tw}: the diagram should show above 860 px (svg ${r.svg}, cards ${r.cards})`);
        check(!r.small.length, `${tw}: node labels under 11 px effective: ${r.small.join(', ')}`);
      }
      if (w === 768 || w === 1180) await o.page.locator('#drivers').screenshot({ path: `${SHOTS}/${o.tag}-drivers-${w}.png` });
      await noOverflow(o.page, tw, 'drivers section');
      for (const e of o.errors) failures.push(`${tw}: ${e}`);
      await o.ctx.close();
    }
  }
}

// Task 14: deep links, search, keyboard, table views, print, phone fixes
async function testAgriUx(vp) {
  const agri = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri.json'), 'utf8'));
  const layers = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri/eo/layers.json'), 'utf8'));
  const soyLeg = agri.legs.find((l) => l.commodity === 'soy');
  const hub = agri.hubs[0], choke = agri.chokepoints[0], region = agri.regions[0], port = agri.anchorages[0];
  const ev = agri.events.find((e) => e.lat != null);
  check(agri.events.every((e) => /^[a-z0-9-]+$/.test(e.id)) && new Set(agri.events.map((e) => e.id)).size === agri.events.length, `agri events need unique slug ids`);
  const links = [
    [`#leg=${soyLeg.id}`, `leg:${soyLeg.id}`],
    [`#hub=${hub.id}`, `hub:${hub.id}`],
    [`#choke=${choke.id}`, `choke:${choke.id}`],
    [`#region=${region.id}`, `region:${region.id}`],
    [`#port=${port.id}`, `anchorage:${port.id}`],
    [`#event=${ev.id}`, `event:${agri.events.indexOf(ev)}`],
  ];
  for (const [hash, want] of links) {
    const { page, ctx, errors, tag } = await openPage('agri.html', vp, hash);
    await agriReady(page); await page.waitForTimeout(1300);
    check(await agriSel(page) === want, `${tag} ${hash}: selection is ${await agriSel(page)}, expected ${want}`);
    check((await page.locator('#detail').innerText()).length > 40, `${tag} ${hash}: detail panel empty`);
    check((await hashOf(page)) === hash, `${tag} ${hash}: hash rewritten to ${await hashOf(page)}`);
    for (const e of errors) failures.push(`${tag} ${hash}: ${e}`);
    await ctx.close();
  }
  // filters, scenario, layer and voyage keys restore their view
  const lay = Object.keys(layers)[0];
  const impHub = agri.hubs.find((h) => h.type === 'import'), expHub = agri.hubs.find((h) => h.type === 'export');
  {
    const hash = `#scenario=2026&commodity=corn&layer=${lay}&from=${expHub.id}&to=${impHub.id}&open=none`;
    const { page, ctx, errors, tag } = await openPage('agri.html', vp, hash);
    await agriReady(page); await page.waitForTimeout(2500);
    check(await page.evaluate(() => `${state.scenario}|${state.commodity}|${state.layer}`) === `2026|corn|${lay}`, `${tag}: scenario/commodity/layer not restored (${await page.evaluate(() => `${state.scenario}|${state.commodity}|${state.layer}`)})`);
    check(await page.evaluate(() => `${VOY.from}|${VOY.to}`) === `${expHub.id}|${impHub.id}`, `${tag}: from/to not restored`);
    check((await hashOf(page)) === hash, `${tag}: combined hash rewritten to ${await hashOf(page)}`);
    for (const e of errors) failures.push(`${tag} combined link: ${e}`);
    await ctx.close();
  }
  // Review Focus 4: a leg hidden by the linked commodity wins, the filter goes back to All
  {
    const hash = `#commodity=wheat&leg=${soyLeg.id}`;
    const { page, ctx, errors, tag } = await openPage('agri.html', vp, hash);
    await agriReady(page); await page.waitForTimeout(1300);
    check(await agriSel(page) === `leg:${soyLeg.id}` && await page.evaluate(() => state.commodity) === 'all', `${tag} ${hash}: leg did not win over the commodity filter`);
    check(await page.locator('#commodity button.on').getAttribute('data-c') === 'all', `${tag}: commodity control does not show All`);
    for (const e of errors) failures.push(`${tag} ${hash}: ${e}`);
    await ctx.close();
  }
  {
    const { page, ctx, errors, tag } = await openPage('agri.html', vp, '#layer=nope&leg=x-unknown&event=999&commodity=constructor');
    await agriReady(page); await page.waitForTimeout(1500);
    check(await agriSel(page) === null && await page.evaluate(() => state.layer) === 'none', `${tag}: unknown link values should select nothing`);
    check((await hashOf(page)) === '', `${tag}: unknown values should be dropped (hash is ${await hashOf(page)})`);
    for (const e of errors) failures.push(`${tag} bad link: ${e}`);
    await ctx.close();
  }
  {
    // prototype keys are not ids: every hash-derived value must be an own key
    const { page, ctx, errors, tag } = await openPage('agri.html', vp, '#commodity=__proto__&layer=constructor&leg=__proto__&hub=constructor&choke=toString&region=__proto__&port=constructor&event=__proto__&scenario=__proto__&from=constructor&to=__proto__&open=constructor,__proto__');
    await agriReady(page); await page.waitForTimeout(1500);
    check(await agriSel(page) === null && await page.evaluate(() => state.layer === 'none' && state.commodity === 'all'), `${tag}: prototype-key link values should select nothing`);
    const h = await hashOf(page);
    check(!/constructor|__proto__|toString/.test(h), `${tag}: prototype keys should be dropped from the hash (hash is ${h})`);
    for (const e of errors) failures.push(`${tag} prototype-key link: ${e}`);
    await ctx.close();
  }

  const { page, ctx, errors, tag } = await openPage('agri.html', vp);
  await agriReady(page); await page.waitForTimeout(1000);
  // search: qafco, santos, panama; Enter flies there
  for (const [q, re] of [['qafco', /QAFCO/i], ['santos', /Santos/], ['panama', /Panama/]]) {
    await page.fill('#q', q);
    check(await page.locator('#q-res li[role=option]').count() >= 1, `${tag}: search "${q}" found nothing`);
    check(re.test(await page.locator('#q-res li').first().innerText()), `${tag}: first hit for "${q}" is ${await page.locator('#q-res li').first().innerText()}`);
    await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
    check(re.test(await page.locator('#detail').innerText()) && await agriSel(page) !== null, `${tag}: Enter on "${q}" did not select it`);
    check(await page.locator('#q-res').isHidden(), `${tag}: search results did not close`);
  }
  await page.fill('#q', 'zzqx');
  check(/No match/.test(await page.locator('#q-res').innerText()), `${tag}: no "No match" message`);
  await page.keyboard.press('Escape');
  check(await page.locator('#q-res').isHidden() && (await page.inputValue('#q')) === '', `${tag}: Escape did not close search`);
  // keyboard: Tab from the tab strip reaches list rows; Enter selects, Space deselects
  await page.click('#tabs .tab[data-mode="legs"]');
  await page.locator('#tabs .tab.on').focus();
  let onRow = false;
  for (let i = 0; i < 6 && !onRow; i++) { await page.keyboard.press('Tab'); onRow = await page.evaluate(() => document.activeElement.classList.contains('row')); }
  check(onRow, `${tag}: Tab from the tab strip did not reach a list row`);
  await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  check(await page.locator('#list .row.on').count() === 1, `${tag}: Enter on a focused row did not select it`);
  await page.keyboard.press(' '); await page.waitForTimeout(200);
  check(await page.locator('#list .row.on').count() === 0, `${tag}: Space did not deselect`);

  // every chart has a working "Show as table"
  const chartIds = await page.locator('.chart').evaluateAll((els) => els.map((e) => e.id));
  check(chartIds.length >= 20, `${tag}: expected at least 20 charts, found ${chartIds.length}`);
  await page.locator('#origin-view button[data-v="tariff"]').click(); await page.waitForTimeout(300); // the tariff chart is only built in its view
  // a chart is covered by a filled table view in its card (the importers chart shares the exporters' table view), or is itself a table
  const missing = await page.evaluate((ids) => ids.filter((id) => {
    const el = document.getElementById(id);
    if (el.querySelector('table')) return false;
    return ![...el.closest('.card').querySelectorAll('details.tview')].some((d) => d.querySelectorAll('tbody tr').length >= 1);
  }), chartIds);
  check(!missing.length, `${tag}: charts without a filled table view: ${missing.join(', ')}`);
  const first = page.locator('#who details.tview').first();
  await first.locator('summary').click();
  check(await first.evaluate((d) => d.open) && await first.locator('table.tv tbody tr').first().isVisible(), `${tag}: clicking "Show as table" did not show the table`);

  // phone pass: tables and the tariff chart
  await page.locator('#card-afford details.tview summary').click();
  const fits = await page.evaluate(() => {
    const out = {};
    for (const [k, sel] of [['afford', '#card-afford .tv-wrap'], ['tariff', '#origin .tbl-wrap:has(#tariff-table)']]) { const el = document.querySelector(sel); out[k] = el ? el.scrollWidth - el.clientWidth : 'missing'; }
    out.page = document.documentElement.scrollWidth - window.innerWidth;
    return out;
  });
  if (vp[0] === 'phone') {
    check(fits.afford <= 1, `${tag}: affordability table scrolls horizontally (${fits.afford}px)`);
    check(fits.tariff <= 1, `${tag}: tariff table scrolls horizontally (${fits.tariff}px)`);
    const minW = await page.evaluate(() => Math.min(...[...document.querySelectorAll('#tariff-table td')].map((td) => td.getBoundingClientRect().width)));
    check(minW >= 40, `${tag}: a tariff table cell is only ${Math.round(minW)}px wide`);
    const voyBroken = await page.evaluate(() => [...document.querySelectorAll('#voy-out table.voy th, #voy-out table.voy td:nth-child(n+2):nth-child(-n+6)')].filter((c) => { const r = document.createRange(); r.selectNodeContents(c); const lh = parseFloat(getComputedStyle(c).lineHeight) || parseFloat(getComputedStyle(c).fontSize) * 1.3; return r.getBoundingClientRect().height > lh * 1.6 || (c.tagName === 'TD' && c.getBoundingClientRect().width < 40); }).map((c) => c.textContent.trim().slice(0, 20)));
    check(!voyBroken.length, `${tag}: voyage table cells wrap or are squeezed: ${voyBroken.join(' | ')}`);
  }
  check(fits.page <= 1, `${tag}: page scrolls horizontally`);
  const ov = await labelOverlaps(page, '#bars-origin-tariff svg text');
  check(!ov.length, `${tag}: tariff chart labels overlap: ${ov.join('; ')}`);
  await page.locator('#origin').scrollIntoViewIfNeeded();
  await page.locator('#origin').screenshot({ path: `${SHOTS}/${tag}-origin-tariff.png` });
  const note = await page.locator('#cap-origin-tariff').innerText();
  check(!/ratePct|additionalPct/.test(note), `${tag}: tariff caption shows field names`);

  // print: controls hidden, #print-meta shown and stamped
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  for (const sel of ['.topnav', '.toolbar', '#tabs', '#list', '.search']) check(!(await page.locator(sel).first().isVisible()), `${tag}: ${sel} still visible in print`);
  check(await page.locator('#print-meta').isVisible() && /Briefing printed \d{4}-\d\d-\d\d/.test(await page.locator('#print-meta').innerText()), `${tag}: #print-meta not shown in print`);
  await page.emulateMedia({ media: 'screen' });
  for (const e of errors) failures.push(`${tag} ux: ${e}`);
  await ctx.close();
}

async function testLngUx(vp) {
  const lng = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/lng.json'), 'utf8'));
  // deep links: every kind of selection, the scenario and the voyage
  const links = [
    ['#leg=us-europe', 'leg', /US Gulf Coast|Europe/],
    ['#event=3', 'event', new RegExp(lng.events[2].title.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))],
    ['#plant=sabine-pass', 'plant', /Sabine Pass/],
    ['#terminal=dahej', 'terminal', /Dahej/],
    ['#choke=hormuz', 'choke', /Hormuz/],
    ['#project=golden-pass-t1-t2', 'project', /Golden Pass/],
  ];
  for (const [hash, key, re] of links) {
    const { page, ctx, errors, tag } = await openPage('lng.html', vp, hash);
    await lngReady(page); await page.waitForTimeout(1300);
    const det = await page.locator('#detail').innerText();
    check(re.test(det), `${tag} ${hash}: detail panel did not open the linked item (${det.slice(0, 60)})`);
    check(await page.locator('#list .row.on').count() === 1, `${tag} ${hash}: linked item not highlighted in the list`);
    check((await hashOf(page)) === hash, `${tag} ${hash}: hash rewritten to ${await hashOf(page)}`);
    if (key === 'leg' && vp[0] === 'desktop') await page.locator('main').screenshot({ path: `${SHOTS}/${tag}-link-leg.png` });
    for (const e of errors) failures.push(`${tag} ${hash}: ${e}`);
    await ctx.close();
  }
  {
    const hash = '#scenario=2026&leg=qatar-neasia&from=ras-laffan&to=tokyo-bay-terminals&open=hormuz,panama';
    const { page, ctx, errors, tag } = await openPage('lng.html', vp, hash);
    await lngReady(page); await page.waitForTimeout(1300);
    check(await page.locator('#scenario button.on').getAttribute('data-s') === '2026', `${tag}: #scenario=2026 did not switch the scenario`);
    check(await page.locator('#voy-in select[data-k="from"]').inputValue() === 'Ras Laffan (14 trains)' && await page.locator('#voy-in select[data-k="to"]').inputValue() === 'Tokyo Bay terminals', `${tag}: voyage from/to not read from the link`);
    check(await page.locator('#voy-in .toggles input[data-k="hormuz"]').isChecked(), `${tag}: open=hormuz not applied`);
    check(await page.locator('table.voy tr.alt').count() >= 1, `${tag}: linked voyage has no route table`);
    check((await hashOf(page)) === hash, `${tag}: combined hash rewritten to ${await hashOf(page)}`);
    // changing the voyage updates the link
    await page.selectOption('#voy-in select[data-k="to"]', 'Dahej');
    check(/to=dahej/.test(await hashOf(page)), `${tag}: changing the voyage did not update the link`);
    // closing Hormuz again: Ras Laffan has no route, and the link says so
    await page.locator('#voy-in .toggles input[data-k="hormuz"]').click();
    // back to the default passages (Panama only), so open= drops out of the link
    check(/No open route/.test(await page.locator('#voy-out').innerText()) && !/open=/.test(await hashOf(page)) && /from=ras-laffan/.test(await hashOf(page)), `${tag}: closing Hormuz not reflected in the link (${await hashOf(page)})`);
    // hashchange: pasting a new link moves the view
    await page.evaluate(() => { location.hash = 'choke=malacca'; });
    await page.waitForTimeout(1300);
    check(/Malacca/.test(await page.locator('#detail').innerText()) && await page.locator('#scenario button.on').getAttribute('data-s') === '2025', `${tag}: hashchange did not apply`);
    for (const e of errors) failures.push(`${tag} combined link: ${e}`);
    await ctx.close();
  }
  // every deep link quoted in docs/BRIEFING.md still resolves (an unknown value would be dropped from the hash)
  if (vp[0] === 'desktop') {
    const brief = fs.readFileSync(path.join(ROOT, 'docs/BRIEFING.md'), 'utf8');
    const bl = [...new Set([...brief.matchAll(/\(\.\.\/lng\.html(#[^)]+)\)/g)].map((m) => m[1]))];
    check(bl.length >= 3, `BRIEFING.md: expected at least 3 deep links into lng.html, found ${bl.length}`);
    for (const hash of bl) {
      const { page, ctx, errors, tag } = await openPage('lng.html', vp, hash);
      await lngReady(page); await page.waitForTimeout(1000);
      check((await hashOf(page)) === hash, `${tag} BRIEFING.md link ${hash}: hash rewritten to ${await hashOf(page)}`);
      for (const e of errors) failures.push(`${tag} briefing link ${hash}: ${e}`);
      await ctx.close();
    }
  }
  {
    const { page, ctx, errors, tag } = await openPage('lng.html', vp, '#leg=no-such-leg&event=999');
    await lngReady(page); await page.waitForTimeout(500);
    check((await hashOf(page)) === '', `${tag}: unknown link values should be dropped (hash is ${await hashOf(page)})`);
    for (const e of errors) failures.push(`${tag} bad link: ${e}`);
    await ctx.close();
  }

  const { page, ctx, errors, tag } = await openPage('lng.html', vp);
  await lngReady(page); await page.waitForTimeout(800);
  // clicking writes the link
  await page.locator('#list .row').first().click(); await page.waitForTimeout(300);
  check(/^#leg=[a-z0-9-]+$/.test(await hashOf(page)), `${tag}: selecting a leg did not write #leg= (${await hashOf(page)})`);
  check(await page.locator('#detail .linkbtn').count() === 1, `${tag}: copy-link button missing`);
  await page.locator('#list .row.on').click(); await page.waitForTimeout(200);
  check((await hashOf(page)) === '', `${tag}: deselecting should clear the link`);

  // search: typing, arrow keys, Enter
  await page.fill('#q', 'sabine');
  check(await page.locator('#q-res li[role=option]').count() >= 1, `${tag}: search for "sabine" found nothing`);
  check(/Sabine Pass/.test(await page.locator('#q-res li').first().innerText()), `${tag}: first search hit is not Sabine Pass`);
  await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
  check(/Sabine Pass/.test(await page.locator('#detail h4').innerText()) && await page.locator('#tabs .tab.on').getAttribute('data-t') === 'liq', `${tag}: choosing a search hit did not select the plant`);
  check(await page.locator('#q-res').isHidden(), `${tag}: search results did not close`);
  await page.fill('#q', 'qatar');
  const nq = await page.locator('#q-res li[role=option]').count();
  check(nq >= 3, `${tag}: "qatar" should match several items (got ${nq})`);
  await page.keyboard.press('ArrowDown');
  check(await page.locator('#q-res li[aria-selected=true]').count() === 1 && (await page.locator('#q').getAttribute('aria-activedescendant')) === 'q-opt-1', `${tag}: ArrowDown did not move the search highlight`);
  if (vp[0] === 'desktop') { await page.locator('aside').screenshot({ path: `${SHOTS}/${tag}-search.png` }); await readmeShot(page.locator('aside'), 'lng-search'); }
  await page.keyboard.press('Escape');
  check(await page.locator('#q-res').isHidden() && (await page.inputValue('#q')) === '', `${tag}: Escape did not close search`);
  await page.fill('#q', 'golden pass t1');
  await page.locator('#q-res li[role=option]').first().click(); await page.waitForTimeout(1200);
  check(await page.locator('#tabs .tab.on').getAttribute('data-t') === 'proj' && await page.locator('#layers input[data-l=proj]').isChecked(), `${tag}: choosing a project did not open the Pipeline tab and layer`);
  await page.fill('#q', 'zzqx');
  check(/No match/.test(await page.locator('#q-res').innerText()), `${tag}: no "No match" message`);
  await page.keyboard.press('Escape');

  // keyboard: tabs with arrow keys, rows with Enter and arrows
  await page.locator('#tabs .tab.on').focus();
  await page.keyboard.press('Home');
  check(await page.locator('#tabs .tab.on').getAttribute('data-t') === 'legs' && await page.evaluate(() => document.activeElement.dataset.t) === 'legs', `${tag}: Home did not move to the first tab`);
  await page.keyboard.press('ArrowRight');
  check(await page.locator('#tabs .tab.on').getAttribute('data-t') === 'liq' && await page.locator('#tabs .tab[aria-selected=true]').count() === 1, `${tag}: ArrowRight did not switch tabs`);
  await page.keyboard.press('ArrowLeft');
  check(await page.locator('#tabs .tab.on').getAttribute('data-t') === 'legs', `${tag}: ArrowLeft did not switch back`);
  await page.locator('#list .row').first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  const second = await page.locator('#list .row').nth(1).getAttribute('aria-pressed');
  check(second === 'true', `${tag}: Enter on a focused row did not select it`);
  check(await page.evaluate(() => document.activeElement.classList.contains('row') && document.activeElement.classList.contains('on')), `${tag}: focus lost after selecting a row with the keyboard`);
  await page.keyboard.press(' '); await page.waitForTimeout(200);
  check(await page.locator('#list .row.on').count() === 0, `${tag}: Space did not deselect`);
  await page.locator('table.voy tr.alt').first().focus();
  await page.keyboard.press('Enter'); await page.waitForTimeout(300);
  check(await page.locator('table.voy tr.on').count() === 1 && /from=/.test(await hashOf(page)), `${tag}: Enter on a voyage row did not draw it`);
  await page.click('#voy-clear');

  // table view under every chart
  const charts = ['#c-exp', '#c-imp', '#c-choke', '#c-gap', '#c-expo', '#c-wave', '#c-scen', '#c-prices', '#c-storage', '#c-charter', '#c-fleet', '#c-tmlegs', '#c-regas', '#c-euutil', '#c-fsru'];
  for (const c of charts) {
    const det = page.locator(`details.tview[data-for="${c}"]`);
    check(await det.count() === 1, `${tag}: ${c} has ${await det.count()} table views`);
    if (!(await det.count())) continue;
    check(await det.locator('tbody tr').count() >= 2, `${tag}: ${c} table view is empty`);
  }
  check(await page.locator('details.tview[data-for="#c-exp"] tbody tr').count() === lng.exporters2025.length, `${tag}: exporters table should list every exporter`);
  check(await page.locator('details.tview[data-for="#c-regas"] tbody tr').count() === lng.regasCapacity.countries.length, `${tag}: regas table should list every country`);
  const pricesN = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/prices.json'), 'utf8')).monthly.length;
  check(await page.locator('details.tview[data-for="#c-prices"] table').first().locator('tbody tr').count() === pricesN, `${tag}: prices table should have ${pricesN} months`);
  const sum = page.locator('details.tview[data-for="#c-regas"] summary');
  await sum.scrollIntoViewIfNeeded(); await sum.click();
  check(await page.locator('details.tview[data-for="#c-regas"] table').isVisible(), `${tag}: opening a table view did not show it`);
  await page.locator('details.tview[data-for="#c-regas"]').locator('..').screenshot({ path: `${SHOTS}/${tag}-tableview.png` });
  await noOverflow(page, tag, 'table view open');
  // a resize redraws the charts: the table must not duplicate, and stays open
  await page.setViewportSize({ width: vp[1] - 40, height: vp[2] });
  await page.waitForTimeout(300);
  check(await page.locator('details.tview[data-for="#c-regas"]').count() === 1 && await page.locator('details.tview[data-for="#c-regas"] .tv-wrap').count() === 1, `${tag}: resize duplicated a table view`);
  check(await page.locator('details.tview[data-for="#c-regas"]').evaluate((d) => d.open), `${tag}: resize closed an open table view`);
  await page.setViewportSize({ width: vp[1], height: vp[2] });
  await page.waitForTimeout(300);

  // print briefing: controls hidden, light page, charts fit the page
  await page.locator('#list .row').first().click(); await page.waitForTimeout(1200);
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const pr = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    hidden: ['.topnav', '.toolbar', '#list', '#voy-in', '#arb-inputs', '.search'].filter((s) => getComputedStyle(document.querySelector(s)).display !== 'none'),
    meta: document.querySelector('#print-meta').textContent,
    detail: getComputedStyle(document.querySelector('#detail')).display,
  }));
  check(pr.bg === 'rgb(255, 255, 255)', `${tag}: print background is ${pr.bg}, not white`);
  check(!pr.hidden.length, `${tag}: print still shows ${pr.hidden.join(', ')}`);
  check(/Briefing printed .*#leg=/.test(pr.meta), `${tag}: print header lacks the date and link (${pr.meta})`);
  check(pr.detail !== 'none', `${tag}: print hides the selected item's detail`);
  if (vp[0] === 'desktop') {
    await page.setViewportSize({ width: 794, height: 1123 }); // A4 at 96 dpi
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${tag}-print.png`, fullPage: true });
    await readmeShot(page, 'lng-print', { fullPage: true, clip: { x: 0, y: 0, width: 794, height: 1123 } });
    await noOverflow(page, tag, 'print layout');
    const pdf = await page.pdf({ format: 'A4', printBackground: true });
    fs.writeFileSync(`${SHOTS}/${tag}-briefing.pdf`, pdf);
    check(pdf.length > 50000, `${tag}: briefing PDF looks empty (${pdf.length} bytes)`);
  }
  await page.emulateMedia({ media: 'screen' });
  for (const e of errors) failures.push(`${tag} ux: ${e}`);
  await ctx.close();
}

// ------------------------------------------ index.html: links, keys, print
async function testIndexUx(vp) {
  const flows = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/flows.json'), 'utf8'));
  const dis = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/disruptions.json'), 'utf8'));
  const ready = (page) => page.waitForFunction(() => document.querySelectorAll('#route-list .route-card').length > 0, null, { timeout: 15000 });
  const red = dis.routes.find((r) => (r.events || []).filter((e) => e.lat != null).length >= 2);
  const evIdx = red.events.findIndex((e, i) => i > 0 && e.lat != null);
  const links = [
    [`#route=${flows.routes[0].id}`, flows.routes[0].title, 'flows'],
    ['#choke=hormuz', 'Hormuz', 'flows'],
    [`#disruption=${red.id}`, red.title, 'disruptions'],
    [`#disruption=${red.id}&event=${evIdx + 1}`, red.events[evIdx].title, 'disruptions'],
  ];
  for (const [hash, text, mode] of links) {
    const { page, ctx, errors, tag } = await openPage('index.html', vp, hash);
    await ready(page); await page.waitForTimeout(1400);
    check((await page.locator('#detail').innerText()).includes(text), `${tag} ${hash}: detail does not show "${text}"`);
    check(await page.locator('.tab.active').getAttribute('data-mode') === mode, `${tag} ${hash}: wrong view`);
    check((await hashOf(page)) === hash, `${tag} ${hash}: hash rewritten to ${await hashOf(page)}`);
    if (/event/.test(hash)) check(await page.locator('#detail .ev-list li.on').count() === 1, `${tag} ${hash}: linked event not highlighted`);
    for (const e of errors) failures.push(`${tag} ${hash}: ${e}`);
    await ctx.close();
  }
  const { page, ctx, errors, tag } = await openPage('index.html', vp);
  await ready(page); await page.waitForTimeout(800);
  // keyboard: tabs and cards
  await page.locator('.tab.active').focus();
  await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200);
  check(await page.locator('.tab.active').getAttribute('data-mode') === 'disruptions' && (await hashOf(page)) === '#view=disruptions', `${tag}: ArrowRight did not switch to disruptions (or link not written)`);
  await page.locator('#route-list .route-card').first().focus();
  await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
  check(await page.locator('#route-list .route-card.active').count() === 1 && /^#disruption=/.test(await hashOf(page)), `${tag}: Enter on a card did not select it`);
  check(await page.evaluate(() => document.activeElement.classList.contains('route-card')), `${tag}: focus lost after selecting a card`);
  const evs = page.locator('#detail .ev-list li.mapped');
  if (await evs.count()) {
    await evs.first().focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(1300);
    check(/event=\d+/.test(await hashOf(page)) && await page.locator('#detail .ev-list li.on').count() === 1, `${tag}: Enter on an event row did not focus the event`);
  }
  await page.locator('.tabs .tab.active').focus();
  await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(200);
  check(await page.locator('.tab.active').getAttribute('data-mode') === 'flows' && (await hashOf(page)) === '', `${tag}: ArrowLeft did not return to flows`);
  // print (reset first: the keyboard steps above zoomed into a disruption event)
  await page.click('#zreset'); await page.waitForTimeout(1300);
  await page.locator('#route-list .route-card').first().click(); await page.waitForTimeout(1300);
  await page.emulateMedia({ media: 'print' });
  await page.evaluate(() => window.dispatchEvent(new Event('beforeprint')));
  const pr = await page.evaluate(() => ({
    bg: getComputedStyle(document.body).backgroundColor,
    hidden: ['.topnav', '#zoombar', '.tabs', '#chips'].filter((s) => getComputedStyle(document.querySelector(s)).display !== 'none'),
    meta: document.querySelector('#print-meta').textContent,
  }));
  check(pr.bg === 'rgb(255, 255, 255)', `${tag}: print background is ${pr.bg}`);
  check(!pr.hidden.length, `${tag}: print still shows ${pr.hidden.join(', ')}`);
  check(/Printed .*#route=/.test(pr.meta), `${tag}: print header lacks the link (${pr.meta})`);
  if (vp[0] === 'desktop') {
    await page.setViewportSize({ width: 794, height: 1123 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SHOTS}/${tag}-print.png`, fullPage: true });
    await noOverflow(page, tag, 'print layout');
  }
  await page.emulateMedia({ media: 'screen' });
  for (const e of errors) failures.push(`${tag} ux: ${e}`);
  await ctx.close();
}

// ---------------------------------------------------------------- index.html
async function testIndex(vp) {
  const { page, ctx, errors, tag } = await openPage('index.html', vp);
  await page.waitForFunction(() => document.querySelectorAll('#route-list .route-card').length > 0, null, { timeout: 15000 });
  await page.waitForTimeout(800);
  check(await page.locator('#globe path').count() > 10, `${tag}: globe did not draw`);
  await page.screenshot({ path: `${SHOTS}/${tag}-load.png` });
  await readmeShot(page, vp[0] === 'desktop' ? 'flows-desktop' : 'flows-phone');
  await noOverflow(page, tag, 'on load');
  await topNav(page, tag, 'index.html');

  // flows: every route has a sourced volume; labels on the lines, no overlaps
  const flows = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/flows.json'), 'utf8'));
  const nLabels = await page.evaluate(() => [...document.querySelectorAll('#globe text')]
    .filter((t) => / · \d+%|<1%/.test(t.textContent) && t.getBoundingClientRect().width > 0).length);
  check(nLabels >= 5, `${tag}: only ${nLabels} route volume labels visible at load`);
  const ovf = await labelOverlaps(page, '#globe text');
  if (ovf.length) console.log(`  note ${tag}: ${ovf.length} overlapping labels on the flows globe: ${ovf.slice(0, 6).join('; ')}`);
  check(ovf.length === 0, `${tag}: overlapping flows-globe labels (${ovf.slice(0, 4).join('; ')})`);
  check(await page.locator('#route-list .route-card .n').count() === flows.routes.length, `${tag}: not every flow card shows a volume`);
  check(await page.locator('#route-list .route-card .bar i').count() === flows.routes.length, `${tag}: not every flow card has a share bar`);

  // flows: select each route, toggle commodity chips
  let cards = page.locator('#route-list .route-card');
  let n = await cards.count();
  for (let i = 0; i < n; i++) {
    await cards.nth(i).scrollIntoViewIfNeeded();
    await cards.nth(i).click();
    await page.waitForTimeout(120);
    const txt = (await page.locator('#detail').innerText()).trim();
    check(!/^Select a route/.test(txt), `${tag}: flows route ${i}: detail did not fill`);
    check(await page.locator('#detail .fig b').count() >= 2 && /of seaborne/.test(txt) && /Volume: /.test(txt), `${tag}: flows route ${i}: no volume/share tiles or volume source`);
    if (i === 0) {
      await page.waitForTimeout(1300); // let the globe finish turning to the route
      const sel = await page.evaluate(() => [...document.querySelectorAll('#globe text')]
        .filter((t) => / · (\d+|<1)%/.test(t.textContent) && t.getBoundingClientRect().width > 0).map((t) => t.textContent));
      check(sel.length === 1, `${tag}: selected route should show exactly its own label (saw ${sel.length})`);
      await page.locator('main').screenshot({ path: `${SHOTS}/${tag}-route-0.png` });
    }
  }
  // a chokepoint: oil volume and its share of seaborne oil
  await cards.nth(n - 1).click(); // deselect
  await page.click('#zreset'); await page.waitForTimeout(1300);
  await page.evaluate(() => {
    const g = [...document.querySelectorAll('#globe g.chokepoint')].find((x) => x.__data__.id === 'hormuz');
    g.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await page.waitForTimeout(1300);
  const ctxt = await page.locator('#detail').innerText();
  check(/Strait of Hormuz/.test(ctxt) && /mb\/d/.test(ctxt) && /of seaborne oil/.test(ctxt), `${tag}: Hormuz detail lacks oil volume/share`);
  const ovc = await labelOverlaps(page, '#globe text');
  check(ovc.length === 0, `${tag}: overlapping labels with Hormuz selected (${ovc.slice(0, 4).join('; ')})`);
  await page.locator('main').screenshot({ path: `${SHOTS}/${tag}-hormuz.png` });
  const chips = page.locator('#chips .chip');
  for (let i = 0; i < await chips.count(); i++) { await chips.nth(i).click(); await chips.nth(i).click(); }

  await page.click('#zin'); await page.waitForTimeout(400);
  await page.click('#zout'); await page.waitForTimeout(400);
  await page.click('#zreset'); await page.waitForTimeout(700);

  // disruptions: select every disruption and click its first located event
  await page.click('.tab[data-mode="disruptions"]');
  check(await page.locator('#legend-disruptions').isVisible(), `${tag}: disruptions legend not shown`);
  cards = page.locator('#route-list .route-card');
  n = await cards.count();
  check(n > 0, `${tag}: no disruptions listed`);
  for (let i = 0; i < n; i++) {
    await cards.nth(i).scrollIntoViewIfNeeded();
    await cards.nth(i).click();
    await page.waitForTimeout(400);
    check(!/^Select a route/.test((await page.locator('#detail').innerText()).trim()), `${tag}: disruption ${i}: detail did not fill`);
    const ev = page.locator('#detail .ev-list li').first();
    if (await ev.count()) { await ev.scrollIntoViewIfNeeded(); await ev.click(); await page.waitForTimeout(300); }
    if (i === 0) await page.locator('main').screenshot({ path: `${SHOTS}/${tag}-disruption-0.png` });
    if (i === 0 && vp[0] === 'desktop') await readmeShot(page.locator('main'), 'disruptions-desktop');
    await noOverflow(page, tag, `disruption ${i}`);
  }
  // back to the flows view: the disruption's zoom is dropped
  check(await page.evaluate(() => state.k) > 1.01, `${tag}: expected the last disruption to zoom in`);
  await page.click('.tab[data-mode="flows"]'); await page.waitForTimeout(1400);
  check(Math.abs(await page.evaluate(() => state.k) - 1) < 0.01, `${tag}: switching back to flows kept the disruption zoom`);
  // chokepoint names stay inside the globe's viewBox (they flip left at the right edge)
  const offEdge = await page.evaluate(() => [...document.querySelectorAll('#globe text')].filter((t) => t.getAttribute('fill') && t.closest('g')?.style.display !== 'none' && /Strait|Canal|Cape|Straits/.test(t.textContent))
    .filter((t) => { const b = t.getBoundingClientRect(), s = document.querySelector('#globe').getBoundingClientRect(); return b.width > 0 && (b.right > s.right + 1 || b.left < s.left - 1); }).map((t) => t.textContent));
  check(offEdge.length === 0, `${tag}: chokepoint labels cut off at the globe edge: ${offEdge.join(', ')}`);
  await page.screenshot({ path: `${SHOTS}/${tag}-full.png`, fullPage: true });
  for (const e of errors) failures.push(`${tag}: ${e}`);
  await ctx.close();
}

try {
  // SMOKE_ONLY=agri-ux (or agri-docs, agri-chain, agri-drivers) limits a run to that agri test while iterating
  const only = process.env.SMOKE_ONLY;
  for (const vp of VIEWPORTS) {
    if (only === 'agri-ux') { await testAgriUx(vp); continue; }
    if (only === 'agri-docs') { await testAgriDocs(vp); continue; }
    if (only === 'agri-chain') { await testAgriChain(vp); continue; }
    if (only === 'agri-drivers') { await testAgriDrivers(vp); continue; }
    console.log(`index.html @ ${vp[1]}×${vp[2]}`); await testIndex(vp);
    console.log(`lng.html @ ${vp[1]}×${vp[2]}`); await testLng(vp);
    console.log(`agri.html @ ${vp[1]}×${vp[2]}`); await testAgri(vp);
    console.log(`  links, search, keyboard, tables, print @ ${vp[1]}×${vp[2]}`); await testIndexUx(vp); await testLngUx(vp); await testAgriUx(vp); await testAgriDocs(vp); await testAgriChain(vp); await testAgriDrivers(vp);
  }
} catch (e) {
  failures.push(`test crashed: ${e.stack || e}`);
  for (const e2 of lastErrors) failures.push(`  (page errors so far) ${e2}`);
} finally {
  await browser.close();
  server.close();
}

console.log(`\n${checks} checks, ${failures.length} failures. Screenshots in tests/screenshots/`);
failures.forEach((f) => console.log('  ✗ ' + f));
process.exit(failures.length ? 1 : 0);
