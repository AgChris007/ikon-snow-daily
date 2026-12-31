import { load, save, persistent, startOffline } from './store.js';
const $ = s => document.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const state = { data: null, saved: false, favs: new Set(load('favs', [])), sort: load('sort', 'new24h'), view: load('view', 'cards'), region: '', q: '', filters: new Set(), open: new Set() };
const DAY = 864e5, inches = v => (v == null ? null : `${v}"`), pct = f => (f?.total ? Math.round(f.open / f.total * 100) : null);
// tzName is set where clocks no longer change (B.C., Alberta), because older phones would label those zones wrongly.
const when = (iso, tz, tzName) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(!tzName && { timeZoneName: 'short' }) }).format(new Date(iso)) + (tzName ? ` ${tzName}` : '');
const stamped = r => !r.reportedAt ? '' : r.stampKind === 'date' ? `, report ${new Intl.DateTimeFormat('en-US', { timeZone: r.timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(r.reportedAt))}` : `, ${{ feed: 'page updated', checked: 'checked' }[r.stampKind] ?? 'report'} ${when(r.reportedAt, r.timezone, r.tzName)}`;
const dayName = d => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(d + 'T12:00:00Z'));
const STAR = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.500 4.400 1.100 6.200L12 17.300 6.400 20.200l1.100-6.200L3 9.600l6.200-.9z"/></svg>';
const SUN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400"/></svg>';
const MOON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/></svg>';

