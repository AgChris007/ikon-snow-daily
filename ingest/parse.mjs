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

const PLANNED = /^(expected|scheduled)$/;
export function parsePowdr({ report, lifts, trails }, r) {
  const L = mdTable(lifts).filter(l => !r.skipSectors.includes(l.Sector)), T = mdTable(trails).map(t => ({ ...t, Status: t.Status.toLowerCase() }));
  const alpine = T.filter(t => !r.skipSectors.includes(t.Sector) && !/ Trails$/.test(t.Sector)); // "... Trails" sectors are summer hiking
  const parks = T.filter(t => (/terrain_parks/.test(t.Features) || /Woodward/i.test(t.Sector) || /\bpark\b/i.test(t.Name)) && !r.skipSectors.filter(s => !/Woodward/i.test(s)).includes(t.Sector) && !/summer/i.test(t.Name));
  const glades = alpine.filter(t => /gladed_trail/.test(t.Features));
  const tally = a => { const n = a.filter(x => x.Status === 'open' || PLANNED.test(x.Status)).length; return a.length ? { open: n, total: a.length, ...(a.some(x => PLANNED.test(x.Status)) && { planned: true }) } : null; };
  const pub = report.match(/Published Date:\s*([\d-]+ [\d:]+)/);
  const noGlades = /no (trees or glades|glades)[^.]*open/i.test(report);
  return {
    reportedAt: pub ? zonedToIso(pub[1], r.timezone) : null, stampKind: 'published',
    new24h: grab(report, /24 Hour Total:\s*([\d.]+)/), new48h: grab(report, /48 Hour Total:\s*([\d.]+)/), new7d: grab(report, /7 Day Total:\s*([\d.]+)/),
    season: grab(report, /Season Total:\s*([\d.]+)/), depth: grab(report, /Base Depth:\s*([\d.]+)/), summitDepth: null, surface: null,
    lifts: tally(L), trails: tally(alpine) && { ...tally(alpine), counted: true }, parks: tally(parks),
    glades: glades.length ? { ...tally(glades), ...(noGlades && { open: 0 }) } : null,
    liftList: L.map(l => ({ name: l.Name, status: l.Status }))
  };
}

const isOpen = s => /open|scheduled/i.test(s) && !/closed/i.test(s);
const cm = v => { const n = v / 2.54; return n < 10 ? Math.round(n * 2) / 2 : Math.round(n); };
export function parseMtnfeed({ text, summitText, liftList, trailList, now }, r) {
  const t = text.replace(/\u00a0/g, ' ').replace(/[ \t]*\n\s*/g, '\n');
  const frac = label => { const m = t.match(new RegExp(`(\\d+)\\s*/\\s*(\\d+)\\n(?:OPEN ${label}|${label} (?:OPEN|SPINNING))(?=\\n|$)`, 'i')); return m && +m[2] ? { open: +m[1], total: +m[2] } : null; };
  // "Last 24 Hours: 3cm", "2CM\nIN\nCM\nLAST 24 HOURS", or 14"\nTODAY
  const snow = (...res) => { for (const re of res) { const m = t.match(re); if (m) return /cm/i.test(m[2] ?? '') ? cm(+m[1]) : +m[1]; } return null; };
  const amount = '([\\d.]+)\\s*(cm|"|”|in)?', last = l => [new RegExp(`Last ${l}:\\s*${amount}`, 'i'), new RegExp(`(?:^|\\n)${amount}\\n(?:IN\\nCM\\n)?LAST ${l}(?=\\n|$)`, 'i')];
  // The depth widget shows inches by default everywhere, with an IN/CM switch after the number.
  const depthOf = s => { const m = s.replace(/\u00a0/g, ' ').match(/(\d+)(?:\s*-\s*(\d+))?\s*(cm)?\s*IN\s*CM[\s\S]{0,40}?(?:BASE|SNOW DEPTH)/i); return m && +m[1] ? [+m[1], m[2] ? +m[2] : null].map(v => (v != null && m[3] ? cm(v) : v)) : [null, null]; };
  const ago = t.match(/Updated\s+(\d+|an?)\s+(second|minute|hour|day)s?\s+ago/i);
  const mins = ago ? (isNaN(ago[1]) ? 1 : +ago[1]) * { second: 1 / 60, minute: 1, hour: 60, day: 1440 }[ago[2].toLowerCase()] : null;
  const lifts = frac('LIFTS'), kinds = re => { const a = trailList.filter(x => re.test(x.icons)); return a.length ? { open: a.filter(x => isOpen(x.status)).length, total: a.length } : null; };
  const cond = t.match(/Conditions:\s*([^\n]+)/i), [depth, depthMax] = depthOf(t), surface = cond?.[1].trim().toLowerCase().replace(/ conditions$/, '');
  // After closing, these sites flip individual lifts to "Closed" while the day's count stays put.
  const afterHours = lifts && liftList.filter(l => isOpen(l.status)).length < lifts.open / 2;
  return {
    reportedAt: mins == null ? null : new Date(now.getTime() - mins * 60000).toISOString(), stampKind: 'feed',
    new24h: snow(...last('24 Hours?'), /(?:^|\n)([\d.]+)("|cm)\nTODAY(?=\n)/i), new48h: snow(...last('48 Hours?'), /(?:^|\n)([\d.]+)("|cm)\n2-DAY(?=\n)/i), new7d: snow(...last('7 Days?')),
    season: snow(/Season(?: Total)?:\s*([\d.]+)\s*(cm)?/i), depth, depthMax, summitDepth: summitText ? depthOf(summitText)[0] : null,
    surface: surface && /[a-z]/.test(surface) ? surface : null,
    lifts: lifts ?? (liftList.length ? { open: liftList.filter(l => isOpen(l.status)).length, total: liftList.length } : null), trails: frac('TRAILS'), parks: frac('PARKS') ?? kinds(/terrain-?park/i), glades: kinds(/glade|tree/i),
    liftList: liftList.map(l => ({ name: l.name, status: afterHours ? 'unknown' : isOpen(l.status) ? 'open' : /hold|standby/i.test(l.status) ? 'hold' : 'closed' }))
  };
}

