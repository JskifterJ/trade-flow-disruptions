// Re-fetches the exact source figure behind every flow leg and every sourced hub total in
// data/agri.json, and prints leg/hub id → value in agri.json → fetched value, so a reviewer can
// re-check each number. Sources: Comex Stat API (Brazil, CC BY-ND 3.0), Eurostat Comext
// DS-045409 (reuse with acknowledgement), FAOSTAT Detailed Trade Matrix and Fertilizers by
// Product bulk files (CC BY 4.0).
//
// Writes only raw downloads under data/agri/raw/ (gitignored) and this script's entries in
// data/agri/manifest.json. It never edits agri.json.
// Exit 1 when a source fails (404, empty, new shape: FLAG rule, recorded in the manifest) or a
// fetched value does not match agri.json at 0.1 Mt.
//
// Usage: node scripts/agri/flows.mjs [--refresh]   (--refresh re-downloads the FAOSTAT zips)
// The FAOSTAT trade matrix zip is ~410 MB; it is cached in data/agri/raw/ between runs.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const RAW = path.join(ROOT, 'data/agri/raw');
const MANIFEST = path.join(ROOT, 'data/agri/manifest.json');
const AGRI = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/agri.json'), 'utf8'));
const REFRESH = process.argv.includes('--refresh');
fs.mkdirSync(RAW, { recursive: true });

const SOURCES = {
  comex: { url: 'https://api-comexstat.mdic.gov.br/general', licence: 'CC BY-ND 3.0 (MDIC Comex Stat; figures shown as returned)' },
  eurostat: { url: 'https://ec.europa.eu/eurostat/api/comext/dissemination/statistics/1.0/data/DS-045409', licence: 'Eurostat reuse with acknowledgement, https://ec.europa.eu/eurostat/web/main/help/copyright-notice' },
  'faostat-tm': { url: 'https://bulks-faostat.fao.org/production/Trade_DetailedTradeMatrix_E_All_Data_(Normalized).zip', licence: 'CC BY 4.0 (FAO)' },
  'faostat-rfb': { url: 'https://bulks-faostat.fao.org/production/Inputs_FertilizersProduct_E_All_Data_(Normalized).zip', licence: 'CC BY 4.0 (FAO)' },
};

