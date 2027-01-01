// Matches a resort by name, state or province (full name, partial or two-letter code), region or country.
export const PLACES = { AK: 'Alaska', CA: 'California', CO: 'Colorado', ID: 'Idaho', ME: 'Maine', MI: 'Michigan', MN: 'Minnesota', MT: 'Montana', NH: 'New Hampshire', NM: 'New Mexico', OR: 'Oregon', PA: 'Pennsylvania', UT: 'Utah', VT: 'Vermont', WA: 'Washington', WI: 'Wisconsin', WV: 'West Virginia', WY: 'Wyoming', AB: 'Alberta', BC: 'British Columbia', ON: 'Ontario', QC: 'Quebec' };
const CANADA = new Set(['AB', 'BC', 'ON', 'QC']);
const words = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['\u2019.]/g, '').match(/[a-z0-9]+/g) ?? [];
// "new ham" and "newham" both find New Hampshire: compare run-together text from the start of each word.
const starts = (list, q) => list.some((_, i) => list.slice(i).join('').startsWith(q));
export function matches(r, query) {
  const typed = words(query); if (!typed.length) return true;
  const name = words(r.name), code = r.state.toLowerCase(), places = [words(PLACES[r.state] ?? ''), words(r.region), CANADA.has(r.state) ? ['canada'] : ['united', 'states', 'usa']];
  const hit = q => q === code || name.join('').includes(q) || places.some(p => starts(p, q));
  const whole = typed.join('');
  // A two-letter code means that state only plus names that start with it.
  if (whole.length === 2 && PLACES[whole.toUpperCase()]) return whole === code || starts(name, whole);
  return hit(whole) || (typed.length > 1 && typed.every(hit));
}
