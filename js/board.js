// Team board window and live sync with teammates.
import { boardExists, createBoard, hashPasscode, startSync } from './team.js?v=__BUILD__';
import { $, esc, toast } from './dom.js?v=__BUILD__';
import { applySlffKey, pollDraft } from './draft.js?v=__BUILD__';
import { drawerTeam, renderDrawer } from './drawer.js?v=__BUILD__';
import { recompute, renderList, renderListMeta } from './list-view.js?v=__BUILD__';
import { persistLists, renderSavedLists } from './lists.js?v=__BUILD__';
import { renderSlffTeam } from './settings.js?v=__BUILD__';
import { K, activeList, newestListId, save, state } from './store.js?v=__BUILD__';
import { onBoardTags, setTag } from './tags.js?v=__BUILD__';

export function renderTeamRow() {
  const row = $('#teamRow');
  if (!state.team) {
    row.innerHTML = `<button class="ghost sm" id="teamOpen">Join team board</button><span class="hint">Share lists, picks &amp; notes live</span>`;
  } else {
    const n = state.teamPresence.length;
    const who = [...new Set(state.teamPresence)];
    row.innerHTML = `<button class="team-status" id="teamOpen" title="${esc(who.join(', ') || 'Team board')}">
      <span class="dot ${state.teamCtl ? (state.teamOnline ? 'ok' : 'warn') : 'busy'}"></span>
      <span>Team board · ${state.teamCtl ? (state.teamOnline ? `${n} online` : 'offline') : 'connecting…'}</span></button>`;
  }
  $('#teamOpen').onclick = openTeamDlg;
}

let renderQueued = false;

function queueRender(full) {
  if (full) queueRender.full = true;
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    persistLists();
    if (queueRender.full) {
      queueRender.full = false;
      recompute();
      if (drawerTeam != null && document.activeElement?.id !== 'teamNote') renderDrawer(drawerTeam);
    } else renderListMeta();
  });
}

export async function connectTeam() {
  const t = state.team;
  if (!t) return;
  renderTeamRow();
  try {
    state.teamCtl = await startSync(
      t.key,
      { name: t.name },
      {
        getList: (id) => state.lists[id],
        onList(id, list, meta, metaOnly) {
          if (metaOnly) {
            const l = state.lists[id];
            if (l && meta) {
              delete l.unsent;
              l.editedBy = meta.by;
              l.editedAt = meta.at;
            }
            queueRender(false);
            return;
          }
          if (!list) {
            if (!state.lists[id]) return;
            const wasActive = state.activeId === id;
            delete state.lists[id];
            if (wasActive) {
              state.activeId = newestListId();
              toast('That list was deleted from the team board');
            }
            queueRender(true);
            return;
          }
          const cur = state.lists[id];
          const next = { ...list, team: true, editedBy: meta?.by, editedAt: meta?.at };
          if (cur) {
            for (const k of Object.keys(cur)) delete cur[k];
            Object.assign(cur, next);
          } else state.lists[id] = next;
          queueRender(id === state.activeId);
        },
        onNote(team, text) {
          if (drawerTeam === +team && document.activeElement?.id === 'teamNote') return; // don't clobber typing
          if (text) state.notes[team] = text;
          else delete state.notes[team];
          save(K.notes, state.notes);
          queueRender(true);
        },
        onPresence(names) {
          state.teamPresence = names;
          renderTeamRow();
        },
        onSlffKey(k) {
          state.teamSlffKey = k;
          applySlffKey();
          if ($('#settingsDlg').open) renderSlffTeam();
        },
        onTags: onBoardTags,
        onStatus(online, err) {
          state.teamOnline = online;
          renderTeamRow();
          if (err) toast(err);
        },
        onReady() {},
      },
    );
    for (const l of Object.values(state.lists)) if (l.team && l.unsent) state.teamCtl.pushList(l.id);
    pollDraft(); // start following the open draft through the board
    renderTeamRow();
    renderSavedLists();
    renderList();
  } catch (e) {
    state.teamCtl = null;
    renderTeamRow();
    toast('Team board: ' + e.message);
  }
}

