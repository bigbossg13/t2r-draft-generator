// Data access for Statbotics (EPA) and The Blue Alliance (OPR, awards, event rosters).
// Works in the browser and in Node 18+ (used by scripts/build-data.mjs).

export const YEARS = [2023, 2024, 2025, 2026];
export const GAME_TYPES = {
  2023: 'pnp', // Charged Up
  2024: 'shooter', // Crescendo
  2025: 'pnp', // Reefscape
  2026: 'shooter', // Rebuilt
};
export const GAME_NAMES = { 2023: 'Charged Up', 2024: 'Crescendo', 2025: 'Reefscape', 2026: 'Rebuilt' };
export const DISTRICT_NAMES = {
  ca: 'California', chs: 'Chesapeake', fch: 'Chesapeake', fim: 'Michigan', fin: 'Indiana', fit: 'Texas',
  fma: 'Mid-Atlantic', fnc: 'North Carolina', fsc: 'South Carolina', isr: 'Israel', ne: 'New England',
  ont: 'Ontario', pch: 'Peachtree', pnw: 'Pacific Northwest', tx: 'Texas', win: 'Wisconsin',
};

const SB = 'https://api.statbotics.io/v3';
const TBA = 'https://www.thebluealliance.com/api/v3';
const M13 = 'https://actions.match13.com/v1';

// Event types we count for OPR (skip offseason 99 and preseason 100).
const OFFICIAL_EVENT_TYPES = new Set([0, 1, 2, 3, 4, 5, 6]);

async function getJSON(url, headers = {}, tries = 4) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers });
      if (res.status === 401) throw Object.assign(new Error(`${url.includes('match13') ? 'Match 13' : 'TBA'} rejected the API key (401).`), { fatal: true });
      if (res.status === 429) { const w = +res.headers.get('retry-after') || 30; await new Promise((r) => setTimeout(r, Math.min(w, 120) * 1000)); throw new Error(`Rate limited (429) for ${url}`); }
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (e.fatal) throw e;
      await new Promise((r) => setTimeout(r, 750 * (i + 1)));
    }
  }
  throw lastErr;
}

async function pool(items, limit, fn, onTick) {
  let i = 0, done = 0;
  const out = new Array(items.length);
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
      done++;
      onTick?.(done, items.length);
    }
  });
  await Promise.all(workers);
  return out;
}

const r2 = (x) => (x == null || Number.isNaN(x) ? null : Math.round(x * 100) / 100);

/**
 * EPA for every team in a season.
 * Returns { info: {team: [name, state, country, district, rookieYear]},
 *           epa:  {team: [total, norm, percentile(0-1), auto, teleop, endgame, winrate, matches, rank, district]} }
 */
export async function fetchStatboticsYear(year, onProgress) {
  const info = {}, epa = {};
  for (let offset = 0; ; offset += 1000) {
    const page = await getJSON(`${SB}/team_years?year=${year}&limit=1000&offset=${offset}`);
    if (!page || !page.length) break;
    for (const t of page) {
      const e = t.epa || {};
      const b = e.breakdown || {};
      const rank = e.ranks?.total || {};
      info[t.team] = [t.name, t.state, t.country, t.district, t.rookie_year];
      epa[t.team] = [
        r2(e.total_points), r2(e.norm), r2(rank.percentile),
        r2(b.auto_points), r2(b.teleop_points), r2(b.endgame_points),
        r2(t.record?.winrate), t.record?.count ?? 0, rank.rank ?? null, t.district || null,
      ];
    }
    onProgress?.(Object.keys(epa).length);
    if (page.length < 1000) break;
  }
  return { info, epa };
}

/**
 * Match 13 xP ratings for a season (match13.com). Needs an API key and doesn't allow browser
 * (CORS) requests, so only the snapshot build calls this. Rows use the same layout as
 * Statbotics: [xP points, normalized xP, percentile 0-1, auto, teleop, endgame, winrate, matches, rank, district].
 * `sb` (that season's Statbotics rows, if any) fills in winrate, match count and district.
 */
export async function fetchMatch13Year(year, key, sb = {}) {
  const h = { Authorization: `Bearer ${key}` };
  const epa = {};
  for (let page = 1; page; ) {
    const r = await getJSON(`${M13}/years/${year}/teams?limit=1000&page=${page}`, h);
    for (const t of r?.teams || []) {
      const s = sb[t.teamNumber];
      epa[t.teamNumber] = [
        r2(t.xp), r2(t.normXp), r2(t.percentile / 100),
        r2(t.xAuto), r2(t.xTele), r2(t.xEnd),
        s?.[6] ?? null, s?.[7] ?? 1, t.rank ?? null, s?.[9] ?? null,
      ];
    }
    page = r?.nextPage || 0;
  }
  return epa;
}

