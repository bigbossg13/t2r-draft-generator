// T2R desirability scoring — ported from T2R-SeasonBot (AutoRank.py / web/src/scoring.ts).
//
//   Shooter EPA     = mean Statbotics normalized EPA over even seasons (2024, 2026)
//   Pick/place EPA  = mean normalized EPA over odd seasons (2023, 2025)
//   (2025 & 2026 are weighted by recentWeight, default 2x, in these averages and in awards)
//   Awards          = Impact 60 · Engineering Inspiration 45 · Technical 20 · Culture 5, summed over 2023–2026
//                     and shown as the per-season average (total ÷ 4). Scaling doesn't change the min-max score.
//   Desirability    = 0.50·norm(shooter) + 0.25·norm(pick/place) + 0.25·norm(awards)
//                     where norm() is min-max scaling to 0–100 inside the team pool.
//   Trend           = least-squares slope of normalized EPA per season (|slope| < 0.5 → flat)
//
// Extras (off by default so the result matches AutoRank): EPA trend and OPR can be weighted in too.
import { YEARS, GAME_TYPES } from './api.js?v=__BUILD__';

export const DEFAULT_SCORING = {
  weights: { shooter: 50, pnp: 25, awards: 25, trend: 0, opr: 0 },
  trendThreshold: 0.5,
  fillMissing: false, // AutoRank leaves a team unscored if it lacks shooter, pick/place or award data
  recentWeight: 2, // 2025 & 2026 count this many times as much as 2023 & 2024 (EPA averages, awards, OPR)
  epaSource: 'statbotics', // or 'match13' (Match 13 xP, from the snapshot)
  twoPlayMult: 1.5, // 2-Play teams (two regionals) score more fantasy points; their score is multiplied by this
};

export const PRESETS = {
  t2r: { label: 'T2R default', weights: { shooter: 50, pnp: 25, awards: 25 } },
  shooter: { label: 'Shooter', weights: { shooter: 60, pnp: 15, awards: 25 } },
  pnp: { label: 'Pick/place', weights: { shooter: 25, pnp: 50, awards: 25 } },
};

export const DEFAULT_AWARDS = {
  points: { impact: 60, ei: 45, tech: 20, culture: 5 },
  patterns: {
    impact: ['impact', 'chairman'],
    ei: ['engineering inspiration'],
    tech: [
      'excellence in engineering',
      'industrial design',
      'innovation in control',
      'quality',
      'creativity',
      'autonomous',
      'controls',
      'software',
      'design',
    ],
    culture: [
      'gracious professionalism',
      'team spirit',
      'imagery',
      'safety',
      'entrepreneurship',
      'team sustainability',
      'rookie all[- ]star',
      'rookie inspiration',
      'judges',
      'community',
      'inspiration',
      'outreach',
      'rising all[- ]star',
    ],
  },
};
export const AWARD_CATS = ['impact', 'ei', 'tech', 'culture'];
export const AWARD_LABELS = { impact: 'Impact', ei: 'Engineering Inspiration', tech: 'Technical', culture: 'Culture' };