// ------------------------------------------------------------------ what each number is
// Comex country codes: China 160, Iran 372, Egypt 240, Vietnam 858, Russia 676, Canada 149,
// Oman 556, Qatar 154, Saudi Arabia 053, Morocco 474. Customs units (URF) as Comex Stat names them.
const URF = { santos: '0817800', paranagua: '0917800', saoLuis: '0317903', rioGrande: '1017700', belem: '0217800' };
const LEGS = [
  ['brazil-china-soy', 'comexX', { ncm: '12019000', country: '160', urf: URF.santos }],
  ['paranagua-china-soy', 'comexX', { ncm: '12019000', country: '160', urf: URF.paranagua }],
  ['itaqui-china-soy', 'comexX', { ncm: '12019000', country: '160', urf: URF.saoLuis }],
  ['rio-grande-china-soy', 'comexX', { ncm: '12019000', country: '160', urf: URF.rioGrande }],
  ['barcarena-china-soy', 'comexX', { ncm: '12019000', country: '160', urf: URF.belem }],
  ['brazil-iran-corn', 'comexX', { ncm: '10059010', country: '372', urf: URF.santos }],
  ['brazil-egypt-corn', 'comexX', { ncm: '10059010', country: '240', urf: URF.belem }],
  ['brazil-vietnam-corn', 'comexX', { ncm: '10059010', country: '858', urf: URF.santos }],
  ['russia-brazil-potash', 'comexM', { ncm: '31042090', country: '676' }],
  ['canada-brazil-potash', 'comexM', { ncm: '31042090', country: '149' }],
  ['oman-brazil-urea', 'comexM', { ncm: '31021010', country: '556' }],
  ['qatar-brazil-urea', 'comexM', { ncm: '31021010', country: '154' }],
  ['saudi-brazil-map', 'comexM', { ncm: '31054000', country: '053' }],
  ['morocco-brazil-map', 'comexM', { ncm: '31054000', country: '474' }],
  ['us-eu-soy', 'eurostat', { reporter: 'EU27_2020', partner: 'US', product: '1201', flow: 1 }],
  ['us-spain-corn', 'eurostat', { reporter: 'ES', partner: 'US', product: '1005', flow: 1 }],
  ['ukraine-spain-corn', 'eurostat', { reporter: 'ES', partner: 'UA', product: '1005', flow: 1 }],
  ['france-morocco-wheat', 'eurostat', { reporter: 'FR', partner: 'MA', product: '1001', flow: 2 }],
  ['romania-saudi-wheat', 'eurostat', { reporter: 'RO', partner: 'SA', product: '1001', flow: 2 }],
  ['russia-eu-urea', 'eurostat', { reporter: 'EU27_2020', partner: 'RU', product: '310210', flow: 1 }],
  // FAOSTAT area codes: USA 231, China mainland 41, Japan 110, Rep. Korea 117, Argentina 9, Viet Nam 237,
  // Ukraine 230, Egypt 59, Russia 185, Türkiye 223, Saudi Arabia 194, Indonesia 101, Australia 10, Canada 33.
  // Items: soya beans 236, maize 56, wheat 15. Elements: export qty 5910 (reporter = exporter), import qty 5610.
  ['us-china-soy', 'faoTM', { reporter: 231, partner: 41, item: 236, element: 5910 }],
  ['argentina-china-soy', 'faoTM', { reporter: 9, partner: 41, item: 236, element: 5910 }],
  ['us-japan-corn', 'faoTM', { reporter: 231, partner: 110, item: 56, element: 5910 }],
  ['us-korea-corn', 'faoTM', { reporter: 231, partner: 117, item: 56, element: 5910 }],
  ['argentina-vietnam-corn', 'faoTM', { reporter: 9, partner: 237, item: 56, element: 5910 }],
  ['ukraine-china-corn', 'faoTM', { reporter: 230, partner: 41, item: 56, element: 5910 }],
  ['russia-egypt-wheat', 'faoTM', { reporter: 59, partner: 185, item: 15, element: 5610 }],
  ['russia-turkey-wheat', 'faoTM', { reporter: 223, partner: 185, item: 15, element: 5610 }],
  ['russia-saudi-wheat', 'faoTM', { reporter: 194, partner: 185, item: 15, element: 5610 }],
  ['ukraine-indonesia-wheat', 'faoTM', { reporter: 230, partner: 101, item: 15, element: 5910 }],
  ['australia-indonesia-wheat', 'faoTM', { reporter: 10, partner: 101, item: 15, element: 5910 }],
  ['australia-china-wheat', 'faoTM', { reporter: 10, partner: 41, item: 15, element: 5910 }],
  ['canada-china-wheat', 'faoTM', { reporter: 33, partner: 41, item: 15, element: 5910 }],
  ['us-japan-wheat', 'faoTM', { reporter: 231, partner: 110, item: 15, element: 5910 }],
];
// Hub totals (hub.exportsMt) and figures quoted in hub notes / direction-leg text.
// FAOSTAT RFB area codes: Canada 33, Qatar 179, Saudi Arabia 194, Oman 221, Russia 185, Morocco 143,
// Trinidad and Tobago 220, India 100, China mainland 41, Brazil 21, USA 231.
// Items: urea 4001, ammonia 4007, MOP 4016, DAP 4022. Elements: export qty 5910, import qty 5610.
const HUBS = [
  ['santos.soy', 'comexHub', { ncm: '12019000', urf: URF.santos }],
  ['santos.corn', 'comexHub', { ncm: '10059010', urf: URF.santos }],
  ['paranagua.soy', 'comexHub', { ncm: '12019000', urf: URF.paranagua }],
  ['rio-grande.soy', 'comexHub', { ncm: '12019000', urf: URF.rioGrande }],
  ['itaqui.soy', 'comexHub', { ncm: '12019000', urf: URF.saoLuis }],
  ['barcarena.soy', 'comexHub', { ncm: '12019000', urf: URF.belem }],
  ['barcarena.corn', 'comexHub', { ncm: '10059010', urf: URF.belem }],
  ['vancouver.fert', 'faoRFB', { area: 33, item: 4016, element: 5910 }],
  ['mesaieed.fert', 'faoRFB', { area: 179, item: 4001, element: 5910 }],
  ['jubail.fert', 'faoRFB', { area: 194, item: 4001, element: 5910 }],
  ['ras-al-khair.fert', 'faoRFB', { area: 194, item: 4022, element: 5910 }],
  ['sur.fert', 'faoRFB', { area: 221, item: 4001, element: 5910 }],
  ['st-petersburg.fert', 'faoRFB', { area: 185, item: 4016, element: 5910 }],
  ['ust-luga.fert', 'faoRFB', { area: 185, item: 4001, element: 5910 }],
  ['jorf-lasfar.fert', 'faoRFB', { area: 143, item: 4022, element: 5910 }],
  ['point-lisas.fert', 'faoRFB', { area: 220, item: 4007, element: 5910 }],
];
// numbers quoted in text (direction legs, hub notes): [label, expected Mt, kind, query]
const QUOTED = [
  ['India urea imports 2024', 6.52, 'faoRFB', { area: 100, item: 4001, element: 5610 }],
  ['India DAP imports 2024', 4.62, 'faoRFB', { area: 100, item: 4022, element: 5610 }],
  ['Morocco DAP exports 2024', 7.83, 'faoRFB', { area: 143, item: 4022, element: 5910 }],
  ['Saudi Arabia DAP exports 2024', 3.90, 'faoRFB', { area: 194, item: 4022, element: 5910 }],
  ['Qatar urea exports 2024', 5.36, 'faoRFB', { area: 179, item: 4001, element: 5910 }],
  ['Canada MOP exports 2024', 22.88, 'faoRFB', { area: 33, item: 4016, element: 5910 }],
  ['China MOP imports 2024', 12.78, 'faoRFB', { area: 41, item: 4016, element: 5610 }],
  ['US ammonia imports 2024', 2.07, 'faoRFB', { area: 231, item: 4007, element: 5610 }],
  ['US urea imports 2024', 5.10, 'faoRFB', { area: 231, item: 4001, element: 5610 }],
  ['Brazil MOP imports 2024', 14.06, 'faoRFB', { area: 21, item: 4016, element: 5610 }],
  ['Brazil urea imports 2024', 8.33, 'faoRFB', { area: 21, item: 4001, element: 5610 }],
  ['US → Mexico corn 2024 (veracruz note)', 25.33, 'faoTM', { reporter: 231, partner: 138, item: 56, element: 5910 }],
];

