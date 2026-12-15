// Unit tests for the river-gauge parsers (saved USGS and INA samples) and dayOfYearBand on synthetic data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseUsgs, parseIna, dayOfYearBand, doyOf, buildGauge, GAUGES, MIN_BAND_YEARS } from './rivers.mjs';

const fx = (f) => fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');
const STAGE = { site: '07010000', param: '00065', unit: 'ft' }, FLOW = { site: '07032000', param: '00060', unit: 'ft3/s' };

test('doyOf › Feb 29 folds into doy 59, March 1 is 60 in every year', () => {
  assert.equal(doyOf('2024-02-28'), 59); assert.equal(doyOf('2024-02-29'), 59);
  assert.equal(doyOf('2024-03-01'), 60); assert.equal(doyOf('2025-03-01'), 60);
  assert.equal(doyOf('2025-12-31'), 365); assert.equal(doyOf('2024-12-31'), 365);
});
test('dayOfYearBand › known percentiles on ten synthetic years', () => {
  const s = [];
  for (let y = 1990; y <= 1999; y++) s.push([`${y}-03-01`, y - 1989]); // 1..10
  const b = dayOfYearBand(s, { from: 1990 });
  assert.deepEqual(b, [[60, 1.9, 5.5, 9.1]]);
});
test('dayOfYearBand › Feb 29 is folded into doy 59 with Feb 28', () => {
  const s = [['1992-02-28', 1], ['1992-02-29', 100], ['1993-02-28', 2], ['1994-02-28', 3]];
  const b = dayOfYearBand(s, { from: 1990 });
  assert.equal(b.length, 1); assert.equal(b[0][0], 59);
  assert.equal(b[0][2], 2.5); // median of 1, 2, 3, 100; without folding the median would be 2
});
test('dayOfYearBand › from and exclude drop years; thin days are left out', () => {
  const s = [];
  for (let y = 1985; y <= 2000; y++) s.push([`${y}-06-15`, y]);
  s.push(['1990-07-01', 5]);
  assert.deepEqual(dayOfYearBand(s, { from: 1990, exclude: 2000 }).map((r) => r[0]), [166], 'July 1 has one year only');
  const b = dayOfYearBand(s, { from: 1995, exclude: 2000 }); // 1995..1999
  assert.deepEqual(b, [[166, 1995.4, 1997, 1998.6]]);
});
test('parseUsgs › daily values → ascending [date, n]; ice and no-data days dropped', () => {
  const r = parseUsgs(fx('usgs-stage-sample.json'), STAGE);
  assert.deepEqual(r[0], ['1990-01-01', -3.74]);
  assert.equal(r.length, 5, '3 + 2 kept, the empty and the -999999 days dropped');
  assert.ok(r.every((p, i) => i === 0 || r[i - 1][0] < p[0]) && r.every((p) => typeof p[1] === 'number'));
  assert.equal(parseUsgs(fx('usgs-flow-sample.json'), FLOW).length, 4);
});
test('parseUsgs › a changed shape throws (FLAG), it is not guessed around', () => {
  const stage = fx('usgs-stage-sample.json');
  assert.throws(() => parseUsgs(stage, { ...STAGE, site: '07032000' }), /site code/);
  assert.throws(() => parseUsgs(stage, { ...STAGE, param: '00060' }), /parameter/);
  assert.throws(() => parseUsgs(stage, { ...STAGE, unit: 'm' }), /unit/);
  assert.throws(() => parseUsgs('{"value":{"timeSeries":[]}}', STAGE), /one time series/);
  assert.throws(() => parseUsgs(stage.replace('"-3.74"', '"abc"'), STAGE), /not a number/);
  assert.throws(() => parseUsgs(stage.replace(/"dateTime":"1990-01-02T00:00:00.000"/, '"dateTime":"1990-01-01T00:00:00.000"'), STAGE), /not ascending/);
});
test('parseIna › several readings in a day average to one value on the Argentine date', () => {
  const r = parseIna(fx('ina-sample.json'));
  assert.deepEqual(r[0], ['1990-01-01', 2.78]);
  assert.deepEqual(r.find((p) => p[0] === '2016-01-04'), ['2016-01-04', 5.203]); // 5.17, 5.22, 5.22
  assert.equal(r.length, 6, "3 + 1 averaged day + 2");
  // 01:00Z is still the previous day in Argentina (UTC-3)
  const late = JSON.stringify([{ series_id: 34, timestart: '2020-05-02T01:00:00.000Z', valor: 4 }]);
  assert.deepEqual(parseIna(late), [['2020-05-01', 4]]);
});
test('parseIna › a changed shape throws (FLAG)', () => {
  assert.throws(() => parseIna('{"error":1}'), /array/);
  assert.throws(() => parseIna(JSON.stringify([{ series_id: 7, timestart: '2020-05-02T10:00:00Z', valor: 4 }])), /series_id/);
  assert.throws(() => parseIna(JSON.stringify([{ series_id: 34, timestart: '2020-05-02T10:00:00Z', valor: '4,1' }])), /not a number/);
  assert.throws(() => parseIna(JSON.stringify([{ series_id: 34, timestart: 'x', valor: 4 }])), /without a time/);
});
test('buildGauge › keeps this and last year, band excludes this year', () => {
  const full = [];
  for (let y = 1990; y <= 2026; y++) for (const md of ['03-01', '09-15']) full.push([`${y}-${md}`, y % 10]);
  const g = buildGauge(GAUGES[0], full);
  assert.equal(g.last, '2026-09-15'); assert.equal(g.year, 2026);
  assert.deepEqual(g.series.map((p) => p[0].slice(0, 4)), ['2025', '2025', '2026', '2026']);
  assert.equal(g.bandYears, 36); assert.equal(g.band.length, 2);
  assert.equal(g.bandFrom, 1990);
});
test('buildGauge › fewer than MIN_BAND_YEARS band years throws (FLAG), a full record passes', () => {
  const rows = (from, to) => { const r = []; for (let y = from; y <= to; y++) r.push([`${y}-03-01`, y % 10]); return r; };
  assert.throws(() => buildGauge(GAUGES[0], rows(2023, 2026)), /only 3 band years.*truncated/);
  assert.throws(() => buildGauge(GAUGES[0], rows(2012, 2026)), /only 14 band years/);
  assert.equal(buildGauge(GAUGES[0], rows(2011, 2026)).bandYears, MIN_BAND_YEARS);
});
