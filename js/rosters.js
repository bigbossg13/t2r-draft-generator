// Draft rosters: how our picks compare with every other fantasy team's in the linked draft.
import { scoreTeams } from './scoring.js?v=__BUILD__';
import { $, esc, fmt } from './dom.js?v=__BUILD__';
import { poolPlays } from './pools.js?v=__BUILD__';
import { activeList, ratingData, state } from './store.js?v=__BUILD__';

// [{ id, short, name, picks: [{ team, n, score }], total, avg }], strongest first.
export function rosterStandings(d, scoreOf) {
  return Object.entries(d.teams)
    .map(([id, t]) => {
      const picks = Object.entries(d.picks)
        .flatMap(([team, ps]) => ps.filter((p) => p.by === +id).map((p) => ({ team: +team, n: p.n })))
        .sort((a, b) => (a.n ?? 999) - (b.n ?? 999))
        .map((p) => ({ ...p, score: scoreOf(p.team) }));
      const total = picks.reduce((s, p) => s + (p.score || 0), 0);
      return { id: +id, short: t.short, name: t.name, picks, total, avg: picks.length ? total / picks.length : null };
    })
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export function openRosters() {
  const l = activeList(),
    d = l?.slff && state.slff[l.slff.draftId];
  if (!d?.teams) return;
  // Score within the full pool, plus any drafted team the list doesn't have.
  const pool = [...new Set([...l.order, ...Object.keys(d.picks).map(Number)])],
    rows = scoreTeams(pool, ratingData(), state.scoring, state.awards, poolPlays(l.pool)),
    scores = new Map(rows.map((r) => [r.team, r.score]));
  const table = rosterStandings(d, (t) => scores.get(t) ?? null),
    best = Math.max(1, ...table.map((r) => r.total)),
    counts = new Set(table.map((r) => r.picks.length));
  const us = table.findIndex((r) => r.id === l.slff.ourTeam);
  $('#rostersTitle').textContent = `${l.slff.draftName}: rosters so far`;
  $('#rostersNote').textContent = [
    us >= 0 && table[us].picks.length ? `We're ${us + 1} of ${table.length} by combined score.` : '',
    counts.size > 1 ? 'Some teams have made more picks than others, so check the average too.' : '',
    'Scores use your current formula. They are not SLFF points.',
  ]
    .filter(Boolean)
    .join(' ');
  $('#rostersBody').innerHTML =
    `<div class="scroll-x"><table class="plain"><thead><tr><th>Team</th><th class="num">Combined</th><th class="num">Average</th><th>Picks</th></tr></thead><tbody>${table
      .map(
        (
          r,
        ) => `<tr class="${r.id === l.slff.ourTeam ? 'me' : ''}"><td><b>${esc(r.short)}</b> <span class="hint">${r.id === l.slff.ourTeam ? 'us' : esc(r.name)}</span></td>
      <td class="num"><b>${fmt(r.total, 0)}</b><span class="meter"><i style="width:${(r.total / best) * 100}%"></i></span></td><td class="num">${fmt(r.avg)}</td>
      <td class="wrap">${r.picks.map((p) => `<span class="team-pill" title="${esc(state.data.info[p.team]?.[0] || '')}${p.score == null ? '' : ` · score ${fmt(p.score)}`}">${p.team}</span>`).join('') || '<span class="hint">None yet</span>'}</td></tr>`,
      )
      .join('')}</tbody></table></div>`;
  $('#rostersDlg').showModal();
}
