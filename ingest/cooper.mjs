// Ski Cooper posts its snow report as a picture. Big numbers are matched against saved shapes of the report's own typeface
// (Barlow Condensed Bold); the smaller words are read by tesseract at two sizes and kept only when both readings agree.
// Anything that can't be confirmed stays "not reported".
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { stamp, lift } from './sites.mjs';

// Each digit as a 10 x 16 grid of ink coverage, 0 to 9.
export const DIGITS = {
  0: '0057997510179999997159997799958997007998999500599999950059999995005999999500599999950059999995005999999500599999950059998997007998599977999517999999710057897510',
  1: '3568999999999999999999999999993221999999000099999900009999990000999999000099999900009999990000999999000099999900009999990000999999000099999900009999990000999999',
  2: '0158998510179999996069997799948997018996999500899733320199960000059993000028997000017999200006999500005999500003999700003999710000899976666689999999998999999999',
  3: '6999999998699999999846666899970000399993000299992000289994000069999620000677998200000079960000005998222100599899960059988998007997699977999517999999710157997510',
  4: '0029992000004998000000699500000199920000039980000006996000000899316650399811998059960199808999889998999999999988888899980000019980000001998000000199800000019980',
  5: '9999999996999999999699987777759996000000999600000099960110009997699730999999999299997799965664007998000000699845530069987998118998599978999618999999810158997510',
  6: '0158998500189999997169998899948997019996999600788699960110008997799730899999998289994499968997007998899600699989960069997998008998599977999617999999820158997510',
  7: '8999999999999999999999977799999980009998111003999500000699920000199970000049994000006999100001999800000399950000069992000019997000004999400000799910000099970000',
  8: '0057997500179999997169997799958998008998999600699879970089974999559993059999994028998999716999119995899700799899960069987998008997599977999416999999600047997400',
  9: '0158997510289999998269997799968998007998999700699999960069998998007999699943999928999999990279988999000110699968880069996999208999499988999716999999820047998510'
};
// Boxes as [left, right] fractions of the picture's width.
const BOX = [['new24h', /24\s*HR/i, .083, .278], ['new48h', /48\s*HR/i, .296, .491], ['depth', /^BASE$/i, .51, .703], ['season', /^SEASON$/i, .723, .917]];
const LIFTS = ['10th Mountain', 'Buckeye Platter', 'Magic Carpet', 'Piney Basin', 'Little Horse'];

