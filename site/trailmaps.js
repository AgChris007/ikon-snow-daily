// Trail maps saved on this device. Resort images are stored as-is for viewing; PDFs are turned into images when added.
import { load, save } from './store.js';
const CACHE = 'trailmaps-v1', index = load('maps', {});
const key = n => new URL(`./saved-map/${n}`, location.href).href;
export const savedFor = id => index[id] ?? [];
const commit = (id, list) => { list.length ? index[id] = list : delete index[id]; save('maps', index); };
const loadImage = src => new Promise((ok, bad) => { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.onload = () => ok(i); i.onerror = () => bad(new Error('image')); i.src = src; });
const lib = src => new Promise((ok, bad) => document.head.append(Object.assign(document.createElement('script'), { src, onload: ok, onerror: bad })));

async function pdfToImages(buffer) {
  const pdf = await import('./vendor/pdf.min.mjs'); pdf.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', location.href).href;
  const doc = await pdf.getDocument({ data: buffer, isEvalSupported: false }).promise, out = [];
  for (let n = 1; n <= Math.min(doc.numPages, 6); n++) {
    const page = await doc.getPage(n), v1 = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: 3600 / Math.max(v1.width, v1.height) });
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(viewport.width), height: Math.round(viewport.height) });
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    out.push(await new Promise((ok, bad) => canvas.toBlob(b => b ? ok(b) : bad(new Error('canvas')), 'image/jpeg', 0.86))); canvas.width = canvas.height = 0;
  }
  await doc.destroy(); return out;
}
async function storeBlobs(id, label, blobs) {
  const c = await caches.open(CACHE), stamp = Date.now().toString(36), added = [];
  for (const [i, b] of blobs.entries()) { const url = key(`${id}-${stamp}-${i + 1}`); await c.put(url, new Response(b, { headers: { 'content-type': b.type } })); added.push({ label: blobs.length > 1 ? `${label}, page ${i + 1}` : label, url, own: true }); }
  commit(id, [...savedFor(id), ...added]);
}
export async function saveOffline(id, maps) {
  navigator.storage?.persist?.().catch(() => {});
  const c = await caches.open(CACHE);
  for (const m of maps.filter(m => !savedFor(id).some(s => s.url === m.url || s.from === m.url))) {
    if (m.cors) { const r = await fetch(m.url); if (!r.ok) throw new Error(r.status); const before = savedFor(id).length; await storeBlobs(id, m.label, await pdfToImages(await r.arrayBuffer())); commit(id, savedFor(id).map((s, i) => i < before ? s : { ...s, from: m.url })); continue; }
    await loadImage(m.url); // proves the address still shows a picture before it is stored
    await c.put(m.url, await fetch(m.url, { mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer' }));
    commit(id, [...savedFor(id), { label: m.label, url: m.url }]);
  }
}
export async function addFile(id, file) {
  navigator.storage?.persist?.().catch(() => {});
  const label = file.name.replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').slice(0, 40) || 'Trail map';
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return storeBlobs(id, label, await pdfToImages(await file.arrayBuffer()));
  const u = URL.createObjectURL(file); try { await loadImage(u); } finally { URL.revokeObjectURL(u); }
  return storeBlobs(id, label, [file]);
}
export async function removeSaved(id) { const c = await caches.open(CACHE); for (const s of savedFor(id)) await c.delete(s.url); commit(id, []); }

let map = null, shown = 0;
export async function viewMap(title, { label, url, own }) {
  const d = document.querySelector('#viewer'), note = d.querySelector('#viewerNote'), turn = ++shown; let src = url, blobUrl = null;
  d.querySelector('#viewerTitle').textContent = `${title}: ${label}`; note.hidden = false; note.textContent = 'Loading the map'; map?.remove(); map = null; if (!d.open) d.showModal();
  try {
    if (!window.L) await lib('./vendor/leaflet.js');
    if (!document.querySelector('link[href$="leaflet.css"]')) { const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: './vendor/leaflet.css' }); l.dataset.leaflet = ''; await new Promise((ok, bad) => { l.onload = ok; l.onerror = bad; document.head.append(l); }); }
    if (own) { const r = await (await caches.open(CACHE)).match(url); if (!r) throw new Error('gone'); src = blobUrl = URL.createObjectURL(await r.blob()); }
    const img = await loadImage(src); if (turn !== shown || !d.open) return;
    const L = window.L, w = img.naturalWidth / 4, h = img.naturalHeight / 4, bounds = [[0, 0], [h, w]];
    map = L.map(d.querySelector('#viewerMap'), { crs: L.CRS.Simple, minZoom: -4, maxZoom: 4, zoomSnap: 0, zoomDelta: 0.75, attributionControl: false, zoomControl: false, maxBoundsViscosity: 0.8 });
    L.control.zoom({ position: 'bottomright' }).addTo(map); L.imageOverlay(src, bounds, { alt: `${title} trail map` }).addTo(map);
    map.fitBounds(bounds, { animate: false }); map.setMinZoom(map.getZoom() - 0.1); map.setMaxBounds(L.latLngBounds(bounds).pad(0.15)); note.hidden = true;
    d.addEventListener('close', () => { shown++; map?.remove(); map = null; if (blobUrl) URL.revokeObjectURL(blobUrl); }, { once: true });
  } catch { if (turn === shown) note.textContent = navigator.onLine ? 'This map couldn\'t load. Try the resort\'s map page instead.' : 'You\'re offline and this map isn\'t saved on this device.'; }
}
