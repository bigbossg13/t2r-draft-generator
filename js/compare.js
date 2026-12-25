// Side-by-side comparison of up to three teams.
import { YEARS } from './api.js?v=__BUILD__';
import { scoreTeams } from './scoring.js?v=__BUILD__';
import { $, esc, fmt, toast } from './dom.js?v=__BUILD__';
import { drawerTeam, renderDrawer, trendChart, trendRange, watchChartTips } from './drawer.js?v=__BUILD__';
import { listOdds, pct } from './odds.js?v=__BUILD__';
import { poolPlays } from './pools.js?v=__BUILD__';
import { activeList, ratingData, state } from './store.js?v=__BUILD__';
import { tagChip } from './tags.js?v=__BUILD__';

const MAX = 3;
let teams = [];

export const inCompare = (t) => teams.includes(t);

function toggleCompare(t) {
  if (inCompare(t)) teams = teams.filter((x) => x !== t);
  else if (teams.length >= MAX) return toast(`Compare holds ${MAX} teams. Remove one first`);
  else teams.push(t);
  renderCompareBar();
  if (drawerTeam != null) renderDrawer(drawerTeam);
}

function renderCompareBar() {
  $('#compareBar').classList.toggle('hidden', !teams.length);
  $('#compareBar').innerHTML =
    `<span>Compare</span>${teams.map((t) => `<button class="team-pill" data-cmp="${t}" aria-label="Remove ${t} from compare">${t} ✕</button>`).join('')}
    ${teams.length > 1 ? '<button class="primary sm" id="compareOpen">Compare</button>' : '<span class="hint">Add another team</span>'}`;
}

const rowFor = (t) =>
  state.rows.get(t) ||
  scoreTeams(
    [...new Set([...(activeList()?.order || []), t])],
    ratingData(),
    state.scoring,
    state.awards,
    poolPlays(activeList()?.pool),
  ).find((r) => r.team === t);

function renderCompare() {
  const l = activeList(),
    odds = listOdds(l),
    rows = teams.map(rowFor),
    range = trendRange(rows);
  // [label, value, decimals, title]; the best number in each row is bold.
  const facts = [
    ['Score', (r) => r.score, 1],
    ['Shooter EPA', (r) => r.shooterEpa, 0],
    ['Pick/place EPA', (r) => r.pnpEpa, 0],
    ['Awards per season', (r) => r.awardAvg, 1],
    ['EPA trend per season', (r) => r.trend, 1],
    ...YEARS.map((y) => [`${y} normalized EPA`, (r) => r.years[y].norm, 0]),
    ["OPR '26", (r) => r.years[2026].opr, 1],
  ];
  const line = ([label, get, dec]) => {
    const vs = rows.map(get),
      top = Math.max(...vs.filter((v) => v != null));
    return `<tr><th scope="row">${label}</th>${vs.map((v) => `<td class="${v === top && rows.length > 1 ? 'best' : ''}">${fmt(v, dec)}</td>`).join('')}</tr>`;
  };
  $('#compareBody').innerHTML = `<div class="scroll-x"><table class="plain compare"><thead><tr><th></th>${rows
    .map(
      (
        r,
      ) => `<th scope="col"><span class="cmp-num">${r.team}</span><span class="hint">${esc(r.name)}</span>${r.plays >= 2 ? '<span class="chip">2-Play</span>' : ''}${tagChip(r.team)}
      <button type="button" class="link" data-drop="${r.team}">Remove</button></th>`,
    )
    .join('')}</tr></thead><tbody>
    ${l ? `<tr><th scope="row">List rank</th>${rows.map((r) => `<td>${l.order.indexOf(r.team) + 1 || '—'}</td>`).join('')}</tr>` : ''}
    ${odds ? `<tr><th scope="row">Lasts to our pick ${odds.atPick}</th>${rows.map((r) => `<td>${pct(odds.of(r.team)) || 'Taken'}</td>`).join('')}</tr>` : ''}
    ${facts.map(line).join('')}
    <tr><th scope="row">EPA by season</th>${rows.map((r) => `<td><div class="chart">${trendChart(r, range, 230)}</div></td>`).join('')}</tr>
    <tr><th scope="row">Top awards</th>${rows.map((r) => `<td class="cmp-text">${topAwards(r)}</td>`).join('')}</tr>
    <tr><th scope="row">Notes</th>${rows.map((r) => `<td class="cmp-text">${esc(state.notes[r.team] || '—')}</td>`).join('')}</tr>
  </tbody></table></div>`;
  document.querySelectorAll('#compareBody .chart').forEach(watchChartTips);
}

const topAwards = (r) =>
  r.awardList
    .filter((a) => a.pts)
    .sort((a, b) => b.pts - a.pts || b.year - a.year)
    .slice(0, 4)
    .map((a) => `${a.year} ${esc(a.name)}`)
    .join('<br>') || '—';

$('#compareBar').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.cmp) return toggleCompare(+b.dataset.cmp);
  renderCompare();
  $('#compareDlg').showModal();
};

$('#compareBody').onclick = (e) => {
  const t = +e.target.closest('[data-drop]')?.dataset.drop;
  if (!t) return;
  toggleCompare(t);
  if (teams.length > 1) renderCompare();
  else $('#compareDlg').close();
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-compare]');
  if (b) toggleCompare(+b.dataset.compare);
});
