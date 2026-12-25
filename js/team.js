// Shared team board on Firebase Realtime Database.
//
// Access model: there are no accounts. A board lives at /boards/<sha256(passcode)>,
// and the security rules (firebase/database.rules.json) deny reading /boards itself,
// so only people who know the passcode can find, read or write a board.
//
// Each list is stored as one JSON blob with a revision id. Saves go through a
// transaction; if someone else saved in between, the two edits are merged field by
// field (picks per team), so two people marking picks at once never lose one.

const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyAiAEcaVqqTmO_sY7snPaVVe-kld0zbgKI',
  authDomain: 't2r-drafts.firebaseapp.com',
  databaseURL: 'https://t2r-drafts-default-rtdb.firebaseio.com',
  projectId: 't2r-drafts',
  storageBucket: 't2r-drafts.firebasestorage.app',
  messagingSenderId: '650125856543',
  appId: '1:650125856543:web:8ca0c553dbf02b6df3ea2a',
};

let fb = null;
async function sdk() {
  if (fb) return fb;
  const [{ initializeApp }, d] = await Promise.all([
    import(`${SDK}firebase-app.js`),
    import(`${SDK}firebase-database.js`),
  ]);
  const db = d.getDatabase(initializeApp(FIREBASE_CONFIG));
  // Local testing only: ?fbemu=<port> talks to the Firebase emulator.
  const emu = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).get('fbemu');
  if (emu) d.connectDatabaseEmulator(db, '127.0.0.1', +emu);
  fb = { db, d };
  return fb;
}

