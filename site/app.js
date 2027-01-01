import { load, save, persistent, startOffline } from './store.js';
import { FACTS } from './facts.js';
import { matches } from './search.js';
import { savedFor, saveOffline, addFile, removeSaved, viewMap } from './trailmaps.js';
import { pull, resume, isBusy, hasToken, saveToken, dropToken, RUN_PAGE } from './pull.js';
const $ = s => document.querySelector(s), esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PASS = { ikon: 'Ikon', epic: 'Epic', independent: 'Independent' }, passOf = r => PASS[r.pass] ? r.pass : 'ikon', where = r => `${esc(r.state)} \u00b7 ${PASS[passOf(r)]}`;
const state = { data: null, saved: false, favs: new Set(load('favs', [])), sort: (k => ['name', 'new24h', 'new48h', 'depth', 'trails', 'season'].includes(k) ? k : 'new24h')(load('sort', 'new24h')), view: load('view', 'list') === 'map' ? 'map' : 'list', show: '', q: '', passes: new Set((p => Array.isArray(p) ? p.filter(k => PASS[k]) : Object.keys(PASS))(load('passes', null))), open: new Set(), rows: new Set(), mapMsg: {} };
const DAY = 864e5, inches = v => (v == null ? null : `${v}"`), pct = f => (f?.total ? Math.round(f.open / f.total * 100) : null);
// tzName is set where clocks no longer change (B.C., Alberta), because older phones would label those zones wrongly.
const when = (iso, tz, tzName) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(!tzName && { timeZoneName: 'short' }) }).format(new Date(iso)) + (tzName ? ` ${tzName}` : '');
const stamped = r => !r.reportedAt ? '' : r.stampKind === 'date' ? `, report ${new Intl.DateTimeFormat('en-US', { timeZone: r.timezone, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(r.reportedAt))}` : `, ${{ feed: 'page updated', checked: 'checked' }[r.stampKind] ?? 'report'} ${when(r.reportedAt, r.timezone, r.tzName)}`;
const dayName = d => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(d + 'T12:00:00Z'));
const STAR = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><path d="m12 3 2.8 5.7 6.2.9-4.500 4.400 1.100 6.200L12 17.300 6.400 20.200l1.100-6.200L3 9.600l6.200-.9z"/></svg>';
const CHEV = '<svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const SUN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.900 4.900l1.400 1.400M17.700 17.700l1.400 1.400M2 12h2M20 12h2M4.900 19.100l1.400-1.400M17.700 6.300l1.400-1.400"/></svg>';
const MOON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.500A8.500 8.500 0 0 1 9.500 4 8.500 8.500 0 1 0 20 14.500z"/></svg>';

