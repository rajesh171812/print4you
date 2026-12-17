/**
 * Print4you backend (beta) — Google Apps Script bound to the "Print4you" Google Sheet.
 *
 * Tabs
 *   Users   — who may sign in. You add a row per friend: username, name, email, role, status, password.
 *             Typing a password turns it into "✓ set" within a second; only a scrambled copy is kept.
 *             status: Active (normal) · Paused (can sign in and collect, can't order) · Deactivated (can't sign in)
 *   Orders  — one row per order
 *   Events  — notifications for both sides
 *   Feedback — what testers send from the welcome page or the app (also emailed to FEEDBACK_EMAIL)
 * Files     — uploads go to a private Drive folder ("Print4you uploads"); binned 2 days after pickup/cancel.
 * Printing  — the station approves an order ("Start printing"); the Mac helper picks it up and prints it.
 * Open/closed — the station is open while the Mac helper checks in and the owner hasn't closed it.
 *
 * Script properties (Project Settings → Script properties), all optional:
 *   STATION_NAME (default "Home Station"), MAX_PAGES (default 2), MAX_COPIES (default 2),
 *   FEEDBACK_EMAIL (default print4you.beta@gmail.com)
 *
 * Deploy: Deploy → New deployment → Web app → Execute as: Me → Who has access: Anyone.
 * Run setup() once from the editor before the first deploy.
 */

const USER_COLS = ['username', 'name', 'email', 'role', 'status', 'password', 'pwhash', 'added', 'welcome email'];
// Users tab: pick "Yes" in this column to send that friend the welcome email (username only, never the password).
const WELCOME_COL = 'welcome email';
const ORDER_COLS = ['id', 'num', 'code', 'username', 'name', 'file', 'fileId', 'mime', 'size', 'total', 'pages', 'from', 'to', 'count',
  'color', 'duplex', 'copies', 'st', 'stName', 'stage', 'paid', 'printJob', 'printNote', 'printTry', 'placedAt', 'printingAt', 'readyAt',
  'collectedAt', 'cancelledAt', 'cancelledBy', 'updatedAt', 'paper', 'scale', 'orient'];
// Print layout choices. New orders are US Letter (or Legal); A4 stays valid so older orders print as placed.
// Orders without a paper size print on Letter, fit to page, automatic orientation.
const PAPERS = ['Letter', 'Legal', 'A4'];
const SCALES = ['fit', 'actual', 'fill'];
const ORIENTS = ['auto', 'portrait', 'landscape'];
const EVENT_COLS = ['id', 'side', 'user', 'oid', 'kind', 'icon', 'title', 'body', 'cta', 'href', 'at', 'unread'];
const FEEDBACK_COLS = ['id', 'at', 'rating', 'confusing', 'change', 'name', 'email', 'username', 'source', 'page', 'device'];

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const SESSION_DAYS = 30;
const HELPER_SESSION_DAYS = 365;
const HELPER_TIMEOUT_MS = 2 * 60 * 1000; // no check-in for this long → station shows Closed
const KEEP_FILES_DAYS = 2;
const PW_SET = '✓ set';
const PW_ROUNDS = 500;
const ALLOWED_MIME = /^(application\/pdf|image\/(png|jpeg|webp))$/;
const STAGE_TIME = { printing: 'printingAt', ready: 'readyAt', collected: 'collectedAt', cancelled: 'cancelledAt' };

// Settings are read once per request (Google limits how often a script may read them per day).
let PROPS_ = null;
function prop_(k) {
  if (!PROPS_) PROPS_ = PropertiesService.getScriptProperties().getProperties();
  return PROPS_[k] === undefined ? null : PROPS_[k];
}
function setProp_(k, v) {
  v = String(v);
  if (prop_(k) === v) return;
  PropertiesService.getScriptProperties().setProperty(k, v);
  PROPS_[k] = v;
}
function delProp_(k) {
  if (prop_(k) === null) return;
  PropertiesService.getScriptProperties().deleteProperty(k);
  delete PROPS_[k];
}

// ---------------------------------------------------------------------------
// One-time setup (run from the editor)
// ---------------------------------------------------------------------------
function setup() {
  const ss = SpreadsheetApp.getActive();
  ensureSheet_(ss, 'Users', USER_COLS);
  ensureSheet_(ss, 'Orders', ORDER_COLS);
  ensureSheet_(ss, 'Events', EVENT_COLS);
  ensureSheet_(ss, 'Feedback', FEEDBACK_COLS);
  const users = ss.getSheetByName('Users');
  if (users.hideColumns) users.hideColumns(USER_COLS.indexOf('pwhash') + 1);
  PROPS_ = null;
  if (!prop_('FOLDER_ID')) setProp_('FOLDER_ID', DriveApp.createFolder('Print4you uploads').getId());
  if (!findUser_('station')) {
    appendRow_('Users', USER_COLS, { username: 'station', name: 'Station', email: Session.getEffectiveUser().getEmail(), role: 'station', status: 'Active', added: new Date().toISOString() });
  }
  const have = ScriptApp.getProjectTriggers().map((t) => t.getHandlerFunction());
  if (have.indexOf('cleanupFiles') < 0) ScriptApp.newTrigger('cleanupFiles').timeBased().everyDays(1).atHour(3).create();
  if (have.indexOf('onUsersEdit') < 0) ScriptApp.newTrigger('onUsersEdit').forSpreadsheet(ss).onEdit().create();
  if (!prop_('STATION_OPEN')) setProp_('STATION_OPEN', 'true');
  Logger.log('Setup done. Next: type a password for the "station" row on the Users tab.');
}

function ensureSheet_(ss, name, cols) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(cols);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, cols.length).setFontWeight('bold');
    sh.getRange('A:AF').setNumberFormat('@'); // keep codes, usernames and dates as plain text
  }
  return sh;
}

// ---------------------------------------------------------------------------
// Passwords: whatever the owner types in the password column is scrambled at once
// ---------------------------------------------------------------------------
function onUsersEdit(e) {
  if (!e || !e.range || e.range.getSheet().getName() !== 'Users') return;
  securePasswords();
  sendWelcomes_();
}

// Adds the "welcome email" column (with a Yes dropdown) to a Users tab set up before it existed.
function ensureWelcomeCol_() {
  const sh = sheet_('Users');
  if (head_(sh).indexOf(WELCOME_COL) < 0) ensureCols_(sh, [WELCOME_COL]);
  if (prop_('WELCOME_DROPDOWN') === '1') return; // dropdown already added
  const col = colOf_(sh, WELCOME_COL);
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(['Yes'], true).setAllowInvalid(true)
    .setHelpText('Pick Yes to send this friend the welcome email. It shows their username, never the password.').build();
  sh.getRange(2, col, Math.max(sh.getMaxRows() - 1, 1), 1).setDataValidation(rule);
  setProp_('WELCOME_DROPDOWN', '1');
}

