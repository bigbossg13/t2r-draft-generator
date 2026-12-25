// Version history for team lists: see who changed a list and put an earlier version back.
import { $, esc, toast } from './dom.js?v=__BUILD__';
import { recompute } from './list-view.js?v=__BUILD__';
import { touch } from './lists.js?v=__BUILD__';
import { activeList, clone, state } from './store.js?v=__BUILD__';

let versions = [],
  openFor = null;

// What restoring this version would change, in words.
export function versionDiff(was, now) {
  const out = [],
    a = new Set(was.order),
    b = new Set(now.order);
  const back = was.order.filter((t) => !b.has(t)).length,
    gone = now.order.filter((t) => !a.has(t)).length;
  if (back) out.push(`${back} team${back === 1 ? '' : 's'} added back`);
  if (gone) out.push(`${gone} team${gone === 1 ? '' : 's'} removed`);
  const shared = now.order.filter((t) => a.has(t)),
    old = was.order.filter((t) => b.has(t));
  const moved = shared.filter((t, i) => t !== old[i]).length;
  if (moved) out.push('order changes');
  const picks = [...new Set([...Object.keys(was.picks || {}), ...Object.keys(now.picks || {})])].filter(
    (t) => (was.picks?.[t] || 0) !== (now.picks?.[t] || 0),
  ).length;
  if (picks) out.push(`${picks} taken mark${picks === 1 ? '' : 's'} change`);
  if (was.name !== now.name) out.push(`name goes back to “${was.name}”`);
  if ((was.notes || '') !== (now.notes || '')) out.push('list notes change');
  if (JSON.stringify(was.slff ?? null) !== JSON.stringify(now.slff ?? null)) out.push('draft link changes');
  if (!!was.doubleMode !== !!now.doubleMode) out.push('double picks setting changes');
  return out;
}

$('#historyBtn').onclick = async () => {
  const l = activeList();
  if (!l) return;
  openFor = l.id;
  versions = [];
  const box = $('#historyBody');
  $('#historyDlg').showModal();
  if (!l.team || !state.teamCtl) {
    box.innerHTML = `<p>${l.team ? 'Reconnect to the team board to see earlier versions.' : 'Versions are kept for lists on the team board. Share this list to the team to start.'}</p>`;
    return;
  }
  box.innerHTML = '<p class="hint">Loading…</p>';
  try {
    versions = await state.teamCtl.versions(l.id);
  } catch (e) {
    box.innerHTML = `<p>Couldn't load versions: ${esc(e.message)}</p>`;
    return;
  }
  const when = (at) =>
    new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const rows = versions
    .map((v, i) => ({ v, i, diff: versionDiff(v.list, l) }))
    .filter((r) => r.diff.length)
    .map(
      ({ v, i, diff }) =>
        `<li><div><b>${when(v.at)}</b> <span class="hint">saved by ${esc(v.by)}</span><div class="hint">Restoring: ${esc(diff.join(', '))}</div></div><button type="button" class="ghost sm" data-v="${i}">Restore</button></li>`,
    );
  box.innerHTML = rows.length
    ? `<ul class="versions">${rows.join('')}</ul>`
    : '<p>No earlier versions yet. One is kept each time someone changes this list.</p>';
};

const FIELDS = ['name', 'order', 'picks', 'pickLog', 'notes', 'doubleMode', 'slff'];

function apply(l, from) {
  for (const f of FIELDS) {
    if (from[f] === undefined) delete l[f];
    else l[f] = clone(from[f]);
  }
  touch(l);
  recompute();
}

$('#historyBody').onclick = (e) => {
  const v = versions[e.target.closest('[data-v]')?.dataset.v],
    l = state.lists[openFor];
  if (!v || !l) return;
  const before = clone(l);
  apply(l, v.list);
  $('#historyDlg').close();
  toast('Earlier version restored for the team', { label: 'Undo', fn: () => apply(l, before) });
};
