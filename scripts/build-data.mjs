// Builds data/snapshot.json so the site loads instantly without anyone needing a TBA key.
// Usage: TBA_KEY=xxxx M13_KEY=m13_live_xxxx node scripts/build-data.mjs [previous-snapshot.json]
// If a source (Statbotics, TBA) is down, that part is copied from the previous snapshot instead,
// so a bad day for an API never ships a site without data.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import {
  YEARS,
  fetchStatboticsYear,
  fetchMatch13Year,
  fetchTbaYear,
  fetchDistrictRosters,
  fetchEventNames,
} from '../js/api.js';
import { REGION_YEAR, REGIONS } from '../js/regions.js';

let prev = null;
if (process.argv[2]) {
  try {
    prev = JSON.parse(await readFile(process.argv[2], 'utf8'));
    console.log('Previous snapshot:', JSON.stringify(prev.meta));
  } catch (e) {
    console.log('No usable previous snapshot:', e.message);
  }
}
const keep = (what, fields, metaFields) => {
  if (!prev?.meta?.[metaFields[0]]) {
    console.log(`  …and no previous ${what} to fall back on.`);
    return;
  }
  for (const f of fields) out[f] = prev[f];
  for (const m of metaFields) out.meta[m] = prev.meta[m];
  console.log(`  …kept previous ${what} from ${prev.meta[metaFields[0]]}.`);
};

const out = {
  info: {},
  epa: {},
  opr: {},
  awards: {},
  districts: null,
  meta: { epaAt: null, tbaAt: null, tbaYears: [], regionsAt: null },
};

try {
  const info = {},
    epa = {};
  for (const y of YEARS) {
    process.stdout.write(`Statbotics ${y}… `);
    const r = await fetchStatboticsYear(y);
    Object.assign(info, r.info);
    epa[y] = r.epa;
    console.log(Object.keys(r.epa).length, 'teams');
  }
  Object.assign(out, { info, epa });
  out.meta.epaAt = new Date().toISOString();
} catch (e) {
  console.log(`\nStatbotics failed: ${e.message}`);
  keep('EPA', ['info', 'epa'], ['epaAt']);
}

// Match 13 xP (match13.com): a second rating source, and the fallback when Statbotics is down.
const m13Key = process.env.M13_KEY;
if (m13Key) {
  try {
    const epaM13 = {};
    for (const y of YEARS) {
      process.stdout.write(`Match 13 ${y}… `);
      epaM13[y] = await fetchMatch13Year(y, m13Key, out.epa?.[y] || {});
      console.log(Object.keys(epaM13[y]).length, 'teams');
    }
    out.epaM13 = epaM13;
    out.meta.m13At = new Date().toISOString();
  } catch (e) {
    console.log(`\nMatch 13 failed: ${e.message}`);
    keep('Match 13 ratings', ['epaM13'], ['m13At']);
  }
} else {
  console.log('M13_KEY not set — keeping previous Match 13 ratings if any.');
  keep('Match 13 ratings', ['epaM13'], ['m13At']);
}
if (!out.meta.epaAt && out.meta.m13At) {
  // No Statbotics data at all: run on Match 13 ratings. Team names come from TBA below if possible.
  console.log('Using Match 13 ratings as the EPA data.');
  out.epa = out.epaM13;
  out.meta.epaAt = out.meta.m13At;
  out.meta.epaFrom = 'match13';
}

const key = process.env.TBA_KEY;
if (key) {
  try {
    const opr = {},
      awards = {},
      points = {};
    for (const y of YEARS) {
      process.stdout.write(`TBA ${y}… `);
      const r = await fetchTbaYear(y, key, null, y >= 2025); // event points for the formula check
      opr[y] = r.opr;
      awards[y] = r.awards;
      if (Object.keys(r.points).length) points[y] = r.points;
      console.log(
        Object.keys(r.opr).length,
        'OPR teams,',
        Object.keys(r.awards).length,
        'award winners,',
        Object.keys(r.points).length,
        'with event points',
      );
    }
    Object.assign(out, { opr, awards, points: { ...prev?.points, ...points } });
    out.meta.tbaAt = new Date().toISOString();
    out.meta.tbaYears = [...YEARS];
  } catch (e) {
    console.log(`\nTBA OPR/awards failed: ${e.message}`);
    keep('OPR & awards', ['opr', 'awards', 'points'], ['tbaAt', 'tbaYears']);
  }
  try {
    out.districts = await fetchDistrictRosters(REGION_YEAR, key);
    out.meta.regionsAt = new Date().toISOString();
    for (const [c, d] of Object.entries(out.districts))
      console.log(`District ${REGION_YEAR}${c} (${d.name}): ${d.teams.length} teams`);
  } catch (e) {
    console.log(`TBA district rosters failed: ${e.message}`);
    keep('district rosters', ['districts'], ['regionsAt']);
  }
  try {
    out.eventNames = await fetchEventNames(REGION_YEAR, key);
    const codes = Object.values(REGIONS).flat(),
      missing = codes.filter((c) => !out.eventNames[c]);
    console.log(
      `Event names: ${Object.keys(out.eventNames).length}${missing.length ? `; no name for ${missing.join(', ')}` : ''}`,
    );
  } catch (e) {
    console.log(`TBA event names failed: ${e.message}`);
  }
} else {
  console.log('TBA_KEY not set — keeping previous OPR, awards and district rosters if any.');
  keep('OPR & awards', ['opr', 'awards', 'points'], ['tbaAt', 'tbaYears']);
  keep('district rosters', ['districts'], ['regionsAt']);
}

if (!out.eventNames && prev?.eventNames) out.eventNames = prev.eventNames;
if (!out.meta.epaAt) {
  console.error('No EPA data at all — not writing a snapshot.');
  process.exit(1);
}
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/snapshot.json', import.meta.url), JSON.stringify(out));
console.log('Wrote data/snapshot.json');
