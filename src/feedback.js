// Tester feedback, inside the app: a bottom sheet with a 1–5 rating and two questions.
// It sends to the same backend "feedback" action as the welcome page, so every answer lands
// on the sheet's Feedback tab and in the feedback inbox. In the demo (no backend) it opens a
// pre-filled email instead.
import { toast } from './toast.js';

const MAIL = 'print4you.beta@gmail.com';
const ASKED = 'p4y-fb-asked-v1';

function mailto(d) {
  const body = 'Overall: ' + (d.rating || '-') + '/5\n\nConfusing, slow or broken:\n' + (d.confusing || '') +
    '\n\nWould change or add:\n' + (d.change || '') + (d.context ? '\n\n(' + d.context + ')' : '');
  return 'mailto:' + MAIL + '?subject=' + encodeURIComponent('Feedback' + (d.rating ? ' · ' + d.rating + '/5' : '')) + '&body=' + encodeURIComponent(body);
}

function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  Object.keys(attrs || {}).forEach((k) => {
    if (k === 'text') n.textContent = attrs[k];
    else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), attrs[k]);
    else n.setAttribute(k, attrs[k]);
  });
  (kids || []).forEach((c) => n.appendChild(c));
  return n;
}

export function openFeedback(opts) {
  opts = opts || {};
  const P4Y = typeof window !== 'undefined' ? window.P4Y : null;
  const host = document.querySelector('.device') || document.body;
  const old = document.getElementById('p4y-fb');
  if (old) old.remove();
  const signedIn = !!(P4Y && P4Y.me && P4Y.me());
  const canSend = !!(P4Y && P4Y.sendFeedback);

  const err = el('p', { class: 'fb-err', role: 'alert' });
  const rate = el('div', { class: 'fb-rate', role: 'radiogroup', 'aria-label': 'How was it overall? 1 is frustrating, 5 is loved it' });
  let rating = 0;
  const pills = [1, 2, 3, 4, 5].map((v) => el('button', { type: 'button', role: 'radio', 'aria-checked': 'false', text: String(v), onclick: () => {
    rating = v;
    pills.forEach((p, i) => { p.setAttribute('aria-checked', String(i + 1 === v)); });
  } }));
  pills.forEach((p) => rate.appendChild(p));
  const q1 = el('textarea', { id: 'fb-q1', maxlength: '2000', placeholder: 'For example: I couldn’t find where to choose paper size' });
  const q2 = el('textarea', { id: 'fb-q2', maxlength: '2000', placeholder: 'For example: show the station’s hours' });
  const name = el('input', { id: 'fb-name', type: 'text', maxlength: '80', autocomplete: 'name' });
  const mail = el('input', { id: 'fb-mail', type: 'email', maxlength: '120', autocomplete: 'email' });
  const send = el('button', { type: 'submit', class: 'fb-send', text: 'Send feedback' });

  const close = () => { sheet.classList.add('out'); setTimeout(() => sheet.remove(), 220); };
  const form = el('form', { class: 'fb-card', novalidate: '' }, [
    el('div', { class: 'fb-grab', 'aria-hidden': 'true' }),
    el('div', { class: 'fb-head' }, [
      el('div', {}, [el('h2', { id: 'fb-title', text: opts.title || 'Share your feedback' }), el('p', { text: opts.lead || 'Honest beats polite. Every answer shapes what gets fixed next.' })]),
      el('button', { type: 'button', class: 'fb-x', 'aria-label': 'Close', text: '×', onclick: close })
    ]),
    el('p', { class: 'fb-label', text: 'How was it overall?' }), rate,
    el('div', { class: 'fb-scale' }, [el('span', { text: 'Frustrating' }), el('span', { text: 'Loved it' })]),
    el('label', { for: 'fb-q1', class: 'fb-label', text: 'What was confusing, slow or broken?' }), q1,
    el('label', { for: 'fb-q2', class: 'fb-label', text: 'Anything you’d change or add?' }), q2
  ].concat(signedIn ? [] : [el('div', { class: 'fb-two' }, [
    el('div', {}, [el('label', { for: 'fb-name', class: 'fb-label', text: 'Your name' }), name]),
    el('div', {}, [el('label', { for: 'fb-mail', class: 'fb-label', text: 'Email (optional)' }), mail])
  ])]).concat([err, send]));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    err.textContent = '';
    const d = { rating: rating || '', confusing: q1.value.trim(), change: q2.value.trim(), name: name.value.trim(), email: mail.value.trim(),
      source: 'app', page: opts.context || (window.location.hash || '').replace('#/s/', '') || 'app', device: navigator.userAgent.slice(0, 180), context: opts.context || '' };
    if (!d.rating && !d.confusing && !d.change) { err.textContent = 'Add a rating or a few words first.'; return; }
    if (!canSend) { window.location.href = mailto(d); close(); return; }
    send.disabled = true; send.textContent = 'Sending…';
    try {
      await P4Y.sendFeedback(d);
      close();
      toast('Thanks! Your feedback was sent.');
    } catch (x) {
      err.textContent = ((x && x.message && x.message.length < 120) ? x.message : 'That didn’t send.') + ' ';
      err.appendChild(el('a', { href: mailto(d), text: 'Email it instead' }));
      send.disabled = false; send.textContent = 'Send feedback';
    }
  });

  const sheet = el('div', { id: 'p4y-fb', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fb-title' }, [form]);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
  sheet.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  host.appendChild(sheet);
  setTimeout(() => (pills[0] && pills[0].focus()), 50);
}

// Once per collected order, a gentle nudge to say how it went.
export function askAfterPickup(order) {
  try {
    const asked = JSON.parse(localStorage.getItem(ASKED) || '[]');
    if (asked.indexOf(order.id) >= 0) return;
    asked.push(order.id);
    localStorage.setItem(ASKED, JSON.stringify(asked.slice(-50)));
  } catch (e) { return; }
  setTimeout(() => openFeedback({ title: 'How did it go?', lead: 'You just collected ' + (order.file || 'your print') + '. A minute of feedback helps a lot.', context: 'after pickup · ' + (order.num || order.id) }), 1200);
}
