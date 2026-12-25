// Team pools: 2027 regions, districts, and keeping saved lists in step with their roster.
import { YEARS } from './api.js?v=__BUILD__';
import { REGION_ROSTERS } from './region-rosters.js?v=__BUILD__';
import { REGION_YEAR } from './regions.js?v=__BUILD__';
import { scoreTeams } from './scoring.js?v=__BUILD__';
import { toast } from './dom.js?v=__BUILD__';
import { recompute } from './list-view.js?v=__BUILD__';
import { touch } from './lists.js?v=__BUILD__';
import { isGone, pickCount } from './picks.js?v=__BUILD__';
import { ratingData, state } from './store.js?v=__BUILD__';

// District of a team in a given season (falls back to latest-known district for older cached data).
export const teamDistrict = (team, year) =>
  state.data.epa[year]?.[team]?.[9] ?? (year === YEARS.at(-1) ? state.data.info[team]?.[3] : null) ?? null;

export function districtTeams(code, year) {
  if (year === REGION_YEAR) return [...(state.data.districts?.[code]?.teams || [])];
  return Object.entries(state.data.epa[year] || {})
    .filter(([t, v]) => v[7] > 0 && teamDistrict(t, year) === code)
    .map(([t]) => +t)
    .sort((a, b) => a - b);
}

// District seasons that didn't really happen (Israel 2026 was disrupted by war).
export const SKIP_DISTRICTS = { 2026: ['isr'] };

// Final league region lists (frozen; see scripts/freeze-regions.mjs).
export function regionTeams(region) {
  return Object.keys(REGION_ROSTERS[region] || {})
    .map(Number)
    .sort((a, b) => a - b);
}

// A team's plays in a region: 1-Play or 2-Play (0 if it isn't in that region).
export const regionCount = (team, region) => REGION_ROSTERS[region]?.[team]?.[0] || 0;

// team -> its 2027 region, plays and known event codes
export function teamRegionEvents(team) {
  const out = [];
  for (const [region, teams] of Object.entries(REGION_ROSTERS)) {
    const e = teams[team];
    if (e) out.push({ region, count: e[0], codes: e[1] });
  }
  return out;
}

// "nybu" -> its regional's name when TBA has one, else the code.
export const eventName = (c) => state.data.eventNames?.[c] || c;

// { team: plays } for a region pool, so 2-Play teams get the multiplier; null for other pools.
export const poolPlays = (pool) =>
  pool?.type === 'region' && REGION_ROSTERS[pool.value]
    ? Object.fromEntries(Object.entries(REGION_ROSTERS[pool.value]).map(([t, [n]]) => [t, n]))
    : null;

// Region lists saved before the league sheet changed can hold teams that moved
// regions or miss teams that moved in. Picked teams are never dropped.
// The current roster for a list's pool: league-sheet regions, or TBA's 2027 district rosters.
function poolRoster(l) {
  if (l.pool?.type === 'region') return REGION_ROSTERS[l.pool.value] || null;
  const m = l.pool?.type === 'district' && /^(\d{4})(\w+)$/.exec(String(l.pool.value));
  if (!m || +m[1] !== REGION_YEAR) return null;
  const teams = state.data.districts?.[m[2]]?.teams;
  return teams?.length ? Object.fromEntries(teams.map((t) => [t, true])) : null;
}

export function rosterDiff(l) {
  const roster = poolRoster(l);
  if (!roster) return null;
  const inList = new Set(l.order);
  return {
    add: Object.keys(roster)
      .map(Number)
      .filter((t) => !inList.has(t)),
    drop: l.order.filter((t) => !roster[t] && !pickCount(l, t)),
  };
}

export function syncRoster(l) {
  const d = rosterDiff(l);
  if (!d) return;
  const drop = new Set(d.drop);
  l.order = l.order.filter((t) => !drop.has(t));
  const plays = poolPlays(l.pool);
  const sc = new Map(
    scoreTeams([...l.order, ...d.add], ratingData(), state.scoring, state.awards, plays).map((r) => [
      r.team,
      r.score ?? -1,
    ]),
  );
  for (const t of d.add.sort((a, b) => sc.get(b) - sc.get(a))) {
    const i = l.order.findIndex((u) => !isGone(l, u) && sc.get(u) < sc.get(t));
    l.order.splice(i < 0 ? l.order.length : i, 0, t);
  }
  touch(l);
  recompute();
  toast(
    `Synced to the current ${l.pool.type === 'region' ? 'league region list' : 'district roster'}: +${d.add.length}, −${d.drop.length}`,
  );
}
