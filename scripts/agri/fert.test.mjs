import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseFert } from './fert.mjs';

const sample = fs.readFileSync(new URL('./fixtures/fert-sample.csv', import.meta.url), 'utf8');

test('parseFert sample: urea world exports and top exporter', () => {
  const f = parseFert(sample, { year: 2024 });
  assert.equal(f.year, 2024);
  const u = f.products.urea;
  assert.equal(u.exporters[0].name, 'Russian Federation');
  assert.equal(u.exporters[0].mt, 10.611);
  // Germany + India + Qatar + Russia + Saudi Arabia + USA; the Africa and EU aggregates and the 2023 row are excluded
  assert.equal(u.world, 22.921);
  assert.deepEqual(u.exporters.map((e) => e.name).slice(0, 3), ['Russian Federation', 'Qatar', 'Saudi Arabia']);
});

test('parseFert carries the FAOSTAT flag on every row', () => {
  const u = parseFert(sample, { year: 2024 }).products.urea;
  assert.equal(u.exporters.find((e) => e.name === 'Qatar').flag, 'X');
  assert.equal(u.exporters.find((e) => e.name === 'Saudi Arabia').flag, 'A');
  assert.ok(u.exporters.every((e) => typeof e.flag === 'string' && e.flag.length === 1));
});

test('parseFert ammonia and the Gulf share, computed from the rows', () => {
  const f = parseFert(sample, { year: 2024 });
  assert.equal(f.products.ammonia.exporters[0].name, 'Trinidad and Tobago');
  const gulfUrea = f.shares.find((s) => /urea/i.test(s.label) && /FAOSTAT/.test(s.source));
  // Qatar 5.359 + Saudi Arabia 4.440 of 22.92 Mt in the fixture
  assert.match(gulfUrea.text, /42\.8%/);
  assert.match(gulfUrea.text, /Qatar|Gulf/);
  assert.ok(f.shares.some((s) => /30–35%/.test(s.text) && /openknowledge\.fao\.org/.test(s.source)), 'FAO note quote kept with its source');
});

test('parseFert throws on changed columns and on a missing product', () => {
  assert.throws(() => parseFert(sample.replace('"Element Code"', '"Elem"'), { year: 2024 }), /Element Code/);
  assert.throws(() => parseFert(sample, { year: 2030 }), /no .*2030/);
});
