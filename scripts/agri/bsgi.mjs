// Black Sea Grain Initiative vessel movements (Joint Coordination Centre, Aug 2022 - Jul 2023) → monthly and
// by-commodity tonnes → data/agri/bsgi.json. Source: HDX mirror of the JCC outbound-shipments table (the UN
// page's own xlsx returns 403 to scripts), CC BY International. One row per cargo line: a vessel call can
// carry several cargoes under one outbound sequence number.
// Usage: node scripts/agri/bsgi.mjs   (or npm run agri:fetch)
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fetchOrFlag, csvLine, DATA } from './lib.mjs';

export const URL_BSGI = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vRisnQjodySbp6-XXPGhdsVMp2stg_gyuxw42pP41tuxeic63IARau6bV1TgjLiw_ciAWsTO5LarPqT/pub?gid=0&single=true&output=csv';
const LICENCE = 'CC BY International (Humanitarian Data Exchange dataset "Black Sea Grain Initiative - Vessel Movements", source: Joint Coordination Centre, https://data.humdata.org/dataset/black-sea-grain-initiative-vessel-movements ; the CSV is that dataset\'s resource "Vessel movements.csv", a published Google Sheet)';
// Totals of the full file, checked in the live run (not by the unit tests, which use a small sample).
export const FULL = { total_t: 32_856_036, cargoLines: 1144 };

export function parseBsgi(csvText) {
  const lines = csvText.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const head = csvLine(lines[0]).map((h) => h.trim());
  const col = {};
  for (const [k, name] of Object.entries({ seq: 'Outbound Sequence', com: 'Commodity', t: 'Tonnage', dep: 'Departure' })) {
    col[k] = head.indexOf(name);
    if (col[k] < 0) throw new Error(`column "${name}" missing (columns: ${head.slice(0, 8).join(', ')})`);
  }
  const rows = lines.slice(1).map(csvLine);
  if (!rows.length) throw new Error('no rows');
  const byCom = new Map(), byMonth = new Map(), seqs = new Set();
  let first = '9999', last = '0000', total = 0;
  rows.forEach((r, i) => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(r[col.dep] ?? '');
    if (!m) throw new Error(`row ${i + 2}: departure date "${r[col.dep]}" is not dd/mm/yyyy`);
    const iso = `${m[3]}-${m[2]}-${m[1]}`;
    const tonnes = Number(String(r[col.t] ?? '').replace(/,/g, ''));
    if (!/^[\d,]+$/.test(r[col.t] ?? '') || !(tonnes > 0)) throw new Error(`row ${i + 2}: tonnage "${r[col.t]}" is not a positive number`);
    const com = (r[col.com] ?? '').trim();
    if (!com) throw new Error(`row ${i + 2}: no commodity`);
    seqs.add(r[col.seq]);
    total += tonnes;
    byCom.set(com, (byCom.get(com) ?? 0) + tonnes);
    const mo = byMonth.get(iso.slice(0, 7)) ?? { month: iso.slice(0, 7), t: 0, byCommodity: {} };
    mo.t += tonnes; mo.byCommodity[com] = (mo.byCommodity[com] ?? 0) + tonnes;
    byMonth.set(mo.month, mo);
    if (iso < first) first = iso;
    if (iso > last) last = iso;
  });
  return {
    total_t: total, cargoLines: rows.length, voyages: seqs.size, first, last,
    byCommodity: [...byCom].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)),
    months: [...byMonth.values()].sort((a, b) => (a.month < b.month ? -1 : 1)),
  };
}

export function run() {
  return fetchOrFlag({
    id: 'hdx-bsgi',
    url: URL_BSGI,
    licence: LICENCE,
    out: path.join(DATA, 'bsgi.json'),
    minRows: 1144,
    count: (d) => d.cargoLines,
    parse: (text) => {
      const d = parseBsgi(text);
      // the initiative ended in July 2023: a different total means the mirror changed, which is a FLAG
      if (d.total_t !== FULL.total_t || d.cargoLines !== FULL.cargoLines) throw new Error(`totals changed: ${d.total_t} t in ${d.cargoLines} lines, expected ${FULL.total_t} t in ${FULL.cargoLines}`);
      return d;
    },
    asOf: (d) => d.last,
  });
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run();
