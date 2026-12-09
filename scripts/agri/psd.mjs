// USDA FAS PSD (Production, Supply and Distribution) → data/agri/psd.json: top exporters and importers
// of soybeans, corn and wheat by marketing year, in Mt. Source: the two bulk CSV zips on apps.fas.usda.gov
// (no key, CC BY 4.0). Uses the local-marketing-year attributes "Exports" and "Imports" (EU = extra-EU trade
// only); the world figure is the sum of all country rows, EU counted once.
// Usage: node scripts/agri/psd.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fetchOrFlag, readZipEntry, csvLine, DATA } from './lib.mjs';

export const CROPS = {
  soy: { code: '2222000', label: 'Soybeans' },
  corn: { code: '0440000', label: 'Corn' },
  wheat: { code: '0410000', label: 'Wheat' },
};
const URLS = ['psd_oilseeds_csv.zip', 'psd_grains_pulses_csv.zip'].map((f) => `https://apps.fas.usda.gov/psdonline/downloads/${f}`);
const NEED = ['Commodity_Code', 'Country_Name', 'Market_Year', 'Calendar_Year', 'Month', 'Attribute_Description', 'Unit_Description', 'Value'];
const TOP = 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

// csvText may be several PSD files joined (a repeated header line is skipped).
export function parsePsd(csvText, { crops = CROPS, years }) {
  const labels = years.map((y) => `${y}/${String(y + 1).slice(2)}`);
  const byCode = new Map(Object.entries(crops).map(([k, c]) => [c.code, k]));
  const kt = {}; // crop → attr → country → year → kt
  let ix = null, release = '';
  for (const line of csvText.split(/\r?\n/)) {
    if (!line) continue;
    if (line.startsWith('Commodity_Code,')) {
      const head = csvLine(line);
      ix = Object.fromEntries(NEED.map((c) => [c, head.indexOf(c)]));
      const missing = NEED.filter((c) => ix[c] < 0);
      if (missing.length) throw new Error(`PSD header changed, missing ${missing.join(', ')}`);
      continue;
    }
    if (!ix) throw new Error('PSD CSV has no header line');
    const r = csvLine(line);
    const crop = byCode.get(r[ix.Commodity_Code]);
    const attr = r[ix.Attribute_Description];
    const yi = years.indexOf(Number(r[ix.Market_Year]));
    if (!crop || yi < 0 || (attr !== 'Exports' && attr !== 'Imports')) continue;
    if (r[ix.Unit_Description] !== '(1000 MT)') throw new Error(`PSD unit "${r[ix.Unit_Description]}" for ${crop} ${attr}, expected (1000 MT)`);
    const v = Number(r[ix.Value]);
    if (!Number.isFinite(v)) throw new Error(`PSD value "${r[ix.Value]}" is not a number`);
    ((kt[crop] ??= {})[attr] ??= {})[r[ix.Country_Name]] ??= {};
    kt[crop][attr][r[ix.Country_Name]][labels[yi]] = v;
    release = [release, `${r[ix.Calendar_Year]}-${r[ix.Month]}`].sort().at(-1);
  }
  const out = { years: labels, release, crops: {} };
  const last = labels.at(-1);
  for (const key of Object.keys(crops)) {
    const t = kt[key];
    if (!t?.Exports || !t?.Imports) throw new Error(`PSD has no ${key} export/import rows for ${years.join(', ')}`);
    const rank = (attr) => {
      const rows = Object.entries(t[attr]).map(([name, y]) => ({ name, y }));
      const top = new Set(labels.flatMap((l) => rows.filter((x) => x.y[l] > 0).sort((a, b) => b.y[l] - a.y[l]).slice(0, TOP)));
      return [...top].sort((a, b) => (b.y[last] ?? 0) - (a.y[last] ?? 0))
        .map((x) => ({ name: x.name, mt: Object.fromEntries(labels.map((l) => [l, r3((x.y[l] ?? 0) / 1000)])) }));
    };
    const world = (attr) => Object.fromEntries(labels.map((l) => [l, r3(Object.values(t[attr]).reduce((s, y) => s + (y[l] ?? 0), 0) / 1000)]));
    if (!(world('Exports')[last] > 0)) throw new Error(`PSD ${key}: no exports for ${last}`);
    out.crops[key] = { exporters: rank('Exports'), importers: rank('Imports'), world: { exports: world('Exports'), imports: world('Imports') } };
  }
  return out;
}

export function run() {
  return fetchOrFlag({
    id: 'psd',
    url: URLS,
    licence: 'CC BY 4.0 (USDA FAS, PSD Online; data.gov catalog record "Production, Supply, and Distribution Database")',
    binary: true,
    out: path.join(DATA, 'psd.json'),
    minRows: 3 * 2 * 8,
    count: (d) => Object.values(d.crops).reduce((n, c) => n + c.exporters.length + c.importers.length, 0),
    parse: ([oil, grain]) => parsePsd(`${readZipEntry(oil, 'psd_oilseeds.csv')}\n${readZipEntry(grain, 'psd_grains_pulses.csv')}`, { crops: CROPS, years: [2024, 2025] }),
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