// ------------------------------------------------------------------ helpers
const manifest = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : { sources: {} };
manifest.sources ||= {};
const stats = Object.fromEntries(Object.keys(SOURCES).map((k) => [k, { rows: 0, used: false }]));
const flags = [];
class Flag extends Error {}
function flag(src, reason) { throw new Flag(`${src}: ${reason}`); }
const round1 = (v) => Math.round(v * 10) / 10;
// agri.json keeps leg tonnes to 0.001 Mt (and quoted totals to 0.01): the value must agree at that
// precision and give the same figure on the page at 0.1 Mt.
const agrees = (got, want) => round1(got) === round1(want) && Math.abs(got - want) < 0.006;

async function getJSON(src, url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) flag(src, `HTTP ${res.status} for ${url}`);
  const text = await res.text();
  try { return JSON.parse(text); } catch { flag(src, `not JSON from ${url}`); }
}
const raw = { comex: [], eurostat: [] };

async function comex(flow, filters, details) {
  stats.comex.used = true;
  const body = { flow, monthDetail: false, period: { from: '2025-01', to: '2025-12' }, filters, details, metrics: ['metricKG'] };
  const j = await getJSON('comex', SOURCES.comex.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  raw.comex.push({ request: body, response: j });
  const list = j?.data?.list;
  if (!Array.isArray(list)) flag('comex', `response has no data.list (shape changed?) for ${JSON.stringify(filters)}`);
  if (list.length !== 1) flag('comex', `expected exactly one row, got ${list.length} for ${JSON.stringify(filters)}`);
  if (!('metricKG' in list[0]) || list[0].year !== '2025') flag('comex', `row lacks metricKG/year 2025: ${JSON.stringify(list[0])}`);
  stats.comex.rows++;
  const row = list[0];
  return { mt: Number(row.metricKG) / 1e9, note: `${row.metricKG} kg${row.urf ? `, ${row.urf}` : ''}${row.country ? `, ${row.country}` : ''}` };
}
const Q = {
  comexX: ({ ncm, country, urf }) => comex('export', [{ filter: 'ncm', values: [ncm] }, { filter: 'country', values: [country] }, { filter: 'urf', values: [urf] }], ['country', 'urf']),
  comexM: ({ ncm, country }) => comex('import', [{ filter: 'ncm', values: [ncm] }, { filter: 'country', values: [country] }], ['country']),
  comexHub: ({ ncm, urf }) => comex('export', [{ filter: 'ncm', values: [ncm] }, { filter: 'urf', values: [urf] }], ['urf']),
  async eurostat({ reporter, partner, product, flow }) {
    stats.eurostat.used = true;
    const url = `${SOURCES.eurostat.url}?freq=A&reporter=${reporter}&partner=${partner}&product=${product}&flow=${flow}&indicators=QUANTITY_IN_100KG&time=2025&format=JSON`;
    const j = await getJSON('eurostat', url);
    raw.eurostat.push({ url, response: j });
    const v = j?.value?.['0'];
    if (typeof v !== 'number') flag('eurostat', `no value for ${reporter}/${partner}/${product}/flow ${flow} 2025 (empty or new shape)`);
    stats.eurostat.rows++;
    return { mt: v / 1e7, note: `${v} × 100 kg (updated ${j.updated})` };
  },
  faoTM: (q) => faoLookup('faostat-tm', `${q.reporter}|${q.partner}|${q.item}|${q.element}`),
  faoRFB: (q) => faoLookup('faostat-rfb', `${q.area}|${q.item}|${q.element}`),
};

// FAOSTAT bulk: download once, then stream the CSV out of the zip and keep only the 2024 rows we need.
const FAO = { 'faostat-tm': null, 'faostat-rfb': null };
const wanted = { 'faostat-tm': new Set(), 'faostat-rfb': new Set() };
[...LEGS, ...HUBS, ...QUOTED.map(([l, , k, q]) => [l, k, q])].forEach(([, kind, q]) => {
  if (kind === 'faoTM') wanted['faostat-tm'].add(`${q.reporter}|${q.partner}|${q.item}|${q.element}`);
  if (kind === 'faoRFB') wanted['faostat-rfb'].add(`${q.area}|${q.item}|${q.element}`);
});
async function download(src, file) {
  if (fs.existsSync(file) && !REFRESH) return;
  console.log(`downloading ${SOURCES[src].url} …`);
  const res = await fetch(SOURCES[src].url);
  if (!res.ok || !res.body) flag(src, `HTTP ${res.status}`);
  const tmp = file + '.part';
  const out = fs.createWriteStream(tmp);
  for await (const chunk of res.body) out.write(chunk);
  await new Promise((r) => out.end(r));
  if (fs.statSync(tmp).size < 1e5) flag(src, `download only ${fs.statSync(tmp).size} bytes`);
  fs.renameSync(tmp, file);
}
function parseCSVLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}
async function loadFAO(src) {
  if (FAO[src]) return FAO[src];
  stats[src].used = true;
  const zip = path.join(RAW, path.basename(decodeURIComponent(new URL(SOURCES[src].url).pathname)));
  await download(src, zip);
  const csvName = path.basename(zip).replace('.zip', '.csv');
  const proc = spawn('unzip', ['-p', zip, csvName]);
  const rl = readline.createInterface({ input: proc.stdout, crlfDelay: Infinity });
  const map = new Map();
  let head = null, rows = 0;
  const cols = src === 'faostat-tm'
    ? ['Reporter Country Code', 'Partner Country Code', 'Item Code', 'Element Code', 'Year', 'Value', 'Flag', 'Reporter Countries', 'Partner Countries', 'Item', 'Element', 'Unit']
    : ['Area Code', 'Item Code', 'Element Code', 'Year', 'Value', 'Flag', 'Area', 'Item', 'Element', 'Unit'];
  let ix;
  for await (const line of rl) {
    if (!head) {
      head = parseCSVLine(line.replace(/^﻿/, ''));
      ix = Object.fromEntries(cols.map((c) => [c, head.indexOf(c)]));
      const missing = cols.filter((c) => ix[c] < 0);
      if (missing.length) { proc.kill(); flag(src, `CSV header changed, missing ${missing.join(', ')}`); }
      continue;
    }
    rows++;
    if (!line.includes('2024')) continue;
    const r = parseCSVLine(line);
    if (r[ix.Year] !== '2024') continue;
    const key = src === 'faostat-tm'
      ? `${r[ix['Reporter Country Code']]}|${r[ix['Partner Country Code']]}|${r[ix['Item Code']]}|${r[ix['Element Code']]}`
      : `${r[ix['Area Code']]}|${r[ix['Item Code']]}|${r[ix['Element Code']]}`;
    if (!wanted[src].has(key)) continue;
    if (r[ix.Unit] !== 't') flag(src, `unit "${r[ix.Unit]}" for ${key}, expected t`);
    const arrow = r[ix['Element Code']] === '5910' ? '→' : '←';
    const who = src === 'faostat-tm' ? `${r[ix['Reporter Countries']]} ${arrow} ${r[ix['Partner Countries']]}` : r[ix.Area];
    map.set(key, { t: Number(r[ix.Value]), flag: r[ix.Flag], who: `${who}, ${r[ix.Item]}, ${r[ix.Element]}` });
  }
  const code = await new Promise((r) => proc.on('close', r));
  if (code !== 0) flag(src, `unzip exited ${code}`);
  if (!rows) flag(src, 'empty CSV');
  stats[src].rows = rows;
  FAO[src] = map;
  return map;
}
async function faoLookup(src, key) {
  const map = await loadFAO(src);
  const hit = map.get(key);
  if (!hit) flag(src, `no 2024 row for ${key}`);
  return { mt: hit.t / 1e6, note: `${hit.t} t, flag ${hit.flag || '–'} (${hit.who})` };
}

