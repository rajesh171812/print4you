// Print4you Mac helper
//
// Runs quietly on the station Mac. Every few seconds it tells the Print4you backend "I'm here"
// (that keeps the station Open), reports the printer's status, and prints any order the owner
// has approved, with that order's pages, copies, colour and 2-sided settings.
//
// It only uses what every Mac already has: JavaScript for Automation (osascript), curl,
// the Mac's print system (lp, lpstat, lpoptions, cancel) and the Keychain.
//
//   osascript -l JavaScript print4you-helper.js run              keep running (what the login item does)
//   osascript -l JavaScript print4you-helper.js login <user>     sign in (password from P4Y_PASSWORD)
//   osascript -l JavaScript print4you-helper.js printers         list printers
//   osascript -l JavaScript print4you-helper.js status           one check-in, then show what it sees
//   osascript -l JavaScript print4you-helper.js test-page        print a test page on the chosen printer
//
// The same file also runs under Node for automated tests (P4Y_HOME points it at a test folder).

var VERSION = '1.1.0';
var BEAT_SECONDS = 10;          // how often it checks in
var STUCK_MINUTES = 10;         // a job still waiting after this long is reported to the owner

// ---------------------------------------------------------------------------
// Platform: macOS (JXA) or Node (tests)
// ---------------------------------------------------------------------------
var IS_JXA = typeof ObjC !== 'undefined' && typeof Application !== 'undefined';
var P = IS_JXA ? jxaPlatform() : nodePlatform();

function jxaPlatform() {
  ObjC.import('Foundation');
  var app = Application.currentApplication();
  app.includeStandardAdditions = true;
  return {
    sh: function (cmd) {
      try { return { ok: true, out: app.doShellScript(cmd, { alteringLineEndings: false }) }; }
      catch (e) { return { ok: false, out: String(e.message || e) }; }
    },
    read: function (path) {
      var s = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
      return s.isNil() ? null : ObjC.unwrap(s);
    },
    write: function (path, text) { $(text).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null); },
    writeBase64: function (path, b64) {
      var d = $.NSData.alloc.initWithBase64EncodedStringOptions(b64, 1); // 1 = ignore unknown characters
      return !d.isNil() && d.writeToFileAtomically(path, true);
    },
    // Read the environment as a plain object: $.getenv() crashes when a variable is not set.
    env: function (k) {
      var all = ObjC.deepUnwrap($.NSProcessInfo.processInfo.environment) || {};
      return all[k] ? String(all[k]) : '';
    },
    home: function () { return ObjC.unwrap($.NSHomeDirectory()); },
    sleep: function (s) { delay(s); },
    print: function (msg) { console.log(msg); } // osascript writes console.log to stderr, which launchd saves to the log
  };
}

function nodePlatform() {
  var cp = require('child_process'), fs = require('fs');
  return {
    sh: function (cmd) {
      try { return { ok: true, out: cp.execSync(cmd, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env }) }; }
      catch (e) { return { ok: false, out: String((e.stderr || '') + (e.stdout || '') || e.message) }; }
    },
    read: function (path) { try { return fs.readFileSync(path, 'utf8'); } catch (e) { return null; } },
    write: function (path, text) { fs.writeFileSync(path, text); },
    writeBase64: function (path, b64) { fs.writeFileSync(path, Buffer.from(b64, 'base64')); return true; },
    env: function (k) { return process.env[k] || ''; },
    home: function () { return process.env.P4Y_HOME || require('os').homedir(); },
    sleep: function (s) { cp.execSync('sleep ' + Number(s)); },
    print: function (msg) { console.log(msg); }
  };
}

