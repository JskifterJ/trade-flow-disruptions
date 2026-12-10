// FAOSTAT Fertilizers by Product (RFB) → data/agri/fert.json: top exporters of urea, ammonia, potash (MOP)
// and DAP in 2024 (product tonnes, Mt), plus the Gulf share of world urea and ammonia exports. Source: FAOSTAT
// bulk zip (no key, CC BY 4.0). No partner matrix exists for fertilisers, so this is country totals only.
// Every row carries the FAOSTAT flag (A official, E estimated, X value from external organisation, ...).
// Usage: node scripts/agri/fert.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, readZipEntry, csvLine, DATA } from './lib.mjs';

const URL_RFB = 'https://bulks-faostat.fao.org/production/Inputs_FertilizersProduct_E_All_Data_(Normalized).zip';
const CSV_NAME = 'Inputs_FertilizersProduct_E_All_Data_(Normalized).csv';
const ITEMS = { 4001: 'urea', 4007: 'ammonia', 4016: 'potash', 4022: 'dap' };
const EXPORT_QTY = '5910';
// Qatar, Saudi Arabia, Oman, Bahrain, Iran, United Arab Emirates (FAOSTAT area codes)
const GULF = new Set(['179', '194', '221', '13', '102', '225']);
const NEED = ['Area Code', 'Area', 'Item Code', 'Element Code', 'Year', 'Unit', 'Value', 'Flag'];
const TOP = 10;
const r3 = (v) => Math.round(v * 1000) / 1000;
const FAOSTAT_SRC = 'FAO. FAOSTAT: Fertilizers by Product (RFB), CC BY 4.0, https://www.fao.org/faostat/en/#data/RFB';

export function parseFert(csvText, { year }) {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  const head = csvLine(lines[0].replace(/^﻿/, ''));
  const ix = Object.fromEntries(NEED.map((c) => [c, head.indexOf(c)]));
  const missing = NEED.filter((c) => ix[c] < 0);
  if (missing.length) throw new Error(`FAOSTAT RFB header changed, missing ${missing.join(', ')}`);
  const rows = {}; // product → [{code, name, t, flag}]
  for (const line of lines.slice(1)) {
    if (!line.includes(String(year))) continue;
    const r = csvLine(line);
    const product = ITEMS[r[ix['Item Code']]];
    // area codes from 5000 up are regional and income-group aggregates, not countries
    if (!product || r[ix['Element Code']] !== EXPORT_QTY || r[ix.Year] !== String(year) || Number(r[ix['Area Code']]) >= 5000) continue;
    if (r[ix.Unit] !== 't') throw new Error(`FAOSTAT RFB unit "${r[ix.Unit]}" for ${product}, expected t`);
    const t = Number(r[ix.Value]);
    if (r[ix.Value] === '' || !Number.isFinite(t)) continue;
    (rows[product] ??= []).push({ code: r[ix['Area Code']], name: r[ix.Area], t, flag: r[ix.Flag] });
  }
  const out = { year, products: {}, shares: [] };
  const world = {}, gulf = {};
  for (const product of Object.values(ITEMS)) {
    const list = rows[product];
    if (!list?.length) throw new Error(`no ${year} export rows for ${product}`);
    list.sort((a, b) => b.t - a.t);
    world[product] = list.reduce((s, x) => s + x.t, 0);
    gulf[product] = list.filter((x) => GULF.has(x.code)).reduce((s, x) => s + x.t, 0);
    out.products[product] = { exporters: list.slice(0, TOP).map((x) => ({ name: x.name, mt: r3(x.t / 1e6), flag: x.flag })), world: r3(world[product] / 1e6) };
  }
  const pct = (p) => (Math.round((1000 * gulf[p]) / world[p]) / 10).toFixed(1);
  for (const p of ['urea', 'ammonia']) {
    out.shares.push({
      label: `Gulf share of world ${p} exports, FAOSTAT ${year}`,
      text: `Gulf exporters (Qatar, Saudi Arabia, Oman, Bahrain, Iran, UAE) reported ${(gulf[p] / 1e6).toFixed(1)} of ${(world[p] / 1e6).toFixed(1)} Mt of ${p} exports in ${year}: ${pct(p)}%. A floor: FAOSTAT carries little for Iran.`,
      source: FAOSTAT_SRC,
    });
  }
  out.shares.push({
    label: 'Gulf share of world urea and ammonia exports, FAO note',
    text: 'The Gulf supplies roughly a third of world urea exports (FAO: 30–35% in recent years) and 20–30% of ammonia exports.',
    source: 'FAO. 2026. Global agrifood implications of the 2026 conflict in the Middle East (Information Note CD8875EN, 15 Mar 2026), CC BY 4.0, https://openknowledge.fao.org/server/api/core/bitstreams/1aafb5d8-39d1-481a-b1f8-25facaec3051/content',
  });
  return out;
}

export function run() {
  return fetchOrFlag({
    id: 'faostat-rfb-exporters',
    url: URL_RFB,
    licence: 'CC BY 4.0 (FAO)',
    binary: true,
    out: path.join(DATA, 'fert.json'),
    minRows: Object.keys(ITEMS).length * TOP,
    count: (d) => Object.values(d.products).reduce((n, p) => n + p.exporters.length, 0),
    parse: (zip) => parseFert(readZipEntry(zip, CSV_NAME).toString('utf8'), { year: 2024 }),
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
