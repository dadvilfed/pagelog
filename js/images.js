/* Cover photos taken with the camera live in IndexedDB (localStorage is too small for images).
   A book's `cover` is then "idb:<id>"; covers are loaded into object URLs once at start-up. */
const DB = 'pagelog-img', STORE = 'covers';
let dbp = null;
const urls = new Map();

function db() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function run(mode, fn) {
  return db().then(d => new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => res(req && 'result' in req ? req.result : undefined);
    t.onerror = () => rej(t.error);
  }));
}

export const isLocalCover = u => typeof u === 'string' && u.startsWith('idb:');
export const localCoverUrl = id => urls.get(id) || '';

export async function saveCover(blob) {
  const id = 'idb:' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  await run('readwrite', s => s.put(blob, id));
  urls.set(id, URL.createObjectURL(blob));
  return id;
}

export async function preloadCovers() {
  try {
    const [keys, vals] = await Promise.all([run('readonly', s => s.getAllKeys()), run('readonly', s => s.getAll())]);
    keys.forEach((k, i) => { if (!urls.has(k)) urls.set(k, URL.createObjectURL(vals[i])); });
  } catch (e) { console.warn('covers unavailable', e); }
}

/** Remove photos no book uses any more. */
export async function gcCovers(usedIds) {
  try {
    const keys = await run('readonly', s => s.getAllKeys());
    const dead = keys.filter(k => !usedIds.has(k));
    if (dead.length) await run('readwrite', s => { let last; for (const k of dead) last = s.delete(k); return last; });
    dead.forEach(k => { URL.revokeObjectURL(urls.get(k)); urls.delete(k); });
  } catch {}
}

const blobToDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
export async function exportCovers() {
  try {
    const [keys, vals] = await Promise.all([run('readonly', s => s.getAllKeys()), run('readonly', s => s.getAll())]);
    const out = {};
    for (let i = 0; i < keys.length; i++) out[keys[i]] = await blobToDataUrl(vals[i]);
    return out;
  } catch { return {}; }
}
export async function importCovers(map) {
  for (const [id, dataUrl] of Object.entries(map || {})) {
    if (!isLocalCover(id) || typeof dataUrl !== 'string') continue;
    const blob = await (await fetch(dataUrl)).blob();
    await run('readwrite', s => s.put(blob, id));
    urls.set(id, URL.createObjectURL(blob));
  }
}

/** Shrink a camera photo to a cover-sized JPEG (long edge 900px). */
export async function photoToCoverBlob(file) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  bmp.close && bmp.close();
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
}

/** Opens the camera (or gallery) and resolves with a saved cover id, or null. */
export function pickCoverPhoto() {
  return new Promise(res => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment');
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return res(null);
      try { res(await saveCover(await photoToCoverBlob(f))); } catch (e) { console.error(e); res(null); }
    };
    inp.click();
  });
}
