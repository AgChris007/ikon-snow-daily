// Readers for resort pages that don't share the mtnfeed or powdr format.
// Each parse() is pure: page text in (lines joined by "|", table tabs as "~"), numbers in inches out.
import { zonedToIso, denverParts } from './parse.mjs';

export const flat = s => s.replace(/\u00a0/g, ' ').replace(/[\u200b\u2060]/g, '').replace(/\s*\n\s*/g, '|').replace(/\t/g, '~');
const NUM = '(\\d+(?:\\.\\d+)?)(?:\\s*[-–]\\s*(\\d+(?:\\.\\d+)?))?\\s*\\|?\\s*(cm\\b|in\\b|["”″])';
export const toInches = (v, unit) => { if (v == null) return null; if (!/cm/i.test(unit ?? '')) return +v; const n = v / 2.54; return n < 10 ? Math.round(n * 2) / 2 : Math.round(n); };
const val = m => (m ? toInches(+m[1], m[3]) : null);
export const after = (t, label) => val(t.match(new RegExp(`${label}\\s*[:*]*\\s*\\|?\\s*${NUM}`, 'i')));
export const before = (t, label) => val(t.match(new RegExp(`(?:^|\\|)${NUM}\\|(?:${label})`, 'i')));
export const either = (t, label) => after(t, label) ?? before(t, label);
export const frac = (t, re) => { const m = t.match(re); return m ? { open: +m[1], total: +m[2] } : null; };
// Text from match a up to the next match of b (searched after a, so the two patterns may overlap).
const upTo = (t, a, b) => { const m = t.match(a); if (!m) return ''; const s = t.slice(m.index), n = m[0].length, j = b ? s.slice(n).search(b) : -1; return j < 0 ? s : s.slice(0, n + j); };

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
// Reads the first date in s: "Dec 30, 2026 7:39 AM", "07:39 AM Dec 30, 2026", "2:54 PM 30 December, 2026", "12/30/26, 6:00 AM", "Wednesday 06:29 PM".
export function stamp(s, tz, now) {
  if (!s) return null;
  const here = denverParts(now, tz), clock = s.match(/(\d{1,2}):(\d\d)\s*([ap])\.?m/i);
  const h = clock ? (+clock[1] % 12) + (/p/i.test(clock[3]) ? 12 : 0) : 0, min = clock ? +clock[2] : 0;
  let y, mo, d, m;
  if ((m = s.match(/(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)/))) return { at: zonedToIso(m[0], tz), dateOnly: false };
  if ((m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) { mo = +m[1]; d = +m[2]; y = +m[3] % 100 + 2000; }
  else if ((m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?/i))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = +m[2]; y = m[3] && +m[3]; }
  else if ((m = s.match(/\b(\d{1,2}) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*,? (\d{4})/i))) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
  else if ((m = s.match(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*day\b/i))) { const base = new Date(here.date + 'T12:00:00Z'), back = (base.getUTCDay() - DAYS.indexOf(m[1].toLowerCase()) + 7) % 7; const x = new Date(base - back * 864e5); y = x.getUTCFullYear(); mo = x.getUTCMonth() + 1; d = x.getUTCDate(); }
  else return null;
  if (!y) { y = +here.date.slice(0, 4); if (mo > +here.date.slice(5, 7) + 1) y--; }
  const p = n => String(n).padStart(2, '0');
  return { at: zonedToIso(`${y}-${p(mo)}-${p(d)} ${clock ? p(h) : '12'}:${p(min)}`, tz), dateOnly: !clock };
}
const latest = list => list.filter(Boolean).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;

export function lift(s) { return /scheduled|expected|projected/i.test(s) ? 'scheduled' : /hold|standby|delay/i.test(s) ? 'hold' : /open/i.test(s) ? 'open' : /clos/i.test(s) ? 'closed' : 'unknown'; }
const rows = (t, re) => [...t.matchAll(re)].map(m => ({ name: m[1].trim(), status: lift(m[2]) }));
const tally = list => (list.length ? { open: list.filter(l => /open|scheduled/.test(l.status)).length, total: list.length, ...(list.some(l => l.status === 'scheduled') && { planned: true }) } : null);
const COND = /\|(?:Primary Surface)\|([^|]+)/i;

