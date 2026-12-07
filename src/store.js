// Shared order data for the prototype. The customer app and the station app
// read and change the same orders; it is kept in localStorage so a customer
// tab and a station tab stay in step. Screens reach it as window.P4Y and fall
// back to their own sample data when it is missing (as on the design canvas).
import { toast } from './toast.js';

const KEY = 'p4y-orders-v2';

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
let focusId = null;
let lastId = null;
const listeners = new Set();

function emit() { listeners.forEach((fn) => { try { fn(); } catch (e) {} }); }
function save() { try { localStorage.setItem(KEY, JSON.stringify(orders)); } catch (e) {} emit(); }
function now() { return new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).toLowerCase(); }

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    const before = orders;
    orders = load();
    // Tell this tab what the other app just did.
    Object.keys(orders).forEach((id) => {
      const a = before[id], b = orders[id];
      if (!a) toast('New order · ' + b.file);
      else if (a.stage !== b.stage) toast(b.file + ' · ' + LABEL[b.stage]);
    });
    emit();
  });
}

const P4Y = {
  orders: () => orders,
  subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  place(o) {
    const seqs = Object.values(orders).map((x) => x.seq || 0);
    const id = 'n' + Date.now().toString(36);
    let code;
    do { code = String(1000 + Math.floor(Math.random() * 9000)); } while (Object.values(orders).some((x) => x.code === code));
    const n = 2084 + Object.keys(orders).filter((k) => k[0] === 'n').length;
    orders = Object.assign({}, orders, { [id]: Object.assign({ stage: 'placed', name: 'You', paid: false, copies: 1, times: [now(), '', '', ''], num: '#P4Y-' + n, code, seq: Math.max(0, ...seqs) + 1 }, o) });
    lastId = id;
    save();
    return orders[id];
  },
  setStage(id, stage) {
    const o = orders[id];
    if (!o) return;
    const times = o.times.slice();
    const i = { printing: 1, ready: 2, collected: 3 }[stage];
    if (i) times[i] = now();
    const extra = stage === 'collected' ? { paid: true, when: 'Collected today' } : stage === 'cancelled' ? { when: 'Cancelled today' } : {};
    if (stage === 'ready') extra.hold = 'Held for 48 hours';
    orders = Object.assign({}, orders, { [id]: Object.assign({}, o, { stage, times }, extra) });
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
  reset() { orders = clone(SEED); focusId = null; lastId = null; save(); }
};

if (typeof window !== 'undefined') window.P4Y = P4Y;
export default P4Y;
