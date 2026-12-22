import { YEARS, GAME_TYPES, GAME_NAMES, DISTRICT_NAMES, fetchStatboticsYear, fetchTbaYear, fetchEventTeams, fetchDistrictRosters, validateTbaKey } from './api.js?v=__BUILD__';
import { REGIONS, REGION_YEAR } from './regions.js?v=__BUILD__';
import { REGION_ROSTERS } from './region-rosters.js?v=__BUILD__';
import { fetchLeagues, fetchLeagueDrafts, fetchDraft, fetchDraftStatus, suggestDraft, cleanShared, setSlffKey, hasSlffKey } from './slff.js?v=__BUILD__';
import { hashPasscode, boardExists, createBoard, startSync } from './team.js?v=__BUILD__';
import { DEFAULT_SCORING, DEFAULT_AWARDS, PRESETS, AWARD_CATS, AWARD_LABELS, scoreTeams, hasTba } from './scoring.js?v=__BUILD__';

/* ---------------- storage ---------------- */
const K = {
  data: 't2r.data.v1', settings: 't2r.settings', lists: 't2r.lists', active: 't2r.active',
  scoring: 't2r.scoring.v2', awards: 't2r.awards.v2', notes: 't2r.teamNotes', ui: 't2r.ui',
  team: 't2r.team', teamCache: 't2r.teamCache', slffDone: 't2r.slffDone',
};
const load = (k, fb) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { console.warn('save failed', k, e); return false; } };
const clone = (o) => JSON.parse(JSON.stringify(o));
// UI prefs persist, except the search box and column sort, which are for this visit only.
const saveUi = () => { const { search, sort, ...rest } = state.ui; save(K.ui, rest); };

/* ---------------- state ---------------- */
const state = {
  data: emptyData(),
  settings: { tbaKey: '', slffKey: '', theme: null, ...load(K.settings, {}) },
  scoring: mergeScoring(load(K.scoring, null)),
  awards: load(K.awards, null) || clone(DEFAULT_AWARDS),
  lists: { ...load(K.lists, {}), ...(load(K.team, null) ? load(K.teamCache, {}) : {}) },
  team: load(K.team, null), // { key, name } once joined
  teamCtl: null, teamOnline: false, teamPresence: [], teamSlffKey: '',
  slff: { ...load(K.slffDone, {}) }, // draftId -> draft state from slff.brennanbibic.com; finished drafts are saved and never re-checked
  activeId: load(K.active, null),
  notes: load(K.notes, {}),
  ui: { search: '', hidePicked: false, metric: 'norm', shown: 250, sort: null, copySep: 'newline', copyLimit: '', copyNumbered: false, ...load(K.ui, {}), search: '', sort: null }, // search and sort are never restored
  rows: new Map(),
  busy: false,
};

function emptyData() {
  const d = { info: {}, epa: {}, epaM13: {}, opr: {}, awards: {}, districts: null, eventNames: {}, meta: { epaAt: null, tbaAt: null, tbaYears: [], regionsAt: null, m13At: null } };
  for (const y of YEARS) { d.epa[y] = {}; d.epaM13[y] = {}; d.opr[y] = {}; d.awards[y] = {}; }
  return d;
}
function mergeScoring(s) {
  const m = { ...clone(DEFAULT_SCORING), ...(s || {}), weights: { ...DEFAULT_SCORING.weights, ...(s?.weights || {}) } };
  // Dec 18: the recent-seasons default went from 1.5x to 2x. Move browsers still on the old default; keep custom values.
  if (s && (s.defaultsV || 0) < 2 && s.recentWeight === 1.5) m.recentWeight = DEFAULT_SCORING.recentWeight;
  m.defaultsV = 2;
  return m;
}

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (x, d = 1) => (x == null || Number.isNaN(x) ? '—' : Number(x).toFixed(d));
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function toast(msg, action) {
  const t = $('#toast');
  t.innerHTML = esc(msg) + (action ? ` <button class="toast-act" style="margin-left:10px;text-decoration:underline;color:inherit">${esc(action.label)}</button>` : '');
  t.classList.add('show');
  t.style.pointerEvents = action ? 'auto' : 'none';
  if (action) t.querySelector('.toast-act').onclick = () => { action.fn(); t.classList.remove('show'); };
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), action ? 6000 : 2400);
}

/* ---------------- theme ---------------- */
function applyTheme() {
  if (state.settings.theme) document.documentElement.dataset.theme = state.settings.theme;
  else delete document.documentElement.dataset.theme;
}
$('#themeBtn').onclick = () => {
  const cur = state.settings.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  state.settings.theme = cur === 'dark' ? 'light' : 'dark';
  save(K.settings, state.settings);
  applyTheme();
};

/* ---------------- data loading ---------------- */
function setStatus(text, kind = 'ok') {
  $('#dataStatusText').textContent = text;
  $('#dataStatus .dot').className = 'dot ' + kind;
}
function refreshStatus() {
  const nEpa = Object.keys(state.data.epa[2026] || {}).length;
  if (!nEpa) return setStatus('No EPA data', 'warn');
  const tba = hasTba(state.data);
  setStatus(`${useM13() ? 'Match 13 xP' : 'EPA'} ${YEARS[0]}–${YEARS.at(-1)}${tba ? ' · OPR & awards' : ' · no TBA data'}`, tba ? 'ok' : 'warn');
}

// Which ratings drive scoring: Statbotics EPA (default) or Match 13 xP.
const hasM13 = (d = state.data) => Object.keys(d.epaM13?.[2026] || {}).length > 0;
const useM13 = () => state.scoring.epaSource === 'match13' && hasM13();
const ratingData = () => (useM13() ? { ...state.data, epa: state.data.epaM13 } : state.data);
function renderSourceSel() {
  const sel = $('#epaSource');
  sel.querySelector('option[value=match13]').disabled = !hasM13();
  sel.querySelector('option[value=match13]').textContent = hasM13() ? 'Match 13 xP' : 'Match 13 xP (not loaded yet)';
  sel.value = useM13() ? 'match13' : 'statbotics';
  renderFormulaNow();
}

function persistData() {
  const { _oprPct, ...rest } = state.data;
  if (!save(K.data, rest)) toast('Browser storage is full — data will reload next visit.');
}

async function initData() {
  const cached = load(K.data, null);
  let snap = null;
  try {
    const res = await fetch('data/snapshot.json', { cache: 'no-cache' });
    if (res.ok) snap = await res.json();
  } catch { /* no snapshot deployed */ }

  const d = emptyData();
  const pick = (a, b, key) => {
    const ta = a?.meta?.[key] ? Date.parse(a.meta[key]) : 0;
    const tb = b?.meta?.[key] ? Date.parse(b.meta[key]) : 0;
    return ta >= tb ? (ta ? a : null) : b;
  };
  const epaSrc = pick(cached, snap, 'epaAt');
  if (epaSrc) { Object.assign(d.info, epaSrc.info); for (const y of YEARS) d.epa[y] = epaSrc.epa?.[y] || {}; d.meta.epaAt = epaSrc.meta.epaAt; }
  const tbaSrc = pick(cached, snap, 'tbaAt');
  if (tbaSrc) { for (const y of YEARS) { d.opr[y] = tbaSrc.opr?.[y] || {}; d.awards[y] = tbaSrc.awards?.[y] || {}; } d.meta.tbaAt = tbaSrc.meta.tbaAt; d.meta.tbaYears = tbaSrc.meta.tbaYears || []; }
  const m13Src = pick(cached, snap, 'm13At');
  if (m13Src?.epaM13) { for (const y of YEARS) d.epaM13[y] = m13Src.epaM13[y] || {}; d.meta.m13At = m13Src.meta.m13At; }
  const regSrc = pick(cached, snap, 'regionsAt');
  if (regSrc?.districts) { d.districts = regSrc.districts; d.meta.regionsAt = regSrc.meta.regionsAt; }
  d.eventNames = snap?.eventNames || cached?.eventNames || {};
  state.data = d;

  const stale = !d.meta.epaAt || Date.now() - Date.parse(d.meta.epaAt) > 1000 * 60 * 60 * 24 * 3;
  let hasEpa = Object.keys(d.epa[2026]).length > 0;
  if (!hasEpa && hasM13(d)) { for (const y of YEARS) d.epa[y] = d.epaM13[y]; hasEpa = true; } // Statbotics never loaded: run on Match 13
  if (!hasEpa) await refreshEpa(true);
  refreshStatus();
  renderSourceSel();
  renderDistricts();
  renderRegions();
  recompute();
  // Old-but-usable data: show it now, refresh from Statbotics in the background.
  if (hasEpa && stale) refreshEpa(false);
}

async function refreshEpa(loud = true) {
  if (state.busy) return;
  state.busy = true;
  setStatus('Loading EPA…', 'busy');
  try {
    for (const [i, y] of YEARS.entries()) {
      progress(i / YEARS.length, `Statbotics ${y}…`);
      const { info, epa } = await fetchStatboticsYear(y, (n) => progress((i + 0.5) / YEARS.length, `Statbotics ${y}: ${n} teams`));
      // newer years overwrite team info
      Object.assign(state.data.info, info);
      state.data.epa[y] = epa;
    }
    state.data.meta.epaAt = new Date().toISOString();
    delete state.data._oprPct;
    persistData();
    progress(1, 'EPA loaded.');
    if (loud) toast('EPA data loaded from Statbotics');
  } catch (e) {
    console.error(e);
    // Background refreshes fail quietly — the site keeps using the data it already has.
    if (loud || !Object.keys(state.data.epa[2026] || {}).length) toast('Could not reach Statbotics: ' + e.message);
  } finally {
    state.busy = false;
    refreshStatus();
    renderDataSummary();
    renderDistricts();
    recompute();
  }
}

async function loadTba() {
  if (state.busy) return;
  const key = state.settings.tbaKey;
  if (!key) { toast('Add your TBA key in Settings first'); $('#dataDlg').close(); openSettings(); return; }
  state.busy = true;
  setStatus('Loading OPR & awards…', 'busy');
  try {
    for (const [i, y] of YEARS.entries()) {
      const { opr, awards } = await fetchTbaYear(y, key, (d, n) => progress((i + d / n) / YEARS.length, `TBA ${y}: ${d}/${n} events`));
      state.data.opr[y] = opr;
      state.data.awards[y] = awards;
    }
    state.data.meta.tbaAt = new Date().toISOString();
    state.data.meta.tbaYears = [...YEARS];
    progress(0.99, `TBA ${REGION_YEAR} district rosters…`);
    state.data.districts = await fetchDistrictRosters(REGION_YEAR, key);
    state.data.meta.regionsAt = new Date().toISOString();
    delete state.data._oprPct;
    persistData();
    renderRegions();
    progress(1, 'OPR & awards loaded.');
    toast('OPR & awards loaded from TBA');
  } catch (e) {
    console.error(e);
    progress(0, 'Error: ' + e.message);
    toast(e.message);
  } finally {
    state.busy = false;
    refreshStatus();
    renderDataSummary();
    recompute();
  }
}

function progress(frac, text) {
  const p = $('#progress');
  p.classList.toggle('hidden', frac >= 1 && !state.busy);
  $('#progressBar').style.width = `${Math.round(frac * 100)}%`;
  $('#progressText').textContent = text;
}

function renderDataSummary() {
  const d = state.data;
  let html = '<div class="h">Season</div><div class="h">EPA · Match 13 teams</div><div class="h">OPR teams · award winners</div>';
  for (const y of YEARS) {
    html += `<div><span class="gt ${GAME_TYPES[y]}"></span>${y} <span class="hint">${GAME_NAMES[y]}</span></div>
      <div>${Object.keys(d.epa[y] || {}).length || '—'} · ${Object.keys(d.epaM13?.[y] || {}).length || '—'}</div>
      <div>${Object.keys(d.opr[y] || {}).length || '—'} · ${Object.keys(d.awards[y] || {}).length || '—'}</div>`;
  }
  const when = (s) => (s ? new Date(s).toLocaleString() : 'never');
  html += `<div class="hint" style="grid-column:1/-1;margin-top:8px">EPA updated ${when(d.meta.epaAt)} · Match 13 updated ${when(d.meta.m13At)} · TBA updated ${when(d.meta.tbaAt)}</div>`;
  $('#dataSummary').innerHTML = html;
}

