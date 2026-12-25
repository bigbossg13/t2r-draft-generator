// Every draft we're in, on one page: who's on the clock, when we pick next, and who we have.
import { hasSlffKey } from './slff.js?v=__BUILD__';
import { ourTurns } from './snake.js?v=__BUILD__';
import { $, esc } from './dom.js?v=__BUILD__';
import { currentDrafts, findOurTeam } from './draft-link.js?v=__BUILD__';
import { isMoving, pollDraft, sinceTry, slffDone, slffEvery, timeLeft, watchDrafts } from './draft.js?v=__BUILD__';
import { openList } from './lists.js?v=__BUILD__';
import { openSettings } from './settings.js?v=__BUILD__';
import { state } from './store.js?v=__BUILD__';

let drafts = null, // this season's drafts, once loaded
  error = '';

const isOpen = () => $('#draftsDlg').open;

const listsFor = (id) =>
  Object.values(state.lists)
    .filter((l) => l.slff?.draftId === id && !l.archived)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

// Our fantasy team's id in a draft: from a linked list, else by name.
export function ourTeamIn(id) {
  return listsFor(id).find((l) => l.slff.ourTeam)?.slff.ourTeam || findOurTeam(state.slff[id]?.teams || {});
}

// SLFF's start times are Eastern clock times that end in Z.
export function easternToMs(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    })
      .formatToParts(t)
      .map((x) => [x.type, +x.value]),
  );
  return t + (t - (t % 60e3) - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute));
}

const started = (x) => !x.start_time || easternToMs(x.start_time) <= Date.now();

export const overviewIds = () => (drafts && (isOpen() || state.alerts.on) ? drafts.map((x) => x.id) : []);

export function resetAllDrafts() {
  drafts = null;
  if (isOpen() || state.alerts.on) loadAllDrafts();
}

let loading = null,
  lastLoad = 0;

export async function loadAllDrafts() {
  if (!drafts && hasSlffKey()) {
    lastLoad = Date.now();
    loading ||= getDrafts().finally(() => (loading = null));
    renderAllDrafts();
    await loading;
  }
  renderAllDrafts();
}

// From the team board when someone there has asked in the last hour, else from SLFF.
async function getDrafts() {
  error = '';
  try {
    for (let i = 0; i < 20 && state.team && !state.teamCtl; i++) await new Promise((r) => setTimeout(r, 250));
    const ctl = state.teamCtl;
    const shared = ctl && (await ctl.sharedDrafts().catch(() => null));
    drafts = shared ? shared.map(cleanDraft).filter((x) => x.id) : (await currentDrafts()).map(cleanDraft);
    if (!shared && drafts.length) ctl?.shareDrafts(drafts);
    watchDrafts();
  } catch (e) {
    error = e.message;
  }
}

const cleanDraft = (x) => ({
  id: +x.id,
  draft_name: String(x.draft_name || ''),
  start_time: x.start_time ? String(x.start_time) : null,
});

// The league runs about 20 drafts at once and the API allows 20 requests a minute for the whole team, so
// this page gets one request every 5 seconds, shared by everyone on the board (the open list's own draft
// is checked separately). Drafts where our turn is close go first.
let looking = false;
export async function pollNextDraft() {
  if (looking) return;
  if (!drafts && (isOpen() || state.alerts.on) && hasSlffKey() && Date.now() - lastLoad > 60e3) loadAllDrafts(); // retry
  if (!overviewIds().length) return;
  const wait = (x) => sinceTry(x.id) - overviewEvery(x.id);
  const due = drafts
    .filter((x) => {
      const d = state.slff[x.id];
      if (d?.teams && (slffDone(d) || !ourTeamIn(x.id) || !started(x))) return false;
      return wait(x) >= 0;
    })
    .sort((a, b) => isNear(b.id) - isNear(a.id) || wait(b) - wait(a))[0];
  if (!due) return;
  looking = true;
  try {
    if (state.teamCtl && state.teamOnline && !(await state.teamCtl.claimSlff('overview', 4500).catch(() => true)))
      return;
    await pollDraft(false, false, due.id, overviewEvery(due.id));
  } finally {
    looking = false;
  }
}

function isNear(id) {
  const d = state.slff[id];
  if (!isMoving(d)) return false;
  const turn = ourTurns(d, ourTeamIn(id))?.[0];
  return !!turn && turn - d.current.pick_number <= state.alerts.away + 1;
}

function overviewEvery(id) {
  const d = state.slff[id];
  if (!d?.teams) return 60e3; // not loaded yet: try again in a minute if it failed
  return isNear(id) ? 30e3 : Math.max(90e3, slffEvery(d));
}

