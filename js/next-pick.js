// The Next best pick card and the bar that stays pinned while scrolling.
import { $, copyText, esc, fmt, toast } from './dom.js?v=__BUILD__';
import { pollDraft, slffStrip, slffTeam, slffUpdated } from './draft.js?v=__BUILD__';
import { openDrawer } from './drawer.js?v=__BUILD__';
import { isGone, pickCount, togglePick } from './picks.js?v=__BUILD__';
import { listOdds, oddsChip, pct } from './odds.js?v=__BUILD__';
import { regionCount } from './pools.js?v=__BUILD__';
import { openRosters } from './rosters.js?v=__BUILD__';
import { openSettings } from './settings.js?v=__BUILD__';
import { activeList, state } from './store.js?v=__BUILD__';
import { isAvoid, tagChip } from './tags.js?v=__BUILD__';

// Available teams in list order, leaving out ones tagged Avoid (unless that's all that's left).
export function pickable(l) {
  const left = l.order.filter((t) => !isGone(l, t)),
    good = left.filter((t) => !isAvoid(t));
  return good.length ? good : left;
}

// "Our next pick is #29 …" line for the card and draft mode.
export function oddsLine(odds, t) {
  if (!odds) return '';
  const p = odds.of(t);
  return `<b>${pct(p)}</b> chance ${t} lasts to our ${odds.onClock ? 'following' : 'next'} pick (#${odds.atPick}, ${odds.wait} other pick${odds.wait === 1 ? '' : 's'} first)`;
}

// The highest team on the list that can still be picked (follows manual ordering).
export function renderNextPick(l) {
  const box = $('#nextPick');
  const avail = pickable(l),
    odds = listOdds(l);
  const strip = slffStrip(l);
  renderPinBar(l, avail[0]);
  if (!avail.length) {
    box.innerHTML = `${strip}<div class="np-done">Board cleared: every team on this list is taken.</div>`;
    return;
  }
  const t = avail[0],
    r = state.rows.get(t) || {};
  const rank = l.order.indexOf(t) + 1,
    c = pickCount(l, t);
  const twoPlay = l.pool?.type === 'region' && regionCount(t, l.pool.value) >= 2;
  const stat = (k, v, d = 0) =>
    `<div class="np-stat"><div class="k">${k}</div><div class="v">${v == null ? '—' : fmt(v, d)}</div></div>`;
  box.innerHTML = `${strip}
    <div class="np-main">
      <div class="np-label">Next best pick <span>#${rank} on this list${c ? ` · taken ${c} of 2` : ''}</span></div>
      <div class="np-team"><button class="np-num" data-open="${t}" title="Open team details">${t}</button>${twoPlay ? '<span class="chip np-chip">2-Play</span>' : ''}${tagChip(t)}</div>
      <div class="np-name">${esc(r.name || '')}</div>
      ${odds ? `<div class="np-odds">${oddsLine(odds, t)}</div>` : ''}
    </div>
    <div class="np-stats">${stat('Score', r.score, 1)}${stat('Shooter', r.shooterEpa)}${stat('Pick/place', r.pnpEpa)}${stat('Awards', r.awardAvg, 1)}</div>
    <div class="np-actions">
      <button class="primary" data-pick="${t}">${c ? 'Mark taken twice' : 'Mark taken'}</button>
      <button class="ghost" data-copy="${t}">Copy #</button>
    </div>
    ${
      avail.length > 1
        ? `<div class="np-next"><span>Then</span>${avail
            .slice(1, 6)
            .map(
              (u) =>
                `<button data-open="${u}" title="${esc(state.rows.get(u)?.name || '')}">${u}${oddsChip(odds, u, true)}</button>`,
            )
            .join('')}</div>`
        : ''
    }`;
}

$('#nextPick').onclick = async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.id === 'slffRefresh') {
    b.textContent = 'checking…';
    pollDraft(false, true).then(() => {
      const rb = $('#slffRefresh'),
        d = state.slff[activeList()?.slff?.draftId];
      if (rb && d?.teams) rb.textContent = slffUpdated(d);
    });
    return;
  }
  if (b.dataset.settings) {
    openSettings();
    $('#slffKey').focus();
    return;
  }
  if (b.dataset.rosters) openRosters();
  else if (b.dataset.pick) togglePick(+b.dataset.pick);
  else if (b.dataset.open) openDrawer(+b.dataset.open);
  else if (b.dataset.copy) {
    await copyText(b.dataset.copy);
    toast(`Copied ${b.dataset.copy}`);
  }
};

// Slim copy of the next-pick card, pinned under the top bar once the card scrolls away.
function renderPinBar(l, t) {
  const bar = $('#pinBar');
  bar.dataset.empty = t ? '' : '1';
  if (!t) return updatePinBar();
  const d = l.slff && state.slff[l.slff.draftId],
    cur = d?.teams && d.current;
  const me = cur && cur.team_id === l.slff.ourTeam;
  const clock = !cur
    ? ''
    : me
      ? `<b class="np-clock-me">You're on the clock</b>`
      : `On the clock: <b>${esc(slffTeam(l, cur.team_id).short)}</b>`;
  bar.classList.toggle('me', !!me);
  bar.innerHTML = `<div class="pin-in"><span class="pin-k">Next</span><button class="pin-num" data-open="${t}" title="Open team details">${t}</button>
    <span class="pin-name">${esc(state.rows.get(t)?.name || '')}</span><span class="pin-clock">${clock}</span>
    <button class="primary" data-pick="${t}">${pickCount(l, t) ? 'Taken twice' : 'Mark taken'}</button></div>`;
  updatePinBar();
}

export function updatePinBar() {
  const r = $('#nextPick').getBoundingClientRect();
  $('#pinBar').classList.toggle(
    'hidden',
    !activeList() || !!$('#pinBar').dataset.empty || !r.height || r.bottom > $('.topbar').offsetHeight,
  );
}

addEventListener('resize', updatePinBar);

$('#pinBar').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.pick) togglePick(+b.dataset.pick);
  else openDrawer(+b.dataset.open);
};

addEventListener('scroll', updatePinBar, { passive: true });
