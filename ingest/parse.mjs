// Pure parsing: no network, so it can be tested against saved pages.
const num = s => (s == null || s === '' ? null : Number(s));
const grab = (t, re) => { const m = t.match(re); return m ? num(m[1]) : null; };
export const title = s => s.toLowerCase().replace(/(^|[\s-])\w/g, c => c.toUpperCase());

export function tidyLift(name) { return name.replace(/\s+Lift$/, '').replace(/^Wild Blue Gondola Upper$/, 'Wild Blue Gondola'); }

export function denverParts(d, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute };
}
// "2026-12-30 05:00:00" wall-clock in tz -> ISO instant
export function zonedToIso(s, tz) {
  const m = s.match(/(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/); if (!m) return null;
  const guess = Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]);
  const p = denverParts(new Date(guess), tz);
  const shown = Date.parse(`${p.date}T${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:00Z`);
  return new Date(guess + (guess - shown)).toISOString();
}

export function mdTable(md) {
  const rows = md.split('\n').filter(l => l.trim().startsWith('|')).map(l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
  if (rows.length < 2) return [];
  const head = rows[0];
  return rows.slice(2).map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

export function parsePowdr({ report, lifts, trails }, r) {
  const L = mdTable(lifts), T = mdTable(trails);
  const alpine = T.filter(t => !r.skipSectors.includes(t.Sector));
  const parks = T.filter(t => (/terrain_parks/.test(t.Features) || /Woodward/.test(t.Sector) || /\bpark\b/i.test(t.Name)) && !r.skipSectors.filter(s => !/Woodward/.test(s)).includes(t.Sector) && !/summer/i.test(t.Name));
  const glades = alpine.filter(t => /gladed_trail/.test(t.Features));
  const open = a => a.filter(x => x.Status === 'open').length;
  const pub = report.match(/Published Date:\s*([\d-]+ [\d:]+)/);
  const noGlades = /no (trees or glades|glades)[^.]*open/i.test(report);
  return {
    reportedAt: pub ? zonedToIso(pub[1], r.timezone) : null, stampKind: 'published',
    new24h: grab(report, /24 Hour Total:\s*([\d.]+)/), new48h: grab(report, /48 Hour Total:\s*([\d.]+)/), new7d: grab(report, /7 Day Total:\s*([\d.]+)/),
    season: grab(report, /Season Total:\s*([\d.]+)/), depth: grab(report, /Base Depth:\s*([\d.]+)/), summitDepth: null, surface: null,
    lifts: L.length ? { open: open(L), total: L.length } : null,
    trails: alpine.length ? { open: open(alpine), total: alpine.length, counted: true } : null,
    parks: parks.length ? { open: open(parks), total: parks.length } : null,
    glades: glades.length ? { open: noGlades ? 0 : open(glades), total: glades.length } : null,
    liftList: L.map(l => ({ name: l.Name, status: l.Status }))
  };
}

const isOpen = s => /open|scheduled/i.test(s) && !/closed/i.test(s);
export function parseMtnfeed({ text, summitText, liftList, trailList, now }, r) {
  const t = text, frac = label => { const m = t.match(new RegExp(`(\\d+)\\s*/\\s*(\\d+)\\s*OPEN ${label}`, 'i')); return m ? { open: +m[1], total: +m[2] } : null; };
  const depthOf = s => grab(s, /(\d+)\s*IN\s*CM[\s\S]{0,40}?BASE/i);
  const ago = t.match(/Updated\s+(\d+|an?)\s+(minute|hour|day)s?\s+ago/i);
  const mins = ago ? (isNaN(ago[1]) ? 1 : +ago[1]) * { minute: 1, hour: 60, day: 1440 }[ago[2].toLowerCase()] : null;
  const lifts = frac('LIFTS'), kinds = re => { const a = trailList.filter(x => re.test(x.icons)); return a.length ? { open: a.filter(x => isOpen(x.status)).length, total: a.length } : null; };
  const cond = t.match(/Conditions:\s*([^\n]+)/i);
  // After closing, these sites flip individual lifts to "Closed" while the day's count stays put.
  const afterHours = lifts && liftList.filter(l => isOpen(l.status)).length < lifts.open / 2;
  return {
    reportedAt: mins == null ? null : new Date(now.getTime() - mins * 60000).toISOString(), stampKind: 'feed',
    new24h: grab(t, /Last 24 Hours?:\s*([\d.]+)/i), new48h: grab(t, /Last 48 Hours?:\s*([\d.]+)/i), new7d: grab(t, /Last 7 Days?:\s*([\d.]+)/i),
    season: grab(t, /Season Total:\s*([\d.]+)/i), depth: depthOf(t), summitDepth: summitText ? depthOf(summitText) : null,
    surface: cond ? cond[1].trim().toLowerCase().replace(/ conditions$/, '') : null,
    lifts, trails: frac('TRAILS'), parks: kinds(/terrain-?park/i), glades: kinds(/glade|tree/i),
    liftList: liftList.map(l => ({ name: l.name, status: afterHours ? 'unknown' : isOpen(l.status) ? 'open' : 'closed' }))
  };
}

const LIMITS = { new24h: [0, 60], new48h: [0, 100], new7d: [0, 200], season: [0, 900], depth: [0, 400], summitDepth: [0, 400] };
// Returns { ok, problems }. Bad values are nulled rather than shown.
export function sanity(p, prev) {
  const problems = [];
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) if (p[k] != null && !(p[k] >= lo && p[k] <= hi)) { problems.push(`${k}=${p[k]} out of range`); p[k] = null; }
  if (p.new24h != null && p.new48h != null && p.new48h < p.new24h) { problems.push('48h total below 24h total'); p.new48h = null; }
  for (const k of ['lifts', 'trails', 'parks', 'glades']) if (p[k] && (p[k].open > p[k].total || !p[k].total)) { problems.push(`${k} count invalid`); p[k] = null; }
  if (prev && p.depth != null && prev.depth != null && prev.depth - p.depth > 24) { problems.push(`base depth fell ${prev.depth - p.depth}" since last report`); p.depth = null; }
  return { ok: p.new24h != null && p.lifts != null, problems };
}

export function summarizeForecast(periods) {
  const days = [], ps = periods.slice(0, 8);
  let i = 0;
  const wind = s => { const n = (s.match(/\d+/g) || []).map(Number); return n.length ? Math.max(...n) : null; };
  const low = ps[0].isDaytime ? ps[1]?.temperature : ps[0].temperature;
  if (!ps[0].isDaytime) i = 1;
  for (; i + 1 < ps.length && days.length < 3; i += 2) days.push({ name: ps[i].name.replace("New Year's Day", "New Year's"), date: ps[i].startTime?.slice(0, 10), high: ps[i].temperature, low: ps[i + 1].temperature, wind: Math.max(wind(ps[i].windSpeed) ?? 0, wind(ps[i + 1].windSpeed) ?? 0), text: ps[i].shortForecast });
  const highs = days.map(d => d.high), lows = [low, ...days.map(d => d.low)];
  const cycle = days.filter(d => d.high > 32).length;
  const trend = Math.max(...highs) <= 32 ? 'Staying below freezing' : Math.min(...lows) > 32 ? 'Staying above freezing' : `Freeze-thaw on ${cycle} of the next ${days.length} days`;
  const snow = ps.concat(periods.slice(8)).find(p => /snow/i.test(p.shortForecast) && (p.probabilityOfPrecipitation?.value ?? 0) >= 30);
  return { overnightLow: low, nextHigh: days[0]?.high ?? null, days, trend, maxWind: Math.max(...days.map(d => d.wind)), nextSnow: snow ? { name: snow.name, chance: snow.probabilityOfPrecipitation.value } : null };
}

export function inPolygon([x, y], ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; }
  return c;
}
export function dangerAt(geo, lon, lat) {
  for (const f of geo.features) { const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    if (polys.some(p => inPolygon([lon, lat], p[0]) && !p.slice(1).some(h => inPolygon([lon, lat], h)))) return f.properties; }
  return null;
}

// Fill gaps from our own saved mornings, only when every needed day exists.
export function derive(p, hist, today) {
  const back = n => new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
  const sum = n => { let s = 0; for (let i = 0; i < n; i++) { const v = i === 0 ? p.new24h : hist[back(i)]?.new24h; if (v == null) return null; s += v; } return s; };
  const derived = [];
  if (p.new48h == null && sum(2) != null) { p.new48h = sum(2); derived.push('new48h'); }
  if (p.new7d == null && sum(7) != null) { p.new7d = sum(7); derived.push('new7d'); }
  const all = { ...hist, [today]: { new24h: p.new24h } }, dates = Object.keys(all).sort();
  const sig = dates.filter(d => all[d].new24h >= 4).pop();
  let context = null;
  if (p.new24h > 0) { const bigger = dates.filter(d => d < today && all[d].new24h >= p.new24h).pop(); const since = bigger ?? dates[0]; const n = Math.round((Date.parse(today) - Date.parse(since)) / 864e5); if (n >= 7) context = `Most in 24 hours in ${n} days of tracking`; }
  return { derived, lastSignificant: sig ? { date: sig, amount: all[sig].new24h } : null, trackingSince: dates[0], context };
}
