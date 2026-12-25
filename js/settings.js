// Settings window and theme.
import { validateTbaKey } from './api.js?v=__BUILD__';
import { hasTba } from './scoring.js?v=__BUILD__';
import { fetchLeagues, setSlffKey } from './slff.js?v=__BUILD__';
import { renderAlertSettings } from './alerts.js?v=__BUILD__';
import { renderDataSummary } from './data.js?v=__BUILD__';
import { $, toast } from './dom.js?v=__BUILD__';
import { applySlffKey, slffKeyInUse } from './draft.js?v=__BUILD__';
import { K, save, state } from './store.js?v=__BUILD__';

export function applyTheme() {
  if (state.settings.theme) document.documentElement.dataset.theme = state.settings.theme;
  else delete document.documentElement.dataset.theme;
}

$('#themeBtn').onclick = () => {
  const cur = state.settings.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  state.settings.theme = cur === 'dark' ? 'light' : 'dark';
  save(K.settings, state.settings);
  applyTheme();
};

export function openSettings() {
  $('#tbaKey').value = state.settings.tbaKey || '';
  $('#slffKey').value = state.settings.slffKey || '';
  $('#keyMsg').textContent = '';
  $('#slffKeyMsg').textContent = '';
  renderSlffTeam();
  renderAlertSettings();
  $('#settingsDlg').showModal();
}

export function renderSlffTeam() {
  const on = !!state.teamCtl,
    has = !!state.teamSlffKey;
  $('#slffShareWrap').classList.toggle('hidden', !on);
  $('#slffShare').checked = on && !state.settings.slffKey;
  $('#slffTeamRow').classList.toggle('hidden', !on || !has);
  $('#slffTeamMsg').textContent = state.settings.slffKey
    ? 'The team board has a key too; this browser uses its own.'
    : "Using the team board's key ✓ Nothing to paste.";
  $('#slffKey').placeholder = on && has ? "Using the team board's key" : 'slff_…';
}

$('#slffTeamRemove').onclick = async () => {
  if (
    !state.teamCtl ||
    !confirm('Remove the SLFF key from the team board? Teammates without their own key will lose live picks.')
  )
    return;
  try {
    await state.teamCtl.setSlffKey('');
    toast('Removed the key from the team board');
  } catch (e) {
    toast(e.message);
  }
};

$('#settingsBtn').onclick = openSettings;

$('#testKeyBtn').onclick = async () => {
  $('#keyMsg').textContent = 'Testing…';
  try {
    await validateTbaKey($('#tbaKey').value.trim());
    $('#keyMsg').textContent = 'Key works ✓';
  } catch (e) {
    $('#keyMsg').textContent = e.message;
  }
};

$('#testSlffBtn').onclick = async () => {
  const k = $('#slffKey').value.trim();
  if (!k) {
    $('#slffKeyMsg').textContent = 'Paste a key first.';
    return;
  }
  $('#slffKeyMsg').textContent = 'Testing…';
  setSlffKey(k);
  try {
    await fetchLeagues();
    $('#slffKeyMsg').textContent = 'Key works ✓';
  } catch (e) {
    $('#slffKeyMsg').textContent = e.message;
  } finally {
    setSlffKey(slffKeyInUse || '');
  }
};

$('#saveKeyBtn').onclick = async () => {
  const typed = $('#slffKey').value.trim();
  const share = !!state.teamCtl && $('#slffShare').checked;
  const before = state.settings.slffKey || '';
  state.settings.tbaKey = $('#tbaKey').value.trim();
  let msg = state.settings.tbaKey ? 'TBA key saved' : 'TBA key cleared';
  if (share && typed) {
    try {
      await state.teamCtl.setSlffKey(typed);
      state.teamSlffKey = typed;
      state.settings.slffKey = '';
      msg = 'SLFF key shared with the team board: live picks are on for everyone';
    } catch (e) {
      state.settings.slffKey = typed;
      msg = `Couldn't share the key (${e.message}); saved in this browser instead`;
    }
  } else if (share && !typed && before) {
    state.settings.slffKey = '';
    msg = state.teamSlffKey ? "Using the team board's SLFF key" : 'SLFF key cleared';
  } else if (!share) {
    state.settings.slffKey = typed;
    if (typed !== before) msg = typed ? 'SLFF key saved in this browser: live picks are on' : 'SLFF key cleared';
  }
  save(K.settings, state.settings);
  applySlffKey();
  toast(msg);
  if (state.settings.tbaKey && !hasTba(state.data))
    setTimeout(() => {
      renderDataSummary();
      $('#dataDlg').showModal();
    }, 200);
};