$('#dataStatus').onclick = () => { renderDataSummary(); $('#dataDlg').showModal(); };
$('#refreshEpaBtn').onclick = () => refreshEpa(true);
$('#loadTbaBtn').onclick = () => loadTba();

/* ---------------- settings ---------------- */
function openSettings() {
  $('#tbaKey').value = state.settings.tbaKey || ''; $('#slffKey').value = state.settings.slffKey || ''; $('#keyMsg').textContent = ''; $('#slffKeyMsg').textContent = '';
  renderSlffTeam();
  $('#settingsDlg').showModal();
}
function renderSlffTeam() {
  const on = !!state.teamCtl, has = !!state.teamSlffKey;
  $('#slffShareWrap').classList.toggle('hidden', !on);
  $('#slffShare').checked = on && !state.settings.slffKey;
  $('#slffTeamRow').classList.toggle('hidden', !on || !has);
  $('#slffTeamMsg').textContent = state.settings.slffKey ? 'The team board has a key too; this browser uses its own.' : "Using the team board's key ✓ Nothing to paste.";
  $('#slffKey').placeholder = on && has ? "Using the team board's key" : 'slff_…';
}
$('#slffTeamRemove').onclick = async () => {
  if (!state.teamCtl || !confirm('Remove the SLFF key from the team board? Teammates without their own key will lose live picks.')) return;
  try { await state.teamCtl.setSlffKey(''); toast('Removed the key from the team board'); } catch (e) { toast(e.message); }
};
$('#settingsBtn').onclick = openSettings;
$('#testKeyBtn').onclick = async () => {
  $('#keyMsg').textContent = 'Testing…';
  try { await validateTbaKey($('#tbaKey').value.trim()); $('#keyMsg').textContent = 'Key works ✓'; }
  catch (e) { $('#keyMsg').textContent = e.message; }
};
$('#testSlffBtn').onclick = async () => {
  const k = $('#slffKey').value.trim(); if (!k) { $('#slffKeyMsg').textContent = 'Paste a key first.'; return; }
  $('#slffKeyMsg').textContent = 'Testing…';
  setSlffKey(k);
  try { await fetchLeagues(); $('#slffKeyMsg').textContent = 'Key works ✓'; }
  catch (e) { $('#slffKeyMsg').textContent = e.message; }
  finally { setSlffKey(slffKeyInUse || ''); }
};
$('#saveKeyBtn').onclick = async () => {
  const typed = $('#slffKey').value.trim();
  const share = !!state.teamCtl && $('#slffShare').checked;
  const before = state.settings.slffKey || '';
  state.settings.tbaKey = $('#tbaKey').value.trim();
  let msg = state.settings.tbaKey ? 'TBA key saved' : 'TBA key cleared';
  if (share && typed) {
    try { await state.teamCtl.setSlffKey(typed); state.teamSlffKey = typed; state.settings.slffKey = ''; msg = 'SLFF key shared with the team board: live picks are on for everyone'; }
    catch (e) { state.settings.slffKey = typed; msg = `Couldn't share the key (${e.message}); saved in this browser instead`; }
  } else if (share && !typed && before) { state.settings.slffKey = ''; msg = state.teamSlffKey ? "Using the team board's SLFF key" : 'SLFF key cleared'; }
  else if (!share) { state.settings.slffKey = typed; if (typed !== before) msg = typed ? 'SLFF key saved in this browser: live picks are on' : 'SLFF key cleared'; }
  save(K.settings, state.settings);
  applySlffKey();
  toast(msg);
  if (state.settings.tbaKey && !hasTba(state.data)) setTimeout(() => { renderDataSummary(); $('#dataDlg').showModal(); }, 200);
};
// Personal key wins; otherwise the team board's shared key.
let slffKeyInUse = null;
function applySlffKey() {
  const k = state.settings.slffKey || state.teamSlffKey || '';
  if (k === slffKeyInUse) return;
  const first = slffKeyInUse === null;
  slffKeyInUse = k; setSlffKey(k);
  if (first) return; // boot: the normal startup poll handles it
  slffKeyRejected = false; autoLinkTried.clear(); slffLeagues = null;
  for (const id of Object.keys(state.slff)) state.slff[id] = { ...state.slff[id], err: null };
  if (k) { pollDraft(true); autoLinkDraft(activeList()); }
  renderList();
}

/* ---------------- generator controls ---------------- */
const WEIGHT_LABELS = { shooter: 'Shooter EPA (even yrs)', pnp: 'Pick/place EPA (odd yrs)', awards: 'Awards', trend: 'EPA trend (extra)', opr: 'OPR (extra)' };

function setFill(input) {
  const min = +input.min, max = +input.max;
  input.style.setProperty('--fill', `${((+input.value - min) / (max - min)) * 100}%`);
}

function activePreset() {
  const w = state.scoring.weights;
  if (w.trend || w.opr) return null;
  return Object.entries(PRESETS).find(([, p]) => Object.entries(p.weights).every(([k, v]) => w[k] === v))?.[0] || null;
}

function renderGenerator() {
  $('#poolType').value = state.ui.poolType || 'region';
  $('#eventKey').value = state.ui.eventKey || '';
  $('#pasteTeams').value = state.ui.pasteTeams || '';
  syncPoolFields();
  const ap = activePreset();
  $$('#presets button').forEach((b) => b.classList.toggle('on', b.dataset.v === ap));
  $('#fillMissing').checked = !!state.scoring.fillMissing;
  $('#recent').value = state.scoring.recentWeight; setFill($('#recent'));
  $('#recentOut').textContent = `×${+state.scoring.recentWeight}`;
  $('#twoPlay').value = state.scoring.twoPlayMult; setFill($('#twoPlay'));
  $('#twoPlayOut').textContent = `×${Number(state.scoring.twoPlayMult).toFixed(2).replace(/0$/, '')}`;
  $('#weightSliders').innerHTML = Object.entries(WEIGHT_LABELS).map(([k, label]) => `
    <div class="slider-field">
      <div class="slider-label"><span>${label}</span><output id="w-${k}-out">${state.scoring.weights[k]}</output></div>
      <input type="range" min="0" max="100" step="5" value="${state.scoring.weights[k]}" data-w="${k}" />
    </div>`).join('');
  $$('#weightSliders input').forEach(setFill);
  renderFormulaNow();
}

// District of a team in a given season (falls back to latest-known district for older cached data).
const teamDistrict = (team, year) => state.data.epa[year]?.[team]?.[9] ?? (year === YEARS.at(-1) ? state.data.info[team]?.[3] : null) ?? null;

function districtTeams(code, year) {
  if (year === REGION_YEAR) return [...(state.data.districts?.[code]?.teams || [])];
  return Object.entries(state.data.epa[year] || {})
    .filter(([t, v]) => v[7] > 0 && teamDistrict(t, year) === code)
    .map(([t]) => +t).sort((a, b) => a - b);
}

// District seasons that didn't really happen (Israel 2026 was disrupted by war).
const SKIP_DISTRICTS = { 2026: ['isr'] };

// Final league region lists (frozen; see scripts/freeze-regions.mjs).
function regionTeams(region) {
  return Object.keys(REGION_ROSTERS[region] || {}).map(Number).sort((a, b) => a - b);
}
// A team's plays in a region: 1-Play or 2-Play (0 if it isn't in that region).
const regionCount = (team, region) => REGION_ROSTERS[region]?.[team]?.[0] || 0;

// team -> its 2027 region, plays and known event codes
function teamRegionEvents(team) {
  const out = [];
  for (const [region, teams] of Object.entries(REGION_ROSTERS)) {
    const e = teams[team];
    if (e) out.push({ region, count: e[0], codes: e[1] });
  }
  return out;
}

function renderRegions() {
  const sel = state.ui.region && REGIONS[state.ui.region] ? state.ui.region : Object.keys(REGIONS)[0];
  $('#regionSel').innerHTML = Object.keys(REGIONS).map((r) =>
    `<option value="${esc(r)}" ${r === sel ? 'selected' : ''}>${esc(r)} · ${regionTeams(r).length} teams</option>`).join('');
  renderRegionHint();
}
function renderRegionHint() {
  const r = $('#regionSel').value;
  const v = Object.values(REGION_ROSTERS[r] || {});
  $('#regionHint').textContent = `League sheet · ${v.filter((e) => e[0] === 1).length} 1-Play + ${v.filter((e) => e[0] >= 2).length} 2-Play · regionals: ${REGIONS[r].map(eventName).join(', ')}`;
}
// "nybu" -> its regional's name when TBA has one, else the code.
const eventName = (c) => state.data.eventNames?.[c] || c;

function renderDistricts() {
  const year = +(state.ui.districtYear || REGION_YEAR);
  $('#districtYear').innerHTML = [REGION_YEAR, ...YEARS].sort((a, b) => b - a).map((y) => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`).join('');
  const counts = {};
  if (year === REGION_YEAR) {
    // TBA sometimes lists the same district under two codes (e.g. 2027 fit + tx); keep the first.
    const seen = new Set();
    for (const [c, d] of Object.entries(state.data.districts || {}).sort(([a], [b]) => (DISTRICT_NAMES[b] ? 1 : 0) - (DISTRICT_NAMES[a] ? 1 : 0))) {
      const sig = d.teams.join(',');
      if (!d.teams.length || seen.has(sig)) continue;
      seen.add(sig); counts[c] = d.teams.length;
    }
  }
  else for (const t of Object.keys(state.data.epa[year] || {})) {
    const d = teamDistrict(t, year);
    if (d && state.data.epa[year][t][7] > 0 && !SKIP_DISTRICTS[year]?.includes(d)) counts[d] = (counts[d] || 0) + 1;
  }
  const dname = (c) => DISTRICT_NAMES[c] || state.data.districts?.[c]?.name || c.toUpperCase();
  const codes = Object.keys(counts).sort((a, b) => dname(a).localeCompare(dname(b)));
  const sel = state.ui.district && counts[state.ui.district] ? state.ui.district : codes[0];
  $('#districtSel').innerHTML = codes.length
    ? codes.map((c) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${esc(dname(c))} (${c.toUpperCase()}) · ${counts[c]}</option>`).join('')
    : `<option value="">${year === REGION_YEAR ? (state.settings.tbaKey ? 'Generate to fetch from TBA' : 'No 2027 rosters loaded yet') : 'Loading EPA data…'}</option>`;
}

function syncPoolFields() {
  const t = $('#poolType').value;
  $('#eventField').classList.toggle('hidden', t !== 'event');
  $('#districtField').classList.toggle('hidden', t !== 'district');
  $('#regionField').classList.toggle('hidden', t !== 'region');
  $('#pasteField').classList.toggle('hidden', t !== 'paste');
}

// The collapsed Formula section says which formula is in use.
function renderFormulaNow() {
  const names = { t2r: 'T2R default', shooter: 'Shooter', pnp: 'Pick/place' }, d = DEFAULT_SCORING, sc = state.scoring;
  const tweaked = sc.recentWeight !== d.recentWeight || sc.twoPlayMult !== d.twoPlayMult || !!sc.fillMissing !== !!d.fillMissing;
  const ap = activePreset();
  $('#formulaNow').textContent = `${names[ap] || 'custom'}${names[ap] && tweaked ? ', adjusted' : ''}${useM13() ? ' · Match 13' : ''}`;
}

function scoringChanged() {
  save(K.scoring, state.scoring);
  recompute();
  const l = activeList();
  if (l) $('#rankMsg').textContent = 'Scores updated. “Re-rank open list” re-sorts it to match.';
  renderFormulaNow();
}