// Sends the welcome email for every row where the owner picked "Yes", then notes the result in that cell.
function sendWelcomes_() {
  const sh = sheet_('Users');
  if (head_(sh).indexOf(WELCOME_COL) < 0) return;
  const col = colOf_(sh, WELCOME_COL);
  rows_('Users').forEach((u) => {
    if (String(u[WELCOME_COL] || '').trim().toLowerCase() !== 'yes') return;
    const cell = sh.getRange(u._row, col);
    const email = String(u.email || '').trim();
    if (!String(u.username || '').trim()) return cell.setValue('Add a username first');
    if (email.indexOf('@') < 1) return cell.setValue('Add an email first');
    if (status_(u) === 'Deactivated') return cell.setValue('Account is deactivated');
    const lim = limits_();
    const err = mail_(email, emailAccount_(userOut_(u), { station: stationState_().name, maxPages: lim.pages, maxCopies: lim.copies }));
    cell.setValue(err ? 'Not sent: ' + err.slice(0, 80) : 'Sent · ' + when_(new Date()));
  });
}

/** Scrambles any password typed on the Users tab. Also runs on every sign-in, so nothing is missed. */
function securePasswords() {
  ensureWelcomeCol_();
  const sh = sheet_('Users');
  const pw = colOf_(sh, 'password');
  const hash = colOf_(sh, 'pwhash');
  rows_('Users').forEach((u) => {
    const typed = String(u.password || '');
    if (!typed || typed === PW_SET) return;
    sh.getRange(u._row, hash).setValue(hashPassword_(typed));
    sh.getRange(u._row, pw).setValue(PW_SET);
  });
}

function hashPassword_(password, salt) {
  salt = salt || Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  let d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + password, Utilities.Charset.UTF_8);
  for (let i = 1; i < PW_ROUNDS; i++) d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, d);
  return salt + ':' + Utilities.base64Encode(d);
}

function checkPassword_(password, stored) {
  const salt = String(stored || '').split(':')[0];
  if (!salt) return false;
  const a = hashPassword_(password, salt), b = String(stored);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.min(a.length, b.length); i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// HTTP entry points
// ---------------------------------------------------------------------------
function doGet() { return json_({ ok: true, service: 'print4you' }); }

function doPost(e) {
  PROPS_ = null;
  HEAD_ = {};
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    return json_(Object.assign({ ok: true }, route_(req)));
  } catch (err) {
    return json_({ ok: false, error: err.code || 'server', message: err.code ? err.message : 'Something went wrong on the server.' });
  }
}

function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function pick_(v, list, fallback) { return list.indexOf(String(v)) >= 0 ? String(v) : fallback; }

function fail_(code, message) { const e = new Error(message); e.code = code; throw e; }

function route_(req) {
  if (req.action === 'feedback') return feedback_(req); // open to testers who aren't signed in
  if (req.action === 'login') return login_(req.username, req.password, req.device);
  const me = sessionUser_(req.session);
  const station = me.role === 'station';
  switch (req.action) {
    case 'sync': return snapshot_(me);
    case 'place': return place_(me, req.order || {}, req.file || {});
    case 'setStage': return setStage_(me, String(req.id || ''), String(req.stage || ''));
    case 'markRead': return markRead_(me, req.id ? String(req.id) : null, req.side ? String(req.side) : null);
    case 'setOpen': if (!station) fail_('forbidden', 'Only the station can do that.'); return setOpen_(me, !!req.open);
    case 'retryPrint': if (!station) fail_('forbidden', 'Only the station can do that.'); return retryPrint_(me, String(req.id || ''));
    case 'helperBeat': if (!station) fail_('forbidden', 'Only the station can do that.'); return helperBeat_(req.printer || {}, req.jobs || []);
    case 'helperFile': if (!station) fail_('forbidden', 'Only the station can do that.'); return helperFile_(String(req.id || ''));
    case 'orderFile': return orderFile_(me, String(req.id || ''));
    case 'logout': return logout_(me, req.session);
    default: fail_('bad_request', 'Unknown action.');
  }
}

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------
function login_(username, password, device) {
  username = String(username || '').toLowerCase().trim();
  password = String(password || '');
  if (!username || !password) fail_('auth', 'Enter your username and password.');
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + username;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= 5) fail_('locked', 'Too many tries. Wait 15 minutes, or ask the station owner to reset your password.');
  securePasswords();
  const user = findUser_(username);
  const wrong = () => { cache.put(failKey, String(fails + 1), 900); fail_('auth', 'That username and password don’t match.'); };
  if (!user || !user.pwhash || !checkPassword_(password, user.pwhash)) wrong();
  if (status_(user) === 'deactivated') fail_('deactivated', 'This account is no longer active. Contact the station owner.');
  const helper = device === 'helper';
  if (helper && role_(user) !== 'station') fail_('forbidden', 'The Mac helper needs the station account.');
  cache.remove(failKey);
  const session = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const days = helper ? HELPER_SESSION_DAYS : SESSION_DAYS;
  setProp_('S_' + session, JSON.stringify({ user: username, device: helper ? 'helper' : 'app', exp: Date.now() + days * 86400000 }));
  if (role_(user) === 'station' && !helper) setProp_('STATION_OPEN', 'true'); // signing in to the station app opens it
  return Object.assign({ session }, snapshot_(userOut_(user)));
}

function logout_(me, session) {
  const raw = prop_('S_' + session);
  delProp_('S_' + session);
  // Signing out of the station app closes the station (the Mac helper has its own sign-in).
  if (me.role === 'station' && raw && JSON.parse(raw).device !== 'helper') setProp_('STATION_OPEN', 'false');
  return {};
}

function sessionUser_(session) {
  if (!session || !/^[a-f0-9]{64}$/.test(session)) fail_('auth', 'Please sign in again.');
  const raw = prop_('S_' + session);
  if (!raw) fail_('auth', 'Please sign in again.');
  const s = JSON.parse(raw);
  if (s.exp < Date.now()) { delProp_('S_' + session); fail_('auth', 'Please sign in again.'); }
  const user = findUser_(s.user);
  if (!user) { delProp_('S_' + session); fail_('auth', 'This account no longer exists.'); }
  if (status_(user) === 'deactivated') { delProp_('S_' + session); fail_('deactivated', 'This account is no longer active. Contact the station owner.'); }
  return userOut_(user);
}

function status_(u) {
  const s = String(u.status || 'active').toLowerCase().trim();
  return s === 'paused' ? 'paused' : s === 'deactivated' ? 'deactivated' : 'active';
}

// "station" however it's typed ("Station", " station "); anything else is a customer.
function role_(u) { return String(u.role || '').toLowerCase().trim() === 'station' ? 'station' : 'customer'; }

function userOut_(u) {
  return { username: String(u.username).toLowerCase().trim(), name: u.name || String(u.username), email: String(u.email || '').trim(), role: role_(u), status: status_(u) };
}

function findUser_(username) {
  username = String(username || '').toLowerCase().trim();
  return rows_('Users').filter((u) => String(u.username).toLowerCase().trim() === username)[0] || null;
}

