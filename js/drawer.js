// The slide-out team details panel.
import { GAME_NAMES, GAME_TYPES, YEARS } from './api.js?v=__BUILD__';
import { REGION_YEAR } from './regions.js?v=__BUILD__';
import { hasTba, scoreTeams } from './scoring.js?v=__BUILD__';
import { $, esc, fmt } from './dom.js?v=__BUILD__';
import { inCompare } from './compare.js?v=__BUILD__';
import { oddsLine } from './next-pick.js?v=__BUILD__';
import { listOdds } from './odds.js?v=__BUILD__';
import { eventName, poolPlays, teamRegionEvents } from './pools.js?v=__BUILD__';
import { K, activeList, ratingData, save, state, useM13 } from './store.js?v=__BUILD__';
import { tagPicker } from './tags.js?v=__BUILD__';

export let drawerTeam = null;

export function openDrawer(team) {
  drawerTeam = team;
  renderDrawer(team);
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').classList.remove('hidden');
}

function closeDrawer() {
  drawerTeam = null;
  $('#drawer').classList.remove('open');
  $('#drawer').setAttribute('aria-hidden', 'true');
  $('#scrim').classList.add('hidden');
}

$('#drawerClose').onclick = closeDrawer;

$('#scrim').onclick = closeDrawer;

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawerTeam != null) closeDrawer();
});

// Y-axis range that fits all of these teams.
export function trendRange(rows) {
  const vals = rows.flatMap((r) => YEARS.map((y) => r.years[y].norm)).filter((v) => v != null);
  return [Math.floor(Math.min(1300, ...vals) / 100) * 100, Math.ceil(Math.max(1900, ...vals) / 100) * 100];
}

export function trendChart(r, [lo, hi] = trendRange([r]), W = 400) {
  const H = 190,
    L = 40,
    R = 16,
    T = 22,
    B = 26;
  const X = (i) => L + (i * (W - L - R)) / (YEARS.length - 1);
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Normalized EPA by season">`;
  const step = (hi - lo) / 4;
  for (let g = lo; g <= hi + 1; g += step)
    s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(g)}" y2="${Y(g)}"/><text class="axis" x="${L - 8}" y="${Y(g) + 4}" text-anchor="end">${Math.round(g)}</text>`;
  YEARS.forEach((y, i) => {
    s += `<text class="axis" x="${X(i)}" y="${H - 6}" text-anchor="middle">${y}</text>`;
  });
  const pts = YEARS.map((y, i) => [i, r.years[y].norm, y]).filter((p) => p[1] != null);
  if (pts.length > 1)
    s += `<path class="line" d="${pts.map((p, k) => `${k ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join(' ')}"/>`;
  for (const [i, v, y] of pts) {
    s += `<circle class="pt-${GAME_TYPES[y]}" cx="${X(i)}" cy="${Y(v)}" r="5"/>`;
    s += `<text class="lbl" x="${X(i)}" y="${Y(v) - 10}" text-anchor="middle">${Math.round(v)}</text>`;
  }
  YEARS.forEach((y, i) => {
    const yr = r.years[y];
    const tip =
      yr.norm != null
        ? `${y} ${GAME_NAMES[y]} · norm EPA ${Math.round(yr.norm)} · ${fmt(yr.epa)} pts · top ${Math.max(1, Math.round((1 - yr.pct) * 100))}%`
        : `${y} · did not compete`;
    s += `<rect class="hit" x="${X(i) - 30}" y="${T - 10}" width="60" height="${H - T - B + 20}" data-tip="${esc(tip)}"/>`;
  });
  return s + '</svg><div class="tip"></div>';
}