$('#poolType').onchange = () => { state.ui.poolType = $('#poolType').value; saveUi(); syncPoolFields(); };
$('#eventKey').oninput = () => { state.ui.eventKey = $('#eventKey').value; saveUi(); };
$('#regionSel').onchange = (e) => { state.ui.region = e.target.value; saveUi(); renderRegionHint(); };
$('#districtSel').onchange = (e) => { state.ui.district = e.target.value; saveUi(); };
$('#districtYear').onchange = (e) => { state.ui.districtYear = +e.target.value; saveUi(); renderDistricts(); };
$('#pasteTeams').oninput = () => { state.ui.pasteTeams = $('#pasteTeams').value; saveUi(); };
$('#presets').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.scoring.weights = { ...state.scoring.weights, trend: 0, opr: 0, ...PRESETS[b.dataset.v].weights };
  renderGenerator(); scoringChanged();
};
$('#recent').oninput = (e) => {
  state.scoring.recentWeight = +e.target.value; setFill(e.target);
  $('#recentOut').textContent = `×${+e.target.value}`;
  scoringChanged();
};
$('#twoPlay').oninput = (e) => {
  state.scoring.twoPlayMult = +e.target.value; setFill(e.target);
  $('#twoPlayOut').textContent = `×${Number(e.target.value).toFixed(2).replace(/0$/, '')}`;
  scoringChanged();
};
$('#fillMissing').onchange = (e) => { state.scoring.fillMissing = e.target.checked; scoringChanged(); };
$('#epaSource').onchange = (e) => {
  state.scoring.epaSource = e.target.value; scoringChanged(); refreshStatus();
  toast(`Scoring with ${useM13() ? 'Match 13 xP' : 'Statbotics EPA'}. Re-rank an open list to re-sort it.`);
};
$('#weightSliders').oninput = (e) => {
  const k = e.target.dataset.w; if (!k) return;
  state.scoring.weights[k] = +e.target.value; setFill(e.target);
  $(`#w-${k}-out`).textContent = e.target.value;
  const ap = activePreset();
  $$('#presets button').forEach((b) => b.classList.toggle('on', b.dataset.v === ap));
  scoringChanged();
};

// { team: plays } for a region pool, so 2-Play teams get the multiplier; null for other pools.
const poolPlays = (pool) => (pool?.type === 'region' && REGION_ROSTERS[pool.value]
  ? Object.fromEntries(Object.entries(REGION_ROSTERS[pool.value]).map(([t, [n]]) => [t, n])) : null);

const rankRows = (rows) => rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.team - b.team);

async function resolvePool() {
  const t = $('#poolType').value;
  if (t === 'all') {
    const teams = Object.entries(state.data.epa[2026] || {}).filter(([, v]) => v[7] > 0).map(([k]) => +k);
    if (!teams.length) throw new Error('EPA data is not loaded yet.');
    return { teams, label: 'All 2026 teams', pool: { type: 'all' } };
  }
  if (t === 'region') {
    const region = $('#regionSel').value;
    const teams = regionTeams(region);
    if (!teams.length) throw new Error(`No teams in the ${region} list.`);
    return { teams, label: `${region} ${REGION_YEAR}`, pool: { type: 'region', value: region } };
  }
  if (t === 'district') {
    let code = $('#districtSel').value;
    const year = +$('#districtYear').value;
    if (year === REGION_YEAR && !state.data.districts && state.settings.tbaKey) {
      $('#genMsg').textContent = `Fetching ${REGION_YEAR} district rosters from TBA…`;
      state.data.districts = await fetchDistrictRosters(REGION_YEAR, state.settings.tbaKey);
      state.data.meta.regionsAt ||= new Date().toISOString();
      persistData(); renderDistricts(); code = $('#districtSel').value;
      $('#genMsg').textContent = '';
    }
    if (!code) throw new Error(year === REGION_YEAR ? `No ${REGION_YEAR} district rosters loaded yet.` : 'EPA data is still loading.');
    const teams = districtTeams(code, year);
    if (!teams.length) throw new Error(`No ${code.toUpperCase()} teams found for ${year}.`);
    return { teams, label: `${year}${code}`, pool: { type: 'district', value: `${year}${code}` } };
  }
  if (t === 'paste') {
    const teams = [...new Set(($('#pasteTeams').value.match(/\d{1,5}/g) || []).map(Number))];
    if (!teams.length) throw new Error('Paste at least one team number.');
    return { teams, label: `Custom (${teams.length})`, pool: { type: 'paste' } };
  }
  const key = $('#eventKey').value.trim().toLowerCase();
  if (!key) throw new Error('Enter an event key, e.g. 2026cc.');
  // District keys (e.g. 2026fim, as used by AutoRank --district) work here too.
  const dm = key.match(/^(\d{4})([a-z]+)$/);
  if (dm && (YEARS.includes(+dm[1]) || +dm[1] === REGION_YEAR)) {
    const teams = districtTeams(dm[2], +dm[1]);
    if (teams.length) return { teams, label: key, pool: { type: 'district', value: key } };
  }
  const teams = await fetchEventTeams(key, state.settings.tbaKey);
  return { teams, label: key, pool: { type: 'event', value: key } };
}