const aspen = ([t], _, r) => { const s = upTo(t, new RegExp(`${r.pageName} Snow & Trail Report`), / Snow & Trail Report/); const n = l => { const m = s.match(new RegExp(`(\\d+(?:\\.\\d+)?)["”]\\|\\d+(?:\\.\\d+)?cm\\|${l}`, 'i')); return m ? +m[1] : null; };
  return { when: s.match(/Updated [^|]+/)?.[0], new24h: n('24 hr'), new48h: n('48 hr'), new7d: n('7 day'), depth: n('base depth'), lifts: frac(s, /(\d+)\|of (\d+)\|Lifts Open/i), trails: frac(s, /(\d+)\|of (\d+)\|Trails Open/i) }; };

const boyne = ([t], { boyneLifts }) => { const s = l => either(t, l), head = frac(t, /Lifts(?: Open)?\|(\d+)\|of (\d+)/i) ?? frac(t, /(\d+) of (\d+) Lifts Open/i);
  const lifts = best(head, boyneLifts);
  return { when: [...t.matchAll(/Last updated: ([^|]+(?:\| ?\d+:\d\d ?[AP]M)?)/gi)].map(m => m[1]), kind: 'feed', new24h: s('Snow 24 Hrs\\.'), new48h: s('Snow 48 Hrs\\.'), new7d: s('Snow 7 Days'), season: s('Snow Season Total'), ...range(t, 'Base Depth'), surface: t.match(COND)?.[1],
    lifts, trails: frac(t, /Trails(?: Open)?\|(\d+)\|of (\d+)/i) ?? frac(t, /(\d+) of (\d+) Trails Open/i), parks: frac(t, /Parks\|(\d+)\|of (\d+)/i) ?? frac(t, /(\d+) of (\d+) Parks Open/i), liftList: boyneLifts }; };
function range(t, label) { const m = t.match(new RegExp(`${label}\\s*\\|\\s*${NUM}`, 'i')); return { depth: val(m), depthMax: m?.[2] ? toInches(+m[2], m[3]) : null }; }

