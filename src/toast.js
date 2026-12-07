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