const media = matchMedia('(prefers-color-scheme: dark)');
function paintTheme() { const dark = (load('theme', null) ?? (media.matches ? 'dark' : 'light')) === 'dark'; document.documentElement.dataset.theme = dark ? 'dark' : 'light'; $('meta[name=theme-color]').content = dark ? '#191917' : '#F4F3EE'; $('#theme').innerHTML = dark ? SUN : MOON; $('#theme').setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode'); }
$('#theme').onclick = () => { save('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); paintTheme(); };
media.addEventListener('change', paintTheme); paintTheme();

const val = (r, k) => (k === 'lifts' || k === 'trails' ? pct(r.metrics[k]) : r.metrics[k]);
const plain = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
function visible() {
  const f = state.filters;
  return state.data.resorts.filter(r => (!state.region || r.region === state.region) && (!state.q || plain(r.name).includes(plain(state.q)) || r.state.toLowerCase() === state.q.trim().toLowerCase()) && (!f.has('fav') || state.favs.has(r.id)) && (!f.has('snow24') || r.metrics.new24h > 0) && (!f.has('snow48') || r.metrics.new48h > 0))
    .sort((a, b) => state.favs.has(b.id) - state.favs.has(a.id) || (state.sort === 'name' ? 0 : (val(b, state.sort) ?? -1) - (val(a, state.sort) ?? -1)) || a.name.localeCompare(b.name));
}
const star = r => `<button class="star" type="button" data-star="${esc(r.id)}" aria-pressed="${state.favs.has(r.id)}" aria-label="Favorite ${esc(r.name)}">${STAR}</button>`;
const big = (v, l) => `<div><b class="${v == null ? 'none' : ''}">${v == null ? 'Not reported' : inches(v)}</b><span>${l}</span></div>`;
const meter = (l, f) => { const n = !f ? '<span class="muted">Not reported</span>' : f.total == null ? `<span>${f.open} (total not given)</span>` : `<span>${f.open} of ${f.total} (${pct(f)}%)</span>`; return `<div class="meter"><div><span>${l} ${f?.planned ? 'scheduled' : 'open'}</span>${n}</div>${f?.total ? `<div class="track"><i style="width:${pct(f)}%"></i></div>` : ''}</div>`; };
const tag = r => r.status === 'stale' ? '<span class="tag">Couldn\'t update today. Showing the last good report.</span>' : r.status === 'awaiting' ? '<span class="tag">Resort hasn\'t posted today\'s report yet</span>' : r.status === 'missing' ? '<span class="tag">Report unavailable. Use the official link.</span>' : '';
const depth = r => r.metrics.depth == null ? 'Not reported' : `${r.metrics.depthMax ? `${r.metrics.depth}\u2013${inches(r.metrics.depthMax)}` : inches(r.metrics.depth)} ${r.depthLabel.toLowerCase()}${r.metrics.summitDepth != null ? `, ${inches(r.metrics.summitDepth)} summit` : ''}`;
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : null;
const count = f => f ? `${f.open} of ${f.total} ${f.planned ? 'scheduled' : 'open'}` : 'Not reported';
const link = (u, t) => u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>` : '';

function card(r) {
  const m = r.metrics, w = r.weather, a = r.avalanche, last = r.lastSignificant;
  return `<article class="card" aria-labelledby="n-${esc(r.id)}"><div class="head"><div><h2 id="n-${esc(r.id)}">${esc(r.name)}</h2><p class="muted">${esc(r.state)}${esc(stamped(r))}</p></div>${star(r)}</div>
  ${tag(r) ? `<div>${tag(r)}</div>` : ''}
  ${r.status === 'link' ? `<p>${esc(r.why)}</p><p><a class="btn" href="${esc(r.links.report)}" target="_blank" rel="noopener noreferrer">Open official report</a></p>${w ? `<dl class="kv"><dt>Low / next high</dt><dd>${w.overnightLow}° / ${w.nextHigh}°F</dd></dl>` : ''}` : `<div class="snow">${big(m.new24h, 'new in 24h')}${big(m.new48h, '48 hours')}${big(m.new7d, '7 days')}</div>${r.snowNote || r.snowAt ? `<p class="muted small">${esc(r.snowNote ?? `Snowfall measured at the ${r.snowAt}`)}</p>` : ''}${r.context ? `<p class="small">${esc(r.context)}</p>` : ''}
  <dl class="kv"><dt>Depth</dt><dd>${esc(depth(r))}</dd><dt>Season total</dt><dd>${inches(m.season) ?? 'Not reported'}</dd><dt>Surface</dt><dd>${esc(cap(m.surface) ?? 'Not reported')}</dd>${w ? `<dt>Low / next high</dt><dd>${w.overnightLow}° / ${w.nextHigh}°F</dd>` : ''}</dl>
  ${meter('Lifts', m.lifts)}${meter('Runs', m.trails)}${r.offHours ? '<p class="muted small">Checked outside skiing hours, so open counts may read low.</p>' : ''}${r.liftNote ? `<p class="muted small">${esc(r.liftNote)}</p>` : ''}`}
  <details class="more" data-more="${esc(r.id)}" ${state.open.has(r.id) ? 'open' : ''}><summary>${r.status === 'link' ? 'Weather' : 'Lifts, weather'} and travel</summary><div class="in">
   ${r.status === 'link' ? '' : `<div><h3>Major lifts</h3>${!r.major.length ? `<p class="muted">Lift-by-lift status isn't available here. ${link(r.links.report, 'See it on the official report')}</p>` : r.major.every(l => l.status === 'unknown') ? '<p class="muted">The resort\'s lift list showed closed for the night when we checked, so individual lifts aren\'t shown.</p>' : `<ul class="lifts">${r.major.map(l => `<li class="${/open|scheduled|expected/.test(l.status) ? '' : 'closed'}"><span>${esc(l.name)}</span><span>${{ open: 'Open', closed: 'Closed', expected: 'Scheduled', scheduled: 'Scheduled', hold: 'On hold' }[l.status] ?? 'Not reported'}</span></li>`).join('')}</ul>`}</div>
   <dl class="kv"><dt>Terrain parks</dt><dd>${count(m.parks)}</dd><dt>Glades</dt><dd>${count(m.glades)}</dd><dt>Last 4"+ day</dt><dd>${last ? `${dayName(last.date)}, ${inches(last.amount)}` : r.trackingSince ? `None since tracking began ${dayName(r.trackingSince)}` : 'Not tracked yet'}</dd></dl>`}
   <div><h3>Weather${w ? ` near ${w.elevationFt.toLocaleString()} ft` : ''}</h3>${w ? `<p>${esc(w.trend)}. Forecast wind up to ${w.maxWind} mph.${w.nextSnow ? ` Next snow chance: ${esc(w.nextSnow.name)} (${w.nextSnow.chance}%).` : ' No likely snow in the 7-day forecast.'}</p><ul class="lifts">${w.days.map(d => `<li><span>${esc(d.name)}</span><span>${d.high}° / ${d.low}°, ${d.wind} mph</span></li>`).join('')}</ul>` : '<p class="muted">Forecast unavailable today.</p>'}</div>
   <div><h3>Backcountry avalanche danger</h3><p>${a?.level ? `${esc(cap(a.label))} (${a.level} of 5), ${esc(a.center)}. This covers terrain outside the resort.` : a?.center ? `No current rating from ${esc(a.center)}.` : a?.unavailable ? 'Rating unavailable today.' : 'No avalanche center covers this area.'} ${a?.center || a?.unavailable ? link(a.url, 'Official avalanche forecast') : ''}</p></div>
   <div><h3>Getting there</h3><p>${esc(r.access)}</p></div>
   <div class="links">${link(r.links.report, 'Official report')}${link(r.links.webcams, 'Webcams')}${link(r.links.openSnow, 'OpenSnow forecast')}${link(r.links.parking, 'Parking')}${link(r.links.roads, 'Road conditions')}</div>
  </div></details></article>`;
}
const cell = v => v == null ? '<span class="muted">n/r</span>' : v;
const table = rs => `<div class="tablewrap" tabindex="0" role="region" aria-label="Resort table, scrolls sideways"><table><thead><tr><th scope="col">Resort</th><th scope="col">24h</th><th scope="col">48h</th><th scope="col">7 days</th><th scope="col">Depth</th><th scope="col">Season</th><th scope="col">Lifts</th><th scope="col">Runs</th><th scope="col">Report</th></tr></thead><tbody>${rs.map(r => `<tr><th scope="row"><span class="nm">${star(r)}${esc(r.name)}</span></th><td>${cell(inches(r.metrics.new24h))}</td><td>${cell(inches(r.metrics.new48h))}</td><td>${cell(inches(r.metrics.new7d))}</td><td>${cell(inches(r.metrics.depth))}</td><td>${cell(inches(r.metrics.season))}</td>${['lifts', 'trails'].map(k => `<td>${r.metrics[k] ? `${r.metrics[k].open}${r.metrics[k].total ? `/${r.metrics[k].total}` : ''}` : cell(null)}</td>`).join('')}<td>${r.status === 'fresh' || r.status === 'link' ? link(r.links.report, r.status === 'link' ? 'Official only' : 'Official') : '<span class="tag">Not current</span>'}</td></tr>`).join('')}</tbody></table></div><p class="muted small">n/r means not reported by the resort.</p>`;

let mapUI = null, mapLoading = null;
async function showMap() {
  try {
    mapLoading ??= import('./map.js').then(m => m.createMap({ root: $('#mapview'), esc, val, isFav: id => state.favs.has(id), card, by: load('mapBy', 'new24h'), onBy: k => save('mapBy', k) }));
    mapUI = await mapLoading; if (state.view === 'map') mapUI.update(visible(), state.data.resorts);
  } catch { mapLoading = null; if (state.view === 'map') { $('#mapview').hidden = true; $('#list').innerHTML = '<div class="empty"><p>The map couldn\'t load. Check your connection and try again.</p><button class="btn" type="button" data-view="map">Try again</button></div>'; } }
}
function render() {
  if (!state.data) return;
  const onMap = state.view === 'map'; document.body.classList.toggle('on-map', onMap); $('#sortField').hidden = onMap; $('#mapview').hidden = !onMap;
  const rs = visible(), all = state.data.resorts;
  $('#list').innerHTML = rs.length ? (onMap ? '' : state.view === 'table' ? table(rs) : `<div class="cards">${rs.map(card).join('')}</div>`) : `<div class="empty"><p>${state.filters.has('fav') && !state.favs.size ? 'No favorites yet. Tap the star on a resort to pin it to the top.' : 'No resorts match these filters today.'}</p><button class="btn" type="button" data-clear>Clear filters</button></div>`;
  $('#count').textContent = `Showing ${rs.length} of ${all.length} resorts${state.favs.size && !onMap ? ', favorites first' : ''}`;
  document.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', state.filters.has(b.dataset.filter)));
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', state.view === b.dataset.view));
  $('#sort').value = state.sort; if (onMap) showMap();
}
function renderTop() {
  const d = state.data, rs = d.resorts, old = Date.now() - Date.parse(d.generatedAt) > 26 * 36e5;
  $('#updated').textContent = `Last updated ${when(d.generatedAt, 'America/Denver')}`;
  const bad = rs.filter(r => r.status === 'stale' || r.status === 'missing'), msg = [];
  if (state.saved) msg.push('You\'re offline. This is the last saved report.');
  if (old) msg.push('This report is more than a day old, so check the official pages.');
  if (bad.length) msg.push(`Couldn't update ${bad.map(r => r.name).join(', ')} today.`);
  $('#notice').hidden = !msg.length; $('#notice').textContent = msg.join(' ');
  const cur = rs.filter(r => r.status === 'fresh'), top = Math.max(0, ...cur.map(r => r.metrics.new24h ?? 0)), best = cur.filter(r => r.metrics.new24h === top).map(r => r.name);
  const wk = Math.max(0, ...cur.map(r => r.metrics.new7d ?? 0)), wkb = cur.filter(r => r.metrics.new7d === wk).map(r => r.name);
  const next = rs.map(r => r.weather?.nextSnow && { ...r.weather.nextSnow, r: r.name }).filter(Boolean).sort((a, b) => b.chance - a.chance)[0];
  $('#highlight').innerHTML = !cur.length ? '<h2>No current reports yet</h2><p>Check the official links on each card.</p>' : top > 0
    ? `<h2>Most new snow: ${esc(best.join(', '))}, ${inches(top)}</h2><p>${top >= 6 ? 'A powder day by most standards.' : 'Fresh snow in the last 24 hours.'}</p>`
    : `<h2>No new snow in the last 24 hours</h2><p>${wk ? `${esc(wkb.join(', '))} reports the most this week, ${inches(wk)}.` : ''}${next ? ` Best snow chance ahead: ${esc(next.r)}, ${esc(next.name)} (${next.chance}%).` : ''}</p>`;
  const regions = [...new Set(rs.map(r => r.region))].sort(); $('#regionField').hidden = regions.length < 2; $('#region').innerHTML = '<option value="">All regions</option>' + regions.map(x => `<option>${esc(x)}</option>`).join('');
  $('#region').value = state.region;
}
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.star) { state.favs.has(d.star) ? state.favs.delete(d.star) : state.favs.add(d.star); save('favs', [...state.favs]); render(); document.querySelector(`[data-star="${CSS.escape(d.star)}"]`)?.focus({ preventScroll: true }); }
  else if (d.filter) { state.filters.has(d.filter) ? state.filters.delete(d.filter) : state.filters.add(d.filter); render(); }
  else if (d.view) { state.view = d.view; save('view', d.view); render(); }
  else if ('clear' in d) { state.filters.clear(); state.region = ''; state.q = ''; $('#q').value = ''; $('#region').value = ''; render(); }
  else if ('retry' in d) refresh();
});
document.addEventListener('toggle', e => { const id = e.target.dataset?.more; if (id) e.target.open ? state.open.add(id) : state.open.delete(id); }, true);
$('#sort').onchange = e => { state.sort = e.target.value; save('sort', state.sort); render(); };
$('#q').oninput = e => { state.q = e.target.value; render(); };
$('#region').onchange = e => { state.region = e.target.value; render(); if (state.view === 'map') mapUI?.fit(); };
$('#storeNote').textContent = persistent ? 'Favorites are saved on this device only. Export a file to move them to another one.' : 'This browser isn\'t saving favorites, so they reset when you reload. Export a file to keep them.';
$('#export').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'ikon-snow-daily', favorites: [...state.favs] }, null, 1)], { type: 'application/json' })); a.download = 'ikon-snow-favorites.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); $('#backupMsg').textContent = 'Favorites exported.'; };
$('#import').onclick = () => $('#file').click();
$('#file').onchange = async e => { try { const j = JSON.parse(await e.target.files[0].text()), ids = new Set(state.data.resorts.map(r => r.id)); if (!Array.isArray(j.favorites)) throw 0; const keep = j.favorites.filter(x => ids.has(x)); state.favs = new Set(keep); save('favs', keep); render(); $('#backupMsg').textContent = `Imported ${keep.length} favorite${keep.length === 1 ? '' : 's'}.`; } catch { $('#backupMsg').textContent = 'That file isn\'t a favorites backup. Nothing was changed.'; } e.target.value = ''; };
async function refresh() {
  try { const r = await fetch('./data/latest.json', { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); state.data = await r.json(); state.saved = r.headers.get('x-saved-copy') === '1'; renderTop(); render(); }
  catch { if (state.data) { state.saved = true; renderTop(); } else { $('#updated').textContent = 'Report not loaded'; $('#list').innerHTML = '<div class="empty"><p>The snow report couldn\'t load. Check your connection and try again.</p><button class="btn" type="button" data-retry>Try again</button></div>'; } }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); }); addEventListener('online', refresh);
refresh(); startOffline();
