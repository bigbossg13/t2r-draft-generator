// The New list panel: team pool, formula and award points.
import { DISTRICT_NAMES, YEARS, fetchDistrictRosters, fetchEventTeams } from './api.js?v=__BUILD__';
import { REGION_ROSTERS } from './region-rosters.js?v=__BUILD__';
import { REGIONS, REGION_YEAR } from './regions.js?v=__BUILD__';
import {
  AWARD_CATS,
  AWARD_LABELS,
  DEFAULT_AWARDS,
  DEFAULT_SCORING,
  PRESETS,
  hasTba,
  scoreTeams,
} from './scoring.js?v=__BUILD__';
import { persistData, refreshStatus } from './data.js?v=__BUILD__';
import { $, $$, esc, toast, uid } from './dom.js?v=__BUILD__';
import { recompute, renderList } from './list-view.js?v=__BUILD__';
import { addList, touch } from './lists.js?v=__BUILD__';
import { SKIP_DISTRICTS, districtTeams, eventName, poolPlays, regionTeams, teamDistrict } from './pools.js?v=__BUILD__';
import { K, activeList, clone, ratingData, save, saveUi, state, useM13 } from './store.js?v=__BUILD__';

const WEIGHT_LABELS = {
  shooter: 'Shooter EPA (even yrs)',
  pnp: 'Pick/place EPA (odd yrs)',
  awards: 'Awards',
  trend: 'EPA trend (extra)',
  opr: 'OPR (extra)',
};

function setFill(input) {
  const min = +input.min,
    max = +input.max;
  input.style.setProperty('--fill', `${((+input.value - min) / (max - min)) * 100}%`);
}

function activePreset() {
  const w = state.scoring.weights;
  if (w.trend || w.opr) return null;
  return Object.entries(PRESETS).find(([, p]) => Object.entries(p.weights).every(([k, v]) => w[k] === v))?.[0] || null;
}

export function renderGenerator() {
  $('#poolType').value = state.ui.poolType || 'region';
  $('#eventKey').value = state.ui.eventKey || '';
  $('#pasteTeams').value = state.ui.pasteTeams || '';
  syncPoolFields();
  $('#fillMissing').checked = !!state.scoring.fillMissing;
  $('#recent').value = state.scoring.recentWeight;
  setFill($('#recent'));
  $('#recentOut').textContent = `×${+state.scoring.recentWeight}`;
  $('#twoPlay').value = state.scoring.twoPlayMult;
  setFill($('#twoPlay'));
  $('#twoPlayOut').textContent = `×${Number(state.scoring.twoPlayMult).toFixed(2).replace(/0$/, '')}`;
  $('#weightSliders').innerHTML = Object.entries(WEIGHT_LABELS)
    .map(
      ([k, label]) => `
    <div class="slider-field">
      <div class="slider-label"><span>${label}</span><output id="w-${k}-out">${state.scoring.weights[k]}</output></div>
      <input type="range" min="0" max="100" step="5" value="${state.scoring.weights[k]}" data-w="${k}" />
    </div>`,
    )
    .join('');
  $$('#weightSliders input').forEach(setFill);
  renderFormulaNow();
}

export function renderRegions() {
  const sel = state.ui.region && REGIONS[state.ui.region] ? state.ui.region : Object.keys(REGIONS)[0];
  $('#regionSel').innerHTML = Object.keys(REGIONS)
    .map(
      (r) =>
        `<option value="${esc(r)}" ${r === sel ? 'selected' : ''}>${esc(r)} · ${regionTeams(r).length} teams</option>`,
    )
    .join('');
  renderRegionHint();
}

function renderRegionHint() {
  const r = $('#regionSel').value;
  const v = Object.values(REGION_ROSTERS[r] || {});
  $('#regionHint').textContent =
    `League sheet · ${v.filter((e) => e[0] === 1).length} 1-Play + ${v.filter((e) => e[0] >= 2).length} 2-Play · regionals: ${REGIONS[r].map(eventName).join(', ')}`;
}

