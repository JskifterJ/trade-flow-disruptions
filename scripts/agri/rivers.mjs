// River gauges for the agri page → data/agri/rivers.json:
//   stlouis_stage  Mississippi at St. Louis, gage height (ft), USGS 07010000, parameter 00065
//   memphis_flow   Mississippi at Memphis, discharge (ft³/s), USGS 07032000, parameter 00060 (USGS publishes no
//                  stage series at Memphis, only discharge)
//   rosario_level  Paraná at Rosario, gauge height (m), INA Argentina alerta series 34
// One request per gauge for the whole range (USGS daily-values service, INA observaciones). The file keeps the
// daily series for the last data year and the one before, plus a per-calendar-day p10/p50/p90 band computed from
// all years since 1990 except the last data year (the year drawn against the band).
// Usage: node scripts/agri/rivers.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, DATA } from './lib.mjs';

export const FROM = '1990-01-01';
const USGS = (site, param, to) => `https://waterservices.usgs.gov/nwis/dv/?format=json&sites=${site}&parameterCd=${param}&startDT=${FROM}&endDT=${to}`;
const INA = (to) => `https://alerta.ina.gob.ar/a5/obs/puntual/series/34/observaciones?timestart=${FROM}&timeend=${to}`;
const USGS_LICENCE = 'US Geological Survey, National Water Information System: US government data, public domain; recent values are provisional and subject to revision';
const INA_LICENCE = 'INA Argentina publishes no licence or terms statement for these data (checked 2026-12-09); shown as cited government data';
export const GAUGES = [
  { id: 'stlouis_stage', name: 'Mississippi River at St. Louis, MO (gage height)', unit: 'ft', site: '07010000', param: '00065', licence: USGS_LICENCE, page: 'https://waterdata.usgs.gov/monitoring-location/07010000/' },
  { id: 'memphis_flow', name: 'Mississippi River at Memphis, TN (discharge)', unit: 'ft3/s', site: '07032000', param: '00060', licence: USGS_LICENCE, page: 'https://waterdata.usgs.gov/monitoring-location/07032000/' },
  { id: 'rosario_level', name: 'Paraná River at Rosario, Argentina (gauge height)', unit: 'm', ina: 34, licence: INA_LICENCE, page: 'https://alerta.ina.gob.ar/' },
];

// USGS dv JSON → [["YYYY-MM-DD", n], …] ascending. Throws on a changed shape (a FLAG).
export function parseUsgs(text, { site, param, unit }) {
  const ts = JSON.parse(text)?.value?.timeSeries;
  if (!Array.isArray(ts) || ts.length !== 1) throw new Error(`expected one time series for site ${site}, got ${Array.isArray(ts) ? ts.length : 'none'}`);
  const t = ts[0];
  if (t.sourceInfo?.siteCode?.[0]?.value !== site) throw new Error(`site code is ${t.sourceInfo?.siteCode?.[0]?.value}, expected ${site}`);
  if (t.variable?.variableCode?.[0]?.value !== param) throw new Error(`parameter is ${t.variable?.variableCode?.[0]?.value}, expected ${param}`);
  if (t.variable?.unit?.unitCode !== unit) throw new Error(`unit is ${t.variable?.unit?.unitCode}, expected ${unit}`);
  const noData = Number(t.variable.noDataValue), rows = t.values?.[0]?.value;
  if (t.values?.length !== 1 || !Array.isArray(rows)) throw new Error('expected a single list of daily values');
  const out = [];
  for (const r of rows) {
    const day = /^(\d{4}-\d{2}-\d{2})T/.exec(r.dateTime ?? '')?.[1];
    if (!day) throw new Error(`row without a date: ${JSON.stringify(r).slice(0, 80)}`);
    if (r.value === '' || r.value == null) continue; // ice-affected or missing day
    const v = Number(r.value);
    if (!Number.isFinite(v)) throw new Error(`${day}: "${r.value}" is not a number`);
    if (v === noData) continue;
    if (out.length && out.at(-1)[0] >= day) throw new Error(`dates not ascending at ${day}`);
    out.push([day, v]);
  }
  return out;
}

