import * as db from './db.js';
import { SPECIES, TECHNIQUES, RESULTS, STATUS_INFO, isCaught } from './data.js';
import { parseCatch, parseCommand, norm } from './parser.js';
import * as voice from './voice.js';
import * as sv from './services.js';
import { compute, byCondition, FACTORS, hoursOf } from './stats.js';
import { exportData, importData, toCSV, fmtDate, fmtTime } from './backup.js';
import { TileMap } from './map.js';

export const APP_VERSION = '1.0.0';
const $ = s => document.querySelector(s);
/** Création d'éléments sans innerHTML (les textes saisis ne sont jamais interprétés). */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el[k] = v; else if (k === 'class') el.className = v; else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false));
  return el;
}
const btn = (label, onclick, cls = '') => h('button', { type: 'button', class: cls, onclick }, label);
const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
const card = (...k) => h('section', { class: 'card' }, ...k);
const dur = hrs => { const m = Math.round(hrs * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const num = (v, u = '') => v == null ? '—' : String(Math.round(v * 100) / 100).replace('.', ',') + u;

const state = { sessions: [], catches: [], species: SPECIES, techniques: TECHNIQUES, custom: { species: [], techniques: [] }, settings: { autoListen: false, continuous: true, speak: true, autoValidate: 10, theme: 'light', lastBackup: 0 }, tab: 'accueil', pending: null };
const active = () => state.sessions.find(s => !s.end);
const byId = (list, id) => list.find(x => x.id === id);

async function load() {
  const [sessions, catches, meta] = await Promise.all(['sessions', 'catches', 'meta'].map(db.all));
  state.sessions = sessions.sort((a, b) => b.start - a.start);
  state.catches = catches.sort((a, b) => b.time - a.time);
  const m = Object.fromEntries(meta.map(x => [x.id, x.value]));
  Object.assign(state.settings, m.settings || {});
  state.custom = { species: m.customSpecies || [], techniques: m.customTechniques || [] };
  state.species = [...SPECIES, ...state.custom.species];
  state.techniques = [...TECHNIQUES, ...state.custom.techniques];
  state.pending = state.catches.find(c => c.pending)?.id || null;
  document.documentElement.dataset.theme = state.settings.theme;
}
const saveSettings = () => db.put('meta', { id: 'settings', value: state.settings });
async function save(store, obj) {
  obj.updatedAt = Date.now();
  try { await db.put(store, obj); }
  catch (e) { voice.beep(false); alert('ÉCHEC DE L’ENREGISTREMENT (stockage plein ?) : ' + e.message); throw e; }
  const list = state[store]; const i = list.findIndex(x => x.id === obj.id);
  if (i < 0) list.unshift(obj); else list[i] = obj;
  list.sort((a, b) => (b.time || b.start) - (a.time || a.start));
}
/** Modifie un élément relu dans l'état courant, pour ne pas écraser une correction faite entre-temps. */
async function patch(store, id, changes) { const o = byId(state[store], id); if (o) await save(store, { ...o, ...changes }); }

function toast(msg, ok = true) {
  const t = $('#toast'); t.textContent = msg; t.className = ok ? 'show ok' : 'show err';
  clearTimeout(toast.t); toast.t = setTimeout(() => t.className = '', 4000);
}

// ---------- Sessions ----------
async function startSession(quiet) {
  if (active()) { if (!quiet) toast('Une session est déjà en cours'); return active(); }
  const s = { id: db.uid(), start: Date.now(), end: null, lat: null, lon: null, place: '', comment: '', weather: null, water: null };
  await save('sessions', s);
  if (!quiet) { voice.beep(); announce('Session démarrée'); }
  keepAwake(); render();
  sv.getPosition().then(async p => {
    if (p.error) return;
    await patch('sessions', s.id, { lat: p.lat, lon: p.lon, acc: p.acc });
    refresh(); enrich();
  });
  return s;
}
async function endSession() {
  const s = active(); if (!s) return toast('Aucune session en cours', false);
  await patch('sessions', s.id, { end: Date.now() });
  voice.stop(); voice.beep(); announce('Session terminée'); toast('Session terminée et enregistrée');
  wakeLock?.release(); render();
  enrich();
  location.hash = 'sessions'; showSession(s.id);
}

// ---------- Prises ----------
async function addCatch(fields, { pending = false } = {}) {
  const time = Date.now();                       // heure fixée au moment de la dictée
  const position = sv.getPosition();             // position demandée immédiatement
  const session = active() || await startSession(true);
  const c = { id: db.uid(), sessionId: session.id, time, species: null, size: null, weight: null, technique: null, lure: '', result: 'released', comment: '', lat: null, lon: null, acc: null, place: '', gps: 'en cours', pending, ...fields };
  if (!fields.result) { c.result = 'released'; c.assumed = true; }
  await save('catches', c);                      // enregistré avant tout le reste
  position.then(async p => {
    const cur = byId(state.catches, c.id); if (!cur) return;
    if (p.error) await patch('catches', c.id, { gps: p.error });
    else if (cur.gps === 'en cours') await patch('catches', c.id, { lat: p.lat, lon: p.lon, acc: p.acc, gps: 'ok' });
    refresh(); enrich();
  });
  return c;
}
async function removeCatch(id) {
  const c = byId(state.catches, id); if (!c) return;
  await db.del('catches', id);
  for (const m of [c.photoId, c.audioId]) if (m) await db.del('media', m);
  state.catches = state.catches.filter(x => x.id !== id);
  if (state.pending === id) state.pending = null;
}
let countdown = 0;
function stopCountdown() { clearInterval(countdown); countdown = 0; const e = $('#countdown'); if (e) e.textContent = ''; }
async function validatePending(auto) {
  const id = state.pending; if (!id) return;
  stopCountdown(); state.pending = null;
  await patch('catches', id, { pending: false });
  if (!auto) voice.beep();
  toast('✔ Prise enregistrée'); render();
}
async function cancelPending() {
  const id = state.pending; if (!id) return;
  stopCountdown(); await removeCatch(id);
  voice.beep(false); announce('Prise annulée'); toast('Prise annulée', false); render();
}
function startCountdown() {
  stopCountdown();
  let n = +state.settings.autoValidate;
  const c = byId(state.catches, state.pending);
  if (!n || !c?.species) return;                 // espèce inconnue : on attend une correction
  const tick = () => { const e = $('#countdown'); if (e) e.textContent = `Validation automatique dans ${n} s`; if (n-- <= 0) validatePending(true); };
  tick(); countdown = setInterval(tick, 1000);
}
const speakable = c => [c.species || 'espèce non reconnue', c.size && c.size + ' centimètres', c.technique, RESULTS[c.result]].filter(Boolean).join(', ');
function announce(text) { if (state.settings.speak) voice.say(text); }

/** Point d'entrée unique pour toute phrase (micro ou clavier). */
async function handleSpeech(alternatives, source = 'voice') {
  const list = [].concat(alternatives);
  $('#heard') && ($('#heard').textContent = '« ' + list[0] + ' »');
  const cmd = list.map(parseCommand).find(Boolean);
  if (cmd?.cmd === 'start') return startSession();
  if (cmd?.cmd === 'end') { await validatePending(true); return endSession(); }
  if (cmd?.cmd === 'validate') return validatePending();
  if (cmd?.cmd === 'cancel') return cancelPending();
  const parsed = list.map(t => parseCatch(t, state.species, state.techniques));
  const score = p => (p.species ? 4 : 0) + (p.size ? 2 : 0) + (p.technique ? 1 : 0) + (p.result ? 1 : 0);
  const p = parsed.reduce((a, b) => score(b) > score(a) ? b : a);
  const { raw, ...fields } = p;
  const given = Object.fromEntries(Object.entries(fields).filter(([, v]) => v != null && v !== ''));
  const waiting = byId(state.catches, state.pending);
  // Une phrase complète avec une espèce est une NOUVELLE prise, pas une correction (sauf « corriger… », « espèce… »).
  const another = waiting?.species && p.species && (p.size || p.technique || p.result) && !/^(corrig|espece|non |plutot)/.test(norm(raw));
  if (waiting && cmd?.cmd !== 'catch' && !another) {
    // Correction vocale de la prise en attente : « taille 45 », « espèce sandre »…
    const { comment, ...g } = given;
    if (!Object.keys(g).length && !comment) return;
    const cur = byId(state.catches, state.pending);
    if (comment && (Object.keys(g).length || /(commentaire|observation|remarque|note)/.test(norm(raw)))) g.comment = comment;
    if (!Object.keys(g).length) return toast('Dites « valider », « annuler » ou une correction', false);
    if (g.result) g.assumed = false;
    await patch('catches', cur.id, { ...g, raw: (cur.raw || '') + ' / ' + raw });
  } else {
    if (cmd?.cmd !== 'catch' && !p.species && !p.size && source === 'voice') { voice.beep(false); return toast('Non compris : commencez par l’espèce ou « nouvelle prise »', false); }
    if (cmd?.cmd === 'catch' && !cmd.rest) { announce('Je vous écoute'); return toast('Dictez la prise'); }
    if (state.pending) await validatePending(true);
    const c = await addCatch({ ...given, raw }, { pending: true });
    state.pending = c.id;
  }
  const c = byId(state.catches, state.pending);
  voice.beep(!!c.species); announce(speakable(c) + (c.species ? '' : '. Corrigez.'));
  if (location.hash !== '#saisie') location.hash = 'saisie'; else render();
  startCountdown();
}

voice.configure({
  final: a => handleSpeech(a),
  interim: t => { const e = $('#heard'); if (e) e.textContent = t + ' …'; },
  state: on => document.querySelectorAll('.mic').forEach(b => { b.classList.toggle('on', on); b.querySelector('b').textContent = on ? 'J’écoute… (toucher pour arrêter)' : 'Dicter une prise'; }),
  continuous: () => state.settings.continuous,
  error: code => {
    const msg = { offline: 'Pas de réseau : utilisez le micro du clavier dans le champ ci-dessous, ou la note vocale.', network: 'Reconnaissance vocale indisponible sans réseau : micro du clavier ou note vocale.', 'not-allowed': 'Micro refusé : autorisez-le dans les réglages du site.', unsupported: 'Ce navigateur n’a pas de reconnaissance vocale. Utilisez le clavier.' }[code] || 'Erreur vocale : ' + code;
    voice.beep(false); toast(msg, false);
    if (code === 'offline' || code === 'network') { location.hash = 'saisie'; setTimeout(() => $('#dictee')?.focus(), 50); }
  }
});
const toggleMic = () => voice.isListening() ? voice.stop() : (keepAwake(), voice.start());
const micButton = () => h('button', { type: 'button', class: 'mic' + (voice.isListening() ? ' on' : ''), onclick: toggleMic }, h('span', {}, '🎤'), h('b', {}, voice.isListening() ? 'J’écoute… (toucher pour arrêter)' : 'Dicter une prise'));

let wakeLock;
async function keepAwake() { try { if ('wakeLock' in navigator && (!wakeLock || wakeLock.released)) wakeLock = await navigator.wakeLock.request('screen'); } catch { } }

// ---------- Note vocale hors connexion ----------
let recorder;
async function toggleRecord(button) {
  if (recorder?.state === 'recording') return recorder.stop();
  voice.stop();
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch { return toast('Micro inaccessible', false); }
  const c = await addCatch({ comment: 'Note vocale à compléter' });   // heure et GPS pris maintenant
  const chunks = []; recorder = new MediaRecorder(stream);
  recorder.ondataavailable = e => chunks.push(e.data);
  recorder.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    const blob = new Blob(chunks, { type: recorder.mimeType }), id = db.uid();
    await db.put('media', { id, type: blob.type, blob });
    await patch('catches', c.id, { audioId: id });
    voice.beep(); toast('✔ Note vocale enregistrée'); render();
  };
  recorder.start(); voice.beep();
  button.textContent = '⏹ Arrêter la note';
  setTimeout(() => recorder.state === 'recording' && recorder.stop(), 30000);
}

// ---------- Lieux et météo (différés si hors connexion) ----------
let enriching = false, again = false;
async function enrich(force) {
  if (enriching) { again = true; return; }
  if (!navigator.onLine) return;
  enriching = true;
  try {
    for (const [store, row] of [...state.catches.map(c => ['catches', c]), ...state.sessions.map(s => ['sessions', s])]) {
      if (row.lat == null || row.place) continue;
      try { const place = await sv.reverseGeocode(row.lat, row.lon); if (place && !byId(state[store], row.id)?.place) await patch(store, row.id, { place }); refresh(); }
      catch { break; }
    }
    for (const s of state.sessions.filter(s => s.end)) {
      const at = s.lat != null ? s : state.catches.find(c => c.sessionId === s.id && c.lat != null);
      if (!at) continue;
      // Une récupération faite juste après la sortie est reprise plus tard avec des données consolidées.
      const stale = s.weather && s.weather.fetchedAt < s.end + 6 * 36e5 && Date.now() > s.end + 12 * 36e5;
      if (!s.weather || stale || force === s.id) {
        try { await patch('sessions', s.id, { weather: await sv.fetchWeather(at.lat, at.lon, s.start, s.end) }); refresh(); } catch { }
      }
      const cur = byId(state.sessions, s.id);
      if ((!cur.water && !cur.waterTried) || force === s.id) {
        if (cur.water?.source === 'Saisie manuelle') continue;
        try { const water = await sv.fetchWaterTemp(at.lat, at.lon, s.start, s.end); const tried = Date.now() > s.end + 14 * 864e5 || !!water; if (tried) { await patch('sessions', s.id, { water, waterTried: true }); refresh(); } } catch { }
      }
    }
  } finally { enriching = false; if (again) { again = false; enrich(); } }
}

// ---------- Dialogues ----------
function dialog(title, ...content) {
  const d = h('dialog', {}, h('div', { class: 'dhead' }, h('h2', {}, title), btn('✕', () => d.close(), 'x')), ...content);
  d.onclose = () => { d.remove(); d.urls?.forEach(URL.revokeObjectURL); render(); };
  document.body.append(d); d.showModal(); return d;
}
function options(list, value, empty) {
  const fams = [...new Set(list.map(x => x.family))];
  return [h('option', { value: '' }, empty), ...fams.map(f => h('optgroup', { label: f }, list.filter(x => x.family === f).map(x => h('option', { value: x.name, selected: x.name === value }, x.name + (x.status === 'I' ? ' ⛔' : x.status ? ' ⚠' : ''))))),
  value && !list.some(x => x.name === value) && h('option', { value, selected: true }, value)];
}
/** Liste avec recherche et ajout personnalisé. */
function picker(kind, value) {
  const label = kind === 'species' ? 'Espèce' : 'Technique';
  const select = h('select', { name: kind === 'species' ? 'species' : 'technique' });
  const warn = h('p', { class: 'warn', hidden: true });
  const fill = q => {
    const cur = select.value || value;
    const list = state[kind].filter(x => !q || [x.name, x.family, ...(x.aliases || [])].some(a => norm(a).includes(norm(q))));
    select.replaceChildren(...options(list, cur, '— non précisé —').flat().filter(Boolean));
    if (q && list.length === 1) select.value = list[0].name;
    note();
  };
  const note = () => {
    const x = state[kind].find(s => s.name === select.value);
    warn.hidden = !x?.status; if (x?.status) warn.textContent = (x.status === 'I' ? '⛔ ' : '⚠ ') + STATUS_INFO[x.status] + ' ' + x.note;
  };
  select.onchange = note;
  const search = h('input', { type: 'search', placeholder: 'Rechercher…', oninput: e => fill(e.target.value) });
  const add = btn('+ Ajouter', async () => {
    const name = prompt(`Nouvelle ${label.toLowerCase()} :`, search.value)?.trim();
    if (!name) return;
    if (!state[kind].some(x => norm(x.name) === norm(name))) {
      state.custom[kind].push({ name, family: 'Personnalisé', aliases: [], status: '' });
      await db.put('meta', { id: kind === 'species' ? 'customSpecies' : 'customTechniques', value: state.custom[kind] });
      await load();
    }
    search.value = ''; value = name; select.value = ''; fill('');
  }, 'small');
  fill('');
  return h('div', { class: 'field' }, h('span', {}, label), select, h('div', { class: 'row' }, search, add), warn);
}
const localInput = t => { const d = new Date(t - new Date(t).getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 19); };

async function shrink(file) {
  const img = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const cv = h('canvas', { width: Math.round(img.width * k), height: Math.round(img.height * k) });
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  return new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
}
/** Formulaire de prise : création (saisie manuelle) ou modification. */
function editCatch(c) {
  stopCountdown();
  const isNew = !c; c ||= { result: 'released' };
  const openedAt = Date.now(), opened = isNew ? sv.getPosition() : null;
  const inp = (name, value, attrs = {}) => h('input', { name, value: value ?? '', ...attrs });
  const media = h('div'), urls = [];
  for (const [id, tag] of [[c.photoId, 'img'], [c.audioId, 'audio']]) if (id) db.get('media', id).then(m => { if (m) { const u = URL.createObjectURL(m.blob); urls.push(u); media.append(h(tag, { src: u, controls: tag === 'audio', alt: 'Photo de la prise' })); } });
  const photo = h('input', { type: 'file', accept: 'image/*', name: 'photo' });
  const form = h('form', {},
    c.raw && h('p', { class: 'muted' }, 'Entendu : « ' + c.raw + ' »'), media,
    picker('species', c.species),
    field('Résultat', h('select', { name: 'result' }, Object.entries(RESULTS).map(([k, v]) => h('option', { value: k, selected: k === c.result }, v)))),
    h('div', { class: 'row' }, field('Taille (cm)', inp('size', c.size, { type: 'number', inputMode: 'decimal', step: '0.1', min: 0, max: 500 })), field('Poids (g)', inp('weight', c.weight, { type: 'number', inputMode: 'numeric', step: 'any', min: 0 }))),
    picker('techniques', c.technique),
    field('Leurre ou appât', inp('lure', c.lure)),
    field('Commentaire', h('textarea', { name: 'comment', rows: 2 }, c.comment || '')),
    field('Photo (facultative)', photo),
    field('Lieu', inp('place', c.place, { placeholder: 'Saisie libre possible' })),
    !isNew && field('Date et heure', inp('time', localInput(c.time), { type: 'datetime-local', step: 1 })),
    h('div', { class: 'row' }, field('Latitude', inp('lat', c.lat, { type: 'number', step: 'any', min: -90, max: 90 })), field('Longitude', inp('lon', c.lon, { type: 'number', step: 'any', min: -180, max: 180 }))),
    h('p', { class: 'muted' }, c.acc != null ? `Précision GPS : ± ${c.acc} m` : isNew ? 'La position GPS est relevée automatiquement.' : 'GPS : ' + (c.gps || 'non disponible')),
    h('button', { type: 'submit', class: 'primary big' }, '✔ Enregistrer'),
    !isNew && btn('Supprimer la prise', async () => { if (confirm('Supprimer définitivement cette prise ?')) { await removeCatch(c.id); d.close(); toast('Prise supprimée'); } }, 'danger'));
  const d = dialog(isNew ? 'Saisie manuelle' : 'Modifier la prise', form);
  d.urls = urls;
  form.onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(form), n = k => f.get(k) === '' || f.get(k) == null ? null : +f.get(k);
    const v = { species: f.get('species') || null, technique: f.get('technique') || null, result: f.get('result'), size: n('size'), weight: n('weight'), lure: f.get('lure').trim(), comment: f.get('comment').trim(), place: f.get('place').trim(), assumed: false, pending: false };
    const lat = n('lat'), lon = n('lon');
    if (isNew || lat !== c.lat || lon !== c.lon) { if (lat != null && lon != null) Object.assign(v, { lat, lon, acc: null, gps: 'manuel' }); else if (!isNew) Object.assign(v, { lat: null, lon: null, acc: null }); }
    if (!isNew && f.get('time') !== localInput(c.time)) v.time = new Date(f.get('time')).getTime() || c.time;
    let id = c.id;
    if (isNew) {
      const session = active() || await startSession(true);
      const nc = { id: db.uid(), sessionId: session.id, time: openedAt, lat: null, lon: null, acc: null, gps: 'en cours', ...v };
      id = nc.id; await save('catches', nc);
      if (nc.lat == null) opened.then(async p => { await patch('catches', id, p.error ? { gps: p.error } : { lat: p.lat, lon: p.lon, acc: p.acc, gps: 'ok' }); refresh(); enrich(); });
    } else await patch('catches', id, v);
    if (photo.files[0]) {
      try { const blob = await shrink(photo.files[0]), pid = db.uid(); await db.put('media', { id: pid, type: blob.type, blob }); if (c.photoId) await db.del('media', c.photoId); await patch('catches', id, { photoId: pid }); }
      catch { toast('Photo non enregistrée', false); }
    }
    if (state.pending === id) state.pending = null;
    voice.beep(); toast('✔ Prise enregistrée'); d.close(); enrich();
  };
}

