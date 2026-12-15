// Shared order data for the prototype. The customer app and the station app
// read and change the same orders; it is kept in localStorage so a customer
// tab and a station tab stay in step. Screens reach it as window.P4Y and fall
// back to their own sample data when it is missing (as on the design canvas).
import { banner } from './toast.js';
import { REMOTE, createRemoteStore } from './remote.js';
import { openFeedback } from './feedback.js';

const KEY = 'p4y-orders-v2';
const EKEY = 'p4y-events-v1';
const MKEY = 'p4y-mode-v1';
const TKEY = 'p4y-theme-v2';

const SEED = {
  tix: { file: 'Event tickets.pdf', stage: 'ready', st: 'river', code: '3157', num: '#P4Y-2077', total: 1, from: 1, to: 1, color: true, duplex: false, copies: 2, times: ['10:12 am', '10:13 am', '10:15 am', ''], hold: 'Held until Dec 9', name: 'Sam', paid: true, seq: 1 },
  pass: { file: 'Boarding pass.pdf', stage: 'ready', st: 'home', code: '7740', num: '#P4Y-2079', total: 1, from: 1, to: 1, color: true, duplex: false, copies: 1, times: ['10:40 am', '10:41 am', '10:42 am', ''], hold: 'Held until Dec 9', name: 'Ana', paid: false, seq: 2 },
  resume: { file: 'Resume_2026.pdf', stage: 'printing', st: 'home', code: '4821', num: '#P4Y-2081', total: 12, from: 1, to: 8, color: true, duplex: true, copies: 2, times: ['11:42 am', '11:43 am', '', ''], eta: '~2 min', name: 'Maya', paid: false, seq: 3 },
  flyer: { file: 'Garden party flyer.png', stage: 'placed', st: 'river', code: '5208', num: '#P4Y-2082', total: 1, from: 1, to: 1, color: true, duplex: false, copies: 10, times: ['11:44 am', '', '', ''], name: 'Leo', paid: true, seq: 4 },
  thesis: { file: 'Thesis chapter 2.pdf', stage: 'placed', st: 'home', code: '6119', num: '#P4Y-2083', total: 24, from: 1, to: 24, color: false, duplex: true, copies: 1, times: ['11:46 am', '', '', ''], name: 'Priya', paid: false, seq: 5 },
  tax: { file: 'Tax form.pdf', stage: 'collected', st: 'home', code: '2290', num: '#P4Y-2064', total: 6, from: 1, to: 6, color: false, duplex: true, copies: 1, times: ['Dec 2, 3:58 pm', '3:59 pm', '4:01 pm', '4:10 pm'], when: 'Collected Dec 2', name: 'Chris', paid: true, seq: 0 },
  garage: { file: 'Garage sale sign.png', stage: 'collected', st: 'river', code: '1835', num: '#P4Y-2051', total: 1, from: 1, to: 1, color: true, duplex: false, copies: 5, times: ['Nov 28, 9:20 am', '9:21 am', '9:24 am', '11:02 am'], when: 'Collected Nov 28', name: 'Jo', paid: true, seq: -1 },
  notes: { file: 'Notes ch3.pdf', stage: 'cancelled', st: 'home', code: '1502', num: '#P4Y-2040', total: 15, from: 4, to: 15, color: false, duplex: false, copies: 1, times: ['Nov 20, 8:05 pm', '', '', ''], when: 'Cancelled Nov 20', name: 'Maya', paid: false, seq: -2 }
};

const clone = (o) => JSON.parse(JSON.stringify(o));
const LABEL = { placed: 'In queue', printing: 'Printing', ready: 'Ready for pickup', collected: 'Collected', cancelled: 'Cancelled' };

function load() {
  try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch (e) {}
  return clone(SEED);
}

