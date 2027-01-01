import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { RESORTS } from './resorts.mjs';
import { parsePowdr, parseMtnfeed, sanity, summarizeForecast, summarizeDaily, dangerAt, derive, denverParts, tidyLift, isComplete, keepsHistory, settle } from './parse.mjs';
import { readCooper } from './cooper.mjs';
import { SITES, parseSite, collect, applyStation } from './sites.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LATEST = path.join(root, 'site/data/latest.json'), HISTORY = path.join(root, 'site/data/history.json');
const UA = 'IkonSnowDaily/0.1 (personal use; three checks a day)', WORKERS = 5;
const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return d; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
const line = e => String(e.message).split('\n')[0];
async function retry(fn, label, n = 3) { let err; for (let i = 0; i < n; i++) { try { return await fn(); } catch (e) { err = e; console.warn(`  ${label}: attempt ${i + 1} failed: ${line(e)}`); if (i < n - 1) await wait(3000 * (i + 1)); } } throw err; }
const get = (u, json) => retry(async () => { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return json ? r.json() : r.text(); }, new URL(u).host);

let browser;
const getBrowser = () => (browser ??= chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}));
async function page(url, ready, fn, timeout = 40000) {
  const p = await (await getBrowser()).newPage({ viewport: { width: 1200, height: 900 } });
  try { await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }); await p.waitForFunction(([s, f]) => new RegExp(s, f).test(document.body?.innerText.replace(/\s*\n\s*/g, '|') ?? ''), [ready.source, ready.flags], { timeout }); await p.waitForTimeout(2000); return await fn(p); } finally { await p.close(); }
}
const bodyText = p => p.evaluate(() => document.body.innerText);
const shared = new Map(); // some resorts share one page, so read it once
const capture = (url, ready) => { if (!shared.has(url)) shared.set(url, retry(() => page(url, ready, async p => ({ text: await bodyText(p), lists: await p.evaluate(collect) })), new URL(url).host).catch(e => { shared.delete(url); throw e; })); return shared.get(url); };

const adapters = {
  // The snow report is a picture, so fetch it and read it.
  async cooper(r) {
    return retry(async () => {
      const src = await page(r.url, /Snow Report/i, p => p.evaluate(() => document.querySelector('img[alt="Snow Report"]')?.src ?? null)); if (!src) throw new Error('no report picture on the page');
      const res = await fetch(src, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) }); if (!res.ok) throw new Error(`${res.status} report picture`);
      return readCooper(await getBrowser(), `data:image/jpeg;base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`, r.timezone);
    }, r.id);
  },
  async mtnfeed(r) {
    return retry(() => page(r.url, /Season( Total)?:/i, async p => {
      const click = async loc => { await loc.click({ force: true }); await p.waitForTimeout(1200); };
      if (r.depthTab) await click(p.getByText(r.depthTab, { exact: true }).first());
      if (r.tab) { // one page for several mountains: the weather and lift widgets each have their own tabs
        await click(p.locator('[class*="WeatherWidget_tabsGroup"] button[role=tab]').filter({ hasText: r.tab }).first());
        await click(p.locator(`button[role=tab][value="${r.tab}"]`).first());
        const on = await p.evaluate(() => [...document.querySelectorAll('[class*="Tabs_active"]')].map(e => e.textContent.trim()));
        if (on.filter(x => x === r.tab).length < 2) throw new Error(`could not select ${r.tab}`);
      }
      const text = await bodyText(p);
      const lists = await p.evaluate(() => {
        const g = (el, s) => el.querySelector(`[class*="${s}"]`)?.textContent.trim() ?? '';
        return { liftList: [...document.querySelectorAll('li[class*="Lift_lift__"]')].map(e => ({ name: g(e, 'Lift_name'), status: g(e, 'Lift_status') })),
          trailList: [...document.querySelectorAll('li[class*="TrailWidget_trail__"]')].map(e => ({ name: g(e, 'TrailWidget_name'), status: g(e, 'TrailWidget_status'), icons: [...e.querySelectorAll('i')].map(i => i.className).join(' ') })) };
      });
      let summitText = null;
      if (r.summitTab) { await click(p.getByText(r.summitTab, { exact: true }).first()); summitText = await bodyText(p); }
      const out = parseMtnfeed({ text, summitText, ...lists, now: new Date() }, r);
      if (!sanity(structuredClone(out)).ok) throw new Error('page loaded without snow or lift numbers');
      return out;
    }), r.id);
  },
  async powdr(r) {
    const [report, lifts, trails] = [await get(`${r.api}/snow-reports`), await get(`${r.api}/lifts`), await get(`${r.api}/trails`)];
    const out = parsePowdr({ report, lifts, trails }, r);
    // Prefer the resort's own headline trail count over ours when the page shows one.
    try { const t = await page(r.url, /Open Trails/i, bodyText, 20000); const m = t.match(/(\d+)\s*\/\s*(\d+)\s*Open Trails/i); if (m && +m[2] > 0) out.trails = { open: +m[1], total: +m[2] }; } catch { console.warn(`  ${r.id}: headline trail count unavailable, using trail list`); }
    return out;
  }
};
async function site(r) {
  const pages = []; for (const u of [r.url, ...(r.morePages ?? [])]) pages.push(await capture(u, u === r.url ? SITES[r.adapter].ready : /./));
  const lists = {}; for (const { lists: l } of pages) for (const [k, v] of Object.entries(l)) if (Array.isArray(v) ? v.length || !lists[k] : v || !(k in lists)) lists[k] = v;
  const p = parseSite(pages.map(x => x.text), lists, r, new Date()); if (!r.station) return p;
  let stations = null, wide = null;
  try { stations = (await capture(r.station.url, /Base Depth/i)).lists.stations; } catch { console.warn(`  ${r.id}: station page unavailable`); }
  if (!stations?.find(s => s.name === r.station.name)?.cells.length) try { wide = (await get(r.station.wide, true)).currentConditions.resortLocations.location[0]; } catch { console.warn(`  ${r.id}: resort-wide numbers unavailable`); }
  return applyStation(p, stations, wide, r.station.name);
}