function catchRow(c, showDate) {
  return h('button', { type: 'button', class: 'item', onclick: () => editCatch(c) },
    h('strong', {}, (c.species || '❓ Espèce à préciser') + (c.size ? ` · ${num(c.size)} cm` : '') + (c.weight ? ` · ${c.weight} g` : '')),
    h('span', {}, `${showDate ? fmtDate(c.time) + ' ' : ''}${fmtTime(c.time, true)} · ${RESULTS[c.result]}${c.assumed ? ' (par défaut)' : ''}`),
    h('span', { class: 'muted' }, [c.technique, c.lure, c.comment].filter(Boolean).join(' · ')),
    h('span', { class: 'muted' }, (c.lat != null ? '📍 ' + (c.place || `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`) + (c.acc != null ? ` (± ${c.acc} m)` : '') : c.gps === 'en cours' ? '📡 GPS en cours…' : '⚠ Pas de position' + (c.place ? ' · ' + c.place : '')) + (c.audioId ? ' · 🎙' : '') + (c.photoId ? ' · 📷' : '')));
}

function weatherBlock(s) {
  const end = s.end || Date.now(), w = sv.summarize(s.weather, s.start, end), m = sv.moon((s.start + end) / 2), obs = s.observed;
  return h('div', { 'data-weather': s.id },
    h('p', {}, `🌙 ${m.name}, illumination ${m.illum} % (calculée)`),
    w ? h('div', {}, h('p', {}, `Air ${num(w.temp, ' °C')} · Pression ${num(w.pres, ' hPa')} (évolution ${w.presDelta > 0 ? '+' : ''}${num(w.presDelta, ' hPa')} pendant la sortie, ${w.trend3h > 0 ? '+' : ''}${num(w.trend3h, ' hPa')} sur les 3 h avant)`),
      h('p', {}, `Vent ${num(w.wind, ' km/h')} ${sv.compass(w.dir)} · Nuages ${num(w.cloud, ' %')} · Pluie ${num(w.rain, ' mm')} · Soleil ${w.sunMin} min`),
      h('p', { class: 'tag' }, 'ESTIMÉ — ' + s.weather.source))
      : h('p', { class: 'muted' }, s.end ? 'Météo en attente (connexion et position nécessaires).' : 'Météo récupérée à la fin de la session.'),
    h('p', {}, s.water ? `Eau ${num(s.water.value, ' °C')} — ${s.water.station ? `MESURÉE à la station distante « ${s.water.station} » (${s.water.km} km), ${s.water.source}` : 'saisie par vous'}` : 'Température de l’eau : non disponible'),
    obs && h('p', {}, 'Mes observations sur place : ' + obs));
}
function showSession(id) {
  const s = byId(state.sessions, id); if (!s) return;
  const mine = state.catches.filter(c => c.sessionId === id).sort((a, b) => a.time - b.time);
  const comment = h('textarea', { rows: 3, placeholder: 'Niveau, couleur de l’eau, fréquentation…', onchange: e => patch('sessions', id, { comment: e.target.value }) }, s.comment);
  const water = h('input', { type: 'number', step: '0.1', inputMode: 'decimal', value: s.water?.source === 'Saisie manuelle' ? s.water.value : '', onchange: e => patch('sessions', id, { water: e.target.value === '' ? null : { value: +e.target.value, source: 'Saisie manuelle' }, waterTried: false }) });
  const observed = h('input', { value: s.observed || '', placeholder: 'ex. 14 °C, vent fort, averses', onchange: e => patch('sessions', id, { observed: e.target.value }) });
  const place = h('input', { value: s.place || '', onchange: e => patch('sessions', id, { place: e.target.value }) });
  const times = ['start', 'end'].map(k => s[k] && field(k === 'start' ? 'Début' : 'Fin', h('input', { type: 'datetime-local', step: 1, value: localInput(s[k]), onchange: async e => {
    const t = new Date(e.target.value).getTime(), cur = byId(state.sessions, id);
    if (!t || (k === 'start' ? cur.end && t > cur.end : t < cur.start)) return toast('Horaire incohérent', false);
    await patch('sessions', id, { [k]: t, weather: null, waterTried: false }); enrich();
  } })));
  const d = dialog(`Session du ${fmtDate(s.start)}`,
    h('p', {}, `${fmtTime(s.start)} → ${s.end ? fmtTime(s.end) : 'en cours'} · ${dur(((s.end || Date.now()) - s.start) / 36e5)}`),
    h('p', { class: 'muted' }, s.lat != null ? `Départ : ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}` : 'Position de départ non relevée'),
    field('Lieu', place), ...times.filter(Boolean), field('Commentaire général', comment),
    h('h3', {}, 'Conditions'), weatherBlock(s), field('Température de l’eau mesurée par moi (°C)', water), field('Météo observée (saisie manuelle)', observed),
    s.end && btn('Actualiser la météo', async () => { if (!navigator.onLine) return toast('Hors connexion', false); toast('Récupération…'); await enrich(id); d.close(); showSession(id); }),
    h('h3', {}, `Prises (${mine.length})`), mine.map(c => catchRow(c)),
    btn('Supprimer la session et ses prises', async () => {
      if (!confirm(`Supprimer la session et ses ${mine.length} prise(s) ?`)) return;
      for (const c of mine) await removeCatch(c.id);
      await db.del('sessions', id); state.sessions = state.sessions.filter(x => x.id !== id); d.close();
    }, 'danger'));
}

