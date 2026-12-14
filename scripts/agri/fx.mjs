// BRL per USD, monthly mean of the Federal Reserve H.10 daily noon buying rates (FRED series DEXBZUS)
// → data/agri/fx.json. Drives the "exchange rate" reading in the price-drivers diagram. Holidays are
// blank (or ".") in the source and skipped; a month with no valid day is omitted, never filled.
// Public domain (Board of Governors of the Federal Reserve System, H.10, via FRED).
// Usage: node scripts/agri/fx.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, DATA } from './lib.mjs';

export const URL_FX = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXBZUS';
const LICENCE = 'Public domain (Board of Governors of the Federal Reserve System, H.10, via FRED)';

// → { latestDay, series: { brlPerUsd: { label, unit, basis, points: [["YYYY-MM", mean 4 dp]] } } } (no source / licence /
// asOf: fetchOrFlag adds those). Throws on a changed header or a non-numeric value.
export function parseFredCsv(text, { from = '2015-01' } = {}) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim() !== '');
  const head = (lines.shift() ?? '').split(',').map((s) => s.trim());
  if (head.length !== 2 || !['observation_date', 'DATE'].includes(head[0]) || head[1] !== 'DEXBZUS') {
    throw new Error(`unexpected CSV header "${head.join(',')}", expected observation_date,DEXBZUS (source shape changed?)`);
  }
  const sums = new Map();
  let latestDay = null;
  for (const line of lines) {
    const [date, raw = ''] = line.split(',').map((s) => s.trim());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`DEXBZUS row with date "${date}" (source shape changed?)`);
    if (raw === '' || raw === '.') continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) throw new Error(`DEXBZUS value "${raw}" on ${date} is not a positive number`);
    const m = date.slice(0, 7);
    if (m < from) continue;
    if (!latestDay || date > latestDay) latestDay = date;
    const s = sums.get(m) ?? { t: 0, n: 0 };
    s.t += v; s.n += 1; sums.set(m, s);
  }
  const points = [...sums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([m, s]) => [m, Math.round((s.t / s.n) * 1e4) / 1e4]);
  return { latestDay, series: { brlPerUsd: { label: 'Brazilian real per US dollar', unit: 'BRL per USD', basis: 'monthly mean of daily noon buying rates', points } } };
}

export function run() {
  return fetchOrFlag({
    id: 'fred-dexbzus',
    url: URL_FX,
    licence: LICENCE,
    out: path.join(DATA, 'fx.json'),
    minRows: 100, // 2015-01 onwards is 140+ months
    count: (d) => d.series.brlPerUsd.points.length,
    asOf: (d) => d.latestDay, // newest day with a published rate
    parse: (text) => parseFredCsv(text),
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
