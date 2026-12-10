/* Pure voyage-calculator functions for the agriculture page. A classic browser script (loaded before agri.js)
   that assigns globalThis.AgriVoyage; Node tests load it with vm.runInNewContext. No DOM, no d3. */
(function () {
  // Time-charter cost over the laden voyage: (hire + fuel) per day × days, plus the canal toll, per tonne of cargo.
  function voyageCost({ nm, speedKn, hireUsdDay, bunkerUsdT, consumptionTDay, cargoT, tollUsd }) {
    const days = nm / (24 * speedKn);
    const costUsd = (hireUsdDay + bunkerUsdT * consumptionTDay) * days + (tollUsd || 0);
    return { days, costUsd, freightUsdT: costUsd / cargoT };
  }

  // ACP dry-bulk toll: fixed fee per transit + per-DWT rate for the size class; ballast pays `ballastFactor` of it.
  // `tariff` is data.voyage.panamaToll: {ballastFactor, sizes: {regular|super|neopanamax: {fixedUsd, perDwtUsd}}}.
  function panamaToll({ dwt, size, laden }, tariff) {
    const s = tariff && tariff.sizes && tariff.sizes[size];
    if (!s) throw new Error('unknown Panama size class: ' + size);
    const full = s.fixedUsd + dwt * s.perDwtUsd;
    return laden ? full : full * tariff.ballastFactor;
  }

  // Freight rate for fromHub -> toHub. `routeRates` entries carry the router distance as `nm` (added by the page).
  // Exact sourced rate: as is (approx only if the data marks it, e.g. a country-level GTR route).
  // Otherwise the sourced rate with the closest distance, scaled by distance, approx: true.
  function rateFor(fromHub, toHub, routeRates, nm) {
    const rates = routeRates.filter((r) => typeof r.nm === 'number' && r.nm > 0);
    const exact = rates.find((r) => r.from === fromHub && r.to === toHub);
    if (exact) {
      const label = exact.routeLabel ? `${exact.routeLabel} (country-level route in the source, shown for ${fromHub} → ${toHub})` : `${fromHub} → ${toHub}`;
      return { usdPerT: exact.usdPerT, approx: !!exact.approx, basis: `${label}: ${exact.source}` };
    }
    if (!rates.length) return null;
    const near = rates.reduce((a, b) => (Math.abs(b.nm - nm) < Math.abs(a.nm - nm) ? b : a));
    return { usdPerT: near.usdPerT * nm / near.nm, approx: true,
      basis: `scaled by distance (${Math.round(nm)} nm / ${Math.round(near.nm)} nm) from ${near.routeLabel || `${near.from} → ${near.to}`}: ${near.source}` };
  }

  globalThis.AgriVoyage = { voyageCost, panamaToll, rateFor };
})();
