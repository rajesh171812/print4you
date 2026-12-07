import React, { useEffect, useState } from 'react';
import { getScreen, screenSize, setNavigator } from './dc.jsx';

function readRoute() {
  const m = window.location.hash.match(/^#\/s\/([A-Za-z0-9_]+)/);
  return m && getScreen(m[1]) ? m[1] : null;
}

function useViewport() {
  const [vp, setVp] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return vp;
}

function ScreenView({ name }) {
  const vp = useViewport();
  const Screen = getScreen(name);
  const size = screenSize(name);
  const W = 390, H = 844;
  const scale = Math.min(vp.w / W, vp.h / H);
  const roomForLink = vp.w - W * scale > 280;
  useEffect(() => { document.title = 'Print4you prototype'; }, [name]);
  return (
    <div className="stage">
      {roomForLink && <a className="all-link" href="#/">← All scenarios</a>}
      <div className="device" style={{ width: W, height: H, transform: `scale(${scale})` }}>
        <div className="device-scroll" key={name}>
          <div style={{ width: W, minHeight: size.height || H, position: 'relative' }}>
            <Screen />
          </div>
        </div>
      </div>
    </div>
  );
}

function ScenariosView() {
  const Scenarios = getScreen('Scenarios');
  useEffect(() => { document.title = 'Print4you prototype · scenarios'; }, []);
  return <div className="scenarios"><Scenarios /></div>;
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