const force = process.argv.includes('--force'), only = process.argv.find(a => a.startsWith('--only='))?.slice(7).split(',');
const { date: today, hour } = denverParts(new Date(), 'America/Denver');
const prevFile = await readJson(LATEST, null), history = await readJson(HISTORY, {});
const prevById = Object.fromEntries((prevFile?.resorts ?? []).map(r => [r.id, r]));
const complete = r => isComplete(prevById[r.id], new Date(), r.timezone);
if (!force && (hour < 8 || RESORTS.every(complete))) { console.log(hour < 8 ? 'Before 8 AM Mountain; nothing to do.' : 'Today is already complete.'); process.exit(0); }

let avy = null; try { avy = await get('https://api.avalanche.org/v2/public/products/map-layer', true); } catch { console.warn('avalanche data unavailable'); }
async function avalanche(r) {
  if (r.country === 'CA') {
    const d = await get(`https://api.avalanche.ca/forecasts/en/products/point?lat=${r.lat}&long=${r.lon}`, true);
    if (!d.id) return { center: null, url: 'https://avalanche.ca/map', level: null, label: null };
    const top = Object.values(d.report.dangerRatings?.[0]?.ratings ?? {}).map(x => x.rating.display.match(/^(\d) - (.+)/)).filter(Boolean).sort((a, b) => b[1] - a[1])[0];
    return { center: d.owner?.display || 'Avalanche Canada', url: d.url || 'https://avalanche.ca/map', level: top ? +top[1] : null, label: top ? top[2].toLowerCase() : null };
  }
  if (!avy) return { center: null, unavailable: true, url: 'https://avalanche.org/', level: null, label: null };
  const d = dangerAt(avy, ...(r.avyPoint ? [r.avyPoint[1], r.avyPoint[0]] : [r.lon, r.lat])); if (!d) return { center: null, url: 'https://avalanche.org/', level: null, label: null };
  const ok = d.danger_level > 0; return { center: d.center, url: d.link || d.center_link, level: ok ? d.danger_level : null, label: ok ? d.danger : null, advice: d.travel_advice ?? null };
}
async function weather(r) {
  if (r.country === 'CA') {
    const f = await get(`https://api.open-meteo.com/v1/forecast?latitude=${r.lat}&longitude=${r.lon}&elevation=${Math.round(r.elevFt / 3.28084)}&daily=temperature_2m_max,temperature_2m_min,snowfall_sum,precipitation_probability_max,wind_speed_10m_max&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=${encodeURIComponent(r.timezone)}&forecast_days=7`, true);
    return { ...summarizeDaily(f.daily), elevationFt: r.elevFt, source: 'Open-Meteo' };
  }
  const pt = await get(`https://api.weather.gov/points/${r.lat},${r.lon}`, true), f = (await get(pt.properties.forecast, true)).properties;
  return { ...summarizeForecast(f.periods), elevationFt: Math.round(f.elevation.value * 3.28084 / 100) * 100, updatedAt: f.updateTime, url: `https://forecast.weather.gov/MapClick.php?lat=${r.lat}&lon=${r.lon}`, source: 'NWS' };
}

