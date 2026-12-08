import React, { useEffect, useState } from 'react';
import { getScreen, setNavigator, appTheme } from './dc.jsx';
import P4Y from './store.js';
import { toast, banner } from './toast.js';
if (typeof window !== 'undefined') {
  window.__p4yToast = toast;
  // Confirmation of the person's own action, in the Notifications banner style.
  // Shown a moment later so it lands on the screen the action leads to.
  window.__p4yNotice = (n, href) => setTimeout(() => banner(n, href ? () => { window.location.hash = '#/s/' + href; } : null), 80);
}

function readRoute() {
  const m = window.location.hash.match(/^#\/s\/([A-Za-z0-9_]+)/);
  return m && getScreen(m[1]) ? m[1] : null;
}

const BG = { onyx: '#F6F4EF', midnight: '#0E1115', sage: '#F2F3EE', navy: '#F4F5F7' };

function ScreenView({ name }) {
  const Screen = getScreen(name);
  const [, bump] = useState(0);
  useEffect(() => P4Y.subscribe(() => bump((n) => n + 1)), []);
  const theme = appTheme();
  useEffect(() => { document.title = 'Print4you prototype'; }, [name]);
  return (
    <div className="stage">
      <a className="all-link" href="#/">← All scenarios</a>
      <div className="device" key={name} style={theme ? { background: BG[theme] } : undefined}>
        <Screen __fill {...(theme ? { theme } : {})} />
      </div>
    </div>
  );
}

function ScenariosView() {
  const Scenarios = getScreen('Scenarios');
  useEffect(() => { document.title = 'Print4you prototype · scenarios'; }, []);
  return (
    <div className="scenarios">
      <Scenarios />
      <button className="reset-demo" onClick={() => { window.P4Y.reset(); window.__p4yToast && window.__p4yToast('Demo orders reset'); }}>Reset demo orders</button>
    </div>
  );
}

export default function App() {
  const [route, setRoute] = useState(readRoute());
  useEffect(() => {
    setNavigator((name) => { window.location.hash = '#/s/' + name; });
    const on = () => { setRoute(readRoute()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route ? <ScreenView name={route} /> : <ScenariosView />;
}
