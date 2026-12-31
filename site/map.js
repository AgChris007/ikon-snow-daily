// Map view. Loaded only when opened. Colors use the same numbers the cards print.
const under = (...lims) => v => (v === 0 ? 0 : 1 + lims.findIndex(l => v < l));
export const MEASURES = {
  new24h: { label: '24h', said: 'in 24 hours', unit: '"', step: under(3, 6, 12, Infinity), legend: ['0"', 'Under 3"', '3\u20135.9"', '6\u201311.9"', '12"+'] },
  new48h: { label: '48h', said: 'in 48 hours', unit: '"', step: under(4, 8, 16, Infinity), legend: ['0"', 'Under 4"', '4\u20137.9"', '8\u201315.9"', '16"+'] },
  new7d: { label: '7 days', said: 'in 7 days', unit: '"', step: under(6, 12, 24, Infinity), legend: ['0"', 'Under 6"', '6\u201311.9"', '12\u201323.9"', '24"+'] },
  trails: { label: 'Runs open', said: 'of runs open', unit: '%', step: under(25, 50, 75, Infinity), legend: ['0%', '1\u201324%', '25\u201349%', '50\u201374%', '75\u2013100%'] },
};
export const stepFor = (key, v) => (v == null ? null : MEASURES[key].step(v));
export function notToday(r, now = new Date()) {
  if (r.status === 'link' || r.status === 'missing') return false;
  if (r.status !== 'fresh' || !r.reportedAt) return true;
  const day = d => new Intl.DateTimeFormat('en-CA', { timeZone: r.timezone }).format(d);
  return day(new Date(r.reportedAt)) !== day(now);
}

const addTag = (tag, props) => new Promise((ok, bad) => { const el = Object.assign(document.createElement(tag), props, { onload: ok, onerror: () => { el.remove(); bad(new Error('load')); } }); document.head.append(el); });
const STAR = '<svg class="pin-star" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 6.300 6.800.9-5 4.800 1.300 6.800L12 17.500l-6.100 3.300 1.300-6.800-5-4.800 6.800-.9z"/></svg>';