function openTeamDlg() {
  const joined = !!state.team;
  $('#teamJoin').classList.toggle('hidden', joined);
  $('#teamManage').classList.toggle('hidden', !joined);
  $('#teamMsg').textContent = '';
  $('#teamJoinBtn').textContent = 'Join';
  delete $('#teamJoinBtn').dataset.create;
  $('#teamPass').value = '';
  $('#teamName').value = state.team?.name || state.settings.name || '';
  $('#teamName2').value = state.team?.name || '';
  $('#teamWho').textContent = state.teamCtl
    ? state.teamOnline
      ? `${state.teamPresence.length} online: ${[...new Set(state.teamPresence)].join(', ')}`
      : 'offline, changes will sync when back'
    : 'not connected';
  $('#teamDlg').showModal();
}

async function joinTeam() {
  const pass = $('#teamPass').value,
    name = $('#teamName').value.trim();
  const msg = $('#teamMsg'),
    btn = $('#teamJoinBtn');
  if (pass.trim().length < 6) {
    msg.textContent = 'Passcode must be at least 6 characters.';
    return;
  }
  if (!name) {
    msg.textContent = 'Add your name so the team can see who edited what.';
    return;
  }
  btn.disabled = true;
  msg.textContent = 'Connecting…';
  try {
    const key = await hashPasscode(pass);
    if (btn.dataset.create !== key && !(await boardExists(key))) {
      msg.textContent =
        'No team board uses this passcode yet. Check the spelling, or click Create board to start a new one.';
      btn.textContent = 'Create board';
      btn.dataset.create = key;
      return;
    }
    if (btn.dataset.create === key) await createBoard(key);
    state.team = { key, name };
    save(K.team, state.team);
    state.settings.name = name;
    save(K.settings, state.settings);
    $('#teamDlg').close();
    const myTags = { ...state.tags };
    await connectTeam();
    if (state.teamCtl) {
      for (const [t, v] of Object.entries(state.notes)) state.teamCtl.setNote(t, v); // share this browser's notes
      for (const [t, tag] of Object.entries(myTags)) if (!state.tags[t]) setTag(+t, tag);
      toast('Joined the team board');
    }
  } catch (e) {
    msg.textContent = e.message;
  } finally {
    btn.disabled = false;
  }
}

$('#teamJoinBtn').onclick = joinTeam;

$('#teamForm').onsubmit = (e) => {
  if (!state.team && e.submitter?.value !== 'cancel') {
    e.preventDefault();
    joinTeam();
  }
};

$('#teamName2').onchange = (e) => {
  const n = e.target.value.trim();
  if (!n || !state.team) return;
  state.team.name = n;
  save(K.team, state.team);
  state.teamCtl?.setName(n);
  toast('Name updated');
};

$('#teamLeaveBtn').onclick = () => {
  if (state.teamCtl?.hasPending() && !confirm('Some changes are still syncing. Leave anyway?')) return;
  if (
    !confirm(
      'Leave the team board on this browser? Team lists stay on the board for everyone else; rejoin any time with the passcode.',
    )
  )
    return;
  state.teamCtl?.stop();
  state.teamCtl = null;
  state.team = null;
  state.teamPresence = [];
  state.teamSlffKey = '';
  applySlffKey();
  for (const [id, l] of Object.entries(state.lists)) if (l.team) delete state.lists[id];
  if (!state.lists[state.activeId]) state.activeId = Object.values(state.lists)[0]?.id || null;
  try {
    localStorage.removeItem(K.team);
    localStorage.removeItem(K.teamCache);
  } catch {}
  $('#teamDlg').close();
  persistLists();
  recompute();
  toast('Left the team board');
};

$('#shareBtn').onclick = () => {
  const l = activeList();
  if (!l || l.team || !state.teamCtl) return;
  if (!confirm(`Move “${l.name}” to the team board? Everyone on the board will be able to see and edit it.`)) return;
  l.team = true;
  l.unsent = true;
  l.updatedAt = new Date().toISOString();
  state.teamCtl.pushList(l.id);
  persistLists();
  renderList();
  toast('Shared to the team board');
};

window.addEventListener('beforeunload', (e) => {
  if (state.teamCtl?.hasPending()) {
    e.preventDefault();
    e.returnValue = '';
  }
});
