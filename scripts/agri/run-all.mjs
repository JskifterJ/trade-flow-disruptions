// npm run agri:fetch: runs every fetcher in turn. Each one handles its own FLAGs (manifest, build log, exit
// code 1) and leaves its previous output in place, so one broken source never stops the others.
import { run as psd } from './psd.mjs';
import { run as fert } from './fert.mjs';
import { run as prices } from './prices.mjs';
import { run as freight } from './freight.mjs';
import { run as portwatch } from './portwatch.mjs';
import { run as bsgi } from './bsgi.mjs';
import { run as rivers } from './rivers.mjs';
import { run as vhi } from './vhi.mjs';
import { run as usdm } from './usdm.mjs';
import { run as soycost } from './soycost.mjs';
import { run as fx } from './fx.mjs';

const fetchers = { psd, fert, prices, freight, portwatch, bsgi, rivers, vhi, usdm, soycost, fx };
for (const [name, run] of Object.entries(fetchers)) {
  console.log(`— ${name}`);
  await run();
}
if (process.exitCode) console.error('\nOne or more sources flagged: see data/agri/manifest.json and docs/BUILD_LOG.md.');
