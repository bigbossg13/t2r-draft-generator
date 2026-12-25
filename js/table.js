// Table interactions: ranks, drag to reorder, column sorting.
import { YEARS } from './api.js?v=__BUILD__';
import { $, $$, esc, toast } from './dom.js?v=__BUILD__';
import { openDrawer } from './drawer.js?v=__BUILD__';
import { renderList } from './list-view.js?v=__BUILD__';
import { touch } from './lists.js?v=__BUILD__';
import { togglePick } from './picks.js?v=__BUILD__';
import { activeList, state } from './store.js?v=__BUILD__';

$('#tbody').addEventListener('click', (e) => {
  const pick = e.target.closest('[data-pick]');
  if (pick) return togglePick(+pick.dataset.pick);
  const open = e.target.closest('[data-open]');
  if (open) return openDrawer(+open.dataset.open);
  const rank = e.target.closest('.rank');
  if (rank) return editRank(rank);
});

function moveTeam(team, toIndex) {
  const l = activeList();
  const from = l.order.indexOf(team);
  if (from < 0) return;
  l.order.splice(from, 1);
  l.order.splice(Math.max(0, Math.min(toIndex, l.order.length)), 0, team);
  touch(l);
}

function editRank(span) {
  const l = activeList();
  const team = +span.closest('tr').dataset.team;
  const input = document.createElement('input');
  input.type = 'number';
  input.min = 1;
  input.max = l.order.length;
  input.value = +span.dataset.rank + 1;
  input.className = 'rank-input';
  span.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (commit) {
      const v = parseInt(input.value, 10);
      if (v >= 1) moveTeam(team, v - 1);
    }
    renderList();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  };
  input.onblur = () => finish(true);
}

// Pointer-based drag & drop (mouse + touch)
export let drag = null;

$('#tbody').addEventListener('pointerdown', (e) => {
  const h = e.target.closest('.handle');
  if (!h || state.ui.sort) return;
  e.preventDefault();
  const row = h.closest('tr');
  drag = { row, team: +row.dataset.team, startY: e.clientY };
  row.classList.add('dragging');
  h.setPointerCapture(e.pointerId);
});

document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const rows = $$('#tbody tr').filter((r) => r !== drag.row);
  let before = null;
  for (const r of rows) {
    const b = r.getBoundingClientRect();
    if (e.clientY < b.top + b.height / 2) {
      before = r;
      break;
    }
  }
  if (before) {
    if (drag.row.nextSibling !== before) $('#tbody').insertBefore(drag.row, before);
  } else if ($('#tbody').lastElementChild !== drag.row) $('#tbody').appendChild(drag.row);
  // autoscroll
  if (e.clientY < 120) window.scrollBy(0, -12);
  else if (e.clientY > innerHeight - 50) window.scrollBy(0, 12);
});

const endDrag = () => {
  if (!drag) return;
  const l = activeList();
  const { row, team } = drag;
  drag = null;
  row.classList.remove('dragging');
  const next = row.nextElementSibling?.dataset.team;
  const prev = row.previousElementSibling?.dataset.team;
  const from = l.order.indexOf(team);
  const order = l.order.filter((t) => t !== team);
  let idx;
  if (next != null) idx = order.indexOf(+next);
  else if (prev != null) idx = order.indexOf(+prev) + 1;
  else idx = from;
  if (idx !== from) {
    l.order = order;
    l.order.splice(idx, 0, team);
    touch(l);
  }
  renderList();
};

document.addEventListener('pointerup', endDrag);

document.addEventListener('pointercancel', endDrag);

// Sorting by a column changes only what you see. The saved order (and so the next best pick,
// Copy for Discord and teammates' lists) changes only with "Save this order".
const SORTERS = {
  team: (r) => -r.team,
  score: (r) => r.score,
  shooter: (r) => r.shooterEpa,
  pnp: (r) => r.pnpEpa,
  trend: (r) => r.trend,
  opr: (r) => r.years[2026].opr,
  awards: (r) => r.awardAvg || null,
  ...Object.fromEntries(YEARS.map((y) => [`y${y}`, (r) => r.years[y][state.ui.metric]])),
};

// dir -1 = best first. Teams with no value go last either way.
export function sortCmp({ key, dir }) {
  const val = (t) => {
    const r = state.rows.get(t);
    return (r && SORTERS[key](r)) ?? null;
  };
  return (a, b) => {
    const x = val(a),
      y = val(b);
    if (x == null || y == null) return (x == null) - (y == null);
    return (x - y) * dir;
  };
}

const sortTh = () => $(`#table th[data-sort="${state.ui.sort.key}"]`);

export function renderSortBar() {
  const bar = $('#sortBar'),
    on = !!state.ui.sort;
  bar.classList.toggle('hidden', !on);
  const html = on
    ? `<span>Sorted by <b>${esc(sortTh().textContent.trim())}</b>, just for viewing. # still shows your list order.</span>
    <button class="ghost sm" id="sortClear">Back to list order</button><button class="ghost sm" id="sortSave">Save this order</button>`
    : '';
  if (bar.dataset.html === html) return; // keep focus while the table re-renders
  bar.dataset.html = html;
  bar.innerHTML = html;
  if (!on) return;
  $('#sortClear').onclick = () => {
    state.ui.sort = null;
    renderList();
  };
  $('#sortSave').onclick = () => {
    const l = activeList(),
      prev = [...l.order],
      label = sortTh().textContent.trim(),
      cmp = sortCmp(state.ui.sort);
    const pos = new Map(prev.map((t, i) => [t, i]));
    l.order = [...prev].sort((a, b) => cmp(a, b) || pos.get(a) - pos.get(b));
    state.ui.sort = null;
    touch(l);
    renderList();
    toast(`List order saved by ${label}${l.team ? ' for the team' : ''}`, {
      label: 'Undo',
      fn: () => {
        l.order = prev;
        touch(l);
        renderList();
      },
    });
  };
}

// Click once for best first, again to reverse, a third time for list order.
function sortBy(th) {
  if (!activeList()) return;
  const key = th.dataset.sort,
    cur = state.ui.sort?.key === key ? state.ui.sort.dir : 0;
  state.ui.sort = cur === 0 ? { key, dir: -1 } : cur === -1 ? { key, dir: 1 } : null;
  renderList();
}

$('#table thead').addEventListener('click', (e) => {
  const th = e.target.closest('th.sortable');
  if (th) sortBy(th);
});

$$('#table th.sortable').forEach((th) => {
  th.tabIndex = 0;
});

$('#table thead').addEventListener('keydown', (e) => {
  const th = e.target.closest('th.sortable');
  if (th && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    sortBy(th);
  }
});