// ---------------------------------------------------------------------------
// Station open / closed and printer status
// ---------------------------------------------------------------------------
function stationState_() {
  // The Mac's "I'm here" signal and printer status live in the short-term cache, not in settings.
  const cache = CacheService.getScriptCache();
  const seen = Number(cache.get('HELPER_SEEN') || 0);
  const helperOn = Date.now() - seen < HELPER_TIMEOUT_MS;
  const manual = prop_('STATION_OPEN') !== 'false';
  let printer = {};
  try { printer = JSON.parse(cache.get('PRINTER') || '{}'); } catch (e) { printer = {}; }
  return {
    key: 'home',
    name: prop_('STATION_NAME') || 'Home Station',
    open: manual && helperOn,
    closedBy: !manual ? 'owner' : !helperOn ? 'mac' : '',
    helper: helperOn,
    helperSeen: seen ? new Date(seen).toISOString() : '',
    printer: helperOn ? printer : { state: 'offline', message: 'The Mac helper isn’t running' },
    limits: limits_()
  };
}

function limits_() {
  return { pages: Number(prop_('MAX_PAGES')) || 2, copies: Number(prop_('MAX_COPIES')) || 2 };
}

function setOpen_(me, open) {
  setProp_('STATION_OPEN', open ? 'true' : 'false');
  return snapshot_(me);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
function snapshot_(me) {
  const isStation = me.role === 'station';
  const orders = rows_('Orders').filter((o) => isStation || o.username === me.username).map(orderOut_);
  const events = rows_('Events')
    .filter((e) => (e.side === 'station' && isStation) || (e.side === 'customer' && e.user === me.username))
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    .slice(0, 60)
    .map((e) => ({ id: e.id, side: e.side, oid: e.oid, kind: e.kind, icon: e.icon, title: e.title, body: e.body, cta: e.cta, href: e.href, at: e.at, unread: bool_(e.unread) }));
  const st = stationState_();
  if (!isStation) { delete st.helperSeen; delete st.printer; delete st.helper; }
  return { me, orders, events, station: st };
}

function bool_(v) { return v === true || v === 'TRUE' || v === 'true'; }

function orderOut_(o) {
  const out = {};
  ORDER_COLS.forEach((c) => { out[c] = o[c]; });
  ['total', 'from', 'to', 'count', 'copies', 'size', 'printTry'].forEach((c) => { out[c] = Number(o[c]) || 0; });
  ['color', 'duplex', 'paid'].forEach((c) => { out[c] = bool_(o[c]); });
  out.code = String(o.code);
  out.pages = String(o.pages || '');
  out.fileUrl = o.fileId && o.fileId !== 'deleted' ? 'https://drive.google.com/file/d/' + o.fileId + '/view' : '';
  delete out.fileId;
  return out;
}

function sheet_(name) {
  const sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh) fail_('config', 'The "' + name + '" tab is missing. Run setup() in the script editor.');
  return sh;
}

function rows_(name) {
  const values = sheet_(name).getDataRange().getValues();
  const head = values.shift() || [];
  return values.map((r, i) => {
    const o = { _row: i + 2 };
    head.forEach((h, j) => { o[h] = r[j] instanceof Date ? r[j].toISOString() : r[j]; });
    return o;
  }).filter((o) => String(o[head[0]] || '').trim() !== '');
}

function appendRow_(name, cols, obj) {
  const sh = sheet_(name);
  const head = ensureCols_(sh, cols); // follow the tab's own column order
  sh.appendRow(head.map((c) => (obj[c] === undefined || obj[c] === null ? '' : obj[c])));
}

// Writes by column name, so the owner moving or adding columns on a tab can't send a value
// into the wrong column (for example a password marker over someone's role).
let HEAD_ = {}; // header row per tab, read once per request
function head_(sh) {
  const k = sh.getName();
  if (!HEAD_[k]) HEAD_[k] = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map((h) => String(h).trim());
  return HEAD_[k];
}

// Adds any of these columns that the tab doesn't have yet, at the end, so new features work on
// a sheet that was set up before them.
function ensureCols_(sh, cols) {
  const head = head_(sh);
  const missing = cols.filter((c) => head.indexOf(c) < 0);
  if (!missing.length) return head;
  const start = head.filter((h) => h !== '').length ? head.length + 1 : 1;
  sh.getRange(1, start, 1, missing.length).setValues([missing]);
  HEAD_[sh.getName()] = (start === 1 ? [] : head).concat(missing);
  return HEAD_[sh.getName()];
}

function colOf_(sh, name) {
  const i = head_(sh).indexOf(name);
  if (i >= 0) return i + 1;
  fail_('config', 'The "' + name + '" column is missing on the ' + sh.getName() + ' tab. Don’t rename or delete header cells.');
}

function setCells_(name, cols, row, obj) {
  const sh = sheet_(name);
  ensureCols_(sh, Object.keys(obj).filter((k) => cols.indexOf(k) >= 0));
  Object.keys(obj).forEach((k) => {
    if (cols.indexOf(k) >= 0) sh.getRange(row, colOf_(sh, k)).setValue(obj[k]);
  });
}

// ---------------------------------------------------------------------------
// Placing an order
// ---------------------------------------------------------------------------
function parsePages_(list, total) {
  const pages = String(list || '').split(',').map((s) => Number(s.trim())).filter((n) => n);
  const uniq = pages.filter((n, i) => pages.indexOf(n) === i).sort((a, b) => a - b);
  if (!uniq.length || uniq.some((n) => !isFinite(n) || n !== Math.floor(n) || n < 1 || n > total)) {
    fail_('bad_request', 'The page selection looks wrong. Please pick the pages again.');
  }
  return uniq;
}

