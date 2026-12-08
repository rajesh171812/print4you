let toastTimer = null;

export function toast(msg) {
  let el = document.getElementById('p4y-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'p4y-toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.className = 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, 2600);
}


// In-app notification banner, matching the Notifications design (Notify · banner).
const ICONS = {
  warn: 'M12 3l10 18H2z M12 10v4 M12 17.5h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  printer: 'M6 9V3h12v6 M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2 M6 14h12v7H6z',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z M12 7v5l3 2',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6',
  plus: 'M12 5v14 M5 12h14'
};
const BG = { warn: '#B5483B', ok: '#2F7D4F', amber: '#A35A1C', info: '#151515' };
let bannerTimer = null;

export function banner(n, onOpen) {
  const host = document.querySelector('.device') || document.body;
  let el = document.getElementById('p4y-banner');
  if (el) el.remove();
  el = document.createElement('a');
  el.id = 'p4y-banner';
  el.setAttribute('role', 'status');
  el.href = '#';
  const bg = BG[n.kind] || BG.info;
  el.style.background = bg;
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('width', '20'); icon.setAttribute('height', '20'); icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('fill', 'none'); icon.setAttribute('stroke', '#FFFFFF'); icon.setAttribute('stroke-width', '2');
  icon.setAttribute('stroke-linecap', 'round'); icon.setAttribute('stroke-linejoin', 'round'); icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[n.icon] || ICONS.check);
  icon.appendChild(path);
  const box = document.createElement('span'); box.className = 'b-icon'; box.appendChild(icon);
  const text = document.createElement('span'); text.className = 'b-text';
  const t = document.createElement('span'); t.className = 'b-title'; t.textContent = n.title;
  const b = document.createElement('span'); b.className = 'b-body'; b.textContent = n.body;
  text.appendChild(t); text.appendChild(b);
  const cta = document.createElement('span'); cta.className = 'b-cta'; cta.style.color = bg;
  cta.textContent = n.title.indexOf('Ready') === 0 ? 'Show' : n.icon === 'printer' ? 'Track' : 'View';
  el.appendChild(box); el.appendChild(text); el.appendChild(cta);
  const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  el.addEventListener('click', (e) => { e.preventDefault(); clearTimeout(bannerTimer); close(); if (onOpen) onOpen(); });
  host.appendChild(el);
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(close, 5200);
}
