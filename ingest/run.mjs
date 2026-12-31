import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { RESORTS } from './resorts.mjs';
import { parsePowdr, parseMtnfeed, sanity, summarizeForecast, dangerAt, derive, denverParts, tidyLift } from './parse.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LATEST = path.join(root, 'site/data/latest.json'), HISTORY = path.join(root, 'site/data/history.json');
const UA = 'IkonSnowDaily/0.1 (personal use; one daily check)';
const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(f, 'utf8')); } catch { return d; } };
const wait = ms => new Promise(r => setTimeout(r, ms));
async function retry(fn, label, n = 3) { let err; for (let i = 0; i < n; i++) { try { return await fn(); } catch (e) { err = e; console.warn(`  ${label}: attempt ${i + 1} failed: ${String(e.message).split('\n')[0]}`); if (i < n - 1) await wait(3000 * (i + 1)); } } throw err; }
const get = (u, json) => retry(async () => { const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error(`${r.status} ${u}`); return json ? r.json() : r.text(); }, new URL(u).host);

let browser; // one browser, one page at a time
async function page(url, ready, fn) {
  browser ??= await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const p = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try { await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }); await p.getByText(ready).first().waitFor({ timeout: 40000 }); await p.waitForTimeout(1500); return await fn(p); } finally { await p.close(); }
}
const bodyText = p => p.evaluate(() => document.body.innerText);

const adapters = {
  async mtnfeed(r) {
    return retry(() => page(r.url, /Season Total/i, async p => {
      if (r.depthTab) { await p.getByText(r.depthTab, { exact: true }).first().click({ force: true }); await p.waitForTimeout(500); }
      const text = await bodyText(p);
      const lists = await p.evaluate(() => {
        const g = (el, s) => el.querySelector(`[class*="${s}"]`)?.textContent.trim() ?? '';
        return { liftList: [...document.querySelectorAll('li[class*="Lift_lift__"]')].map(e => ({ name: g(e, 'Lift_name'), status: g(e, 'Lift_status') })),
          trailList: [...document.querySelectorAll('li[class*="TrailWidget_trail__"]')].map(e => ({ name: g(e, 'TrailWidget_name'), status: g(e, 'TrailWidget_status'), icons: [...e.querySelectorAll('i')].map(i => i.className).join(' ') })) };
      });
      let summitText = null;
      if (r.summitTab) { await p.getByText(r.summitTab, { exact: true }).first().click({ force: true }); await p.waitForTimeout(500); summitText = await bodyText(p); }
      const out = parseMtnfeed({ text, summitText, ...lists, now: new Date() }, r);
      if (out.new24h == null || !out.lifts) throw new Error('page loaded without snow numbers');
      return out;
    }), r.id);
  },
  async powdr(r) {
    const [report, lifts, trails] = [await get(`${r.api}/snow-reports`), await get(`${r.api}/lifts`), await get(`${r.api}/trails`)];
    const out = parsePowdr({ report, lifts, trails }, r);
    // Prefer the resort's own headline trail count over ours when the page shows one.
    try { const t = await page(r.url, /Open Trails/i, bodyText); const m = t.match(/(\d+)\s*\/\s*(\d+)\s*Open Trails/i); if (m && +m[2] > 0) out.trails = { open: +m[1], total: +m[2] }; } catch { console.warn(`  ${r.id}: headline trail count unavailable, using trail list`); }
    return out;
  }
};

const force = process.argv.includes('--force');
const now = new Date(), { date: today, hour } = denverParts(now, 'America/Denver');
const prevFile = await readJson(LATEST, null), history = await readJson(HISTORY, {});
const prevById = Object.fromEntries((prevFile?.resorts ?? []).map(r => [r.id, r]));
const done = prevFile?.snapshotDate === today && prevFile.resorts.every(r => r.status === 'fresh');
if (!force && (hour < 8 || done)) { console.log(hour < 8 ? 'Before 8 AM Mountain; nothing to do.' : 'Today is already complete.'); process.exit(0); }

let avy = null; try { avy = await get('https://api.avalanche.org/v2/public/products/map-layer/CAIC', true); } catch { console.warn('avalanche data unavailable'); }
const resorts = [];
for (const r of RESORTS) {
  console.log(r.id); const prev = prevById[r.id]; const notes = []; let p = null;
  if (!force && prev?.status === 'fresh' && prevFile.snapshotDate === today) { resorts.push(prev); continue; }
  try { p = await adapters[r.adapter](r); const s = sanity(p, prev?.metrics); notes.push(...s.problems); if (!s.ok) { notes.push('report was missing key numbers'); p = null; } } catch (e) { notes.push('official report could not be read'); console.warn(`  FAILED ${e.message.split('\n')[0]}`); }
  const base = { id: r.id, name: r.name, state: r.state, region: r.region, timezone: r.timezone, depthLabel: r.depthLabel, access: r.access, links: { report: r.url, ...r.links, roads: 'https://www.cotrip.org/' } };
  let entry;
  if (p) {
    const reportDay = p.reportedAt ? denverParts(new Date(p.reportedAt), r.timezone).date : null;
    const status = reportDay === today ? 'fresh' : 'awaiting';
    const hist = (history[r.id] ??= {});
    const extra = derive(p, hist, today);
    if (status === 'fresh') hist[today] = { new24h: p.new24h, depth: p.depth, season: p.season };
    const { liftList, reportedAt, stampKind, ...metrics } = p;
    const major = r.majorLifts.map(n => { const l = liftList.find(x => x.name === n); if (!l) notes.push(`lift "${n}" not found`); return { name: tidyLift(n), status: l?.status ?? 'unknown' }; });
    entry = { ...base, status, reportedAt, stampKind, metrics, major, ...extra };
  } else if (prev?.metrics) entry = { ...prev, ...base, status: 'stale' };
  else entry = { ...base, status: 'missing', reportedAt: null, metrics: {}, major: [] };
  try { const pt = await get(`https://api.weather.gov/points/${r.lat},${r.lon}`, true); const f = (await get(pt.properties.forecast, true)).properties;
    entry.weather = { ...summarizeForecast(f.periods), elevationFt: Math.round(f.elevation.value * 3.28084 / 100) * 100, updatedAt: f.updateTime, url: `https://forecast.weather.gov/MapClick.php?lat=${r.lat}&lon=${r.lon}` }; }
  catch { notes.push('forecast unavailable'); entry.weather = null; }
  const d = avy && dangerAt(avy, r.lon, r.lat);
  entry.avalanche = { center: 'Colorado Avalanche Information Center', url: 'https://avalanche.state.co.us/', level: d?.danger_level > 0 ? d.danger_level : null, label: d?.danger_level > 0 ? d.danger : null, advice: d?.travel_advice ?? null };
  entry.notes = notes; resorts.push(entry);
}
await browser?.close();
const out = { schema: 1, snapshotDate: today, generatedAt: new Date().toISOString(), resorts };
await fs.mkdir(path.dirname(LATEST), { recursive: true });
await fs.writeFile(LATEST, JSON.stringify(out, null, 1)); await fs.writeFile(HISTORY, JSON.stringify(history, null, 1));
for (const r of resorts) console.log(r.id.padEnd(12), r.status, JSON.stringify(r.metrics), r.major.map(l => l.name + ':' + l.status).join(', '), '|', r.weather?.trend, r.weather?.nextSnow?.name, '| avy', r.avalanche.label, '|', r.notes.join('; '));
if (resorts.some(r => r.status === 'stale' || r.status === 'missing')) process.exitCode = 2;
