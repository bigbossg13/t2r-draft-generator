// Draws the open list.
import { GAME_TYPES, YEARS } from './api.js?v=__BUILD__';
import { REGION_YEAR } from './regions.js?v=__BUILD__';
import { AWARD_CATS, AWARD_LABELS, scoreTeams } from './scoring.js?v=__BUILD__';
import { $, $$, esc, fmt, relTime } from './dom.js?v=__BUILD__';
import { slffTeam } from './draft.js?v=__BUILD__';
import { drawerTeam, renderDrawer } from './drawer.js?v=__BUILD__';
import { renderNextPick, updatePinBar } from './next-pick.js?v=__BUILD__';
import { renderDraftMode } from './draft-mode.js?v=__BUILD__';
import { listOdds, oddsChip } from './odds.js?v=__BUILD__';
import { draftPicks, isGone, maxPicks, pickCount } from './picks.js?v=__BUILD__';
import { poolPlays, regionCount, rosterDiff, syncRoster } from './pools.js?v=__BUILD__';
import { activeList, ratingData, saveUi, state } from './store.js?v=__BUILD__';
import { renderSortBar, sortCmp } from './table.js?v=__BUILD__';
import { tagChip } from './tags.js?v=__BUILD__';

const NA = '<span class="na">—</span>'; // shown when a team has no value

export function recompute() {
  const l = activeList();
  state.rows = new Map();
  if (l)
    for (const r of scoreTeams(l.order, ratingData(), state.scoring, state.awards, poolPlays(l.pool)))
      state.rows.set(r.team, r);
  renderList();
}

function poolLabel(pool) {
  switch (pool?.type) {
    case 'region':
      return `${pool.value} region ${REGION_YEAR}`;
    case 'district':
      return `District ${pool.value}`;
    case 'event':
      return `Event ${pool.value}`;
    case 'all':
      return 'All 2026 teams';
    default:
      return 'Custom pool';
  }
}

export function renderListMeta() {
  const l = activeList();
  if (!l) return;
  const picked = l.order.filter((t) => isGone(l, t)).length;
  $('#listMeta').textContent =
    `${poolLabel(l.pool)} · ${l.order.length} teams · ${picked} taken · ${l.order.length - picked} available`;
  if (l.team) {
    const tag = document.createElement('span');
    tag.className = 'team-tag';
    tag.textContent = 'Team board';
    tag.title = 'Shared live with everyone on the team board';
    $('#listMeta').prepend(tag, ' ');
    if (l.editedBy)
      $('#listMeta').append(` · last edit ${l.editedBy} ${relTime(new Date(l.editedAt || Date.now()).toISOString())}`);
  }
  $('#shareBtn').classList.toggle('hidden', !state.teamCtl || !!l.team);
  $('#slffBtn').textContent = l.slff ? `SLFF: ${l.slff.draftName}` : 'Link SLFF draft';
  $('#slffBtn').classList.toggle('linked', !!l.slff);
  $('#archiveBtn').textContent = l.archived ? 'Move out of archive' : 'Archive list';
  const d = rosterDiff(l);
  if (d && (d.add.length || d.drop.length)) {
    const b = document.createElement('button');
    b.className = 'roster-flag';
    b.id = 'syncRoster';
    b.title =
      'This list was saved before its team pool changed. Click to add the new teams (slotted in by score) and remove teams no longer in this pool.';
    b.textContent = `${l.pool.type === 'region' ? 'Region' : 'District'} list changed: ${[d.add.length && `+${d.add.length} new`, d.drop.length && `−${d.drop.length} moved out`].filter(Boolean).join(', ')} · Sync`;
    b.onclick = () => syncRoster(l);
    $('#listMeta').append(' ', b);
  }
}

function metricCell(yr, metric) {
  const v =
    metric === 'pct'
      ? yr.pct != null
        ? yr.pct * 100
        : null
      : metric === 'norm'
        ? yr.norm
        : metric === 'opr'
          ? yr.opr
          : yr.epa;
  if (v == null) return NA;
  const p = metric === 'opr' ? yr.oprPct : yr.pct;
  const alpha = p == null ? 0 : (Math.max(0, p - 0.5) * 0.44).toFixed(3);
  const d = metric === 'norm' || metric === 'pct' ? 0 : 1;
  return `<span class="yr-cell" style="background:rgba(var(--heat),${alpha})" title="${yr.pct != null ? `Top ${Math.max(1, Math.round((1 - yr.pct) * 100))}% EPA` : ''}">${fmt(v, d)}</span>`;
}

