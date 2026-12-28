import { isCaught } from './data.js';
import { moon, summarize, pressureTrend } from './services.js';
export const hoursOf = s => s.end ? Math.max(0, s.end - s.start) / 36e5 : 0;
export const season = t => { const d = new Date(t), m = (d.getMonth() + 1) * 100 + d.getDate(); return m >= 1221 || m < 320 ? 'Hiver' : m < 621 ? 'Printemps' : m < 923 ? 'Été' : 'Automne'; };
const count = (rows, key) => { const m = new Map(); rows.forEach(r => { const k = key(r); if (k != null) m.set(k, (m.get(k) || 0) + 1); }); return [...m].sort((a, b) => b[1] - a[1]); };

export function compute(sessions, catches) {
  const done = sessions.filter(s => s.end);
  const caught = catches.filter(isCaught);
  const hours = done.reduce((a, s) => a + hoursOf(s), 0);
  const doneIds = new Set(done.map(s => s.id));
  const res = k => catches.filter(c => c.result === k).length;
  const bySpecies = count(catches, c => c.species || 'Non précisée').map(([name, n]) => {
    const sizes = caught.filter(c => (c.species || 'Non précisée') === name && c.size > 0).map(c => c.size);
    return { name, n, avg: sizes.length ? Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length * 10) / 10 : null, max: sizes.length ? Math.max(...sizes) : null };
  });
  const byTech = count(catches, c => c.technique || 'Non précisée').map(([name, n]) => {
    const k = caught.filter(c => (c.technique || 'Non précisée') === name).length;
    return { name, n, caught: k, rate: Math.round(k / n * 100) };
  });
  return {
    sessions: sessions.length, total: catches.length, caught: caught.length,
    released: res('released'), kept: res('kept'), lost: res('lost'), missed: res('missed'),
    hours, avgDuration: done.length ? hours / done.length : 0,
    perHour: hours >= 0.25 ? caught.filter(c => doneIds.has(c.sessionId)).length / hours : null,
    bySpecies, byTech,
    byMonth: ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'].map((m, i) => [m, catches.filter(c => new Date(c.time).getMonth() === i).length]),
    bySeason: ['Printemps', 'Été', 'Automne', 'Hiver'].map(s => [s, catches.filter(c => season(c.time) === s).length])
  };
}

const bin = (v, edges, labels) => v == null ? null : labels[edges.filter(e => v >= e).length];
const slot = t => bin(new Date(t).getHours(), [6, 9, 12, 15, 18, 21], ['Nuit', '06–09 h', '09–12 h', '12–15 h', '15–18 h', '18–21 h', 'Nuit']);
export const FACTORS = {
  pres: 'Pression', trend: 'Variation de pression', temp: 'Température', wind: 'Vent', cloud: 'Nuages', moon: 'Lune', season: 'Saison', hour: 'Heure'
};
const binners = {
  pres: (s, w) => bin(w?.pres, [1005, 1013, 1022], ['< 1005 hPa', '1005–1013', '1013–1022', '≥ 1022 hPa']),
  trend: (s, w) => bin(w?.trend3h, [-1, 1.01], ['En baisse', 'Stable (±1 hPa/3 h)', 'En hausse']),
  temp: (s, w) => bin(w?.temp, [5, 12, 18, 24], ['< 5 °C', '5–12 °C', '12–18 °C', '18–24 °C', '≥ 24 °C']),
  wind: (s, w) => bin(w?.wind, [6, 15, 30], ['Calme < 6 km/h', '6–15 km/h', '15–30 km/h', '≥ 30 km/h']),
  cloud: (s, w) => bin(w?.cloud, [25, 70], ['Dégagé', 'Partiel', 'Couvert']),
  moon: s => moon(s.start).name,
  season: s => season(s.start)
};
/** Poissons capturés par heure de pêche selon une condition. Les sorties bredouilles comptent. */
export function byCondition(factor, sessions, catches) {
  const out = new Map();
  const row = k => out.get(k) || (out.set(k, { label: k, hours: 0, fish: 0, sessions: new Set() }), out.get(k));
  for (const s of sessions.filter(s => s.end)) {
    const mine = catches.filter(c => c.sessionId === s.id && isCaught(c));
    if (factor === 'hour') {
      for (let t = s.start; t < s.end;) {
        const n = new Date(t); n.setMinutes(60, 0, 0);
        const stop = Math.min(n.getTime(), s.end), r = row(slot(t));
        r.hours += (stop - t) / 36e5; r.sessions.add(s.id); t = stop;
      }
      mine.forEach(c => row(slot(c.time)).fish++);
    } else {
      const k = binners[factor](s, summarize(s.weather, s.start, s.end));
      if (k == null) continue;
      const r = row(k); r.hours += hoursOf(s); r.fish += mine.length; r.sessions.add(s.id);
    }
  }
  return [...out.values()].filter(r => r.hours >= 0.25).map(r => ({ label: r.label, hours: r.hours, fish: r.fish, sessions: r.sessions.size, rate: r.hours > 0 ? r.fish / r.hours : 0 })).sort((a, b) => b.rate - a.rate);
}