// ---------------------------------------------------------------------------
// Files, settings and the saved sign-in
// ---------------------------------------------------------------------------
var BIN = P.env('P4Y_BIN') || '/usr/bin'; // tests point this at stand-in print commands
function q(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
var DIR = P.env('P4Y_DIR') || (P.home() + '/Library/Application Support/Print4you');
var TMP = DIR + '/tmp';
var CONFIG = DIR + '/config.json';
var STATE = DIR + '/state.json';
P.sh('mkdir -p ' + q(TMP) + ' && chmod 700 ' + q(DIR) + ' ' + q(TMP));

function readJson(path, fallback) {
  var t = P.read(path);
  if (!t) return fallback;
  try { return JSON.parse(t); } catch (e) { return fallback; }
}
function config() { return readJson(CONFIG, {}); }
function saveConfig(c) { P.write(CONFIG, JSON.stringify(c, null, 2)); }
function loadState() { var s = readJson(STATE, null); return s && s.jobs ? s : { jobs: {}, outbox: [] }; }
function saveState(s) { P.write(STATE, JSON.stringify(s)); }

function log(msg) { P.print(new Date().toISOString().replace('T', ' ').slice(0, 19) + '  ' + msg); }

var KEYCHAIN_SERVICE = 'Print4you helper';
function getSession() {
  if (!IS_JXA) return P.read(DIR + '/session.test') || '';
  var r = P.sh('/usr/bin/security find-generic-password -a print4you -s ' + q(KEYCHAIN_SERVICE) + ' -w');
  return r.ok ? r.out.trim() : '';
}
function setSession(token) {
  if (!IS_JXA) { P.write(DIR + '/session.test', token); return; }
  P.sh('/usr/bin/security add-generic-password -U -a print4you -s ' + q(KEYCHAIN_SERVICE) + ' -l ' + q('Print4you helper sign-in') + ' -w ' + q(token));
}

// ---------------------------------------------------------------------------
// Talking to the backend (curl; follows Google's redirect the way a browser does)
// ---------------------------------------------------------------------------
function api(action, body, session) {
  var c = config();
  if (!c.api) throw err('setup', 'No backend address set. Run the installer again.');
  body = body || {};
  body.action = action;
  body.session = session === undefined ? getSession() : session;
  var req = TMP + '/req-' + Date.now() + '.json', out = TMP + '/resp-' + Date.now() + '.json';
  P.write(req, JSON.stringify(body));
  var r = P.sh('/usr/bin/curl -sS -L --max-time 120 -H ' + q('Content-Type: text/plain;charset=utf-8') +
    ' --data-binary @' + q(req) + ' -o ' + q(out) + ' -w %{http_code} ' + q(c.api));
  P.sh('rm -f ' + q(req)); // may hold a password
  if (!r.ok) { P.sh('rm -f ' + q(out)); throw err('network', 'Can’t reach the Print4you backend (' + r.out.trim().slice(0, 120) + ')'); }
  var text = P.read(out);
  P.sh('rm -f ' + q(out));
  var data;
  try { data = JSON.parse(text); } catch (e) { throw err('network', 'The backend sent an unexpected answer (HTTP ' + r.out.trim() + ').'); }
  if (!data.ok) throw err(data.error || 'server', data.message || 'The backend refused the request.');
  return data;
}
function err(code, message) { var e = new Error(message); e.code = code; return e; }

// ---------------------------------------------------------------------------
// The printer
// ---------------------------------------------------------------------------
function listPrinters() {
  var r = P.sh(BIN + '/lpstat -e');
  var names = r.ok ? r.out.split('\n').map(function (s) { return s.trim(); }).filter(Boolean) : [];
  var d = P.sh(BIN + '/lpstat -d');
  var m = d.ok && d.out.match(/destination:\s*(\S+)/);
  return { names: names, def: m ? m[1] : '' };
}

// Problems macOS reports for a printer, in plain words. First match wins.
var REASONS = [
  [/media-empty|out of paper|no paper/i, 'Out of paper'],
  [/media-jam|paper jam/i, 'Paper jam'],
  [/door-open|cover-open|cover is open/i, 'A printer cover is open'],
  [/marker-supply-empty|ink.*empty|out of ink/i, 'Out of ink'],
  [/offline(?!-report)|not responding|unable to (locate|connect)|connecting-to-device|timed-out|not connected|looking for printer/i, 'Printer is off or not connected']
];

function printerStatus(name) {
  if (!name) return { name: '', state: 'error', message: 'No printer chosen. Run the installer again.' };
  var r = P.sh(BIN + '/lpstat -l -p ' + q(name));
  if (!r.ok) return { name: name, state: 'error', message: 'This Mac can’t find the printer “' + name + '”' };
  var text = r.out;
  var state = /disabled/.test(text) ? 'stopped' : /now printing/.test(text) ? 'printing' : 'idle';
  var message = '';
  for (var i = 0; i < REASONS.length; i++) {
    if (REASONS[i][0].test(text)) { message = REASONS[i][1]; state = state === 'printing' ? 'printing' : 'error'; break; }
  }
  if (state === 'stopped' && !message) message = 'Printing is paused on the Mac. Open System Settings → Printers & Scanners → your printer → Resume.';
  if (state === 'stopped' && message) message += '. Then resume the printer on the Mac.';
  if (!message && /marker-supply-low|ink.*low/i.test(text)) message = 'Ink is low';
  return { name: name, state: state, message: message };
}

// Works out how this printer's driver names the colour and 2-sided settings.
function printOptions(name, job) {
  var r = P.sh(BIN + '/lpoptions -p ' + q(name) + ' -l');
  var lines = r.ok ? r.out.split('\n') : [];
  function pick(keyRe, choiceRe) {
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/^([^\/:]+)\/[^:]*:\s*(.*)$/);
      if (!m || !keyRe.test(m[1])) continue;
      var choices = m[2].split(/\s+/).map(function (c) { return c.replace(/^\*/, ''); });
      for (var j = 0; j < choices.length; j++) if (choiceRe.test(choices[j])) return m[1] + '=' + choices[j];
    }
    return '';
  }
  var opts = [];
  // Standard settings every modern Mac print queue understands…
  opts.push('print-color-mode=' + (job.color ? 'color' : 'monochrome'));
  opts.push('sides=' + (job.duplex ? 'two-sided-long-edge' : 'one-sided'));
  // …plus the driver's own names for the same settings, when it has them.
  var c = job.color ? pick(/color|colour|colr/i, /^(rgb|color|colour|cmyk|on|true)$/i) : pick(/color|colour|colr/i, /gray|grey|mono|black|bw|off/i);
  if (c) opts.push(c);
  var d = job.duplex ? pick(/duplex|2.?sided|two.?sided|dspr/i, /notumble|long/i) : pick(/duplex|2.?sided|two.?sided|dspr/i, /^(none|off|one)/i);
  if (d) opts.push(d);
  // Paper size: US Letter unless the customer chose Legal (older orders may say A4), in standard and driver names.
  var paper = (job.paper === 'Legal' || job.paper === 'A4') ? job.paper : 'Letter';
  opts.push('media=' + paper);
  var ps = pick(/^(PageSize|PageRegion|media)$/i, paper === 'A4' ? /^A4$/i : paper === 'Legal' ? /^(Legal|na_legal)/i : /^(Letter|na_letter|US.?Letter)/i);
  if (ps && ps.indexOf('media=') !== 0) opts.push(ps);
  // Scale: fit to the printable area (default), actual size (100%), or fill the page (photos; edges cropped).
  if (job.scale === 'actual') opts.push('print-scaling=none');
  else if (job.scale === 'fill') opts.push('print-scaling=fill');
  else { opts.push('print-scaling=fit'); opts.push('fit-to-page'); }
  // Orientation: automatic unless the customer picked one.
  if (job.orient === 'portrait') opts.push('orientation-requested=3');
  else if (job.orient === 'landscape') opts.push('orientation-requested=4');
  if (!/^image\//.test(job.mime) && job.pages) opts.push('page-ranges=' + job.pages);
  opts.push('collate=true');
  return opts;
}

