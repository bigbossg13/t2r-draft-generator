// Saved lists: opening, saving, renaming, duplicating and deleting.
import { renderTeamRow } from './board.js?v=__BUILD__';
import { $, esc, relTime, toast, uid } from './dom.js?v=__BUILD__';
import { maybeOpenDraftMode } from './draft-mode.js?v=__BUILD__';
import { autoLinkDraft } from './draft-link.js?v=__BUILD__';
import { pollDraft } from './draft.js?v=__BUILD__';
import { recompute, renderList, renderListMeta } from './list-view.js?v=__BUILD__';
import { updatePinBar } from './next-pick.js?v=__BUILD__';
import { K, activeList, clone, newestListId, save, saveUi, state } from './store.js?v=__BUILD__';

export function persistLists() {
  const local = {},
    team = {};
  for (const [id, l] of Object.entries(state.lists)) (l.team ? team : local)[id] = l;
  save(K.lists, local);
  if (state.team) save(K.teamCache, team);
  save(K.active, state.activeId);
  renderSavedLists();
}

// Add a brand-new list (generated, duplicated, shared) and open it.
export function addList(list) {
  state.lists[list.id] = list;
  if (list.team) list.unsent = true; // cleared once the board has it; re-sent on connect if made while offline
  if (list.team) state.teamCtl?.pushList(list.id);
  openList(list.id);
  persistLists();
}

let saveTimer;

export function touch(l) {
  l.updatedAt = new Date().toISOString();
  if (l.team) state.teamCtl?.pushList(l.id);
  $('#saveState').textContent = l.team ? 'Syncing…' : 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistLists();
    $('#saveState').textContent = l.team ? (state.teamOnline ? 'Synced ✓' : 'Offline · will sync') : 'Saved ✓';
    renderListMeta();
  }, 250);
}

const listsOpen = new Set(); // expanded groups, this visit only

export function renderSavedLists() {
  const ls = Object.values(state.lists).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const item = (l) => `
    <li class="${l.id === state.activeId ? 'active' : ''}"><button data-id="${l.id}">
      <span class="sl-name">${esc(l.name)}</span><span class="sl-meta">${l.order.length} · ${relTime(l.updatedAt)}</span>
    </button></li>`;
  // Each group is folded to just the open list until you expand it.
  const group = (key, title, lists) => {
    const none = !activeList() && key !== 'archived'; // nothing open yet: show what there is to choose
    const open = none || listsOpen.has(key);
    const shown = lists.filter((l) => open || l.id === state.activeId);
    return `<li class="grp"><button data-grp="${key}" aria-expanded="${open}"><span>${title} · ${lists.length}</span><span>${none ? '' : open ? 'Hide' : 'Show all'}</span></button></li>${shown.map(item).join('')}`;
  };
  const live = ls.filter((l) => !l.archived),
    old = ls.filter((l) => l.archived);
  let html;
  if (!state.team) html = live.length ? live.map(item).join('') : '<li class="none">Nothing saved yet.</li>';
  else {
    const team = live.filter((l) => l.team),
      local = live.filter((l) => !l.team);
    html =
      (team.length
        ? group('team', 'Team lists', team)
        : '<li class="none">No team lists yet. Generate one below.</li>') +
      (local.length ? group('local', 'Not on the team board', local) : '');
  }
  $('#savedLists').innerHTML = html + (old.length ? group('archived', 'Archived', old) : '');
  renderTeamRow();
}

$('#savedLists').onclick = (e) => {
  const g = e.target.closest('button[data-grp]')?.dataset.grp;
  if (g) {
    if (!listsOpen.delete(g)) listsOpen.add(g);
    renderSavedLists();
    $(`#savedLists [data-grp=${g}]`)?.focus();
    return;
  }
  const b = e.target.closest('button[data-id]');
  if (b) {
    listsOpen.clear();
    openList(b.dataset.id);
  }
};