function place_(me, o, file) {
  if (me.status === 'paused') fail_('paused', 'Your account is paused, so you can’t place new orders right now. Contact the station owner.');
  const lim = limits_();
  const total = int_(o.total, 1, 2000);
  const pages = parsePages_(o.pages || (o.from && o.to ? range_(o.from, o.to).join(',') : ''), total);
  if (pages.length > lim.pages) fail_('beta_limit', 'Beta limit: ' + lim.pages + (lim.pages === 1 ? ' page' : ' pages') + ' per order. Since this is a beta, we’re restricting order size. Pick the pages you need, or place separate orders.');
  const copies = int_(o.copies, 1, 1000);
  if (copies > lim.copies) fail_('beta_limit', 'Beta limit: ' + lim.copies + (lim.copies === 1 ? ' copy' : ' copies') + ' per order. Since this is a beta, we’re restricting order size.');
  const name = String(file.name || '').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 120);
  if (!name || !file.data) fail_('bad_request', 'Please add a file before placing the order.');
  if (!ALLOWED_MIME.test(String(file.mime || ''))) fail_('bad_file', 'Print4you takes PDF files and photos (PNG, JPG). Save Word files as PDF first.');
  const bytes = Utilities.base64Decode(String(file.data));
  if (bytes.length > MAX_FILE_BYTES) fail_('too_big', 'Files can be up to 20 MB.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let order, st;
  try {
    const all = rows_('Orders');
    const active = all.filter((x) => x.stage === 'placed' || x.stage === 'printing' || x.stage === 'ready');
    let code;
    do { code = String(1000 + Math.floor(Math.random() * 9000)); } while (active.some((x) => String(x.code) === code));
    const num = '#P4Y-' + (1001 + all.length);
    const folder = DriveApp.getFolderById(prop_('FOLDER_ID'));
    const driveFile = folder.createFile(Utilities.newBlob(bytes, String(file.mime), num + ' · ' + name));
    driveFile.setDescription('Print4you order ' + num + ' for ' + me.username);
    st = stationState_();
    const now = new Date().toISOString();
    order = {
      id: 'o' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), num, code, username: me.username, name: me.name,
      file: name, fileId: driveFile.getId(), mime: String(file.mime), size: bytes.length,
      total, pages: pages.join(','), from: pages[0], to: pages[pages.length - 1], count: pages.length,
      color: !!o.color, duplex: !!o.duplex && pages.length > 1, copies,
      paper: pick_(o.paper, PAPERS, 'Letter'), scale: pick_(o.scale, SCALES, 'fit'), orient: pick_(o.orient, ORIENTS, 'auto'),
      st: 'home', stName: st.name, stage: 'placed', paid: false, printJob: '', printNote: '',
      placedAt: now, printingAt: '', readyAt: '', collectedAt: '', cancelledAt: '', cancelledBy: '', updatedAt: now
    };
    appendRow_('Orders', ORDER_COLS, order);
    note_('station', '', { kind: 'info', icon: 'plus', title: 'New order · waiting for your OK', body: me.name + ' · ' + name + ' · ' + summary_(order), cta: 'View in queue', href: 'OwnerQueue.dc.html', oid: order.id });
    note_('customer', me.username, { kind: 'info', icon: 'receipt', title: 'Order placed · code ' + code,
      body: st.open ? name + ' is in the queue at ' + st.name + '.' : st.name + ' is closed right now. Your order is in the queue and will print once it opens.',
      href: 'LuxOrderPrinting.dc.html', oid: order.id });
  } finally {
    lock.releaseLock();
  }
  mailStation_(emailNewOrder_(order, { price: money_(price_(order)), open: st.open }));
  const myEmail = String((findUser_(me.username) || {}).email || '').trim();
  if (myEmail.indexOf('@') > 0) mail_(myEmail, emailPlaced_(order, { station: st.name, price: money_(price_(order)), open: st.open }));
  return Object.assign({ placed: order.id }, snapshot_(me));
}

function range_(a, b) { const r = []; for (let i = Number(a); i <= Number(b); i++) r.push(i); return r; }

function summary_(o) {
  const n = Number(o.count), c = Number(o.copies);
  return (n === 1 ? 'page ' : 'pages ') + o.pages + ' · ' + (bool_(o.color) ? 'color' : 'B&W') + (bool_(o.duplex) ? ' · front & back' : '') + ' · ' + c + (c === 1 ? ' copy' : ' copies');
}

function int_(v, min, max) {
  const n = Math.floor(Number(v));
  if (!isFinite(n) || n < min || n > max) fail_('bad_request', 'The page or copy settings look wrong. Please check them and try again.');
  return n;
}

function price_(o) { return Number(o.count) * Number(o.copies) * (bool_(o.color) ? 0.40 : 0.10) + 0.25; }
function money_(n) { return '$' + n.toFixed(2); }

// ---------------------------------------------------------------------------
// Moving an order along: Queued → Printing → Ready → Delivered, or Cancelled
// Approving ("Start printing") hands the order to the Mac helper.
// ---------------------------------------------------------------------------
const NEXT = { placed: ['printing', 'cancelled'], printing: ['ready', 'cancelled'], ready: ['collected', 'cancelled'] };

function setStage_(me, id, stage) {
  const isStation = me.role === 'station';
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let o, extra;
  try {
    o = rows_('Orders').filter((x) => x.id === id)[0];
    if (!o) fail_('not_found', 'That order no longer exists.');
    const mine = o.username === me.username;
    if (!isStation && !(mine && o.stage === 'placed' && stage === 'cancelled')) {
      fail_('forbidden', o.stage === 'placed' ? 'You can only cancel your own orders.' : 'This order has already started printing, so it can no longer be cancelled.');
    }
    if ((NEXT[o.stage] || []).indexOf(stage) < 0) fail_('conflict', 'This order is already ' + o.stage + '.');
    const now = new Date().toISOString();
    extra = { stage, updatedAt: now };
    extra[STAGE_TIME[stage]] = now;
    if (stage === 'printing') { extra.printJob = 'waiting'; extra.printNote = ''; extra.printTry = 1; }
    if (stage === 'collected') extra.paid = true;
    if (stage === 'cancelled') extra.cancelledBy = isStation && !mine ? 'station' : 'customer';
    setCells_('Orders', ORDER_COLS, o._row, extra);

    const price = money_(price_(o));
    const st = o.stName || stationState_().name;
    if (stage === 'printing') note_('customer', o.username, { kind: 'info', icon: 'printer', title: 'Printing started', body: o.file + ' at ' + st + '.', href: 'LuxOrderPrinting.dc.html', oid: id });
    if (stage === 'ready') note_('customer', o.username, { kind: 'ok', icon: 'check', title: 'Ready for pickup · code ' + o.code, body: o.file + ' is waiting at ' + st + ' for 48 hours.', cta: 'Show code', href: 'LuxOrderReady.dc.html', oid: id });
    if (stage === 'collected') {
      note_('customer', o.username, { kind: 'info', icon: 'receipt', title: 'Receipt · ' + price, body: o.file + ', collected at ' + st + '.', href: 'LuxOrderDone.dc.html', oid: id });
      note_('station', '', { kind: 'info', icon: 'check', title: 'Delivered · ' + price + ' at pickup', body: o.name + ' picked up ' + o.file + '.', href: 'OwnerQueue.dc.html', oid: id });
    }
    if (stage === 'cancelled') {
      if (extra.cancelledBy === 'customer') note_('station', '', { kind: 'amber', icon: 'clock', title: 'Order cancelled by customer', body: o.name + ' cancelled ' + o.file + ' · code ' + o.code + '.', href: 'OwnerQueue.dc.html', oid: id });
      else note_('customer', o.username, { kind: 'warn', icon: 'warn', title: 'Order cancelled by the station', body: o.file + ' at ' + st + ' won’t be printed. You weren’t charged.', href: 'LuxOrders.dc.html', oid: id });
    }
  } finally {
    lock.releaseLock();
  }
  const email = String((findUser_(o.username) || {}).email || '').trim();
  const mailInfo = { station: o.stName || stationState_().name, price: money_(price_(o)) };
  if (stage === 'printing' && email) mail_(email, emailPrinting_(o, mailInfo));
  if (stage === 'collected' && email) mail_(email, emailCollected_(o, Object.assign({ collectedAt: extra.collectedAt }, mailInfo)));
  if (stage === 'ready' && email) {
    mail_(email, emailReady_(o, { station: o.stName || stationState_().name, price: money_(price_(o)), heldUntil: Date.parse(extra.readyAt) + 48 * 3600000 }));
  }
  if (stage === 'cancelled' && extra.cancelledBy === 'station' && email) {
    mail_(email, emailCancelled_(o, { station: o.stName || stationState_().name }));
  }
  return snapshot_(me);
}

