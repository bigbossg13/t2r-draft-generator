// Saved settings and the shared app state.
import { YEARS } from './api.js?v=__BUILD__';
import { DEFAULT_AWARDS, DEFAULT_SCORING } from './scoring.js?v=__BUILD__';

export const K = {
  data: 't2r.data.v1',
  settings: 't2r.settings',
  lists: 't2r.lists',
  active: 't2r.active',
  scoring: 't2r.scoring.v2',
  awards: 't2r.awards.v2',
  notes: 't2r.teamNotes',
  ui: 't2r.ui',
  team: 't2r.team',
  teamCache: 't2r.teamCache',
  slffDone: 't2r.slffDone',
  tags: 't2r.tags',
  alerts: 't2r.alerts',
  alerted: 't2r.alerted',
};

export const load = (k, fb) => {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : fb;
  } catch {
    return fb;
  }
};

export const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
    return true;
  } catch (e) {
    console.warn('save failed', k, e);
    return false;
  }
};

export const clone = (o) => JSON.parse(JSON.stringify(o));

// UI prefs persist, except the search box, tag filter and column sort, which are for this visit only.
export const saveUi = () => {
  const { search, sort, tag, ...rest } = state.ui;
  save(K.ui, rest);
};

export const state = {
  data: emptyData(),
  settings: { tbaKey: '', slffKey: '', theme: null, ...load(K.settings, {}) },
  scoring: mergeScoring(load(K.scoring, null)),
  awards: load(K.awards, null) || clone(DEFAULT_AWARDS),
  lists: { ...load(K.lists, {}), ...(load(K.team, null) ? load(K.teamCache, {}) : {}) },
  team: load(K.team, null), // { key, name } once joined
  teamCtl: null,
  teamOnline: false,
  teamPresence: [],
  teamSlffKey: '',
  slff: { ...load(K.slffDone, {}) }, // draftId -> draft state from slff.brennanbibic.com; finished drafts are saved and never re-checked
  activeId: load(K.active, null),
  notes: load(K.notes, {}),
  tags: load(K.tags, {}), // team -> must | sleeper | avoid
  alerts: { on: false, away: 3, ...load(K.alerts, {}) }, // "you're up soon" alerts, per browser
  ui: {
    hidePicked: false,
    metric: 'norm',
    shown: 250,
    copySep: 'newline',
    copyLimit: '',
    copyNumbered: false,
    ...load(K.ui, {}),
    search: '',
    sort: null,
    tag: '',
  }, // these are never restored
  rows: new Map(),
  busy: false,
};

export function emptyData() {
  const d = {
    info: {},
    epa: {},
    epaM13: {},
    opr: {},
    awards: {},
    districts: null,
    eventNames: {},
    points: {}, // season -> { team: [event points, plays, 'r' | 'd'] }, for the formula check
    meta: { epaAt: null, tbaAt: null, tbaYears: [], regionsAt: null, m13At: null },
  };
  for (const y of YEARS) {
    d.epa[y] = {};
    d.epaM13[y] = {};
    d.opr[y] = {};
    d.awards[y] = {};
  }
  return d;
}

function mergeScoring(s) {
  const m = { ...clone(DEFAULT_SCORING), ...(s || {}), weights: { ...DEFAULT_SCORING.weights, ...(s?.weights || {}) } };
  // Dec 18: the recent-seasons default went from 1.5x to 2x. Move browsers still on the old default; keep custom values.
  if (s && (s.defaultsV || 0) < 2 && s.recentWeight === 1.5) m.recentWeight = DEFAULT_SCORING.recentWeight;
  m.defaultsV = 2;
  return m;
}

// Which ratings drive scoring: Statbotics EPA (default) or Match 13 xP.
export const hasM13 = (d = state.data) => Object.keys(d.epaM13?.[2026] || {}).length > 0;

export const useM13 = () => state.scoring.epaSource === 'match13' && hasM13();

export const ratingData = () => (useM13() ? { ...state.data, epa: state.data.epaM13 } : state.data);

export const activeList = () => state.lists[state.activeId] || null;

// The most recently changed list, to open when the current one goes away.
export const newestListId = () =>
  Object.values(state.lists)
    .filter((l) => !l.archived)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0]?.id || null;
