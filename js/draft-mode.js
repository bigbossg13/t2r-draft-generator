// Draft mode: a full-screen view with only the clock, the next pick, search and the list.
import { $, copyText, esc, fmt, toast } from './dom.js?v=__BUILD__';
import { isMoving, pollDraft, slffTeam, timeLeft } from './draft.js?v=__BUILD__';
import { openDrawer } from './drawer.js?v=__BUILD__';
import { oddsLine, pickable } from './next-pick.js?v=__BUILD__';
import { listOdds, oddsChip } from './odds.js?v=__BUILD__';
import { draftPicks, isGone, pickCount, togglePick } from './picks.js?v=__BUILD__';
import { regionCount } from './pools.js?v=__BUILD__';
import { ourTurns } from './snake.js?v=__BUILD__';
import { activeList, state } from './store.js?v=__BUILD__';
import { isAvoid, tagChip } from './tags.js?v=__BUILD__';

const ROWS = 40;
let query = '';

export const inDraftMode = () => document.body.classList.contains('drafting');

export function openDraftMode() {
  if (!activeList()) return;
  query = '';
  $('#dmSearch').value = '';
  document.body.classList.add('drafting');
  $('#draftMode').classList.remove('hidden');
  renderDraftMode();
  $('#dmExit').focus({ preventScroll: true });
  $('#draftMode').scrollTop = 0;
}

// Closing it keeps it closed for that draft until the next day.
const offKey = () => `t2r.dmOff.${activeList()?.slff?.draftId}.${new Date().toDateString()}`;

function closeDraftMode() {
  try {
    sessionStorage.setItem(offKey(), '1');
  } catch {
    /* private mode */
  }
  document.body.classList.remove('drafting');
  $('#draftMode').classList.add('hidden');
  $('#draftModeBtn').focus({ preventScroll: true });
}

// Opens by itself when the open list's draft is picking now, unless you're in the middle of something.
export function maybeOpenDraftMode() {
  const l = activeList();
  if (inDraftMode() || !l?.slff || !isMoving(state.slff[l.slff.draftId])) return;
  if (document.querySelector('dialog[open], .drawer.open') || /INPUT|TEXTAREA/.test(document.activeElement?.tagName))
    return;
  try {
    if (sessionStorage.getItem(offKey())) return;
  } catch {
    /* private mode */
  }
  openDraftMode();
}

function clockHtml(l) {
  const d = l.slff && state.slff[l.slff.draftId];
  if (!l.slff) return '<b>No draft linked</b><span>Mark teams taken as they go.</span>';
  if (!d?.teams) return `<b>${esc(l.slff.draftName)}</b><span>${esc(d?.err || 'Loading picks…')}</span>`;
  if (!d.current) return `<b>${esc(d.status)}</b><span>${d.made}${d.total ? ` of ${d.total}` : ''} picks made</span>`;
  const me = d.current.team_id === l.slff.ourTeam,
    turns = ourTurns(d, l.slff.ourTeam),
    away = turns?.length ? turns[0] - d.current.pick_number : null;
  const time = d.current.deadline_utc
    ? `<span class="dm-time" data-deadline="${esc(d.current.deadline_utc)}">${timeLeft(d.current.deadline_utc)}</span>`
    : '';
  const next = me
    ? `Pick ${d.current.pick_number}${turns?.[1] ? `, then #${turns[1]}` : ''}`
    : `Pick ${d.current.pick_number}${away ? `. We're up in ${away} (#${turns[0]})` : ''}`;
  return `<b>${me ? "You're on the clock" : `${esc(slffTeam(l, d.current.team_id).short)} is picking`}</b>${time}<span>${next}${d.err ? ` · ${esc(d.err)}` : ''}</span>`;
}

