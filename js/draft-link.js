// Links a list to its SLFF draft, automatically or by hand.
import { DISTRICT_NAMES } from './api.js?v=__BUILD__';
import { fetchDraft, fetchLeagueDrafts, fetchLeagues, hasSlffKey, suggestDraft } from './slff.js?v=__BUILD__';
import { $, esc, toast } from './dom.js?v=__BUILD__';
import { pollDraft } from './draft.js?v=__BUILD__';
import { renderList } from './list-view.js?v=__BUILD__';
import { touch } from './lists.js?v=__BUILD__';
import { openSettings } from './settings.js?v=__BUILD__';
import { activeList, state } from './store.js?v=__BUILD__';

let slffLeagues = null; // active leagues first

const slffDraftLists = {}; // leagueId -> drafts (cached for the session)

const loadLeagues = async () =>
  (slffLeagues ||= (await fetchLeagues()).sort((a, b) => b.is_active - a.is_active || b.season - a.season));

const currentLeague = () => slffLeagues?.find((x) => x.is_active && /slff/i.test(x.short_name)) || null;

// "2027ont" -> "ont"; empty for lists that aren't a district.
const districtCode = (l) => (l.pool?.type === 'district' ? String(l.pool.value).replace(/^\d{4}/, '') : '');

export const findOurTeam = (teams) =>
  +(Object.entries(teams).find(([, t]) => /t2r|tractor/i.test(`${t.short} ${t.name}`))?.[0] || 0) || null;

// Every draft in the current league season: [{ id, draft_name, status, start_time }].
export async function currentDrafts() {
  await loadLeagues();
  const lg = currentLeague();
  if (!lg) return [];
  return (slffDraftLists[lg.id] ||= await fetchLeagueDrafts(lg.id));
}

// Region and 2027 district lists link themselves to the matching draft in the current SLFF league.
// Unlinking sets l.slff = false, which stops this from re-linking that list.
const autoLinkTried = new Set();

// Start over after the API key changes.
export function resetDraftLinks() {
  autoLinkTried.clear();
  slffLeagues = null;
}

export async function autoLinkDraft(l) {
  if (!l || l.slff !== undefined || autoLinkTried.has(l.id) || !hasSlffKey()) return;
  if (!['region', 'district'].includes(l.pool?.type)) return;
  autoLinkTried.add(l.id);
  try {
    await loadLeagues();
    const lg = currentLeague();
    if (!lg) return;
    if (l.pool.type === 'district' && !String(l.pool.value).startsWith(String(lg.season))) return;
    const drafts = (slffDraftLists[lg.id] ||= await fetchLeagueDrafts(lg.id));
    const code = districtCode(l);
    const names = l.pool.type === 'region' ? [l.pool.value] : [DISTRICT_NAMES[code], code];
    const d = suggestDraft(drafts, names);
    if (!d) return;
    const full = await fetchDraft(d.id);
    state.slff[d.id] = { ...(state.slff[d.id] || {}), ...full };
    const ours = findOurTeam(full.teams);
    if (l.slff !== undefined || !state.lists[l.id]) return; // linked or deleted meanwhile
    l.slff = { league: lg.id, draftId: d.id, draftName: d.draft_name, ourTeam: ours, auto: true };
    touch(l);
    if (activeList() === l) {
      renderList();
      pollDraft(true);
    }
    toast(`Following SLFF ${d.draft_name}: drafted teams are marked automatically`, {
      label: 'Unlink',
      fn: () => {
        l.slff = false;
        touch(l);
        renderList();
      },
    });
  } catch (e) {
    console.warn('SLFF auto-link failed', e);
    autoLinkTried.delete(l.id);
  }
}