export function renderDistricts() {
  const year = +(state.ui.districtYear || REGION_YEAR);
  $('#districtYear').innerHTML = [REGION_YEAR, ...YEARS]
    .sort((a, b) => b - a)
    .map((y) => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`)
    .join('');
  const counts = {};
  if (year === REGION_YEAR) {
    // TBA sometimes lists the same district under two codes (e.g. 2027 fit + tx); keep the first.
    const seen = new Set();
    for (const [c, d] of Object.entries(state.data.districts || {}).sort(
      ([a], [b]) => (DISTRICT_NAMES[b] ? 1 : 0) - (DISTRICT_NAMES[a] ? 1 : 0),
    )) {
      const sig = d.teams.join(',');
      if (!d.teams.length || seen.has(sig)) continue;
      seen.add(sig);
      counts[c] = d.teams.length;
    }
  } else
    for (const t of Object.keys(state.data.epa[year] || {})) {
      const d = teamDistrict(t, year);
      if (d && state.data.epa[year][t][7] > 0 && !SKIP_DISTRICTS[year]?.includes(d)) counts[d] = (counts[d] || 0) + 1;
    }
  const dname = (c) => DISTRICT_NAMES[c] || state.data.districts?.[c]?.name || c.toUpperCase();
  const codes = Object.keys(counts).sort((a, b) => dname(a).localeCompare(dname(b)));
  const sel = state.ui.district && counts[state.ui.district] ? state.ui.district : codes[0];
  $('#districtSel').innerHTML = codes.length
    ? codes
        .map(
          (c) =>
            `<option value="${c}" ${c === sel ? 'selected' : ''}>${esc(dname(c))} (${c.toUpperCase()}) · ${counts[c]}</option>`,
        )
        .join('')
    : `<option value="">${year === REGION_YEAR ? (state.settings.tbaKey ? 'Generate to fetch from TBA' : 'No 2027 rosters loaded yet') : 'Loading EPA data…'}</option>`;
}

function syncPoolFields() {
  const t = $('#poolType').value;
  $('#eventField').classList.toggle('hidden', t !== 'event');
  $('#districtField').classList.toggle('hidden', t !== 'district');
  $('#regionField').classList.toggle('hidden', t !== 'region');
  $('#pasteField').classList.toggle('hidden', t !== 'paste');
}

// Highlights the preset in use and names it beside the folded Formula heading.
export function renderFormulaNow() {
  const sc = state.scoring,
    d = DEFAULT_SCORING,
    preset = activePreset();
  $$('#presets button').forEach((b) => b.classList.toggle('on', b.dataset.v === preset));
  const tweaked =
    sc.recentWeight !== d.recentWeight || sc.twoPlayMult !== d.twoPlayMult || !!sc.fillMissing !== !!d.fillMissing;
  const name = preset ? `${PRESETS[preset].label}${tweaked ? ', adjusted' : ''}` : 'custom';
  $('#formulaNow').textContent = `${name}${useM13() ? ' · Match 13' : ''}`;
}

function scoringChanged() {
  save(K.scoring, state.scoring);
  recompute();
  const l = activeList();
  if (l) $('#rankMsg').textContent = 'Scores updated. “Re-rank open list” re-sorts it to match.';
  renderFormulaNow();
}

$('#poolType').onchange = () => {
  state.ui.poolType = $('#poolType').value;
  saveUi();
  syncPoolFields();
};

$('#eventKey').oninput = () => {
  state.ui.eventKey = $('#eventKey').value;
  saveUi();
};

$('#regionSel').onchange = (e) => {
  state.ui.region = e.target.value;
  saveUi();
  renderRegionHint();
};

$('#districtSel').onchange = (e) => {
  state.ui.district = e.target.value;
  saveUi();
};

$('#districtYear').onchange = (e) => {
  state.ui.districtYear = +e.target.value;
  saveUi();
  renderDistricts();
};

$('#pasteTeams').oninput = () => {
  state.ui.pasteTeams = $('#pasteTeams').value;
  saveUi();
};

$('#presets').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  state.scoring.weights = { ...state.scoring.weights, trend: 0, opr: 0, ...PRESETS[b.dataset.v].weights };
  renderGenerator();
  scoringChanged();
};

$('#recent').oninput = (e) => {
  state.scoring.recentWeight = +e.target.value;
  setFill(e.target);
  $('#recentOut').textContent = `×${+e.target.value}`;
  scoringChanged();
};

$('#twoPlay').oninput = (e) => {
  state.scoring.twoPlayMult = +e.target.value;
  setFill(e.target);
  $('#twoPlayOut').textContent = `×${Number(e.target.value).toFixed(2).replace(/0$/, '')}`;
  scoringChanged();
};

$('#fillMissing').onchange = (e) => {
  state.scoring.fillMissing = e.target.checked;
  scoringChanged();
};

$('#epaSource').onchange = (e) => {
  state.scoring.epaSource = e.target.value;
  scoringChanged();
  refreshStatus();
  toast(`Scoring with ${useM13() ? 'Match 13 xP' : 'Statbotics EPA'}. Re-rank an open list to re-sort it.`);
};

$('#weightSliders').oninput = (e) => {
  const k = e.target.dataset.w;
  if (!k) return;
  state.scoring.weights[k] = +e.target.value;
  setFill(e.target);
  $(`#w-${k}-out`).textContent = e.target.value;
  scoringChanged();
};

const rankRows = (rows) => rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.team - b.team);

