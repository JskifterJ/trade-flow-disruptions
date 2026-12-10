// IMF PortWatch daily chokepoint transits → weekly mean dry-bulk transits per day, 2023-01 → latest
// → data/agri/chokepoints.json. Source: Daily_Chokepoints_Data ArcGIS layer (keyless). Terms: attribution to
// the IMF, non-commercial, no bulk download by automated technology: so one small query per chokepoint with
// only the four fields used, and a weekly aggregate is what gets committed (a disclosed transformation).
// Usage: node scripts/agri/portwatch.mjs   (or npm run agri:fetch)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, appendFlag, DATA } from './lib.mjs';

const LAYER = 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query';
export const FROM = '2023-01-02'; // a Monday: the first week is whole
const LICENCE = 'IMF PortWatch (International Monetary Fund and Oxford University). Source: International Monetary Fund, PortWatch, Daily Chokepoints Data, https://portwatch.imf.org/ . Used non-commercially with attribution under https://www.imf.org/en/About/copyright-and-terms ; weekly means computed here from the daily series (a material transformation).';

// page chokepoint id → PortWatch id and the name the layer must give it (a shifted id is a FLAG, not a guess)
export const CHOKEPOINTS = [
  { id: 'suez', portid: 'chokepoint1', name: 'Suez Canal' },
  { id: 'panama', portid: 'chokepoint2', name: 'Panama Canal' },
  { id: 'turkish', portid: 'chokepoint3', name: 'Bosporus Strait' },
  { id: 'redsea', portid: 'chokepoint4', name: 'Bab el-Mandeb Strait' },
  { id: 'malacca', portid: 'chokepoint5', name: 'Malacca Strait' },
  { id: 'hormuz', portid: 'chokepoint6', name: 'Strait of Hormuz' },
  { id: 'cape', portid: 'chokepoint7', name: 'Cape of Good Hope' },
  { id: 'gibraltar', portid: 'chokepoint8', name: 'Gibraltar Strait' },
  { id: 'kerch', portid: 'chokepoint28', name: 'Kerch Strait' },
];
export const urlFor = (c) => `${LAYER}?${new URLSearchParams({
  where: `portid='${c.portid}' AND date>=DATE '${FROM}'`, outFields: 'date,portid,portname,n_dry_bulk',
  orderByFields: 'date', returnGeometry: 'false', f: 'json',
})}`;

const monday = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
// daily [YYYY-MM-DD, n][] → [[weekStartMonday, mean per day], …] ascending. A week with fewer than 7 days
// (the open last week, or a gap) gets a third element `true` (partial). Means are rounded to 2 decimals.
export function toWeekly(daily) {
  const weeks = new Map();
  for (const [d, n] of daily) {
    const k = monday(d), w = weeks.get(k) ?? { sum: 0, n: 0 };
    w.sum += n; w.n++; weeks.set(k, w);
  }
  return [...weeks].sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, w]) => [k, Math.round((w.sum / w.n) * 100) / 100, ...(w.n < 7 ? [true] : [])]);
}

// One JSON body per CHOKEPOINTS entry (same order). Throws on a changed shape or a renamed id; a chokepoint
// with no rows is returned in `missing` (the caller FLAGs it) and left out.
export function parsePortwatch(bodies) {
  if (bodies.length !== CHOKEPOINTS.length) throw new Error(`expected one body per chokepoint (${CHOKEPOINTS.length}), got ${bodies.length}`);
  const out = { from: FROM, latestDay: '', chokepoints: {}, missing: [] };
  CHOKEPOINTS.forEach((c, i) => {
    const j = JSON.parse(bodies[i]);
    if (j.error) throw new Error(`${c.id}: layer returned error ${j.error.code}: ${j.error.message}`);
    // a capped response (maxRecordCount) drops the newest days when ordered by date: never accept it as complete
    if (j.exceededTransferLimit) throw new Error(`${c.id}: response truncated (exceededTransferLimit): the newest days would be missing`);
    if (!Array.isArray(j.features)) throw new Error(`${c.id}: no "features" array`);
    if (!j.features.length) { out.missing.push(c.id); return; }
    const daily = j.features.map((f) => {
      const a = f.attributes ?? {};
      if (a.portid !== c.portid || a.portname !== c.name) throw new Error(`${c.id}: expected ${c.portid} "${c.name}", got ${a.portid} "${a.portname}"`);
      if (!/^\d{4}-\d\d-\d\d$/.test(a.date ?? '')) throw new Error(`${c.id}: bad date ${JSON.stringify(a.date)}`);
      if (!Number.isInteger(a.n_dry_bulk) || a.n_dry_bulk < 0) throw new Error(`${c.id} ${a.date}: n_dry_bulk ${JSON.stringify(a.n_dry_bulk)} is not a count (field renamed?)`);
      return [a.date, a.n_dry_bulk];
    });
    const last = daily.reduce((m, [d]) => (d > m ? d : m), '');
    if (last > out.latestDay) out.latestDay = last;
    out.chokepoints[c.id] = { portid: c.portid, name: c.name, weekly: toWeekly(daily) };
  });
  return out;
}

export async function run() {
  const res = await fetchOrFlag({
    id: 'imf-portwatch-chokepoints',
    url: CHOKEPOINTS.map(urlFor),
    licence: LICENCE,
    out: path.join(DATA, 'chokepoints.json'),
    minRows: 150, // ~190 weeks since 2023 for one chokepoint
    count: (d) => Object.values(d.chokepoints).reduce((s, c) => s + c.weekly.length, 0),
    parse: parsePortwatch,
    asOf: (d) => d.latestDay,
  });
  if (res.status === 'ok') {
    const { missing } = JSON.parse(fs.readFileSync(path.join(DATA, 'chokepoints.json'), 'utf8'));
    for (const id of missing) { appendFlag(`imf-portwatch-chokepoints:${id}`, `PortWatch layer has no rows for ${id} (${CHOKEPOINTS.find((c) => c.id === id).portid}); skipped, no alternative id guessed`); process.exitCode = 1; }
  }
  return res;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