// ---------- Sauvegarde ----------
function download(name, content, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([content], { type })), download: name });
  document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
}
const stamp = () => localInput(Date.now()).slice(0, 16).replace(/[T:]/g, '-');
async function backupJSON(share) {
  const text = JSON.stringify(await exportData());
  const name = `carnet-peche-${stamp()}`;
  if (share) {
    // Chrome n'accepte pas le partage de fichiers .json : on partage un .txt au contenu identique.
    const file = new File([text], name + '.json.txt', { type: 'text/plain' });
    if (!navigator.canShare?.({ files: [file] })) return toast('Partage non disponible : utilisez « Exporter »', false);
    try { await navigator.share({ files: [file], title: name }); } catch { return; }
  } else download(name + '.json', text, 'application/json');
  state.settings.lastBackup = Date.now(); await saveSettings(); render();
}
function importFile(mode) {
  const input = h('input', { type: 'file', accept: '.json,.txt,application/json,text/plain', onchange: async () => {
    try {
      const data = JSON.parse(await input.files[0].text());
      if (mode === 'replace' && !confirm('Remplacer TOUTES les données actuelles par la sauvegarde ? Une copie de sécurité sera d’abord téléchargée.')) return;
      if (mode === 'replace') download(`avant-restauration-${stamp()}.json`, JSON.stringify(await exportData()), 'application/json');
      const r = await importData(data, mode);
      await load(); render(); toast(`✔ Importé : ${r.sessions} session(s), ${r.catches} prise(s)`);
    } catch (e) { toast('Import impossible : ' + e.message, false); }
  } });
  input.click();
}
async function settingsDialog() {
  const persisted = await navigator.storage?.persisted?.();
  const est = await navigator.storage?.estimate?.();
  const local = await voice.checkLocal();
  const check = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.settings[key], onchange: e => { state.settings[key] = e.target.checked; saveSettings(); } }), label);
  const d = dialog('Réglages et sauvegarde',
    h('h3', {}, 'Mes données'),
    h('p', {}, state.settings.lastBackup ? `Dernier export : ${fmtDate(state.settings.lastBackup)}` : 'Aucun export pour le moment.'),
    h('p', { class: 'muted' }, `Stockage protégé contre le nettoyage automatique : ${persisted ? 'oui' : 'non garanti'}${est ? ` · ${(est.usage / 1e6).toFixed(1)} Mo utilisés` : ''}`),
    h('p', { class: 'warn' }, '⚠ « Effacer les données » de Chrome ou du site supprime tout le carnet. Exportez régulièrement et gardez le fichier hors du téléphone.'),
    btn('Exporter tout (JSON)', () => backupJSON(false), 'primary'), btn('Partager la sauvegarde (Drive, mail…)', () => backupJSON(true)),
    btn('Exporter pour Excel (CSV)', () => download(`carnet-peche-${stamp()}.csv`, toCSV(state.sessions, state.catches), 'text/csv;charset=utf-8')),
    btn('Importer et fusionner un JSON', () => { d.close(); importFile('merge'); }), btn('Restaurer (remplace tout)', () => { d.close(); importFile('replace'); }, 'danger'),
    h('h3', {}, 'Voix'),
    h('p', { class: 'muted' }, !voice.supported ? 'Reconnaissance vocale indisponible sur ce navigateur.' : local ? 'Reconnaissance locale disponible : la dictée fonctionne sans réseau.' : 'Reconnaissance locale indisponible : le bouton micro nécessite Internet (l’audio passe par le service vocal du navigateur).'),
    check('autoListen', 'Écouter dès l’ouverture de l’application'), check('continuous', 'Écoute continue (écran allumé)'), check('speak', 'Confirmation parlée'),
    field('Validation automatique', h('select', { onchange: e => { state.settings.autoValidate = +e.target.value; saveSettings(); } }, [[0, 'Jamais'], [5, '5 secondes'], [10, '10 secondes'], [20, '20 secondes']].map(([v, l]) => h('option', { value: v, selected: v === +state.settings.autoValidate }, l)))),
    h('h3', {}, 'Affichage'),
    field('Thème', h('select', { onchange: e => { state.settings.theme = document.documentElement.dataset.theme = e.target.value; saveSettings(); } }, [['light', 'Clair (plein soleil)'], ['dark', 'Sombre']].map(([v, l]) => h('option', { value: v, selected: v === state.settings.theme }, l)))),
    h('p', { class: 'muted' }, 'Version ' + APP_VERSION + ' · Météo : Open-Meteo.com (CC BY 4.0) · Cartes et lieux : © contributeurs OpenStreetMap · Eau : Hub’Eau'));
}

