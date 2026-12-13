// Sign-in for the beta: username + password created by the station owner.
// No sign-up and no password reset — friends ask the station owner.
// Styled like the prototype's sign-in screen (LuxAuth, navy theme).
import React, { useEffect, useRef, useState } from 'react';
import P4Y from './store.js';
import { getScreen } from './dc.jsx';

const t = { bg: '#F4F5F7', surface: '#FFFFFF', soft: '#E7EAF0', ink: '#111A2C', muted: '#5C6474', line: '#D9DDE5', btn: '#14213D', onBtn: '#F4F5F7', detail: '#14213D', error: '#B5483B' };

const css = `
@keyframes p4yIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
@keyframes p4yShake{0%,100%{transform:none}20%,60%{transform:translateX(-6px)}40%,80%{transform:translateX(6px)}}
.p4y-in:focus{outline:none;border-color:${t.ink} !important;box-shadow:0 0 0 3px ${t.soft}}
`;

function Field({ label, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: t.muted }}>
      {label}
      {children}
    </label>
  );
}

export default function SignIn() {
  const state = P4Y.authState();
  const serverError = P4Y.authError();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [missing, setMissing] = useState('');
  const [shakeKey, setShakeKey] = useState(0);
  const userRef = useRef(null);
  const busy = state === 'checking';
  const error = missing || serverError;

  useEffect(() => { if (state === 'signedOut' && userRef.current) userRef.current.focus(); }, [state]);
  useEffect(() => { if (serverError) setShakeKey((k) => k + 1); }, [serverError]);

  const Logo = getScreen('Logo');
  const submit = (e) => {
    e.preventDefault();
    if (busy) return;
    if (!username.trim() || !password) { setMissing('Enter your username and password.'); setShakeKey((k) => k + 1); return; }
    setMissing('');
    P4Y.signIn(username.trim(), password);
  };
  const input = (bad) => ({
    height: 56, boxSizing: 'border-box', borderRadius: 16, border: `1px solid ${bad ? t.error : t.line}`, background: t.surface,
    padding: '0 18px', font: 'inherit', fontSize: 17, color: t.ink, width: '100%'
  });

  if (state === 'checking' && !username) {
    return (
      <div className="stage"><div className="device" style={{ background: t.bg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: t.muted, fontFamily: 'Geist, Inter, system-ui, sans-serif', fontSize: 15 }}>Signing you in…</div></div>
    );
  }

  return (
    <div className="stage">
      <style>{css}</style>
      <div className="device" style={{ background: t.bg }}>
        <form onSubmit={submit} noValidate style={{ height: '100%', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', padding: '16px 24px 30px', color: t.ink, fontFamily: 'Geist, Inter, system-ui, sans-serif' }}>
          <div style={{ height: 44, display: 'flex', alignItems: 'center' }}>
            {Logo ? <Logo variant="wordmark" size={24} theme="navy" ink={t.ink} /> : <strong>Print4you</strong>}
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', animation: 'p4yIn .35s ease-out both' }}>
            <div style={{ flex: 1 }} />
            <h1 style={{ margin: 0, fontSize: 38, fontWeight: 600, letterSpacing: '-0.045em', lineHeight: 1.02 }}>Print anything.<br />Collect nearby.</h1>
            <div style={{ fontSize: 15, color: t.muted, marginTop: 12, lineHeight: 1.5 }}>Sign in with the username and password you got from the station owner.</div>

            <div key={shakeKey} style={{ marginTop: 26, display: 'flex', flexDirection: 'column', gap: 12, animation: shakeKey ? 'p4yShake .4s ease-in-out' : 'none' }}>
              <Field label="Username">
                <input ref={userRef} aria-label="Username" className="p4y-in" name="username" autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  value={username} onChange={(e) => setUsername(e.target.value)} style={input(!!error)} />
              </Field>
              <Field label="Password">
                <span style={{ position: 'relative', display: 'block' }}>
                  <input aria-label="Password" className="p4y-in" name="password" type={show ? 'text' : 'password'} autoComplete="current-password"
                    value={password} onChange={(e) => setPassword(e.target.value)} style={Object.assign(input(!!error), { paddingRight: 70 })} />
                  <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}
                    style={{ position: 'absolute', right: 6, top: 6, height: 44, padding: '0 12px', border: 0, background: 'none', font: 'inherit', fontSize: 13, color: t.detail }}>{show ? 'Hide' : 'Show'}</button>
                </span>
              </Field>
            </div>

            {error && <div role="alert" style={{ marginTop: 10, fontSize: 13, color: t.error, lineHeight: 1.4, animation: 'p4yIn .3s ease-out both' }}>{error}</div>}

            <button type="submit" disabled={busy}
              style={{ marginTop: 14, height: 56, borderRadius: 16, border: 0, background: t.btn, color: t.onBtn, font: 'inherit', fontSize: 16, fontWeight: 500, opacity: busy ? 0.6 : 1 }}>
              {busy ? 'Signing in…' : state === 'offline' ? 'Try again' : 'Sign in'}
            </button>
            <div style={{ marginTop: 14, fontSize: 14, color: t.muted, lineHeight: 1.5, textAlign: 'center' }}>
              Want access? Email <a href="mailto:print4you.beta@gmail.com?subject=Print4you%20beta%20access" style={{ color: t.ink, fontWeight: 500 }}>print4you.beta@gmail.com</a>
              <br />Forgot your password? Ask the station owner to reset it.
            </div>
            <div style={{ flex: 1.2 }} />
            <div style={{ textAlign: 'center', fontSize: 12, color: t.muted, lineHeight: 1.5 }}>Private beta · invited friends only · pay at the station</div>
          </div>
        </form>
      </div>
    </div>
  );
}
