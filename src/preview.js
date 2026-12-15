// Real previews of the file being printed: PDF pages drawn with pdf.js, photos shown as they are.
// Pages are drawn on demand (only the ones on screen) and cached. Screens read them synchronously
// with pageThumb(); when one finishes drawing, every screen re-renders (see onPreviewChange).
//
// layout() works out how a page sits on the paper for the chosen paper size, scale and orientation,
// so the preview matches what the Mac helper asks the printer to do.

const cache = new Map(); // key -> { src, blobP, docP, pages: { n: result | 'loading' | 'error' } }
const MAX_FILES = 6;
const listeners = new Set();
let queued = false;

function changed() {
  if (queued) return;
  queued = true;
  setTimeout(() => { queued = false; listeners.forEach((fn) => { try { fn(); } catch (e) {} }); }, 30);
}
export function onPreviewChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

async function pdfjs() {
  const lib = await import('pdfjs-dist');
  lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  return lib;
}

const isImage = (mime, name) => /^image\//.test(mime || '') || /\.(png|jpe?g|webp)$/i.test(name || '');

function forget(e) {
  Object.values(e.pages).forEach((p) => { if (p && p.url) URL.revokeObjectURL(p.url); });
  if (e.docP) e.docP.then((d) => d.destroy(), () => {});
}

function entry(src) {
  let e = cache.get(src.key);
  if (!e) {
    e = { src, pages: {} };
    cache.set(src.key, e);
    if (cache.size > MAX_FILES) { const old = cache.keys().next().value; forget(cache.get(old)); cache.delete(old); }
  }
  return e;
}

const blobOf = (e) => (e.blobP = e.blobP || Promise.resolve().then(() => e.src.getBlob()));
const docOf = (e) => (e.docP = e.docP || blobOf(e).then(async (b) => (await pdfjs()).getDocument({ data: new Uint8Array(await b.arrayBuffer()) }).promise));

async function draw(e, n) {
  const blob = await blobOf(e);
  if (isImage(e.src.mime || blob.type, e.src.name)) {
    const url = URL.createObjectURL(blob);
    const size = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res([im.naturalWidth, im.naturalHeight]); im.onerror = () => rej(new Error('Could not open the photo')); im.src = url; });
    return { url, w: size[0], h: size[1], unit: 'px' };
  }
  const doc = await docOf(e);
  const page = await doc.getPage(Math.min(Math.max(1, n), doc.numPages));
  const base = page.getViewport({ scale: 1 }); // PDF points (1/72 inch)
  const vp = page.getViewport({ scale: Math.min(3, 720 / Math.max(base.width, base.height)) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', 0.86));
  return { url: URL.createObjectURL(out), w: base.width, h: base.height, unit: 'pt' };
}

// The drawn page (or photo), or null while it's still drawing. { error: true } if it can't be shown.
export function pageThumb(src, n) {
  if (!src) return null;
  const e = entry(src);
  const p = e.pages[n];
  if (p === 'error') return { error: true };
  if (p && p !== 'loading') return p;
  if (!p) {
    e.pages[n] = 'loading';
    draw(e, n).then((r) => { e.pages[n] = r; changed(); }, (err) => { console.warn('Preview:', err); e.pages[n] = 'error'; changed(); });
  }
  return null;
}

// A file the customer just picked on this device.
export function fileSource(file) {
  if (!file) return null;
  return { key: 'f:' + file.name + ':' + file.size + ':' + file.lastModified, name: file.name, mime: file.type, getBlob: () => file };
}

// A placed order's file, fetched from the backend (station: any order; customer: their own).
export function orderSource(id, mime, name) {
  const P = typeof window !== 'undefined' && window.P4Y;
  if (!id || !P || !P.fetchFile) return null;
  return { key: 'o:' + id, name, mime, getBlob: () => P.fetchFile(id) };
}

// ---------------------------------------------------------------------------
// Where the page sits on the paper
// ---------------------------------------------------------------------------
export const PAPER_MM = { Letter: [215.9, 279.4], Legal: [215.9, 355.6], A4: [210, 297] };
const MARGIN_MM = 4.2; // typical edge an inkjet can't print on

export const SCALE_LABEL = { fit: 'Fit to page', actual: 'Actual size', fill: 'Fill page' };
export const ORIENT_LABEL = { auto: 'Auto', portrait: 'Portrait', landscape: 'Landscape' };

// opts: { paper, scale, orient }  content: { w, h, unit } or null  box: { w, h } in screen px
// Returns inline styles for the sheet of paper, the printable area and the page image inside it.
export function layout(opts, content, box) {
  const o = opts || {};
  const [a, b] = PAPER_MM[o.paper] || PAPER_MM.Letter;
  const cw = content ? content.w : a, ch = content ? content.h : b;
  const land = o.orient === 'landscape' || (o.orient !== 'portrait' && cw > ch);
  const pw = land ? b : a, ph = land ? a : b;
  const k = Math.min(box.w / pw, box.h / ph); // screen px per mm
  const aw = pw - 2 * MARGIN_MM, ah = ph - 2 * MARGIN_MM;
  let iw, ih;
  if (o.scale === 'actual' && content && content.unit === 'pt') { iw = cw * 25.4 / 72; ih = ch * 25.4 / 72; }
  else { const f = o.scale === 'fill' ? Math.max(aw / cw, ah / ch) : Math.min(aw / cw, ah / ch); iw = cw * f; ih = ch * f; }
  const px = (n) => (Math.round(n * 10) / 10) + 'px';
  return {
    landscape: land,
    // Where to put a corner badge (e.g. the page's check mark) so it sits on the paper's top-right corner.
    corner: (inset) => 'top: ' + px((box.h - ph * k) / 2 + inset) + '; right: ' + px((box.w - pw * k) / 2 + inset),
    paper: 'position: relative; overflow: hidden; background: #FFFFFF; width: ' + px(pw * k) + '; height: ' + px(ph * k),
    area: 'position: absolute; overflow: hidden; left: ' + px(MARGIN_MM * k) + '; top: ' + px(MARGIN_MM * k) + '; width: ' + px(aw * k) + '; height: ' + px(ah * k),
    img: 'position: absolute; display: block; max-width: none; left: ' + px((aw - iw) / 2 * k) + '; top: ' + px((ah - ih) / 2 * k) + '; width: ' + px(iw * k) + '; height: ' + px(ih * k)
  };
}

// One call for a screen: everything a page tile needs.
export function tile(src, n, opts, box) {
  const th = pageThumb(src, n);
  const ready = !!(th && th.url);
  const l = layout(opts, ready ? th : null, box);
  return { ready, loading: !th, failed: !!(th && th.error), img: ready ? th.url : '', paperStyle: l.paper, areaStyle: l.area, imgStyle: l.img, landscape: l.landscape, check: l.corner(8) };
}

if (typeof window !== 'undefined') window.__p4yPreview = { pageThumb, fileSource, orderSource, layout, tile, onPreviewChange, SCALE_LABEL, ORIENT_LABEL, PAPER_MM };