function retryPrint_(me, id) {
  const o = rows_('Orders').filter((x) => x.id === id)[0];
  if (!o || o.stage !== 'printing') fail_('conflict', 'Only orders that are printing can be sent to the printer again.');
  if (o.printJob === 'waiting' || o.printJob === 'sending') fail_('conflict', 'This order is already on its way to the printer.');
  // A new attempt number tells the Mac helper this is a deliberate reprint, not a repeat.
  setCells_('Orders', ORDER_COLS, o._row, { printJob: 'waiting', printNote: '', printTry: (Number(o.printTry) || 1) + 1, updatedAt: new Date().toISOString() });
  return snapshot_(me);
}

// ---------------------------------------------------------------------------
// The Mac helper: one check-in every few seconds
//   in:  printer status, and updates on jobs it is handling
//   out: whether the station is open, jobs to print, jobs to stop
// Print job states: waiting → sending → queued (in the Mac's print queue) → printed | failed
// ---------------------------------------------------------------------------
const JOB_STATES = ['sending', 'queued', 'printed', 'failed', 'stopped'];

function helperBeat_(printer, updates) {
  const cache = CacheService.getScriptCache();
  cache.put('HELPER_SEEN', String(Date.now()), 21600);
  cache.put('PRINTER', JSON.stringify({
    name: String(printer.name || '').slice(0, 80), state: String(printer.state || 'unknown').slice(0, 20),
    message: String(printer.message || '').slice(0, 160), at: new Date().toISOString()
  }), 21600);
  const rows = rows_('Orders');
  const byId = {};
  rows.forEach((o) => { byId[o.id] = o; });
  (updates || []).slice(0, 20).forEach((u) => {
    const o = byId[String(u.id)];
    const state = String(u.state || '');
    if (!o || JOB_STATES.indexOf(state) < 0) return;
    const note = String(u.message || '').slice(0, 160);
    if (String(o.printJob) === state && String(o.printNote) === note) return;
    setCells_('Orders', ORDER_COLS, o._row, { printJob: state, printNote: note, updatedAt: new Date().toISOString() });
    o.printJob = state;
    if (state === 'printed') note_('station', '', { kind: 'ok', icon: 'check', title: 'Printed · check and mark ready', body: o.name + ' · ' + o.file + ' · code ' + o.code, cta: 'Open order', href: 'OwnerQueue.dc.html', oid: o.id });
    if (state === 'failed') note_('station', '', { kind: 'warn', icon: 'warn', title: 'Printing problem', body: o.file + ': ' + (note || 'the printer reported an error') + '.', cta: 'Open order', href: 'OwnerQueue.dc.html', oid: o.id });
  });
  const st = stationState_();
  const jobs = rows.filter((o) => o.stage === 'printing' && o.printJob === 'waiting').map((o) => ({
    id: o.id, num: o.num, file: o.file, mime: o.mime, pages: String(o.pages || range_(o.from, o.to).join(',')),
    copies: Number(o.copies) || 1, color: bool_(o.color), duplex: bool_(o.duplex), attempt: Number(o.printTry) || 1,
    paper: pick_(o.paper, PAPERS, ''), scale: pick_(o.scale, SCALES, 'fit'), orient: pick_(o.orient, ORIENTS, 'auto')
  }));
  // Orders cancelled while they were with the printer: the helper removes them from the Mac's queue.
  const stop = rows.filter((o) => o.stage === 'cancelled' && (o.printJob === 'sending' || o.printJob === 'queued')).map((o) => o.id);
  return { open: st.open, closedBy: st.closedBy, jobs, stop, limits: st.limits };
}

// The order's file, for the preview in the app: the station can see any order, a customer only their own.
function orderFile_(me, id) {
  const o = rows_('Orders').filter((x) => x.id === id)[0];
  if (!o || (me.role !== 'station' && String(o.username).toLowerCase() !== me.username)) fail_('not_found', 'This order could not be found.');
  return helperFile_(id);
}

function helperFile_(id) {
  const o = rows_('Orders').filter((x) => x.id === id)[0];
  if (!o || !o.fileId || o.fileId === 'deleted') fail_('not_found', 'The file for this order is no longer stored.');
  const blob = DriveApp.getFileById(o.fileId).getBlob();
  return { id, name: o.file, mime: o.mime, data: Utilities.base64Encode(blob.getBytes()) };
}

// ---------------------------------------------------------------------------
// Notifications and email
// ---------------------------------------------------------------------------
function note_(side, user, n) {
  appendRow_('Events', EVENT_COLS, Object.assign({ id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), side, user, at: new Date().toISOString(), unread: true, cta: '' }, n));
}

function markRead_(me, id, side) {
  const isStation = me.role === 'station';
  const sh = sheet_('Events');
  const col = colOf_(sh, 'unread');
  rows_('Events').forEach((e) => {
    const visible = (e.side === 'station' && isStation) || (e.side === 'customer' && e.user === me.username);
    if (!visible) return;
    if ((id && e.id === id) || (!id && side && e.side === side)) sh.getRange(e._row, col).setValue(false);
  });
  return snapshot_(me);
}

// Sends one email as "Print4you": a branded HTML version plus a plain-text copy for clients that block HTML.
// Returns '' when sent, or the reason it wasn't.
function mail_(to, email) {
  try {
    MailApp.sendEmail({ to, subject: email.subject, body: emailText_(email), htmlBody: emailHtml_(email), name: 'Print4you' });
    return '';
  } catch (e) { console.warn('Email not sent: ' + e); return String(e.message || e); }
}

function mailStation_(email) {
  rows_('Users').filter((u) => role_(u) === 'station' && String(u.email || '').indexOf('@') > 0).forEach((u) => mail_(String(u.email).trim(), email));
}