async function build(r) {
  const prev = prevById[r.id], notes = [], now = new Date(), localDay = denverParts(now, r.timezone).date;
  const base = { id: r.id, name: r.name, state: r.state, pass: r.pass, region: r.region, lat: r.lat, lon: r.lon, timezone: r.timezone, tzName: r.tzName, depthLabel: r.depthLabel, snowAt: r.snowAt, liftNote: r.liftNote, access: r.access, links: { report: r.url, ...r.links } };
  let entry, p = null;
  if (r.adapter === 'link') entry = { ...base, status: 'link', why: r.why, reportedAt: null, metrics: {}, major: [] };
  else {
    try { p = await (adapters[r.adapter] ?? site)(r); const s = sanity(p, prev?.metrics); notes.push(...s.problems); if (!s.ok) { notes.push('report was missing key numbers'); p = null; } } catch (e) { p = null; notes.push('official report could not be read'); console.warn(`  ${r.id} FAILED ${line(e)}`); }
    if (p) {
      const reportDay = p.reportedAt ? denverParts(new Date(p.reportedAt), r.timezone).date : null, status = reportDay === localDay ? 'fresh' : 'awaiting';
      const earlier = prev?.checkedAt && denverParts(new Date(prev.checkedAt), r.timezone).date === localDay ? prev : null;
      const offHours = settle(p, earlier, now, r.timezone, !['mtnfeed', 'powdr'].includes(r.adapter) && r.majorLifts);
      const hist = (history[r.id] ??= {}), extra = derive(p, hist, localDay);
      if (status === 'fresh' && keepsHistory(hist[localDay], now, r.timezone)) hist[localDay] = { new24h: p.new24h, depth: p.depth, season: p.season };
      const { liftList, reportedAt, stampKind, snowNote, ...metrics } = p;
      const major = r.majorLifts.map(n => { const l = liftList.find(x => x.name === n); if (!l) notes.push(`lift "${n}" not found`); return { name: tidyLift(n), status: l?.status ?? 'unknown' }; });
      entry = { ...base, status, checkedAt: now.toISOString(), reportedAt, stampKind, ...(snowNote && { snowNote }), ...(offHours && { offHours }), metrics, major, ...extra };
      if (process.env.LISTS) console.log(`LIST ${r.id}: ${liftList.map(l => `${l.name}=${l.status}`).join('; ')}`);
    } else if (prev?.metrics && prev.status !== 'missing') {
      const sameDay = prev.status === 'fresh' && prev.checkedAt && denverParts(new Date(prev.checkedAt), r.timezone).date === localDay;
      entry = { ...prev, ...base, status: sameDay ? 'fresh' : 'stale' };
    } else entry = { ...base, status: 'missing', reportedAt: null, metrics: {}, major: [] };
  }
  try { entry.weather = await weather(r); } catch { notes.push('forecast unavailable'); entry.weather = null; }
  try { entry.avalanche = await avalanche(r); } catch { notes.push('avalanche rating unavailable'); entry.avalanche = { center: null, unavailable: true, url: r.country === 'CA' ? 'https://avalanche.ca/map' : 'https://avalanche.org/', level: null, label: null }; }
  entry.notes = notes; console.log(`${r.id}: ${entry.status}`); return entry;
}

const done = {}, queue = RESORTS.filter(r => { const keep = only ? !only.includes(r.id) : !force && r.adapter !== 'link' && complete(r); if (keep && prevById[r.id]) done[r.id] = prevById[r.id]; return !(keep && (prevById[r.id] || only)); });
await Promise.all(Array.from({ length: WORKERS }, async () => { while (queue.length) { const r = queue.shift(); done[r.id] = await build(r); } }));
if (browser) await (await browser).close();
const resorts = RESORTS.map(r => done[r.id]).filter(Boolean);
await fs.mkdir(path.dirname(LATEST), { recursive: true });
await fs.writeFile(LATEST, JSON.stringify({ schema: 2, snapshotDate: today, generatedAt: new Date().toISOString(), resorts })); await fs.writeFile(HISTORY, JSON.stringify(history, null, 1));
const f = x => (x ? `${x.open}/${x.total}${x.planned ? 'p' : ''}` : '-');
for (const r of resorts) { const m = r.metrics; console.log(r.id.padEnd(17), r.status.padEnd(8), `24:${m.new24h} 48:${m.new48h} 7:${m.new7d} S:${m.season} D:${m.depth}${m.depthMax ? `-${m.depthMax}` : ''}/${m.summitDepth} L${f(m.lifts)} T${f(m.trails)} P${f(m.parks)} G${f(m.glades)} ${m.surface ?? ''} ${r.stampKind} ${r.reportedAt}${r.offHours ? ' OFF' : ''} | ${r.major.map(l => l.name + ':' + l.status).join(', ')} | ${r.weather?.trend} ${r.weather?.nextSnow?.name ?? ''} | avy ${r.avalanche.center} ${r.avalanche.label} | ${r.notes.join('; ')}`); }
const bad = resorts.filter(r => r.status === 'stale' || r.status === 'missing');
console.log(`${resorts.length} ski areas, ${bad.length} not updated${bad.length ? `: ${bad.map(r => r.id).join(', ')}` : ''}`);
if (bad.length) process.exitCode = 2;
