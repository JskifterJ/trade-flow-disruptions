// US Drought Monitor for the Corn Belt states → data/agri/usdm.json: the share of each state's area in drought
// (D1 "moderate" or worse, the cumulative D1–D4 figure the API returns as d1 for statisticsType=1), weekly, for
// the current and the two previous calendar years. States are asked for by numeric FIPS code (the API returns
// nothing for aoi=IA); one request per state.
// Usage: node scripts/agri/usdm.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, csvLine, DATA } from './lib.mjs';

export const STATES = [
  { fips: '19', abbr: 'IA' }, { fips: '17', abbr: 'IL' }, { fips: '31', abbr: 'NE' },
  { fips: '27', abbr: 'MN' }, { fips: '18', abbr: 'IN' }, { fips: '20', abbr: 'KS' },
];
export const KEEP_YEARS = 3;
export const LICENCE = 'Authorised for third-party commercial and non-commercial use with the credit: The U.S. Drought Monitor is jointly produced by the National Drought Mitigation Center at the University of Nebraska-Lincoln, the U.S. Department of Agriculture, the National Oceanic and Atmospheric Administration and NASA. Data courtesy of NDMC, via https://droughtmonitor.unl.edu (wording from https://droughtmonitor.unl.edu/About/Permission.aspx, checked 2026-12-10)';
const usdFmt = (d) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()}`; // M/D/YYYY, as the API wants it
export const usdmUrl = (fips, today = new Date()) =>
  `https://usdmdataservices.unl.edu/api/StateStatistics/GetDroughtSeverityStatisticsByAreaPercent?aoi=${fips}&startdate=${usdFmt(new Date(Date.UTC(today.getUTCFullYear() - (KEEP_YEARS - 1), 0, 1)))}&enddate=${usdFmt(today)}&statisticsType=1`;

// One state's CSV (the API's default, with no Accept header) → [["YYYY-MM-DD", % of the state in D1–D4], …]
// ascending. Throws on a changed shape (a FLAG).
const COLS = ['MapDate', 'StateAbbreviation', 'None', 'D0', 'D1', 'D2', 'D3', 'D4', 'ValidStart', 'ValidEnd', 'StatisticFormatID'];
export function parseUsdm(text, { abbr }) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error(`no rows for ${abbr} (a state abbreviation instead of a FIPS code returns an empty list)`);
  if (csvLine(lines[0]).join(',') !== COLS.join(',')) throw new Error(`columns changed: ${lines[0].slice(0, 100)}`);
  const out = [];
  for (const line of lines.slice(1)) {
    const f = csvLine(line);
    if (f.length !== COLS.length) throw new Error(`row has ${f.length} fields, expected ${COLS.length}: ${line.slice(0, 80)}`);
    const day = /^(\d{4})(\d{2})(\d{2})$/.exec(f[0]);
    if (!day) throw new Error(`MapDate "${f[0]}" is not YYYYMMDD`);
    const date = `${day[1]}-${day[2]}-${day[3]}`;
    if (f[1] !== abbr) throw new Error(`state is ${f[1]}, expected ${abbr}`);
    if (f[10] !== '1') throw new Error(`StatisticFormatID is ${f[10]}, expected 1 (cumulative)`);
    const [none, d0, d1, d2, d3, d4] = f.slice(2, 8).map(Number);
    if (![none, d0, d1, d2, d3, d4].every(Number.isFinite)) throw new Error(`${date}: a category is not a number`);
    if (d1 < 0 || d1 > 100 || d1 > d0 + 1e-9) throw new Error(`${date}: D1 ${d1} is not a cumulative share (D0 ${d0})`);
    out.push([date, d1]);
  }
  out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  for (let i = 1; i < out.length; i++) if (out[i][0] === out[i - 1][0]) throw new Error(`${abbr}: duplicate week ${out[i][0]}`);
  return out;
}

export function parseUsdmAll(bodies) {
  const states = {};
  STATES.forEach((s, i) => { states[s.fips] = { abbr: s.abbr, weeks: parseUsdm(bodies[i], s) }; });
  return { statistic: 'Percent of state area in drought category D1 (moderate) or worse, cumulative D1–D4', states };
}

export function run() {
  return fetchOrFlag({
    id: 'usdm',
    url: () => STATES.map((s) => usdmUrl(s.fips)),
    licence: LICENCE,
    out: path.join(DATA, 'usdm.json'),
    minRows: STATES.length,
    count: (d) => Object.keys(d.states).length,
    parse: parseUsdmAll,
    asOf: (d) => Object.values(d.states).map((s) => s.weeks.at(-1)[0]).sort().at(-1),
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
