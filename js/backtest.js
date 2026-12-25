// Formula check: score a past season using only the seasons before it, then see how many event points the
// top of that list went on to earn. No page code here.
import { YEARS } from './api.js?v=__BUILD__';
import { DEFAULT_SCORING, PRESETS, scoreTeams } from './scoring.js?v=__BUILD__';

export const TEST_YEARS = [2025, 2026];
const TOP = 100; // regional teams: about one league's worth of regional picks
const DISTRICT_SHARE = 0.35; // of each district, roughly what an 11-team league drafts

// The data as it stood before season y.
function before(data, y) {
  const cut = (src) => Object.fromEntries(YEARS.map((s) => [s, s < y ? src?.[s] || {} : {}]));
  return { ...data, epa: cut(data.epa), opr: cut(data.opr), awards: cut(data.awards), _oprPct: undefined };
}

// Share of the best possible points that the formula's top picks earned (0 to 1).
export function capture(teams, scoreOf, pointsOf, n) {
  const sum = (order) => order.slice(0, n).reduce((s, t) => s + pointsOf(t), 0);
  const best = sum([...teams].sort((a, b) => pointsOf(b) - pointsOf(a)));
  return best ? sum([...teams].sort((a, b) => scoreOf(b) - scoreOf(a) || a - b)) / best : null;
}

export function testFormula(data, y, scoring, awards) {
  const points = data.points?.[y] || {},
    past = before(data, y),
    s = { ...DEFAULT_SCORING, ...scoring, recentFrom: y - 2, fillMissing: true };
  const pointsOf = (t) => points[t]?.[0] || 0;
  const run = (teams, plays, n) => {
    const m = new Map(scoreTeams(teams, past, s, awards, plays).map((r) => [r.team, r.score ?? -1]));
    return capture(teams, (t) => m.get(t), pointsOf, n);
  };
  const regional = [],
    plays = {},
    districts = {};
  for (const [t, [, n, kind]] of Object.entries(points)) {
    if (kind === 'r') {
      regional.push(+t);
      plays[t] = Math.min(2, n);
    } else (districts[data.epa[y]?.[t]?.[9] || '?'] ||= []).push(+t);
  }
  const per = Object.entries(districts)
    .filter(([d, ts]) => d !== '?' && ts.length >= 20)
    .map(([, ts]) => run(ts, null, Math.round(ts.length * DISTRICT_SHARE)));
  return {
    regional: regional.length >= TOP ? run(regional, plays, TOP) : null,
    district: per.length ? per.reduce((a, b) => a + b, 0) / per.length : null,
  };
}

const W = (shooter, pnp, awards) => ({ trend: 0, opr: 0, shooter, pnp, awards });

// The settings compared, around this browser's current formula.
export function variants(mine) {
  const base = { ...DEFAULT_SCORING, epaSource: mine.epaSource };
  return [
    {
      title: 'Weights',
      cols: TEST_YEARS.flatMap((y) => [
        [y, 'regional'],
        [y, 'district'],
      ]),
      rows: [
        ['Your formula now', mine],
        ...Object.values(PRESETS).map((p) => [
          p === PRESETS.t2r ? 'T2R default (50 / 25 / 25)' : `${p.label} preset`,
          { ...base, weights: { ...W(0, 0, 0), ...p.weights } },
        ]),
        ['Robots only, no awards', { ...base, weights: W(50, 25, 0) }],
        ['More awards (40 / 20 / 40)', { ...base, weights: W(40, 20, 40) }],
      ],
    },
    {
      title: '2-Play multiplier',
      cols: TEST_YEARS.map((y) => [y, 'regional']), // districts have no 2-Plays
      rows: [1, 1.25, 1.5, 1.75, 2].map((x) => [`×${x}`, { ...base, twoPlayMult: x }]),
    },
    {
      title: 'Recent seasons weight',
      cols: [
        [2026, 'regional'],
        [2026, 'district'],
      ], // 2025 only had two seasons before it, both recent
      rows: [1, 1.5, 2, 3].map((x) => [`×${x}`, { ...base, recentWeight: x }]),
    },
  ];
}
