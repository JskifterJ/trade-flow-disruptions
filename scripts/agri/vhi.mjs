// Crop health per growing region → data/agri/vhi.json, from NOAA STAR's Vegetation Health Index (VHI), the
// cropland-only provincial mean (TagCropland=crop), weekly since 1982. One request per region in data/agri.json
// (regions[].noaa = {country ISO3, provinceId, province}); the response names its province, and that name must
// match agri.json or the parser throws "province mismatch" (a FLAG), because province ids are positions in an
// alphabetical list and a re-numbering would silently show another region.
// The file keeps, per region, the weeks of the last three calendar years and the same-week mean of 1982–2025
// (the 44 complete years from the start of the record to the last full year before the page was built).
// VHI runs 0–100 (lower = poorer cropland vegetation health); NOAA labels these products experimental.
// Usage: node scripts/agri/vhi.mjs   (or npm run agri:fetch)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, DATA, ROOT } from './lib.mjs';

export const NORMAL_FROM = 1982, NORMAL_TO = 2025, KEEP_YEARS = 3;
export const vhiUrl = (n, year2) => `https://www.star.nesdis.noaa.gov/smcd/emb/vci/VH/get_TS_admin.php?provinceID=${n.provinceId}&country=${n.country}&adminVHversion=GC_current&yearlyTag=Weekly&type=Mean&TagCropland=crop&year1=${NORMAL_FROM}&year2=${year2}`;
export const LICENCE = 'NOAA STAR Blended Vegetation Health Product (Kogan et al.): work of the US Government, public domain (17 USC 105). NOAA labels these products experimental, not official operational products';
// The server sends Latin-1 bytes (Goiás, Córdoba); compare names without accents, case or punctuation.
const key = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const r2 = (v) => Math.round(v * 100) / 100;

// body (text or Buffer) → {province, weeks: [["YYYY-Www", vhi]], normal: [[week, mean 1982–2025]], last}. Missing
// weeks (-1) are dropped. `expect` = {provinceId, province, country}; throws on any mismatch or changed shape.
export function parseVhi(body, expect = {}, { keepYears = KEEP_YEARS, minWeeks = 52 } = {}) {
  const text = typeof body === 'string' ? body : Buffer.from(body).toString('latin1');
  const head = /Province=\s*(\d+):\s*([^,\r\n<]*),/.exec(text);
  if (!head) throw new Error('no "Province= id: name" header line');
  if (expect.provinceId != null && Number(head[1]) !== expect.provinceId) throw new Error(`province mismatch: response is id ${head[1]}, expected ${expect.provinceId}`);
  if (expect.province != null && key(head[2]) !== key(expect.province)) throw new Error(`province mismatch: response says "${head[2].trim()}", agri.json says "${expect.province}"`);
  if (expect.country != null && !new RegExp(`for ${expect.country}\\b`).test(text.slice(0, 200))) throw new Error(`province mismatch: response is not for country ${expect.country}`);
  if (!/for cropland area only/.test(text)) throw new Error('response is not masked to cropland ("for cropland area only" missing)');
  if (!/year,week,\s*SMN,SMT,VCI,TCI,\s*VHI/.test(text)) throw new Error('column header changed (expected year,week,SMN,SMT,VCI,TCI,VHI)');
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(?:<tt><pre>)?(\d{4}),\s*(\d{1,2}),((?:\s*-?[\d.]+,){5})\s*$/.exec(line.trim());
    if (!m) { if (/^(?:<tt><pre>)?\d{4},/.test(line.trim())) throw new Error(`unreadable data row: ${line.slice(0, 60)}`); continue; }
    const vhi = Number(m[3].split(',')[4]);
    if (!Number.isFinite(vhi)) throw new Error(`VHI is not a number: ${line.slice(0, 60)}`);
    if (vhi === -1) continue; // missing / not yet published
    if (vhi < 0 || vhi > 100) throw new Error(`VHI ${vhi} outside 0–100: ${line.slice(0, 60)}`);
    rows.push({ year: Number(m[1]), week: Number(m[2]), vhi });
  }
  if (!rows.length) throw new Error('no data rows with a VHI value');
  const sums = new Map();
  for (const r of rows) if (r.year >= NORMAL_FROM && r.year <= NORMAL_TO) { const s = sums.get(r.week) ?? { t: 0, n: 0 }; s.t += r.vhi; s.n++; sums.set(r.week, s); }
  const normal = [...sums].sort((a, b) => a[0] - b[0]).map(([w, s]) => [w, r2(s.t / s.n)]);
  if (normal.length < minWeeks) throw new Error(`only ${normal.length} weeks of normal (expected 52 or 53)`);
  const lastYear = rows.at(-1).year;
  const weeks = rows.filter((r) => r.year > lastYear - keepYears).map((r) => [`${r.year}-W${String(r.week).padStart(2, '0')}`, r2(r.vhi)]);
  return { province: head[2].trim(), weeks, normal, last: weeks.at(-1)[0] };
}

// ISO week "YYYY-Www" → the Monday's date (VHI weeks are ISO-like weeks of the year; the label date is nominal)
export function weekStart(w) {
  const [y, n] = [Number(w.slice(0, 4)), Number(w.slice(6))];
  const jan4 = new Date(Date.UTC(y, 0, 4)), mon = new Date(jan4 - ((jan4.getUTCDay() + 6) % 7) * 864e5);
  return new Date(+mon + (n - 1) * 7 * 864e5).toISOString().slice(0, 10);
}

export function loadRegions(file = path.join(ROOT, 'data/agri.json')) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).regions.map((r) => ({ id: r.id, name: r.name, ...r.noaa }));
}

export function parseVhiAll(bodies, regions, opts) {
  const out = {};
  regions.forEach((r, i) => {
    try { out[r.id] = parseVhi(bodies[i], r, opts); } catch (e) { throw new Error(`${r.id}: ${e.message}`); }
  });
  return { normalYears: `${NORMAL_FROM}-${NORMAL_TO}`, regions: out };
}

export function run() {
  const regions = loadRegions(), year2 = new Date().getUTCFullYear();
  return fetchOrFlag({
    id: 'vhi',
    url: regions.map((r) => vhiUrl(r, year2)),
    binary: true,
    licence: LICENCE,
    out: path.join(DATA, 'vhi.json'),
    minRows: regions.length,
    count: (d) => Object.keys(d.regions).length,
    parse: (bodies) => parseVhiAll(bodies, regions),
    asOf: (d) => weekStart(Object.values(d.regions).map((r) => r.last).sort().at(-1)),
    timeoutMs: 120_000,
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
