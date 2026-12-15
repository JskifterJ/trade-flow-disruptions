/* Pure value-chain functions for the agriculture page ("trace a tonne"). A classic browser script (loaded before
   agri.js) that assigns globalThis.AgriChain; Node tests load it with vm.runInNewContext. No DOM, no d3. */
(function () {
  // Ascending quarters for which every listed route has an entry.
  function commonQuarters(soycost, routeIds) {
    const sets = routeIds.map((id) => new Set(((soycost.routes[id] || {}).quarters || []).map((e) => e.q)));
    if (!sets.length) return [];
    return [...sets[0]].filter((q) => sets.every((s) => s.has(q))).sort();
  }

  // Step costs for one quarter of a route; null when the route has no entry for it. Missing steps stay null.
  function stepCosts(route, q) {
    const e = ((route && route.quarters) || []).find((x) => x.q === q);
    if (!e) return null;
    return { q: e.q, farm: e.farm, truck: e.truck, barge: e.barge, rail: e.rail, ocean: e.ocean, landed: e.landed, landedIsSum: e.landedIsSum };
  }

  // Last calendar day of a "YYYYQn" quarter.
  function quarterEnd(q) {
    const m = /^(\d{4})Q([1-4])$/.exec(q);
    if (!m) throw new Error('bad quarter: ' + q);
    return m[1] + ['-03-31', '-06-30', '-09-30', '-12-31'][m[2] - 1];
  }

  // Entry in force on dateIso (latest `from` <= date); null before the first entry. Sorts a copy, so input order is irrelevant.
  function tariffAt(series, dateIso) {
    let hit = null;
    for (const e of [...(series || [])].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))) {
      if (e.from <= dateIso) hit = e; else break;
    }
    return hit ? { ratePct: hit.ratePct, from: hit.from, source: hit.source } : null;
  }

  // Landed cost incl. tariff (2 dp); null when either input is not a finite number, so a gap never shows as $0.
  function withTariff(landed, ratePct) {
    if (!Number.isFinite(landed) || !Number.isFinite(ratePct)) return null;
    return Math.round(landed * (1 + ratePct / 100) * 100) / 100;
  }

  // Extra ocean cost against the all-passages-open voyage. currentUsdT null = no open route.
  function oceanDelta({ allOpenUsdT, currentUsdT, closed }) {
    if (currentUsdT == null) return { kind: 'noroute' };
    const d = currentUsdT - allOpenUsdT;
    if (!(d > 0.005)) return { kind: 'none' };
    return { kind: 'extra', usdT: Math.round(d * 100) / 100, closed: closed.slice() };
  }

  globalThis.AgriChain = { commonQuarters, stepCosts, quarterEnd, tariffAt, withTariff, oceanDelta };
})();