$('#generateBtn').onclick = async () => {
  const btn = $('#generateBtn');
  btn.disabled = true; btn.textContent = 'Generating…';
  $('#genMsg').textContent = '';
  try {
    const { teams, label, pool } = await resolvePool();
    const rows = rankRows(scoreTeams(teams, ratingData(), state.scoring, state.awards, poolPlays(pool)));
    const now = new Date();
    const list = {
      id: uid(),
      name: `${label} · ${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
      createdAt: now.toISOString(), updatedAt: now.toISOString(),
      order: rows.map((r) => r.team), picks: {}, pickLog: [], doubleMode: false, notes: '', pool,
    };
    if (state.team) list.team = true;
    addList(list);
    toast(`Generated ${rows.length} teams`);
  } catch (e) {
    $('#genMsg').textContent = e.message;
  } finally {
    btn.disabled = false; btn.textContent = 'Generate list';
  }
};

$('#rerankBtn').onclick = () => {
  const l = activeList(); if (!l) return toast('Open a list first');
  const prev = [...l.order];
  const rows = rankRows(scoreTeams(l.order, ratingData(), state.scoring, state.awards, poolPlays(l.pool)));
  l.order = rows.map((r) => r.team);
  state.ui.sort = null; touch(l); recompute();
  $('#rankMsg').textContent = '';
  toast('List re-ranked with current formula', { label: 'Undo', fn: () => { l.order = prev; touch(l); renderList(); } });
};

/* ---------------- awards formula dialog ---------------- */
let draftAwards = null;
function renderAwardCats() {
  $('#awardCats').innerHTML = AWARD_CATS.map((c) => `
    <div class="award-cat">
      <div class="award-cat-head"><strong>${AWARD_LABELS[c]}</strong>
        <label class="field inline"><span>Points</span><input type="number" step="1" data-pts="${c}" value="${esc(draftAwards.points[c])}" /></label></div>
      <textarea class="mono" rows="${c === 'tech' || c === 'culture' ? 5 : 2}" data-pat="${c}">${esc((draftAwards.patterns[c] || []).join('\n'))}</textarea>
    </div>`).join('');
}
function readAwardCats() {
  for (const c of AWARD_CATS) {
    draftAwards.points[c] = +$(`[data-pts=${c}]`).value || 0;
    draftAwards.patterns[c] = $(`[data-pat=${c}]`).value.split('\n').map((x) => x.trim()).filter(Boolean);
  }
}
$('#awardsBtn').onclick = () => {
  draftAwards = { points: { ...DEFAULT_AWARDS.points, ...state.awards.points }, patterns: { ...clone(DEFAULT_AWARDS.patterns), ...clone(state.awards.patterns || {}) } };
  renderAwardCats(); $('#awardsDlg').showModal();
};
$('#resetRulesBtn').onclick = () => { draftAwards = clone(DEFAULT_AWARDS); renderAwardCats(); };
$('#saveRulesBtn').onclick = () => {
  readAwardCats();
  state.awards = draftAwards; save(K.awards, state.awards);
  recompute();
  toast(hasTba(state.data) ? 'Awards formula saved' : 'Formula saved — load OPR & awards from TBA (Data) to use it');
};

/* ---------------- lists ---------------- */
const activeList = () => state.lists[state.activeId] || null;
function persistLists() {
  const local = {}, team = {};
  for (const [id, l] of Object.entries(state.lists)) (l.team ? team : local)[id] = l;
  save(K.lists, local); if (state.team) save(K.teamCache, team);
  save(K.active, state.activeId); renderSavedLists();
}
// Add a brand-new list (generated, duplicated, shared) and open it.
function addList(list) {
  state.lists[list.id] = list;
  if (list.team) list.unsent = true; // cleared once the board has it; re-sent on connect if made while offline
  if (list.team) state.teamCtl?.pushList(list.id);
  openList(list.id); persistLists();
}
let saveTimer;
function touch(l) {
  l.updatedAt = new Date().toISOString();
  if (l.team) state.teamCtl?.pushList(l.id);
  $('#saveState').textContent = l.team ? 'Syncing…' : 'Saving…';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { persistLists(); $('#saveState').textContent = l.team ? (state.teamOnline ? 'Synced ✓' : 'Offline · will sync') : 'Saved ✓'; renderListMeta(); }, 250);
}

const listsOpen = new Set(); // expanded groups, this visit only
function renderSavedLists() {
  const ls = Object.values(state.lists).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  const item = (l) => `
    <li class="${l.id === state.activeId ? 'active' : ''}"><button data-id="${l.id}">
      <span class="sl-name">${esc(l.name)}</span><span class="sl-meta">${l.order.length} · ${relTime(l.updatedAt)}</span>
    </button></li>`;
  if (!state.team) {
    $('#savedLists').innerHTML = ls.length ? ls.map(item).join('') : '<li class="none">Nothing saved yet.</li>';
  } else {
    // Each group is folded to just the open list until you expand it.
    const group = (key, title, lists) => {
      const none = !activeList(); // nothing open yet: show everything so there's something to choose
      const open = none || listsOpen.has(key);
      const shown = lists.filter((l) => open || l.id === state.activeId);
      return `<li class="grp"><button data-grp="${key}" aria-expanded="${open}"><span>${title} · ${lists.length}</span><span>${none ? '' : open ? 'Hide' : 'Show all'}</span></button></li>${shown.map(item).join('')}`;
    };
    const team = ls.filter((l) => l.team), local = ls.filter((l) => !l.team);
    $('#savedLists').innerHTML = (team.length ? group('team', 'Team lists', team) : '<li class="none">No team lists yet. Generate one below.</li>')
      + (local.length ? group('local', 'Not on the team board', local) : '');
  }
  renderTeamRow();
}
$('#savedLists').onclick = (e) => {
  const g = e.target.closest('button[data-grp]')?.dataset.grp;
  if (g) {
    if (!listsOpen.delete(g)) listsOpen.add(g);
    renderSavedLists(); $(`#savedLists [data-grp=${g}]`)?.focus(); return;
  }
  const b = e.target.closest('button[data-id]');
  if (b) { listsOpen.clear(); openList(b.dataset.id); }
};

function relTime(iso) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function openList(id) {
  state.activeId = id; state.ui.shown = 250; state.ui.sort = null;
  save(K.active, id);
  recompute();
  pollDraft();
  autoLinkDraft(activeList());
  renderSavedLists();
  showSetup(false);
}
// Phones show either the open list or the setup panels; desktop always shows both.
function showSetup(on, target) {
  document.body.classList.toggle('setup-open', on);
  if (on && target) $(target).scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0);
  updatePinBar();
}
$('#navLists').onclick = () => { listsOpen.add('team'); renderSavedLists(); showSetup(true); };
$('#navNew').onclick = () => showSetup(true, '#genCard');
$('#navBack').onclick = () => showSetup(false);
const closeMenu = () => { $('#moreMenu').classList.add('hidden'); $('#moreMenuBtn').setAttribute('aria-expanded', 'false'); };
$('#moreMenuBtn').onclick = () => {
  const open = !$('#moreMenu').classList.toggle('hidden');
  $('#moreMenuBtn').setAttribute('aria-expanded', String(open));
  if (open) $('#moreMenu button').focus();
};
document.addEventListener('click', (e) => { if (!e.target.closest('#moreMenuBtn')) closeMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#moreMenu').classList.contains('hidden')) { closeMenu(); $('#moreMenuBtn').focus(); } });

$('#listName').oninput = (e) => { const l = activeList(); if (!l) return; l.name = e.target.value || 'Untitled list'; touch(l); };
$('#listNotes').oninput = (e) => { const l = activeList(); if (!l) return; l.notes = e.target.value; touch(l); };
$('#dupBtn').onclick = () => {
  const l = activeList(); if (!l) return;
  const c = { ...clone(l), id: uid(), name: l.name + ' (copy)', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  delete c.editedBy; delete c.editedAt;
  if (state.team) c.team = true;
  addList(c); toast(c.team ? 'List duplicated on the team board' : 'List duplicated');
};
$('#deleteBtn').onclick = () => {
  const l = activeList(); if (!l) return;
  if (l.team && !state.teamCtl) return toast('Reconnect to the team board to delete team lists');
  if (!confirm(l.team ? `Delete “${l.name}” from the team board for everyone? This can't be undone.` : `Delete “${l.name}”? This can't be undone.`)) return;
  if (l.team) state.teamCtl.removeList(l.id).catch((e) => toast('Delete failed: ' + e.message));
  delete state.lists[l.id];
  state.activeId = Object.values(state.lists).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id || null;
  persistLists(); recompute(); toast('List deleted');
};
$('#doubleMode').onchange = (e) => { const l = activeList(); if (!l) return; l.doubleMode = e.target.checked; touch(l); renderList(); };
$('#hidePicked').onchange = (e) => { state.ui.hidePicked = e.target.checked; saveUi(); renderList(); };
$('#metric').onchange = (e) => { state.ui.metric = e.target.value; saveUi(); renderList(); };
$('#search').oninput = (e) => { state.ui.search = e.target.value.trim().toLowerCase(); renderList(); };
$('#moreBtn').onclick = () => { state.ui.shown += 250; renderList(); };

/* ---------------- picks ---------------- */
const maxPicks = (l) => (l.doubleMode ? 2 : 1);
// Manual picks, or picks made in the linked SLFF draft, whichever is more.
const draftPicks = (l, t) => (l?.slff ? state.slff[l.slff.draftId]?.picks?.[t] || null : null);
const pickCount = (l, t) => Math.max(l.picks[t] || 0, draftPicks(l, t)?.length || 0);
const isGone = (l, t) => pickCount(l, t) >= maxPicks(l);

function togglePick(team) {
  const l = activeList(); if (!l) return;
  const dp = draftPicks(l, team);
  if (dp && dp.length >= maxPicks(l)) return toast(`${team} was drafted by ${slffTeam(l, dp[0].by).short} on SLFF`);
  const c = pickCount(l, team);
  if (c < maxPicks(l)) {
    l.picks[team] = c + 1; l.pickLog.push(team);
    toast(`${team} marked taken`, { label: 'Undo', fn: () => unpick(l, team) });
  }
  else { delete l.picks[team]; l.pickLog = l.pickLog.filter((t) => t !== team); }
  touch(l); renderList();
}
$('#undoBtn').onclick = () => {
  const l = activeList(); if (!l || !l.pickLog.length) return toast('Nothing to undo');
  const t = l.pickLog.at(-1);
  unpick(l, t); toast(`${t} is available again`);
};
function unpick(l, t) {
  const i = l.pickLog.lastIndexOf(t);
  if (i < 0) return; // already undone
  l.pickLog.splice(i, 1);
  l.picks[t] = (l.picks[t] || 1) - 1;
  if (!l.picks[t]) delete l.picks[t];
  touch(l); renderList();
}

/* ---------------- copy for discord ---------------- */
function syncCopyOpts() {
  $('#copySep').value = state.ui.copySep; $('#copyLimit').value = state.ui.copyLimit; $('#copyNumbered').checked = state.ui.copyNumbered;
}
$('#copyOptsBtn').onclick = (e) => { e.stopPropagation(); $('#copyOpts').classList.toggle('hidden'); };
document.addEventListener('click', (e) => { if (!e.target.closest('.split')) $('#copyOpts').classList.add('hidden'); });
$('#copySep').onchange = (e) => { state.ui.copySep = e.target.value; saveUi(); };
$('#copyLimit').oninput = (e) => { state.ui.copyLimit = e.target.value; saveUi(); };
$('#copyNumbered').onchange = (e) => { state.ui.copyNumbered = e.target.checked; saveUi(); };
$('#copyBtn').onclick = async () => {
  const l = activeList(); if (!l) return;
  let teams = l.order.filter((t) => !isGone(l, t));
  const n = parseInt(state.ui.copyLimit, 10);
  if (n > 0) teams = teams.slice(0, n);
  const sep = { newline: '\n', comma: ', ', space: ' ' }[state.ui.copySep] || '\n';
  const text = state.ui.copyNumbered && state.ui.copySep === 'newline'
    ? teams.map((t, i) => `${i + 1}. ${t}`).join('\n')
    : teams.join(sep);
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  toast(`Copied ${teams.length} team numbers`);
};

/* ---------------- export / import ---------------- */
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#exportAllBtn').onclick = () => {
  download(`t2r-picklists-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify({ version: 1, lists: state.lists, teamNotes: state.notes, scoring: state.scoring, awards: state.awards }, null, 2), 'application/json');
};
$('#importBtn').onclick = () => $('#importFile').click();
$('#importFile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    // On the team board, imports go to the board; lists already there are left alone.
    const lists = Object.values(j.lists || {}).filter((l) => l?.order && !state.lists[l.id]?.team);
    if (state.team && lists.length && !confirm(`Add ${lists.length} imported list${lists.length === 1 ? '' : 's'} to the team board for everyone?`)) { e.target.value = ''; return; }
    const n = lists.length;
    for (const l of lists) {
      const id = l.id || uid(); delete l.team;
      state.lists[id] = { ...l, id };
      if (state.team) { Object.assign(state.lists[id], { team: true, unsent: true }); state.teamCtl?.pushList(id); }
    }
    Object.assign(state.notes, j.teamNotes || {});
    save(K.notes, state.notes);
    persistLists(); recompute();
    toast(`Imported ${n} lists`);
  } catch (err) { toast('Import failed: ' + err.message); }
  e.target.value = '';
};
$('#exportCsvBtn').onclick = () => {
  const l = activeList(); if (!l) return;
  const head = ['rank', 'team', 'name', 'desirability', 'shooter_epa', 'pick_place_epa', ...YEARS.map((y) => `norm_epa_${y}`), 'impact_pts', 'ei_pts', 'tech_pts', 'culture_pts', 'award_pts_total', 'award_pts_avg', 'epa_slope_per_year', 'epa_trend', 'epa_delta', 'opr_2026', `plays_${REGION_YEAR}`, `events_${REGION_YEAR}`, 'picks', 'notes'];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const f = (v, d = 2) => (v == null ? '' : Number(v).toFixed(d));
  const lines = l.order.map((t, i) => {
    const r = state.rows.get(t);
    return [i + 1, t, r?.name, f(r?.score), f(r?.shooterEpa, 1), f(r?.pnpEpa, 1), ...YEARS.map((y) => r?.years[y].norm ?? ''),
      r?.awardPts.impact, r?.awardPts.ei, r?.awardPts.tech, r?.awardPts.culture, r?.awardTotal, f(r?.awardAvg, 2),
      f(r?.trend, 2), r?.trendLabel, f(r?.trendDelta, 1), r?.years[2026].opr, l.pool?.type === 'region' ? regionCount(t, l.pool.value) : '', teamRegionEvents(t).flatMap((e) => e.codes).join(' '), pickCount(l, t), state.notes[t] || ''].map(q).join(',');
  });
  download(`${l.name.replace(/[^\w-]+/g, '_')}.csv`, [head.join(','), ...lines].join('\n'), 'text/csv');
};

/* ---------------- rendering ---------------- */
function recompute() {
  const l = activeList();
  state.rows = new Map();
  if (l) for (const r of scoreTeams(l.order, ratingData(), state.scoring, state.awards, poolPlays(l.pool))) state.rows.set(r.team, r);
  renderList();
}

function renderListMeta() {
  const l = activeList(); if (!l) return;
  const picked = l.order.filter((t) => isGone(l, t)).length;
  const poolLabel = l.pool?.type === 'region' ? `${l.pool.value} region ${REGION_YEAR}` : l.pool?.type === 'district' ? `District ${l.pool.value}` : l.pool?.type === 'event' ? `Event ${l.pool.value}` : l.pool?.type === 'all' ? 'All 2026 teams' : 'Custom pool';
  $('#listMeta').textContent = `${poolLabel} · ${l.order.length} teams · ${picked} taken · ${l.order.length - picked} available`;
  if (l.team) {
    const tag = document.createElement('span');
    tag.className = 'team-tag'; tag.textContent = 'Team board';
    tag.title = 'Shared live with everyone on the team board';
    $('#listMeta').prepend(tag, ' ');
    if (l.editedBy) $('#listMeta').append(` · last edit ${l.editedBy} ${relTime(new Date(l.editedAt || Date.now()).toISOString())}`);
  }
  $('#shareBtn').classList.toggle('hidden', !state.teamCtl || !!l.team);
  $('#slffBtn').textContent = l.slff ? `SLFF: ${l.slff.draftName}` : 'Link SLFF draft';
  $('#slffBtn').classList.toggle('linked', !!l.slff);
  const d = rosterDiff(l);
  if (d && (d.add.length || d.drop.length)) {
    const b = document.createElement('button');
    b.className = 'roster-flag'; b.id = 'syncRoster';
    b.title = 'This list was saved before its team pool changed. Click to add the new teams (slotted in by score) and remove teams no longer in this pool.';
    b.textContent = `${l.pool.type === 'region' ? 'Region' : 'District'} list changed: ${[d.add.length && `+${d.add.length} new`, d.drop.length && `−${d.drop.length} moved out`].filter(Boolean).join(', ')} · Sync`;
    b.onclick = () => syncRoster(l);
    $('#listMeta').append(' ', b);
  }
}

// Region lists saved before the league sheet changed can hold teams that moved
// regions or miss teams that moved in. Picked teams are never dropped.
// The current roster for a list's pool: league-sheet regions, or TBA's 2027 district rosters.
function poolRoster(l) {
  if (l.pool?.type === 'region') return REGION_ROSTERS[l.pool.value] || null;
  const m = l.pool?.type === 'district' && /^(\d{4})(\w+)$/.exec(String(l.pool.value));
  if (!m || +m[1] !== REGION_YEAR) return null;
  const teams = state.data.districts?.[m[2]]?.teams;
  return teams?.length ? Object.fromEntries(teams.map((t) => [t, true])) : null;
}
function rosterDiff(l) {
  const roster = poolRoster(l);
  if (!roster) return null;
  const inList = new Set(l.order);
  return {
    add: Object.keys(roster).map(Number).filter((t) => !inList.has(t)),
    drop: l.order.filter((t) => !roster[t] && !pickCount(l, t)),
  };
}
function syncRoster(l) {
  const d = rosterDiff(l); if (!d) return;
  const drop = new Set(d.drop);
  l.order = l.order.filter((t) => !drop.has(t));
  const plays = poolPlays(l.pool);
  const sc = new Map(scoreTeams([...l.order, ...d.add], ratingData(), state.scoring, state.awards, plays).map((r) => [r.team, r.score ?? -1]));
  for (const t of d.add.sort((a, b) => sc.get(b) - sc.get(a))) {
    const i = l.order.findIndex((u) => !isGone(l, u) && sc.get(u) < sc.get(t));
    l.order.splice(i < 0 ? l.order.length : i, 0, t);
  }
  touch(l); recompute();
  toast(`Synced to the current ${l.pool.type === 'region' ? 'league region list' : 'district roster'}: +${d.add.length}, −${d.drop.length}`);
}

function metricCell(yr, metric) {
  const v = metric === 'pct' ? (yr.pct != null ? yr.pct * 100 : null) : metric === 'norm' ? yr.norm : metric === 'opr' ? yr.opr : yr.epa;
  if (v == null) return '<span class="na">—</span>';
  const p = metric === 'opr' ? yr.oprPct : yr.pct;
  const alpha = p == null ? 0 : (Math.max(0, p - 0.5) * 0.44).toFixed(3);
  const d = metric === 'norm' || metric === 'pct' ? 0 : 1;
  return `<span class="yr-cell" style="background:rgba(var(--heat),${alpha})" title="${yr.pct != null ? `Top ${Math.max(1, Math.round((1 - yr.pct) * 100))}% EPA` : ''}">${fmt(v, d)}</span>`;
}

function spark(r) {
  const pts = YEARS.map((y, i) => [i, r.years[y].norm]).filter((p) => p[1] != null);
  if (!pts.length) return '<span class="na">—</span>';
  const vs = pts.map((p) => p[1]);
  const mid = (Math.max(...vs) + Math.min(...vs)) / 2;
  const span = Math.max(160, Math.max(...vs) - Math.min(...vs)); // keep small wiggles small
  const X = (i) => 4 + i * 16, Y = (v) => 12 - ((v - mid) / span) * 18;
  const path = pts.map((p, k) => `${k ? 'L' : 'M'}${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join(' ');
  const dots = pts.map((p) => `<circle class="p-${GAME_TYPES[YEARS[p[0]]]}" cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="2.6"/>`).join('');
  return `<svg class="spark" viewBox="0 0 56 24" aria-hidden="true"><path d="${path}"/>${dots}</svg>`;
}

function trendText(r) {
  if (r.trend == null) return '';
  const arrow = r.trendLabel === 'increasing' ? '▲' : r.trendLabel === 'decreasing' ? '▼' : '▬';
  return `<span class="delta ${r.trendLabel}" title="${r.trendLabel}: normalized EPA ${r.trend > 0 ? '+' : ''}${r.trend.toFixed(1)} per season">${arrow} ${r.trend > 0 ? '+' : ''}${r.trend.toFixed(0)}</span>`;
}

// The highest team on the list that can still be picked (follows manual ordering).
function renderNextPick(l) {
  const box = $('#nextPick');
  const avail = l.order.filter((t) => !isGone(l, t));
  const strip = slffStrip(l);
  renderPinBar(l, avail[0]);
  if (!avail.length) { box.innerHTML = `${strip}<div class="np-done">Board cleared: every team on this list is taken.</div>`; return; }
  const t = avail[0], r = state.rows.get(t) || {};
  const rank = l.order.indexOf(t) + 1, c = pickCount(l, t);
  const twoPlay = l.pool?.type === 'region' && regionCount(t, l.pool.value) >= 2;
  const stat = (k, v, d = 0) => `<div class="np-stat"><div class="k">${k}</div><div class="v">${v == null ? '—' : fmt(v, d)}</div></div>`;
  box.innerHTML = `${strip}
    <div class="np-main">
      <div class="np-label">Next best pick <span>#${rank} on this list${c ? ` · taken ${c} of 2` : ''}</span></div>
      <div class="np-team"><button class="np-num" data-open="${t}" title="Open team details">${t}</button>${twoPlay ? '<span class="chip np-chip">2-Play</span>' : ''}</div>
      <div class="np-name">${esc(r.name || '')}</div>
    </div>
    <div class="np-stats">${stat('Score', r.score, 1)}${stat('Shooter', r.shooterEpa)}${stat('Pick/place', r.pnpEpa)}${stat('Awards', r.awardAvg, 1)}</div>
    <div class="np-actions">
      <button class="primary" data-pick="${t}">${c ? 'Mark taken twice' : 'Mark taken'}</button>
      <button class="ghost" data-copy="${t}">Copy #</button>
    </div>
    ${avail.length > 1 ? `<div class="np-next"><span>Then</span>${avail.slice(1, 6).map((u) => `<button data-open="${u}" title="${esc(state.rows.get(u)?.name || '')}">${u}</button>`).join('')}</div>` : ''}`;
}
$('#nextPick').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'slffRefresh') { b.textContent = 'checking…'; pollDraft(false, true).then(() => { const rb = $('#slffRefresh'), d = state.slff[activeList()?.slff?.draftId]; if (rb && d?.teams) rb.textContent = slffUpdated(d); }); return; }
  if (b.dataset.settings) { openSettings(); $('#slffKey').focus(); return; }
  if (b.dataset.pick) togglePick(+b.dataset.pick);
  else if (b.dataset.open) openDrawer(+b.dataset.open);
  else if (b.dataset.copy) {
    try { await navigator.clipboard.writeText(b.dataset.copy); toast(`Copied ${b.dataset.copy}`); } catch { toast('Copy failed'); }
  }
};

// Slim copy of the next-pick card, pinned under the top bar once the card scrolls away.
function renderPinBar(l, t) {
  const bar = $('#pinBar');
  bar.dataset.empty = t ? '' : '1';
  if (!t) return updatePinBar();
  const d = l.slff && state.slff[l.slff.draftId], cur = d?.teams && d.current;
  const me = cur && cur.team_id === l.slff.ourTeam;
  const clock = !cur ? '' : me ? `<b class="np-clock-me">You're on the clock</b>` : `On the clock: <b>${esc(slffTeam(l, cur.team_id).short)}</b>`;
  bar.classList.toggle('me', !!me);
  bar.innerHTML = `<div class="pin-in"><span class="pin-k">Next</span><button class="pin-num" data-open="${t}" title="Open team details">${t}</button>
    <span class="pin-name">${esc(state.rows.get(t)?.name || '')}</span><span class="pin-clock">${clock}</span>
    <button class="primary" data-pick="${t}">${pickCount(l, t) ? 'Taken twice' : 'Mark taken'}</button></div>`;
  updatePinBar();
}
function updatePinBar() {
  const r = $('#nextPick').getBoundingClientRect();
  $('#pinBar').classList.toggle('hidden', !activeList() || !!$('#pinBar').dataset.empty || !r.height || r.bottom > $('.topbar').offsetHeight);
}
addEventListener('scroll', updatePinBar, { passive: true });
addEventListener('resize', updatePinBar);
$('#pinBar').onclick = (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.pick) togglePick(+b.dataset.pick); else openDrawer(+b.dataset.open);
};

function renderList() {
  const l = activeList();
  document.body.classList.toggle('has-list', !!l);
  if (!l) updatePinBar();
  $('#emptyState').classList.toggle('hidden', !!l);
  $('#listView').classList.toggle('hidden', !l);
  if (!l) return;

  if (document.activeElement !== $('#listName')) $('#listName').value = l.name;
  if (document.activeElement !== $('#listNotes')) $('#listNotes').value = l.notes || '';
  if (l.notes) $('#notesBox').open = true;
  $('#doubleMode').checked = !!l.doubleMode;
  $('#hidePicked').checked = state.ui.hidePicked;
  if (document.activeElement !== $('#search')) $('#search').value = state.ui.search;
  $('#metric').value = state.ui.metric;
  $('#undoBtn').disabled = !l.pickLog.length;
  $$('.picklist th.sortable').forEach((th) => {
    const on = state.ui.sort?.key === th.dataset.sort;
    // Team numbers sort low to high first; every other column is best (highest) first.
    const up = on && (state.ui.sort.dir === 1) !== (th.dataset.sort === 'team');
    th.classList.toggle('sorted', on); th.classList.toggle('asc', up);
    if (on) th.setAttribute('aria-sort', up ? 'ascending' : 'descending'); else th.removeAttribute('aria-sort');
  });
  renderSortBar();
  const mult = state.scoring.twoPlayMult;
  const boosted = l.pool?.type === 'region' && mult !== 1;
  $('#scoreNote').textContent = boosted ? `Score is 0–100; 2-Play teams get ×${mult}, so they can top 100` : 'Score is 0–100 within this pool';
  $('#scoreTh').title = $('#scoreNote').textContent;
  renderListMeta();
  renderNextPick(l);

  const q = state.ui.search;
  const visible = [];
  l.order.forEach((t, i) => {
    if (state.ui.hidePicked && isGone(l, t)) return;
    if (q) {
      const r = state.rows.get(t);
      if (!String(t).startsWith(q) && !(r?.name || '').toLowerCase().includes(q)) return;
    }
    visible.push([t, i]);
  });
  if (state.ui.sort) { const cmp = sortCmp(state.ui.sort); visible.sort((a, b) => cmp(a[0], b[0]) || a[1] - b[1]); }
  $('#table').classList.toggle('view-sorted', !!state.ui.sort);

  const max = maxPicks(l);
  const html = visible.slice(0, state.ui.shown).map(([t, i]) => {
    const r = state.rows.get(t) || { team: t, name: '—', years: Object.fromEntries(YEARS.map((y) => [y, {}])), comps: {}, awardPts: null, awardTotal: 0, awardAvg: 0 };
    const c = pickCount(l, t);
    const cls = c >= max ? 'picked' : c > 0 ? 'half' : '';
    const dp = draftPicks(l, t);
    const ours = dp?.some((p) => p.by === l.slff.ourTeam);
    const pickLabel = dp ? (ours ? 'Ours' : esc(slffTeam(l, dp[0].by).short)) + (dp[0].n ? ` · #${dp[0].n}` : '') : c === 0 ? 'Mark taken' : max === 2 ? `${c} of 2` : 'Taken';
    const pickCls = (c >= max ? 'full' : c > 0 ? 'p1' : '') + (dp ? ` drafted${ours ? ' ours' : ''}` : '');
    return `<tr data-team="${t}" class="${cls}">
      <td class="c-rank"><div class="rank-cell"><span class="handle" title="Drag to reorder">⋮⋮</span><span class="rank" data-rank="${i}" title="Click to move to a position">${i + 1}</span></div></td>
      <td class="c-team"><div class="team-cell" data-open="${t}"><span class="team-num">${t}${state.notes[t] ? '<span class="note-flag" title="Has notes"></span>' : ''}${l.pool?.type === 'region' && regionCount(t, l.pool.value) >= 2 ? ` <span class="chip" title="2-Play: attends two regionals">2-Play</span>` : ''}</span><span class="team-name">${esc(r.name)}</span></div></td>
      <td class="num"><span class="score"><span class="score-bar"><i style="width:${Math.min(100, r.score || 0)}%"></i></span><b>${r.score == null ? '<span class="na" title="Missing shooter or pick/place EPA">—</span>' : fmt(r.score)}</b></span></td>
      <td class="num">${r.shooterEpa != null ? fmt(r.shooterEpa, 0) : '<span class="na">—</span>'}</td>
      <td class="num">${r.pnpEpa != null ? fmt(r.pnpEpa, 0) : '<span class="na">—</span>'}</td>
      ${YEARS.map((y) => `<td class="num yr">${metricCell(r.years[y] || {}, state.ui.metric)}</td>`).join('')}
      <td class="c-sp"><div class="trend-cell">${spark(r)}${trendText(r)}</div></td>
      <td class="num c-opr">${r.years[2026]?.opr != null ? fmt(r.years[2026].opr) : '<span class="na">—</span>'}</td>
      <td class="num" title="${r.awardPts ? `${r.awardTotal} total ÷ 4 seasons · ` + AWARD_CATS.map((c) => `${AWARD_LABELS[c]} ${r.awardPts[c]}`).join(' · ') : ''}">${r.awardTotal ? fmt(r.awardAvg) : '<span class="na">—</span>'}</td>
      <td class="c-pick"><button class="pick-btn ${pickCls}" data-pick="${t}"${dp ? ` title="Drafted on SLFF by ${esc(slffTeam(l, dp[0].by).name)}"` : ''}>${pickLabel}</button></td>
    </tr>`;
  }).join('');
  const why = q ? `No teams match “${esc(q)}”. <button class="ghost sm" id="clearSearch">Clear search</button>`
    : state.ui.hidePicked && l.order.length ? `Every team on this list is taken. <button class="ghost sm" id="showPicked">Show taken teams</button>`
    : 'This list has no teams.';
  $('#tbody').innerHTML = html || `<tr><td colspan="13" class="na" style="text-align:center;padding:28px">${why}</td></tr>`;
  const clearBtn = $('#clearSearch'), showBtn = $('#showPicked');
  if (clearBtn) clearBtn.onclick = () => { state.ui.search = ''; $('#search').value = ''; renderList(); };
  if (showBtn) showBtn.onclick = () => { state.ui.hidePicked = false; saveUi(); renderList(); };
  $('#moreBtn').classList.toggle('hidden', visible.length <= state.ui.shown);
  $('#moreBtn').textContent = `Show more (${visible.length - state.ui.shown} hidden)`;
  if (drawerTeam != null) renderDrawer(drawerTeam);
}

/* ---------------- table interactions ---------------- */
$('#tbody').addEventListener('click', (e) => {
  const pick = e.target.closest('[data-pick]');
  if (pick) return togglePick(+pick.dataset.pick);
  const open = e.target.closest('[data-open]');
  if (open) return openDrawer(+open.dataset.open);
  const rank = e.target.closest('.rank');
  if (rank) return editRank(rank);
});

function moveTeam(team, toIndex) {
  const l = activeList();
  const from = l.order.indexOf(team);
  if (from < 0) return;
  l.order.splice(from, 1);
  l.order.splice(Math.max(0, Math.min(toIndex, l.order.length)), 0, team);
  touch(l);
}

function editRank(span) {
  const l = activeList();
  const team = +span.closest('tr').dataset.team;
  const input = document.createElement('input');
  input.type = 'number'; input.min = 1; input.max = l.order.length;
  input.value = +span.dataset.rank + 1; input.className = 'rank-input';
  span.replaceWith(input); input.focus(); input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return; done = true;
    if (commit) { const v = parseInt(input.value, 10); if (v >= 1) moveTeam(team, v - 1); }
    renderList();
  };
  input.onkeydown = (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); };
  input.onblur = () => finish(true);
}

