// USDA AMS Grain Transportation: what it costs to move a tonne of soybeans from the farm to Shanghai, per
// quarter, step by step → data/agri/soycost.json. Two Socrata datasets on agtransport.usda.gov (no key):
//   g9w7-d2kh  US routes (origin Davenport, Iowa: truck + barge + ocean). Only the US route is read from here.
//   j7xv-dz9h  Brazil routes (Mato Grosso via Santos by truck or rail, via Santarem on the Arco Norte).
// Figures are kept exactly as published. The one derived number is the US landed cost, farm value + total
// transportation (the US dataset has no landed column); Brazil landed is the published landed_cost.
// A step a route does not use is null, never 0. Public domain (US government work).
// Usage: node scripts/agri/soycost.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, DATA } from './lib.mjs';

const BASE = 'https://agtransport.usda.gov/resource';
const q = '$limit=5000&$order=' + encodeURIComponent('year,quarter');
export const URLS = { 'g9w7-d2kh': `${BASE}/g9w7-d2kh.json?${q}`, 'j7xv-dz9h': `${BASE}/j7xv-dz9h.json?${q}` };
const LICENCE = 'Public domain (US government work, USDA AMS Transportation Services Division)';
const DESTINATION = 'Shanghai, China';

// names: accepted source spellings, compared after collapsing whitespace. The older "North MT - Santos"
// series (ended 2018Q4, neither truck nor rail) is deliberately not mapped.
export const ROUTES = {
  'us-davenport': { label: 'US: Iowa (Davenport) → Gulf → Shanghai', origin: 'Davenport, Iowa', port: 'US Gulf', mode: 'barge', dataset: 'g9w7-d2kh', names: ['Davenport'] },
  'br-mt-santos-truck': { label: 'Brazil: Mato Grosso → Santos by truck → Shanghai', origin: 'North Mato Grosso', port: 'Santos', mode: 'truck', dataset: 'j7xv-dz9h', names: ['North MT - Santos by truck'] },
  'br-mt-santos-rail': { label: 'Brazil: Mato Grosso → Santos by rail → Shanghai', origin: 'North Mato Grosso', port: 'Santos', mode: 'rail', dataset: 'j7xv-dz9h', names: ['North MT - Santos by rail'] },
  'br-mt-santarem': { label: 'Brazil: Mato Grosso → Santarém (Arco Norte) → Shanghai', origin: 'North Mato Grosso', port: 'Santarém', mode: 'arco-norte', dataset: 'j7xv-dz9h', names: ['North MT - Santarem', 'North MT- Santarem'] },
};

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const num = (v) => { if (v == null || String(v).trim() === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const r2 = (n) => Math.round(n * 100) / 100;
const quarterOf = (r) => {
  const y = String(r.year ?? '').trim(), qn = String(r.quarter ?? '').trim();
  if (!/^\d{4}$/.test(y) || !/^[1-4]$/.test(qn)) throw new Error(`row with year "${r.year}" quarter "${r.quarter}" (source shape changed?)`);
  return `${y}Q${qn}`;
};
const QEND = { 1: '03-31', 2: '06-30', 3: '09-30', 4: '12-31' };
export const quarterEnd = (qq) => `${qq.slice(0, 4)}-${QEND[qq[5]]}`;

// usRows: g9w7-d2kh rows, brRows: j7xv-dz9h rows (all as returned, any destination). → soycost object (no
// source / licence / asOf: fetchOrFlag adds those). Throws on an unmapped required route, a route whose
// newest quarter is not among the dataset's last four quarters, or duplicate quarters.
export function parseSoyCost(usRows, brRows) {
  const datasets = { 'g9w7-d2kh': { rows: usRows, name: (r) => r.origin, dest: (r) => r.destination, transport: (r) => r.total_transportation, landed: null },
    'j7xv-dz9h': { rows: brRows, name: (r) => r.port, dest: (r) => r.destination, transport: (r) => r.total_transportation_costs, landed: (r) => r.landed_cost } };
  const routes = {};
  for (const [id, route] of Object.entries(ROUTES)) {
    const ds = datasets[route.dataset];
    const lastFour = [...new Set(ds.rows.map(quarterOf))].sort().slice(-4);
    const accepted = new Set(route.names.map(clean));
    const quarters = [];
    for (const r of ds.rows) {
      if (!accepted.has(clean(ds.name(r))) || clean(ds.dest(r)) !== DESTINATION) continue;
      const farm = num(r.farm_value), transport = num(ds.transport(r));
      const landedIsSum = !ds.landed;
      quarters.push({
        q: quarterOf(r), truck: num(r.truck), barge: num(r.barge), rail: num(r.rail), ocean: num(r.ocean), farm, transport,
        landed: landedIsSum ? (farm != null && transport != null ? r2(farm + transport) : null) : num(ds.landed(r)), landedIsSum,
      });
    }
    if (!quarters.length) throw new Error(`${id}: no rows for ${route.names.map((n) => `"${n}"`).join(' / ')} to ${DESTINATION} in ${route.dataset} (route renamed or removed?)`);
    quarters.sort((a, b) => (a.q < b.q ? -1 : a.q > b.q ? 1 : 0));
    for (let i = 1; i < quarters.length; i++) if (quarters[i].q === quarters[i - 1].q) throw new Error(`${id}: duplicate quarter ${quarters[i].q} in ${route.dataset}`);
    const newest = quarters.at(-1).q;
    if (!lastFour.includes(newest)) throw new Error(`${id}: newest quarter ${newest} is stale, ${route.dataset} runs to ${lastFour.at(-1)}`);
    const { names, ...meta } = route;
    routes[id] = { ...meta, quarters };
  }
  return { destination: DESTINATION, routes };
}

const countQuarters = (d) => Object.values(d.routes).reduce((n, r) => n + r.quarters.length, 0);

export function run() {
  return fetchOrFlag({
    id: 'usda-ams-soycost',
    url: [URLS['g9w7-d2kh'], URLS['j7xv-dz9h']],
    licence: LICENCE,
    out: path.join(DATA, 'soycost.json'),
    minRows: 100, // 4 routes, ~30 to ~80 quarters each
    count: countQuarters,
    asOf: (d) => Object.values(d.routes).map((r) => quarterEnd(r.quarters.at(-1).q)).sort().at(-1),
    parse: ([us, br]) => {
      const [usRows, brRows] = [JSON.parse(us), JSON.parse(br)];
      for (const [n, rows] of [['g9w7-d2kh', usRows], ['j7xv-dz9h', brRows]]) {
        if (!Array.isArray(rows)) throw new Error(`${n}: expected a JSON array of rows`);
        if (rows.length >= 5000) throw new Error(`${n}: ${rows.length} rows hit the $limit of 5000 (truncated?)`);
      }
      return parseSoyCost(usRows, brRows);
    },
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