// ---------------------------------------------------------------------------
// Tester feedback (welcome page and app). No sign-in needed, so a friend who can't get in
// can still write; a signed-in tester is named from their session instead of what they type.
// ---------------------------------------------------------------------------
function feedback_(req) {
  if (String(req.website || '')) return { saved: true }; // a hidden field only bots fill in
  const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);
  const cell = (v) => (/^[=+\-@]/.test(v) ? "'" + v : v); // never let text run as a sheet formula
  const rating = Math.round(Number(req.rating) || 0);
  const r = rating >= 1 && rating <= 5 ? rating : '';
  const confusing = clip(req.confusing, 2000), change = clip(req.change, 2000);
  if (!r && !confusing && !change) fail_('bad_request', 'Add a rating or a few words first.');
  // A cap per minute stops a stuck page or a spammer using up the daily email allowance.
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get('fb_count') || 0);
  if (n >= 10) fail_('busy', 'Lots of feedback right now. Please try again in a minute.');
  cache.put('fb_count', String(n + 1), 60);
  let me = null;
  if (req.session) { try { me = sessionUser_(req.session); } catch (e) { me = null; } }
  const row = {
    id: Utilities.getUuid().slice(0, 8), at: new Date().toISOString(), rating: r,
    confusing: confusing, change: change,
    name: me ? me.name : clip(req.name, 80), email: me ? me.email : clip(req.email, 120), username: me ? me.username : '',
    source: clip(req.source, 20) || 'web', page: clip(req.page, 200), device: clip(req.device, 200)
  };
  ensureSheet_(SpreadsheetApp.getActive(), 'Feedback', FEEDBACK_COLS);
  const safe = {};
  Object.keys(row).forEach((k) => { safe[k] = typeof row[k] === 'string' ? cell(row[k]) : row[k]; });
  appendRow_('Feedback', FEEDBACK_COLS, safe);
  mail_(String(prop_('FEEDBACK_EMAIL') || 'print4you.beta@gmail.com').trim(), emailFeedback_(row));
  return { saved: true };
}

// ---------------------------------------------------------------------------
// Email templates. Plain JavaScript (no Google services), so tools can render previews of them.
// EMAIL TEMPLATES START
// ---------------------------------------------------------------------------
const MAIL_ = {
  ink: '#111A2C', muted: '#5C6474', line: '#E0E3E9', bg: '#F4F5F7', navy: '#14213D', pink: '#D6127A', peach: '#F2A988',
  serif: "Georgia,'Times New Roman',serif",
  sans: "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
};

