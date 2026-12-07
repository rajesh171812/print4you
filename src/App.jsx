import React, { useEffect, useState } from 'react';
import { getScreen, setNavigator } from './dc.jsx';
import { toast } from './toast.js';
if (typeof window !== 'undefined') window.__p4yToast = toast;

function readRoute() {
  const m = window.location.hash.match(/^#\/s\/([A-Za-z0-9_]+)/);
  return m && getScreen(m[1]) ? m[1] : null;
}

function ScreenView({ name }) {
  const Screen = getScreen(name);
  useEffect(() => { document.title = 'Print4you prototype'; }, [name]);
  return (
    <div className="stage">
      <a className="all-link" href="#/">← All scenarios</a>
      <div className="device" key={name}>
        <Screen __fill />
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
