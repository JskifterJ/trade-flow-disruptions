# Agriculture page: a visual value chain and a price-drivers diagram

Date: 2026-12-14. Branch: `agri-next` (stacked on `agri-page`, PR #4). Status: design.
Builds on `docs/superpowers/specs/2026-12-09-agri-page-design.md`; every rule there (sourcing,
licences, FLAG on a broken source, no bulk raw data in git, tests) still applies.

## Intent and why

The site is public. J. wants people to **learn how agricultural trade works by playing with
the page**, not just read it. Two pieces carry that:

1. **The chain** (section 1) becomes as visual and interactive as the LNG page's: you can
   trace one tonne of soybeans from a farm to a port in China and see what each step costs,
   using USDA's own published cost breakdowns.
2. **A price-drivers diagram** (new section) shows what moves soy, corn and wheat prices
   and how the drivers feed back on each other. Each driver shows its latest measured
   reading and links to the evidence further down the page. The diagram becomes the page's
   map of itself.

## Goals

- A visitor can compare the cost of getting soybeans to Shanghai from Iowa (barge to the US
  Gulf) and from Mato Grosso (truck or rail to Santos, or north to Santarém), step by step,
  for the latest published quarter, and see how that comparison changed over time.
- A visitor can see the structure of agricultural price formation: drivers, their sign of
  effect, and the main feedback loops, and jump from any driver to its data.
- Every number on screen is sourced, dated and licensed, as on the rest of the page.

## Non-goals

- No forecast, no "prices likely up/down" call, no composite signal or score. The
  agri-trade-flows v1 nowcast failed its holdout; nothing here has tested forecasting skill.
- No Pacific Northwest route (AMS publishes none in these datasets).
- No new satellite (EO) work.
- Biofuel demand is drawn in the diagram but not measured (EIA's API needs a key; out of
  scope). The node says "not measured on this page".

## Anti-goals (failure even if it works)

- Anything that reads as trading advice or a price signal (arrows on driver readings that
  say "bullish/bearish", red/green colouring of readings, a summary verdict).
- A number without a source, date and licence on hover or in the detail card.
- A diagram that only looks good on a wide screen.

## Approaches considered

**Chain** (from the 2026-12-10 brainstorm, recorded in `docs/AGRI_NEXT.md`):
- A. Icons and arrows only. Prettier, still read-only.
- B. Icons plus a sourced cost row with a route switch.
- **C. B plus each step linking to its evidence on the page (chosen).** Closest to the LNG
  page and to "learn by playing"; the links make the chain a table of contents.

**Diagram, what it claims:**
- Structure only: safe, but the page already has the data, so it feels empty.
- Current readings plus an overall price call: claims untested skill (anti-goal).
- **Structure plus each driver's latest reading, no call (chosen).** Readings are
  descriptive (value, date, and where the page already computes it, position against
  history), never a direction for price.

**Diagram, how it is drawn:**
- Force-directed graph: moves around, hard to read, unstable layout. Rejected.
- **A hand-laid causal-loop diagram in inline SVG with fixed coordinates (chosen)**, with a
  stacked card list on phones. Matches the site's no-build static stack.

These calls were made by Claude after J. said "go ahead" on 2026-12-14 (J. had not
answered the open question; the chosen middle option was the one recommended to J. on
2026-12-10).

## Data

### New: USDA AMS soybean transportation costs (public domain, US government work)
- `g9w7-d2kh` "U.S. vs Brazil Soybean Transportation Costs" on agtransport.usda.gov
  (Socrata JSON API, no key). Quarterly 2005 Q3 – 2025 Q4. Origins Davenport and
  Minneapolis (barge to Gulf), plus Brazilian origins; destinations Shanghai and Hamburg.
  Fields: truck, barge, ocean, farm_value, total_transportation (US$/t).
- `j7xv-dz9h` "Transportation and Landed Costs of Brazilian Soybeans to China and Germany".
  Quarterly 2006 Q4 – 2026 Q2. Routes include North MT → Santos by truck, North MT →
  Santos by rail, North MT → Santarém, North MT → Paranaguá, Northwest MT → Barcarena,
  South MA → São Luís, Northwest RS → Rio Grande. Fields: truck, rail (where present),
  barge (where present), ocean, total_transportation_costs, farm_value, landed_cost.
- **Routes shown (four, decided 2026-12-14):** `us-davenport` (Davenport, Iowa → barge →
  US Gulf → Shanghai, from `g9w7-d2kh`); `br-mt-santos-truck`, `br-mt-santos-rail` and
  `br-mt-santarem` (north Mato Grosso → Santos by truck, by rail, and north to Santarém,
  "Arco Norte", all from `j7xv-dz9h`). Brazil is read only from `j7xv-dz9h`; Minneapolis and
  the other Brazilian routes are not used. Destination Shanghai only.
- Route names in the source are inconsistent (typos, spacing, renamed series). The fetcher
  maps the source names for these four routes to their ids (an explicit list of accepted
  spellings). A route that is missing, or has no figure in the last four quarters, is a FLAG,
  not a guess.
- Shown: per route, the latest quarter's step costs exactly as published, and the history
  of total transport cost. Landed cost = farm value + total transport (USDA publishes it
  for Brazil; for the US it is the sum of two USDA figures, labelled as such).
- Output: `data/agri/soycost.json`; fetcher `scripts/agri/soycost.mjs` with unit tests,
  validator and manifest entry, following the existing fetchers' pattern.

### Extended: existing sources
- **World Bank Pink Sheet** (CC BY 4.0, already fetched by `prices.mjs`): add crude oil
  (Brent) and natural gas (Europe, US) series for the energy driver.
- **USDA PSD** (already fetched by `psd.mjs`): add Production, Ending Stocks, Area
  Harvested and Domestic Consumption for world, the top exporters of each crop, and China
  (soy and corn: China's consumption is the demand node's reading), so the page can show
  stocks-to-use and area. Only two marketing years, as today.
- **BRL per USD:** FRED series DEXBZUS (Federal Reserve H.10, public domain; FRED's own
  terms cite the source). Monthly averages computed from daily values, labelled as such.
  New small fetcher `scripts/agri/fx.mjs`. If FRED refuses automated fetches it is a FLAG.

## The chain (section 1, replaces the six text cards)

What the visitor sees, desktop:

```
 Route: [US: Iowa → Gulf → Shanghai] [BR: Mato Grosso → Santos (truck)] [… (rail)] [… → Santarém]
 Quarter: [2025 Q4 ▾]  (default: latest quarter with figures for all four routes)

 [icon] FIELD ──▶ [icon] TRUCK/ELEVATOR ──▶ [icon] BARGE/RAIL ──▶ [icon] PORT ──▶ [icon] SHIP ──▶ [icon] CRUSHER
  farm value     truck $16.31               barge $34.13         (in ocean)     ocean $55.32     landed $482.02
  $376.26                                                                                         (sum of USDA figures)
                                                                                                  China tariff 13% (that quarter)
                                                                                                  ≈ $544.68 incl. tariff (estimate)
  ↳ crop health  ↳ —                        ↳ river levels       ↳ ships at     ↳ freight,        ↳ prices: meal & oil
                                                                   anchor         chokepoints,
                                                                                  voyage calc
 [stacked bar: transport cost per route, latest quarter]  [line: total transport cost by quarter, all routes]
```

- Six steps with an inline-SVG icon each, in the LNG style (`renderChain` in `lng.js`),
  arrows between steps, a short teaching text per step (kept from `primer.chain`, edited
  where it must change), a cost line, and an evidence link.
- Steps a route doesn't use (no barge for Brazil truck routes, no rail for US) show "not
  used on this route" rather than $0.
- **Quarter (decided 2026-12-14):** a quarter picker over the quarters where all four
  routes have figures; default the latest such quarter (2025 Q4 at design time, since the
  US series ends there). The history chart shows each route's full series, including
  Brazil's later quarters.
- **China's import tariff (decided 2026-12-14):** the last step shows the tariff China
  applied to that origin in that quarter, read from the page's existing sourced `tariffs`
  series in `data/agri.json` (for a quarter, the rate in force on its last day), and an
  "≈ incl. tariff" figure = USDA landed cost × (1 + rate), labelled as an estimate (the
  tariff is charged on the customs value, which USDA's landed cost approximates). This is
  the factor behind the 2025 origin switch, so the chain must show it. The existing
  `#origin` section stays as it is; the chain's last step links to it.
- **Voyage calculator link (decided 2026-12-14):** the US route's ocean step always
  computes a us-gulf → china-east voyage with the calculator's own cost model
  (`AgriVoyage.voyageCost` with the calculator's current inputs and its current set of
  closed passages) and compares it to the same voyage with every passage open. If the
  difference is positive (any closed passage, not only Panama), the step shows "+$X/t
  calculator estimate with <passages> closed" next to the USDA figure. The USDA figure
  itself never changes. Brazil routes get no such line.
- Two charts under the chain: transport cost per route for the chosen quarter (stacked by
  step), and total transport cost per route over time. Same chart style as the rest of the
  page.
- The crop calendar table stays where it is.
- Deep link `#route=<id>` selects a route; joins the existing deep-link scheme.

## The price-drivers diagram (new section 2, "What moves prices")

Placed right after the chain. Layout (fixed coordinates, viewBox scaled):

```
   Weather & crop health ─(+)─▶ Yields ─(+)─▶ Production ─(+)─▶ STOCKS ─(−)─▶  PRICE
   Planted area ─(+)──────────────────────────▶ Production           ▲            │
   Fertiliser & energy ─(−)─▶ Yields (via application)               │            │
   Demand: China feed, biofuels ─(−)──────────────────────────▶ STOCKS          │
   Freight & chokepoints, rivers ─(+)─▶ Delivered cost ─(+)─▶ PRICE at destination
   Tariffs ─▶ Origin switch (US ↔ Brazil)      BRL per USD ─(−)─▶ Brazil farmer selling
   PRICE ─(+)─▶ Planted area next season  (balancing loop "supply response")
```

- About 12 nodes: price (centre), stocks-to-use, production, yields, weather and crop
  health, planted area, demand (China feed, biofuels), fertiliser, energy, freight and
  chokepoints, rivers, tariffs and trade policy, BRL per USD. The builder may merge or
  split a node if the layout or the data calls for it, and records why.
- Edges carry causal-loop polarity (+ / −) with a one-line explanation on hover.
- Two or three named loops (at least: "supply response", balancing; "input costs";
  "logistics and origin switch"). Clicking a loop name highlights its path.
- Each node's detail card: what it is, how it moves price (in words), the latest reading
  from the page's data with date and source (e.g. VHI for the soy belt, Mississippi
  at the gauges the page uses (Memphis flow, St. Louis stage), Gulf–Japan freight, world soy stocks-to-use 2025/26, urea affordability,
  Brent, BRL/USD, China's tariff on US soy), and a link to the section that shows it.
  Nodes without data say "not measured on this page".
- Readings use neutral styling. No up/down arrows, no red/green, no verdict.
- A commodity switch (soy / corn / wheat) changes which readings appear where they differ
  (stocks-to-use, price series, crop-health regions); the structure stays the same.
- Phone (≤ 600 px): the SVG is replaced by a list of driver cards grouped by loop, with
  the same readings and links.
- Deep link `#driver=<id>` opens a node's card.

## Also in scope (small)

- On `agri-page` (PR #4), before merge: the Black Sea anchorage markers overlap the Kerch
  Strait / Bosporus labels on the desktop globe. Move or offset the labels.

## Testing

- Unit tests for the new fetcher (`soycost`, `fx`) and the extended ones, from fixtures.
- `scripts/validate.mjs` validators for the new and extended data; manifest entries.
- Smoke (Playwright) checks: route switch changes the cost row; a step with no data says
  so; closing Panama in the calculator shows the estimate on the US ocean step; every
  driver node has a reading or "not measured"; every evidence link resolves to an element;
  `#route=` and `#driver=` deep links; phone layout shows cards, no horizontal scroll.
- Existing suites stay green.

## Left to the builder

- Icon drawings, exact node coordinates and colours (site palette).
- Which top exporters PSD extras cover (at least US, Brazil, Argentina for soy and corn;
  plus EU, Russia, Ukraine, Canada, Australia for wheat).
- Exact wording of step and node texts, sourced where they state facts.