// ------------------------------------------------------------------ run
const rows = [];
let mismatches = 0;
async function checkOne(id, want, kind, q) {
  try {
    const got = await Q[kind](q);
    const ok = want != null && agrees(got.mt, want);
    if (!ok) mismatches++;
    rows.push([id, want, got.mt, ok ? 'ok' : 'MISMATCH', got.note]);
  } catch (e) {
    if (!(e instanceof Flag)) throw e;
    flags.push(e.message);
    rows.push([id, want, null, 'FLAG', e.message]);
  }
}
const legById = new Map(AGRI.legs.map((l) => [l.id, l]));
const flowIds = AGRI.legs.filter((l) => l.kind === 'flow').map((l) => l.id);
const covered = new Set(LEGS.map(([id]) => id));
for (const id of flowIds) if (!covered.has(id)) { mismatches++; rows.push([id, legById.get(id).mt, null, 'NO QUERY', 'flows.mjs has no query for this flow leg']); }
for (const [id, kind, q] of LEGS) await checkOne(id, legById.get(id)?.mt, kind, q);
for (const [key, kind, q] of HUBS) {
  const [hub, c] = key.split('.');
  await checkOne(`hub ${key}`, AGRI.hubs.find((h) => h.id === hub)?.exportsMt?.[c]?.mt, kind, q);
}
for (const [label, want, kind, q] of QUOTED) await checkOne(`text: ${label}`, want, kind, q);

