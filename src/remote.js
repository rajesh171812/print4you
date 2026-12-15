// The real backend (Google Sheets + Drive through an Apps Script web app).
// It offers the same window.P4Y interface as the demo store, so the screens do not
// need to know which one they are talking to. Data is fetched on sign-in, then checked
// every few seconds while the app is open, and right after every change.
import { banner, toast } from './toast.js';
import { askAfterPickup } from './feedback.js';

const API = import.meta.env.VITE_P4Y_API || '';
export const REMOTE = !!API;

const SKEY = 'p4y-session-v1';
const POLL_MS = 8000;
const MAX_BYTES = 20 * 1024 * 1024;

async function call(action, body) {
  const res = await fetch(API, {
    method: 'POST',
    // text/plain keeps this a "simple" request, which Apps Script web apps accept from other sites.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ action, session: readSession() }, body || {})),
    redirect: 'follow'
  });
  let data;
  try { data = await res.json(); } catch (e) { const err = new Error('The Print4you server did not answer. Check your connection and try again.'); err.code = 'network'; throw err; }
  if (!data.ok) { const err = new Error(data.message || 'Something went wrong.'); err.code = data.error; throw err; }
  return data;
}

// Each tab keeps the account it signed in with (sessionStorage), so signing in as someone
// else in another tab can't switch this one, e.g. from the station to a test customer.
// localStorage only remembers the latest sign-in, so a new tab or a reopened browser starts
// signed in as before.
function readSession() {
  try {
    let s = sessionStorage.getItem(SKEY);
    if (s === null) {
      s = localStorage.getItem(SKEY) || '';
      if (s) sessionStorage.setItem(SKEY, s);
    }
    return s || '';
  } catch (e) { return ''; }
}
function writeSession(s) {
  try {
    if (s) {
      sessionStorage.setItem(SKEY, s);
      localStorage.setItem(SKEY, s);
    } else {
      const mine = sessionStorage.getItem(SKEY);
      sessionStorage.setItem(SKEY, ''); // signed out here; don't pick up another tab's sign-in by itself
      if (!mine || localStorage.getItem(SKEY) === mine) localStorage.removeItem(SKEY);
    }
  } catch (e) {}
}

// ---- dates as the screens show them ------------------------------------------
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const clock = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const day = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
function stamp(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return sameDay(d, new Date()) ? clock(d) : day(d) + ', ' + clock(d);
}
function dayWord(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return sameDay(d, new Date()) ? 'today' : day(d);
}

function shape(r) {
  const o = Object.assign({}, r);
  o.times = [stamp(r.placedAt), stamp(r.printingAt), stamp(r.readyAt), stamp(r.collectedAt)];
  o.seq = Date.parse(r.placedAt) || 0;
  o.stSub = 'Pay when you collect';
  if (r.stage === 'placed') o.eta = 'In queue';
  if (r.stage === 'printing') o.eta = 'Printing';
  if (r.stage === 'ready' && r.readyAt) o.hold = 'Held until ' + day(new Date(Date.parse(r.readyAt) + 48 * 3600000));
  if (r.stage === 'collected') o.when = 'Collected ' + dayWord(r.collectedAt);
  if (r.stage === 'cancelled') o.when = 'Cancelled ' + dayWord(r.cancelledAt);
  return o;
}

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).replace(/^data:[^,]*,/, ''));
    fr.onerror = () => reject(new Error('Could not read the file.'));
    fr.readAsDataURL(file);
  });
}

