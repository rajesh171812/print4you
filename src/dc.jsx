// A small renderer for the Print4you design screens (*.dc.html).
// Each screen file holds markup with {{ holes }}, <sc-if>, <sc-for> and
// <dc-import>, plus a `class Component extends DCLogic` script that returns
// the values the markup reads. This file turns that into React components.
import React from 'react';

const rawFiles = import.meta.glob('./screens/*.dc.html', { query: '?raw', import: 'default', eager: true });
import BLOBS from './blobs.js';
import { onPreviewChange } from './preview.js';
import { toast } from './toast.js';
import P4Y from './store.js';
export { toast };

const SOURCES = {};
for (const [path, text] of Object.entries(rawFiles)) {
  SOURCES[path.split('/').pop().replace('.dc.html', '')] = text;
}
const ASSETS = BLOBS;

export const SCREEN_NAMES = Object.keys(SOURCES);

// ---- navigation -----------------------------------------------------------
let inAppSteps = 0;
let navigate = (name) => { inAppSteps += 1; window.location.hash = '#/s/' + name; };
// The customer's chosen theme applies across the customer app; the station app stays on Navy.
export function appTheme() {
  if (typeof window === 'undefined') return null;
  const m = (window.location.hash || '').match(/^#\/s\/([A-Za-z0-9_]+)/);
  if (!m) return null;
  if (/^Owner/.test(m[1])) return 'navy';
  return P4Y.theme();
}
export function setNavigator(fn) { navigate = (name) => { inAppSteps += 1; fn(name); }; }
// Sheets opened straight from another screen close back to it; with nowhere to go back to,
// show the screen underneath instead.
if (typeof window !== 'undefined') {
  window.__p4yBack = (fallback) => {
    if (inAppSteps > 0) { inAppSteps -= 1; window.history.back(); }
    else if (fallback) window.location.replace('#/s/' + fallback);
  };
}

// Controls that are not wired up in this prototype say so, instead of doing nothing.
const PLACEHOLDER = 'Not part of this prototype yet';

function linkTarget(href) {
  if (!href) return null;
  const local = href.match(/^([A-Za-z0-9_]+)\.dc\.html$/);
  if (local && SOURCES[local[1]]) return { screen: local[1] };
  const play = href.match(/#play-([A-Za-z0-9_]+)$/);
  if (play && SOURCES[play[1]]) return { screen: play[1], external: true };
  return null;
}

// ---- values in holes --------------------------------------------------------
const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
const WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;

function lookup(expr, scopes) {
  const e = expr.trim();
  if (e === 'true') return true;
  if (e === 'false') return false;
  if (e === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(e)) return Number(e);
  if (/^(['"]).*\1$/.test(e)) return e.slice(1, -1);
  const parts = e.split('.');
  for (let i = scopes.length - 1; i >= 0; i--) {
    const scope = scopes[i];
    if (scope && Object.prototype.hasOwnProperty.call(scope, parts[0])) {
      let v = scope[parts[0]];
      for (let j = 1; j < parts.length; j++) v = v == null ? undefined : v[parts[j]];
      return v;
    }
  }
  return undefined;
}

function interpolate(text, scopes) {
  return text.replace(HOLE, (_, expr) => {
    const v = lookup(expr, scopes);
    return v == null ? '' : String(v);
  });
}

function attrValue(raw, scopes) {
  const whole = raw.match(WHOLE);
  if (whole) return lookup(whole[1], scopes);
  if (raw.includes('{{')) return interpolate(raw, scopes);
  return raw;
}

// ---- attribute names ------------------------------------------------------
const NAME_MAP = {
  class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly',
  defaultvalue: 'defaultValue', defaultchecked: 'defaultChecked', inputmode: 'inputMode',
  maxlength: 'maxLength', autocomplete: 'autoComplete', autofocus: 'autoFocus',
  colspan: 'colSpan', rowspan: 'rowSpan', crossorigin: 'crossOrigin', srcset: 'srcSet',
  'xlink:href': 'xlinkHref'
};
const camel = (s) => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function reactName(name) {
  const lower = name.toLowerCase();
  if (NAME_MAP[lower]) return NAME_MAP[lower];
  if (/^on[a-z]+$/.test(lower)) {
    const ev = { onclick: 'onClick', onclickcapture: 'onClickCapture', onchange: 'onChange', oninput: 'onInput',
      onscroll: 'onScroll', onkeydown: 'onKeyDown', onkeyup: 'onKeyUp', onfocus: 'onFocus', onblur: 'onBlur',
      onsubmit: 'onSubmit', onpointerdown: 'onPointerDown', onpointerup: 'onPointerUp', onmouseenter: 'onMouseEnter',
      onmouseleave: 'onMouseLeave' }[lower];
    return ev || 'on' + lower.charAt(2).toUpperCase() + lower.slice(3);
  }
  if (lower.startsWith('aria-') || lower.startsWith('data-')) return lower;
  if (name.includes('-')) return camel(name);
  return name;
}

function parseStyle(text) {
  const out = {};
  if (!text) return out;
  let depth = 0, buf = '';
  const decls = [];
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && depth === 0) { decls.push(buf); buf = ''; } else buf += ch;
  }
  decls.push(buf);
  for (const d of decls) {
    const i = d.indexOf(':');
    if (i < 0) continue;
    const prop = d.slice(0, i).trim();
    let val = d.slice(i + 1).trim();
    if (!prop || !val) continue;
    if (val.includes('/_blob/')) val = val.replace(/\/_blob\/([0-9a-f]+)/g, (_, id) => ASSETS[id] || '');
    out[prop.startsWith('--') ? prop : camel(prop)] = val;
  }
  return out;
}

const BOOLEAN_ATTRS = new Set(['disabled', 'checked', 'readOnly', 'required', 'multiple', 'autoFocus', 'hidden', 'open', 'selected']);

// ---- markup to React --------------------------------------------------------
function buildProps(el, scopes, key) {
  const props = { key };
  let href = null;
  for (const attr of Array.from(el.attributes)) {
    const n = attr.name;
    if (n.startsWith('hint-')) continue;
    let v = attrValue(attr.value, scopes);
    const rn = reactName(n);
    if (rn === 'style') {
      props.style = parseStyle(typeof v === 'string' ? v : '');
      // Bottom sheets were drawn for an 844px-tall phone: on shorter screens keep their top in view.
      const st = props.style;
      if (st.position === 'absolute' && /^0(px)?$/.test(String(st.bottom)) && /^\d+px$/.test(String(st.height || ''))) st.maxHeight = 'calc(100% - 24px)';
      continue;
    }
    if (BOOLEAN_ATTRS.has(rn)) { props[rn] = v === '' ? true : !!v && v !== 'false'; continue; }
    if (rn === 'src' && typeof v === 'string' && v.startsWith('/_blob/')) v = ASSETS[v.slice(7)] || '';
    if (rn === 'href') { href = v; }
    props[rn] = v;
  }
  if (el.tagName.toLowerCase() === 'a' && typeof href === 'string') {
    const target = linkTarget(href);
    if (target) {
      const userClick = props.onClick;
      props.href = '#/s/' + target.screen;
      if (target.external) {
        props.target = '_blank';
        props.rel = 'noopener';
        props.onClick = userClick;
      } else {
        delete props.target;
        props.onClick = (e) => {
          if (typeof userClick === 'function') userClick(e);
          e.preventDefault();
          navigate(target.screen);
        };
      }
    } else if (href === '#' || href === '') {
      const userClick = props.onClick;
      props.onClick = (e) => { e.preventDefault(); if (typeof userClick === 'function') userClick(e); else toast(PLACEHOLDER); };
    }
  }
  if (el.tagName.toLowerCase() === 'button' && typeof props.onClick !== 'function' && !props.disabled) {
    props.onClick = () => toast(PLACEHOLDER);
  }
  return props;
}

function renderNodes(nodes, scopes, keyBase, fill) {
  const out = [];
  nodes.forEach((node, i) => {
    const r = renderNode(node, scopes, keyBase + '.' + i, fill);
    if (Array.isArray(r)) out.push(...r); else if (r != null && r !== '') out.push(r);
  });
  return out;
}

// When a screen fills the real device, its outer box (and boxes directly inside it)
// drop the fixed 390 x 844 design size and take the device's width and height.
function fitStyle(style, depth) {
  if (!style) return style;
  const out = { ...style };
  const w = String(out.width || ''), h = String(out.height || '');
  if (w === '390px') out.width = '100%';
  if (depth === 0) {
    if (/^\d+px$/.test(h) && parseInt(h, 10) >= 800) out.height = '100%';
  } else if (h === '844px') out.height = '100%';
  return out;
}
function scrollStyle(style) {
  if (!style) return style;
  if (/^1( |$)/.test(String(style.flex || ''))) return { ...style, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', __scroll: true };
  return style;
}

function renderNode(node, scopes, key, fill) {
  const depth = fill == null ? null : fill;
  if (node.nodeType === 3) {
    const t = node.nodeValue;
    if (!t.trim()) return t.includes('\n') ? null : t;
    return t.includes('{{') ? interpolate(t, scopes) : t;
  }
  if (node.nodeType !== 1) return null;
  const tag = node.tagName.toLowerCase();
  const kids = Array.from(node.childNodes);

  if (tag === 'sc-if') {
    const v = attrValue(node.getAttribute('value') || '', scopes);
    return v ? React.createElement(React.Fragment, { key }, ...renderNodes(kids, scopes, key, fill)) : null;
  }
  if (tag === 'sc-for') {
    const list = attrValue(node.getAttribute('list') || '', scopes) || [];
    const as = node.getAttribute('as') || 'item';
    return React.createElement(React.Fragment, { key },
      ...list.map((item, idx) => React.createElement(React.Fragment, { key: key + '#' + idx },
        ...renderNodes(kids, scopes.concat([{ [as]: item, $index: idx }]), key + '#' + idx))));
  }
  if (tag === 'dc-import') {
    const name = node.getAttribute('name');
    const props = { key };
    if (depth != null && depth <= 1) props.__fill = true;
    for (const attr of Array.from(node.attributes)) {
      if (attr.name === 'name' || attr.name.startsWith('hint-')) continue;
      props[camel(attr.name)] = attrValue(attr.value, scopes);
    }
    const th = appTheme();
    if (th) props.theme = th;
    const C = getScreen(name);
    return C ? React.createElement(C, props) : null;
  }
  if (tag === 'style') {
    return React.createElement('style', { key }, node.textContent);
  }
  if (tag === 'template') return null;

  const props = buildProps(node, scopes, key);
  if (depth != null && depth <= 1 && props.style) props.style = fitStyle(props.style, depth);
  if (depth === 1 && props.style) {
    props.style = scrollStyle(props.style);
    if (props.style.__scroll) { delete props.style.__scroll; props.className = ((props.className || '') + ' p4y-scroll').trim(); }
  }
  const children = renderNodes(kids, scopes, key, depth != null && depth < 1 && tag !== 'svg' ? depth + 1 : null);
  const realTag = node.namespaceURI === 'http://www.w3.org/2000/svg' ? node.tagName : tag;
  return React.createElement(realTag, props, ...(children.length ? children : []));
}

// ---- screen components ------------------------------------------------------
const injected = new Set();
function injectHead(name, doc) {
  if (injected.has(name)) return;
  injected.add(name);
  const helmet = doc.querySelector('x-dc > helmet') || doc.querySelector('helmet');
  if (!helmet) return;
  helmet.querySelectorAll('style').forEach((s) => {
    const el = document.createElement('style');
    el.setAttribute('data-screen', name);
    el.textContent = s.textContent.replace(/body\s*\{\s*margin:\s*0\s*\}/g, '');
    document.head.appendChild(el);
  });
}

class DCLogicBase extends React.Component {
  constructor(props) {
    super(props);
    if (!this.state) this.state = {};
  }
  renderVals() { return {}; }
  componentDidMount() {
    const redraw = () => this.forceUpdate();
    const a = P4Y.subscribe(redraw);
    const b = onPreviewChange(redraw); // a page preview finished drawing
    this.__unsub = () => { a(); b(); };
  }
  componentWillUnmount() { if (this.__unsub) this.__unsub(); }
  render() {
    const { nodes } = this.constructor.__dc;
    const vals = this.renderVals() || {};
    return React.createElement(React.Fragment, null, ...renderNodes(nodes, [vals], this.constructor.__dc.name, this.props.__fill ? 0 : null));
  }
}

const cache = {};
export function getScreen(name) {
  if (cache[name]) return cache[name];
  const src = SOURCES[name];
  if (!src) return null;
  const doc = new DOMParser().parseFromString(src, 'text/html');
  injectHead(name, doc);
  const root = doc.querySelector('x-dc');
  const nodes = root ? Array.from(root.childNodes).filter((n) => !(n.nodeType === 1 && n.tagName.toLowerCase() === 'helmet')) : [];
  const scriptEl = doc.querySelector('script[data-dc-script]');
  let Comp;
  try {
    const code = scriptEl ? scriptEl.textContent : 'class Component extends DCLogic { renderVals() { return {}; } }';
    // eslint-disable-next-line no-new-func
    Comp = new Function('DCLogic', code + '\n;return Component;')(DCLogicBase);
  } catch (err) {
    console.error('Screen script failed:', name, err);
    Comp = class extends DCLogicBase {};
  }
  let defaults = {};
  try { defaults = JSON.parse(scriptEl ? scriptEl.getAttribute('data-props') || '{}' : '{}'); } catch (e) { defaults = {}; }
  Comp.__dc = { nodes, name, preview: defaults.$preview || { width: 390, height: 844 } };
  Comp.displayName = name;
  cache[name] = Comp;
  return Comp;
}

export function screenSize(name) {
  const C = getScreen(name);
  return C ? C.__dc.preview : { width: 390, height: 844 };
}
