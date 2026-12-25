// Loads ratings, OPR and awards, and the Data window.
import {
  GAME_NAMES,
  GAME_TYPES,
  YEARS,
  fetchDistrictRosters,
  fetchStatboticsYear,
  fetchTbaYear,
} from './api.js?v=__BUILD__';
import { REGION_YEAR } from './regions.js?v=__BUILD__';
import { hasTba } from './scoring.js?v=__BUILD__';
import { $, toast } from './dom.js?v=__BUILD__';
import { renderDistricts, renderFormulaNow, renderRegions } from './generator.js?v=__BUILD__';
import { recompute } from './list-view.js?v=__BUILD__';
import { openSettings } from './settings.js?v=__BUILD__';
import { K, emptyData, hasM13, load, save, state, useM13 } from './store.js?v=__BUILD__';

function setStatus(text, kind = 'ok') {
  $('#dataStatusText').textContent = text;
  $('#dataStatus .dot').className = 'dot ' + kind;
}

export function refreshStatus() {
  const nEpa = Object.keys(state.data.epa[2026] || {}).length;
  if (!nEpa) return setStatus('No EPA data', 'warn');
  const tba = hasTba(state.data);
  setStatus(
    `${useM13() ? 'Match 13 xP' : 'EPA'} ${YEARS[0]}–${YEARS.at(-1)}${tba ? ' · OPR & awards' : ' · no TBA data'}`,
    tba ? 'ok' : 'warn',
  );
}

function renderSourceSel() {
  const sel = $('#epaSource');
  sel.querySelector('option[value=match13]').disabled = !hasM13();
  sel.querySelector('option[value=match13]').textContent = hasM13() ? 'Match 13 xP' : 'Match 13 xP (not loaded yet)';
  sel.value = useM13() ? 'match13' : 'statbotics';
  renderFormulaNow();
}

export function persistData() {
  const { _oprPct, ...rest } = state.data;
  if (!save(K.data, rest)) toast('Browser storage is full — data will reload next visit.');
}

export async function initData() {
  const cached = load(K.data, null);
  let snap = null;
  try {
    const res = await fetch('data/snapshot.json', { cache: 'no-cache' });
    if (res.ok) snap = await res.json();
  } catch {
    /* no snapshot deployed */
  }

  const d = emptyData();
  const pick = (a, b, key) => {
    const ta = a?.meta?.[key] ? Date.parse(a.meta[key]) : 0;
    const tb = b?.meta?.[key] ? Date.parse(b.meta[key]) : 0;
    return ta >= tb ? (ta ? a : null) : b;
  };
  const epaSrc = pick(cached, snap, 'epaAt');
  if (epaSrc) {
    Object.assign(d.info, epaSrc.info);
    for (const y of YEARS) d.epa[y] = epaSrc.epa?.[y] || {};
    d.meta.epaAt = epaSrc.meta.epaAt;
  }
  const tbaSrc = pick(cached, snap, 'tbaAt');
  if (tbaSrc) {
    for (const y of YEARS) {
      d.opr[y] = tbaSrc.opr?.[y] || {};
      d.awards[y] = tbaSrc.awards?.[y] || {};
    }
    d.meta.tbaAt = tbaSrc.meta.tbaAt;
    d.meta.tbaYears = tbaSrc.meta.tbaYears || [];
  }
  d.points = snap?.points || cached?.points || {};
  const m13Src = pick(cached, snap, 'm13At');
  if (m13Src?.epaM13) {
    for (const y of YEARS) d.epaM13[y] = m13Src.epaM13[y] || {};
    d.meta.m13At = m13Src.meta.m13At;
  }
  const regSrc = pick(cached, snap, 'regionsAt');
  if (regSrc?.districts) {
    d.districts = regSrc.districts;
    d.meta.regionsAt = regSrc.meta.regionsAt;
  }
  d.eventNames = snap?.eventNames || cached?.eventNames || {};
  state.data = d;

  const stale = !d.meta.epaAt || Date.now() - Date.parse(d.meta.epaAt) > 1000 * 60 * 60 * 24 * 3;
  let hasEpa = Object.keys(d.epa[2026]).length > 0;
  if (!hasEpa && hasM13(d)) {
    for (const y of YEARS) d.epa[y] = d.epaM13[y];
    hasEpa = true;
  } // Statbotics never loaded: run on Match 13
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
      const { info, epa } = await fetchStatboticsYear(y, (n) =>
        progress((i + 0.5) / YEARS.length, `Statbotics ${y}: ${n} teams`),
      );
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
  if (!key) {
    toast('Add your TBA key in Settings first');
    $('#dataDlg').close();
    openSettings();
    return;
  }
  state.busy = true;
  setStatus('Loading OPR & awards…', 'busy');
  try {
    for (const [i, y] of YEARS.entries()) {
      const { opr, awards } = await fetchTbaYear(y, key, (d, n) =>
        progress((i + d / n) / YEARS.length, `TBA ${y}: ${d}/${n} events`),
      );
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

export function renderDataSummary() {
  const d = state.data;
  let html =
    '<div class="h">Season</div><div class="h">EPA · Match 13 teams</div><div class="h">OPR teams · award winners</div>';
  for (const y of YEARS) {
    html += `<div><span class="gt ${GAME_TYPES[y]}"></span>${y} <span class="hint">${GAME_NAMES[y]}</span></div>
      <div>${Object.keys(d.epa[y] || {}).length || '—'} · ${Object.keys(d.epaM13?.[y] || {}).length || '—'}</div>
      <div>${Object.keys(d.opr[y] || {}).length || '—'} · ${Object.keys(d.awards[y] || {}).length || '—'}</div>`;
  }
  const when = (s) => (s ? new Date(s).toLocaleString() : 'never');
  html += `<div class="hint" style="grid-column:1/-1;margin-top:8px">EPA updated ${when(d.meta.epaAt)} · Match 13 updated ${when(d.meta.m13At)} · TBA updated ${when(d.meta.tbaAt)}</div>`;
  $('#dataSummary').innerHTML = html;
}

$('#dataStatus').onclick = () => {
  renderDataSummary();
  $('#dataDlg').showModal();
};

$('#refreshEpaBtn').onclick = () => refreshEpa(true);

$('#loadTbaBtn').onclick = () => loadTba();
