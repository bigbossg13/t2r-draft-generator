// "You're up soon" alerts: a sound, a browser notification and a message. Per browser, and only while
// the site is open in a tab.
import { ourTurns } from './snake.js?v=__BUILD__';
import { loadAllDrafts, ourTeamIn } from './all-drafts.js?v=__BUILD__';
import { $, toast } from './dom.js?v=__BUILD__';
import { isMoving, watchDrafts } from './draft.js?v=__BUILD__';
import { K, load, save, state } from './store.js?v=__BUILD__';

let audio = null;

// Browsers only allow sound after a click, so any click on the page wakes it up.
function wakeAudio() {
  if (!state.alerts.on) return;
  audio ||= new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state === 'suspended') audio.resume().catch(() => {});
}
document.addEventListener('pointerdown', wakeAudio);

function chime(urgent) {
  if (audio?.state !== 'running') return;
  const notes = urgent ? [660, 880, 660, 880] : [523, 659];
  notes.forEach((hz, i) => {
    const o = audio.createOscillator(),
      g = audio.createGain(),
      t = audio.currentTime + i * 0.2;
    o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.2);
  });
}

function notify(title, body, tag) {
  try {
    if (window.Notification?.permission === 'granted') {
      const n = new Notification(title, { body, tag });
      n.onclick = () => {
        window.focus();
        n.close();
      };
    }
  } catch {
    /* phones don't allow page notifications; the sound and message still show */
  }
}

// Once per turn and stage: "soon" when we're within the chosen number of picks, "now" on the clock.
export function checkAlerts() {
  if (!state.alerts.on) return;
  for (const [id, d] of Object.entries(state.slff)) {
    if (!isMoving(d) || Date.now() - d.at > 5 * 60e3) continue; // paused for the night, or old news
    const turn = ourTurns(d, ourTeamIn(+id))?.[0];
    if (!turn) continue;
    const away = turn - d.current.pick_number,
      stage = away === 0 ? 'now' : away <= state.alerts.away ? 'soon' : null;
    if (!stage) continue;
    const key = [id, turn, stage, d.current.deadline_utc.slice(0, 10)].join(':'),
      seen = load(K.alerted, []);
    if (seen.includes(key)) continue;
    save(K.alerted, [...seen, key].slice(-100));
    const name = d.name || `Draft ${id}`,
      title = stage === 'now' ? `You're on the clock: ${name}` : `${away} pick${away === 1 ? '' : 's'} away: ${name}`;
    chime(stage === 'now');
    notify(title, `Pick ${turn}${d.total ? ` of ${d.total}` : ''}`, `t2r-${id}`);
    toast(title, { label: 'OK', fn: () => {} });
  }
}

export function renderAlertSettings() {
  const { on, away } = state.alerts,
    p = window.Notification?.permission;
  $('#alertsOn').checked = on;
  $('#alertsAway').value = String(away);
  $('#alertsMsg').textContent = !on
    ? ''
    : p === 'granted'
      ? 'Sound and notifications are on. Keep this site open in a tab.'
      : p === 'denied'
        ? 'Notifications are blocked in this browser’s site settings. You’ll still get a sound and a message on the page.'
        : 'You’ll get a sound and a message on the page. Keep this site open in a tab.';
}

$('#alertsOn').onchange = async (e) => {
  state.alerts.on = e.target.checked;
  save(K.alerts, state.alerts);
  renderAlertSettings();
  if (state.alerts.on) {
    wakeAudio();
    chime(false);
    loadAllDrafts();
    try {
      if (window.Notification?.permission === 'default') await Notification.requestPermission();
    } catch {
      /* not supported */
    }
    renderAlertSettings();
    checkAlerts();
  } else watchDrafts();
};

$('#alertsAway').onchange = (e) => {
  state.alerts.away = +e.target.value;
  save(K.alerts, state.alerts);
  checkAlerts();
};