// Ink grids in, number out. Every shape must be a close match.
export function digits(grids) {
  if (!grids.length || grids.length > 3) return null;
  const gap = (a, b) => [...a].reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length / 9;
  const read = grids.map(g => Object.entries(DIGITS).map(([n, d]) => [n, gap(g, d)]).sort((x, y) => x[1] - y[1])[0]);
  return read.every(r => r[1] < .07) ? +read.map(r => r[0]).join('') : null;
}
// Pure: number grids and two readings of the words in, report out.
export function parseCooper(grids, a, b, tz, now) {
  const same = f => { const x = f(a), y = f(b); return x != null && JSON.stringify(x) === JSON.stringify(y) ? x : null; };
  const out = {}; for (const [k, label] of BOX) out[k] = same(r => label.test(r[k].trim()) || null) ? digits(grids[k]) : null;
  // The printed percentage has to match the two counts, and readings that pass must agree.
  const runs = [a, b].map(r => { const m = r.counts.match(/^(\d+)\s*of\s*(\d+)\s*runs\s*open\s*\((\d+)%/i); return m && Math.round(100 * m[1] / m[2]) === +m[3] ? { open: +m[1], total: +m[2] } : null; }).filter(Boolean), trails = runs.length && runs.every(x => x.open === runs[0].open && x.total === runs[0].total) ? runs[0] : null;
  const liftList = LIFTS.map(name => ({ name, status: same(r => { const row = r.rows.find(x => x.name.toLowerCase() === name.toLowerCase()), m = row?.status.match(/OPEN|CLOSED|HOLD/); return m ? lift(m[0]) : null; }) })).filter(l => l.status);
  const when = same(r => { const d = r.head.match(/(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}/), t = r.foot.match(/(\d{1,2}:\d\d)\s*([AP]M)/i); return d ? `${d[0]}${t ? ` ${t[1]} ${t[2]}` : ''}` : null; });
  const s = stamp(when, tz, now); if (!s) throw new Error('could not read the date on the report picture');
  const surface = same(r => r.surface.replace(/[^A-Za-z ]+/g, ', ').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim().toLowerCase() || null);
  return { new7d: null, summitDepth: null, parks: null, glades: null, surface, ...out, trails, liftList,
    lifts: liftList.length === LIFTS.length ? { open: liftList.filter(l => l.status === 'open').length, total: LIFTS.length } : null, reportedAt: s.at, stampKind: s.dateOnly ? 'date' : 'published' };
}

const ocr = (file, psm) => new Promise((ok, bad) => execFile('tesseract', [file, '-', '--psm', String(psm)], { timeout: 30000 }, (e, out) => (e ? bad(e) : ok(out.trim()))));
export async function readCooper(browser, src, tz, now = new Date()) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cooper-'));
  const open = async W => { const p = await browser.newPage({ viewport: { width: W, height: Math.round(W * .6) } });
    await p.setContent(`<style>body{margin:0}img{display:block;width:${W}px;filter:grayscale(1) invert(1) contrast(1.6)}</style><img src="${src}">`);
    await p.waitForFunction(() => document.images[0]?.complete && document.images[0].naturalWidth, null, { timeout: 30000 }); return p; };
  const words = async W => {
    const p = await open(W), k = W / 1430; let n = 0;
    const at = async (l, t, r, b, psm = 7) => { const f = path.join(dir, `${W}-${n++}.png`); await p.screenshot({ path: f, clip: { x: l * k, y: t * k, width: (r - l) * k, height: (b - t) * k } }); return ocr(f, psm); };
    try {
      const out = { head: await at(100, 96, 644, 209, 6), surface: await at(715, 137, 1330, 189), counts: await at(105, 475, 480, 530), foot: await at(100, 696, 572, 736), rows: [] };
      for (const [k2, , l, r] of BOX) out[k2] = await at(l * 1430 + 14, 378, r * 1430 - 14, 418);
      for (const [x0, x1, s0, s1] of [[843, 972, 1004, 1059], [1078, 1224, 1239, 1294]]) for (const y of [480, 516, 552]) out.rows.push({ name: await at(x0, y - 13, x1, y + 13), status: await at(s0, y - 13, s1, y + 13) });
      return out;
    } finally { await p.close(); }
  };
  const shapes = async () => {
    const p = await open(960);
    try { return await p.evaluate(boxes => {
      const W = 1920, H = 1080, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.drawImage(document.images[0], 0, 0, W, H);
      return Object.fromEntries(boxes.map(([key, l, r]) => {
        const x = Math.round(l * W) + 6, w = Math.round((r - l) * W) - 12, h = Math.round(.14 * H), d = g.getImageData(x, Math.round(.295 * H), w, h).data, ink = (i, j) => d[(j * w + i) * 4] > 170, found = [];
        for (let i = 0, s = -1; i <= w; i++) { let n = 0; if (i < w) for (let j = 0; j < h; j++) n += ink(i, j);
          if (n > 1) { if (s < 0) s = i; } else if (s >= 0) { let t = h, b = 0; for (let j = 0; j < h; j++) for (let q = s; q < i; q++) if (ink(q, j)) { t = Math.min(t, j); b = Math.max(b, j); } found.push({ s, w: i - s, t, h: b - t + 1 }); s = -1; } }
        return [key, found.filter(f => f.h > 60).map(f => { let out = ''; for (let b = 0; b < 16; b++) for (let a = 0; a < 10; a++) { let n = 0, m = 0; for (let j = Math.floor(f.t + b * f.h / 16); j < f.t + (b + 1) * f.h / 16; j++) for (let i = Math.floor(f.s + a * f.w / 10); i < f.s + (a + 1) * f.w / 10; i++) { m++; n += ink(i, j); } out += Math.round(9 * n / m); } return out; })];
      }));
    }, BOX.map(([k, , l, r]) => [k, l, r])); } finally { await p.close(); }
  };
  try { const grids = await shapes(), a = await words(1430), b = await words(2145); if (process.env.LISTS) console.log('COOPER', JSON.stringify([a, b])); return parseCooper(grids, a, b, tz, now); } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