let orders = load();
function loadEvents() { try { const raw = localStorage.getItem(EKEY); if (raw) return JSON.parse(raw); } catch (e) {} return []; }
let events = loadEvents();
let theme = (function () { try { return localStorage.getItem(TKEY) || 'navy'; } catch (e) { return 'navy'; } })();
let mode = (function () { try { return localStorage.getItem(MKEY) || 'demo'; } catch (e) { return 'demo'; } })();
let focusId = null;
let lastId = null;
const listeners = new Set();

function emit() { listeners.forEach((fn) => { try { fn(); } catch (e) {} }); }
function save() { try { localStorage.setItem(KEY, JSON.stringify(orders)); localStorage.setItem(EKEY, JSON.stringify(events)); localStorage.setItem(MKEY, mode); } catch (e) {} emit(); }
function note(side, n) {
  events = [Object.assign({ id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), side, time: now(), unread: true }, n)].concat(events).slice(0, 40);
}
function now() { return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase(); }

if (typeof window !== 'undefined' && !REMOTE) {
  window.addEventListener('storage', (e) => {
    if (e.key === EKEY) {
      const known = new Set(events.map((x) => x.id));
      events = loadEvents();
      // Show what the other app just did, as a notification banner for this side.
      const m = (window.location.hash || '').match(/#\/s\/([A-Za-z0-9_]+)/);
      const side = !m ? null : /^Owner/.test(m[1]) || /side=station/.test(m[1]) ? 'station' : 'customer';
      const fresh = events.filter((x) => !known.has(x.id) && x.side === side);
      if (fresh.length) {
        const n = fresh[0];
        banner(n, () => { if (n.oid) P4Y.focus(n.oid); P4Y.markRead(n.id); window.location.hash = '#/s/' + String(n.href).replace('.dc.html', ''); });
      }
      emit();
      return;
    }
    if (e.key === TKEY) { theme = e.newValue || 'navy'; emit(); return; }
    if (e.key === MKEY) { mode = e.newValue || 'demo'; emit(); return; }
    if (e.key !== KEY) return;
    orders = load();
    emit();
  });
}

const DEMO = {
  remote: false,
  orders: () => orders,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  place(o) {
    const seqs = Object.values(orders).map((x) => x.seq || 0);
    const id = 'n' + Date.now().toString(36);
    let code;
    do { code = String(1000 + Math.floor(Math.random() * 9000)); } while (Object.values(orders).some((x) => x.code === code));
    const n = (mode === 'fresh' ? 1001 : 2084) + Object.keys(orders).filter((k) => k[0] === 'n').length;
    orders = Object.assign({}, orders, { [id]: Object.assign({ stage: 'placed', name: 'Customer', paid: false, copies: 1, times: [now(), '', '', ''], num: '#P4Y-' + n, code, seq: Math.max(0, ...seqs) + 1 }, o) });
    lastId = id;
    const o2 = orders[id];
    const pc = P4Y.count(o2);
    const price = P4Y.money(P4Y.price(o2));
    note('station', { kind: o2.paid ? 'ok' : 'info', icon: 'plus', title: 'New order · ' + (o2.paid ? price + ' paid' : 'pay at pickup'), body: o2.name + ' · ' + o2.file + ' · ' + pc + (pc === 1 ? ' page ' : ' pages ') + (o2.color ? 'color' : 'B&W') + (o2.copies > 1 ? ' · ' + o2.copies + ' copies' : ''), cta: 'View in queue', href: 'OwnerQueue.dc.html', oid: id });
    note('customer', { kind: 'info', icon: 'receipt', title: 'Order placed · code ' + o2.code, body: o2.file + ' is in the queue at ' + P4Y.station(o2) + '.', href: 'LuxOrderPrinting.dc.html', oid: id });
    save();
    return orders[id];
  },
  setStage(id, stage, by) {
    const o = orders[id];
    if (!o) return;
    const times = o.times.slice();
    const i = { printing: 1, ready: 2, collected: 3 }[stage];
    if (i) times[i] = now();
    const extra = stage === 'collected' ? { paid: true, when: 'Collected today' } : stage === 'cancelled' ? { when: 'Cancelled today' } : {};
    if (stage === 'ready') extra.hold = 'Held for 48 hours';
    if (stage === 'printing') extra.eta = '~2 min';
    orders = Object.assign({}, orders, { [id]: Object.assign({}, o, { stage, times }, extra) });
    const st = P4Y.station(o), price = P4Y.money(P4Y.price(o));
    if (stage === 'printing') note('customer', { kind: 'info', icon: 'printer', title: 'Printing started', body: o.file + ' at ' + st + ' · about 2 minutes.', href: 'LuxOrderPrinting.dc.html', oid: id });
    if (stage === 'ready') note('customer', { kind: 'ok', icon: 'check', title: 'Ready for pickup · code ' + o.code, body: o.file + ' is waiting at ' + st + ' for 48 hours.', cta: 'Show code', href: 'LuxOrderReady.dc.html', oid: id });
    if (stage === 'collected') {
      note('customer', { kind: 'info', icon: 'receipt', title: 'Receipt · ' + price, body: o.file + ', collected at ' + st + '.', href: 'LuxOrderDone.dc.html', oid: id });
      note('station', { kind: 'info', icon: 'check', title: 'Delivered · ' + price + (o.paid ? ' paid online' : ' at pickup'), body: o.name + ' picked up ' + o.file + '.', href: 'OwnerQueue.dc.html', oid: id });
    }
    if (stage === 'cancelled') {
      if (by === 'customer') note('station', { kind: 'amber', icon: 'clock', title: 'Order cancelled by customer', body: o.name + ' cancelled ' + o.file + ' · code ' + o.code + '.', href: 'OwnerQueue.dc.html', oid: id });
      else note('customer', { kind: 'warn', icon: 'warn', title: 'Order cancelled by the station', body: o.file + ' at ' + st + ' won’t be printed. You weren’t charged.', href: 'LuxOrders.dc.html', oid: id });
    }
    save();
  },
  count: (o) => o.count != null ? o.count : (o.to - o.from + 1),
  price(o) { const sides = P4Y.count(o) * o.copies; return sides * (o.color ? 0.40 : 0.10) + 0.25; },
  money: (n) => '$' + n.toFixed(2),
  station(o) { return o.stName || { home: 'Home Station', river: 'Riverside Studio', oak: 'Oak Avenue', campus: 'Campus Station' }[o.st] || 'Home Station'; },
  label: (stage) => LABEL[stage],
  focus(id) { focusId = id; },
  focused() { return focusId && orders[focusId] ? focusId : null; },
  last() { return lastId && orders[lastId] ? orders[lastId] : null; },
  events: (side) => events.filter((e) => e.side === side),
  unread: (side) => events.filter((e) => e.side === side && e.unread).length,
  markRead(id) { events = events.map((e) => e.id === id ? Object.assign({}, e, { unread: false }) : e); save(); },
  markAll(side) { events = events.map((e) => e.side === side ? Object.assign({}, e, { unread: false }) : e); save(); },
  reset() { orders = clone(SEED); events = []; focusId = null; lastId = null; mode = 'demo'; save(); },
  // Customer colour theme, chosen in Settings and used on every customer screen.
  theme: () => theme,
  setTheme(k) { theme = k; try { localStorage.setItem(TKEY, k); } catch (e) {} emit(); },
  // First-time accounts: no orders, drafts or notifications on either side.
  isFresh: () => mode === 'fresh',
  fresh() { orders = {}; events = []; focusId = null; lastId = null; mode = 'fresh'; save(); }
};

// With VITE_P4Y_API set, the app talks to the real backend;
// without them it stays the self-contained demo.
const P4Y = REMOTE ? createRemoteStore(DEMO) : DEMO;
P4Y.openFeedback = openFeedback; // the feedback sheet, from any screen
if (typeof window !== 'undefined') window.P4Y = P4Y;
export default P4Y;