// Pointer-based drag & drop (mouse + touch)
let drag = null;
$('#tbody').addEventListener('pointerdown', (e) => {
  const h = e.target.closest('.handle'); if (!h || state.ui.sort) return;
  e.preventDefault();
  const row = h.closest('tr');
  drag = { row, team: +row.dataset.team, startY: e.clientY };
  row.classList.add('dragging');
  h.setPointerCapture(e.pointerId);
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const rows = $$('#tbody tr').filter((r) => r !== drag.row);
  let before = null;
  for (const r of rows) {
    const b = r.getBoundingClientRect();
    if (e.clientY < b.top + b.height / 2) { before = r; break; }
  }
  if (before) { if (drag.row.nextSibling !== before) $('#tbody').insertBefore(drag.row, before); }
  else if ($('#tbody').lastElementChild !== drag.row) $('#tbody').appendChild(drag.row);
  // autoscroll
  if (e.clientY < 120) window.scrollBy(0, -12); else if (e.clientY > innerHeight - 50) window.scrollBy(0, 12);
});
const endDrag = () => {
  if (!drag) return;
  const l = activeList();
  const { row, team } = drag;
  drag = null;
  row.classList.remove('dragging');
  const next = row.nextElementSibling?.dataset.team;
  const prev = row.previousElementSibling?.dataset.team;
  const from = l.order.indexOf(team);
  const order = l.order.filter((t) => t !== team);
  let idx;
  if (next != null) idx = order.indexOf(+next);
  else if (prev != null) idx = order.indexOf(+prev) + 1;
  else idx = from;
  if (idx !== from) { l.order = order; l.order.splice(idx, 0, team); touch(l); }
  renderList();
};
document.addEventListener('pointerup', endDrag);
document.addEventListener('pointercancel', endDrag);