function spark(r) {
  const pts = YEARS.map((y, i) => [i, r.years[y].norm]).filter((p) => p[1] != null);
  if (!pts.length) return NA;
  const vs = pts.map((p) => p[1]);
  const mid = (Math.max(...vs) + Math.min(...vs)) / 2;
  const span = Math.max(160, Math.max(...vs) - Math.min(...vs)); // keep small wiggles small
  const X = (i) => 4 + i * 16,
    Y = (v) => 12 - ((v - mid) / span) * 18;
  const path = pts.map((p, k) => `${k ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ');
  const dots = pts
    .map(
      (p) =>
        `<circle class="p-${GAME_TYPES[YEARS[p[0]]]}" cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="2.6"/>`,
    )
    .join('');
  return `<svg class="spark" viewBox="0 0 56 24" aria-hidden="true"><path d="${path}"/>${dots}</svg>`;
}

function trendText(r) {
  if (r.trend == null) return '';
  const arrow = r.trendLabel === 'increasing' ? '▲' : r.trendLabel === 'decreasing' ? '▼' : '▬';
  return `<span class="delta ${r.trendLabel}" title="${r.trendLabel}: normalized EPA ${r.trend > 0 ? '+' : ''}${r.trend.toFixed(1)} per season">${arrow} ${r.trend > 0 ? '+' : ''}${r.trend.toFixed(0)}</span>`;
}

export function renderList() {
  const l = activeList();
  document.body.classList.toggle('has-list', !!l);
  if (!l) updatePinBar();
  $('#emptyState').classList.toggle('hidden', !!l);
  $('#listView').classList.toggle('hidden', !l);
  if (!l) return renderDraftMode();

  if (document.activeElement !== $('#listName')) $('#listName').value = l.name;
  if (document.activeElement !== $('#listNotes')) $('#listNotes').value = l.notes || '';
  if (l.notes) $('#notesBox').open = true;
  $('#doubleMode').checked = !!l.doubleMode;
  $('#hidePicked').checked = state.ui.hidePicked;
  if (document.activeElement !== $('#search')) $('#search').value = state.ui.search;
  $('#metric').value = state.ui.metric;
  $('#undoBtn').disabled = !l.pickLog.length;
  $$('.picklist th.sortable').forEach((th) => {
    const on = state.ui.sort?.key === th.dataset.sort;
    // Team numbers sort low to high first; every other column is best (highest) first.
    const up = on && (state.ui.sort.dir === 1) !== (th.dataset.sort === 'team');
    th.classList.toggle('sorted', on);
    th.classList.toggle('asc', up);
    if (on) th.setAttribute('aria-sort', up ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  });
  renderSortBar();
  const mult = state.scoring.twoPlayMult;
  const boosted = l.pool?.type === 'region' && mult !== 1;
  $('#scoreNote').textContent = boosted
    ? `Score is 0–100; 2-Play teams get ×${mult}, so they can top 100`
    : 'Score is 0–100 within this pool';
  $('#scoreTh').title = $('#scoreNote').textContent;
  renderListMeta();
  renderNextPick(l);
  renderDraftMode();

  const q = state.ui.search;
  const visible = [];
  const odds = listOdds(l);
  $('#tagFilter').value = state.ui.tag;
  l.order.forEach((t, i) => {
    if (state.ui.hidePicked && isGone(l, t)) return;
    if (state.ui.tag && state.tags[t] !== state.ui.tag) return;
    if (q) {
      const r = state.rows.get(t);
      if (!String(t).startsWith(q) && !(r?.name || '').toLowerCase().includes(q)) return;
    }
    visible.push([t, i]);
  });
  if (state.ui.sort) {
    const cmp = sortCmp(state.ui.sort);
    visible.sort((a, b) => cmp(a[0], b[0]) || a[1] - b[1]);
  }
  $('#table').classList.toggle('view-sorted', !!state.ui.sort);

  const max = maxPicks(l);
  const html = visible
    .slice(0, state.ui.shown)
    .map(([t, i]) => {
      const r = state.rows.get(t) || {
        team: t,
        name: '—',
        years: Object.fromEntries(YEARS.map((y) => [y, {}])),
        comps: {},
        awardPts: null,
        awardTotal: 0,
        awardAvg: 0,
      };
      const c = pickCount(l, t);
      const cls = c >= max ? 'picked' : c > 0 ? 'half' : '';
      const dp = draftPicks(l, t);
      const ours = dp?.some((p) => p.by === l.slff.ourTeam);
      let pickLabel = 'Mark<span class="wide-only"> taken</span>';
      if (dp)
        pickLabel =
          (ours ? 'Ours' : esc(slffTeam(l, dp[0].by).short)) +
          (dp[0].n ? `<span class="wide-only"> · #${dp[0].n}</span>` : '');
      else if (c > 0) pickLabel = max === 2 ? `${c} of 2` : 'Taken';
      const pickCls = (c >= max ? 'full' : c > 0 ? 'p1' : '') + (dp ? ` drafted${ours ? ' ours' : ''}` : '');
      return `<tr data-team="${t}" class="${cls}">
      <td class="c-rank"><div class="rank-cell"><span class="handle" title="Drag to reorder">⋮⋮</span><span class="rank" data-rank="${i}" title="Click to move to a position">${i + 1}</span></div></td>
      <td class="c-team"><div class="team-cell" data-open="${t}"><span class="team-num">${t}${state.notes[t] ? '<span class="note-flag" title="Has notes"></span>' : ''}${l.pool?.type === 'region' && regionCount(t, l.pool.value) >= 2 ? ` <span class="chip" title="2-Play: attends two regionals">2-Play</span>` : ''}${tagChip(t)}${c >= max ? '' : oddsChip(odds, t)}</span><span class="team-name">${esc(r.name)}</span></div></td>
      <td class="num"><span class="score"><span class="score-bar"><i style="width:${Math.min(100, r.score || 0)}%"></i></span><b>${r.score == null ? '<span class="na" title="Missing shooter or pick/place EPA">—</span>' : fmt(r.score)}</b></span><span class="score-delta">${trendText(r)}</span></td>
      <td class="num">${r.shooterEpa != null ? fmt(r.shooterEpa, 0) : NA}</td>
      <td class="num">${r.pnpEpa != null ? fmt(r.pnpEpa, 0) : NA}</td>
      ${YEARS.map((y) => `<td class="num yr">${metricCell(r.years[y] || {}, state.ui.metric)}</td>`).join('')}
      <td class="c-sp"><div class="trend-cell">${spark(r)}${trendText(r)}</div></td>
      <td class="num c-opr">${r.years[2026]?.opr != null ? fmt(r.years[2026].opr) : NA}</td>
      <td class="num" title="${r.awardPts ? `${r.awardTotal} total ÷ 4 seasons · ` + AWARD_CATS.map((c) => `${AWARD_LABELS[c]} ${r.awardPts[c]}`).join(' · ') : ''}">${r.awardTotal ? fmt(r.awardAvg) : NA}</td>
      <td class="c-pick"><button class="pick-btn ${pickCls}" data-pick="${t}"${dp ? ` title="Drafted on SLFF by ${esc(slffTeam(l, dp[0].by).name)}"` : ''}>${pickLabel}</button></td>
    </tr>`;
    })
    .join('');
  const why = state.ui.tag
    ? 'No teams here have that tag. Open a team to tag it.'
    : q
      ? `No teams match “${esc(q)}”. <button class="ghost sm" id="clearSearch">Clear search</button>`
      : state.ui.hidePicked && l.order.length
        ? `Every team on this list is taken. <button class="ghost sm" id="showPicked">Show taken teams</button>`
        : 'This list has no teams.';
  $('#tbody').innerHTML =
    html || `<tr><td colspan="13" class="na" style="text-align:center;padding:28px">${why}</td></tr>`;
  const clearBtn = $('#clearSearch'),
    showBtn = $('#showPicked');
  if (clearBtn)
    clearBtn.onclick = () => {
      state.ui.search = '';
      $('#search').value = '';
      renderList();
    };
  if (showBtn)
    showBtn.onclick = () => {
      state.ui.hidePicked = false;
      saveUi();
      renderList();
    };
  $('#moreBtn').classList.toggle('hidden', visible.length <= state.ui.shown);
  $('#moreBtn').textContent = `Show more (${visible.length - state.ui.shown} hidden)`;
  if (drawerTeam != null) renderDrawer(drawerTeam);
}