if (raw.comex.length) fs.writeFileSync(path.join(RAW, 'comex-flows.json'), JSON.stringify(raw.comex, null, 1));
if (raw.eurostat.length) fs.writeFileSync(path.join(RAW, 'eurostat-flows.json'), JSON.stringify(raw.eurostat, null, 1));

const now = new Date().toISOString();
for (const [src, s] of Object.entries(stats)) {
  if (!s.used) continue;
  const f = flags.filter((m) => m.startsWith(src + ':'));
  manifest.sources[src] = { url: SOURCES[src].url, fetchedAt: now, rows: s.rows, licence: SOURCES[src].licence, status: f.length ? 'flag' : 'ok', ...(f.length ? { note: f.join(' | ') } : {}) };
}
fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');

const w = Math.max(...rows.map((r) => r[0].length));
console.log(`${'id'.padEnd(w)}  ${'agri.json'.padStart(9)}  ${'fetched'.padStart(9)}  check     detail`);
for (const [id, want, got, st, note] of rows) {
  console.log(`${id.padEnd(w)}  ${want == null ? '–'.padStart(9) : want.toFixed(2).padStart(9)}  ${got == null ? '–'.padStart(9) : got.toFixed(3).padStart(9)}  ${st.padEnd(8)}  ${note}`);
}
flags.forEach((m) => console.error(`FLAG ${m} — record it in docs/BUILD_LOG.md under the agri entry`));
console.log(`\n${rows.length} values, ${mismatches} mismatches, ${flags.length} flags.`);
process.exit(mismatches || flags.length ? 1 : 0);