// Sorting by a column changes only what you see. The saved order (and so the next best pick,
// Copy for Discord and teammates' lists) changes only with "Save this order".
const SORTERS = {
  team: (r) => -r.team,
  score: (r) => r.score,
  shooter: (r) => r.shooterEpa,
  pnp: (r) => r.pnpEpa,
  trend: (r) => r.trend,
  opr: (r) => r.years[2026].opr,
  awards: (r) => r.awardAvg || null,
  ...Object.fromEntries(YEARS.map((y) => [`y${y}`, (r) => r.years[y][state.ui.metric]])),
};
// dir -1 = best first. Teams with no value go last either way.
function sortCmp({ key, dir }) {
  const val = (t) => { const r = state.rows.get(t); return (r && SORTERS[key](r)) ?? null; };
  return (a, b) => {
    const x = val(a), y = val(b);
    if (x == null || y == null) return (x == null) - (y == null);
    return (x - y) * dir;
  };
}
const sortTh = () => $(`#table th[data-sort="${state.ui.sort.key}"]`);
function renderSortBar() {
  const bar = $('#sortBar'), on = !!state.ui.sort;
  bar.classList.toggle('hidden', !on);
  const html = on ? `<span>Sorted by <b>${esc(sortTh().textContent.trim())}</b>, just for viewing. # still shows your list order.</span>
    <button class="ghost sm" id="sortClear">Back to list order</button><button class="ghost sm" id="sortSave">Save this order</button>` : '';
  if (bar.dataset.html === html) return; // keep focus while the table re-renders
  bar.dataset.html = html; bar.innerHTML = html;
  if (!on) return;
  $('#sortClear').onclick = () => { state.ui.sort = null; renderList(); };
  $('#sortSave').onclick = () => {
    const l = activeList(), prev = [...l.order], label = sortTh().textContent.trim(), cmp = sortCmp(state.ui.sort);
    const pos = new Map(prev.map((t, i) => [t, i]));
    l.order = [...prev].sort((a, b) => cmp(a, b) || pos.get(a) - pos.get(b));
    state.ui.sort = null; touch(l); renderList();
    toast(`List order saved by ${label}${l.team ? ' for the team' : ''}`, { label: 'Undo', fn: () => { l.order = prev; touch(l); renderList(); } });
  };
}
// Click once for best first, again to reverse, a third time for list order.
function sortBy(th) {
  if (!activeList()) return;
  const key = th.dataset.sort, cur = state.ui.sort?.key === key ? state.ui.sort.dir : 0;
  state.ui.sort = cur === 0 ? { key, dir: -1 } : cur === -1 ? { key, dir: 1 } : null;
  renderList();
}
$('#table thead').addEventListener('click', (e) => { const th = e.target.closest('th.sortable'); if (th) sortBy(th); });
$$('#table th.sortable').forEach((th) => { th.tabIndex = 0; });
$('#table thead').addEventListener('keydown', (e) => {
  const th = e.target.closest('th.sortable');
  if (th && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); sortBy(th); }
});

/* ---------------- team drawer ---------------- */
let drawerTeam = null;
function openDrawer(team) {
  drawerTeam = team;
  renderDrawer(team);
  $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false');
  $('#scrim').classList.remove('hidden');
}
function closeDrawer() {
  drawerTeam = null;
  $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true');
  $('#scrim').classList.add('hidden');
}
$('#drawerClose').onclick = closeDrawer;
$('#scrim').onclick = closeDrawer;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drawerTeam != null) closeDrawer(); });

function trendChart(r) {
  const W = 400, H = 190, L = 40, R = 16, T = 22, B = 26;
  const vals = YEARS.map((y) => r.years[y].norm).filter((v) => v != null);
  let lo = Math.min(1300, ...vals), hi = Math.max(1900, ...vals);
  lo = Math.floor(lo / 100) * 100; hi = Math.ceil(hi / 100) * 100;
  const X = (i) => L + (i * (W - L - R)) / (YEARS.length - 1);
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Normalized EPA by season">`;
  const step = (hi - lo) / 4;
  for (let g = lo; g <= hi + 1; g += step) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(g)}" y2="${Y(g)}"/><text class="axis" x="${L - 8}" y="${Y(g) + 4}" text-anchor="end">${Math.round(g)}</text>`;
  YEARS.forEach((y, i) => { s += `<text class="axis" x="${X(i)}" y="${H - 6}" text-anchor="middle">${y}</text>`; });
  const pts = YEARS.map((y, i) => [i, r.years[y].norm, y]).filter((p) => p[1] != null);
  if (pts.length > 1) s += `<path class="line" d="${pts.map((p, k) => `${k ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join(' ')}"/>`;
  for (const [i, v, y] of pts) {
    s += `<circle class="pt-${GAME_TYPES[y]}" cx="${X(i)}" cy="${Y(v)}" r="5"/>`;
    s += `<text class="lbl" x="${X(i)}" y="${Y(v) - 10}" text-anchor="middle">${Math.round(v)}</text>`;
  }
  YEARS.forEach((y, i) => {
    const yr = r.years[y];
    const tip = yr.norm != null ? `${y} ${GAME_NAMES[y]} · norm EPA ${Math.round(yr.norm)} · ${fmt(yr.epa)} pts · top ${Math.max(1, Math.round((1 - yr.pct) * 100))}%` : `${y} · did not compete`;
    s += `<rect class="hit" x="${X(i) - 30}" y="${T - 10}" width="60" height="${H - T - B + 20}" data-tip="${esc(tip)}"/>`;
  });
  return s + '</svg><div class="tip" id="chartTip"></div>';
}

