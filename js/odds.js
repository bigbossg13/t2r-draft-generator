// "Will they last?": the chance each available team is still there at our next turn.
import { DEFAULT_SCORING, scoreTeams } from './scoring.js?v=__BUILD__';
import { ourTurns, survival } from './snake.js?v=__BUILD__';
import { isGone } from './picks.js?v=__BUILD__';
import { poolPlays } from './pools.js?v=__BUILD__';
import { ratingData, state } from './store.js?v=__BUILD__';

let ranking = { key: null, scores: null };
let last = { key: null, value: null };

// Opponents are modelled with the default formula, whatever this browser's sliders say.
function leagueScores(l) {
  const data = ratingData(),
    key = [l.id, l.order.length, state.scoring.epaSource, data.meta.epaAt, data.meta.tbaAt, data.meta.m13At].join('|');
  if (ranking.key !== key) {
    const rows = scoreTeams(l.order, data, DEFAULT_SCORING, undefined, poolPlays(l.pool));
    ranking = { key, scores: new Map(rows.map((r) => [r.team, r.score ?? -1])) };
  }
  return ranking.scores;
}

// { atPick, onClock, wait, of(team) } or null when there's no linked draft or no turn left.
export function listOdds(l) {
  const d = l?.slff && state.slff[l.slff.draftId];
  if (!d?.teams || l.doubleMode) return null;
  const turns = ourTurns(d, l.slff.ourTeam);
  if (!turns?.length) return null;
  const from = d.current?.pick_number ?? d.made + 1,
    onClock = !!d.current && turns[0] === from,
    atPick = onClock ? turns[1] : turns[0];
  if (!atPick) return null;
  const wait = atPick - from - (onClock ? 1 : 0);
  const scores = leagueScores(l),
    left = l.order.filter((t) => !isGone(l, t));
  const key = [ranking.key, wait, atPick, left.length, left.reduce((s, t) => (s * 31 + t) % 1e9, 7)].join('|');
  if (last.key !== key) {
    const ranked = [...left].sort((a, b) => scores.get(b) - scores.get(a) || a - b);
    const chance = survival(ranked, wait);
    last = { key, value: { atPick, onClock, wait, of: (t) => chance.get(t) ?? null } };
  }
  return last.value;
}

export const pct = (p) => (p == null ? '' : p > 0.95 ? '>95%' : p < 0.05 ? '<5%' : `${Math.round(p * 100)}%`);

// Small "43%" chip for a team that might not last; nothing for the safe ones unless `always`.
export function oddsChip(odds, t, always = false) {
  const p = odds?.of(t);
  if (p == null || (!always && p > 0.95)) return '';
  const cls = p < 0.4 ? 'low' : p < 0.75 ? 'mid' : 'high';
  return `<span class="odds ${cls}" title="${pct(p)} chance of still being there at our pick ${odds.atPick}, based on how this league drafts">${pct(p)}</span>`;
}