// ---------- Écrans ----------
function viewAccueil() {
  const s = active(), mine = s ? state.catches.filter(c => c.sessionId === s.id) : [];
  const old = state.catches.length && Date.now() - state.settings.lastBackup > 14 * 864e5;
  return [micButton(),
  s ? card(h('h2', {}, 'Session en cours'), h('p', { class: 'huge' }, `${mine.length} prise${mine.length > 1 ? 's' : ''}`), h('p', {}, `Depuis ${fmtTime(s.start)} · ${dur((Date.now() - s.start) / 36e5)}${s.place ? ' · ' + s.place : ''}`),
    btn('Reprendre la saisie', () => location.hash = 'saisie', 'primary big'), btn('Terminer la session', () => confirm('Terminer la session ?') && endSession(), 'big'), btn('Détails et commentaire', () => showSession(s.id)))
    : card(btn('▶ Démarrer une session', () => startSession(), 'primary big')),
  old && card(h('p', { class: 'warn' }, '⚠ Pensez à sauvegarder votre carnet hors du téléphone.'), btn('Sauvegarder', settingsDialog)),
  h('p', { class: 'muted' }, 'Commandes : « démarrer la session », « brochet 72 centimètres au leurre souple remis à l’eau », « valider », « annuler », « terminer la session ».')];
}
function viewSaisie() {
  const p = byId(state.catches, state.pending);
  const text = h('textarea', { id: 'dictee', rows: 2, placeholder: 'Sans réseau : touchez ici puis le micro du clavier' });
  const analyse = () => { const v = text.value.trim(); if (v) { text.value = ''; handleSpeech(v, 'keyboard'); } };
  const recent = state.catches.filter(c => c.sessionId === active()?.id && c.id !== state.pending);
  return [micButton(), h('p', { id: 'heard', class: 'heard', 'aria-live': 'polite' }),
  p && h('section', { class: 'card pending' }, h('h2', {}, 'À confirmer'), catchRow(p),
    state.species.find(x => x.name === p.species)?.status && h('p', { class: 'warn' }, '⚠ ' + STATUS_INFO[state.species.find(x => x.name === p.species).status]),
    h('p', { id: 'countdown', class: 'muted' }), btn('✔ VALIDER', () => validatePending(), 'primary big'),
    h('div', { class: 'row' }, btn('Corriger', () => editCatch(byId(state.catches, state.pending))), btn('Annuler', cancelPending, 'danger'))),
  card(field('Dictée au clavier', text), btn('Analyser le texte', analyse),
    h('div', { class: 'row' }, btn('✏ Saisie manuelle', () => editCatch()), btn(recorder?.state === 'recording' ? '⏹ Arrêter la note' : '🎙 Note vocale', e => toggleRecord(e.target)))),
  recent.length > 0 && card(h('h2', {}, 'Cette session'), recent.map(c => catchRow(c)))];
}
function viewSessions() {
  if (!state.sessions.length) return [card(h('p', {}, 'Aucune session pour le moment.'))];
  return state.sessions.map(s => {
    const mine = state.catches.filter(c => c.sessionId === s.id);
    return h('button', { type: 'button', class: 'item card', onclick: () => showSession(s.id) },
      h('strong', {}, `${fmtDate(s.start)} · ${fmtTime(s.start)}${s.end ? '–' + fmtTime(s.end) : ' (en cours)'}`),
      h('span', {}, `${s.end ? dur(hoursOf(s)) + ' · ' : ''}${mine.length} prise(s), ${mine.filter(isCaught).length} poisson(s) capturé(s)`),
      h('span', { class: 'muted' }, s.place || s.comment || ''));
  });
}
const filters = { period: 'all', species: '', technique: '', factor: 'pres' };
const since = () => ({ all: 0, 30: Date.now() - 30 * 864e5, 90: Date.now() - 90 * 864e5, year: new Date(new Date().getFullYear(), 0, 1).getTime() })[filters.period];
const sel = (key, opts, label) => h('select', { 'aria-label': label, onchange: e => { filters[key] = e.target.value; render(); } }, opts.map(([v, l]) => h('option', { value: v, selected: v === filters[key] }, l)));
const periodSel = () => sel('period', [['all', 'Toute la période'], ['30', '30 jours'], ['90', '90 jours'], ['year', 'Cette année']], 'Période');
function bars(rows, fmt = v => v) {
  const max = Math.max(...rows.map(r => r[1]), 0);
  return rows.length ? h('div', { class: 'bars' }, rows.map(([l, v, extra]) => h('div', {}, h('div', { class: 'bl' }, h('span', {}, l), h('b', {}, fmt(v) + (extra || ''))), h('div', { class: 'bar' }, h('i', { style: `width:${max ? v / max * 100 : 0}%` })))))
    : h('p', { class: 'muted' }, 'Pas encore de données.');
}
function viewStats() {
  const sessions = state.sessions.filter(s => s.start >= since());
  const catches = state.catches.filter(c => c.time >= since() && !c.pending);
  const k = compute(sessions, catches);
  const tile = (v, l) => h('div', { class: 'tile' }, h('b', {}, v), h('span', {}, l));
  const cond = byCondition(filters.factor, sessions, catches);
  return [periodSel(),
  h('div', { class: 'tiles' }, tile(k.sessions, 'sessions'), tile(k.total, 'prises (touches comprises)'), tile(k.caught, 'poissons capturés'), tile(k.released, 'remis à l’eau'), tile(k.kept, 'conservés'), tile(k.lost, 'décrochés'), tile(k.missed, 'ratés'), tile(k.sessions ? dur(k.avgDuration) : '—', 'durée moyenne'), tile(num(k.perHour), 'poissons / heure')),
  card(h('h2', {}, 'Par espèce'), bars(k.bySpecies.map(s => [s.name, s.n])),
    k.bySpecies.length > 0 && h('table', {}, h('tr', {}, h('th', {}, 'Espèce'), h('th', {}, 'Taille moy.'), h('th', {}, 'Max')), k.bySpecies.map(s => h('tr', {}, h('td', {}, s.name), h('td', {}, num(s.avg, ' cm')), h('td', {}, num(s.max, ' cm')))))),
  card(h('h2', {}, 'Techniques'), bars(k.byTech.map(t => [t.name, t.n, ` · ${t.rate} % capturés`])), h('p', { class: 'muted' }, 'Efficacité = poissons capturés ÷ (capturés + décrochés + ratés). Le temps passé par technique n’est pas connu.')),
  card(h('h2', {}, 'Par mois'), bars(k.byMonth)), card(h('h2', {}, 'Par saison'), bars(k.bySeason)),
  card(h('h2', {}, 'Mes conditions les plus productives'), sel('factor', Object.entries(FACTORS), 'Condition'),
    bars(cond.map(r => [r.label + (r.sessions < 5 ? ' ⚠' : ''), r.rate, ` /h · ${r.sessions} sortie(s), ${dur(r.hours)}`]), v => num(v)),
    h('p', { class: 'muted' }, 'Poissons capturés par heure, sorties bredouilles comprises (sessions terminées, au moins 15 min cumulées). ⚠ = moins de 5 sorties : trop peu pour conclure. Une corrélation n’est pas une preuve de causalité : lieu, technique, saison ou habitudes peuvent expliquer l’écart.'))];
}
let tileMap;
function viewCarte() {
  const all = state.catches.filter(c => c.time >= since() && (!filters.species || c.species === filters.species) && (!filters.technique || c.technique === filters.technique));
  const points = all.filter(c => c.lat != null);
  const uniq = k => [...new Set(state.catches.map(c => c[k]).filter(Boolean))].sort().map(v => [v, v]);
  const box = h('div', { id: 'map' });
  const info = h('div', {});
  tileMap = new TileMap(box, items => info.replaceChildren(h('h2', {}, `${items.length} prise(s) ici`), ...items.map(c => catchRow(c, true))));
  setTimeout(() => tileMap.set(points));
  // Lieux récurrents : prises à moins de 200 m les unes des autres
  const spots = [];
  for (const c of points) { const s = spots.find(s => sv.distKm(s.lat, s.lon, c.lat, c.lon) < 0.2); if (s) { s.n++; s.days.add(fmtDate(c.time)); s.place ||= c.place; } else spots.push({ lat: c.lat, lon: c.lon, n: 1, days: new Set([fmtDate(c.time)]), place: c.place }); }
  return [h('div', { class: 'filters' }, periodSel(), sel('species', [['', 'Toutes espèces'], ...uniq('species')], 'Espèce'), sel('technique', [['', 'Toutes techniques'], ...uniq('technique')], 'Technique')),
  box, h('div', { class: 'row' }, btn('＋', () => tileMap.zoom(1)), btn('－', () => tileMap.zoom(-1)), btn('Tout voir', () => tileMap.fit())),
  h('p', { class: 'muted' }, `${points.length} prise(s) localisée(s), ${all.length - points.length} sans position. ${navigator.onLine ? '© contributeurs OpenStreetMap' : 'Hors connexion : fond de carte limité aux zones déjà vues.'}`),
  info,
  spots.length > 0 && card(h('h2', {}, 'Lieux récurrents'), spots.sort((a, b) => b.n - a.n).slice(0, 10).map(s => h('button', { type: 'button', class: 'item', onclick: () => { tileMap.center(s.lat, s.lon, 15); box.scrollIntoView(); } },
    h('strong', {}, s.place || `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`), h('span', {}, `${s.n} prise(s) sur ${s.days.size} jour(s) · ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}`))))];
}

