// Copy for Discord, CSV download, backup and import.
import { YEARS } from './api.js?v=__BUILD__';
import { REGION_YEAR } from './regions.js?v=__BUILD__';
import { $, copyText, download, toast, uid } from './dom.js?v=__BUILD__';
import { recompute } from './list-view.js?v=__BUILD__';
import { persistLists } from './lists.js?v=__BUILD__';
import { isGone, pickCount } from './picks.js?v=__BUILD__';
import { regionCount, teamRegionEvents } from './pools.js?v=__BUILD__';
import { TAGS, isAvoid, setTag } from './tags.js?v=__BUILD__';
import { K, activeList, save, saveUi, state } from './store.js?v=__BUILD__';

export function syncCopyOpts() {
  $('#copySep').value = state.ui.copySep;
  $('#copyLimit').value = state.ui.copyLimit;
  $('#copyNumbered').checked = state.ui.copyNumbered;
}

$('#copyOptsBtn').onclick = (e) => {
  e.stopPropagation();
  $('#copyOpts').classList.toggle('hidden');
};

document.addEventListener('click', (e) => {
  if (!e.target.closest('.split')) $('#copyOpts').classList.add('hidden');
});

$('#copySep').onchange = (e) => {
  state.ui.copySep = e.target.value;
  saveUi();
};

$('#copyLimit').oninput = (e) => {
  state.ui.copyLimit = e.target.value;
  saveUi();
};

$('#copyNumbered').onchange = (e) => {
  state.ui.copyNumbered = e.target.checked;
  saveUi();
};

$('#copyBtn').onclick = async () => {
  const l = activeList();
  if (!l) return;
  // SLFF autodrafts from a submitted list, so teams tagged Avoid never go on it.
  const left = l.order.filter((t) => !isGone(l, t));
  let teams = left.filter((t) => !isAvoid(t));
  const avoided = left.length - teams.length;
  const n = parseInt(state.ui.copyLimit, 10);
  if (n > 0) teams = teams.slice(0, n);
  const sep = { newline: '\n', comma: ', ', space: ' ' }[state.ui.copySep] || '\n';
  const text =
    state.ui.copyNumbered && state.ui.copySep === 'newline'
      ? teams.map((t, i) => `${i + 1}. ${t}`).join('\n')
      : teams.join(sep);
  await copyText(text);
  toast(`Copied ${teams.length} team numbers${avoided ? `, without ${avoided} tagged Avoid` : ''}`);
};

$('#exportAllBtn').onclick = () => {
  download(
    `t2r-picklists-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(
      {
        version: 1,
        lists: state.lists,
        teamNotes: state.notes,
        tags: state.tags,
        scoring: state.scoring,
        awards: state.awards,
      },
      null,
      2,
    ),
    'application/json',
  );
};

$('#importBtn').onclick = () => $('#importFile').click();

$('#importFile').onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    // On the team board, imports go to the board; lists already there are left alone.
    const lists = Object.values(j.lists || {}).filter((l) => l?.order && !state.lists[l.id]?.team);
    if (
      state.team &&
      lists.length &&
      !confirm(`Add ${lists.length} imported list${lists.length === 1 ? '' : 's'} to the team board for everyone?`)
    ) {
      e.target.value = '';
      return;
    }
    const n = lists.length;
    for (const l of lists) {
      const id = l.id || uid();
      delete l.team;
      state.lists[id] = { ...l, id };
      if (state.team) {
        Object.assign(state.lists[id], { team: true, unsent: true });
        state.teamCtl?.pushList(id);
      }
    }
    Object.assign(state.notes, j.teamNotes || {});
    save(K.notes, state.notes);
    for (const [t, tag] of Object.entries(j.tags || {})) if (+t && !state.tags[t]) setTag(+t, tag);
    persistLists();
    recompute();
    toast(`Imported ${n} lists`);
  } catch (err) {
    toast('Import failed: ' + err.message);
  }
  e.target.value = '';
};

$('#exportCsvBtn').onclick = () => {
  const l = activeList();
  if (!l) return;
  const head = [
    'rank',
    'team',
    'name',
    'desirability',
    'shooter_epa',
    'pick_place_epa',
    ...YEARS.map((y) => `norm_epa_${y}`),
    'impact_pts',
    'ei_pts',
    'tech_pts',
    'culture_pts',
    'award_pts_total',
    'award_pts_avg',
    'epa_slope_per_year',
    'epa_trend',
    'epa_delta',
    'opr_2026',
    `plays_${REGION_YEAR}`,
    `events_${REGION_YEAR}`,
    'picks',
    'tag',
    'notes',
  ];
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const f = (v, d = 2) => (v == null ? '' : Number(v).toFixed(d));
  const lines = l.order.map((t, i) => {
    const r = state.rows.get(t);
    return [
      i + 1,
      t,
      r?.name,
      f(r?.score),
      f(r?.shooterEpa, 1),
      f(r?.pnpEpa, 1),
      ...YEARS.map((y) => r?.years[y].norm ?? ''),
      r?.awardPts.impact,
      r?.awardPts.ei,
      r?.awardPts.tech,
      r?.awardPts.culture,
      r?.awardTotal,
      f(r?.awardAvg, 2),
      f(r?.trend, 2),
      r?.trendLabel,
      f(r?.trendDelta, 1),
      r?.years[2026].opr,
      l.pool?.type === 'region' ? regionCount(t, l.pool.value) : '',
      teamRegionEvents(t)
        .flatMap((e) => e.codes)
        .join(' '),
      pickCount(l, t),
      TAGS[state.tags[t]] || '',
      state.notes[t] || '',
    ]
      .map(q)
      .join(',');
  });
  download(`${l.name.replace(/[^\w-]+/g, '_')}.csv`, [head.join(','), ...lines].join('\n'), 'text/csv');
};