function sendToPrinter(name, job, path) {
  var cmd = BIN + '/lp -d ' + q(name) + ' -n ' + Number(job.copies || 1) + ' -t ' + q(job.num + ' ' + job.file);
  printOptions(name, job).forEach(function (o) { cmd += ' -o ' + q(o); });
  cmd += ' ' + q(path);
  var r = P.sh(cmd);
  var m = r.ok && r.out.match(/request id is (\S+)/);
  return m ? { ok: true, id: m[1] } : { ok: false, message: (r.out || 'The Mac refused the print job').trim().slice(0, 140) };
}

function cupsJobs(name, which) {
  var r = P.sh(BIN + '/lpstat -W ' + which + ' -o ' + q(name));
  if (!r.ok) return [];
  return r.out.split('\n').map(function (l) { return l.split(/\s+/)[0]; }).filter(Boolean);
}

// ---------------------------------------------------------------------------
// One check-in
// ---------------------------------------------------------------------------
function tick() {
  var c = config();
  var st = loadState();
  var printer = printerStatus(c.printer);

  // Follow jobs already handed to the Mac's print queue.
  var pending = null;
  Object.keys(st.jobs).forEach(function (id) {
    var j = st.jobs[id];
    if (j.state !== 'queued') return;
    if (!pending) pending = cupsJobs(c.printer, 'not-completed');
    if (pending.indexOf(j.cups) < 0) {
      j.state = 'printed';
      st.outbox.push({ id: id, state: 'printed' });
      log('Printed ' + j.num + ' (' + j.cups + ')');
    } else if (printer.message && printer.state !== 'idle' && j.note !== printer.message) {
      j.note = printer.message;
      st.outbox.push({ id: id, state: 'queued', message: 'Waiting at the printer: ' + printer.message });
    } else if (!j.stuck && Date.now() - j.at > STUCK_MINUTES * 60000) {
      j.stuck = true;
      st.outbox.push({ id: id, state: 'queued', message: 'Still waiting at the printer after ' + STUCK_MINUTES + ' minutes' });
    }
  });
  saveState(st);

  var reply;
  try {
    reply = api('helperBeat', { printer: printer, jobs: st.outbox.slice(0, 20), version: VERSION });
  } catch (e) {
    log('Check-in failed: ' + e.message);
    return { ok: false, error: e };
  }
  st.outbox = st.outbox.slice(20);

  // Orders cancelled while at the printer: take them out of the Mac's queue.
  (reply.stop || []).forEach(function (id) {
    var j = st.jobs[id];
    if (j && j.cups && j.state === 'queued') P.sh(BIN + '/cancel ' + q(j.cups));
    if (j) j.state = 'stopped';
    st.outbox.push({ id: id, state: 'stopped' });
    log('Stopped ' + (j ? j.num : id) + ' (cancelled by the owner)');
  });

  // Approved orders: download and print each one once.
  (reply.jobs || []).forEach(function (job) {
    var known = st.jobs[job.id];
    var attempt = Number(job.attempt) || 1;
    if (known && (known.attempt || 1) === attempt && known.state !== 'failed' && known.state !== 'stopped') {
      // Already printed or queued here (an earlier report was lost): just report it again.
      st.outbox.push({ id: job.id, state: known.state });
      return;
    }
    st.outbox.push({ id: job.id, state: 'sending' });
    var res = printJob(c.printer, job, printer);
    st.jobs[job.id] = { num: job.num, cups: res.id || '', state: res.ok ? 'queued' : 'failed', at: Date.now(), attempt: attempt };
    st.outbox.push(res.ok ? { id: job.id, state: 'queued', message: 'Sent to ' + c.printer } : { id: job.id, state: 'failed', message: res.message });
    log(res.ok ? 'Sent ' + job.num + ' to the printer (' + res.id + ')' : 'Could not print ' + job.num + ': ' + res.message);
  });

  // Report what just happened straight away instead of at the next check-in.
  if (st.outbox.length && (reply.jobs || []).length + (reply.stop || []).length) {
    saveState(st);
    try { api('helperBeat', { printer: printerStatus(c.printer), jobs: st.outbox.slice(0, 20), version: VERSION }); st.outbox = st.outbox.slice(20); }
    catch (e) { log('Report failed, will retry: ' + e.message); }
  }

  // Forget finished jobs after a day.
  Object.keys(st.jobs).forEach(function (id) {
    if (st.jobs[id].state !== 'queued' && Date.now() - st.jobs[id].at > 86400000) delete st.jobs[id];
  });
  saveState(st);
  return { ok: true, reply: reply, printer: printer };
}