export function openList(id) {
  state.activeId = id;
  state.ui.shown = 250;
  state.ui.sort = null;
  state.ui.tag = '';
  save(K.active, id);
  recompute();
  pollDraft();
  autoLinkDraft(activeList());
  maybeOpenDraftMode();
  renderSavedLists();
  showSetup(false);
}

// Phones show either the open list or the setup panels; desktop always shows both.
function showSetup(on, target) {
  document.body.classList.toggle('setup-open', on);
  if (on && target) $(target).scrollIntoView({ block: 'start' });
  else window.scrollTo(0, 0);
  updatePinBar();
}

$('#navLists').onclick = () => {
  listsOpen.add('team');
  renderSavedLists();
  showSetup(true);
};

$('#navNew').onclick = () => showSetup(true, '#genCard');

$('#navBack').onclick = () => showSetup(false);

const closeMenu = () => {
  $('#moreMenu').classList.add('hidden');
  $('#moreMenuBtn').setAttribute('aria-expanded', 'false');
};

$('#moreMenuBtn').onclick = () => {
  const open = !$('#moreMenu').classList.toggle('hidden');
  $('#moreMenuBtn').setAttribute('aria-expanded', String(open));
  if (open) $('#moreMenu button').focus();
};

document.addEventListener('click', (e) => {
  if (!e.target.closest('#moreMenuBtn')) closeMenu();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#moreMenu').classList.contains('hidden')) {
    closeMenu();
    $('#moreMenuBtn').focus();
  }
});

$('#listName').oninput = (e) => {
  const l = activeList();
  if (!l) return;
  l.name = e.target.value || 'Untitled list';
  touch(l);
};

$('#listNotes').oninput = (e) => {
  const l = activeList();
  if (!l) return;
  l.notes = e.target.value;
  touch(l);
};

$('#dupBtn').onclick = () => {
  const l = activeList();
  if (!l) return;
  const c = {
    ...clone(l),
    id: uid(),
    name: l.name + ' (copy)',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  delete c.editedBy;
  delete c.editedAt;
  if (state.team) c.team = true;
  addList(c);
  toast(c.team ? 'List duplicated on the team board' : 'List duplicated');
};

$('#deleteBtn').onclick = () => {
  const l = activeList();
  if (!l) return;
  if (l.team && !state.teamCtl) return toast('Reconnect to the team board to delete team lists');
  if (
    !confirm(
      l.team
        ? `Delete “${l.name}” from the team board for everyone? This can't be undone.`
        : `Delete “${l.name}”? This can't be undone.`,
    )
  )
    return;
  if (l.team) state.teamCtl.removeList(l.id).catch((e) => toast('Delete failed: ' + e.message));
  delete state.lists[l.id];
  state.activeId = newestListId();
  persistLists();
  recompute();
  toast('List deleted');
};

$('#archiveBtn').onclick = () => {
  const l = activeList();
  if (!l) return;
  l.archived = !l.archived;
  touch(l);
  const undo = () => {
    l.archived = !l.archived;
    touch(l);
    openList(l.id);
  };
  if (l.archived) {
    state.activeId = newestListId();
    recompute();
  } else renderListMeta();
  persistLists();
  toast(l.archived ? `Archived “${l.name}”${l.team ? ' for the team' : ''}` : 'Back in your lists', {
    label: 'Undo',
    fn: undo,
  });
};

$('#tagFilter').onchange = (e) => {
  state.ui.tag = e.target.value;
  renderList();
};

$('#doubleMode').onchange = (e) => {
  const l = activeList();
  if (!l) return;
  l.doubleMode = e.target.checked;
  touch(l);
  renderList();
};

$('#hidePicked').onchange = (e) => {
  state.ui.hidePicked = e.target.checked;
  saveUi();
  renderList();
};

$('#metric').onchange = (e) => {
  state.ui.metric = e.target.value;
  saveUi();
  renderList();
};

$('#search').oninput = (e) => {
  state.ui.search = e.target.value.trim().toLowerCase();
  renderList();
};

$('#moreBtn').onclick = () => {
  state.ui.shown += 250;
  renderList();
};