function compile(awardsCfg) {
  const out = {};
  for (const c of AWARD_CATS) {
    out[c] = (awardsCfg.patterns?.[c] || [])
      .map((p) => {
        try {
          return new RegExp(p, 'i');
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  }
  return out;
}

/** Category for an award row [type, name, eventKey, eventType] — same order of checks as AutoRank. */
function classifyAward(row, compiled) {
  if (row[0] === 0) return 'impact';
  const name = row[1] || '';
  for (const c of AWARD_CATS) if (compiled[c].some((r) => r.test(name))) return c;
  return null;
}

function slope(pairs) {
  const n = pairs.length;
  if (n < 2) return null;
  let sx = 0,
    sy = 0,
    sxx = 0,
    sxy = 0;
  for (const [x, y] of pairs) {
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  return den ? (n * sxy - sx * sy) / den : null;
}

function minMax(vals) {
  const clean = vals.filter((v) => v != null);
  if (!clean.length) return vals.map(() => null);
  const lo = Math.min(...clean),
    hi = Math.max(...clean);
  if (hi === lo) return vals.map((v) => (v == null ? null : 0));
  return vals.map((v) => (v == null ? null : ((v - lo) / (hi - lo)) * 100));
}

// a: [[value, weight], ...]
const wmean = (a) => {
  const w = a.reduce((s, [, x]) => s + x, 0);
  return a.length && w ? a.reduce((s, [v, x]) => s + v * x, 0) / w : null;
};
const RECENT_FROM = 2025; // "last two seasons" = 2025 & 2026

function oprPercentiles(data) {
  if (data._oprPct) return data._oprPct;
  const out = {};
  for (const y of YEARS) {
    const entries = Object.entries(data.opr?.[y] || {})
      .map(([t, v]) => [t, v[0]])
      .sort((a, b) => a[1] - b[1]);
    const m = {};
    entries.forEach(([t], i) => {
      m[t] = entries.length > 1 ? i / (entries.length - 1) : 1;
    });
    out[y] = m;
  }
  data._oprPct = out;
  return out;
}

export function hasTba(data) {
  return YEARS.some((y) => data.opr?.[y] && Object.keys(data.opr[y]).length);
}

export function trendLabel(sl, threshold = 0.5) {
  if (sl == null) return 'insufficient';
  return sl > threshold ? 'increasing' : sl < -threshold ? 'decreasing' : 'flat';
}

/**
 * Score a pool of team numbers. Normalization is relative to the pool, as in AutoRank.
 * plays (optional): { team: 1 | 2 } for region pools; 2-Play scores are multiplied by twoPlayMult.
 */
export function scoreTeams(teams, data, scoring, awardsCfg, plays = null) {
  const s = { ...DEFAULT_SCORING, ...scoring, weights: { ...DEFAULT_SCORING.weights, ...scoring?.weights } };
  const aw = {
    points: { ...DEFAULT_AWARDS.points, ...awardsCfg?.points },
    patterns: { ...DEFAULT_AWARDS.patterns, ...awardsCfg?.patterns },
  };
  const compiled = compile(aw);
  const oprPct = oprPercentiles(data);
  const tba = hasTba(data);
  const yw = (y) => (y >= (s.recentFrom ?? RECENT_FROM) ? Math.max(0, Number(s.recentWeight) || 1) : 1);
  const ywSum = YEARS.reduce((sum, y) => sum + yw(y), 0);

  const rows = teams.map((team) => {
    const t = String(team);
    const info = data.info?.[t] || [];
    const years = {};
    const even = [],
      odd = [],
      series = [],
      oprs = [];
    const awardPts = { impact: 0, ei: 0, tech: 0, culture: 0 };
    const awardList = [];
    let awardWeighted = 0;
    for (const y of YEARS) {
      const e = data.epa?.[y]?.[t];
      const o = data.opr?.[y]?.[t];
      const yr = {
        epa: e?.[0] ?? null,
        norm: e?.[1] ?? null,
        pct: e?.[2] ?? null,
        auto: e?.[3] ?? null,
        teleop: e?.[4] ?? null,
        endgame: e?.[5] ?? null,
        winrate: e?.[6] ?? null,
        matches: e?.[7] ?? 0,
        rank: e?.[8] ?? null,
        opr: o?.[0] ?? null,
        oprAvg: o?.[1] ?? null,
        oprEvents: o?.[2] ?? 0,
        oprPct: oprPct[y]?.[t] ?? null,
      };
      if (yr.norm != null) {
        (GAME_TYPES[y] === 'shooter' ? even : odd).push([yr.norm, yw(y)]);
        series.push([y, yr.norm]);
      }
      if (yr.oprPct != null) oprs.push([yr.oprPct * 100, yw(y)]);
      let yearAwardPts = 0;
      for (const a of data.awards?.[y]?.[t] || []) {
        const cat = classifyAward(a, compiled);
        const pts = cat ? Number(aw.points[cat]) || 0 : 0;
        if (cat) awardPts[cat] += pts;
        yearAwardPts += pts;
        awardList.push({ year: y, name: a[1], event: a[2], cat, pts });
      }
      awardWeighted += yearAwardPts * yw(y);
      years[y] = yr;
    }
    const sl = slope(series);
    const awardTotal = AWARD_CATS.reduce((sum, c) => sum + awardPts[c], 0);
    return {
      team: Number(team),
      name: info[0] || '—',
      state: info[1] || '',
      country: info[2] || '',
      district: info[3] || '',
      rookie: info[4] || null,
      years,
      awardList,
      awardPts,
      awardTotal,
      awardAvg: awardTotal / YEARS.length, // average award points per season (2023–2026), as displayed
      awardScore: awardWeighted / ywSum, // recency-weighted per-season average, used for scoring
      shooterEpa: wmean(even),
      pnpEpa: wmean(odd),
      trend: sl,
      trendLabel: trendLabel(sl, s.trendThreshold),
      trendDelta: series.length > 1 ? series.at(-1)[1] - series[0][1] : null,
      oprScore: wmean(oprs),
      comps: {},
    };
  });

  const norms = {
    shooter: minMax(rows.map((r) => r.shooterEpa)),
    pnp: minMax(rows.map((r) => r.pnpEpa)),
    awards: minMax(rows.map((r) => (tba ? r.awardScore : null))),
    trend: minMax(rows.map((r) => r.trend)),
    opr: minMax(rows.map((r) => r.oprScore)),
  };
  rows.forEach((r, i) => {
    let num = 0,
      den = 0,
      missing = false;
    for (const [k, w] of Object.entries(s.weights)) {
      const v = norms[k]?.[i];
      r.comps[k] = v;
      if (!w) continue;
      if (v == null) {
        // Awards without any TBA data loaded can't block scoring; otherwise follow AutoRank.
        if (k === 'awards' && !tba) continue;
        missing = true;
        continue;
      }
      num += v * w;
      den += w;
    }
    r.baseScore = (missing && !s.fillMissing) || !den ? null : num / den;
    r.plays = plays?.[r.team] ?? null;
    r.playMult = r.plays >= 2 ? Number(s.twoPlayMult) || 1 : 1;
    r.score = r.baseScore == null ? null : Math.round(r.baseScore * r.playMult * 100) / 100;
    r.baseScore = r.baseScore == null ? null : Math.round(r.baseScore * 100) / 100;
  });
  return rows;
}
