import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePsd, CROPS } from './psd.mjs';

const sample = fs.readFileSync(new URL('./fixtures/psd-sample.csv', import.meta.url), 'utf8');
const r1 = (v) => Math.round(v * 10) / 10;
const find = (list, name) => list.find((x) => x.name === name);

test('parsePsd sample: soybeans 2025/26 exporters and importers in Mt', () => {
  const p = parsePsd(sample, { crops: CROPS, years: [2024, 2025] });
  assert.deepEqual(p.years, ['2024/25', '2025/26']);
  const soy = p.crops.soy;
  assert.equal(r1(find(soy.exporters, 'Brazil').mt['2025/26']), 114.5);
  assert.equal(r1(find(soy.exporters, 'United States').mt['2025/26']), 41.2);
  assert.equal(r1(find(soy.importers, 'China').mt['2025/26']), 113.0);
  assert.equal(r1(find(soy.exporters, 'Brazil').mt['2024/25']), 103.1);
  assert.equal(soy.exporters[0].name, 'Brazil', 'sorted by the latest year');
});

test('parsePsd sample: world totals are sums of country rows; other attributes and crops are ignored', () => {
  const p = parsePsd(sample, { crops: CROPS, years: [2024, 2025] });
  // Brazil + US + China + Argentina in the fixture: 114460 + 41243 + 131 + 8952 kt
  assert.equal(p.crops.soy.world.exports['2025/26'], 164.786);
  assert.equal(p.crops.corn.world.exports['2025/26'], 125.136);
  assert.equal(find(p.crops.corn.exporters, 'United States').mt['2025/26'], 87.106, 'Exports, not TY Exports (87.143)');
  assert.equal(find(p.crops.wheat.importers, 'Egypt').mt['2025/26'], 15.195);
  assert.ok(!('rye' in p.crops) && Object.keys(p.crops).join() === 'soy,corn,wheat');
});

test('parsePsd throws on changed columns and on a crop with no rows', () => {
  assert.throws(() => parsePsd(sample.replace('Attribute_Description', 'Attr'), { crops: CROPS, years: [2024, 2025] }), /Attribute_Description/);
  assert.throws(() => parsePsd(sample.split('\n').filter((l, i) => i === 0 || !l.startsWith('0410000')).join('\n'), { crops: CROPS, years: [2024, 2025] }), /wheat/);
});

test('parsePsd reads two concatenated files (header repeated)', () => {
  const lines = sample.trim().split('\n');
  const doubled = [...lines, ...lines].join('\n');
  const p = parsePsd(doubled, { crops: CROPS, years: [2024, 2025] });
  assert.equal(r1(find(p.crops.soy.exporters, 'Brazil').mt['2025/26']), 114.5);
  assert.equal(p.crops.soy.world.exports['2025/26'], 164.786, 'duplicates do not double-count');
});