export async function createMap({ root, esc, val, isFav, card, by, onBy }) {
  await Promise.all([window.L || addTag('script', { src: './vendor/leaflet.js' }), document.querySelector('[data-leaflet]') || addTag('link', { rel: 'stylesheet', href: './vendor/leaflet.css' }).then(() => document.querySelector('link[href$="leaflet.css"]').dataset.leaflet = '')]);
  const L = window.L, $ = s => root.querySelector(s), sheet = $('#sheet'), body = $('#sheetBody'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!MEASURES[by]) by = 'new24h';
  let shown = [], all = [], selected = null, quiet = false;
  const pins = new Map();
  const map = L.map($('#map'), { minZoom: 2, maxZoom: 13, zoomSnap: 0.1, zoomDelta: 1, zoomControl: false, zoomAnimation: !calm, fadeAnimation: !calm });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');
  L.control.zoom({ position: 'topright' }).addTo(map);
  let failed = 0;
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors' });
  tiles.on('loading', () => { failed = 0; }).on('tileerror', () => { failed++; $('#mapNote').hidden = false; }).on('load', () => { $('#mapNote').hidden = !failed; }).addTo(map);
  addEventListener('online', () => tiles.redraw());

  const fit = (rs, animate = !calm) => rs.length && map.fitBounds(rs.map(r => [r.lat, r.lon]), { padding: [14, 14], maxZoom: 9, animate });
  const look = () => { const z = map.getZoom(); return z < 4 ? { d: 13 } : z < 5.5 ? { d: 17 } : z < 7 ? { d: 22 } : { d: 34, text: true }; };

  function draw() {
    const m = MEASURES[by], s = look(), now = new Date(), keep = new Set(shown.map(r => r.id));
    for (const [id, p] of pins) if (!keep.has(id)) { p.marker.remove(); pins.delete(id); }
    for (const r of shown) {
      const v = val(r, by), step = stepFor(by, v), old = notToday(r, now), fav = isFav(r.id), on = selected === r.id;
      const text = v == null ? '\u2013' : `${v}${m.unit}`;
      const label = `${r.name}, ${v == null ? 'not reported' : `${text} ${m.said}`}${fav ? ', favorite' : ''}${old ? ', report not from today' : ''}`;
      const html = `<span class="pin s${step ?? 'x'}${s.text ? ' num' : ''}${on ? ' on' : ''}">${s.text ? esc(text) : ''}</span>${fav ? STAR : ''}${old ? '<i class="pin-old"></i>' : ''}`;
      const key = `${s.d}|${label}|${html}`;
      let p = pins.get(r.id);
      if (!p) {
        p = { r, marker: L.marker([r.lat, r.lon], { keyboard: true, autoPanOnFocus: false, icon: L.divIcon({ html: '' }) }).addTo(map) }; pins.set(r.id, p);
        p.marker.on('click', e => open(nearest(map.mouseEventToContainerPoint(e.originalEvent)) ?? r.id));
        p.marker.on('keydown', e => { if (e.originalEvent.key === 'Enter' || e.originalEvent.key === ' ') { e.originalEvent.preventDefault(); open(r.id); } });
      }
      p.r = r;
      if (p.key !== key) {
        const focused = document.activeElement === p.marker.getElement();
        p.key = key; p.marker.setIcon(L.divIcon({ className: 'pinbox', iconSize: [s.d, s.d], html }));
        const el = p.marker.getElement(); el.setAttribute('aria-label', label); el.title = label; el.dataset.pin = r.id; if (focused) { quiet = true; el.focus({ preventScroll: true }); quiet = false; }
      }
      p.marker.setZIndexOffset((on ? 9000 : fav ? 4000 : 0) + (step ?? -1) * 500);
    }
  }
  // Where pins overlap, the one closest to the tap wins.
  function nearest(pt, reach = 22) { let hit = null, best = reach; for (const [id, p] of pins) { const d = map.latLngToContainerPoint(p.marker.getLatLng()).distanceTo(pt); if (d <= best) { best = d; hit = id; } } return hit; }
  function paintSheet() {
    const r = shown.find(x => x.id === selected); root.classList.toggle('has-sheet', !!r); sheet.classList.toggle('empty-sheet', !r); $('#sheetClose').hidden = !r;
    if (!r) { selected = null; body.innerHTML = '<p class="muted pad-hint">Select a resort on the map to see its report.</p>'; return; }
    const top = sheet.scrollTop; body.innerHTML = card(r); sheet.scrollTop = top; sheet.setAttribute('aria-label', `${r.name} report`);
  }
  function open(id) {
    selected = id; paintSheet(); sheet.scrollTop = 0; draw(); $('#sheetClose').focus({ preventScroll: true });
    if (getComputedStyle(sheet).position !== 'fixed') return;
    // Phone: bring the map to the top of the screen, then slide it only if the sheet still covers the chosen pin.
    scrollBy(0, $('.mapbox').getBoundingClientRect().top - 8);
    const el = pins.get(id).marker.getElement().getBoundingClientRect(), over = el.bottom + 16 - (innerHeight - sheet.offsetHeight);
    if (over > 0) map.panBy([0, over], { animate: !calm });
  }
  function close(refocus) { if (!selected) return; const id = selected; selected = null; paintSheet(); draw(); if (refocus) { quiet = true; pins.get(id)?.marker.getElement().focus({ preventScroll: true }); quiet = false; } }
  // Tabbing to a pin outside the view brings it in; returning focus after closing a card doesn't move the map.
  $('#map').addEventListener('focusin', e => { const p = !quiet && pins.get(e.target.dataset?.pin); if (p && e.target.matches(':focus-visible')) map.panInside(p.marker.getLatLng(), { padding: [30, 30], animate: false }); });

  map.on('click', e => { const id = nearest(e.containerPoint); id ? open(id) : close(); }).on('zoomend', draw);
  $('#sheetClose').onclick = () => close(true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !root.hidden) close(true); });
  $('#mapReset').onclick = () => fit(all);

  function paintBy() {
    root.querySelectorAll('[data-by]').forEach(b => b.setAttribute('aria-pressed', b.dataset.by === by));
    $('#legend').innerHTML = MEASURES[by].legend.map((t, i) => `<li><span class="pin s${i}"></span>${t}</li>`).join('') + '<li><span class="pin sx"></span>Not reported</li><li><i class="pin-old"></i>Not today\'s report</li>';
  }
  $('#mapBy').innerHTML = Object.entries(MEASURES).map(([k, m]) => `<button type="button" data-by="${k}">${m.label}</button>`).join('');
  $('#mapBy').onclick = e => { const k = e.target.closest('[data-by]')?.dataset.by; if (k) { by = k; onBy(k); paintBy(); draw(); } };
  paintBy(); new ResizeObserver(() => { if ($('#map').offsetWidth) map.invalidateSize({ pan: false }); }).observe($('#map'));

  return {
    update(rs, everyone) { const first = !all.length; all = everyone.filter(r => r.lat != null); shown = rs.filter(r => r.lat != null); map.invalidateSize({ pan: false }); if (first) fit(all, false); if (selected && !shown.some(r => r.id === selected)) selected = null; paintSheet(); draw(); },
    fit: () => fit(shown),
  };
}