async function resolvePool() {
  const t = $('#poolType').value;
  if (t === 'all') {
    const teams = Object.entries(state.data.epa[2026] || {})
      .filter(([, v]) => v[7] > 0)
      .map(([k]) => +k);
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
      persistData();
      renderDistricts();
      code = $('#districtSel').value;
      $('#genMsg').textContent = '';
    }
    if (!code)
      throw new Error(
        year === REGION_YEAR ? `No ${REGION_YEAR} district rosters loaded yet.` : 'EPA data is still loading.',
      );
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
  btn.disabled = true;
  btn.textContent = 'Generating…';
  $('#genMsg').textContent = '';
  try {
    const { teams, label, pool } = await resolvePool();
    const rows = rankRows(scoreTeams(teams, ratingData(), state.scoring, state.awards, poolPlays(pool)));
    const now = new Date();
    const list = {
      id: uid(),
      name: `${label} · ${now.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      order: rows.map((r) => r.team),
      picks: {},
      pickLog: [],
      doubleMode: false,
      notes: '',
      pool,
    };
    if (state.team) list.team = true;
    addList(list);
    toast(`Generated ${rows.length} teams`);
  } catch (e) {
    $('#genMsg').textContent = e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generate list';
  }
};

$('#rerankBtn').onclick = () => {
  const l = activeList();
  if (!l) return toast('Open a list first');
  const prev = [...l.order];
  const rows = rankRows(scoreTeams(l.order, ratingData(), state.scoring, state.awards, poolPlays(l.pool)));
  l.order = rows.map((r) => r.team);
  state.ui.sort = null;
  touch(l);
  recompute();
  $('#rankMsg').textContent = '';
  toast('List re-ranked with current formula', {
    label: 'Undo',
    fn: () => {
      l.order = prev;
      touch(l);
      renderList();
    },
  });
};

let draftAwards = null;

function renderAwardCats() {
  $('#awardCats').innerHTML = AWARD_CATS.map(
    (c) => `
    <div class="award-cat">
      <div class="award-cat-head"><strong>${AWARD_LABELS[c]}</strong>
        <label class="field inline"><span>Points</span><input type="number" step="1" data-pts="${c}" value="${esc(draftAwards.points[c])}" /></label></div>
      <textarea class="mono" rows="${c === 'tech' || c === 'culture' ? 5 : 2}" data-pat="${c}">${esc((draftAwards.patterns[c] || []).join('\n'))}</textarea>
    </div>`,
  ).join('');
}

function readAwardCats() {
  for (const c of AWARD_CATS) {
    draftAwards.points[c] = +$(`[data-pts=${c}]`).value || 0;
    draftAwards.patterns[c] = $(`[data-pat=${c}]`)
      .value.split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
  }
}

$('#awardsBtn').onclick = () => {
  draftAwards = {
    points: { ...DEFAULT_AWARDS.points, ...state.awards.points },
    patterns: { ...clone(DEFAULT_AWARDS.patterns), ...clone(state.awards.patterns || {}) },
  };
  renderAwardCats();
  $('#awardsDlg').showModal();
};

$('#resetRulesBtn').onclick = () => {
  draftAwards = clone(DEFAULT_AWARDS);
  renderAwardCats();
};

$('#saveRulesBtn').onclick = () => {
  readAwardCats();
  state.awards = draftAwards;
  save(K.awards, state.awards);
  recompute();
  toast(hasTba(state.data) ? 'Awards formula saved' : 'Formula saved — load OPR & awards from TBA (Data) to use it');
};
