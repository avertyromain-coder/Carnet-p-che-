// Reconnaissance vocale (Web Speech API), retour sonore et parlé.
const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
export const supported = !!SR;
let rec = null, wanted = false, speaking = false, handlers = {}, local = false, timer = 0, failures = 0;

export async function checkLocal() {
  try { local = !!SR?.available && await SR.available({ langs: ['fr-FR'], processLocally: true }) === 'available'; } catch { local = false; }
  return local;
}
export const isListening = () => wanted;
export function configure(h) { handlers = h; }
function run() {
  clearTimeout(timer);
  if (!wanted || speaking || rec || document.hidden) return;
  if (!navigator.onLine && !local) { stop(); handlers.error?.('offline'); return; }
  const r = rec = new SR();
  r.lang = 'fr-FR'; r.interimResults = true; r.continuous = false; r.maxAlternatives = 3;
  if (local) r.processLocally = true;
  r.onresult = e => {
    const res = e.results[e.results.length - 1];
    failures = 0;
    if (res.isFinal) handlers.final?.([...res].map(a => a.transcript));
    else handlers.interim?.(res[0].transcript);
  };
  r.onerror = e => {
    if (['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported'].includes(e.error)) { stop(); handlers.error?.(e.error); }
    else if (e.error !== 'no-speech') failures++;
  };
  r.onend = () => {
    if (rec !== r) return;
    rec = null;
    if (!wanted) return;
    if (!handlers.continuous?.() || failures > 3) stop(); else timer = setTimeout(run, 300);
  };
  try { r.start(); } catch { rec = null; stop(); }
}
export function start() { if (!SR) return handlers.error?.('unsupported'); wanted = true; failures = 0; handlers.state?.(true); run(); }
export function stop() { wanted = false; clearTimeout(timer); const r = rec; rec = null; try { r?.abort(); } catch { } handlers.state?.(false); }
export function resume() { if (wanted) run(); }

let ctx;
export function beep(ok = true) {
  try {
    ctx ||= new AudioContext(); ctx.resume();
    (ok ? [880, 1320] : [330, 220]).forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + i * 0.14;
      o.frequency.value = f; g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.14);
    });
  } catch { }
  navigator.vibrate?.(ok ? 80 : [80, 60, 80]);
}
/** Lit le texte en suspendant le micro, pour que l'application ne s'écoute pas elle-même. */
export function say(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'fr-FR'; u.rate = 1.1;
  speaking = true;
  const r = rec; rec = null; try { r?.abort(); } catch { }
  let done = false;
  const end = () => { if (done) return; done = true; speaking = false; if (wanted && !handlers.continuous?.()) stop(); else run(); };
  u.onend = u.onerror = end; setTimeout(end, 1500 + text.length * 80);
  speechSynthesis.speak(u);
}