// Which side (customer or station) is on screen, from the route.
function screenSide() {
  const m = (window.location.hash || '').match(/#\/s\/([A-Za-z0-9_]+)/);
  if (!m) return null;
  return /^Owner/.test(m[1]) ? 'station' : 'customer';
}

export function createRemoteStore(base) {
  let auth = readSession() ? 'checking' : 'signedOut'; // checking | offline | signedOut | signedIn
  let authError = '';
  let me = null;
  let station = { key: 'home', name: 'Home Station' };
  let orders = {};
  let events = [];
  let focusId = null;
  let lastId = null;
  let pendingFile = null;
  let timer = null;
  let syncing = false;
  let busy = 0; // changes in flight: a poll answer must not undo an optimistic change
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => { try { fn(); } catch (e) {} });

  function apply(data, first) {
    if (data.me) me = data.me;
    if (data.station) station = data.station;
    const next = {};
    (data.orders || []).forEach((r) => { next[r.id] = shape(r); });
    // A customer's order that has just been collected: ask once how it went.
    if (!first && me && me.role !== 'station' && screenSide() === 'customer') {
      Object.keys(next).forEach((k) => { if (next[k].stage === 'collected' && orders[k] && orders[k].stage !== 'collected') askAfterPickup(next[k]); });
    }
    // Keep an order that is still being uploaded on screen.
    Object.keys(orders).forEach((k) => { if (orders[k].pending) next[k] = orders[k]; });
    orders = next;
    const known = new Set(events.map((e) => e.id));
    events = (data.events || []).map((e) => Object.assign({}, e, { time: stamp(e.at) }));
    if (!first) {
      const side = screenSide();
      const fresh = events.filter((e) => !known.has(e.id) && e.side === side && e.unread);
      if (fresh.length) {
        const n = fresh[0];
        banner(n, () => { if (n.oid) api.focus(n.oid); api.markRead(n.id); window.location.hash = '#/s/' + String(n.href).replace('.dc.html', ''); });
      }
    }
    emit();
  }

  function handle(err) {
    if (err.code === 'auth' || err.code === 'deactivated') {
      writeSession('');
      auth = 'signedOut';
      authError = err.code === 'deactivated' ? err.message : '';
      stopPolling();
      emit();
      return;
    }
    toast(err.message || 'Something went wrong.');
  }

  async function sync(first) {
    if (syncing || busy || !readSession()) return;
    syncing = true;
    try {
      const data = await call('sync');
      if (busy) return; // a change started meanwhile; its own answer is newer
      const was = auth;
      auth = 'signedIn';
      apply(data, first || was !== 'signedIn');
      startPolling();
    } catch (err) {
      if (err.code === 'auth' || err.code === 'deactivated') handle(err);
      else if (auth === 'checking') { auth = 'offline'; authError = err.message; emit(); }
      // A failed background check is retried on the next tick without bothering anyone.
    } finally {
      syncing = false;
    }
  }

  async function change(action, body) {
    busy += 1;
    try {
      const data = await call(action, body);
      busy -= 1;
      apply(data);
      return data;
    } catch (err) {
      busy -= 1;
      handle(err);
      sync();
      return null;
    }
  }

  function startPolling() {
    if (timer) return;
    timer = setInterval(() => { if (document.visibilityState === 'visible') sync(); }, POLL_MS);
  }
  function stopPolling() { clearInterval(timer); timer = null; }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && auth === 'signedIn') sync(); });
  }

  const api = {
    remote: true,
    orders: () => orders,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    // ---- sign-in ----
    authState: () => auth,
    authError: () => authError,
    me: () => me,
    // One-time welcome after a tester's first sign-in, remembered per account on this device.
    welcomed() { try { return !me || localStorage.getItem('p4y-welcomed-' + me.username) === '1'; } catch (e) { return true; } },
    markWelcomed() { try { if (me) localStorage.setItem('p4y-welcomed-' + me.username, '1'); } catch (e) {} emit(); },
    // Tester feedback (rating + two questions); the backend names the signed-in tester.
    sendFeedback: (d) => call('feedback', d),
    async signIn(username, password) {
      auth = 'checking'; authError = ''; emit();
      try {
        const data = await call('login', { username, password, device: 'app' });
        writeSession(data.session);
        auth = 'signedIn';
        apply(data, true);
        startPolling();
      } catch (err) {
        auth = 'signedOut';
        authError = err.message;
        emit();
      }
    },
    signOut() {
      const s = readSession();
      if (s) call('logout').catch(() => {});
      writeSession('');
      stopPolling();
      auth = 'signedOut'; me = null; orders = {}; events = []; lastId = null; focusId = null;
      emit();
    },
    start() { if (auth === 'checking' || auth === 'offline') { auth = 'checking'; emit(); sync(true); } },

    // ---- orders ----
    stations: () => [{ name: station.name, dist: station.open ? 'Open now' : 'Closed right now', hours: station.open ? 'Pay when you collect' : 'Orders wait in the queue', meta: 'Color · Front & back' }],
    stationInfo: () => station,
    limits: () => station.limits || { pages: 2, copies: 2 },
    setOpen(open) { station = Object.assign({}, station, { open: open && station.helper !== false, closedBy: open ? (station.helper === false ? 'mac' : '') : 'owner' }); emit(); change('setOpen', { open }); },
    retryPrint(id) {
      const o = orders[id];
      if (!o) return;
      orders = Object.assign({}, orders, { [id]: Object.assign({}, o, { printJob: 'waiting', printNote: '' }) });
      emit();
      change('retryPrint', { id });
    },
    maxBytes: MAX_BYTES,
    setFile(file) { pendingFile = file || null; },
    file: () => pendingFile,
    place(o) {
      if (!pendingFile) { toast('Please add a file first.'); return null; }
      const file = pendingFile;
      const tmp = 'tmp' + Date.now().toString(36);
      const now = new Date().toISOString();
      orders = Object.assign({}, orders, { [tmp]: shape(Object.assign({
        id: tmp, num: 'Sending…', code: '····', name: me ? me.name : 'You', stage: 'placed', paid: false, st: 'home',
        stName: station.name, placedAt: now, copies: 1 }, o, { file: file.name })) });
      orders[tmp].pending = true;
      lastId = tmp;
      emit();
      busy += 1;
      readAsBase64(file)
        .then((data) => call('place', {
          order: { total: o.total, pages: o.pages, from: o.from, to: o.to, count: o.count, color: o.color, duplex: o.duplex, copies: o.copies, paper: o.paper, scale: o.scale, orient: o.orient },
          file: { name: file.name, mime: file.type, data }
        }))
        .then((data) => {
          busy -= 1;
          const rest = Object.assign({}, orders); delete rest[tmp]; orders = rest;
          pendingFile = null;
          lastId = data.placed;
          apply(data);
        })
        .catch((err) => {
          busy -= 1;
          const rest = Object.assign({}, orders); delete rest[tmp]; orders = rest;
          lastId = null;
          emit();
          handle(err);
          window.location.hash = '#/s/LuxCheckout';
        });
      return orders[tmp];
    },
    setStage(id, stage) {
      const o = orders[id];
      if (!o || o.pending) return;
      const when = { printing: 'printingAt', ready: 'readyAt', collected: 'collectedAt', cancelled: 'cancelledAt' }[stage];
      const raw = Object.assign({}, o, { stage });
      if (when) raw[when] = new Date().toISOString();
      if (stage === 'collected') raw.paid = true;
      if (stage === 'printing') { raw.printJob = 'waiting'; raw.printNote = ''; }
      orders = Object.assign({}, orders, { [id]: shape(raw) });
      emit();
      change('setStage', { id, stage });
    },
    count: base.count,
    price: base.price,
    money: base.money,
    station: (o) => o.stName || station.name,
    label: base.label,
    focus(id) { focusId = id; },
    focused() { return focusId && orders[focusId] ? focusId : null; },
    last() { return lastId && orders[lastId] ? orders[lastId] : null; },
    fileUrl: (id) => (orders[id] && orders[id].fileUrl) || '',
    // The order's file for the preview (station: any order; customer: their own), as a Blob.
    fetchFile(id) {
      return call('orderFile', { id }).then((d) => {
        const bin = atob(d.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: d.mime || '' });
      });
    },

    // ---- notifications ----
    events: (side) => events.filter((e) => e.side === side),
    unread: (side) => events.filter((e) => e.side === side && e.unread).length,
    markRead(id) { events = events.map((e) => e.id === id ? Object.assign({}, e, { unread: false }) : e); emit(); change('markRead', { id }); },
    markAll(side) { events = events.map((e) => e.side === side ? Object.assign({}, e, { unread: false }) : e); emit(); change('markRead', { side }); },

    // Real accounts have no demo data, so screens use their first-time look when lists are empty.
    reset() {},
    isFresh: () => true,
    fresh() {},
    theme: base.theme,
    setTheme: base.setTheme
  };
  return api;
}