async function openSlffDlg() {
  const l = activeList();
  if (!l) return;
  const msg = $('#slffMsg');
  if (!hasSlffKey()) {
    openSettings();
    $('#slffKeyMsg').textContent = 'Add an SLFF API key first, then link the draft.';
    $('#slffKey').focus();
    return;
  }
  msg.textContent = 'Loading leagues…';
  $('#slffUnlink').classList.toggle('hidden', !l.slff);
  $('#slffSave').textContent = l.slff ? 'Save' : 'Link';
  $('#slffDlg').showModal();
  try {
    await loadLeagues();
    const def = l.slff?.league || currentLeague()?.id || slffLeagues[0]?.id;
    $('#slffLeague').innerHTML = slffLeagues
      .map(
        (x) =>
          `<option value="${x.id}" ${x.id === def ? 'selected' : ''}>${esc(x.friendly_name)} (${x.season})${x.is_active ? '' : ' · past'}</option>`,
      )
      .join('');
    await loadSlffDrafts();
  } catch (e) {
    msg.textContent = e.message;
  }
}

async function loadSlffDrafts() {
  const l = activeList(),
    msg = $('#slffMsg');
  msg.textContent = 'Loading drafts…';
  const drafts = await fetchLeagueDrafts(+$('#slffLeague').value);
  drafts.sort((a, b) => a.draft_name.localeCompare(b.draft_name));
  const code = districtCode(l);
  const guess =
    drafts.find((d) => d.id === l.slff?.draftId) ||
    suggestDraft(drafts, [l.pool?.value, DISTRICT_NAMES[code], code, l.name.split('·')[0]]);
  $('#slffDraft').innerHTML =
    `<option value="">Choose a draft…</option>` +
    drafts
      .map(
        (d) =>
          `<option value="${d.id}" ${d.id === guess?.id ? 'selected' : ''}>${esc(d.draft_name)} · ${esc(d.status)}</option>`,
      )
      .join('');
  msg.textContent = guess ? `Matched “${guess.draft_name}” to this list. Change it if that's wrong.` : '';
  await loadSlffTeams();
}

async function loadSlffTeams() {
  const l = activeList(),
    id = +$('#slffDraft').value,
    sel = $('#slffOurs');
  if (!id) {
    sel.innerHTML = '<option value="">—</option>';
    return;
  }
  const d = await fetchDraft(id);
  state.slff[id] = { ...(state.slff[id] || {}), ...d };
  const teams = Object.entries(d.teams).sort((a, b) => a[1].slot - b[1].slot);
  const def = l.slff?.draftId === id ? l.slff.ourTeam : findOurTeam(d.teams);
  sel.innerHTML =
    `<option value="">None</option>` +
    teams
      .map(
        ([tid, t]) =>
          `<option value="${tid}" ${+tid === def ? 'selected' : ''}>${esc(t.name)} (${esc(t.short)})</option>`,
      )
      .join('');
}

$('#slffLeague').onchange = () =>
  loadSlffDrafts().catch((e) => {
    $('#slffMsg').textContent = e.message;
  });

$('#slffDraft').onchange = () => {
  $('#slffMsg').textContent = '';
  loadSlffTeams().catch((e) => {
    $('#slffMsg').textContent = e.message;
  });
};

$('#slffSave').onclick = () => {
  const l = activeList(),
    id = +$('#slffDraft').value;
  if (!l) return;
  if (!id) {
    $('#slffMsg').textContent = 'Choose a draft first.';
    return;
  }
  const opt = $('#slffDraft').selectedOptions[0];
  l.slff = {
    league: +$('#slffLeague').value,
    draftId: id,
    draftName: opt.textContent.split(' · ')[0],
    ourTeam: +$('#slffOurs').value || null,
  };
  touch(l);
  $('#slffDlg').close();
  renderList();
  pollDraft(true);
  toast(`Linked to ${l.slff.draftName}. Drafted teams will be marked automatically.`);
};

$('#slffUnlink').onclick = () => {
  const l = activeList();
  if (!l) return;
  l.slff = false;
  touch(l);
  $('#slffDlg').close();
  renderList();
  toast('SLFF draft unlinked. Link it again any time.');
};

$('#slffBtn').onclick = openSlffDlg;
