// Unit tests for the US Drought Monitor CSV parser on a saved Nebraska response (statisticsType=1, cumulative).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseUsdm, parseUsdmAll, usdmUrl, STATES } from './usdm.mjs';

const fx = fs.readFileSync(new URL('./fixtures/usdm-sample.csv', import.meta.url), 'utf8');
const NE = { fips: '31', abbr: 'NE' };

test('parseUsdm › [date, % of the state in D1 or worse], ascending, from the cumulative D1 column', () => {
  const r = parseUsdm(fx, NE);
  assert.deepEqual(r, [['2022-09-13', 87.58], ['2022-09-20', 95.23], ['2022-09-27', 94.94]]);
  assert.ok(r.every((p, i) => i === 0 || r[i - 1][0] < p[0]));
});
test('parseUsdm › a changed shape throws (FLAG)', () => {
  assert.throws(() => parseUsdm('', NE), /no rows/);
  assert.throws(() => parseUsdm('[]', NE), /no rows|columns changed/);
  assert.throws(() => parseUsdm(fx, { fips: '19', abbr: 'IA' }), /state is NE/);
  assert.throws(() => parseUsdm(fx.replace('D1,D2', 'D1x,D2'), NE), /columns changed/);
  assert.throws(() => parseUsdm(fx.replace(/,1\r?\n/, ',2\n'), NE), /StatisticFormatID/);
  assert.throws(() => parseUsdm(fx.replace('20220920', '2022-09-20'), NE), /YYYYMMDD/);
  assert.throws(() => parseUsdm(fx.replace(/(NE,[\d.]+,[\d.]+,)[\d.]+/, '$1500'), NE), /not a cumulative share/);
  assert.throws(() => parseUsdm(fx + fx.split('\n')[1] + '\n', NE), /duplicate week/);
});
test('usdmUrl › numeric FIPS, three calendar years, M/D/YYYY dates', () => {
  const u = usdmUrl('19', new Date(Date.UTC(2026, 11, 9)));
  assert.match(u, /aoi=19&startdate=1\/1\/2024&enddate=12\/9\/2026&statisticsType=1$/);
  assert.deepEqual(STATES.map((s) => s.fips).sort(), ['17', '18', '19', '20', '27', '31']);
});
test('parseUsdmAll › six Corn Belt states keyed by FIPS', () => {
  const r = parseUsdmAll(STATES.map((s) => fx.replace(/,NE,/g, `,${s.abbr},`)));
  assert.deepEqual(Object.keys(r.states).sort(), ['17', '18', '19', '20', '27', '31']);
  assert.equal(r.states['19'].abbr, 'IA');
});