function renderDrawer(team) {
  const r = state.rows.get(team) || scoreTeams([team], ratingData(), state.scoring, state.awards, poolPlays(activeList()?.pool))[0];
  const l = activeList();
  $('#dTeam').textContent = `${team} · ${r.name}`;
  const loc = [r.state, r.country].filter(Boolean).join(', ');
  const evs27 = teamRegionEvents(team);
  $('#dSub').textContent = [evs27.length ? `${REGION_YEAR}: ${evs27.map((e) => `${e.region} ${e.count}-Play${e.codes.length ? ` (${e.codes.map(eventName).join(', ')})` : ''}`).join('; ')}` : '', loc, r.rookie ? `Rookie ${r.rookie}` : '', r.district ? r.district.toUpperCase() : ''].filter(Boolean).join(' · ');
  const comp = (k, label) => !state.scoring.weights[k] && (k === 'trend' || k === 'opr') ? '' : `<div class="comp-bar"><span>${label}</span><span class="track"><i style="width:${r.comps[k] ?? 0}%"></i></span><b>${r.comps[k] == null ? '—' : fmt(r.comps[k], 0)}</b></div>`;
  const delta = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(0)}`);
  const ap = r.awardPts || {};
  const rank = l ? l.order.indexOf(team) + 1 : null;
  $('#dBody').innerHTML = `
    <div class="stat-grid">
      <div class="stat"><div class="k">Desirability${r.playMult > 1 ? ` <span class="chip">2-Play ×${r.playMult}</span>` : ''}</div><div class="v">${r.score == null ? '—' : fmt(r.score)}${r.playMult > 1 && r.baseScore != null ? `<span class="hint"> (${fmt(r.baseScore)} base)</span>` : ''}</div></div>
      <div class="stat"><div class="k"><span class="gt shooter"></span>Shooter EPA</div><div class="v">${fmt(r.shooterEpa, 0)}</div></div>
      <div class="stat"><div class="k"><span class="gt pnp"></span>Pick/place EPA</div><div class="v">${fmt(r.pnpEpa, 0)}</div></div>
      <div class="stat"><div class="k">List rank</div><div class="v">${rank || '—'}</div></div>
      <div class="stat"><div class="k">Trend (${r.trendLabel})</div><div class="v">${r.trend == null ? '—' : (r.trend > 0 ? '+' : '') + r.trend.toFixed(1)}<span class="hint">/yr</span></div></div>
      <div class="stat"><div class="k">EPA Δ first→last</div><div class="v">${delta(r.trendDelta)}</div></div>
    </div>
    <div><h3>${useM13() ? "Normalized Match 13 xP" : "Normalized EPA"} trend</h3><div class="chart" id="chartWrap">${trendChart(r)}</div>
      <div class="legend" style="padding:6px 0 0"><span><span class="gt shooter"></span>Shooter season</span><span><span class="gt pnp"></span>Pick &amp; place season</span></div></div>
    <div><h3>Score breakdown <span class="hint">(0–100 within this pool)</span></h3><div class="comp-bars">${comp('shooter', 'Shooter')}${comp('pnp', 'Pick/place')}${comp('awards', 'Awards')}${comp('trend', 'Trend')}${comp('opr', 'OPR')}</div></div>
    <div><h3>By season</h3>
      <table class="mini-table"><thead><tr><th>Season</th><th>Norm</th><th>EPA</th><th>Pct</th><th>Auto</th><th>Tele</th><th>End</th><th>Win%</th><th>Max OPR</th></tr></thead><tbody>
      ${YEARS.map((y) => { const yr = r.years[y]; return `<tr><td><span class="gt ${GAME_TYPES[y]}"></span>${y}</td><td>${yr.norm != null ? Math.round(yr.norm) : '—'}</td><td>${fmt(yr.epa)}</td><td>${yr.pct != null ? Math.round(yr.pct * 100) : '—'}</td><td>${fmt(yr.auto)}</td><td>${fmt(yr.teleop)}</td><td>${fmt(yr.endgame)}</td><td>${yr.winrate != null ? Math.round(yr.winrate * 100) : '—'}</td><td>${fmt(yr.opr)}</td></tr>`; }).join('')}
      </tbody></table></div>
    <div><h3>Awards <span class="hint">${fmt(r.awardAvg)} pts/season avg · ${r.awardTotal} total · Impact ${ap.impact ?? 0} · EI ${ap.ei ?? 0} · Tech ${ap.tech ?? 0} · Culture ${ap.culture ?? 0}</span></h3>${r.awardList.length ? `<ul class="award-list">${r.awardList.slice().reverse().map((a) => `<li><span>${a.year} · ${esc(a.name)} <span class="hint">${esc(a.event)}</span></span><span class="pts">${a.pts ? '+' + a.pts : ''}</span></li>`).join('')}</ul>` : `<p class="hint">${hasTba(state.data) ? 'No awards 2023–2026.' : 'Load OPR & awards from TBA to see awards.'}</p>`}</div>
    <div><h3>Notes</h3><textarea id="teamNote" rows="5" placeholder="Scouting notes for ${team} (saved across all lists)">${esc(state.notes[team] || '')}</textarea></div>
    <div class="row-gap"><a class="ghost sm" href="https://www.statbotics.io/team/${team}" target="_blank" rel="noopener">Statbotics ↗</a><a class="ghost sm" href="https://www.thebluealliance.com/team/${team}" target="_blank" rel="noopener">TBA ↗</a></div>`;
  $('#teamNote').oninput = (e) => {
    const v = e.target.value;
    if (v.trim()) state.notes[team] = v; else delete state.notes[team];
    save(K.notes, state.notes);
    state.teamCtl?.setNote(team, v);
    const flag = $(`#tbody tr[data-team="${team}"] .team-num`);
    if (flag) {
      const dot = flag.querySelector('.note-flag');
      if (state.notes[team] && !dot) flag.firstChild.after(Object.assign(document.createElement('span'), { className: 'note-flag', title: 'Has notes' }));
      if (!state.notes[team] && dot) dot.remove();
    }
  };
  const wrap = $('#chartWrap'), tip = $('#chartTip');
  wrap.addEventListener('pointermove', (e) => {
    const h = e.target.closest('[data-tip]');
    if (!h) return tip.classList.remove('show');
    const b = wrap.getBoundingClientRect();
    tip.textContent = h.dataset.tip; tip.style.left = `${e.clientX - b.left}px`; tip.style.top = `${e.clientY - b.top}px`;
    tip.classList.add('show');
  });
  wrap.addEventListener('pointerleave', () => tip.classList.remove('show'));
}

/* ---------------- SLFF live draft ---------------- */
const slffTeam = (l, id) => state.slff[l.slff?.draftId]?.teams?.[id] || { short: `#${id}`, name: `Team ${id}` };
const fmtWhen = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function slffStrip(l) {
  if (!l.slff) return '';
  const d = state.slff[l.slff.draftId];
  const head = `<a href="https://slff.brennanbibic.com/drafts/${l.slff.draftId}" target="_blank" rel="noopener">${esc(l.slff.draftName || 'SLFF draft')}</a>`;
  if (!hasSlffKey()) return `<div class="np-draft">${head} <span class="sep">·</span> Live picks need an SLFF API key. ${state.team ? '' : 'Join the team board to use the shared key, or '}<button class="np-refresh" data-settings="1" style="float:none">add one in Settings</button></div>`;
  if (!d?.teams) return `<div class="np-draft">${head} <span class="hint">${d?.err ? esc(d.err) : 'Loading picks…'}</span></div>`;
  const ours = Object.entries(d.picks).filter(([, ps]) => ps.some((p) => p.by === l.slff.ourTeam)).map(([t]) => t);
  let clock = '';
  if (d.current) {
    const me = d.current.team_id === l.slff.ourTeam, tm = slffTeam(l, d.current.team_id);
    clock = me ? `<b class="np-clock-me">You're on the clock</b> · pick ${d.current.pick_number}` : `On the clock: <b title="${esc(tm.name)}">${esc(tm.short)}</b> · pick ${d.current.pick_number}`;
    if (d.current.deadline_utc) clock += ` · due ${fmtWhen(d.current.deadline_utc)}`;
  } else clock = esc(d.status || '');
  return `<div class="np-draft${d.current?.team_id === l.slff.ourTeam ? ' me' : ''}">
    ${head} <span class="sep">·</span> ${clock} <span class="sep">·</span> ${d.made}${d.total ? ` of ${d.total}` : ''} pick${d.made === 1 && !d.total ? '' : 's'}
    ${ours.length ? `<span class="sep">·</span> Ours: ${ours.join(', ')}` : ''}
    ${d.err ? `<span class="hint"> · ${esc(d.err)}</span>` : ''}
    ${slffDone(d) ? '<span class="np-refresh" style="cursor:default">draft finished</span>' : `<button class="np-refresh" id="slffRefresh" title="During a live draft, picks are checked every 15 seconds from 5 to 8 PM Pacific, and hourly otherwise. Click to check now.">${slffUpdated(d)}</button>`}</div>`;
}

let slffKeyRejected = false; // set on 401/403 so a bad key isn't retried on every check
// Draft window, 5 to 8 PM Pacific: a live draft is checked every 15 seconds, one that hasn't started
// every minute (SLFF caches those for at least that long). The rest of the day it's hourly.
const DRAFT_WINDOW = { start: 17, end: 20, tz: 'America/Los_Angeles' };
const pacificHour = (t = new Date()) => +new Intl.DateTimeFormat('en-US', { timeZone: DRAFT_WINDOW.tz, hour: 'numeric', hourCycle: 'h23' }).format(t);
const inDraftWindow = () => { const h = pacificHour(); return h >= DRAFT_WINDOW.start && h < DRAFT_WINDOW.end; };
const slffEvery = (d) => (!inDraftWindow() ? 3600e3 : d?.teams && d.status !== 'In Progress' ? 60e3 : 15e3);
const slffUpdated = (d) => (d?.at ? `updated ${new Date(d.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: inDraftWindow() ? '2-digit' : undefined })} · ${{ 15e3: 'every 15 sec', 60e3: 'every minute' }[slffEvery(d)] || 'hourly'}` : 'check now');
// Closed or Finalized drafts can't change picks: save them once and never check SLFF for them again.
const SLFF_DONE = new Set(['Closed', 'Finalized']);
const slffDone = (d) => !!d?.teams && SLFF_DONE.has(d.status);
const slffInflight = new Set(), slffLastTry = {};
let slffPauseUntil = 0; // after a 429
async function pollDraft(full = false, now = false) {
  const id = activeList()?.slff?.draftId;
  state.teamCtl?.watchSlff(id && !slffDone(state.slff[id]) ? id : null, onSharedDraft);
  if (!id || slffDone(state.slff[id]) || !hasSlffKey() || slffKeyRejected || slffInflight.has(id) || Date.now() < slffPauseUntil) return;
  slffInflight.add(id); slffLastTry[id] = Date.now();
  try { if (await myTurn(id, now)) await pollDraftNow(id, full); } finally { slffInflight.delete(id); }
}
// On the team board only one person fetches per interval; the rest get it through onSharedDraft.
async function myTurn(id, now) {
  for (let i = 0; i < 20 && state.team && !state.teamCtl; i++) await new Promise((r) => setTimeout(r, 250)); // still connecting
  const ctl = state.teamCtl; if (!ctl || !state.teamOnline) return true;
  try {
    if (await ctl.claimSlff(id, now ? 9e3 : slffEvery(state.slff[id]) - 2e3)) return true;
  } catch (e) { console.warn('SLFF claim failed', e); return true; }
  for (let i = 0; i < 12 && !state.slff[id]?.teams; i++) await new Promise((r) => setTimeout(r, 250));
  return !state.slff[id]?.teams; // whoever claimed it never delivered
}
function onSharedDraft(id, v) {
  const next = cleanShared(v), cur = state.slff[id];
  if (!Object.keys(next.teams).length || next.at < (cur?.at || 0) || slffDone(cur)) return;
  applyDraft(id, next);
}
const slffSig = (x) => x && `${x.status}|${x.made}|${x.total}|${x.current?.pick_number}|${x.current?.team_id}|${JSON.stringify(x.picks)}`;
function applyDraft(id, next) {
  const cur = state.slff[id];
  state.slff[id] = { ...next, err: null };
  if (slffDone(next)) save(K.slffDone, Object.fromEntries(Object.entries(state.slff).filter(([, v]) => slffDone(v))));
  if (activeList()?.slff?.draftId !== id) return;
  if (slffSig(next) !== slffSig(cur) || cur?.err || !cur?.teams) { if (!drag) renderList(); } // a drag redraws the list when it ends
  else { const rb = $('#slffRefresh'); if (rb) rb.textContent = slffUpdated(state.slff[id]); }
}
async function pollDraftNow(id, full) {
  const cur = state.slff[id];
  try {
    let next;
    if (full || !cur?.teams) { const [dr, st] = await Promise.all([fetchDraft(id), fetchDraftStatus(id)]); next = { ...dr, ...st }; }
    else next = { ...cur, ...(await fetchDraftStatus(id)) };
    applyDraft(id, next);
    const { err, ...shared } = next;
    state.teamCtl?.shareSlff(id, shared);
  } catch (e) {
    state.slff[id] = { ...(state.slff[id] || {}), err: e.message };
    if (e.noKey) slffKeyRejected = true;
    if (e.limited) slffPauseUntil = Date.now() + 60e3; else state.teamCtl?.releaseSlff(id);
    if (!drag && activeList()?.slff?.draftId === id) renderNextPick(activeList());
  }
}
// The tab looks every 5 seconds whether its draft is due; most looks make no request.
const slffStale = () => { const id = activeList()?.slff?.draftId; return Date.now() - (slffLastTry[id] || 0) >= slffEvery(state.slff[id]) - 500; };
setInterval(() => { if (document.visibilityState === 'visible' && slffStale()) pollDraft(); }, 5000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && slffStale()) pollDraft(); });

let slffLeagues = null;
const slffDraftLists = {}; // leagueId -> drafts (cached for the session)
const currentSlffLeague = () => slffLeagues?.find((x) => x.is_active && /slff/i.test(x.short_name)) || null;

