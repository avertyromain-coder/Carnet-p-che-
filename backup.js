import * as db from './db.js';
import { RESULTS } from './data.js';
import { hourAt, pressureTrend, moon } from './services.js';

const toDataURL = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
function fromDataURL(u) {
  const [head, b64] = u.split(','), bin = atob(b64), a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type: head.slice(5).split(';')[0] });
}
export async function exportData({ media = true } = {}) {
  const [sessions, catches, meta, m] = await Promise.all(['sessions', 'catches', 'meta', 'media'].map(db.all));
  return {
    app: 'carnet-peche', format: 1, exportedAt: new Date().toISOString(), sessions, catches,
    meta: meta.filter(x => ['settings', 'customSpecies', 'customTechniques'].includes(x.id)),
    media: media ? await Promise.all(m.map(async x => ({ id: x.id, type: x.type, data: await toDataURL(x.blob) }))) : []
  };
}
const okId = x => x && typeof x.id === 'string';
export function validate(d) {
  if (!d || d.app !== 'carnet-peche' || d.format !== 1) throw new Error('Ce fichier n’est pas une sauvegarde de ce carnet.');
  if (![d.sessions, d.catches, d.meta, d.media].every(a => Array.isArray(a) && a.every(okId))) throw new Error('Sauvegarde incomplète ou abîmée.');
  if (!d.sessions.every(s => Number.isFinite(s.start)) || !d.catches.every(c => Number.isFinite(c.time))) throw new Error('Dates invalides dans la sauvegarde.');
}
/** merge : ajoute, et pour un même élément garde la version la plus récente. replace : remplace tout. */
export async function importData(d, mode = 'merge') {
  validate(d);
  const media = d.media.map(x => ({ id: x.id, type: x.type, blob: fromDataURL(x.data) }));
  const data = { sessions: d.sessions, catches: d.catches, meta: d.meta, media };
  if (mode === 'merge') {
    for (const s of ['sessions', 'catches', 'meta']) {
      const cur = new Map((await db.all(s)).map(x => [x.id, x]));
      data[s] = data[s].filter(x => {
        const old = cur.get(x.id);
        if (!old) return true;
        if (s === 'meta') { if (x.id === 'settings') return false; x.value = [...new Map([...old.value, ...x.value].map(v => [v.name, v])).values()]; return true; }
        return (x.updatedAt || 0) > (old.updatedAt || 0);
      });
    }
  }
  await db.bulk(data, { clear: mode === 'replace' });
  return { sessions: data.sessions.length, catches: data.catches.length };
}

const pad = n => String(n).padStart(2, '0');
export const fmtDate = t => { const d = new Date(t); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
export const fmtTime = (t, sec) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}${sec ? ':' + pad(d.getSeconds()) : ''}`; };
function cell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return String(v).replace('.', ',');
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // pas d'exécution de formule dans Excel
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCSV(sessions, catches) {
  const byId = new Map(sessions.map(s => [s.id, s]));
  const head = ['Date', 'Heure', 'Espèce', 'Taille (cm)', 'Poids (g)', 'Technique', 'Leurre ou appât', 'Résultat', 'Latitude', 'Longitude', 'Précision GPS (m)', 'Lieu', 'Commentaire', 'Session début', 'Session fin', 'Durée (min)', 'Commentaire session', 'Température air estimée (°C)', 'Pression estimée (hPa)', 'Évolution pression 3 h (hPa)', 'Vent estimé (km/h)', 'Direction vent (°)', 'Nuages estimés (%)', 'Pluie estimée (mm/h)', 'Température eau (°C)', 'Source température eau', 'Lune', 'Illumination (%)', 'Identifiant prise', 'Identifiant session'];
  const rows = [...catches].sort((a, b) => a.time - b.time).map(c => {
    const s = byId.get(c.sessionId), h = hourAt(s?.weather, c.time), m = moon(c.time), w = s?.water;
    return [fmtDate(c.time), fmtTime(c.time, true), c.species, c.size, c.weight, c.technique, c.lure, RESULTS[c.result], c.lat, c.lon, c.acc, c.place, c.comment,
    s && `${fmtDate(s.start)} ${fmtTime(s.start)}`, s?.end && `${fmtDate(s.end)} ${fmtTime(s.end)}`, s?.end ? Math.round((s.end - s.start) / 6e4) : null, s?.comment,
    h?.temp, h?.pres, pressureTrend(s?.weather, c.time), h?.wind, h?.dir, h?.cloud, h?.rain, w?.value, w?.source, m.name, m.illum, c.id, c.sessionId];
  });
  // Les sorties sans prise figurent aussi dans le fichier
  const used = new Set(catches.map(c => c.sessionId));
  sessions.filter(s => !used.has(s.id)).forEach(s => {
    const r = Array(head.length).fill(null);
    r[0] = fmtDate(s.start); r[1] = fmtTime(s.start, true); r[2] = 'Aucune prise'; r[11] = s.place;
    r[13] = `${fmtDate(s.start)} ${fmtTime(s.start)}`; r[14] = s.end && `${fmtDate(s.end)} ${fmtTime(s.end)}`; r[15] = s.end ? Math.round((s.end - s.start) / 6e4) : null; r[16] = s.comment; r[29] = s.id;
    rows.push(r);
  });
  return '\ufeff' + [head, ...rows].map(r => r.map(cell).join(';')).join('\r\n') + '\r\n';
}