function printJob(name, job, printer) {
  if (printer.state === 'error' && /find the printer/.test(printer.message)) return { ok: false, message: printer.message };
  var file;
  try { file = api('helperFile', { id: job.id }); } catch (e) { return { ok: false, message: e.message }; }
  var ext = /pdf/.test(file.mime) ? '.pdf' : /png/.test(file.mime) ? '.png' : /webp/.test(file.mime) ? '.webp' : '.jpg';
  var path = TMP + '/' + job.id + ext;
  if (!P.writeBase64(path, file.data)) return { ok: false, message: 'Could not save the file on the Mac' };
  var res = sendToPrinter(name, job, path);
  // The Mac's print system keeps its own copy once the job is queued; remove ours.
  P.sh('rm -f ' + q(path));
  return res;
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------
function cmdRun() {
  log('Print4you helper ' + VERSION + ' started. Printer: ' + (config().printer || '(none)'));
  // Keep the Mac from going to sleep while the helper runs (the screen may still turn off).
  if (IS_JXA && config().keepAwake !== false) P.sh('/usr/bin/caffeinate -i -w ' + P.sh('echo $PPID').out.trim() + ' >/dev/null 2>&1 &');
  var authWarned = false;
  var maxTicks = Number(P.env('P4Y_TICKS') || 0); // tests only
  for (var n = 0; !maxTicks || n < maxTicks; n++) {
    var r = tick();
    if (!r.ok && r.error && (r.error.code === 'auth' || r.error.code === 'deactivated')) {
      if (!authWarned) log('The station sign-in has expired. Run the installer again to sign in.');
      authWarned = true;
      P.sleep(60);
      continue;
    }
    authWarned = false;
    P.sleep(Number(P.env('P4Y_BEAT') || BEAT_SECONDS));
  }
}

function cmdLogin(username) {
  var password = P.env('P4Y_PASSWORD');
  var data = api('login', { username: username, password: password, device: 'helper' }, '');
  setSession(data.session);
  return 'Signed in as ' + data.me.name + ' (' + data.me.username + ').';
}

function cmdPrinters() {
  var p = listPrinters();
  if (!p.names.length) return 'No printers found. Add your printer in System Settings → Printers & Scanners first.';
  return p.names.map(function (n, i) { return (i + 1) + ') ' + n + (n === p.def ? '   (default)' : ''); }).join('\n');
}

function cmdStatus() {
  // Only looks: printing stays with the running helper, so nothing can be printed twice.
  var c = config();
  var r = { printer: printerStatus(c.printer) };
  try { r.reply = api('helperBeat', { printer: r.printer, jobs: [], version: VERSION }); r.ok = true; }
  catch (e) { r.ok = false; r.error = e; }
  var lines = ['Printer: ' + (c.printer || '(none)') + ' · ' + (r.printer ? r.printer.state + (r.printer.message ? ' · ' + r.printer.message : '') : '?')];
  if (!r.ok) lines.push('Backend: ' + r.error.message);
  else {
    lines.push('Backend: connected');
    lines.push('Station: ' + (r.reply.open ? 'Open' : 'Closed' + (r.reply.closedBy === 'owner' ? ' (closed in the station app)' : '')));
    lines.push('Beta limits: ' + r.reply.limits.pages + ' pages, ' + r.reply.limits.copies + ' copies per order');
  }
  return lines.join('\n');
}

function cmdTestPage() {
  var c = config();
  var path = TMP + '/test-page.txt';
  P.write(path, '\n\n    Print4you\n\n    Test page from the Mac helper\n    Printer: ' + c.printer + '\n    ' + new Date().toString() + '\n\n    If you can read this, the station is ready to print.\n');
  var r = sendToPrinter(c.printer, { num: 'Print4you', file: 'test page', copies: 1, color: false, duplex: false, mime: 'text/plain', pages: '' }, path);
  return r.ok ? 'Test page sent (' + r.id + ').' : 'The test page could not be printed: ' + r.message;
}

function main(argv) {
  var cmd = argv[0] || 'run';
  try {
    if (cmd === 'run') return cmdRun();
    if (cmd === 'login') return cmdLogin(argv[1] || '');
    if (cmd === 'printers') return cmdPrinters();
    if (cmd === 'status') return cmdStatus();
    if (cmd === 'test-page') return cmdTestPage();
    if (cmd === 'set') { var c = config(); c[argv[1]] = argv[2]; saveConfig(c); return 'Saved.'; }
    return 'Unknown command: ' + cmd;
  } catch (e) {
    return 'ERROR: ' + e.message;
  }
}

// macOS: osascript calls run(argv). Node: called directly.
function run(argv) { return main(argv.map ? argv.map(String) : []); }
if (!IS_JXA && typeof module !== 'undefined' && require.main === module) {
  var out = main(process.argv.slice(2));
  if (out) console.log(out);
}
if (!IS_JXA && typeof module !== 'undefined') module.exports = { main: main, tick: tick, printOptions: printOptions, printerStatus: printerStatus };
