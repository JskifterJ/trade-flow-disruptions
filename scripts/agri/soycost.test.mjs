// Unit tests for the USDA AMS soybean cost parser: Socrata rows (real rows in fixtures/) → soycost.json shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseSoyCost, quarterEnd, ROUTES } from './soycost.mjs';

const load = (f) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
const us = () => load('soycost-us.json');
const br = () => load('soycost-br.json');

test('parseSoyCost › maps US Davenport → Shanghai, landed = farm + transport rounded to 2 dp', () => {
  const r = parseSoyCost(us(), br());
  assert.deepEqual(r.routes['us-davenport'].quarters.at(-1),
    { q: '2025Q4', truck: 16.31, barge: 34.13, rail: null, ocean: 55.32, farm: 376.26, transport: 105.76, landed: 482.02, landedIsSum: true });
  assert.equal(r.destination, 'Shanghai, China');
  assert.equal(r.routes['us-davenport'].mode, 'barge');
});

test('parseSoyCost › reads Brazil landed as published, barge null, absent steps null (never 0)', () => {
  const r = parseSoyCost(us(), br());
  const last = r.routes['br-mt-santos-truck'].quarters.at(-1);
  assert.equal(last.q, '2026Q2');
  const row = br().find((x) => x.port === 'North MT - Santos by truck' && x.destination.startsWith('Shanghai') && x.year_quarter === last.q);
  assert.equal(last.landed, Number(row.landed_cost));
  assert.equal(last.landedIsSum, false);
  assert.equal(last.barge, null);
  assert.equal(last.rail, null);
  const rail = r.routes['br-mt-santos-rail'].quarters.at(-1);
  assert.equal(typeof rail.rail, 'number');
  assert.equal(r.routes['br-mt-santarem'].quarters.at(-1).rail, null);
  assert.equal(r.routes['us-davenport'].quarters.at(-1).rail, null);
});

test('parseSoyCost › accepted misspellings and spacing variants map to one route', () => {
  const rows = br();
  const r = parseSoyCost(us(), rows);
  assert.ok(rows.some((x) => x.port === 'North MT- Santarem' && x.destination.startsWith('Shanghai')), 'fixture carries the misspelt name');
  assert.deepEqual(r.routes['br-mt-santarem'].quarters.map((x) => x.q), ['2025Q3', '2025Q4', '2026Q1', '2026Q2']);
  const spaced = rows.map((x) => (x.port === 'North MT - Santos by truck' ? { ...x, port: ' North  MT -  Santos by truck ' } : x));
  assert.deepEqual(parseSoyCost(us(), spaced).routes['br-mt-santos-truck'], r.routes['br-mt-santos-truck']);
});

test('parseSoyCost › Hamburg rows, other origins and unmapped routes are ignored', () => {
  const r = parseSoyCost(us(), br());
  assert.deepEqual(Object.keys(r.routes), Object.keys(ROUTES));
  for (const route of Object.values(r.routes)) assert.equal(route.quarters.length, 4);
  assert.deepEqual(r.routes['us-davenport'].quarters.map((x) => x.q), ['2025Q1', '2025Q2', '2025Q3', '2025Q4']);
  // an old "North MT - Santos" row (ended 2018Q4) must not join the truck or rail route
  const old = { ...br().find((x) => x.port === 'North MT - Santos by truck' && x.destination.startsWith('Shanghai')), port: 'North MT - Santos', year_quarter: '2018Q4', year: '2018', quarter: '4', quarter_ending_date: '2018-12-31T00:00:00.000' };
  const withOld = parseSoyCost(us(), [old, ...br()]);
  assert.equal(withOld.routes['br-mt-santos-truck'].quarters.length, 4);
});

test('parseSoyCost › throws when a required route is missing', () => {
  const rows = br().filter((x) => !/Santarem/.test(x.port));
  assert.throws(() => parseSoyCost(us(), rows), /br-mt-santarem/);
  assert.throws(() => parseSoyCost(us().filter((x) => x.origin !== 'Davenport'), br()), /us-davenport/);
});

test('parseSoyCost › throws when a route newest quarter is older than the dataset last four', () => {
  // the dataset runs on to 2026Q3 (a Paranagua row) while Santarem stops at 2025Q3: outside the last four
  const extra = { ...br().find((x) => /Paranagua/.test(x.port)), year: '2026', quarter: '3', year_quarter: '2026Q3' };
  const rows = [extra, ...br().filter((x) => !(/Santarem/.test(x.port) && x.year_quarter > '2025Q3'))];
  assert.throws(() => parseSoyCost(us(), rows), /br-mt-santarem.*stale/);
  // one quarter behind is still inside the last four
  const ok = br().filter((x) => !(/Santarem/.test(x.port) && x.year_quarter === '2026Q2'));
  assert.equal(parseSoyCost(us(), ok).routes['br-mt-santarem'].quarters.at(-1).q, '2026Q1');
});

test('parseSoyCost › quarters are strictly ascending and unique; duplicates are a shape change', () => {
  const r = parseSoyCost(us(), [...br()].reverse());
  for (const route of Object.values(r.routes)) {
    const qs = route.quarters.map((x) => x.q);
    assert.deepEqual(qs, [...new Set(qs)].sort());
  }
  const dup = [...br(), br().find((x) => /Santarem/.test(x.port) && x.destination.startsWith('Shanghai'))];
  assert.throws(() => parseSoyCost(us(), dup), /duplicate/);
});

test('quarterEnd › last day of the quarter', () => {
  assert.equal(quarterEnd('2026Q2'), '2026-06-30');
  assert.equal(quarterEnd('2025Q4'), '2025-12-31');
});