// INA observaciones JSON → daily means by Argentine calendar date (UTC-3, no daylight saving).
export function parseIna(text, { series = 34 } = {}) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error('expected a JSON array of observations');
  const days = new Map();
  for (const r of rows) {
    if (r.series_id !== series) throw new Error(`series_id is ${r.series_id}, expected ${series}`);
    const t = Date.parse(r.timestart);
    if (Number.isNaN(t)) throw new Error(`observation without a time: ${JSON.stringify(r).slice(0, 80)}`);
    if (typeof r.valor !== 'number' || !Number.isFinite(r.valor)) { if (r.valor == null) continue; throw new Error(`valor "${r.valor}" is not a number`); }
    const day = new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
    const d = days.get(day) ?? { sum: 0, n: 0 };
    d.sum += r.valor; d.n++; days.set(day, d);
  }
  return [...days].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([day, d]) => [day, Math.round((d.sum / d.n) * 1000) / 1000]);
}

// Non-leap day of year: Feb 29 is folded into 59 (with Feb 28), so Mar 1 is 60 in every year.
const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
export function doyOf(date) {
  const m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  return m === 2 && d === 29 ? 59 : CUM[m - 1] + d;
}
const quantile = (sorted, p) => { // linear interpolation between ranks (type 7)
  const i = (sorted.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
};
const r3 = (v) => Math.round(v * 1000) / 1000;

// series [["YYYY-MM-DD", n], …] → [[doy, p10, p50, p90], …] for the years from `from` up to the present except
// `exclude`. A day of year with fewer than minYears values is left out.
export function dayOfYearBand(series, { from = 1990, exclude = null, minYears = 3 } = {}) {
  const byDoy = new Map();
  for (const [date, v] of series) {
    const y = Number(date.slice(0, 4));
    if (y < from || y === exclude) continue;
    const k = doyOf(date);
    if (!byDoy.has(k)) byDoy.set(k, []);
    byDoy.get(k).push(v);
  }
  return [...byDoy].filter(([, vs]) => vs.length >= minYears).sort((a, b) => a[0] - b[0])
    .map(([k, vs]) => { const s = vs.sort((a, b) => a - b); return [k, r3(quantile(s, 0.1)), r3(quantile(s, 0.5)), r3(quantile(s, 0.9))]; });
}

// A truncated response (a dropped 'startDT', a short page) would otherwise yield a thin, misleading band: fewer
// than this many band years is a FLAG. Chosen from the current record lengths (36, 17 and 36 years; Memphis flow
// starts in 2008), so 15 passes today's data and fails any response cut to a few years.
export const MIN_BAND_YEARS = 15;

export function buildGauge(g, full, { minYears = MIN_BAND_YEARS } = {}) {
  if (!full.length) throw new Error(`${g.id}: no values`);
  const last = full.at(-1)[0], year = Number(last.slice(0, 4));
  const years = new Set(full.filter((p) => Number(p[0].slice(0, 4)) !== year).map((p) => p[0].slice(0, 4)));
  if (years.size < minYears) throw new Error(`${g.id}: only ${years.size} band years of data, expected at least ${minYears} (truncated response?)`);
  return {
    name: g.name, unit: g.unit, last, year, source: g.page, licence: g.licence,
    bandFrom: Number(full[0][0].slice(0, 4)), bandYears: years.size,
    series: full.filter((p) => Number(p[0].slice(0, 4)) >= year - 1),
    band: dayOfYearBand(full, { from: 1990, exclude: year }),
  };
}

export function parseRivers(bodies) {
  const gauges = {};
  GAUGES.forEach((g, i) => { gauges[g.id] = buildGauge(g, g.ina ? parseIna(bodies[i], { series: g.ina }) : parseUsgs(bodies[i], g)); });
  return { gauges };
}

export function run() {
  return fetchOrFlag({
    id: 'rivers',
    url: () => { const to = new Date().toISOString().slice(0, 10); return GAUGES.map((g) => (g.ina ? INA(to) : USGS(g.site, g.param, to))); },
    licence: `${USGS_LICENCE}. ${INA_LICENCE}.`,
    out: path.join(DATA, 'rivers.json'),
    minRows: 3,
    count: (d) => Object.keys(d.gauges).length,
    parse: parseRivers,
    asOf: (d) => Object.values(d.gauges).map((g) => g.last).sort().at(-1),
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