const LIMITS = { new24h: [0, 60], new48h: [0, 100], new7d: [0, 200], season: [0, 900], depth: [0, 400], depthMax: [0, 400], summitDepth: [0, 400] };
// Returns { ok, problems }. Bad values are nulled rather than shown.
export function sanity(p, prev) {
  const problems = [];
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) if (p[k] != null && !(p[k] >= lo && p[k] <= hi)) { problems.push(`${k}=${p[k]} out of range`); p[k] = null; }
  if (p.new24h != null && p.new48h != null && p.new48h < p.new24h) { problems.push('48h total below 24h total'); p.new48h = null; }
  for (const k of ['lifts', 'trails', 'parks', 'glades']) if (p[k] && p[k].total !== null && (p[k].open > p[k].total || !p[k].total)) { problems.push(`${k} count invalid`); p[k] = null; }
  if (prev && p.depth != null && prev.depth != null && prev.depth - p.depth > 24) { problems.push(`base depth fell ${prev.depth - p.depth}" since last report`); p.depth = null; }
  return { ok: (p.new24h ?? p.new48h ?? p.new7d) != null && p.lifts != null, problems };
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

// Open-Meteo daily values, shaped like the National Weather Service summary above (used in Canada).
export function summarizeDaily(d) {
  const name = (iso, i) => (i === 0 ? 'Today' : new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z')));
  const all = d.time.map((date, i) => ({ name: name(date, i), date, high: Math.round(d.temperature_2m_max[i]), low: Math.round(d.temperature_2m_min[i]), wind: Math.round(d.wind_speed_10m_max[i]), snowCm: d.snowfall_sum[i], chance: d.precipitation_probability_max[i] })), days = all.slice(0, 3);
  const highs = days.map(x => x.high), lows = days.map(x => x.low), cycle = days.filter(x => x.high > 32).length;
  const trend = Math.max(...highs) <= 32 ? 'Staying below freezing' : Math.min(...lows) > 32 ? 'Staying above freezing' : `Freeze-thaw on ${cycle} of the next ${days.length} days`;
  const snow = all.find(x => x.snowCm >= 1 && x.chance >= 30);
  return { overnightLow: days[0].low, nextHigh: days[0].high, days: days.map(({ snowCm, chance, ...x }) => x), trend, maxWind: Math.max(...days.map(x => x.wind)), nextSnow: snow ? { name: snow.name, chance: snow.chance } : null };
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
  const all = { ...hist, [today]: { new24h: Math.max(p.new24h ?? 0, hist[today]?.new24h ?? 0) } }, dates = Object.keys(all).sort();
  const sig = dates.filter(d => all[d].new24h >= 4).pop();
  let context = null;
  if (p.new24h > 0) { const bigger = dates.filter(d => d < today && all[d].new24h >= p.new24h).pop(); const since = bigger ?? dates[0]; const n = Math.round((Date.parse(today) - Date.parse(since)) / 864e5); if (n >= 7) context = `Most in 24 hours in ${n} days of tracking`; }
  return { derived, lastSignificant: sig ? { date: sig, amount: all[sig].new24h } : null, trackingSince: dates[0], context };
}

const dayAnd = (iso, tz) => denverParts(new Date(iso), tz);
// Is this resort finished for the day? Early checks are repeated, because West Coast resorts post later than 8 AM Mountain.
export function isComplete(prev, now, tz) {
  if (prev?.status === 'link') return true; // forecast only, refreshed whenever anything else runs
  if (!prev?.checkedAt || prev.status !== 'fresh') return false;
  const c = dayAnd(prev.checkedAt, tz); if (c.date !== dayAnd(now, tz).date) return false;
  return c.hour >= 11 || (c.hour >= 9 && prev.metrics.lifts?.open > 0);
}
// Daily totals are added up from saved mornings, so an evening check must not replace the day's saved number.
export const keepsHistory = (saved, now, tz) => saved?.new24h == null || denverParts(now, tz).hour < 16;
// Many resorts flip every lift to "closed" outside skiing hours. Keep the day's earlier count, or flag the numbers. Returns true when flagged.
export function settle(p, earlier, now, tz, liveMajors) {
  const { hour, minute } = denverParts(now, tz), h = hour + minute / 60;
  if (h >= 8.5 && h < 16) return false;
  const list = p.liftList, shut = list.filter(l => l.status === 'closed').length, mostShut = list.length ? shut > list.length / 2 : !p.lifts?.open || (p.lifts.total && p.lifts.open < p.lifts.total / 2);
  const ambiguous = liveMajors && !list.some(l => l.status === 'scheduled') && list.some(l => l.status === 'closed' && liveMajors.includes(l.name));
  if (!ambiguous && !mostShut && !(p.lifts?.total && p.lifts.open < p.lifts.total / 2)) return false;
  if (earlier?.metrics?.lifts && !earlier.offHours && earlier.metrics.lifts.open > (p.lifts?.open ?? 0)) { for (const k of ['lifts', 'trails']) if ((earlier.metrics[k]?.open ?? 0) > (p[k]?.open ?? 0)) p[k] = earlier.metrics[k]; for (const l of list) { const e = earlier.major.find(x => x.name === tidyLift(l.name)); if (e) l.status = e.status; } return false; }
  for (const l of list) if (l.status === 'closed') l.status = 'unknown';
  return true;
}
