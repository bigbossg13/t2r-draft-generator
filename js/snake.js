// Snake draft order, and the odds that a team is still there at our next turn.
// No page or network code here, so it can be tested on its own.

const slotOrder = (d) =>
  Object.entries(d?.teams || {})
    .filter(([, t]) => t.slot != null)
    .sort((a, b) => a[1].slot - b[1].slot)
    .map(([id]) => +id);

// Who picks at a 1-based pick number: 1..N, then N..1, and so on.
export function whoPicks(order, n) {
  const round = Math.floor((n - 1) / order.length),
    i = (n - 1) % order.length;
  return order[round % 2 ? order.length - 1 - i : i];
}

// Our remaining pick numbers, soonest first, or null when the order can't be trusted.
export function ourTurns(d, ours) {
  const order = slotOrder(d);
  if (!ours || order.length < 2 || !order.includes(ours) || !d.total) return null;
  const from = d.current?.pick_number ?? d.made + 1;
  if (d.current?.team_id && whoPicks(order, from) !== d.current.team_id) return null; // not the snake we expect
  const out = [];
  for (let n = from; n <= d.total; n++) if (whoPicks(order, n) === ours) out.push(n);
  return out;
}

// How far down our ranking this league really picks. Fitted to 311 picks from the first five 2027 SLFF
// district drafts, using the default T2R formula: the median pick was the 6th best team available.
const PICK_WEIGHT = (rank) => 1 / (rank + 3) ** 1.75;

// ranked: available teams, best first. Returns Map(team -> chance it survives `picks` more picks).
export function survival(ranked, picks, sims = 1200) {
  const n = ranked.length,
    taken = new Float64Array(n);
  if (picks <= 0) return new Map(ranked.map((t) => [t, 1]));
  if (picks >= n) return new Map(ranked.map((t) => [t, 0]));
  const cum = new Float64Array(n);
  for (let i = 0, s = 0; i < n; i++) cum[i] = s += PICK_WEIGHT(i + 1);
  let seed = 20270101; // fixed, so the numbers don't flicker between redraws
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const all = Array.from({ length: n }, (_, i) => i);
  for (let k = 0; k < sims; k++) {
    const left = all.slice();
    for (let p = 0; p < picks; p++) {
      const x = rnd() * cum[left.length - 1];
      let lo = 0,
        hi = left.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] > x) hi = mid;
        else lo = mid + 1;
      }
      taken[left[lo]]++;
      left.splice(lo, 1);
    }
  }
  return new Map(ranked.map((t, i) => [t, 1 - taken[i] / sims]));
}
