# Agriculture page: planned next work

Status: built 2026-12-14 on branch `agri-next` (stacked on PR #4, `agri-page`), pending J.'s review. Design:
docs/superpowers/specs/2026-12-14-agri-chain-drivers-design.md. The sections below are the original notes; the
open question below was settled in the design: current readings are shown, with no overall call.

**Why:** the site is public. J. wants people to learn how agricultural trade works by
interacting with the page.

## 1. A visual value chain, like the LNG page's
- **Today:** section 1 (`#chain`) is six numbered text cards: Field → Elevator → River or
  rail → Port → Ship → Crusher/mill.
- **LNG pattern to match:** `renderChain()` in `lng.js` draws an icon per step, arrows
  between steps, and a cost row that totals to a delivered cost. The cost row updates live
  from the calculator's sliders.
- **Proposed (option C, not yet confirmed by J.):**
  - a drawn icon for each step;
  - a "trace a tonne" cost row with a switch for US Gulf, US PNW and Brazil (Mato Grosso →
    Santos);
  - the ocean step read from the voyage calculator, so closing Panama there changes the
    chain;
  - each step linking to its evidence on the page: river levels, anchorage counts,
    chokepoint traffic, freight.
- **Alternatives:**
  - A: icons and arrows only;
  - B: icons plus the cost row, without the links.
- **Data to check before relying on it:** USDA AMS quarterly soybean transportation cost
  breakdowns (public domain). As remembered, they give truck, barge or rail, ocean and
  landed-in-Shanghai costs for US Gulf, US PNW and Brazilian routes. Confirm with one fetch
  first.

## 2. A systems diagram of price drivers
- **Centre:** the soy, corn and wheat price.
- **Drivers around it:** weather and crop condition, planted area and yields, stocks,
  demand (China's feed use, biofuels), freight and chokepoints, rivers, fertiliser and
  energy costs, tariffs, and exchange rates (USD, BRL).
- **Arrows:** feedback loops, e.g. drought → lower yield → tighter stocks → higher price →
  more planting next season.
- **Links to evidence:** each driver links to its data on the page. Already covered: VHI
  and drought, USDA PSD, freight, PortWatch, rivers, fertiliser affordability, tariffs,
  prices.
- **Not covered yet:** energy, FX, biofuel demand, planted area.
- **Open question for J. (unanswered):** should the diagram show where each driver stands
  *now*, pushing prices up or down, or only teach the structure without making a call?
  - The concern: the agri-trade-flows v1 nowcast failed its holdout, so a public "prices
    likely up" signal would claim untested skill.
  - Middle option: show current readings without an overall call.

## Next step
Resume the brainstorm, answering the open question first. Then the approaches, a design
doc, J.'s approval, and a plan.
