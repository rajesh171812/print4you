// After `vite build`: gives the static welcome page (public/welcome) the backend address,
// so its feedback form can send to the same Apps Script as the app. Without VITE_P4Y_API
// the form falls back to opening a pre-filled email.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const file = 'dist/welcome/index.html';
if (existsSync(file)) {
  const api = String(process.env.VITE_P4Y_API || '').trim();
  const safe = /^https:\/\/script\.google\.com\/[\w\-./]+$/.test(api) ? api : '';
  writeFileSync(file, readFileSync(file, 'utf8').replace(/__P4Y_API__/g, safe));
  console.log(safe ? 'welcome page: feedback form will send to the backend' : 'welcome page: no backend address, feedback form will use email');
}
