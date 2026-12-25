// Follows the linked SLFF draft and shows who has been picked.
import { cleanShared, fetchDraft, fetchDraftStatus, hasSlffKey, setSlffKey } from './slff.js?v=__BUILD__';
import { $, esc } from './dom.js?v=__BUILD__';
import { checkAlerts } from './alerts.js?v=__BUILD__';
import { onDraftUpdate, overviewIds, pollNextDraft, resetAllDrafts } from './all-drafts.js?v=__BUILD__';
import { autoLinkDraft, resetDraftLinks } from './draft-link.js?v=__BUILD__';
import { maybeOpenDraftMode } from './draft-mode.js?v=__BUILD__';
import { renderList } from './list-view.js?v=__BUILD__';
import { renderNextPick } from './next-pick.js?v=__BUILD__';
import { K, activeList, save, state } from './store.js?v=__BUILD__';
import { drag } from './table.js?v=__BUILD__';

// Personal key wins; otherwise the team board's shared key.
export let slffKeyInUse = null;

export function applySlffKey() {
  const k = state.settings.slffKey || state.teamSlffKey || '';
  if (k === slffKeyInUse) return;
  const first = slffKeyInUse === null;
  slffKeyInUse = k;
  setSlffKey(k);
  if (first) return; // boot: the normal startup poll handles it
  slffKeyRejected = false;
  resetDraftLinks();
  resetAllDrafts();
  for (const id of Object.keys(state.slff)) state.slff[id] = { ...state.slff[id], err: null };
  if (k) {
    pollDraft(true);
    autoLinkDraft(activeList());
  }
  renderList();
}

export const slffTeam = (l, id) => state.slff[l.slff?.draftId]?.teams?.[id] || { short: `#${id}`, name: `Team ${id}` };

const fmtWhen = (iso) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

export function slffStrip(l) {
  if (!l.slff) return '';
  const d = state.slff[l.slff.draftId];
  const head = `<a href="https://slff.brennanbibic.com/drafts/${l.slff.draftId}" target="_blank" rel="noopener">${esc(l.slff.draftName || 'SLFF draft')}</a>`;
  if (!hasSlffKey())
    return `<div class="np-draft">${head} <span class="sep">·</span> Live picks need an SLFF API key. ${state.team ? '' : 'Join the team board to use the shared key, or '}<button class="np-refresh" data-settings="1" style="float:none">add one in Settings</button></div>`;
  if (!d?.teams)
    return `<div class="np-draft">${head} <span class="hint">${d?.err ? esc(d.err) : 'Loading picks…'}</span></div>`;
  const ours = Object.entries(d.picks)
    .filter(([, ps]) => ps.some((p) => p.by === l.slff.ourTeam))
    .map(([t]) => t);
  let clock = '';
  if (d.current) {
    const me = d.current.team_id === l.slff.ourTeam,
      tm = slffTeam(l, d.current.team_id);
    clock = me
      ? `<b class="np-clock-me">You're on the clock</b> · pick ${d.current.pick_number}`
      : `On the clock: <b title="${esc(tm.name)}">${esc(tm.short)}</b> · pick ${d.current.pick_number}`;
    if (d.current.deadline_utc)
      clock += isMoving(d)
        ? ` · <span data-deadline="${esc(d.current.deadline_utc)}">${timeLeft(d.current.deadline_utc)}</span>`
        : ` · due ${fmtWhen(d.current.deadline_utc)}`;
  } else clock = esc(d.status || '');
  return `<div class="np-draft${d.current?.team_id === l.slff.ourTeam ? ' me' : ''}">
    ${head} <span class="sep">·</span> ${clock} <span class="sep">·</span> ${d.made}${d.total ? ` of ${d.total}` : ''} pick${d.made === 1 && !d.total ? '' : 's'}
    ${ours.length ? `<span class="sep">·</span> Ours: ${ours.join(', ')}` : ''}
    ${d.made ? '<span class="sep">·</span> <button class="link" data-rosters="1">Compare rosters</button>' : ''}
    ${d.err ? `<span class="hint"> · ${esc(d.err)}</span>` : ''}
    ${slffDone(d) ? '<span class="np-refresh" style="cursor:default">draft finished</span>' : `<button class="np-refresh" id="slffRefresh" title="During a live draft, picks are checked every 15 seconds from 5 to 8 PM Pacific and on until that night's picks stop, and hourly otherwise. Click to check now.">${slffUpdated(d)}</button>`}</div>`;
}

let slffKeyRejected = false; // set on 401/403 so a bad key isn't retried on every check

// Draft window, 5 to 8 PM Pacific: a live draft is checked every 15 seconds, one that hasn't started
// every minute (SLFF caches those for at least that long). A draft still picking at 8 PM keeps its 15
// seconds until the picks stop for the night, 2 AM at the latest. The rest of the day it's hourly.
const DRAFT_WINDOW = { start: 17, end: 20, latest: 2, tz: 'America/Los_Angeles' };

const pacificHour = (t = new Date()) =>
  +new Intl.DateTimeFormat('en-US', { timeZone: DRAFT_WINDOW.tz, hour: 'numeric', hourCycle: 'h23' }).format(t);

const inDraftWindow = () => {
  const h = pacificHour();
  return h >= DRAFT_WINDOW.start && h < DRAFT_WINDOW.end;
};

const lateNight = () => {
  const h = pacificHour();
  return h >= DRAFT_WINDOW.end || h < DRAFT_WINDOW.latest;
};

// Picks are being made now: the clock runs out within half an hour. Overnight the deadline is tomorrow.
export const isMoving = (d) =>
  d?.status === 'In Progress' &&
  !!d.current?.deadline_utc &&
  Math.abs(Date.parse(d.current.deadline_utc) - Date.now()) < 30 * 60e3;