// Vail Resorts pages carry their numbers as page data: snow on one page, lifts and trails on the other.
const vail = ([, t = ''], { vailSnow: s, vailFeed: f }) => {
  if (!s) throw new Error('no snow data on the page');
  const n = k => (/^\d+(\.\d+)?$/.test(s[k]?.Inches ?? '') ? +s[k].Inches : null), runs = (f?.trails ?? []).length ? { open: f.trails.filter(Boolean).length, total: f.trails.length } : null;
  const head = l => frac(t, new RegExp(`(?:^|\\|)(\\d+) ?\\/ ?(\\d+)\\|${l} OPEN`, 'i')), trails = head('TRAILS') ?? runs, list = (f?.lifts ?? []).map(l => ({ name: l.name, status: lift(l.status) }));
  return { when: s.LastUpdatedText?.replace(/^Updated /, ''), new24h: n('TwentyFourHourSnowfall'), new48h: n('FortyEightHourSnowfall'), new7d: n('SevenDaySnowfall'), season: n('CurrentSeason'), depth: n('BaseDepth') === 0 && trails?.open ? null : n('BaseDepth'), surface: s.OverallSnowConditions, lifts: head('LIFTS') ?? tally(list), trails, liftList: list };
};
const ACC = { // name -> { pages, ready, parse }
  aspen: { ready: /(Lifts Open[\s\S]*){4}/i, parse: aspen },
  boyne: { ready: /Snow (24|48) Hrs/i, parse: boyne },
  vail: { ready: /Base\|? ?Depth/i, parse: vail },
  telluride: { ready: /lifts open/i, parse: ([t], { telLifts }) => ({ when: t.match(/Last Updated: ([^|]+)/i)?.[1], new24h: after(t, 'Last 24 hours'), new48h: after(t, 'Last 48 hours'), new7d: after(t, 'Last 7 days'), season: after(t, 'Season total'), depth: after(t, 'Snow depth'), surface: t.match(/Current snow condition\|([^|]+)/i)?.[1], lifts: frac(t, /(\d+)\/(\d+)\|lifts open/i), trails: frac(t, /(\d+)\/(\d+)\|trails open/i), liftList: telLifts }) },
  monarch: { ready: /Lifts Open/i, parse: ([t]) => { const m = t.match(/((?:\d+(?:\.\d+)?["”]~)+\d+(?:\.\d+)?["”])\|(Overnight~[^|]+)/i), vals = m?.[1].split('~').map(parseFloat) ?? [], names = m?.[2].toLowerCase().split('~').map(s => s.trim()) ?? [], n = l => vals[names.indexOf(l)]; return { when: t.match(/Last Updated: ([^|]+)/i)?.[1], new24h: n('24 hours'), new48h: n('48 hours'), new7d: n('7 days'), depth: n('base'), season: n('season total'), lifts: frac(t, /Lifts Open: (\d+) of (\d+)/i), trails: frac(t, /Trails Open: (\d+) of (\d+)/i), liftList: rows(upTo(t, /LIFT NAME~STATUS/i), /\|([^|~]+)~(Open|Closed|On Hold|Hold|Delayed|Scheduled)(?=[|~]|$)/gi) }; } },
  purgatory: { ready: /Base Depth/i, parse: ([t]) => { const snowDay = t.match(/Snowfall totals updated: (\w+ \d+)/i)?.[1], when = t.match(/Report updated: ([^|]+)/i)?.[1]; return { when, new24h: before(t, '24 Hr'), new7d: before(t, '7 Day'), depth: before(t, 'Base Depth'), season: before(t, 'Season Total'), lifts: frac(t, /(\d+)\|of (\d+)\|Lifts Open/i), trails: frac(t, /(\d+)\|of (\d+)\|Trails Open/i), ...(snowDay && when && !when.startsWith(snowDay) && { snowNote: `The resort last updated its snowfall totals ${snowDay}` }) }; } },
  fernie: { ready: /LIFTS OPERATING/i, parse: ([t]) => { const d = t.match(/([A-Z]+ \d{1,2}, \d{4}) ?\| ?(\d{1,2}:\d\d ?[ap]m)/i), list = [...upTo(t, /LIVE LIFT STATUS/i, /Lift status is updated|TERRAIN STATUS/i).matchAll(/\|(OPEN|CLOSED|ON HOLD|HOLD|STANDBY)~([^|~]+)/gi)].map(m => ({ name: title(m[2].trim()), status: lift(m[1]) })), up = grab(t, /\|(\d+)\|LIFTS OPERATING/i), run = grab(t, /\|(\d+)\|OPEN RUNS/i); return { when: d && `${d[1]} ${d[2]}`, new24h: before(t, 'LAST 24 HOURS'), new48h: before(t, 'LAST 48 HOURS'), new7d: before(t, 'LAST 7 DAYS'), depth: before(t, 'BASE'), season: before(t, 'THIS SEASON'), lifts: up != null && list.length >= up ? { open: up, total: list.length } : only(up), trails: only(run), liftList: list }; } },
  alta: { ready: /SEASON/, parse: ([t], { altaLifts }) => ({ new24h: grab(t, /24\|HOURS\|([\d.]+)\|?["”]/), depth: grab(t, /BASE\|DEPTH\|([\d.]+)["”]/), season: grab(t, /SEASON\|TOTAL\|([\d.]+)["”]/), lifts: tally(altaLifts), liftList: altaLifts }) },
  jackson: { ready: /LIFTS (SCHEDULED|OPEN)/, parse: ([t]) => { const d = t.match(/SNOW DEPTH\|(\d+)"\|(\d+)"/) ?? []; return { when: t.match(/Updated ([^|]+)/)?.[1], new24h: after(t, 'Past 24 Hours'), new48h: after(t, '48 HOURS'), season: after(t, 'Season Totals'), depth: d[2] && +d[2], summitDepth: d[1] && +d[1], lifts: planned(frac(t, /(\d+)\|\/\|(\d+)\|LIFTS/), /LIFTS SCHEDULED/.test(t)), trails: frac(t, /(\d+)\|\/\|(\d+)\|TRAILS OPEN/), parks: frac(t, /(\d+)\|\/\|(\d+)\|TERRAIN PARKS/), liftList: rows(upTo(t, /Lift Status Report/, /LIFTS (SCHEDULED|OPEN)/), /\|([A-Z][A-Za-z' ]+)\|(OPEN|CLOSED|SCHEDULED|ON HOLD|DELAYED)(?=\|)/g) }; } },
  sinclair: { ready: /Lifts Open/i, parse: ([t]) => { const s = upTo(t, /Snow Report\|(Overnight|Since)/, /\|Conditions\|/); return { when: t.match(/Last Updated: ([^|]+)/)?.[1], new24h: after(s, '24 hours'), new48h: after(s, '48 hours'), new7d: after(s, '7 days'), season: after(s, 'Season'), depth: after(s, 'Base'), lifts: frac(t, /(\d+) \/ (\d+) Lifts Open/), trails: frac(t, /\|(\d+) \/ (\d+) (?:Trails )?Open\b/), liftList: rows(t, /\|([^|~]+)\|[^|~]+\|Lift (Open|On Hold|Closed|Scheduled|Expected)/g) }; } },
  taos: { ready: /Base Depth/i, parse: ([t]) => ({ new24h: after(t, '24 Hours'), new48h: after(t, '48 Hours'), new7d: after(t, '7 Day'), depth: after(t, 'Base Depth'), lifts: frac(t, /Lifts\|(\d+)\/(\d+)/), trails: frac(t, /\|Slopes\|(\d+)\/(\d+)/) }) },
  alyeska: { ready: /TRAILS OPEN/, parse: ([t]) => { const m = t.match(/PAST 24 HOURS\|SEASON TOTAL\|([\d.]+)"\|[^|]*\|([\d.]+)"/i) ?? [], d = t.match(/Snow Depth\|(\d+)"\|(\d+)"\|(\d+)"\|?(\d+:\d\d [AP]M)?/) ?? []; const list = rows(upTo(t, /LIFT STATUS REPORT AND HOURS/, /For updates on all/).replace('BOWL|EXPRESS', 'BOWL EXPRESS'), /\|([A-Z0-9'’ ]+)\|● ?(OPEN|CLOSED|ON HOLD|DELAYED|STANDBY)/g); const parks = [...upTo(t, /TERRAIN PARKS\|●/, /FINNLAND/).matchAll(/● [^|]+/g)].length;
    return { when: `${t.match(/\|([A-Z]+ \d+, \d{4})\|MOUNTAIN REPORT/)?.[1] ?? ''} ${d[4] ?? ''}`, new24h: m[1] && +m[1], season: m[2] && +m[2], depth: d[2] && +d[2], summitDepth: d[3] && +d[3], lifts: tally(list), trails: frac(t, /(\d+) \/ (\d+)\|TRAILS OPEN/), liftList: list }; } },
  sierra: { ready: /Lifts Open/i, parse: ([t, u]) => ({ when: t.match(/\|(\w{3} \w{3} \d+, \d{4} \d+:\d\d [AP]M)/)?.[1], new24h: after(t, '24 Hour'), new48h: after(t, '48 Hour'), new7d: after(t, '7-Day'), season: after(t, 'YTD'), depth: grab(t, /Depth\|\d+[″"]\|(\d+)/), summitDepth: after(t, 'Depth'), lifts: frac(t, /Lifts Open\|(\d+)\/(\d+)/), trails: frac(t, /Runs Open\|(\d+)\/(\d+)/), parks: tally(rows(upTo(u, /\|Parks\|Status/, /Huckleberry Gates/), /\|([^|]+)\|(OPEN|CLOSED)/g)), liftList: rows(upTo(u, /Front Side Lifts/, /\|Parks\|/), /\|([^|]+)\|(OPEN|CLOSED|ON HOLD|SCHEDULED)/g) }) },
  killington: { ready: /Open Trails/i, parse: ([t], { cardLifts }) => ({ when: t.match(/Updated ([A-Z][a-z]+ \d+, \d{4} \d+:\d\d [AP]M)/)?.[1], new24h: after(t, '24 HOUR'), new48h: after(t, '48 HOUR'), new7d: after(t, '7 DAY'), season: after(t, 'SEASON'), lifts: planned(frac(t, /(?:Scheduled|Open) Lifts\|(\d+)\/(\d+)/), /Scheduled Lifts\|/.test(t)), trails: frac(t, /Open Trails\|(\d+)\/(\d+)/), parks: frac(t, /Terrain Parks\|(\d+)\/(\d+)/), liftList: cardLifts }) },
  midwest: { ready: /LIFTS|SEASON TOTAL/, parse: ([t, u], { iconLifts }) => ({ when: u.match(/Snowfall\|Updated: ([^|]+)/)?.[1], kind: 'feed', new24h: after(u, '24 HOURS'), new48h: after(u, '48 HOURS'), new7d: after(u, '7 DAYS'), season: after(u, 'SEASON TOTAL'), depth: after(u, 'BASE'), lifts: best(frac(t, /\|LIFTS\|(\d+) ?\/(\d+)/), iconLifts), trails: frac(t, /\|(?:PRIMARY |ALPINE )?TRAILS\|(\d+) ?\/(\d+)/), parks: frac(t, /TERRAIN PARKS\|(\d+) ?\/(\d+)/), liftList: iconLifts }) },
  sunshine: { ready: /Cumulative|Lifts Open/i, parse: ([t, u]) => { const a = upTo(t, /Upper Mountain Snow Report/i, /Mid Mountain Snow Report/i), b = upTo(t, /Mid Mountain Snow Report/i, /Extended Forecast/i); return { when: t.match(/Updated: ([^|]+)/)?.[1], new24h: after(a, '24 ?(?:-)?(?:Hours?|hrs?)'), new48h: after(a, '48 ?(?:-)?(?:Hours?|hrs?)'), new7d: after(a, '7 Days?'), season: after(a, 'Cumulative'), depth: after(b, 'Settled Base'), summitDepth: after(a, 'Base'), lifts: frac(u, /(\d+)\|of (\d+)\|Lifts Open/i), trails: frac(u, /(\d+)\|of (\d+)\|Trails Open/i), liftList: rows(upTo(u, /\|Lift Status/, /\|Trail Status/), /\|([^|]+)\|[\d:apm –-]+\|(Open|Closed|Standby|On Hold)/gi) }; } },
  louise: { ready: /LIFTS OPEN/i, parse: ([t]) => { const a = upTo(t, /UPPER MOUNTAIN SNOWFALL/, /MID MOUNTAIN SNOWFALL/), b = upTo(t, /MID MOUNTAIN SNOWFALL/, /Note:/); return { when: a.match(/SNOWFALL\|([^|]+\| ?[\d:]+ [ap]m)/i)?.[1], new24h: before(a, 'Last 24'), new48h: before(a, 'Last 48'), new7d: before(a, 'Last 7'), season: before(a, 'This Season'), depth: before(b, 'Base'), summitDepth: before(a, 'Base'), lifts: only(grab(t, /\|(\d+)\|LIFTS OPEN/)), trails: only(grab(t, /\|(\d+)\|RUNS OPEN/)) }; } },
  norquay: { ready: /Last 24 Hours/i, parse: ([t]) => ({ when: t.match(/Conditions update for ([^|]+)/i)?.[1], new24h: before(t, 'Last 24 Hours'), new7d: before(t, 'Last 7 Days'), depth: after(t, 'Snow Base - Lower Mountain'), summitDepth: after(t, 'Snow Base - Upper Mountain'), season: after(t, 'Upper Mountain\\|\\d+cm\\|Upper Mountain'), trails: frac(t, /Runs Open:?\s*\|?(\d+) of\s*\|?(\d+)/i), ...(l => ({ lifts: tally(l), liftList: l }))(rows(upTo(t, /Status Legend/, /Tube Park|More to Explore/), /\|([A-Z][^|]{3,40})\|(OPEN|CLOSED|ON HOLD)(?=\|)/g)) }) },
  massif: { ready: /Open Lifts/i, parse: ([t, u]) => ({ when: t.match(/\|Updated: ([A-Z][a-z]+ \d+ - [^|]+)\|24 Hours/)?.[1], kind: 'feed', new24h: after(t, '24 Hours'), new48h: after(t, '48 Hours'), new7d: after(t, '7 Days'), season: after(t, 'Season Total'), lifts: frac(t, /Open Lifts\|(\d+) ?\/ ?(\d+)/), trails: frac(t, /Open Trails\|(\d+) ?\/ ?(\d+)/), liftList: rows(upTo(u, /\|Lift Status\|/, /\|Trail Status/), /\|([^|]{4,})\|(Open|Closed|On Hold)/g) }) },
  panorama: { ready: /LIFTS OPEN/, parse: ([t]) => ({ when: t.match(/Last published ([^|]+)/)?.[1], new24h: before(t, '24 HOURS'), new48h: before(t, '48 HOURS'), new7d: before(t, '7 DAYS'), season: before(t, 'SEASON'), depth: before(t, 'VILLAGE'), summitDepth: before(t, 'SUMMIT'), lifts: frac(t, /(\d+)\/(\d+)\|LIFTS OPEN/), trails: frac(t, /(\d+)\/(\d+)\|TRAILS OPEN/), liftList: rows(upTo(t, /Name~Status~Comment/, /SNOW REPORTER/), /\|([^|~]+)~(Open|Closed|On Hold|Standby)/g) }) },
  red: { ready: /LIFTS OPEN/, parse: ([t]) => { const s = upTo(t, /SNOW AND WEATHER/, /INSIDE SCOOP/); return { when: t.match(/THE RED REPORT\.\|([^|]+)/)?.[1], new24h: after(s, '24 HOURS'), new48h: after(s, '48 HOURS'), new7d: after(s, '7 DAYS'), season: after(s, 'TO DATE'), depth: after(s, 'BASE DEPTH'), lifts: frac(t, /(\d+)\/(\d+)\|LIFTS OPEN/), trails: frac(t, /(\d+)\/(\d+)\|RUNS OPEN/), liftList: rows(t, /\|(?!CAT-)([^|]+)\|[\d:]+ [AP]M to [\d:]+ [AP]M\|(?:✓\|)?(?:✕ )?(OPEN|CLOSED|ON HOLD|STANDBY)/g) }; } },
  revelstoke: { ready: /BASE DEPTH|Lifts & Grooming/i, parse: ([t], { statusLifts, stampText }) => { const s = upTo(t, /SNOW REPORT\|New Snow/i, /GNORM CAM/i); return { when: stampText, new24h: after(s, '24 HOURS'), new48h: after(s, '48 HOURS'), new7d: after(s, '7 DAYS'), depth: after(s, 'BASE DEPTH'), season: after(s, 'SEASON TOTAL'), lifts: tally(statusLifts), liftList: statusLifts }; } },
  silverstar: { ready: /Open Lifts/i, parse: ([t], { svgLifts }) => ({ when: t.match(/Total\|\d+cm\|([^|]+)/)?.[1], new24h: after(t, '24 Hour'), new48h: after(t, '48 Hour'), new7d: after(t, '7 Day'), depth: after(t, 'Base-Depth'), season: after(t, '\\|Total'), lifts: frac(t, /(\d+)\|\/(\d+)\|Open Lifts/), trails: frac(t, /(\d+)\|\/(\d+)\|Open Alpine/), liftList: svgLifts }) },
  sunpeaks: { ready: /SNOW BASE|Lift Name/i, parse: ([t], { nodeLifts }) => ({ when: t.match(/SNOW CONDITIONS\|Updated ([^|]+)/)?.[1], new24h: after(t, '24 HR'), new48h: after(t, '48 HR'), new7d: after(t, '7 DAYS'), depth: after(t, 'MID MOUNTAIN'), summitDepth: after(t, 'ALPINE'), lifts: tally(nodeLifts), liftList: nodeLifts }) },
};
// Outside skiing hours the headline drops to 0 while the lift list still shows what is scheduled, so take the higher.
function best(head, list) { const l = tally(list ?? []); if (!head || !l) return head ?? l; return l.open > head.open && l.total >= head.total * .8 ? { ...l, open: Math.min(l.open, head.total), total: head.total } : head; }
const title = s => s.toLowerCase().replace(/(^|[\s-])\S/g, c => c.toUpperCase());
const planned = (f, yes) => (f && yes ? { ...f, planned: true } : f); // the resort is listing what it plans to open
const only = n => (n == null ? null : { open: n, total: null }); // the resort gives a count but no total
function grab(t, re) { const m = t.match(re); return m ? Number(m[1]) : null; }
export const SITES = ACC;

export function parseSite(texts, lists, r, now) {
  const { when, kind, ...o } = ACC[r.adapter].parse(texts.map(flat), lists, r);
  for (const k of ['lifts', 'trails', 'parks']) if (o[k]?.total === 0) o[k] = null; // 0 of 0 means the resort lists none
  const s = latest([].concat(when ?? []).map(x => stamp(x, r.timezone, now)));
  return { new24h: null, new48h: null, new7d: null, season: null, depth: null, summitDepth: null, surface: null, lifts: null, trails: null, parks: null, glades: null, liftList: [],
    ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ?? null]).filter(([k, v]) => v != null || k !== 'liftList')),
    surface: o.surface ? o.surface.trim().toLowerCase() : null,
    reportedAt: s?.at ?? now.toISOString(), stampKind: !s ? 'checked' : s.dateOnly ? 'date' : kind ?? 'published' };
}
// Uses one named snow station's numbers. If it is offline, falls back to the resort-wide figures so the two are never mixed.
export function applyStation(p, stations, wide, station) {
  const s = stations?.find(x => x.name === station), n = l => { const m = s?.cells.find(c => c.label === l)?.value.match(/^(\d+(?:\.\d+)?)["”]?$/); return m ? +m[1] : null; };
  if (n('Last 24 Hours') != null) return Object.assign(p, { new24h: n('Last 24 Hours'), new48h: n('Last 2 Days'), new7d: n('Last 7 Days'), depth: n('Base Depth'), depthMax: null, snowNote: `Snowfall and depth measured at ${station}` });
  const w = k => wide?.[k]?.inches ?? null;
  return Object.assign(p, { new24h: w('snow24Hours') ?? p.new24h, new48h: w('snow48Hours') ?? p.new48h, new7d: w('snow7Days') ?? p.new7d, depth: w('base') ?? p.depth, snowNote: `${station} is unavailable, so these are resort-wide numbers` });
}
// Runs inside the page. Collects lift rows whose status is an icon or attribute rather than text.
export function collect() {
  const st = s => /scheduled|expected|projected/i.test(s) ? 'scheduled' : /hold|standby/i.test(s) ? 'hold' : /open/i.test(s) ? 'open' : /clos/i.test(s) ? 'closed' : 'unknown';
  const all = (s, f) => [...document.querySelectorAll(s)].map(f).filter(x => x && x.name), txt = e => e?.textContent.replace(/\s+/g, ' ').trim() ?? '';
  const uniq = a => [...new Map(a.map(x => [x.name, x])).values()];
  return {
    boyneLifts: uniq(all('li', e => { if (e.querySelector('li') || !e.querySelector('img[src*="/Lift/Type/"]')) return; const i = e.querySelector('img[src*="Common/Status/"]'); return i && { name: txt(e.querySelector('p')), status: st(i.alt || i.src) }; })),
    altaLifts: uniq(all('h5', e => { const s = e.closest('.flex')?.querySelector('.lift-status-text'); return s && { name: txt(e), status: st(txt(s)) }; })),
    cardLifts: uniq(all('#global-lifts-list [data-lift-status]', e => ({ name: txt(e.querySelector('.lift-name')), status: st(e.dataset.liftStatus) }))),
    iconLifts: uniq(all('.lift-title, .node--type-lift', e => ({ name: txt(e.querySelector('.title') ?? e).replace(/ \(.*\)$/, ''), status: st(e.querySelector('.status [title]')?.title ?? '') }))),
    statusLifts: uniq(all('.lifts-runs__header', e => { const s = e.querySelector('.lift-status'); return s && { name: txt(e.querySelector('h2')), status: st(txt(s)) }; })),
    nodeLifts: uniq(all('.node-type-lift', e => ({ name: txt(e.querySelector('.name span')), status: e.querySelector('.status .icon-open') ? 'open' : e.querySelector('.status .icon-close') ? 'closed' : 'unknown' }))),
    svgLifts: uniq(all('table tr', e => { if (e.closest('table').querySelector('th')?.textContent !== 'Lift') return; const h = e.querySelector('td.status')?.innerHTML; return h && { name: txt(e.querySelector('td.name')), status: /8BC53F/i.test(h) ? 'open' : /D0021B/i.test(h) ? 'closed' : 'unknown' }; })),
    stations: all('[role=tabpanel]', e => ({ name: txt(document.getElementById(e.getAttribute('aria-labelledby'))), cells: [...e.querySelectorAll('.grid > div')].map(c => ({ value: txt(c.children[0]), label: txt(c.children[1]) })) })),
    telLifts: uniq(all('table tr', e => { const i = e.querySelector('td [class*="tsr-report-app-icon-"]'); return i && { name: txt(e.querySelectorAll('td')[1]), status: st(i.className) }; })),
    vailSnow: window.FR?.snowReportData ?? null,
    vailFeed: window.FR?.TerrainStatusFeed ? { lifts: (FR.TerrainStatusFeed.Lifts ?? []).map(l => ({ name: l.Name.trim(), status: String(l.Status) })), trails: (FR.TerrainStatusFeed.GroomingAreas ?? []).flatMap(a => (a.Trails ?? []).map(x => !!x.IsOpen)) } : null,
    stampText: txt(document.querySelector('.lifts-runs__timestamp')) || null
  };
}
