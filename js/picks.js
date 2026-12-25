// Marking teams taken, by hand or from the linked SLFF draft.
import { $, toast } from './dom.js?v=__BUILD__';
import { slffTeam } from './draft.js?v=__BUILD__';
import { renderList } from './list-view.js?v=__BUILD__';
import { touch } from './lists.js?v=__BUILD__';
import { activeList, state } from './store.js?v=__BUILD__';

export const maxPicks = (l) => (l.doubleMode ? 2 : 1);

// Manual picks, or picks made in the linked SLFF draft, whichever is more.
export const draftPicks = (l, t) => (l?.slff ? state.slff[l.slff.draftId]?.picks?.[t] || null : null);

export const pickCount = (l, t) => Math.max(l.picks[t] || 0, draftPicks(l, t)?.length || 0);

export const isGone = (l, t) => pickCount(l, t) >= maxPicks(l);

export function togglePick(team) {
  const l = activeList();
  if (!l) return;
  const dp = draftPicks(l, team);
  if (dp && dp.length >= maxPicks(l)) return toast(`${team} was drafted by ${slffTeam(l, dp[0].by).short} on SLFF`);
  const c = pickCount(l, team);
  if (c < maxPicks(l)) {
    l.picks[team] = c + 1;
    l.pickLog.push(team);
    toast(`${team} marked taken`, { label: 'Undo', fn: () => unpick(l, team) });
  } else {
    delete l.picks[team];
    l.pickLog = l.pickLog.filter((t) => t !== team);
  }
  touch(l);
  renderList();
}

$('#undoBtn').onclick = () => {
  const l = activeList();
  if (!l || !l.pickLog.length) return toast('Nothing to undo');
  const t = l.pickLog.at(-1);
  unpick(l, t);
  toast(`${t} is available again`);
};

function unpick(l, t) {
  const i = l.pickLog.lastIndexOf(t);
  if (i < 0) return; // already undone
  l.pickLog.splice(i, 1);
  l.picks[t] = (l.picks[t] || 1) - 1;
  if (!l.picks[t]) delete l.picks[t];
  touch(l);
  renderList();
}