export async function hashPasscode(pass) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`t2r-drafts:${pass.trim()}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const friendly = (e) =>
  /permission/i.test(e?.message || e?.code || '')
    ? new Error('The team database refused access. Its security rules may not be published yet.')
    : e;

export async function boardExists(key) {
  const { db, d } = await sdk();
  try {
    return (await d.get(d.ref(db, `boards/${key}/meta/createdAt`))).exists();
  } catch (e) {
    throw friendly(e);
  }
}
export async function createBoard(key) {
  const { db, d } = await sdk();
  try {
    await d.set(d.ref(db, `boards/${key}/meta`), { createdAt: Date.now(), v: 1 });
  } catch (e) {
    throw friendly(e);
  }
}

/* ---------- merging ---------- */
const FIELDS = [
  'id',
  'name',
  'createdAt',
  'updatedAt',
  'order',
  'picks',
  'pickLog',
  'doubleMode',
  'notes',
  'pool',
  'slff',
  'archived',
];
export function strip(l) {
  const o = {};
  for (const f of FIELDS) if (l[f] !== undefined) o[f] = l[f];
  return JSON.parse(JSON.stringify({ picks: {}, pickLog: [], order: [], ...o }));
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// Three-way merge: what I changed since `base` wins, everything else comes from `theirs`.
function merge(base, mine, theirs) {
  const out = JSON.parse(JSON.stringify(theirs));
  for (const f of ['name', 'notes', 'doubleMode', 'pool', 'slff', 'archived'])
    if (!same(mine[f], base[f])) out[f] = mine[f];
  if (!same(mine.order, base.order)) {
    // Keep my ordering, but keep teams they added and drop teams they removed.
    const had = new Set(base.order),
      theirsSet = new Set(theirs.order);
    out.order = mine.order.filter((t) => theirsSet.has(t) || !had.has(t));
    const s = new Set(out.order);
    for (const t of theirs.order) if (!s.has(t) && !had.has(t)) out.order.push(t);
  }
  const keys = new Set([base.picks, mine.picks, theirs.picks].flatMap((p) => Object.keys(p || {})));
  out.picks = {};
  for (const k of keys) {
    const v = (mine.picks?.[k] || 0) !== (base.picks?.[k] || 0) ? mine.picks?.[k] : theirs.picks?.[k];
    if (v) out.picks[k] = v;
  }
  // Pick log: theirs, minus what I undid, plus what I picked.
  const count = (arr) => arr.reduce((m, t) => m.set(t, (m.get(t) || 0) + 1), new Map());
  const b = count(base.pickLog || []),
    m = count(mine.pickLog || []);
  let log = [...(theirs.pickLog || [])];
  for (const [t, n] of b)
    for (let i = m.get(t) || 0; i < n; i++) {
      const j = log.lastIndexOf(t);
      if (j >= 0) log.splice(j, 1);
    }
  for (const [t, n] of m) for (let i = b.get(t) || 0; i < n; i++) log.push(t);
  const seen = new Map();
  out.pickLog = log.filter((t) => {
    const c = (seen.get(t) || 0) + 1;
    seen.set(t, c);
    return c <= (out.picks[t] || 0);
  });
  out.updatedAt = [mine.updatedAt, theirs.updatedAt].sort().pop();
  return out;
}

const KEEP_VERSIONS = 30; // per list

/* ---------- live sync ---------- */
// h: { getList(id), onList(id, list|null, meta), onNote(team, text|null), onPresence(names), onSlffKey(key), onTags({team: tag}), onStatus(online), onReady() }
export async function startSync(key, me, h) {
  const { db, d } = await sdk();
  const root = `boards/${key}`;
  const R = (p) => d.ref(db, `${root}/${p}`);
  const bases = new Map(); // id -> { rev, obj } last state known to match the server
  const inflight = new Map(); // id -> rev being written
  const timers = new Map(),
    dirty = new Set(),
    busy = new Set();
  const offs = [];
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const cid = rid();
  // The app mutates lists in place, so it must never hold the objects kept as merge bases.
  const give = (id, list, meta, metaOnly) => h.onList(id, list && JSON.parse(JSON.stringify(list)), meta, metaOnly);

  function onRemote(snap) {
    const id = snap.key,
      val = snap.val();
    if (!val?.json) return;
    let theirs;
    try {
      theirs = JSON.parse(val.json);
    } catch {
      return;
    }
    const meta = { by: val.by || '', at: val.at || 0 };
    const base = bases.get(id);
    if (val.rev === base?.rev || val.rev === inflight.get(id)) {
      bases.set(id, { rev: val.rev, obj: theirs });
      give(id, null, meta, true);
      return;
    }
    const local = h.getList(id);
    const pending = local && base && !same(strip(local), base.obj);
    bases.set(id, { rev: val.rev, obj: theirs });
    if (pending) {
      give(id, merge(base.obj, strip(local), theirs), meta);
      schedule(id);
    } else give(id, theirs, meta);
  }
  offs.push(d.onChildAdded(R('lists'), onRemote), d.onChildChanged(R('lists'), onRemote));
  offs.push(
    d.onChildRemoved(R('lists'), (s) => {
      bases.delete(s.key);
      give(s.key, null, null);
    }),
  );
  const noteCb = (s) => h.onNote(s.key, s.val());
  offs.push(
    d.onChildAdded(R('notes'), noteCb),
    d.onChildChanged(R('notes'), noteCb),
    d.onChildRemoved(R('notes'), (s) => h.onNote(s.key, null)),
  );

  // presence
  const pres = R(`presence/${cid}`);
  let name = me.name || 'Someone',
    online = false;
  offs.push(
    d.onValue(d.ref(db, '.info/connected'), (s) => {
      online = !!s.val();
      h.onStatus(online);
      if (online) {
        d.onDisconnect(pres).remove();
        d.set(pres, { name, at: d.serverTimestamp() }).catch(() => {});
      }
    }),
  );
  offs.push(
    d.onValue(R('presence'), (s) => h.onPresence(Object.values(s.val() || {}).map((p) => p.name || 'Someone'))),
  );
  // shared SLFF API key, so teammates get live picks without their own key
  offs.push(
    d.onValue(
      R('meta/slffKey'),
      (s) => h.onSlffKey?.(typeof s.val() === 'string' ? s.val() : ''),
      () => h.onSlffKey?.(''),
    ),
  );

  offs.push(
    d.onValue(
      R('meta/tags'),
      (s) => h.onTags?.(s.val() || {}),
      () => {},
    ),
  );

  // Shared SLFF checks: the whole team uses one API key (20 requests a minute), so whoever claims a
  // draft first fetches it and everyone else gets the result from here. Times are server time.
  let skew = 0;
  offs.push(
    d.onValue(d.ref(db, '.info/serverTimeOffset'), (s) => {
      skew = s.val() || 0;
    }),
  );
  const live = new Map(); // draftId -> stop following

  let ready = false;
  try {
    await Promise.all([d.get(R('lists')), d.get(R('notes')), d.get(R('meta/tags'))]);
  } catch (e) {
    offs.forEach((f) => f());
    throw friendly(e);
  }
  ready = true;
  h.onReady();

  function schedule(id, ms = 250) {
    clearTimeout(timers.get(id));
    timers.set(
      id,
      setTimeout(() => push(id), ms),
    );
  }
  async function push(id) {
    timers.delete(id);
    if (busy.has(id)) {
      dirty.add(id);
      return;
    }
    const local = h.getList(id);
    if (!local) return;
    busy.add(id);
    const mine = strip(local),
      base = bases.get(id),
      rev = rid();
    inflight.set(id, rev);
    let result = mine,
      gone = false,
      before = null;
    try {
      const res = await d.runTransaction(
        R(`lists/${id}`),
        (cur) => {
          if (!cur && base) {
            gone = true;
            return;
          } // deleted by someone else
          gone = false;
          before = cur;
          result = cur && base && cur.rev !== base.rev ? merge(base.obj, mine, JSON.parse(cur.json)) : mine;
          return { json: JSON.stringify(result), rev, by: name, at: Date.now() };
        },
        { applyLocally: false },
      );
      if (res.committed) {
        bases.set(id, { rev, obj: result });
        keepVersion(id, before);
        const now = h.getList(id);
        if (now && !same(strip(now), mine)) {
          give(id, merge(mine, strip(now), result), { by: name, at: Date.now() });
          dirty.add(id);
        } else if (!same(result, mine)) give(id, result, { by: name, at: Date.now() });
      } else if (gone) give(id, null, null);
    } catch (e) {
      console.warn('team save failed', e);
      h.onStatus(false, friendly(e).message);
      dirty.add(id);
    } finally {
      inflight.delete(id);
      busy.delete(id);
      if (dirty.delete(id)) schedule(id, 400);
    }
  }

  // Before a save replaces a list, keep what was there: always when someone else saved it, and at most
  // every two minutes for a run of our own edits.
  const lastKept = new Map();
  let kept = 0;
  async function keepVersion(id, was) {
    if (!was?.json || (was.by === name && Date.now() - (lastKept.get(id) || 0) < 120e3)) return;
    lastKept.set(id, Date.now());
    const at = +was.at || Date.now();
    try {
      await d.set(R(`meta/history/${id}/${String(at).padStart(14, '0')}-${was.rev}`), {
        json: was.json,
        by: was.by || '',
        at,
      });
      if (++kept % 10 === 0) {
        const keys = [];
        (await d.get(d.query(R(`meta/history/${id}`), d.orderByKey()))).forEach((c) => {
          keys.push(c.key);
        });
        for (const k of keys.slice(0, -KEEP_VERSIONS)) d.remove(R(`meta/history/${id}/${k}`)).catch(() => {});
      }
    } catch (e) {
      console.warn('version not kept', e);
    }
  }

  const noteTimers = new Map();
  return {
    pushList: (id) => schedule(id),
    async removeList(id) {
      clearTimeout(timers.get(id));
      bases.delete(id);
      await d.remove(R(`lists/${id}`));
      d.remove(R(`meta/history/${id}`)).catch(() => {});
    },
    setNote(team, text) {
      clearTimeout(noteTimers.get(team));
      noteTimers.set(
        team,
        setTimeout(
          () =>
            d.set(R(`notes/${team}`), text && text.trim() ? text.slice(0, 9000) : null).catch((e) => console.warn(e)),
          400,
        ),
      );
    },
    setTag: (team, tag) =>
      d.set(R(`meta/tags/${team}`), tag).catch((e) => {
        throw friendly(e);
      }),
    // Earlier versions of a list, newest first: [{ by, at, list }].
    async versions(id) {
      const s = await d.get(d.query(R(`meta/history/${id}`), d.orderByKey(), d.limitToLast(KEEP_VERSIONS)));
      const out = [];
      s.forEach((c) => {
        try {
          const v = c.val();
          out.unshift({ by: String(v.by || 'Someone'), at: +v.at || 0, list: strip(JSON.parse(v.json)) });
        } catch {
          /* skip an unreadable version */
        }
      });
      return out;
    },
    setSlffKey: (k) =>
      d.set(R('meta/slffKey'), (k || '').trim().slice(0, 200) || null).catch((e) => {
        throw friendly(e);
      }),
    // Follow the team's latest result for these drafts; cb gets (id, { ...draft state, at } in this browser's clock).
    watchSlff(ids, cb) {
      for (const [id, off] of live)
        if (!ids.includes(id)) {
          off();
          live.delete(id);
        }
      for (const id of ids) {
        if (live.has(id)) continue;
        live.set(id, () => {}); // a cached value can call back before onValue returns
        const off = d.onValue(
          R(`meta/slffLive/${id}`),
          (s) => {
            try {
              const v = JSON.parse(s.val());
              if (v) cb(id, { ...v, at: v.at - skew });
            } catch {
              /* ignore bad data */
            }
          },
          () => {},
        );
        if (live.has(id)) live.set(id, off);
        else off();
      }
    },
    // True if nobody on the team has checked this draft in the last `gap` ms: the caller should fetch it.
    async claimSlff(id, gap) {
      const res = await d.runTransaction(
        R(`meta/slffPoll/${id}`),
        (last) => {
          const now = Date.now() + skew;
          return typeof last === 'number' && now - last < gap ? undefined : now;
        },
        { applyLocally: false },
      );
      return res.committed;
    },
    // The season's list of drafts, so teammates don't each ask SLFF for it. Good for an hour.
    async sharedDrafts() {
      const v = JSON.parse((await d.get(R('meta/slffLive/list'))).val() || 'null');
      return Array.isArray(v?.drafts) && Date.now() + skew - v.at < 3600e3 ? v.drafts : null;
    },
    shareDrafts: (drafts) =>
      d.set(R('meta/slffLive/list'), JSON.stringify({ at: Date.now() + skew, drafts })).catch((e) => console.warn(e)),
    releaseSlff: (id) => d.remove(R(`meta/slffPoll/${id}`)).catch(() => {}),
    shareSlff: (id, v) =>
      d.set(R(`meta/slffLive/${id}`), JSON.stringify({ ...v, at: v.at + skew })).catch((e) => console.warn(e)),
    setName(n) {
      name = n || 'Someone';
      if (online) d.set(pres, { name, at: d.serverTimestamp() }).catch(() => {});
    },
    hasPending: () => timers.size > 0 || busy.size > 0,
    get ready() {
      return ready;
    },
    stop() {
      offs.forEach((f) => f());
      live.forEach((off) => off());
      timers.forEach(clearTimeout);
      d.remove(pres).catch(() => {});
    },
  };
}