const VIEWS = { accueil: viewAccueil, saisie: viewSaisie, sessions: viewSessions, stats: viewStats, carte: viewCarte };
function render() {
  const tab = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'accueil';
  const keep = $('#dictee')?.value, y = scrollY, same = tab === state.tab;
  state.tab = tab;
  $('main').replaceChildren(...VIEWS[tab]().flat().filter(Boolean));
  if (keep && $('#dictee')) $('#dictee').value = keep;
  scrollTo(0, same ? y : 0);
  document.querySelectorAll('nav a').forEach(a => a.setAttribute('aria-current', a.hash === '#' + tab ? 'page' : 'false'));
  $('#net').textContent = navigator.onLine ? '' : 'Hors connexion';
}
/** Rafraîchit après une tâche de fond sans perturber une saisie en cours. */
function refresh() {
  document.querySelectorAll('[data-weather]').forEach(el => { const s = byId(state.sessions, el.dataset.weather); if (s) el.replaceWith(weatherBlock(s)); });
  if (document.querySelector('dialog') || document.activeElement?.matches('input,textarea,select') || state.tab === 'carte') return;
  render();
}

async function init() {
  $('#settings').onclick = settingsDialog;
  try { await load(); } catch (e) { $('main').textContent = 'Impossible d’ouvrir la base de données : ' + e.message; return; }
  navigator.storage?.persist?.();
  await voice.checkLocal();
  addEventListener('hashchange', render);
  addEventListener('online', () => { render(); enrich(); });
  addEventListener('offline', render);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (active()) keepAwake(); voice.resume(); enrich(); } });
  setInterval(() => state.tab === 'accueil' && refresh(), 60000);
  render(); enrich();
  if (state.settings.autoListen && voice.supported) voice.start();
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.register('sw.js');
    const offer = w => { if (!w || !navigator.serviceWorker.controller) return; const b = $('#update'); b.hidden = false; b.onclick = () => { w.postMessage('activate'); navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); }; };
    offer(reg.waiting);
    reg.onupdatefound = () => { const w = reg.installing; w.onstatechange = () => w.state === 'installed' && offer(w); };
  }
}
init();
window.carnet = { handleSpeech, state };
