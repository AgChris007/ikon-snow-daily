// Hosted preview: nothing is saved and there is no offline copy.
const mem = {};
export const persistent = false;
export const load = (k, d) => (k in mem ? JSON.parse(mem[k]) : d);
export const save = (k, v) => { mem[k] = JSON.stringify(v); };
export function startOffline() {}
