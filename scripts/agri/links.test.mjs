// Unit tests for agri-links.js (URL extraction from source strings, shared by the page and the smoke test).
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../agri-links.js';

const urls = (t) => globalThis.agriUrls(t).map((x) => x.url);

test('agriUrls › a trailing colon or full stop is not part of the URL', () => {
  assert.deepEqual(urls('Holland & Knight, Apr 2025: https://www.hklaw.com/a/b-tariffs: China raised'), ['https://www.hklaw.com/a/b-tariffs']);
  assert.deepEqual(urls('see https://x.org/p.'), ['https://x.org/p']);
});
test('agriUrls › balanced parentheses stay, an unbalanced closing one goes', () => {
  assert.deepEqual(urls('https://bulks-faostat.fao.org/production/Trade_E_All_Data_(Normalized).zip'), ['https://bulks-faostat.fao.org/production/Trade_E_All_Data_(Normalized).zip']);
  assert.deepEqual(urls('(see https://x.org/a)'), ['https://x.org/a']);
  assert.deepEqual(urls('(https://x.org/a_(b)).'), ['https://x.org/a_(b)']);
});
test('agriUrls › ; and , separate URLs and positions index the raw text', () => {
  const t = 'A https://a.org/1 ; B https://b.org/2, C';
  const r = globalThis.agriUrls(t);
  assert.deepEqual(r.map((x) => x.url), ['https://a.org/1', 'https://b.org/2']);
  assert.ok(r.every((x) => t.slice(x.start, x.end) === x.url));
});
