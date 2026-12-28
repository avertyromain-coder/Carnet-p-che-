// IndexedDB. Règle de migration : on AJOUTE des magasins/index, on ne supprime jamais de données.
const NAME = 'carnet-peche', VERSION = 1;
export const STORES = ['sessions', 'catches', 'media', 'meta'];
let dbp;
export function open() {
  return dbp ||= new Promise((res, rej) => {
    const rq = indexedDB.open(NAME, VERSION);
    rq.onupgradeneeded = e => {
      const db = rq.result;
      if (e.oldVersion < 1) STORES.forEach(s => db.createObjectStore(s, { keyPath: 'id' }));
    };
    rq.onsuccess = () => { rq.result.onversionchange = () => { rq.result.close(); location.reload(); }; res(rq.result); };
    rq.onerror = () => rej(rq.error);
    rq.onblocked = () => rej(new Error('Fermez les autres fenêtres de l’application.'));
  });
}
async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(stores, mode, { durability: 'strict' });
    let out; const r = fn(t);
    if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
export const all = s => tx([s], 'readonly', t => t.objectStore(s).getAll());
export const get = (s, id) => tx([s], 'readonly', t => t.objectStore(s).get(id));
export const put = (s, v) => tx([s], 'readwrite', t => { t.objectStore(s).put(v); });
export const del = (s, id) => tx([s], 'readwrite', t => { t.objectStore(s).delete(id); });
/** Écrit plusieurs magasins en une seule transaction (tout ou rien). */
export const bulk = (data, { clear = false } = {}) => tx(Object.keys(data), 'readwrite', t => {
  for (const [s, rows] of Object.entries(data)) { const os = t.objectStore(s); if (clear) os.clear(); rows.forEach(r => os.put(r)); }
});
export const uid = () => crypto.randomUUID();