const media = matchMedia('(prefers-color-scheme: dark)');
function paintTheme() { const dark = (load('theme', null) ?? (media.matches ? 'dark' : 'light')) === 'dark'; document.documentElement.dataset.theme = dark ? 'dark' : 'light'; $('meta[name=theme-color]').content = dark ? '#191917' : '#F4F3EE'; $('#theme').innerHTML = `${dark ? SUN : MOON}<span>Switch to ${dark ? 'light' : 'dark'} mode</span>`; }
$('#theme').onclick = () => { save('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); paintTheme(); };
media.addEventListener('change', paintTheme); paintTheme();

const val = (r, k) => (k === 'lifts' || k === 'trails' ? pct(r.metrics[k]) : r.metrics[k]);
const onPass = () => state.data.resorts.filter(r => state.passes.has(passOf(r)));
function visible() {
  return onPass().filter(r => (!state.show || (state.show === 'fav' ? state.favs.has(r.id) : r.region === state.show)) && matches(r, state.q))
    .sort((a, b) => state.favs.has(b.id) - state.favs.has(a.id) || (state.sort === 'name' ? 0 : (val(b, state.sort) ?? -1) - (val(a, state.sort) ?? -1)) || a.name.localeCompare(b.name));
}
const star = r => `<button class="star" type="button" data-star="${esc(r.id)}" aria-pressed="${state.favs.has(r.id)}" aria-label="Favorite ${esc(r.name)}">${STAR}</button>`;
const big = (v, l) => `<div><b class="${v == null ? 'none' : ''}">${v == null ? 'Not reported' : inches(v)}</b><span>${l}</span></div>`;
const tag = r => r.status === 'stale' ? '<span class="tag">Couldn\'t update today. Showing the last good report.</span>' : r.status === 'awaiting' ? '<span class="tag">Resort hasn\'t posted today\'s report yet</span>' : r.status === 'missing' ? '<span class="tag">Report unavailable. Use the official link.</span>' : '';
const depth = r => r.metrics.depth == null ? 'Not reported' : `${r.metrics.depthMax ? `${r.metrics.depth}\u2013${inches(r.metrics.depthMax)}` : inches(r.metrics.depth)} ${r.depthLabel.toLowerCase()}${r.metrics.summitDepth != null ? `, ${inches(r.metrics.summitDepth)} summit` : ''}`;
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : null;
const count = f => !f ? 'Not reported' : f.total == null ? `${f.open} open (total not given)` : `${f.open} of ${f.total} ${f.planned ? 'scheduled' : 'open'}`;
const link = (u, t) => u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>` : '';

const ext = n => n.replace(',', ' ext. ');
function patrol(r) {
  const f = FACTS[r.id]; if (!f) return '';
  const call = f.patrol.map(p => `<a class="call" href="tel:${esc((/^\d{3}-/.test(p.phone) ? '+1-' : '') + p.phone)}">${f.patrolNote?.startsWith('No patrol') ? 'Resort line' : `Ski patrol${p.label ? `, ${esc(p.label)}` : ''}`}: <b>${esc(ext(p.phone))}</b></a>`).join('');
  return `<div class="patrol">${call}${f.patrolNote ? `<p class="muted small">${esc(f.patrolNote)}</p>` : ''}</div>`;
}
function mapsBlock(r) {
  const f = FACTS[r.id]; if (!f) return '';
  const saved = savedFor(r.id), fav = state.favs.has(r.id), m = state.mapMsg[r.id] ?? {}, can = f.maps.filter(x => x.kind === 'image' || x.cors), left = can.filter(x => !saved.some(s => s.url === x.url || s.from === x.url)), pdfs = f.maps.filter(x => x.kind === 'pdf' && !x.cors);
  const live = f.maps.filter(x => !saved.some(s => s.from === x.url)), extra = saved.filter(s => !f.maps.some(x => x.url === s.url));
  const see = (x, on) => `<button class="text" type="button" data-see="${esc(r.id)}" data-url="${esc(x.url)}">${esc(x.label)}${on ? ' (saved)' : ''}</button>`;
  return `<div class="maps" data-maps="${esc(r.id)}"><div class="links">${extra.map(s => see(s, true)).join('')}${live.map(x => x.kind === 'image' ? see(x, saved.some(s => s.url === x.url)) : link(x.url, `${esc(x.label)}${x.kind === 'pdf' ? ' (PDF)' : ''}`)).join('')}${link(f.mapPage, 'Resort map page')}</div>
   ${fav || saved.length ? `<div class="row">${fav && left.length ? `<button class="btn" type="button" data-savemap="${esc(r.id)}" ${m.busy ? 'disabled' : ''}>${m.busy ? 'Saving' : left.length > 1 ? 'Save trail maps offline' : 'Save trail map offline'}</button>` : ''}${fav && (pdfs.length || !can.length) ? `<button class="btn" type="button" data-addmap="${esc(r.id)}" ${m.busy ? 'disabled' : ''}>Add downloaded map</button>` : ''}${saved.length ? `<button class="btn" type="button" data-dropmap="${esc(r.id)}" ${m.busy ? 'disabled' : ''}>Remove saved maps</button>` : ''}</div>` : '<p class="muted small">Star this resort to save its trail maps offline.</p>'}
   <p class="muted small" role="status">${esc(m.text ?? (saved.length ? 'Saved on this device. Opens without a connection.' : fav && !can.length && pdfs.length ? 'This resort only offers a PDF. Open it, download it, then add it here to keep it offline.' : ''))}</p></div>`;
}
const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
const routes = r => { const to = encodeURIComponent(FACTS[r.id].place), g = ['Google Maps', `https://www.google.com/maps/dir/?api=1&destination=${to}`], a = ['Apple Maps', `https://maps.apple.com/?daddr=${to}&dirflg=d`]; return apple ? [a, g] : [g, a]; };
function parking(r) {
  const f = FACTS[r.id], cls = { Free: 'free', Paid: 'paid' };
  return `<div><h3>Parking</h3><ul class="lifts park">${f.parking.map(p => `<li><span>${esc(p.lot)}${p.note ? `<small class="muted">${esc(p.note)}</small>` : ''}</span><span class="cost ${cls[p.cost] ?? ''}">${esc(p.cost)}</span></li>`).join('')}</ul><p class="muted small">Checked Jan 1, 2027.${f.parking.some(p => p.cost === 'Not stated') ? ' Not stated means the resort\'s site doesn\'t say.' : ''}</p></div>`;
}
const out = (u, t) => `<a class="btn" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>`;
// The four things a skier opens a resort for, one tap each.
function actions(r) {
  const f = FACTS[r.id], pick = savedFor(r.id)[0] ?? f.maps.find(m => m.kind === 'image');
  return `<div class="acts" data-acts="${esc(r.id)}">${pick ? `<button class="btn" type="button" data-see="${esc(r.id)}" data-url="${esc(pick.url)}">Trail map</button>` : out(f.maps[0]?.url ?? f.mapPage, 'Trail map')}${r.links.webcams ? out(r.links.webcams, 'Webcams') : ''}${out(routes(r)[0][1], 'Directions')}${out(r.links.report, 'Official report')}</div>`;
}
const parkHint = r => { const c = new Set(FACTS[r.id].parking.map(p => p.cost)); return c.has('Free') ? (c.size > 1 ? 'Some free parking' : 'Free parking') : c.has('Free or paid') ? 'Free or paid parking' : c.has('Paid') && c.size === 1 ? 'Paid parking' : ''; };
const mapHint = r => savedFor(r.id).length ? 'Saved offline' : '';
const section = (r, key, title, hint, body) => `<details class="sec" data-more="${esc(r.id)}:${key}" ${state.open.has(`${r.id}:${key}`) ? 'open' : ''}><summary><b>${title}</b><span class="muted" ${key === 'maps' ? `data-maphint="${esc(r.id)}"` : ''}>${esc(hint)}</span>${CHEV}</summary><div class="in">${body}</div></details>`;
function details(r, inList = true) {
  const m = r.metrics, w = r.weather, a = r.avalanche, last = r.lastSignificant, f = FACTS[r.id], linkOnly = r.status === 'link', up = r.major.filter(l => l.status === 'open').length, known = r.major.some(l => l.status !== 'unknown');
  const temps = w ? `<dt>Tonight / next high</dt><dd>${w.overnightLow}° / ${w.nextHigh}°F</dd>` : '', acres = `<dt>Skiable acres</dt><dd>${f.acres.toLocaleString('en-US')}${f.acresNote ? ` <small class="muted">${esc(f.acresNote)}</small>` : ''}</dd>`;
  const facts = [...(inList ? [['New snow, 7 days', inches(m.new7d)]] : []), ['Lifts', m.lifts && count(m.lifts)], ['Runs', m.trails && count(m.trails)], ['Snow depth', depth(r) === 'Not reported' ? null : depth(r)], ['Surface', cap(m.surface)], ['Season total', inches(m.season)]], gaps = linkOnly ? [] : facts.filter(x => !x[1]).map(x => x[0].toLowerCase());
  const notes = [gaps.length && `Not reported: ${gaps.join(', ')}.`, r.snowNote ?? (r.snowAt && `Snowfall measured at the ${r.snowAt}.`), r.context, r.offHours && 'Checked outside skiing hours, so open counts may read low.', r.liftNote].filter(Boolean);
  return `${patrol(r)}${tag(r) ? `<div>${tag(r)}</div>` : ''}${linkOnly ? `<p>${esc(r.why)}</p>` : ''}
  <dl class="kv">${linkOnly ? '' : facts.filter(x => x[1]).map(([t, v]) => `<dt>${t}</dt><dd>${esc(v)}</dd>`).join('')}${temps}${acres}</dl>
  ${notes.length || stamped(r) ? `<p class="muted small">${esc([...notes.map(n => /[.!?]$/.test(n) ? n : `${n}.`), stamped(r) && `${cap(stamped(r).slice(2))}.`].filter(Boolean).join(' '))}</p>` : ''}
  ${actions(r)}
  <div class="secs">${linkOnly ? '' : section(r, 'lifts', 'Major lifts', r.major.length && known ? `${up} of ${r.major.length} open` : '', `${!r.major.length ? `<p class="muted">Lift-by-lift status isn't available here. ${link(r.links.report, 'See it on the official report')}</p>` : !known ? '<p class="muted">The resort\'s lift list showed closed for the night when we checked, so individual lifts aren\'t shown.</p>' : `<ul class="lifts">${r.major.map(l => `<li class="${/open|scheduled|expected/.test(l.status) ? '' : 'closed'}"><span>${esc(l.name)}</span><span>${{ open: 'Open', closed: 'Closed', expected: 'Scheduled', scheduled: 'Scheduled', hold: 'On hold' }[l.status] ?? 'Not reported'}</span></li>`).join('')}</ul>`}
   <dl class="kv"><dt>Terrain parks</dt><dd>${count(m.parks)}</dd><dt>Glades</dt><dd>${count(m.glades)}</dd><dt>Last 4"+ day</dt><dd>${last ? `${dayName(last.date)}, ${inches(last.amount)}` : r.trackingSince ? `None since ${dayName(r.trackingSince)}` : 'Not tracked yet'}</dd></dl>`)}
  ${section(r, 'weather', 'Weather', !w ? '' : w.nextSnow ? `Snow ${w.nextSnow.name}, ${w.nextSnow.chance}%` : 'No snow likely', `${w ? `<p>${esc(w.trend)}. Wind up to ${w.maxWind} mph. Forecast for ${w.elevationFt.toLocaleString()} ft.</p><ul class="lifts">${w.days.map(d => `<li><span>${esc(d.name)}</span><span>${d.high}° / ${d.low}°, ${d.wind} mph</span></li>`).join('')}</ul>` : '<p class="muted">Forecast unavailable today.</p>'}<div class="links">${link(r.links.openSnow, 'OpenSnow forecast')}</div>`)}
  ${section(r, 'avy', 'Avalanche danger', a?.level ? `${cap(a.label)}, ${a.level} of 5` : 'No rating', `<p>${a?.level ? `${esc(a.center)} rates backcountry danger ${esc(a.label)}. This covers terrain outside the resort.` : a?.center ? `No current rating from ${esc(a.center)}.` : a?.unavailable ? 'Rating unavailable today.' : 'No avalanche center covers this area.'} ${a?.center || a?.unavailable ? link(a.url, 'Official avalanche forecast') : ''}</p>`)}
  ${section(r, 'maps', 'Trail maps', mapHint(r), mapsBlock(r))}
  ${section(r, 'travel', 'Getting there', parkHint(r), `<p>${esc(r.access)}</p><div class="row">${routes(r).map(([t, u]) => out(u, t)).join('')}</div>${parking(r)}<div class="links">${link(r.links.parking, 'Parking and access page')}${link(r.links.roads, 'Road conditions')}</div>`)}</div>`;
}
// Full card, used when a pin is tapped on the map.
const card = r => `<article class="card" aria-labelledby="n-${esc(r.id)}"><div class="head"><div><h2 id="n-${esc(r.id)}">${esc(r.name)}</h2><p class="muted">${where(r)}</p></div>${star(r)}</div>${r.status === 'link' ? '' : `<div class="snow">${big(r.metrics.new24h, 'new in 24h')}${big(r.metrics.new48h, '48 hours')}${big(r.metrics.new7d, '7 days')}</div>`}${details(r, false)}</article>`;

const COLS = [['new24h', '24h', 'New snow, 24 hours'], ['new48h', '48h', 'New snow, 48 hours'], ['depth', 'Base', 'Snow depth'], ['trails', 'Runs', 'Percent of runs open'], ['season', 'Season', 'Season total']];
const text = (k, v) => v == null ? '\u2013' : k === 'lifts' || k === 'trails' ? `${v}%` : inches(v);
const heads = () => `<div class="cols" role="group" aria-label="Sort by"><button type="button" class="az" data-sort="name" aria-pressed="${state.sort === 'name'}" aria-label="Resort name, A to Z">A\u2013Z</button>${COLS.map(([k, l, t]) => `<button type="button" class="c-${k}" data-sort="${k}" aria-pressed="${state.sort === k}" aria-label="${t}">${l}</button>`).join('')}</div>`;
const flag = r => r.status === 'link' ? '<em>Official site only</em>' : r.status === 'fresh' ? '' : '<em class="old">Not today\'s report</em>';
const row = r => { const on = state.rows.has(r.id); return `<li class="row-r${on ? ' open' : ''}" data-id="${esc(r.id)}"><div class="line">${star(r)}<button class="rowbtn" type="button" data-row="${esc(r.id)}" aria-expanded="${on}"><span class="nm"><b>${esc(r.name)}</b> <span class="muted">${where(r)}</span> ${flag(r)}</span><span class="nums">${COLS.map(([k, , t]) => { const v = val(r, k); return `<span class="c-${k}${v ? '' : ' zero'}${state.sort === k ? ' by' : ''}"><span class="sr">${t}: </span>${v == null ? '<span class="sr">not reported</span><span aria-hidden="true">\u2013</span>' : text(k, v)}</span>`; }).join('')}</span>${CHEV}</button></div>${on ? `<div class="detail">${details(r)}</div>` : ''}</li>`; };
function list(rs) {
  const fav = rs.filter(r => state.favs.has(r.id)), rest = rs.filter(r => !state.favs.has(r.id)), group = (t, g) => g.length ? `${fav.length && rest.length ? `<h2 class="group">${t}</h2>` : ''}<ul class="rows">${g.map(row).join('')}</ul>` : '';
  return `${heads()}${group('Favorites', fav)}${group('All other resorts', rest)}<p class="muted small foot">\u2013 means the resort doesn't report that number.</p>`;
}

let mapUI = null, mapLoading = null;
async function showMap() {
  try {
    mapLoading ??= import('./map.js').then(m => m.createMap({ root: $('#mapview'), esc, val, isFav: id => state.favs.has(id), card, by: load('mapBy', 'new24h'), onBy: k => save('mapBy', k) }));
    mapUI = await mapLoading; if (state.view === 'map') mapUI.update(visible(), state.data.resorts);
  } catch { mapLoading = null; if (state.view === 'map') { $('#mapview').hidden = true; $('#list').innerHTML = '<div class="empty"><p>The map couldn\'t load. Check your connection and try again.</p><button class="btn" type="button" data-view="map">Try again</button></div>'; } }
}
function render() {
  if (!state.data) return;
  const onMap = state.view === 'map', rs = visible(), all = state.data.resorts; document.body.classList.toggle('on-map', onMap); $('#mapview').hidden = !onMap;
  const none = !state.passes.size ? 'Turn on Ikon, Epic or Independent to see resorts.' : state.show === 'fav' && !state.favs.size ? 'No favorites yet. Tap the star next to a resort to keep it at the top.' : `No resorts match${state.q.trim() ? ` "${esc(state.q.trim())}"` : ''}${state.show ? ' in this group' : ''}.`;
  $('#list').innerHTML = !rs.length ? `<div class="empty"><p>${none}</p><button class="btn" type="button" data-clear>Show all resorts</button></div>` : onMap ? '' : list(rs);
  $('#count').textContent = rs.length < all.length ? `${rs.length} of ${all.length} resorts` : state.favs.size ? '' : onMap ? 'Tap a pin for the resort\'s report.' : 'Tap a resort for details, or a star to keep it on top.';
  document.querySelectorAll('.seg [data-view]').forEach(b => b.setAttribute('aria-pressed', state.view === b.dataset.view));
  document.querySelectorAll('[data-pass]').forEach(b => b.setAttribute('aria-pressed', state.passes.has(b.dataset.pass)));
  $('#show').value = state.show; paintCollapse(); if (onMap) showMap();
}
function renderTop() {
  const d = state.data, rs = onPass(), old = Date.now() - Date.parse(d.generatedAt) > 26 * 36e5;
  $('#updated').textContent = `Updated ${new Intl.DateTimeFormat('en-US', { ...(new Date(d.generatedAt).toDateString() !== new Date().toDateString() && { weekday: 'short', month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' }).format(new Date(d.generatedAt))}`;
  const bad = rs.filter(r => r.status === 'stale' || r.status === 'missing'), msg = [];
  if (state.saved) msg.push('You\'re offline. This is the last saved report.');
  if (old) msg.push('This report is more than a day old, so check the official pages.');
  if (bad.length) msg.push(`Couldn't update ${bad.map(r => r.name).join(', ')} today.`);
  $('#notice').hidden = !msg.length; $('#notice').textContent = msg.join(' ');
  const cur = rs.filter(r => r.status === 'fresh'), top = Math.max(0, ...cur.map(r => r.metrics.new24h ?? 0)), best = cur.filter(r => r.metrics.new24h === top).map(r => r.name);
  const wk = Math.max(0, ...cur.map(r => r.metrics.new7d ?? 0)), wkb = cur.filter(r => r.metrics.new7d === wk).map(r => r.name);
  const next = rs.map(r => r.weather?.nextSnow && { ...r.weather.nextSnow, r: r.name }).filter(Boolean).sort((a, b) => b.chance - a.chance)[0];
  const lead = top > 0 ? cur.find(r => r.metrics.new24h === top) : null, h = $('#highlight'); h.disabled = !lead; h.dataset.go = lead?.id ?? '';
  h.hidden = !rs.length; h.innerHTML = !cur.length ? '<span>No current reports yet. Check each resort\'s official report.</span>' : lead ? `<span>Most new snow: <b>${esc(best.slice(0, 3).join(', '))}${best.length > 3 ? ` and ${best.length - 3} more` : ''}, ${inches(top)}</b></span>${CHEV}`
    : `<span>No new snow in the last 24 hours.${wk ? ` Most this week: <b>${esc(wkb[0])}, ${inches(wk)}</b>.` : ''}${next ? ` Best chance ahead: ${esc(next.r)}, ${esc(next.name)} (${next.chance}%).` : ''}</span>`;
  const regions = [...new Set(d.resorts.map(r => r.region))].sort(); $('#show').innerHTML = '<option value="">All resorts</option><option value="fav">Favorites</option>' + regions.map(x => `<option value="${esc(x)}">${esc(x === 'West Coast & Pacific Northwest' ? 'West Coast' : x)}</option>`).join('');
  $('#show').value = state.show;
}
const byId = id => state.data.resorts.find(r => r.id === id);
function toggleRow(b, id) {
  const open = !state.rows.has(id), li = b.closest('li'); open ? state.rows.add(id) : state.rows.delete(id);
  b.setAttribute('aria-expanded', open); li.classList.toggle('open', open); open ? li.insertAdjacentHTML('beforeend', `<div class="detail">${details(byId(id))}</div>`) : li.querySelector('.detail')?.remove(); paintCollapse();
}
const paintCollapse = () => { $('#collapse').hidden = state.view === 'map' || !document.querySelector('.row-r.open'); };
function collapseAll() {
  // Stay with the resort being read instead of jumping when the page shortens.
  const top = $('.cols').getBoundingClientRect().height, open = [...document.querySelectorAll('.row-r.open')], at = [...document.querySelectorAll('.row-r')].find(li => li.getBoundingClientRect().bottom > top + 8), y = at?.getBoundingClientRect().top;
  state.rows.clear(); state.open.clear();
  open.forEach(li => { li.classList.remove('open'); li.querySelector('.detail')?.remove(); li.querySelector('.rowbtn').setAttribute('aria-expanded', 'false'); });
  if (at) { scrollBy({ top: at.getBoundingClientRect().top - Math.max(y, top + 8), behavior: 'instant' }); at.querySelector('.rowbtn').focus({ preventScroll: true }); }
  paintCollapse();
}
const allPasses = () => { state.passes = new Set(Object.keys(PASS)); save('passes', [...state.passes]); renderTop(); };
function goTo(id) {
  if (!visible().some(r => r.id === id)) { allPasses(); state.q = state.show = ''; $('#q').value = ''; } state.rows.add(id); render();
  const b = document.querySelector(`[data-row="${CSS.escape(id)}"]`); b.closest('li').scrollIntoView({ block: 'start' }); b.focus({ preventScroll: true });
}
let adding = null;
const paintMaps = id => { document.querySelectorAll(`[data-maps="${CSS.escape(id)}"]`).forEach(el => { el.outerHTML = mapsBlock(byId(id)); }); document.querySelectorAll(`[data-maphint="${CSS.escape(id)}"]`).forEach(el => { el.textContent = mapHint(byId(id)); }); document.querySelectorAll(`[data-acts="${CSS.escape(id)}"]`).forEach(el => { el.outerHTML = actions(byId(id)); }); };
async function mapJob(id, doing, job, failed) {
  state.mapMsg[id] = { busy: true, text: doing }; paintMaps(id);
  try { await job(id); delete state.mapMsg[id]; } catch { state.mapMsg[id] = { text: failed }; } paintMaps(id);
}
document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.star) { state.favs.has(d.star) ? state.favs.delete(d.star) : state.favs.add(d.star); save('favs', [...state.favs]); render(); document.querySelector(`[data-star="${CSS.escape(d.star)}"]`)?.focus({ preventScroll: true }); }
  else if (d.sort) { state.sort = d.sort; save('sort', d.sort); render(); document.querySelector(`[data-sort="${d.sort}"]`)?.focus({ preventScroll: true }); }
  else if (d.go) goTo(d.go);
  else if (d.view) { state.view = d.view; save('view', d.view); render(); }
  else if (d.pass) { state.passes.has(d.pass) ? state.passes.delete(d.pass) : state.passes.add(d.pass); save('passes', [...state.passes]); renderTop(); render(); if (state.view === 'map' && state.passes.size) mapUI?.fit(); }
  else if ('clear' in d) { allPasses(); state.show = ''; state.q = ''; $('#q').value = ''; render(); }
  else if ('retry' in d) refresh();
  else if (d.row) toggleRow(b, d.row);
  else if (d.see) { const r = byId(d.see), s = savedFor(d.see).find(x => x.url === d.url); viewMap(r.name, s ?? FACTS[d.see].maps.find(x => x.url === d.url)); }
  else if (d.savemap) mapJob(d.savemap, 'Saving to this device', id => saveOffline(id, FACTS[id].maps.filter(x => x.kind === 'image' || x.cors)), 'The map couldn\'t be saved. Check your connection and free space, then try again.');
  else if (d.addmap) { adding = d.addmap; $('#mapFile').click(); }
  else if (d.dropmap) mapJob(d.dropmap, 'Removing', removeSaved, 'The saved maps couldn\'t be removed.');
});
document.addEventListener('toggle', e => { const id = e.target.dataset?.more; if (id) e.target.open ? state.open.add(id) : state.open.delete(id); }, true);
$('#q').oninput = e => { state.q = e.target.value; render(); };
$('#show').onchange = e => { state.show = e.target.value; render(); if (state.view === 'map') mapUI?.fit(); };
$('#collapse').onclick = collapseAll;
$('#settingsOpen').onclick = () => $('#settings').showModal();
$('#settingsClose').onclick = () => $('#settings').close();
$('#storeNote').textContent = persistent ? 'Favorites are saved on this device only. Export a file to move them to another one.' : 'This browser isn\'t saving favorites, so they reset when you reload. Export a file to keep them.';
$('#export').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'ikon-snow-daily', favorites: [...state.favs] }, null, 1)], { type: 'application/json' })); a.download = 'powder-board-favorites.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); $('#backupMsg').textContent = 'Favorites exported.'; };
$('#import').onclick = () => $('#file').click();
$('#file').onchange = async e => { try { const j = JSON.parse(await e.target.files[0].text()), ids = new Set(state.data.resorts.map(r => r.id)); if (!Array.isArray(j.favorites)) throw 0; const keep = j.favorites.filter(x => ids.has(x)); state.favs = new Set(keep); save('favs', keep); render(); $('#backupMsg').textContent = `Imported ${keep.length} favorite${keep.length === 1 ? '' : 's'}.`; } catch { $('#backupMsg').textContent = 'That file isn\'t a favorites backup. Nothing was changed.'; } e.target.value = ''; };
async function refresh(fresh) {
  try { const r = await fetch(`./data/latest.json${fresh === true ? `?t=${Date.now()}` : ''}`, { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); state.data = await r.json(); state.saved = r.headers.get('x-saved-copy') === '1'; renderTop(); render(); }
  catch { if (state.data) { state.saved = true; renderTop(); } else { $('#updated').textContent = 'Report not loaded'; $('#list').innerHTML = '<div class="empty"><p>The snow report couldn\'t load. Check your connection and try again.</p><button class="btn" type="button" data-retry>Try again</button></div>'; } }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); }); addEventListener('online', () => refresh());
