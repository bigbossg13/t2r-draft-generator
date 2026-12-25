// Shared team tags: must have, sleeper, avoid. On the team board they sync live; otherwise they stay here.
import { esc, toast } from './dom.js?v=__BUILD__';
import { drawerTeam, renderDrawer } from './drawer.js?v=__BUILD__';
import { renderList } from './list-view.js?v=__BUILD__';
import { K, save, state } from './store.js?v=__BUILD__';

export const TAGS = { must: 'Must have', sleeper: 'Sleeper', avoid: 'Avoid' };

export const isAvoid = (t) => state.tags[t] === 'avoid';

export const tagChip = (t) => {
  const k = state.tags[t];
  return TAGS[k] ? `<span class="tag tag-${k}">${esc(TAGS[k])}</span>` : '';
};

function redraw() {
  renderList(); // also redraws the open drawer
  if (drawerTeam != null && document.activeElement?.id !== 'teamNote') renderDrawer(drawerTeam);
}

export function setTag(team, tag) {
  if (state.team && !state.teamOnline) return toast('Tags need the team board. Try again when it reconnects');
  if (TAGS[tag]) state.tags[team] = tag;
  else delete state.tags[team];
  save(K.tags, state.tags);
  state.teamCtl?.setTag(team, state.tags[team] || null).catch((e) => toast(`Tag not saved: ${e.message}`));
  redraw();
}

// The board's tags replace this browser's copy, so a tag a teammate removed doesn't come back.
export function onBoardTags(tags) {
  const next = Object.fromEntries(Object.entries(tags).filter(([t, k]) => +t && TAGS[k]));
  if (JSON.stringify(next) === JSON.stringify(state.tags)) return;
  state.tags = next;
  save(K.tags, next);
  redraw();
}

export const tagPicker = (t) =>
  `<div class="segmented tag-pick" role="group" aria-label="Tag for team ${t}">${[...Object.entries(TAGS), ['', 'None']]
    .map(
      ([k, label]) =>
        `<button data-tag="${k}" data-team="${t}" class="${(state.tags[t] || '') === k ? 'on' : ''}" aria-pressed="${(state.tags[t] || '') === k}">${label}</button>`,
    )
    .join('')}</div>`;

document.addEventListener('click', (e) => {
  const b = e.target.closest('.tag-pick button');
  if (b) setTag(+b.dataset.team, b.dataset.tag);
});
