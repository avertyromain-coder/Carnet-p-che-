// GPS, géolocalisation inverse, météo, température de l'eau, Lune.
export function getPosition({ timeout = 15000, maximumAge = 15000 } = {}) {
  return new Promise(res => {
    if (!navigator.geolocation) return res({ error: 'GPS indisponible sur cet appareil' });
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lon: p.coords.longitude, acc: Math.round(p.coords.accuracy), at: p.timestamp }),
      e => res({ error: e.code === 1 ? 'Localisation refusée' : 'Position introuvable' }),
      { enableHighAccuracy: true, timeout, maximumAge });
  });
}
async function json(url) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), 12000);
  try {
    const r = await fetch(url, { signal: c.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
let lastGeo = 0, queue = Promise.resolve();
/** Nom du lieu (Nominatim : 1 requête/seconde maximum). */
export function reverseGeocode(lat, lon) {
  const job = queue.then(async () => {
    const wait = lastGeo + 1100 - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait));
    lastGeo = Date.now();
    const d = await json(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&accept-language=fr&lat=${lat}&lon=${lon}`);
    const a = d.address || {};
    return [d.name, a.village || a.town || a.city || a.municipality, a.county].filter((v, i, x) => v && x.indexOf(v) === i).slice(0, 3).join(', ') || d.display_name || '';
  });
  queue = job.catch(() => {});
  return job;
}

const VARS = 'temperature_2m,pressure_msl,wind_speed_10m,wind_direction_10m,cloud_cover,precipitation,sunshine_duration';
const day = ms => new Date(ms).toISOString().slice(0, 10);
export async function fetchWeather(lat, lon, start, end) {
  const old = Date.now() - start > 85 * 864e5;
  const host = old ? 'historical-forecast-api.open-meteo.com' : 'api.open-meteo.com';
  const d = await json(`https://${host}/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&hourly=${VARS}&timezone=UTC&timeformat=unixtime&start_date=${day(start - 6 * 36e5)}&end_date=${day(end + 36e5)}`);
  const h = d.hourly;
  const hours = h.time.map((t, i) => ({ t: t * 1000, temp: h.temperature_2m[i], pres: h.pressure_msl[i], wind: h.wind_speed_10m[i], dir: h.wind_direction_10m[i], cloud: h.cloud_cover[i], rain: h.precipitation[i], sun: h.sunshine_duration[i] }))
    .filter(x => x.t >= start - 4 * 36e5 && x.t <= end + 36e5);
  return { source: 'Open-Meteo (modèle météo, estimation — pas une mesure sur place)', fetchedAt: Date.now(), hours };
}
export const hourAt = (w, t) => w?.hours?.length ? w.hours.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a) : null;
/** Évolution de pression sur les 3 h précédant l'instant t (hPa). */
export function pressureTrend(w, t) {
  const a = hourAt(w, t), b = hourAt(w, t - 3 * 36e5);
  return a?.pres != null && b?.pres != null && a.t - b.t >= 2 * 36e5 ? Math.round((a.pres - b.pres) * 10) / 10 : null;
}
export function summarize(w, start, end) {
  if (!w?.hours?.length) return null;
  let hs = w.hours.filter(h => h.t >= start - 18e5 && h.t <= end + 18e5);
  if (!hs.length) hs = [hourAt(w, start)];
  const avg = k => { const v = hs.map(h => h[k]).filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null; };
  const x = hs.reduce((a, h) => a + Math.sin((h.dir || 0) * Math.PI / 180), 0), y = hs.reduce((a, h) => a + Math.cos((h.dir || 0) * Math.PI / 180), 0);
  const a = hourAt(w, start), b = hourAt(w, end);
  return { temp: avg('temp'), pres: avg('pres'), presDelta: a?.pres != null && b?.pres != null ? Math.round((b.pres - a.pres) * 10) / 10 : null, trend3h: pressureTrend(w, start), wind: avg('wind'), dir: Math.round((Math.atan2(x, y) * 180 / Math.PI + 360) % 360), cloud: avg('cloud'), rain: Math.round(hs.reduce((s, h) => s + (h.rain || 0), 0) * 10) / 10, sunMin: Math.round(hs.reduce((s, h) => s + (h.sun || 0), 0) / 60) };
}
export const compass = d => d == null ? '' : ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(d / 45) % 8];

export function distKm(a, b, c, d) {
  const R = Math.PI / 180, x = Math.sin((c - a) * R / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin((d - b) * R / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(x));
}
/** Température de l'eau mesurée par une station Hub'Eau proche (souvent absente ou publiée tardivement). */
export async function fetchWaterTemp(lat, lon, start, end) {
  const base = 'https://hubeau.eaufrance.fr/api/v1/temperature';
  const s = await json(`${base}/station?latitude=${lat}&longitude=${lon}&distance=15&size=50`);
  const stations = (s.data || []).map(x => ({ ...x, km: distKm(lat, lon, x.latitude, x.longitude) })).sort((a, b) => a.km - b.km).slice(0, 3);
  for (const st of stations) {
    const c = await json(`${base}/chronique?code_station=${st.code_station}&date_debut_mesure=${day(start)}&date_fin_mesure=${day(end)}&size=200`);
    const v = (c.data || []).map(x => +x.resultat).filter(Number.isFinite);
    if (v.length) return { value: Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10, station: st.libelle_station, km: Math.round(st.km * 10) / 10, source: 'Hub’Eau' };
  }
  return null;
}

/** Phase de la Lune : calcul local (précision d'environ un jour pour le nom de phase). */
export function moon(ms) {
  const d = ms / 864e5 + 2440587.5 - 2451545, R = Math.PI / 180;
  const Ms = (357.5291 + 0.98560028 * d) * R, Mm = (134.963 + 13.064993 * d) * R, D = (297.8502 + 12.19074912 * d) * R;
  let el = D / R + 6.289 * Math.sin(Mm) - 2.1 * Math.sin(Ms) + 1.274 * Math.sin(2 * D - Mm) + 0.658 * Math.sin(2 * D) + 0.214 * Math.sin(2 * Mm) + 0.11 * Math.sin(D);
  el = ((el % 360) + 360) % 360;
  const names = ['Nouvelle lune', 'Premier croissant', 'Premier quartier', 'Gibbeuse croissante', 'Pleine lune', 'Gibbeuse décroissante', 'Dernier quartier', 'Dernier croissant'];
  return { name: names[Math.round(el / 45) % 8], illum: Math.round((1 - Math.cos(el * R)) / 2 * 100), age: Math.round(el / 360 * 29.53 * 10) / 10 };
}