// Where the app lives. Set the APP_URL script property if the site moves.
function appUrl_(screen) {
  const base = String((typeof prop_ === 'function' && prop_('APP_URL')) || 'https://print4you-three.vercel.app/').replace(/\/*$/, '/');
  return base + (screen ? '#/s/' + screen : '');
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// "Tue 15 Dec, 9:30 am" in the script's time zone.
function when_(d) {
  d = new Date(d);
  if (typeof Utilities !== 'undefined' && typeof Session !== 'undefined') {
    return Utilities.formatDate(d, Session.getScriptTimeZone(), 'EEE d MMM, h:mm a').replace('AM', 'am').replace('PM', 'pm');
  }
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

function printLine_(o) {
  const n = Number(o.count), c = Number(o.copies);
  const list = String(o.pages).split(',');
  const run = list.length > 1 && list.every((p, i) => Number(p) === Number(list[0]) + i);
  const parts = [(n === 1 ? 'Page ' : 'Pages ') + (run ? list[0] + '–' + list[list.length - 1] : list.join(', ')),
    /^true$/i.test(String(o.color)) ? 'Color' : 'Black & white'];
  if (/^true$/i.test(String(o.duplex))) parts.push('front & back');
  if (o.paper) parts.push(String(o.paper) === 'Letter' ? 'US Letter' : String(o.paper));
  if (o.scale && o.scale !== 'fit') parts.push(o.scale === 'actual' ? 'Actual size' : 'Fill page');
  parts.push(c + (c === 1 ? ' copy' : ' copies'));
  return parts.map((p) => p.replace(/ /g, ' ')).join(' · ');
}

// The three emails. Each returns { subject, preheader, eyebrow, title, intro, code?, rows, cta, note, audience }.
function emailNewOrder_(o, d) {
  return {
    audience: 'station',
    subject: 'New order ' + o.num + ' from ' + o.name + ' · waiting for your OK',
    preheader: o.name + ' sent ' + o.file + '. Nothing prints until you approve it.',
    eyebrow: 'New order · ' + o.num,
    title: o.name + ' sent a print',
    intro: 'It’s waiting in your queue. Nothing prints until you approve it in the station app.',
    rows: [['Customer', o.name + ' (' + o.username + ')'], ['File', o.file], ['Print', printLine_(o)],
      ['Collect at pickup', d.price], ['Pickup code', o.code], ['Placed', when_(o.placedAt)]],
    cta: { label: 'Review in the station app', href: appUrl_('OwnerQueue') },
    note: d.open ? '' : 'Your station shows Closed right now, so the order will wait in the queue until you open it.'
  };
}

function emailPlaced_(o, d) {
  return {
    audience: 'customer',
    subject: 'Order received · ' + o.num + ' · pickup code ' + o.code,
    preheader: 'Thanks, ' + String(o.name).split(' ')[0] + '. ' + d.station + ' will check your order before it prints.',
    eyebrow: 'Order received · ' + o.num,
    title: 'Thanks, ' + String(o.name).split(' ')[0] + '. We’ve got your order',
    intro: o.file + ' is in the queue at ' + d.station + '. The station checks every order before it prints. We’ll email you when it starts printing and again when it’s ready.',
    code: o.code,
    rows: [['File', o.file], ['Print', printLine_(o)], ['Pick up at', d.station], ['Pay at pickup', d.price], ['Placed', when_(o.placedAt)]],
    cta: { label: 'Track my order', href: appUrl_('LuxOrders') },
    note: d.open ? 'Changed your mind? You can cancel in the app until printing starts.'
      : d.station + ' is closed right now. Your order is safe in the queue and will print once it opens. You can cancel in the app until printing starts.'
  };
}

function emailPrinting_(o, d) {
  return {
    audience: 'customer',
    subject: 'Printing now · ' + o.num,
    preheader: o.file + ' is on the printer at ' + d.station + '. We’ll email you when it’s ready.',
    eyebrow: 'Printing · ' + o.num,
    title: 'Your print is on the printer',
    intro: d.station + ' approved your order and ' + o.file + ' is printing now. We’ll email you as soon as it’s checked and ready to collect.',
    rows: [['File', o.file], ['Print', printLine_(o)], ['Pick up at', d.station], ['Pickup code', o.code], ['Pay at pickup', d.price]],
    cta: { label: 'Track my order', href: appUrl_('LuxOrders') },
    note: 'Printing has started, so this order can no longer be cancelled.'
  };
}

function emailCollected_(o, d) {
  return {
    audience: 'customer',
    subject: 'Receipt · ' + o.num + ' · ' + d.price + ' paid',
    preheader: 'You collected ' + o.file + ' at ' + d.station + '. Thanks for printing with Print4you.',
    eyebrow: 'Receipt · ' + o.num,
    title: 'Collected. Thanks for printing with us',
    intro: 'You picked up ' + o.file + ' at ' + d.station + '. Here’s your receipt.',
    rows: [['Order', o.num], ['File', o.file], ['Print', printLine_(o)], ['Collected', when_(d.collectedAt)], ['Paid at station', d.price]],
    cta: { label: 'Print something else', href: appUrl_('LuxHome') },
    note: 'Your file is removed from our storage 2 days after pickup. Something not right with your print? Reply to this email.'
  };
}

function emailReady_(o, d) {
  return {
    audience: 'customer',
    subject: 'Your print is ready · pickup code ' + o.code,
    preheader: o.file + ' is waiting at ' + d.station + '. Show code ' + o.code + ' when you collect it.',
    eyebrow: 'Ready for pickup · ' + o.num,
    title: 'Your print is ready, ' + String(o.name).split(' ')[0],
    intro: o.file + ' is printed, checked and waiting for you at ' + d.station + '.',
    code: o.code,
    rows: [['File', o.file], ['Print', printLine_(o)], ['Pick up at', d.station], ['Pay at pickup', d.price], ['Held until', when_(d.heldUntil)]],
    cta: { label: 'Open my order', href: appUrl_('LuxOrders') },
    note: 'Show the pickup code at the station and pay there. No payment is taken online.'
  };
}

function emailCancelled_(o, d) {
  return {
    audience: 'customer',
    subject: 'Order ' + o.num + ' was cancelled · you won’t be charged',
    preheader: d.station + ' cancelled your order for ' + o.file + '. Nothing was charged.',
    eyebrow: 'Order cancelled · ' + o.num,
    title: 'Your order was cancelled',
    intro: d.station + ' cancelled your order for ' + o.file + '. It won’t be printed and you won’t be charged.',
    rows: [['Order', o.num], ['File', o.file], ['Print', printLine_(o)]],
    cta: { label: 'Place a new order', href: appUrl_('LuxHome') },
    note: 'Not sure why? Reply to this email and we’ll sort it out.'
  };
}

function emailFeedback_(f) {
  const who = f.name ? f.name + (f.username ? ' (' + f.username + ')' : '') : 'A tester who isn’t signed in';
  const stars = f.rating ? '★★★★★'.slice(0, f.rating) + '☆☆☆☆☆'.slice(0, 5 - f.rating) + '  ' + f.rating + '/5' : 'No rating';
  return {
    audience: 'station',
    subject: 'Feedback' + (f.rating ? ' · ' + f.rating + '/5' : '') + ' from ' + (f.name || 'a tester'),
    preheader: String(f.confusing || f.change || stars).slice(0, 90),
    eyebrow: 'Tester feedback · ' + (f.source || 'web'),
    title: who + ' sent feedback',
    intro: 'It’s also saved on the Feedback tab of your Print4you sheet.',
    rows: [['Overall', stars], ['Confusing, slow or broken', f.confusing || '—'], ['Would change or add', f.change || '—'],
      ['Their email', f.email || '—'], ['Sent from', f.page || f.source || '—'], ['Device', f.device || '—'], ['Sent', when_(f.at)]],
    note: f.email ? 'To answer them, write to ' + f.email + '.' : ''
  };
}

// Account created: sent to a friend once the owner has set up their username and password.
function emailAccount_(u, d) {
  const first = String(u.name || u.username).split(' ')[0];
  return {
    audience: 'customer',
    subject: 'Welcome to Print4you · your account is ready',
    preheader: 'Hi ' + first + ', here’s how to sign in and send your first print to ' + d.station + '.',
    eyebrow: 'Account created',
    title: 'Welcome, ' + first + '. You’re in',
    intro: 'You’re one of the first people testing Print4you. Upload a PDF or photo from your phone, and pick it up printed at ' + d.station + '. No queue, no cables.',
    creds: { username: u.username }, // the password is never emailed; the owner shares it separately
    cta: { label: 'Sign in to Print4you', href: appUrl_('LuxHome') },
    steps: [
      ['Upload', 'Sign in and add a PDF or photo, up to 20 MB.'],
      ['Choose', 'Pick pages, color, front only or front & back, paper and copies. You see a preview before you order.'],
      ['Wait for the email', 'The station checks every order, then we email you when it’s printing and when it’s ready.'],
      ['Collect', 'Show your pickup code at ' + d.station + ' and pay there.']
    ],
    more: { lead: 'Want to see it first?', text: 'Watch the demo and read the FAQ', label: 'Print4you welcome page', href: appUrl_('') + 'welcome/#demo' },
    rows: [['Beta limit', d.maxPages + ' pages and ' + d.maxCopies + ' copies per order'], ['Files', 'PDFs and photos'], ['Paper', 'US Letter or Legal'], ['Payment', 'At pickup only']],
    rowsTitle: 'Good to know',
    note: 'Forgot your password or want a new one? Just reply to this email and we’ll reset it.'
  };
}

function emailHtml_(m) {
  const k = MAIL_;
  const rows = (m.rows || []).map((r, i) =>
    '<tr><td style="padding:12px 0;border-top:1px solid ' + k.line + ';font:14px/20px ' + k.sans + ';color:' + k.muted + ';vertical-align:top;width:40%">' + esc_(r[0]) + '</td>' +
    '<td style="padding:12px 0;border-top:1px solid ' + k.line + ';font:600 14px/20px ' + k.sans + ';color:' + k.ink + ';text-align:right;vertical-align:top">' + esc_(r[1]) + '</td></tr>').join('');
  const code = m.code ? (
    '<tr><td style="padding:24px 0 8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + k.peach + ';border-radius:14px"><tr><td align="center" style="padding:20px 16px">' +
    '<div style="font:600 12px/16px ' + k.sans + ';letter-spacing:.12em;text-transform:uppercase;color:' + k.navy + '">Pickup code</div>' +
    '<div style="font:700 44px/52px ' + k.sans + ';letter-spacing:.24em;color:' + k.ink + ';padding-left:.24em">' + esc_(m.code) + '</div>' +
    '<div style="font:14px/20px ' + k.sans + ';color:' + k.navy + '">Show this at the station</div></td></tr></table></td></tr>') : '';
  const cta = m.cta ? (
    '<tr><td style="padding:24px 0 4px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:' + k.navy + ';border-radius:12px">' +
    '<a href="' + esc_(m.cta.href) + '" style="display:inline-block;padding:14px 24px;font:600 15px/20px ' + k.sans + ';color:#FFFFFF;text-decoration:none;border-radius:12px">' + esc_(m.cta.label) + ' &rarr;</a>' +
    '</td></tr></table></td></tr>') : '';
  const creds = m.creds ? (
    '<tr><td style="padding:24px 0 4px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + k.pink + ';border-radius:14px"><tr><td style="padding:18px 20px">' +
    '<div style="font:600 12px/16px ' + k.sans + ';letter-spacing:.12em;text-transform:uppercase;color:#FFFFFF;padding-bottom:10px">Your sign-in</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">' +
    '<tr><td style="font:14px/20px ' + k.sans + ';color:#FFFFFF;width:40%">Username</td>' +
    '<td style="text-align:right"><span style="display:inline-block;background:#FFFFFF;border-radius:8px;padding:6px 12px;font:600 17px/22px Menlo,Consolas,\'Courier New\',monospace;color:' + k.ink + ';letter-spacing:.02em">' + esc_(m.creds.username) + '</span></td></tr>' +
    '<tr><td style="padding:12px 0 0;font:14px/20px ' + k.sans + ';color:#FFFFFF;vertical-align:top">Password</td>' +
    '<td style="padding:12px 0 0;text-align:right;font:14px/20px ' + k.sans + ';color:#FFFFFF">Sent to you separately.<br>We never email passwords.</td></tr>' +
    '</table></td></tr></table></td></tr>') : '';
  const steps = m.steps ? (
    '<tr><td style="padding:28px 0 4px;font:600 12px/16px ' + k.sans + ';letter-spacing:.1em;text-transform:uppercase;color:' + k.muted + '">How it works</td></tr>' +
    m.steps.map((st, i) =>
      '<tr><td style="padding:10px 0 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>' +
      '<td style="vertical-align:top;padding-right:12px"><div style="width:26px;height:26px;border-radius:13px;background:' + k.navy + ';color:#FFFFFF;font:600 13px/26px ' + k.sans + ';text-align:center">' + (i + 1) + '</div></td>' +
      '<td style="vertical-align:top;font:14px/21px ' + k.sans + ';color:' + k.ink + '"><strong>' + esc_(st[0]) + '.</strong> <span style="color:' + k.muted + '">' + esc_(st[1]) + '</span></td>' +
      '</tr></table></td></tr>').join('')) : '';
  const more = m.more ? (
    '<tr><td style="padding:18px 0 0;font:14px/21px ' + k.sans + ';color:' + k.ink + '"><strong>' + esc_(m.more.lead) + '</strong> ' +
    '<span style="color:' + k.muted + '">' + esc_(m.more.text) + ' &rarr;</span> ' +
    '<a href="' + esc_(m.more.href) + '" style="color:' + k.pink + ';font-weight:600;text-decoration:underline">' + esc_(m.more.label) + '</a></td></tr>') : '';
  const rowsTitle = m.rowsTitle ? '<tr><td style="padding:28px 0 0;font:600 12px/16px ' + k.sans + ';letter-spacing:.1em;text-transform:uppercase;color:' + k.muted + '">' + esc_(m.rowsTitle) + '</td></tr>' : '';
  const note = m.note ? '<tr><td style="padding:16px 0 0;font:14px/21px ' + k.sans + ';color:' + k.muted + '">' + esc_(m.note) + '</td></tr>' : '';
  const why = m.audience === 'station'
    ? 'You’re getting this because you run a Print4you station.'
    : 'You’re getting this because you’re part of the Print4you beta. Questions? Just reply to this email.';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>' + esc_(m.subject) + '</title></head>' +
    '<body style="margin:0;padding:0;background:' + k.bg + '">' +
    '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">' + esc_(m.preheader) + '&#8199;&#847;'.repeat(40) + '</div>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:' + k.bg + '"><tr><td align="center" style="padding:32px 12px">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border:1px solid ' + k.line + ';border-radius:20px">' +
    '<tr><td style="padding:28px 32px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>' +
    '<td style="padding-right:10px;vertical-align:middle"><img src="' + esc_(appUrl_('') + 'email/mark.png') + '" width="29" height="28" alt="" style="display:block;border:0"></td>' +
    '<td style="vertical-align:middle;font:600 22px/28px ' + k.serif + ';color:' + k.ink + ';letter-spacing:-.02em">Print<span style="color:' + k.pink + '">4</span>you</td>' +
    '<td style="vertical-align:top;padding-left:6px"><span style="display:inline-block;padding:2px 7px;border-radius:999px;background:#FFD400;color:#0F1222;font:700 10px/14px ' + k.sans + ';letter-spacing:.08em;text-transform:uppercase">Beta</span></td>' +
    '</tr></table></td></tr>' +
    '<tr><td style="padding:28px 32px 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' +
    '<tr><td style="font:600 12px/16px ' + k.sans + ';letter-spacing:.1em;text-transform:uppercase;color:' + k.muted + ';padding-bottom:8px">' + esc_(m.eyebrow) + '</td></tr>' +
    '<tr><td style="font:600 28px/34px ' + k.serif + ';color:' + k.ink + ';letter-spacing:-.01em;padding-bottom:10px">' + esc_(m.title) + '</td></tr>' +
    '<tr><td style="font:16px/24px ' + k.sans + ';color:' + k.ink + '">' + esc_(m.intro) + '</td></tr>' +
    (m.creds
      // Welcome email: sign-in first, then the button, how it works and the beta basics.
      ? creds + cta + steps + more + rowsTitle + '<tr><td style="padding-top:8px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + rows + '</table></td></tr>' + note
      : code + '<tr><td style="padding-top:20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">' + rows + '</table></td></tr>' + cta + note) +
    '</table></td></tr></table>' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td style="padding:20px 32px;font:12px/18px ' + k.sans + ';color:' + k.muted + ';text-align:center">' +
    '<strong style="color:' + k.ink + '">Print4you</strong> · Print anything. Collect nearby.<br>' + esc_(why) + '</td></tr></table>' +
    '</td></tr></table></body></html>';
}

function emailText_(m) {
  const lines = [m.title, '', m.intro, ''];
  if (m.code) lines.push('PICKUP CODE: ' + m.code, 'Show this at the station.', '');
  if (m.creds) lines.push('Username: ' + m.creds.username, 'Password: sent to you separately (we never email passwords)', '');
  if (m.creds && m.cta) lines.push(m.cta.label + ': ' + m.cta.href, '');
  if (m.steps) { lines.push('How it works'); m.steps.forEach((st, i) => lines.push((i + 1) + '. ' + st[0] + ': ' + st[1])); lines.push(''); }
  if (m.more) lines.push(m.more.lead + ' ' + m.more.text + ': ' + m.more.href, '');
  (m.rows || []).forEach((r) => lines.push(r[0] + ': ' + r[1]));
  if (m.cta && !m.creds) lines.push('', m.cta.label + ': ' + m.cta.href);
  if (m.note) lines.push('', m.note);
  lines.push('', '—', 'Print4you · Print anything. Collect nearby.');
  return lines.join('\n');
}
// EMAIL TEMPLATES END

// ---------------------------------------------------------------------------
// Daily clean-up: finished orders' files go to the Drive bin; old sessions are dropped
// ---------------------------------------------------------------------------
function cleanupFiles() {
  const cutoff = Date.now() - KEEP_FILES_DAYS * 86400000;
  rows_('Orders').forEach((o) => {
    if (!o.fileId || o.fileId === 'deleted') return;
    const doneAt = o.stage === 'collected' ? o.collectedAt : o.stage === 'cancelled' ? o.cancelledAt : '';
    if (!doneAt || Date.parse(doneAt) > cutoff) return;
    try { DriveApp.getFileById(o.fileId).setTrashed(true); } catch (e) { /* already gone */ }
    setCells_('Orders', ORDER_COLS, o._row, { fileId: 'deleted' });
  });
  const props = PropertiesService.getScriptProperties();
  const all = props.getProperties();
  Object.keys(all).forEach((k) => {
    if (k.indexOf('S_') !== 0) return;
    try { if (JSON.parse(all[k]).exp < Date.now()) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); }
  });
}