$('#mapFile').onchange = e => { const f = e.target.files[0], id = adding; e.target.value = ''; if (f && id) mapJob(id, 'Adding the map', () => addFile(id, f), 'That file couldn\'t be added. Choose the trail map PDF or a picture of it.'); };
$('#viewerClose').onclick = () => $('#viewer').close();
const puller = {
  say: (text, act) => { $('#pullBox').hidden = false; $('#pullMsg').textContent = text; $('#pullSetup').hidden = $('#pullRun').hidden = act !== 'setup'; },
  latest: async () => { await refresh(true); return state.data && !state.saved ? state.data.generatedAt : null; },
  paint: () => { $('#pull').disabled = isBusy(); $('#pull').classList.toggle('spin', isBusy()); }
};
const paintToken = () => { $('#dropToken').hidden = !hasToken(); $('#token').placeholder = hasToken() ? 'Saved on this device' : ''; };
$('#pullRun').href = RUN_PAGE; paintToken();
$('#pull').onclick = () => pull(puller);
$('#pullSetup').onclick = () => { $('#settings').showModal(); $('#setup').open = true; $('#token').focus(); };
$('#tokenForm').onsubmit = async e => { e.preventDefault(); $('#tokenMsg').textContent = 'Checking with GitHub'; const bad = await saveToken($('#token').value); if (!bad) $('#token').value = ''; $('#tokenMsg').textContent = bad || 'Token saved. Use the refresh button at the top to request an update.'; paintToken(); };
$('#dropToken').onclick = () => { dropToken(); paintToken(); $('#tokenMsg').textContent = 'Token removed from this device.'; };
refresh().then(() => resume(puller)); startOffline();
