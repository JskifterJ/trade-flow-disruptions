# Commodity Trade Flows

**Live:** https://jskifterj.github.io/trade-flow-disruptions/

Three interactive globes covering how oil, LNG, refined products, grain, soy and fertiliser move by sea, and what the 2026 disruptions (the Hormuz closure, Qatar's LNG force majeure, the Red Sea, Panama, the Black Sea, Russian sanctions) did to those flows. Every number on the page has a cited source in `data/*.json`. Estimates are marked ≈.

**New to LNG?** [`docs/BRIEFING.md`](docs/BRIEFING.md) is a one-page, sourced "LNG in 10 minutes" explainer of the market and the 2026 shock, built from the same numbers, with links into the matching views of the tool.

**New to grain and fertiliser trade?** [`docs/AGRI_BRIEFING.md`](docs/AGRI_BRIEFING.md) is the same kind of one-page, sourced explainer for the Agriculture page, with links into the matching views.

![LNG page: the globe in the Oct-2026 scenario, with leg status colours, and the asset list](docs/img/lng-2026.jpg)

## The three pages

### Oil, LNG & products (`index.html`)

![Main flows](docs/img/flows-desktop.jpg)

- **Main flows** is the pre-crisis (2025) map: 14 major crude, LNG and product routes and 8 clickable chokepoints (Hormuz, Malacca, Bab-el-Mandeb, Suez, the Cape, Panama, the Turkish and Danish straits).
  - Each route is labelled with a sourced volume (mb/d for oil, Mt for LNG) and its share of that commodity's seaborne trade, and its line width follows that share.
  - Each chokepoint shows its oil flow (EIA, H1 2025), its share of seaborne oil, and why a trader cares.
  - LNG route volumes are sums of the LNG page's GIIGNL legs, so the two pages agree.
- **Disruptions now** covers what 2026 broke and where the barrels went: the Hormuz closure and the bypass pipelines, Qatar's force majeure, the renewed Red Sea attacks, Panama drought limits, the Russian shadow fleet, and one petrochemicals structural shift. Each disruption has its own map layer: dated incidents, shaded attack or closure zones, and sea names.

![Disruptions view: the Hormuz layer with dated incidents](docs/img/disruptions-desktop.jpg)

### LNG supply chain (`lng.html`)

A zoomable globe of the LNG supply chain:

- 43 liquefaction plants, 38 import terminals and FSRUs, 9 chokepoints and 31 shipping legs.
- Each leg is labelled with Mt/yr and its share of world trade (427.9 Mt in 2025).
- A **2025 baseline / Oct 2026** toggle shows the Hormuz/Qatar shock.

The numbered sections below the globe are:

1. The value chain, from gas field to burner tip, with an illustrative cost stack.
2. Exporters, importers, chokepoint exposure and the 2026 supply hole.
3. The 2026–31 supply wave and GIIGNL's 2026 scenarios.
4. **Prices and storage**: monthly TTF, Henry Hub and Japan LNG import prices since March 2024 (World Bank Pink Sheet), with reported JKM spot prints, and EU storage in the 2026 refill season against the 2021–25 range (GIE AGSI+ as reported).

   ![Prices chart](docs/img/lng-prices.jpg)

5. **Fleet and freight**: Spark spot charter prints for 2024–26, IGU carrier deliveries and orderbook, and the 2026 tonne-mile effect computed from the map's legs.
6. **The import side**: 2025 regas utilisation for 17 countries, EU terminal utilisation for 2021–Q1 2026, and the 13 European FSRUs started or due since 2022.
7. **Voyage calculator**: route any plant to any terminal over the map's sea lanes, open or close Hormuz, the Red Sea, Panama and the Arctic, and compare distance, days, ships needed and freight. The charter default is the latest sourced spot rate and the Panama toll is the ACP tariff.
8. **Arbitrage**: where a US FOB cargo goes, given JKM, TTF, freight and the canal.
9. The timeline, then the primer, glossary and conversions.

Data is in `data/lng.json`, `data/prices.json` and `data/fleet.json`. Leg-level splits and 2026 run-rates are estimates, marked ≈.

### Agriculture (`agri.html`)

![Agriculture page: soy legs on the globe](docs/img/agri-desktop.jpg)

On a phone the page is one column, and each chart is redrawn at the screen's width:

<img src="docs/img/agri-phone.jpg" alt="Agriculture page on a phone" width="260">

A zoomable globe of seaborne soy, corn, wheat and fertiliser: 39 shipping legs between 41 hubs, 9 chokepoints, 15 crop regions, 5 grain-port anchorages and 26 dated 2026 events. A commodity filter (All, Soy, Corn, Wheat, Fertiliser) and a **2025 baseline / 2026** toggle show what the Hormuz closure, Panama's draft limits and the Black Sea attacks did to each leg: rerouted legs take their 2026 path, halted ones turn dashed grey. Each leg is one figure exactly as its source publishes it, with its year and whether the exporter or the importer reported it. Legs with no publishable tonnage are drawn thin and dashed, as a direction only.

![The same page in the 2026 scenario, with the US Gulf to China soy leg selected](docs/img/agri-2026.jpg)

The sections below the globe, each with its own "as of" date, source and licence under the chart, and a table view behind it:

1. **The chain**: trace a tonne of soybeans from the farm to Shanghai on four routes (US Davenport by barge, Mato Grosso to Santos by truck or by rail, and to Santarem), with a quarter picker. Each step shows USDA AMS's published cost; US landed cost is the sum of two USDA figures, and an "incl. tariff" figure (≈, estimate) is landed cost × (1 + China's tariff rate): the rate on US soy for the US route, the inferred 3% base rate for the Brazil routes. The US ocean step links to the voyage calculator. A sourced crop calendar follows.

   ![Chain section](docs/img/agri-chain.jpg)