export const slffEvery = (d) => {
  if (inDraftWindow()) return d?.teams && d.status !== 'In Progress' ? 60e3 : 15e3;
  return lateNight() && isMoving(d) ? 15e3 : 3600e3;
};

export function timeLeft(iso) {
  const s = Math.ceil((Date.parse(iso) - Date.now()) / 1000);
  if (s <= 0) return "time's up";
  return s >= 3600 ? fmtWhen(iso) : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`;
}

setInterval(() => {
  for (const el of document.querySelectorAll('[data-deadline]')) el.textContent = timeLeft(el.dataset.deadline);
}, 1000);

export const slffUpdated = (d) =>
  d?.at
    ? `updated ${new Date(d.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: slffEvery(d) < 3600e3 ? '2-digit' : undefined })} · ${{ 15e3: 'every 15 sec', 60e3: 'every minute' }[slffEvery(d)] || 'hourly'}`
    : 'check now';

// Closed or Finalized drafts can't change picks: save them once and never check SLFF for them again.
const SLFF_DONE = new Set(['Closed', 'Finalized']);

export const slffDone = (d) => !!d?.teams && SLFF_DONE.has(d.status);

const slffInflight = new Set(),
  slffLastTry = {};

let slffPauseUntil = 0; // after a 429

// Drafts this tab follows: the open list's, plus the rest of the league when the overview or alerts need them.
export function watchDrafts() {
  const ids = [activeList()?.slff?.draftId, ...overviewIds()].filter((id) => id && !slffDone(state.slff[id]));
  state.teamCtl?.watchSlff([...new Set(ids)], onSharedDraft);
}

// Checks one draft (the open list's by default) unless it's finished or a teammate just did.
export async function pollDraft(full = false, now = false, id = activeList()?.slff?.draftId, every = 0) {
  watchDrafts();
  if (
    !id ||
    slffDone(state.slff[id]) ||
    !hasSlffKey() ||
    slffKeyRejected ||
    slffInflight.has(id) ||
    Date.now() < slffPauseUntil
  )
    return;
  slffInflight.add(id);
  slffLastTry[id] = Date.now();
  try {
    if (await myTurn(id, now, every)) await pollDraftNow(id, full);
  } finally {
    slffInflight.delete(id);
  }
}

// On the team board only one person fetches per interval; the rest get it through onSharedDraft.
async function myTurn(id, now, every) {
  for (let i = 0; i < 20 && state.team && !state.teamCtl; i++) await new Promise((r) => setTimeout(r, 250)); // still connecting
  const ctl = state.teamCtl;
  if (!ctl || !state.teamOnline) return true;
  try {
    if (await ctl.claimSlff(id, now ? 9e3 : Math.max(every, slffEvery(state.slff[id])) - 2e3)) return true;
  } catch (e) {
    console.warn('SLFF claim failed', e);
    return true;
  }
  for (let i = 0; i < 12 && !state.slff[id]?.teams; i++) await new Promise((r) => setTimeout(r, 250));
  return !state.slff[id]?.teams; // whoever claimed it never delivered
}

function onSharedDraft(id, v) {
  const next = cleanShared(v),
    cur = state.slff[id];
  if (!Object.keys(next.teams).length || next.at < (cur?.at || 0) || slffDone(cur)) return;
  applyDraft(id, next);
}

const slffSig = (x) =>
  x && `${x.status}|${x.made}|${x.total}|${x.current?.pick_number}|${x.current?.team_id}|${JSON.stringify(x.picks)}`;

function applyDraft(id, next) {
  const cur = state.slff[id];
  state.slff[id] = { ...next, err: null };
  if (slffDone(next)) save(K.slffDone, Object.fromEntries(Object.entries(state.slff).filter(([, v]) => slffDone(v))));
  onDraftUpdate(id);
  checkAlerts();
  if (activeList()?.slff?.draftId !== id) return;
  if (slffSig(next) !== slffSig(cur) || cur?.err || !cur?.teams) {
    if (!drag) renderList();
  } // a drag redraws the list when it ends
  else {
    const rb = $('#slffRefresh');
    if (rb) rb.textContent = slffUpdated(state.slff[id]);
  }
  maybeOpenDraftMode();
}

async function pollDraftNow(id, full) {
  const cur = state.slff[id];
  try {
    let next;
    if (full || !cur?.teams) {
      next = await fetchDraft(id);
      if (!next.total) next = { ...next, ...(await fetchDraftStatus(id)) };
    } else next = { ...cur, ...(await fetchDraftStatus(id)) };
    applyDraft(id, next);
    const { err, ...shared } = next;
    state.teamCtl?.shareSlff(id, shared);
  } catch (e) {
    state.slff[id] = { ...(state.slff[id] || {}), err: e.message };
    if (e.noKey) slffKeyRejected = true;
    if (e.limited) slffPauseUntil = Date.now() + 60e3;
    else state.teamCtl?.releaseSlff(id);
    if (!drag && activeList()?.slff?.draftId === id) renderNextPick(activeList());
  }
}

export const sinceTry = (id) => Date.now() - (slffLastTry[id] || 0);

// The tab looks every 5 seconds whether a draft is due; most looks make no request. Hidden tabs only
// look when alerts are on.
function look() {
  if (document.visibilityState !== 'visible' && !state.alerts.on) return;
  const id = activeList()?.slff?.draftId;
  if (id && sinceTry(id) >= slffEvery(state.slff[id]) - 500) pollDraft();
  else pollNextDraft();
  checkAlerts();
}

setInterval(look, 5000);

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') look();
});