export function renderDraftMode() {
  if (!inDraftMode()) return;
  const l = activeList();
  if (!l) return closeDraftMode();
  const d = l.slff && state.slff[l.slff.draftId],
    odds = listOdds(l),
    avail = pickable(l),
    top = avail[0];
  $('#draftMode').classList.toggle('me', !!d?.current && d.current.team_id === l.slff.ourTeam);
  $('#dmTitle').textContent = l.slff?.draftName || l.name;
  $('#dmClock').innerHTML = clockHtml(l);
  const r = state.rows.get(top) || {};
  $('#dmNext').innerHTML = top
    ? `<div class="np-label">Next best pick</div>
      <button class="dm-num" data-open="${top}" title="Open team details">${top}</button>
      <div class="dm-name">${esc(r.name || '')} ${twoPlay(l, top)}${tagChip(top)}</div>
      <div class="dm-facts"><span>Score <b>${fmt(r.score)}</b></span><span>Shooter <b>${fmt(r.shooterEpa, 0)}</b></span><span>Pick/place <b>${fmt(r.pnpEpa, 0)}</b></span><span>Awards <b>${fmt(r.awardAvg)}</b></span></div>
      ${odds ? `<p class="np-odds">${oddsLine(odds, top)}</p>` : ''}
      ${state.notes[top] ? `<p class="dm-note">${esc(state.notes[top])}</p>` : ''}
      <div class="dm-actions"><button class="primary" data-copy="${top}">Copy ${top}</button><button class="ghost" data-pick="${top}">${pickCount(l, top) ? 'Mark taken twice' : 'Mark taken'}</button></div>`
    : '<p>Every team on this list is taken.</p>';
  const ours = Object.entries(d?.picks || {}).filter(([, ps]) => ps.some((p) => p.by === l.slff.ourTeam));
  $('#dmOurs').innerHTML = ours.length
    ? `<span class="hint">Our picks</span> ${ours.map(([t]) => `<button class="team-pill" data-open="${t}">${t}</button>`).join('')}`
    : '';
  const hit = (t) => String(t).startsWith(query) || (state.rows.get(t)?.name || '').toLowerCase().includes(query);
  // Searching also finds taken teams, so "is 254 gone?" gets an answer.
  const shown = query ? l.order.filter(hit) : l.order.filter((t) => !isGone(l, t) && t !== top);
  $('#dmList').innerHTML =
    shown
      .slice(0, ROWS)
      .map((t) => rowHtml(l, t, odds))
      .join('') || `<li class="dm-empty">${query ? 'No teams match.' : 'Nothing else left on this list.'}</li>`;
  $('#dmMore').textContent = shown.length > ROWS ? `Showing ${ROWS} of ${shown.length}. Search to find the rest.` : '';
}

const twoPlay = (l, t) =>
  l.pool?.type === 'region' && regionCount(t, l.pool.value) >= 2 ? '<span class="chip">2-Play</span>' : '';

function rowHtml(l, t, odds) {
  const r = state.rows.get(t) || {},
    gone = isGone(l, t),
    dp = draftPicks(l, t);
  const status = gone
    ? `<span class="hint">${dp ? `${esc(slffTeam(l, dp[0].by).short)}${dp[0].n ? ` · #${dp[0].n}` : ''}` : 'Taken'}</span>`
    : `<button class="ghost" data-pick="${t}" aria-label="Mark ${t} taken">Mark<span class="dm-wide"> taken</span></button>`;
  return `<li class="${gone ? 'gone' : ''}${isAvoid(t) ? ' avoid' : ''}"><span class="dm-rank">${l.order.indexOf(t) + 1}</span>
    <button class="dm-team" data-open="${t}"><b>${t}</b><span>${esc(r.name || '')}</span></button>
    <span class="dm-tags">${twoPlay(l, t)}${tagChip(t)}${gone ? '' : oddsChip(odds, t, true)}</span>${status}</li>`;
}

$('#draftModeBtn').onclick = openDraftMode;
$('#dmExit').onclick = closeDraftMode;
$('#dmCopy').onclick = () => $('#copyBtn').click();
$('#dmRefresh').onclick = async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  await pollDraft(false, true);
  b.disabled = false;
};
$('#dmSearch').oninput = (e) => {
  query = e.target.value.trim().toLowerCase();
  renderDraftMode();
};
$('#draftMode').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.pick) togglePick(+b.dataset.pick);
  else if (b.dataset.open) openDrawer(+b.dataset.open);
  else if (b.dataset.copy) {
    await copyText(b.dataset.copy);
    toast(`Copied ${b.dataset.copy}`);
  }
});
// Runs before the drawer's own Escape handler, so Escape closes one layer at a time.
document.addEventListener(
  'keydown',
  (e) => {
    if (e.key === 'Escape' && inDraftMode() && !document.querySelector('dialog[open], .drawer.open')) closeDraftMode();
  },
  true,
);