/**
 * OPR + awards for a season from TBA (one request per event for each).
 * Returns { opr: {team: [maxOPR, avgOPR, events]}, awards: {team: [[awardType, name, eventKey, eventType]]} }
 */
export async function fetchTbaYear(year, key, onProgress) {
  const h = { 'X-TBA-Auth-Key': key };
  const events = (await getJSON(`${TBA}/events/${year}/simple`, h)) || [];
  // Awards come from every event (matches AutoRank, which uses each team's full award history);
  // OPR only from official events.
  const oprAcc = {}, awards = {};
  await pool(events, 8, async (ev) => {
    const [o, a] = await Promise.all([
      OFFICIAL_EVENT_TYPES.has(ev.event_type) ? getJSON(`${TBA}/event/${ev.key}/oprs`, h).catch(() => null) : null,
      getJSON(`${TBA}/event/${ev.key}/awards`, h).catch(() => null),
    ]);
    for (const [tk, v] of Object.entries(o?.oprs || {})) {
      if (v == null || !Number.isFinite(v)) continue;
      const t = tk.replace('frc', '');
      (oprAcc[t] ||= []).push(v);
    }
    for (const aw of a || []) {
      for (const rec of aw.recipient_list || []) {
        if (!rec.team_key) continue;
        const t = rec.team_key.replace('frc', '');
        (awards[t] ||= []).push([aw.award_type, aw.name, ev.key, ev.event_type]);
      }
    }
  }, (d, n) => onProgress?.(d, n));
  const opr = {};
  for (const [t, arr] of Object.entries(oprAcc)) {
    opr[t] = [r2(Math.max(...arr)), r2(arr.reduce((s, x) => s + x, 0) / arr.length), arr.length];
  }
  return { opr, awards };
}

/** Team numbers attending an event. Tries TBA (needs key, covers offseason events), then Statbotics. */
export async function fetchEventTeams(eventKey, key) {
  eventKey = eventKey.trim().toLowerCase();
  if (key) {
    const keys = await getJSON(`${TBA}/event/${eventKey}/teams/keys`, { 'X-TBA-Auth-Key': key });
    if (keys && keys.length) return keys.map((k) => Number(k.replace('frc', ''))).sort((a, b) => a - b);
  }
  const rows = await getJSON(`${SB}/team_events?event=${eventKey}&limit=500`);
  if (rows && rows.length) return rows.map((r) => r.team).sort((a, b) => a - b);
  throw new Error(key ? `No teams found for ${eventKey}.` : `No teams found for ${eventKey} on Statbotics. Offseason events need a TBA key (Settings).`);
}

/**
 * Rosters for a set of regions: { [region]: { [eventCode]: [teamNumbers] } }.
 * Events with no published roster yet come back as empty arrays.
 */
export async function fetchRegionRosters(year, regions, key, onProgress) {
  const h = { 'X-TBA-Auth-Key': key };
  const jobs = Object.entries(regions).flatMap(([region, codes]) => codes.map((code) => [region, code]));
  const out = Object.fromEntries(Object.keys(regions).map((r) => [r, {}]));
  await pool(jobs, 8, async ([region, code]) => {
    const keys = await getJSON(`${TBA}/event/${year}${code}/teams/keys`, h).catch((e) => { if (e.fatal) throw e; return null; });
    out[region][code] = (keys || []).map((k) => Number(k.replace('frc', ''))).sort((a, b) => a - b);
  }, (d, n) => onProgress?.(d, n));
  return out;
}

/** All districts for a season with their rosters: { [code]: { name, teams: [numbers] } }. */
export async function fetchDistrictRosters(year, key, onProgress) {
  const h = { 'X-TBA-Auth-Key': key };
  const list = (await getJSON(`${TBA}/districts/${year}`, h)) || [];
  const out = {};
  await pool(list, 6, async (d) => {
    const keys = await getJSON(`${TBA}/district/${d.key}/teams/keys`, h).catch((e) => { if (e.fatal) throw e; return null; });
    out[d.abbreviation] = { name: d.display_name, teams: (keys || []).map((k) => Number(k.replace('frc', ''))).sort((a, b) => a - b) };
  }, (dn, n) => onProgress?.(dn, n));
  return out;
}

// Event code -> short name ("ohcl" -> "Buckeye"). Last season fills in events TBA hasn't named yet.
export async function fetchEventNames(year, key) {
  const out = {};
  for (const y of [year - 1, year]) {
    for (const e of (await getJSON(`${TBA}/events/${y}`, { 'X-TBA-Auth-Key': key })) || []) {
      const n = (e.short_name || e.name || '').trim();
      if (n) out[e.event_code] = n;
    }
  }
  return out;
}

export async function validateTbaKey(key) {
  const s = await getJSON(`${TBA}/status`, { 'X-TBA-Auth-Key': key }, 1);
  return !!s;
}
