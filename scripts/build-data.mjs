// Builds data/snapshot.json so the site loads instantly without anyone needing a TBA key.
// Usage: TBA_KEY=xxxx node scripts/build-data.mjs   (TBA part is skipped if TBA_KEY is unset)
import { writeFile, mkdir } from 'node:fs/promises';
import { YEARS, fetchStatboticsYear, fetchTbaYear, fetchRegionRosters, fetchDistrictRosters } from '../js/api.js';
import { REGIONS, REGION_YEAR } from '../js/regions.js';

const out = { info: {}, epa: {}, opr: {}, awards: {}, regions: null, meta: { epaAt: null, tbaAt: null, tbaYears: [], regionsAt: null } };
for (const y of YEARS) {
  process.stdout.write(`Statbotics ${y}… `);
  const { info, epa } = await fetchStatboticsYear(y);
  Object.assign(out.info, info);
  out.epa[y] = epa;
  console.log(Object.keys(epa).length, 'teams');
}
out.meta.epaAt = new Date().toISOString();

const key = process.env.TBA_KEY;
if (key) {
  for (const y of YEARS) {
    process.stdout.write(`TBA ${y}… `);
    const { opr, awards } = await fetchTbaYear(y, key);
    out.opr[y] = opr;
    out.awards[y] = awards;
    console.log(Object.keys(opr).length, 'OPR teams,', Object.keys(awards).length, 'award winners');
  }
  out.meta.tbaAt = new Date().toISOString();
  out.meta.tbaYears = [...YEARS];
  out.regions = await fetchRegionRosters(REGION_YEAR, REGIONS, key);
  out.districts = await fetchDistrictRosters(REGION_YEAR, key);
  out.meta.regionsAt = new Date().toISOString();
  for (const [c, d] of Object.entries(out.districts)) console.log(`District ${REGION_YEAR}${c} (${d.name}): ${d.teams.length} teams`);
  for (const [r, evs] of Object.entries(out.regions)) {
    const teams = new Set(Object.values(evs).flat());
    const empty = Object.entries(evs).filter(([, t]) => !t.length).map(([c]) => c);
    console.log(`Region ${r}: ${teams.size} teams${empty.length ? ` (no ${REGION_YEAR} roster yet: ${empty.join(', ')})` : ''}`);
  }
} else {
  console.log('TBA_KEY not set — skipping OPR & awards.');
}

await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/snapshot.json', import.meta.url), JSON.stringify(out));
console.log('Wrote data/snapshot.json');