export function onDraftUpdate() {
  renderDraftCount();
  if (isOpen()) renderAllDrafts();
}

const mine = (id) => {
  const d = state.slff[id],
    us = d?.teams && ourTeamIn(id);
  return us ? { d, us } : null;
};

export function renderDraftCount() {
  const n = Object.keys(state.slff).filter((id) => isMoving(state.slff[id]) && mine(+id)).length;
  $('#draftsBtn').innerHTML = `Drafts${n ? ` <span class="live-count">${n} live</span>` : ''}`;
}

function nextTurn(d, us) {
  if (slffDone(d)) return { text: 'Finished', sort: 1e6 };
  const turns = ourTurns(d, us);
  if (!turns) return { text: '—', sort: 1e5 };
  if (!turns.length) return { text: 'No picks left', sort: 1e5 };
  const now = d.current?.pick_number ?? d.made + 1,
    away = turns[0] - now;
  if (!d.current && !d.made) return { text: `Pick ${turns[0]} once it starts`, sort: 1e4 + turns[0] };
  if (!away) return { text: 'Now', sort: 0, me: true };
  return { text: `In ${away} pick${away === 1 ? '' : 's'} (#${turns[0]})`, sort: away };
}

export function renderAllDrafts() {
  renderDraftCount();
  if (!isOpen()) return;
  const box = $('#draftsBody');
  if (!hasSlffKey()) {
    box.innerHTML = `<p>Live drafts need an SLFF API key. ${state.team ? '' : 'Join the team board to use the shared key, or '}<button type="button" class="link" data-act="settings">add one in Settings</button>.</p>`;
    return;
  }
  if (!drafts) {
    box.innerHTML = `<p class="hint">${error ? esc(error) : 'Loading drafts…'}</p>`;
    return;
  }
  const rows = drafts
    .map((x) => ({ x, m: mine(x.id), loaded: !!state.slff[x.id]?.teams }))
    .filter((r) => r.m || !r.loaded)
    .map((r) => ({ ...r, turn: r.m ? nextTurn(r.m.d, r.m.us) : { text: '', sort: 1e7 } }))
    .sort((a, b) => a.turn.sort - b.turn.sort || a.x.draft_name.localeCompare(b.x.draft_name));
  box.innerHTML = rows.length
    ? `<div class="scroll-x"><table class="plain"><thead><tr><th>Draft</th><th>On the clock</th><th>We pick</th><th>Our teams</th><th></th></tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`
    : '<p>None of this season’s drafts include our team yet.</p>';
}

function row({ x, m, turn }) {
  const link = `<a href="https://slff.brennanbibic.com/drafts/${x.id}" target="_blank" rel="noopener">${esc(x.draft_name)}</a>`;
  if (!m) {
    const err = state.slff[x.id]?.err;
    return `<tr><td>${link}</td><td colspan="4" class="hint">${err ? esc(err) : 'Loading…'}</td></tr>`;
  }
  const { d, us } = m,
    list = listsFor(x.id)[0],
    ours = Object.entries(d.picks)
      .flatMap(([t, ps]) => ps.filter((p) => p.by === us).map((p) => [t, p.n ?? 999]))
      .sort((a, b) => a[1] - b[1])
      .map(([t]) => t);
  let clock = esc(d.status);
  if (d.current) {
    clock = d.current.team_id === us ? '<b>Us</b>' : esc(d.teams[d.current.team_id]?.short || '?');
    clock += ` <span class="hint">pick ${d.current.pick_number}${d.total ? ` of ${d.total}` : ''}</span>`;
    if (isMoving(d))
      clock += ` <span class="hint" data-deadline="${esc(d.current.deadline_utc)}">${timeLeft(d.current.deadline_utc)}</span>`;
  }
  return `<tr class="${turn.me ? 'me' : ''}"><td>${link}</td><td>${clock}</td><td>${turn.me ? '<b>Now</b>' : turn.text}</td><td class="wrap">${ours.join(', ') || '<span class="hint">None yet</span>'}</td>
    <td>${list ? `<button type="button" class="ghost sm" data-list="${esc(list.id)}">Open list</button>` : '<span class="hint">No list yet</span>'}</td></tr>`;
}

$('#draftsBtn').onclick = () => {
  $('#draftsDlg').showModal();
  loadAllDrafts();
};

$('#draftsBody').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('#draftsDlg').close();
  if (b.dataset.list) openList(b.dataset.list);
  else openSettings();
};

$('#draftsDlg').addEventListener('close', watchDrafts);
