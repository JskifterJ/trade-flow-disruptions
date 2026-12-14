// Unit tests for the Pink Sheet parser: rows (as read from the "Monthly Prices" sheet) → prices.json shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePinkSheet, findPinkSheetUrl, SERIES } from './prices.mjs';

// Same layout as the real sheet: title rows, "Updated on" row, header row, units row, then YYYYMmm rows.
const rows = [
  ['World Bank Commodity Price Data (The Pink Sheet)'],
  ['monthly prices in nominal US dollars, 1960 to present'],
  ['(monthly series are available only in nominal US dollars)'],
  ['Updated on December 02, 2026'],
  [undefined, 'Soybeans', 'Maize', 'Urea ', 'Potassium chloride **'],
  [undefined, '($/mt)', '($/mt)', '($/mt)', '($/mt)'],
  ['1999M12', 200, 100, 90, 80],
  ['2000M01', 210, 101, '..', 81],
  ['2000M02', '…', 102, 92, undefined],
  ['2026M10', 515, 220.3, 420, 357.5],
  ['2026M11', 508, 211.8, 414.4, 354.3],
];
const wanted = { soybeans: 'Soybeans', maize: 'Maize', urea: 'Urea', kcl: 'Potassium chloride' };

test('parsePinkSheet › rows → series with YYYY-MM months, missing cells skipped', () => {
  const r = parsePinkSheet(rows, wanted, { from: '2000-01' });
  assert.deepEqual(r.series.soybeans.points, [['2000-01', 210], ['2026-10', 515], ['2026-11', 508]]);
  assert.deepEqual(r.series.maize.points[0], ['2000-01', 101]);
  assert.deepEqual(r.series.urea.points, [['2000-02', 92], ['2026-10', 420], ['2026-11', 414.4]], '".." is skipped, not zero');
  assert.deepEqual(r.series.kcl.points.map((p) => p[0]), ['2000-01', '2026-10', '2026-11'], 'an empty cell is skipped');
  assert.equal(r.series.maize.unit, 'US$/mt');
  assert.equal(r.updated, '2026-12-02');
  assert.equal(r.latest, '2026-11');
});

test('parsePinkSheet › headers match ignoring trailing spaces and footnote asterisks; from defaults to all rows', () => {
  const r = parsePinkSheet(rows, { u: 'Urea', k: 'Potassium chloride' });
  assert.equal(r.series.u.points[0][0], '1999-12');
  assert.equal(r.series.k.points.length, 4, 'one empty cell skipped of five rows');
});

test('parsePinkSheet › throws when a wanted column is gone or the units changed (FLAG, not a guess)', () => {
  assert.throws(() => parsePinkSheet(rows, { x: 'Sorghum' }), /Sorghum.*not found/);
  const changed = rows.map((r, i) => (i === 5 ? [undefined, '($/mt)', '(index)', '($/mt)', '($/mt)'] : r));
  assert.throws(() => parsePinkSheet(changed, wanted), /Maize.*unit.*index/);
  assert.throws(() => parsePinkSheet(rows.slice(0, 6), wanted), /no monthly rows/);
});

test('parsePinkSheet › basis breaks attached from the series metadata', () => {
  const r = parsePinkSheet(rows, { soybeans: SERIES.soybeans, urea: SERIES.urea, kcl: SERIES.kcl, maize: 'Maize' });
  assert.equal(r.series.soybeans.break.month, '2025-01');
  assert.match(r.series.soybeans.break.text, /Rotterdam/);
  assert.equal(r.series.urea.break.month, '2022-03');
  assert.match(r.series.urea.break.text, /Middle East.*Black Sea/);
  assert.equal(r.series.kcl.break.month, '2020-01');
  assert.match(r.series.kcl.break.text, /Brazil.*Vancouver/);
  assert.equal(r.series.maize.break, undefined);
  for (const id of ['soybeans', 'soy_oil', 'soy_meal']) assert.equal(SERIES[id].break.month, '2025-01');
  assert.equal(SERIES.urea.group, 'fertiliser');
});

test('findPinkSheetUrl › takes the monthly xlsx link from the commodity-markets page', () => {
  const html = `<tr><td><a href="https://thedocs.worldbank.org/en/doc/aaa-0050012025/related/CMO-Historical-Data-Annual.xlsx">Annual prices</a></td>
    <td><a href="https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx">Monthly prices</a><br>December 2026 (XLS)</td></tr>`;
  assert.equal(findPinkSheetUrl(html), 'https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx');
});
test('findPinkSheetUrl › throws when the page has no such link', () => {
  assert.throws(() => findPinkSheetUrl('<html><a href="/other.xlsx">x</a></html>'), /no Pink Sheet monthly xlsx link/);
});

test('parsePinkSheet › energy series parsed with their own units', () => {
  const e = rows.map((r, i) => (i === 4 ? [...r, 'Crude oil, Brent', 'Natural gas, US', 'Natural gas, Europe'] : i === 5 ? [...r, '($/bbl)', '($/mmbtu)', '($/mmbtu)']
    : /^\d{4}M/.test(r[0]) ? [...r, 80, 3, 12] : r));
  const r = parsePinkSheet(e, { maize: 'Maize', brent: SERIES.brent, ng_europe: SERIES.ng_europe, ng_us: SERIES.ng_us });
  assert.equal(r.series.brent.unit, '$/bbl');
  assert.equal(r.series.ng_us.unit, '$/mmbtu');
  assert.equal(r.series.ng_europe.unit, '$/mmbtu');
  assert.equal(r.series.maize.unit, 'US$/mt', 'existing series keep their unit');
  assert.equal(r.series.brent.group, 'energy');
  assert.deepEqual(r.series.brent.points[0], ['1999-12', 80]);
  const bad = e.map((row, i) => (i === 5 ? row.map((c) => (c === '($/bbl)' ? '($/mt)' : c)) : row));
  assert.throws(() => parsePinkSheet(bad, { brent: SERIES.brent }), /Crude oil, Brent.*unit.*expected \(\$\/bbl\)/);
});
