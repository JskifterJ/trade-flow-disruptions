// Unit tests for the USDA GTR ocean-rate parser (saved Socrata sample) and the hand-entered fixtures table.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseGtrOcean, readFixtures, freightAsOf } from './freight.mjs';

const sample = JSON.parse(fs.readFileSync(new URL('./fixtures/ocean-sample.json', import.meta.url), 'utf8'));

test('parseGtrOcean › Socrata rows → ascending monthly series per route', () => {
  const r = parseGtrOcean(sample);
  assert.deepEqual(Object.keys(r), ['gulf_japan', 'pnw_japan']);
  assert.deepEqual(r.gulf_japan.at(-1), ['2026-11', 72.83]);
  assert.deepEqual(r.pnw_japan.at(-1), ['2026-11', 39.75]);
  assert.equal(r.gulf_japan[0][0], '2014-12');
  assert.ok(r.gulf_japan.every((p, i) => i === 0 || r.gulf_japan[i - 1][0] < p[0]));
  assert.ok(r.gulf_japan.every((p) => typeof p[1] === 'number'), 'strings become numbers');
});
test('parseGtrOcean › from drops earlier months; input order does not matter', () => {
  const r = parseGtrOcean([...sample].reverse(), { from: '2015-01' });
  assert.equal(r.pnw_japan[0][0], '2015-01');
});
test('parseGtrOcean › a changed shape throws (FLAG), it is not guessed around', () => {
  assert.throws(() => parseGtrOcean({ error: true }), /array/);
  assert.throws(() => parseGtrOcean(sample.map(({ gulf_to_japan, ...r }) => r)), /gulf_to_japan.*missing/);
  assert.throws(() => parseGtrOcean([{ ...sample[0], pnw_to_japan: 'n/a' }]), /pnw_to_japan.*not a positive number/);
  assert.throws(() => parseGtrOcean([{ ...sample[0], date: 'Nov 2026' }]), /without a date/);
  assert.throws(() => parseGtrOcean([]), /no values/);
});
test('readFixtures › the committed GTR table: dated, linked, every row priced', () => {
  const f = readFixtures();
  assert.match(f.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(f.pdf, /^https:\/\/www\.ams\.usda\.gov\/.+\.pdf$/);
  assert.ok(f.rows.length >= 3 && f.source.includes(f.pdf));
  assert.ok(f.rows.every((r) => r.route.includes(' → ') && r.usdPerT > 0 && /^\d{4}-\d\d-\d\d$/.test(r.entry)));
});
test('freightAsOf › the newest month in the data, as its first day (not the fetch date)', () => {
  assert.equal(freightAsOf({ monthly: parseGtrOcean(sample) }), '2026-11-01');
  assert.equal(freightAsOf({ monthly: { gulf_japan: [['2026-03', 1]], pnw_japan: [['2026-05', 1]] } }), '2026-05-01');
});
test('committed freight.json › asOf is the newest monthly data date, not the fetch date', () => {
  const f = JSON.parse(fs.readFileSync(new URL('../../data/agri/freight.json', import.meta.url), 'utf8'));
  assert.equal(f.asOf, freightAsOf(f));
});
