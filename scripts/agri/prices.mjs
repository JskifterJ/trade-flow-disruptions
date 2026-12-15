// World Bank Commodity Markets "Pink Sheet", monthly prices → data/agri/prices.json: grains, oilseeds,
// fertiliser (nominal US$/mt) and energy (Brent $/bbl, natural gas $/mmbtu) since 2000-01. Source: CMO-Historical-Data-Monthly.xlsx (sheet "Monthly Prices"),
// whose URL changes every month, so it is scraped from the commodity-markets page. CC BY 4.0 (World Bank).
// The xlsx is read with lib.mjs (zip + XML), no dependency. Quoted vendor prices (Bloomberg, S&P Global, Green
// Markets, USDA) are not republished: only the Bank's own monthly averages.
// Usage: node scripts/agri/prices.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, readXlsx, DATA } from './lib.mjs';

export const PAGE_URL = 'https://www.worldbank.org/en/research/commodity-markets';
const SHEET = 'Monthly Prices';
const FROM = '2000-01';
const LICENCE = 'CC BY 4.0 (World Bank, Commodity Markets / Pink Sheet)';

const SOY_BREAK = { month: '2025-01', text: 'From Jan 2025 the World Bank prices US soybeans, soybean oil and meal on a different basis (soybeans: US Gulf FOB, before: Rotterdam CIF; oil: US crude degummed FOB Gulf; meal: US 48% FOB Rotterdam). Compare across the break with care.' };
export const SERIES = {
  maize: { header: 'Maize', label: 'Maize', spec: 'US No.2 yellow, FOB Gulf', group: 'grains' },
  wheat_srw: { header: 'Wheat, US SRW', label: 'Wheat, US soft red winter', spec: 'US SRW, Gulf export', group: 'grains' },
  wheat_hrw: { header: 'Wheat, US HRW', label: 'Wheat, US hard red winter', spec: 'US No.2 HRW, Gulf export', group: 'grains' },
  soybeans: { header: 'Soybeans', label: 'Soybeans', spec: 'US, FOB Gulf (from Jan 2025)', group: 'oilseeds', break: SOY_BREAK },
  soy_oil: { header: 'Soybean oil', label: 'Soybean oil', spec: 'US crude degummed, FOB Gulf (from Jan 2025)', group: 'oilseeds', break: SOY_BREAK },
  soy_meal: { header: 'Soybean meal', label: 'Soybean meal', spec: 'US 48%, FOB Rotterdam (from Jan 2025)', group: 'oilseeds', break: SOY_BREAK },
  urea: { header: 'Urea', label: 'Urea', spec: 'prill, spot FOB Middle East (from Mar 2022)', group: 'fertiliser',
    break: { month: '2022-03', text: 'From Mar 2022 the urea price is FOB Middle East; before that it was FOB Black Sea. The 2026 Hormuz closure hits exactly this Middle East quote.' } },
  dap: { header: 'DAP', label: 'DAP', spec: 'spot FOB US Gulf', group: 'fertiliser' },
  kcl: { header: 'Potassium chloride', label: 'Potassium chloride (potash)', spec: 'granular, CFR Brazil (from Jan 2020)', group: 'fertiliser',
    break: { month: '2020-01', text: 'From Jan 2020 the potassium chloride price is CFR Brazil (granular); before that it was FOB Vancouver.' } },
  // Energy: the sheet's own units, kept per series (the chain page shows them as inputs to fertiliser and freight cost).
  brent: { header: 'Crude oil, Brent', label: 'Crude oil, Brent', spec: 'dated Brent', group: 'energy', unit: '$/bbl' },
  // The Bank's "Description" sheet: Netherlands TTF from April 2015; April 2010 to March 2015 an average import
  // border price with a spot component, including the UK; June 2000 to March 2010 excluding the UK.
  ng_europe: { header: 'Natural gas, Europe', label: 'Natural gas, Europe', spec: 'Europe, Netherlands TTF (from Apr 2015), monthly average', group: 'energy', unit: '$/mmbtu',
    break: { month: '2015-04', text: 'From Apr 2015 the World Bank\'s Europe gas price is the Netherlands TTF hub price; Apr 2010 to Mar 2015 it was an average import border price with a spot component, including the UK; Jun 2000 to Mar 2010 the price excluded the UK (World Bank Pink Sheet, Description sheet). Compare across the breaks with care.' } },
  ng_us: { header: 'Natural gas, US', label: 'Natural gas, US', spec: 'US (Henry Hub), monthly average', group: 'energy', unit: '$/mmbtu' },
};

