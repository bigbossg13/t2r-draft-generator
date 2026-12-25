// Live picks from the SLFF draft site (slff.brennanbibic.com). Since Dec 2026 every request needs
// a free API key (ask Brennan on the Fantasy First Discord), sent as X-API-Key. The key lives on
// the team board (or one browser), never in the repo. Each key gets 20 requests a minute. The full draft (team names) is fetched
// once; /api/draft-status/{id} is polled for picks.
const BASE = 'https://slff.brennanbibic.com/api';
let KEY = '';
export const setSlffKey = (k) => {
  KEY = (k || '').trim();
};
export const hasSlffKey = () => !!KEY;

async function get(path) {
  if (!KEY) throw Object.assign(new Error('SLFF needs an API key. Add it in Settings.'), { noKey: true });
  const res = await fetch(`${BASE}${path}`, { headers: { 'X-API-Key': KEY } });
  if (res.status === 401)
    throw Object.assign(new Error("SLFF didn't accept the API key. Check it in Settings."), { noKey: true });
  if (res.status === 403)
    throw Object.assign(new Error('This SLFF API key has been turned off. Ask Brennan for a new one.'), {
      noKey: true,
    });
  if (res.status === 429)
    throw Object.assign(new Error('SLFF rate limit hit, retrying in a minute'), { limited: true });
  if (!res.ok) throw new Error(`SLFF returned ${res.status}`);
  return res.json();
}

export const fetchLeagues = async () => (await get('/leagues')).leagues || [];
export const fetchLeagueDrafts = async (leagueId) => (await get(`/leagues/${leagueId}/drafts`)).drafts || [];

// { name, status, teams: {teamId: {short, name}}, ...status }
export async function fetchDraft(draftId) {
  const d = await get(`/drafts/${draftId}`);
  const teams = {};
  for (const t of d.draftTeams || [])
    teams[t.team_id] = {
      short: t.team_short || t.team?.short_name || '?',
      name: t.team?.friendly_name || t.team_short || '',
      slot: t.slot,
    };
  // This endpoint gives each pick's round, not its number; in a snake that's enough to work it out.
  const order = Object.keys(teams).sort((a, b) => teams[a].slot - teams[b].slot),
    size = order.length;
  const number = (p) => {
    const i = order.indexOf(String(p.assigned_team_id)),
      round = p.assigned_team_slot;
    return i < 0 || round == null ? null : round * size + (round % 2 ? size - i : i + 1);
  };
  const picks = (d.draftPicks || [])
    .filter((p) => p.assigned_team_id != null)
    .map((p) => ({ ...p, pick_number: p.pick_number ?? number(p) }));
  const rounds = (d.draft?.round_counts || []).reduce((a, b) => a + b, 0);
  return { name: d.draft?.draft_name, teams, ...normStatus(d.status, d.current, picks, rounds * size || null) };
}

export async function fetchDraftStatus(draftId) {
  const s = await get(`/draft-status/${draftId}`);
  return normStatus(s.status, s.current, s.picks || [], s.picks_total);
}

function normStatus(status, current, picks, total = null) {
  const byTeam = {}; // FRC team -> [{ by, n }]
  for (const p of picks) {
    const t = +p.pick_id;
    if (!t) continue;
    (byTeam[t] ||= []).push({ by: p.assigned_team_id, n: p.pick_number ?? null });
  }
  return { status, current: current || null, picks: byTeam, made: picks.length, total, at: Date.now() };
}

// Best guess at which draft matches a list: "Midwest" -> "Midwest 2027", "West/Pacific" -> "West+Pacific 2027".
const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/\b20\d\d\b/g, '')
    .replace(/[^a-z0-9]/g, '');
export function suggestDraft(drafts, names) {
  const want = names.map(norm).filter(Boolean);
  return (
    drafts.find((d) => want.includes(norm(d.draft_name))) ||
    drafts.find((d) => want.some((w) => norm(d.draft_name).startsWith(w) || w.startsWith(norm(d.draft_name)))) ||
    null
  );
}

// Draft state another teammate fetched, read back from the team board: keep only the fields and types we expect.
export function cleanShared(v) {
  const num = (x) => (x == null || Number.isNaN(+x) ? null : +x);
  const picks = {},
    teams = {};
  for (const [t, ps] of Object.entries(v.picks || {}))
    if (+t && Array.isArray(ps)) picks[+t] = ps.map((p) => ({ by: num(p.by), n: num(p.n) }));
  for (const [id, t] of Object.entries(v.teams || {}))
    if (+id) teams[+id] = { short: String(t.short ?? '?'), name: String(t.name ?? ''), slot: num(t.slot) };
  const c = v.current;
  return {
    name: String(v.name ?? ''),
    status: String(v.status ?? ''),
    teams,
    picks,
    made: num(v.made) || 0,
    total: num(v.total),
    at: num(v.at) || 0,
    current: c
      ? {
          team_id: num(c.team_id),
          pick_number: num(c.pick_number),
          deadline_utc: c.deadline_utc && !Number.isNaN(Date.parse(c.deadline_utc)) ? String(c.deadline_utc) : null,
        }
      : null,
  };
}