// Region and 2027 district lists link themselves to the matching draft in the current SLFF league.
// Unlinking sets l.slff = false, which stops this from re-linking that list.
const autoLinkTried = new Set();
async function autoLinkDraft(l) {
  if (!l || l.slff !== undefined || autoLinkTried.has(l.id) || !hasSlffKey()) return;
  if (!['region', 'district'].includes(l.pool?.type)) return;
  autoLinkTried.add(l.id);
  try {
    slffLeagues ||= (await fetchLeagues()).sort((a, b) => b.is_active - a.is_active || b.season - a.season);
    const lg = currentSlffLeague(); if (!lg) return;
    if (l.pool.type === 'district' && !String(l.pool.value).startsWith(String(lg.season))) return;
    const drafts = slffDraftLists[lg.id] ||= await fetchLeagueDrafts(lg.id);
    const code = l.pool.type === 'district' ? String(l.pool.value).replace(/^\d{4}/, '') : '';
    const names = l.pool.type === 'region' ? [l.pool.value] : [DISTRICT_NAMES[code], code];
    const d = suggestDraft(drafts, names); if (!d) return;
    const full = await fetchDraft(d.id);
    state.slff[d.id] = { ...(state.slff[d.id] || {}), ...full };
    const ours = +(Object.entries(full.teams).find(([, t]) => /t2r|tractor/i.test(`${t.short} ${t.name}`))?.[0] || 0) || null;
    if (l.slff !== undefined || !state.lists[l.id]) return; // linked or deleted meanwhile
    l.slff = { league: lg.id, draftId: d.id, draftName: d.draft_name, ourTeam: ours, auto: true };
    touch(l);
    if (activeList() === l) { renderList(); pollDraft(true); }
    toast(`Following SLFF ${d.draft_name}: drafted teams are marked automatically`, { label: 'Unlink', fn: () => { l.slff = false; touch(l); renderList(); } });
  } catch (e) { console.warn('SLFF auto-link failed', e); autoLinkTried.delete(l.id); }
}
async function openSlffDlg() {
  const l = activeList(); if (!l) return;
  const msg = $('#slffMsg');
  if (!hasSlffKey()) { openSettings(); $('#slffKeyMsg').textContent = 'Add an SLFF API key first, then link the draft.'; $('#slffKey').focus(); return; }
  msg.textContent = 'Loading leagues…';
  $('#slffUnlink').classList.toggle('hidden', !l.slff);
  $('#slffSave').textContent = l.slff ? 'Save' : 'Link';
  $('#slffDlg').showModal();
  try {
    slffLeagues ||= (await fetchLeagues()).sort((a, b) => b.is_active - a.is_active || b.season - a.season);
    const def = l.slff?.league || slffLeagues.find((x) => x.is_active && /slff/i.test(x.short_name))?.id || slffLeagues[0]?.id;
    $('#slffLeague').innerHTML = slffLeagues.map((x) => `<option value="${x.id}" ${x.id === def ? 'selected' : ''}>${esc(x.friendly_name)} (${x.season})${x.is_active ? '' : ' · past'}</option>`).join('');
    await loadSlffDrafts();
  } catch (e) { msg.textContent = e.message; }
}
async function loadSlffDrafts() {
  const l = activeList(), msg = $('#slffMsg');
  msg.textContent = 'Loading drafts…';
  const drafts = await fetchLeagueDrafts(+$('#slffLeague').value);
  drafts.sort((a, b) => a.draft_name.localeCompare(b.draft_name));
  const code = l.pool?.type === 'district' ? String(l.pool.value).replace(/^\d{4}/, '') : '';
  const guess = drafts.find((d) => d.id === l.slff?.draftId) || suggestDraft(drafts, [l.pool?.value, DISTRICT_NAMES[code], code, l.name.split('·')[0]]);
  $('#slffDraft').innerHTML = `<option value="">Choose a draft…</option>` + drafts.map((d) => `<option value="${d.id}" ${d.id === guess?.id ? 'selected' : ''}>${esc(d.draft_name)} · ${esc(d.status)}</option>`).join('');
  msg.textContent = guess ? `Matched “${guess.draft_name}” to this list. Change it if that's wrong.` : '';
  await loadSlffTeams();
}
async function loadSlffTeams() {
  const l = activeList(), id = +$('#slffDraft').value, sel = $('#slffOurs');
  if (!id) { sel.innerHTML = '<option value="">—</option>'; return; }
  const d = await fetchDraft(id);
  state.slff[id] = { ...(state.slff[id] || {}), ...d };
  const teams = Object.entries(d.teams).sort((a, b) => a[1].slot - b[1].slot);
  const def = l.slff?.draftId === id ? l.slff.ourTeam : +(teams.find(([, t]) => /t2r|tractor/i.test(`${t.short} ${t.name}`))?.[0] || 0);
  sel.innerHTML = `<option value="">None</option>` + teams.map(([tid, t]) => `<option value="${tid}" ${+tid === def ? 'selected' : ''}>${esc(t.name)} (${esc(t.short)})</option>`).join('');
}
$('#slffLeague').onchange = () => loadSlffDrafts().catch((e) => { $('#slffMsg').textContent = e.message; });
$('#slffDraft').onchange = () => { $('#slffMsg').textContent = ''; loadSlffTeams().catch((e) => { $('#slffMsg').textContent = e.message; }); };
$('#slffSave').onclick = () => {
  const l = activeList(), id = +$('#slffDraft').value;
  if (!l) return;
  if (!id) { $('#slffMsg').textContent = 'Choose a draft first.'; return; }
  const opt = $('#slffDraft').selectedOptions[0];
  l.slff = { league: +$('#slffLeague').value, draftId: id, draftName: opt.textContent.split(' · ')[0], ourTeam: +$('#slffOurs').value || null };
  touch(l); $('#slffDlg').close();
  renderList(); pollDraft(true);
  toast(`Linked to ${l.slff.draftName}. Drafted teams will be marked automatically.`);
};
$('#slffUnlink').onclick = () => {
  const l = activeList(); if (!l) return;
  l.slff = false; touch(l); $('#slffDlg').close(); renderList(); toast('SLFF draft unlinked. Link it again any time.');
};
$('#slffBtn').onclick = openSlffDlg;

/* ---------------- team board ---------------- */
function renderTeamRow() {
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
    if (queueRender.full) { queueRender.full = false; recompute(); if (drawerTeam != null && document.activeElement?.id !== 'teamNote') renderDrawer(drawerTeam); }
    else renderListMeta();
  });
}

async function connectTeam() {
  const t = state.team; if (!t) return;
  renderTeamRow();
  try {
    state.teamCtl = await startSync(t.key, { name: t.name }, {
      getList: (id) => state.lists[id],
      onList(id, list, meta, metaOnly) {
        if (metaOnly) { const l = state.lists[id]; if (l && meta) { delete l.unsent; l.editedBy = meta.by; l.editedAt = meta.at; } queueRender(false); return; }
        if (!list) {
          if (!state.lists[id]) return;
          const wasActive = state.activeId === id;
          delete state.lists[id];
          if (wasActive) { state.activeId = Object.values(state.lists).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0]?.id || null; toast('That list was deleted from the team board'); }
          queueRender(true); return;
        }
        const cur = state.lists[id];
        const next = { ...list, team: true, editedBy: meta?.by, editedAt: meta?.at };
        if (cur) { for (const k of Object.keys(cur)) delete cur[k]; Object.assign(cur, next); } else state.lists[id] = next;
        queueRender(id === state.activeId);
      },
      onNote(team, text) {
        if (drawerTeam === +team && document.activeElement?.id === 'teamNote') return; // don't clobber typing
        if (text) state.notes[team] = text; else delete state.notes[team];
        save(K.notes, state.notes); queueRender(true);
      },
      onPresence(names) { state.teamPresence = names; renderTeamRow(); },
      onSlffKey(k) { state.teamSlffKey = k; applySlffKey(); if ($('#settingsDlg').open) renderSlffTeam(); },
      onStatus(online, err) { state.teamOnline = online; renderTeamRow(); if (err) toast(err); },
      onReady() {},
    });
    for (const l of Object.values(state.lists)) if (l.team && l.unsent) state.teamCtl.pushList(l.id);
    pollDraft(); // start following the open draft through the board
    renderTeamRow(); renderSavedLists(); renderList();
  } catch (e) {
    state.teamCtl = null; renderTeamRow();
    toast('Team board: ' + e.message);
  }
}

function openTeamDlg() {
  const joined = !!state.team;
  $('#teamJoin').classList.toggle('hidden', joined);
  $('#teamManage').classList.toggle('hidden', !joined);
  $('#teamMsg').textContent = ''; $('#teamJoinBtn').textContent = 'Join'; delete $('#teamJoinBtn').dataset.create;
  $('#teamPass').value = '';
  $('#teamName').value = state.team?.name || state.settings.name || '';
  $('#teamName2').value = state.team?.name || '';
  $('#teamWho').textContent = state.teamCtl ? (state.teamOnline ? `${state.teamPresence.length} online: ${[...new Set(state.teamPresence)].join(', ')}` : 'offline, changes will sync when back') : 'not connected';
  $('#teamDlg').showModal();
}
async function joinTeam() {
  const pass = $('#teamPass').value, name = $('#teamName').value.trim();
  const msg = $('#teamMsg'), btn = $('#teamJoinBtn');
  if (pass.trim().length < 6) { msg.textContent = 'Passcode must be at least 6 characters.'; return; }
  if (!name) { msg.textContent = 'Add your name so the team can see who edited what.'; return; }
  btn.disabled = true; msg.textContent = 'Connecting…';
  try {
    const key = await hashPasscode(pass);
    if (btn.dataset.create !== key && !(await boardExists(key))) {
      msg.textContent = 'No team board uses this passcode yet. Check the spelling, or click Create board to start a new one.';
      btn.textContent = 'Create board'; btn.dataset.create = key; return;
    }
    if (btn.dataset.create === key) await createBoard(key);
    state.team = { key, name }; save(K.team, state.team);
    state.settings.name = name; save(K.settings, state.settings);
    $('#teamDlg').close();
    await connectTeam();
    if (state.teamCtl) {
      for (const [t, v] of Object.entries(state.notes)) state.teamCtl.setNote(t, v); // share this browser's notes
      toast('Joined the team board');
    }
  } catch (e) { msg.textContent = e.message; }
  finally { btn.disabled = false; }
}
$('#teamJoinBtn').onclick = joinTeam;
$('#teamForm').onsubmit = (e) => { if (!state.team && e.submitter?.value !== 'cancel') { e.preventDefault(); joinTeam(); } };
$('#teamName2').onchange = (e) => {
  const n = e.target.value.trim(); if (!n || !state.team) return;
  state.team.name = n; save(K.team, state.team); state.teamCtl?.setName(n); toast('Name updated');
};
$('#teamLeaveBtn').onclick = () => {
  if (state.teamCtl?.hasPending() && !confirm('Some changes are still syncing. Leave anyway?')) return;
  if (!confirm('Leave the team board on this browser? Team lists stay on the board for everyone else; rejoin any time with the passcode.')) return;
  state.teamCtl?.stop(); state.teamCtl = null; state.team = null; state.teamPresence = []; state.teamSlffKey = ''; applySlffKey();
  for (const [id, l] of Object.entries(state.lists)) if (l.team) delete state.lists[id];
  if (!state.lists[state.activeId]) state.activeId = Object.values(state.lists)[0]?.id || null;
  try { localStorage.removeItem(K.team); localStorage.removeItem(K.teamCache); } catch {}
  $('#teamDlg').close(); persistLists(); recompute(); toast('Left the team board');
};
$('#shareBtn').onclick = () => {
  const l = activeList(); if (!l || l.team || !state.teamCtl) return;
  if (!confirm(`Move “${l.name}” to the team board? Everyone on the board will be able to see and edit it.`)) return;
  l.team = true; l.unsent = true; l.updatedAt = new Date().toISOString();
  state.teamCtl.pushList(l.id); persistLists(); renderList();
  toast('Shared to the team board');
};
window.addEventListener('beforeunload', (e) => { if (state.teamCtl?.hasPending()) { e.preventDefault(); e.returnValue = ''; } });

/* ---------------- boot ---------------- */
applySlffKey();
applyTheme();
renderGenerator();
renderRegions();
syncCopyOpts();
renderSavedLists();
renderList();
initData();
connectTeam();
pollDraft(true);
autoLinkDraft(activeList());
