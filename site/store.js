// Saved on this device only. Falls back to memory if the browser blocks storage.
const mem = {}; let ok = false;
try { localStorage.setItem('isd:test', '1'); localStorage.removeItem('isd:test'); ok = true; } catch { /* private mode */ }
export const persistent = ok;
export const load = (k, d) => { try { const v = ok ? localStorage.getItem('isd:' + k) : mem[k]; return v == null ? d : JSON.parse(v); } catch { return d; } };
export const save = (k, v) => { const s = JSON.stringify(v); try { if (ok) return localStorage.setItem('isd:' + k, s); } catch { /* full */ } mem[k] = s; };
export function startOffline() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {}); }