2. **What moves prices**: a map of 18 drivers (weather, stocks, area, demand, energy, fertiliser, freight, tariffs, the Brazilian real and more) with +/- arrows, three feedback loops, and each driver's latest reading from the page's data. It teaches the structure; it makes no price call and no forecast.

   ![Drivers section, with the Brazilian real driver selected](docs/img/agri-drivers.jpg)

3. **Who exports, who imports**: USDA PSD balance sheets per crop and FAOSTAT fertiliser exporters.
4. **Prices** (World Bank Pink Sheet, monthly since 2020) and a fertiliser affordability ratio (urea price divided by maize price, back to 2000).

   ![Prices section](docs/img/agri-prices.jpg)

5. **Freight**: USDA US Gulf and Pacific Northwest to Japan rates since 2015 and the latest weekly fixtures.
6. **Chokepoint traffic** (IMF PortWatch dry-bulk transits against each chokepoint's 2023 average) and the 2022-23 Black Sea Grain Initiative.
7. **Rivers**: Mississippi and Paraná levels against their historical range.
8. **Crop health from space**: NOAA's Vegetation Health Index per growing region, the US Drought Monitor, and three satellite layers for the globe (the VHI map and two Copernicus drought anomalies).

   ![Crop health section](docs/img/agri-crop-health.jpg)

9. **Ships waiting at anchor**, counted from Sentinel-1 radar at five grain ports, with the method's limits stated next to the chart.
10. **Voyage calculator**: any export hub to any import hub over the map's sea lanes, with the Panama, Suez/Red Sea, Bosporus and Hormuz passages switchable, distance, days, freight and the Panama toll.

   ![Voyage calculator](docs/img/agri-voyage.jpg)

11. **Origin switch**: what separates US from Brazilian soy on the way to China (freight, the Panama toll or extra Cape days, and China's tariff on US soy). FOB prices are not compared: no open, licensed Brazil FOB price exists.
12. The 2026 timeline, glossary, unit conversions, and the **Data and method** section, which lists every source with its licence and last-fetch status.

Hand-curated data is in `data/agri.json`; the fetched files are in `data/agri/`. Estimates are marked ≈.

## Using it

- **Globe.** Drag to rotate. Scroll, pinch or use **+ / −** to zoom. Hover for details. Click a line, marker or list row to focus on it, and click it again to deselect.
- **Search** (LNG page). The box above the lists finds any plant, terminal, leg, chokepoint, 2026 event or project by name, country, owner or type: try "qatar", "fsru" or "golden pass". Use ↑/↓ to move through the results, Enter to fly there and Esc to close.

  ![Search](docs/img/lng-search.jpg)

- **Table view.** Every chart on the LNG page has a **Show as table** toggle underneath it. The table holds the same numbers with their sources, so you can read a value without hovering, use it with a screen reader, or paste it into a spreadsheet.
- **Keyboard.** Tab reaches every list row, card and voyage-table row. Enter or Space selects, and ↑/↓ moves between rows. In the tab strips, ←/→, Home and End switch tabs. Focus stays on the row you selected while the list redraws.
- **Print briefing.** The **print briefing** button (or Ctrl/Cmd+P) prints a light layout without the controls. On the LNG page it includes the KPIs, the globe as you left it, the selected item's detail, every chart, the voyage and arbitrage results, the timeline and the primer. A header line stamps the date and the link to the exact view. "Save as PDF" gives you a handout.

  <img src="docs/img/lng-print.jpg" alt="First page of the printed LNG briefing" width="420">

### Deep links

The address bar always mirrors the current view, so you can copy it, or use **Copy link to this view** in the detail panel, to share exactly what you are looking at. Opening a link restores the view. Editing the hash in an open tab moves the view too. Unknown values are dropped.

| Page | Hash | Opens |
|---|---|---|
| `lng.html` | `#leg=us-europe` | a shipping leg (ids as in `data/lng.json` → `legs`) |
| | `#plant=sabine-pass`, `#terminal=dahej`, `#project=golden-pass-t1-t2` | a plant, terminal or project, by name slug (a bracketed suffix can be left off: `#plant=ras-laffan`) |
| | `#choke=hormuz` | a chokepoint |
| | `#event=3` | the 3rd 2026 event, counting oldest first (1-based) |
| | `#scenario=2026` | the Oct-2026 view (combine with any of the above using `&`) |
| | `#from=ras-laffan&to=tokyo-bay-terminals&open=hormuz,panama` | the voyage calculator with that route drawn and those passages open (`open=none` closes them all) |
| `agri.html` | `#leg=brazil-china-soy` | a shipping leg (ids as in `data/agri.json` → `legs`) |
| | `#hub=santos`, `#choke=hormuz`, `#region=mato-grosso`, `#port=santos` | a hub, chokepoint, crop region or anchorage |
| | `#event=strait-of-hormuz-closes` | a 2026 event, by its slug id |
| | `#commodity=fert`, `#scenario=2026`, `#layer=vhi` | the filter, the 2026 view, a satellite layer (combine with `&`) |
| | `#from=santos&to=china-east&open=none` | the voyage calculator with that route drawn |
| `index.html` | `#route=gulf-china`, `#choke=hormuz` | a main-flows route or chokepoint |
| | `#disruption=redsea-2026` | a disruption, in the Disruptions view |
| | `#disruption=redsea-2026&event=2` | one incident on that disruption's map (1-based) |
| | `#view=disruptions` | the Disruptions view with nothing selected |

On a phone the page stacks into one column: the globe, then the search, lists and detail panel, then the charts. Charts are redrawn at the screen's width so their text stays readable at 390 px.

![LNG page on a phone](docs/img/lng-phone.jpg)

## Agriculture data: sources, licences and refreshing

Every file under `data/agri/` is written by a fetcher in `scripts/agri/` (or `scripts/eo/` for images) and carries its `source`, `licence`, `asOf` (the newest date inside the data, not the fetch date) and `fetchedAt`. `data/agri/manifest.json` records the last fetch of every source, with `status: "ok"` or `"flag"`. The page lists the same manifest under "Data and method".

| Source | Used for | Licence |
|---|---|---|
| USDA FAS PSD Online | exporters, importers, production per crop | CC BY 4.0 |
| Comex Stat, MDIC Brazil | Brazil's flows by destination | CC BY-ND 3.0: figures shown exactly as returned, no sums or regroupings |
| Eurostat Comext (DS-045409) | EU imports by partner | reuse with acknowledgement of Eurostat |
| FAOSTAT Detailed Trade Matrix; Fertilizers by Product | other bilateral flows (2024); fertiliser trade | CC BY 4.0 |
| USGS Mineral Commodity Summaries 2026; FAO Information Note, 15 Mar 2026 | fertiliser shares | public domain; CC BY 4.0 |
| World Bank Commodity Markets (Pink Sheet) | monthly prices, Brent crude and natural gas (the Europe series breaks in Apr 2015) | CC BY 4.0 |
| USDA AMS soybean transportation costs (agtransport.usda.gov, datasets g9w7-d2kh and j7xv-dz9h) | the chain's cost per step, quarterly | Public domain (US government work, USDA AMS Transportation Services Division) |
| FRED DEXBZUS (Federal Reserve H.10) | Brazilian real per US dollar | Public domain (Board of Governors of the Federal Reserve System, H.10, via FRED) |
| USDA AMS Grain Transportation Report (agtransport.usda.gov) | ocean freight rates and fixtures | US public domain; the rates are third-party data (O'Neil Commodity Consulting / World Perspectives, Maritime Research) republished by USDA |
| IMF PortWatch | chokepoint transits | non-commercial use with attribution "IMF PortWatch" |
| Black Sea Grain Initiative vessel movements (JCC, via HDX) | 2022-23 shipments | CC BY |
| USGS NWIS; INA Argentina | river levels | USGS public domain; INA publishes no licence, shown as cited government data |
| NOAA STAR Vegetation Health | crop health, satellite layer | US public domain; NOAA labels it experimental |
| MODIS land cover MCD12Q1 (NASA LP DAAC); SEDAC Croplands 2000 | cropland masks for the crop-health layer | NASA open data, no use restrictions; SEDAC free use with attribution |
| US Drought Monitor | Corn Belt drought | free with the credit line: produced by NDMC-UNL, USDA, NOAA and NASA; "Data courtesy of NDMC, via https://droughtmonitor.unl.edu" |
| Copernicus GDO (JRC) | vegetation and soil moisture anomaly layers | CC BY 4.0 |
| Sentinel-1 via Microsoft Planetary Computer | ships at anchor | "Contains modified Copernicus Sentinel data 2026" |
| 2026 events and tariffs | event list, tariff steps | cited per entry with its URL |

Not used: UN Comtrade, IGC, AMIS, Baltic Exchange, IFASTAT, Global Fishing Watch (redistribution restricted, permission needed, no stated terms or paid licence); GEOGLAM crop monitor images are linked, never copied.

To refresh:

```
npm run agri:fetch   # every numeric source, one after another; a failing source is flagged, not guessed around
npm run agri:eo      # the satellite layers and anchorage counts (needs Python, see below)
npm test             # validate, unit tests, browser smoke tests
```

`npm run agri:fetch` exits 1 when a source 404s, comes back empty or changes shape. That is the **FLAG rule**: the fetcher records `status: "flag"` and the reason in the manifest, appends a FLAG line to `docs/BUILD_LOG.md`, and leaves the previous output file in place, so the page keeps showing the old data with its own as-of date. Nothing is retried against a guessed alternative.

`npm run agri:eo` needs a POSIX shell (Linux, macOS or WSL; the npm script uses shell variables and does not run in Windows cmd or PowerShell) and Python 3 with the packages in `scripts/eo/requirements.txt` (numpy, rasterio, Pillow, scipy, pytest). Set up a virtual environment once; the script uses it when present and falls back to `python3`:

```
python3 -m venv scripts/eo/.venv
scripts/eo/.venv/bin/pip install -r scripts/eo/requirements.txt
npm run agri:eo
```

The images are committed PNGs of 200 kB or less under `data/agri/eo/`; the raw downloads go to `data/agri/raw/` (gitignored).

**Optional API key.** USDA's GATS service (US exports by destination) needs a free api.data.gov key. No fetcher uses it yet: US legs currently use FAOSTAT 2024 and say so. If you get a key, put `API_DATA_GOV_KEY=...` in a `.env` file in the repo root (gitignored) and tell the fetcher's author; nothing reads it today and no key is committed.

## Running it locally

This is a static page with no build step. Fetching `data/*.json` over `file://` is blocked by the browser's CORS policy, so serve it over HTTP:

```
python -m http.server 8080
# then open http://localhost:8080
```

## Testing

Three checks, all run by `npm test` (Node 18+):

```
npm install
npx playwright install chromium   # skip if a Chromium is already installed for Playwright
npm test            # = npm run validate && npm run test:unit && npm run smoke
npm run test:unit   # fetcher parsers and derived-file checks, no browser, no network
npm run validate    # data checks only, no browser, ~1 s
npm run shots       # the smoke tests, also refreshing the README images in docs/img/
```

If the Chromium installed on your machine doesn't match the pinned Playwright build, point the tests at it: `PW_CHROMIUM=/path/to/chrome npm run smoke`.

**Data validation.** `scripts/validate.mjs` checks the four data files and exits non-zero on any error:

- **Schema:** required fields on every leg, plant, terminal, project, chokepoint, event, zone and route; unique ids; every named point in a leg path or `extraLanes` exists in `points`; lat/lon in range; dates are `YYYY-MM-DD`.
- **Allowed values:** leg statuses, event types, zone kinds, project groups, severities and route sizes must match the ones the pages can draw. These sets are read from `lng.js` and `app.js` (`STATUS`, `EVENT`, `ZONE_STYLE`, `GROUP`, `SEV_HEX`, `SIZE_WIDTH`), so they don't drift.
- **Deep links:** plant, terminal and project names must give unique link slugs within their kind.
- **Main flows:** every route has a `flow` with a positive value in its commodity's unit (mb/d for crude and products, Mt for LNG), a period, a basis and a source. Each commodity's routes add up to no more than 100% of its seaborne total. Every LNG route equals the sum of the `lng.json` legs it names (±0.05 Mt), and the LNG total matches `globalTrade2025Mt`. Chokepoint oil flows are sourced and below the seaborne oil total.
- **Sources:** every event on both pages, every LNG leg and chokepoint, and every main-page route and chokepoint needs a `source`.
- **Map layer:** every route in `disruptions.json` must keep `focus`, `events`, `zones` and `regions`, so a weekly refresh can't silently drop them.
- **Prices:** `data/prices.json` months are consecutive `YYYY-MM`, and every price is a positive $/MMBtu value with its Pink Sheet edition. Every JKM print and storage point has a date and source, storage values are percentages, and the 2026 storage series is in date order.
- **Regas capacity:** `regasCapacity` in `data/lng.json`.
  - Every country capacity has a unit (Mtpa or bcm), an as-of date, a confidence level and a source, plus 2025 imports to divide by, and its implied utilisation must be between 5% and 105%.
  - EU utilisation points and FSRUs need sources. FSRUs must be in start order since 2022, with statuses from `FSRU_STATUS` in `lng.js`.
  - A terminal that gives a `capacity` must also give `capacityMtpa` and `capacitySource`.
- **Fleet:** `data/fleet.json`.
  - Charter prints are dated, ascending, sourced and in $/day, with at least one Atlantic and one Pacific print.
  - Delivery years are consecutive, with integer counts and sources. Fleet snapshots are dated and sourced.
  - The Panama toll is a $/m³ rate with a source, and the Suez figure is flagged as an estimate.
- **Totals:** LNG legs sum to no more than world trade (427.9 Mt). The exporter, importer and import-region tables each sum to it (±0.15 Mt for rounding).
- **Router:** rebuilds the voyage calculator's sea-lane graph.
  - With all passages open, every plant reaches every terminal (1,634 pairs).
  - No asset sits more than 600 nm from a lane.
  - With Hormuz closed, Ras Laffan→Tokyo has no route while Sabine Pass→Tokyo still does.

**Browser smoke tests.** `tests/smoke.mjs` uses Playwright with headless Chromium. It serves the folder on a local port and loads all three pages at 1440×900 and 390×844. It fails on any console error, failed request, horizontal overflow or broken expectation. CDN scripts and map files are served from `node_modules` (same pinned versions), so it runs offline. Screenshots and a sample briefing PDF land in `tests/screenshots/` (gitignored).

On every run, it:

- Checks the shared top nav, the main page's route labels (no overlaps, one label per selected route), the route and chokepoint detail panels, and every disruption.
- Clicks through the LNG page: the scenario toggle, every tab and a sample of rows, zoom, layer toggles, the voyage calculator, the charter-rate and arbitrage presets, and the price, fleet and regas charts with their tooltips.
- Opens deep links of every kind on both pages, and checks that selections, voyage changes and pasted hashes keep the URL in sync and that unknown values are dropped.
- Opens every `lng.html#…` link quoted in `docs/BRIEFING.md` and every `agri.html#…` link in `docs/AGRI_BRIEFING.md`, and checks that each still resolves.
- Checks the Agriculture page against its data files: every manifest source with its licence appears in "Data and method", every chart has an "as of" date, and the satellite layer stays aligned with the globe.
- Checks that switching the main page back to Main flows resets the zoom, and that chokepoint names aren't cut off at the globe's edge.
- Runs a search with the keyboard (type, ↑/↓, Enter, Esc, no match).
- Moves through tabs and rows with the keyboard and checks that focus survives a redraw.
- Checks that every chart has exactly one non-empty table view and that it survives a resize.
- Emulates print media: white page, controls hidden, the dated link in the header, and no overflow at A4 width.

**CI.** `.github/workflows/ci.yml` runs both on every push and pull request (Node 20, Ubuntu) and uploads the screenshots as a build artifact.

## How it's built

Plain D3 v7 and vanilla JS, with no framework and no bundler. CDN scripts are pinned to exact versions.

- `index.html` + `app.js`: an orthographic globe with land from `world-atlas`. Routes are great-circle-interpolated arcs. It has drag-to-rotate, zoom and click-to-highlight, plus the disruption map layers.
- `lng.html` + `lng.js`: the LNG globe, charts, calculators, search, deep links and table views. Colours are defined once as tokens in each page's `:root` and mirrored as literal hexes for SVG attributes. The print stylesheet lives in each page's `<style>` block.
- `data/flows.json`: the baseline map, covering commodities, chokepoints, routes and the glossary, each cited.
  - `seaborneTotals` holds the denominators for the shares: crude ≈44 mb/d (derived from IEA's Hormuz share), products ≈31.5 mb/d (derived from IEA OMR), LNG 427.9 Mt (GIIGNL) and all oil 79.8 mb/d (EIA).
  - Each route's `flow` gives `value`, `unit`, `period`, `basis` (what is counted, and the arithmetic when derived), `source`, and `approx` for estimates. LNG routes also list the `legs` of `data/lng.json` they sum.
- `data/disruptions.json`: the 2026 disruptions: chokepoints, routes, severities, summaries and sources, each dated. Each disruption also carries its own map layer, shown when you select it:
  - `focus` sets where the globe zooms.
  - `events` are dated incidents with a location. Each is typed as `attack`, `strike`, `seizure`, `blockade`, `restriction`, `policy`, `response` or `info`, with its own icon and a source. `approx: true` marks a location that wasn't published exactly. An event with no `lat`/`lon` still appears in the timeline.
  - `zones` are shaded areas (a `polygon` of `[lon, lat]` points or a `circle` of `[lon, lat, radiusDeg]`) with a short on-map `label`.
  - `regions` are sea and country names, placed with collision avoidance.
- `data/lng.json`, `data/prices.json`, `data/fleet.json`: the LNG page's data, with a source on every value.
- `agri.html` + `agri.js` + `agri-voyage.js`: the Agriculture globe, charts, voyage calculator, satellite layers and search, on the same pattern as the LNG page. Data: `data/agri.json` (hand-curated, a source on every figure) and `data/agri/*.json` (written by the fetchers).

Routes are categorised by severity (`critical` / `high` / `moderate`, red→orange→yellow), or marked `structural` (purple) when the story is a demand-side shift rather than a transport disruption. A route can carry an `avoidedWaypoints` path (the route everyone used to take, drawn dashed) alongside its real `waypoints` path. The Red Sea entry is the clearest example.

## Keeping it current

`data/disruptions.json` is refreshed weekly on `main` by a scheduled job that re-searches chokepoint and trade-flow news and rewrites the file. The pages never need to change for a data refresh. A refresh must keep each route's `focus`, `events`, `zones` and `regions` fields, adding new events rather than dropping the map layer. Run `npm run validate` after a refresh: it fails if a route loses those fields or an event has no source. The LNG timeline is sorted by date when drawn, so new entries can be appended anywhere.

Development runs nightly on the `lng-supply-chain` branch. `docs/NIGHTLY_PLAN.md` lists the tasks, and `docs/BUILD_LOG.md` records what each run changed, its sources and its open issues.

## Known limitations

- **Not built from AIS vessel-tracking data.** Waypoints are illustrative routing: real ports and chokepoints joined by straight great-circle legs, not an actual shipping-lane dataset. That is enough to explain the trade flows; it is not a substitute for real freight tracking.
- **Leg splits and 2026 run-rates are estimates.** Several oil route volumes are derived from shares × totals. Each one's `basis` field shows the arithmetic.

First built in Oct 2026 as a chemicals/plastics sketch while preparing for Tricon Energy's Commercial Development Program. Rebuilt on 2026-10-07 around energy flows, as a way to learn the map and for commodity-trading applications.
