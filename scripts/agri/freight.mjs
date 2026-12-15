// USDA AMS Grain Transportation Report, monthly ocean grain rates US Gulf → Japan and PNW → Japan (US$/t)
// → data/agri/freight.json. Source: dataset ehs5-yac3 on agtransport.usda.gov (keyless Socrata), data by
// O'Neil Commodity Consulting / World Perspectives, republished by USDA AMS. The latest weekly fixtures table
// (GTR Table 20, a PDF) is hand-entered in gtr-fixtures.json and carried into the output.
// Usage: node scripts/agri/freight.mjs   (or npm run agri:fetch)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchOrFlag, DATA } from './lib.mjs';

export const URL_OCEAN = 'https://agtransport.usda.gov/resource/ehs5-yac3.json?$order=date&$limit=5000';
const FROM = '2015-01';
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'gtr-fixtures.json');
const LICENCE = 'USDA AMS Grain Transportation Report (US federal work, public domain). The monthly rates are third-party data by O\'Neil Commodity Consulting / World Perspectives, Inc.; the weekly fixtures are by Maritime Research, Inc.; both republished by USDA AMS.';

// Socrata rows [{date: "2026-11-01T00:00:00.000", gulf_to_japan: "72.83", pnw_to_japan: "39.75", …}]
// → {gulf_japan: [["YYYY-MM", n], …], pnw_japan: […]} ascending. Throws on a changed shape (a FLAG).
export function parseGtrOcean(json, { from = '0000-00' } = {}) {
  if (!Array.isArray(json)) throw new Error('expected a JSON array of rows');
  const out = { gulf_japan: [], pnw_japan: [] };
  const col = { gulf_japan: 'gulf_to_japan', pnw_japan: 'pnw_to_japan' };
  for (const r of [...json].sort((a, b) => String(a.date).localeCompare(String(b.date)))) {
    const m = /^(\d{4}-\d{2})-\d{2}T/.exec(r.date ?? '');
    if (!m) throw new Error(`row without a date: ${JSON.stringify(r).slice(0, 80)}`);
    if (m[1] < from) continue;
    for (const [k, c] of Object.entries(col)) {
      if (!(c in r)) throw new Error(`column "${c}" missing (columns: ${Object.keys(r).join(', ')})`);
      const v = Number(r[c]);
      if (r[c] === '' || r[c] == null) continue;
      if (!Number.isFinite(v) || v <= 0) throw new Error(`${c} ${m[1]}: "${r[c]}" is not a positive number`);
      out[k].push([m[1], v]);
    }
  }
  for (const [k, pts] of Object.entries(out)) if (!pts.length) throw new Error(`${col[k]}: no values from ${from}`);
  return out;
}

export function readFixtures(file = FIXTURES) {
  const f = JSON.parse(fs.readFileSync(file, 'utf8'));
  return {
    date: f.weekEnding, issue: f.issue, pdf: f.pdf, table: f.table, source: `${f.rateSource}: ${f.pdf}`,
    rows: f.rows.map((r) => ({ route: `${r.from} → ${r.to}`, ...r })),
  };
}

// The newest monthly value across both routes, as the first day of its month ("2026-11-01": the date the source
// gives that month's row). The page's "as of" names the data's own latest period, never the fetch date.
export function freightAsOf(d) {
  return `${Object.values(d.monthly).map((pts) => pts.at(-1)[0]).sort().at(-1)}-01`;
}

export function run() {
  return fetchOrFlag({
    id: 'usda-gtr-ocean',
    url: URL_OCEAN,
    licence: LICENCE,
    out: path.join(DATA, 'freight.json'),
    minRows: 100, // ~143 months since 2015 x 2 routes
    asOf: freightAsOf,
    count: (d) => d.monthly.gulf_japan.length + d.monthly.pnw_japan.length,
    parse: (text) => ({ monthly: parseGtrOcean(JSON.parse(text), { from: FROM }), fixtures: readFixtures() }),
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
