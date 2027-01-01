// Manual refresh. With a GitHub token saved on this device it starts the same job the schedule runs, at most once an hour.
import { load, save } from './store.js';
const REPO = 'AgChris007/ikon-snow-daily', API = `https://api.github.com/repos/${REPO}/actions`, HOUR = 36e5, LIMIT = 15 * 6e4;
export const RUN_PAGE = `https://github.com/${REPO}/actions/workflows/daily.yml`;
export const hasToken = () => !!load('ghToken', '');
export const nextAllowed = at => Date.parse(at) + HOUR;
const headers = t => ({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(t && { Authorization: `Bearer ${t}` }) });
const wait = ms => new Promise(r => setTimeout(r, ms));
const clock = ms => new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
export async function saveToken(t) {
  const v = t.trim(); if (!v) return 'Paste the token first.';
  let r; try { r = await fetch(`https://api.github.com/repos/${REPO}`, { headers: headers(v) }); } catch { return 'Couldn\'t reach GitHub. Check your connection and try again.'; }
  if (!r.ok) return 'GitHub didn\'t accept that token. Copy it again, or make a new one.';
  save('ghToken', v); return '';
}
export const dropToken = () => save('ghToken', '');

let busy = false;
export const isBusy = () => busy;
// say(text, action) shows progress; latest() refetches the report and returns its timestamp, or null when offline.
export async function pull({ say, latest, paint }) {
  if (busy) return; busy = true; paint();
  try {
    say('Checking for newer conditions.');
    const at = await latest(); if (!at) return say('Couldn\'t check for new conditions. You may be offline.');
    const next = nextAllowed(at);
    if (Date.now() < next) return say(`You have the newest conditions, updated at ${clock(Date.parse(at))}. You can request another update after ${clock(next)}.`);
    const token = load('ghToken', ''); if (!token) return say('No new conditions are posted yet. To request an update from here, finish the one-time setup.', 'setup');
    let r; try { r = await fetch(`${API}/workflows/daily.yml/dispatches`, { method: 'POST', headers: headers(token), body: JSON.stringify({ ref: 'main' }) }); } catch { return say('Couldn\'t reach GitHub. Check your connection and try again.'); }
    if (r.status === 401) return say('Your GitHub token has expired or was removed. Add a new one.', 'setup');
    if (!r.ok) return say('GitHub wouldn\'t start the update. Check that the token has Actions set to read and write for this project.', 'setup');
    save('pulling', { from: at, since: Date.now() }); await follow({ say, latest });
  } finally { busy = false; paint(); }
}
export async function resume({ say, latest, paint }) {
  const p = load('pulling', null); if (busy || !p || Date.now() - p.since > LIMIT) return;
  busy = true; paint(); try { await follow({ say, latest }); } finally { busy = false; paint(); }
}
async function follow({ say, latest }) {
  const { from, since } = load('pulling'); let ended = 0;
  say('Reading every resort now. This usually takes 4 to 5 minutes, and you can leave and come back.');
  while (Date.now() - since < LIMIT) {
    const at = await latest(); if (at && Date.parse(at) > Date.parse(from)) { save('pulling', null); return say(`Conditions updated at ${clock(Date.parse(at))}.`); }
    if (ended && Date.now() - ended > 9e4) break;
    if (!ended) try {
      const q = await fetch(`${API}/runs?event=workflow_dispatch&per_page=5`, { headers: headers(load('ghToken', '')) }), run = (await q.json()).workflow_runs?.filter(x => Date.parse(x.created_at) > since - 6e4).pop();
      if (run?.status === 'completed') { if (run.conclusion !== 'success') { save('pulling', null); return say('The update didn\'t finish on GitHub, so you still have the last report. Try again, or wait for the next scheduled update.'); } ended = Date.now(); }
    } catch { /* keep waiting; the report itself is the real signal */ }
    await wait(15000);
  }
  save('pulling', null); say('No new conditions arrived. Try again in a few minutes.');
}