export function renderDrawer(team) {
  const r =
    state.rows.get(team) ||
    scoreTeams([team], ratingData(), state.scoring, state.awards, poolPlays(activeList()?.pool))[0];
  const l = activeList();
  $('#dTeam').textContent = `${team} · ${r.name}`;
  const loc = [r.state, r.country].filter(Boolean).join(', ');
  const evs27 = teamRegionEvents(team);
  $('#dSub').textContent = [
    evs27.length
      ? `${REGION_YEAR}: ${evs27.map((e) => `${e.region} ${e.count}-Play${e.codes.length ? ` (${e.codes.map(eventName).join(', ')})` : ''}`).join('; ')}`
      : '',
    loc,
    r.rookie ? `Rookie ${r.rookie}` : '',
    r.district ? r.district.toUpperCase() : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const comp = (k, label) =>
    !state.scoring.weights[k] && (k === 'trend' || k === 'opr')
      ? ''
      : `<div class="comp-bar"><span>${label}</span><span class="track"><i style="width:${r.comps[k] ?? 0}%"></i></span><b>${r.comps[k] == null ? '—' : fmt(r.comps[k], 0)}</b></div>`;
  const delta = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(0)}`);
  const ap = r.awardPts || {};
  const rank = l ? l.order.indexOf(team) + 1 : null;
  const odds = listOdds(l),
    p = odds?.of(team);
  $('#dBody').innerHTML = `
    <div class="d-tools">${tagPicker(team)}<button class="ghost sm" data-compare="${team}">${inCompare(team) ? 'Remove from compare' : 'Add to compare'}</button></div>
    ${p == null ? '' : `<p class="np-odds">${oddsLine(odds, team)}</p>`}
    <div class="stat-grid">
      <div class="stat"><div class="k">Desirability${r.playMult > 1 ? ` <span class="chip">2-Play ×${r.playMult}</span>` : ''}</div><div class="v">${r.score == null ? '—' : fmt(r.score)}${r.playMult > 1 && r.baseScore != null ? `<span class="hint"> (${fmt(r.baseScore)} base)</span>` : ''}</div></div>
      <div class="stat"><div class="k"><span class="gt shooter"></span>Shooter EPA</div><div class="v">${fmt(r.shooterEpa, 0)}</div></div>
      <div class="stat"><div class="k"><span class="gt pnp"></span>Pick/place EPA</div><div class="v">${fmt(r.pnpEpa, 0)}</div></div>
      <div class="stat"><div class="k">List rank</div><div class="v">${rank || '—'}</div></div>
      <div class="stat"><div class="k">Trend (${r.trendLabel})</div><div class="v">${r.trend == null ? '—' : (r.trend > 0 ? '+' : '') + r.trend.toFixed(1)}<span class="hint">/yr</span></div></div>
      <div class="stat"><div class="k">EPA Δ first→last</div><div class="v">${delta(r.trendDelta)}</div></div>
    </div>
    <div><h3>${useM13() ? 'Normalized Match 13 xP' : 'Normalized EPA'} trend</h3><div class="chart" id="chartWrap">${trendChart(r)}</div>
      <div class="legend" style="padding:6px 0 0"><span><span class="gt shooter"></span>Shooter season</span><span><span class="gt pnp"></span>Pick &amp; place season</span></div></div>
    <div><h3>Score breakdown <span class="hint">(0–100 within this pool)</span></h3><div class="comp-bars">${comp('shooter', 'Shooter')}${comp('pnp', 'Pick/place')}${comp('awards', 'Awards')}${comp('trend', 'Trend')}${comp('opr', 'OPR')}</div></div>
    <div><h3>By season</h3>
      <table class="mini-table"><thead><tr><th>Season</th><th>Norm</th><th>EPA</th><th>Pct</th><th>Auto</th><th>Tele</th><th>End</th><th>Win%</th><th>Max OPR</th></tr></thead><tbody>
      ${YEARS.map((y) => {
        const yr = r.years[y];
        return `<tr><td><span class="gt ${GAME_TYPES[y]}"></span>${y}</td><td>${yr.norm != null ? Math.round(yr.norm) : '—'}</td><td>${fmt(yr.epa)}</td><td>${yr.pct != null ? Math.round(yr.pct * 100) : '—'}</td><td>${fmt(yr.auto)}</td><td>${fmt(yr.teleop)}</td><td>${fmt(yr.endgame)}</td><td>${yr.winrate != null ? Math.round(yr.winrate * 100) : '—'}</td><td>${fmt(yr.opr)}</td></tr>`;
      }).join('')}
      </tbody></table></div>
    <div><h3>Awards <span class="hint">${fmt(r.awardAvg)} pts/season avg · ${r.awardTotal} total · Impact ${ap.impact ?? 0} · EI ${ap.ei ?? 0} · Tech ${ap.tech ?? 0} · Culture ${ap.culture ?? 0}</span></h3>${
      r.awardList.length
        ? `<ul class="award-list">${r.awardList
            .slice()
            .reverse()
            .map(
              (a) =>
                `<li><span>${a.year} · ${esc(a.name)} <span class="hint">${esc(a.event)}</span></span><span class="pts">${a.pts ? '+' + a.pts : ''}</span></li>`,
            )
            .join('')}</ul>`
        : `<p class="hint">${hasTba(state.data) ? 'No awards 2023–2026.' : 'Load OPR & awards from TBA to see awards.'}</p>`
    }</div>
    <div><h3>Notes</h3><textarea id="teamNote" rows="5" placeholder="Scouting notes for ${team} (saved across all lists)">${esc(state.notes[team] || '')}</textarea></div>
    <div class="row-gap"><a class="ghost sm" href="https://www.statbotics.io/team/${team}" target="_blank" rel="noopener">Statbotics ↗</a><a class="ghost sm" href="https://www.thebluealliance.com/team/${team}" target="_blank" rel="noopener">TBA ↗</a></div>`;
  $('#teamNote').oninput = (e) => {
    const v = e.target.value;
    if (v.trim()) state.notes[team] = v;
    else delete state.notes[team];
    save(K.notes, state.notes);
    state.teamCtl?.setNote(team, v);
    const flag = $(`#tbody tr[data-team="${team}"] .team-num`);
    if (flag) {
      const dot = flag.querySelector('.note-flag');
      if (state.notes[team] && !dot)
        flag.firstChild.after(
          Object.assign(document.createElement('span'), { className: 'note-flag', title: 'Has notes' }),
        );
      if (!state.notes[team] && dot) dot.remove();
    }
  };
  watchChartTips($('#chartWrap'));
}

export function watchChartTips(wrap) {
  const tip = wrap.querySelector('.tip');
  wrap.addEventListener('pointermove', (e) => {
    const h = e.target.closest('[data-tip]');
    if (!h) return tip.classList.remove('show');
    const b = wrap.getBoundingClientRect();
    tip.textContent = h.dataset.tip;
    tip.style.left = `${e.clientX - b.left}px`;
    tip.style.top = `${e.clientY - b.top}px`;
    tip.classList.add('show');
  });
  wrap.addEventListener('pointerleave', () => tip.classList.remove('show'));
}
