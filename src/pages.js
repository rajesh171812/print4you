// Counts the pages of a chosen file: PDFs are read with pdf.js (loaded only when needed),
// photos are one page.
export async function countPages(file) {
  if (!file) return 0;
  if (/^image\//.test(file.type)) return 1;
  if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) return 0;
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const n = doc.numPages;
  doc.destroy();
  return n;
}

if (typeof window !== 'undefined') window.__p4yCountPages = countPages;