// First monthly xlsx link on the commodity-markets page. The link changes every month (hash and slug).
export function findPinkSheetUrl(html, base = PAGE_URL) {
  const m = /href="([^"]*CMO-Historical-Data-Monthly\.xlsx)"/i.exec(html);
  if (!m) throw new Error('no Pink Sheet monthly xlsx link on the commodity-markets page (page changed?)');
  return new URL(m[1], base).href;
}

const MONTHS = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
const norm = (h) => String(h ?? '').replace(/[\s*]+$/, '').trim();

// rows: the "Monthly Prices" sheet as arrays. wanted: {id: columnHeader | {header, label?, group?, spec?, break?}}.
// → {updated?, latest, series: {id: {…meta, unit, points: [["YYYY-MM", value], …]}}}
// A series' unit defaults to US$/mt; `unit: '$/bbl'` (energy) expects that unit in the sheet's unit row. Throws if a
// header is missing or a unit differs from the expected one (a changed sheet is a FLAG). ".." / "…" / blank = skipped.
export function parsePinkSheet(rows, wanted, { from = '0000-00' } = {}) {
  const spec = Object.fromEntries(Object.entries(wanted).map(([id, w]) => [id, typeof w === 'string' ? { header: w } : w]));
  const headRow = rows.findIndex((r) => Object.values(spec).every((s) => r.some((c) => norm(c) === s.header)));
  if (headRow < 0) {
    const missing = Object.values(spec).filter((s) => !rows.some((r) => r.some((c) => norm(c) === s.header))).map((s) => s.header);
    throw new Error(`column header ${missing.map((h) => `"${h}"`).join(', ') || '(all together in one row)'} not found in the sheet`);
  }
  const col = Object.fromEntries(Object.entries(spec).map(([id, s]) => [id, rows[headRow].findIndex((c) => norm(c) === s.header)]));
  const units = rows[headRow + 1] ?? [];
  for (const [id, s] of Object.entries(spec)) {
    const want = s.unit ?? '$/mt';
    if (String(units[col[id]] ?? '').replace(/\s+/g, '') !== `(${want})`) throw new Error(`${s.header}: unit "${units[col[id]]}", expected (${want})`);
  }
  const out = {};
  for (const [id, { header, break: brk, unit, ...meta }] of Object.entries(spec)) out[id] = { ...meta, unit: unit ?? 'US$/mt', ...(brk ? { break: brk } : {}), points: [] };
  let latest = null;
  for (const r of rows.slice(headRow + 2)) {
    const d = /^(\d{4})M(\d{2})$/.exec(String(r[0] ?? ''));
    if (!d) continue;
    const month = `${d[1]}-${d[2]}`;
    if (month < from) continue;
    for (const id of Object.keys(spec)) {
      const v = r[col[id]];
      if (typeof v === 'number' && Number.isFinite(v)) { out[id].points.push([month, v]); if (!latest || month > latest) latest = month; }
    }
  }
  if (!latest) throw new Error('no monthly rows (YYYYMmm) with values below the header');
  for (const [id, s] of Object.entries(out)) if (!s.points.length) throw new Error(`${spec[id].header}: no values from ${from}`);
  const upd = rows.slice(0, headRow).flat().map((c) => /Updated on (\w+) (\d{1,2}), (\d{4})/.exec(String(c ?? ''))).find(Boolean);
  const updated = upd && MONTHS[upd[1]] ? `${upd[3]}-${String(MONTHS[upd[1]]).padStart(2, '0')}-${upd[2].padStart(2, '0')}` : undefined;
  return { ...(updated ? { updated } : {}), latest, series: out };
}

const countPoints = (d) => Object.values(d.series).reduce((n, s) => n + s.points.length, 0);

export function run() {
  return fetchOrFlag({
    id: 'worldbank-pinksheet',
    url: async () => {
      const res = await fetch(PAGE_URL, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${PAGE_URL}`);
      return findPinkSheetUrl(await res.text(), PAGE_URL);
    },
    licence: LICENCE,
    binary: true,
    out: path.join(DATA, 'prices.json'),
    minRows: 2000, // 12 series x ~320 months since 2000
    count: countPoints,
    asOf: (d) => d.updated,
    parse: (xlsx) => parsePinkSheet(readXlsx(xlsx, SHEET), SERIES, { from: FROM }),
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
