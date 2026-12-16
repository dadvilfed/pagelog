/* Barcode scanner: native BarcodeDetector (Chrome on Android) with a ZXing fallback.
   Single mode → exact-edition lookup. Shelf-scan mode → scan many, review, add all. */
import { S, commit, addBook, findByIsbn, finishBook, startReading } from './store.js';
import { lookupIsbn } from './api.js';
import { isValid13, parseIsbn, fmtIsbn } from './isbn.js';
import { esc, icon, cover, openSheet, setSheet, closeSheet, toast, seg, promptSheet, fmtNum } from './ui.js';
import { nav } from './actions.js';

const el = () => document.getElementById('scanner');
let stream = null, track = null, timer = null, detector = null, zx = null, canvas = null;
let isOpen = false, batch = false, items = [], lastCode = '', lastAt = 0, busy = false, torchOn = false;
let pushed = false, popResolve = null, audio = null;

export function scannerPop() {
  if (!pushed) return false;
  pushed = false;
  if (popResolve) { const r = popResolve; popResolve = null; r(); return true; }
  if (isOpen) teardown();
  return true;
}

export async function openScanner({ batch: b = false } = {}) {
  batch = b; items = []; isOpen = true; torchOn = false;
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
  const s = el();
  s.innerHTML = `<video playsinline muted autoplay></video>
    <div class="mask"><div class="vf"><div class="ln"></div></div></div>
    <div class="top"><button class="iconbtn" data-s="close" aria-label="Close">${icon('x')}</button>
      <div class="mode"><button data-s="single">Single</button><button data-s="batch">Shelf scan</button></div>
      <button class="iconbtn hide" data-s="torch" aria-label="Torch">${icon('zap')}</button></div>
    <div class="hint" id="shint">Line up the barcode on the back cover inside the frame</div>
    <div class="bottom"><div class="tray" id="tray"></div>
      <div class="bbtns"><button class="btn" data-s="type">${icon('keyboard')}Type ISBN</button><button class="btn primary hide" data-s="done" id="sdone">Done</button></div></div>`;
  s.classList.add('open'); document.body.classList.add('noscroll');
  history.pushState({ scan: 1 }, ''); pushed = true;
  paintMode();
  s.onclick = e => {
    const b = e.target.closest('[data-s]'); if (!b) return;
    const a = b.dataset.s;
    if (a === 'close') closeScanner();
    if (a === 'single' || a === 'batch') { batch = a === 'batch'; paintMode(); }
    if (a === 'torch') toggleTorch();
    if (a === 'type') typeIsbn();
    if (a === 'done') finishBatch();
  };
  await startCamera();
}

function paintMode() {
  const s = el();
  s.querySelectorAll('.mode button').forEach(b => b.classList.toggle('on', (b.dataset.s === 'batch') === batch));
  s.querySelector('#sdone').classList.toggle('hide', !batch);
  hint(batch ? 'Shelf scan: scan one book after another, then tap Done' : 'Line up the barcode on the back cover inside the frame');
  paintTray();
}
const hint = t => { const h = document.getElementById('shint'); if (h) h.textContent = t; };

async function startCamera() {
  const s = el();
  if (!navigator.mediaDevices?.getUserMedia) return camError('This browser can’t open the camera. Make sure the app is opened over https (GitHub Pages is).');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    return camError(e.name === 'NotAllowedError'
      ? 'Camera access is blocked. In Chrome, tap the icon left of the address bar → Permissions → Camera → Allow, then try again.'
      : 'Couldn’t start the camera (' + esc(e.message || e.name) + ').');
  }
  if (!isOpen) { stopStream(); return; }
  const v = s.querySelector('video');
  v.srcObject = stream;
  try { await v.play(); } catch {}
  track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  if (caps.torch) s.querySelector('[data-s="torch"]').classList.remove('hide');
  if (caps.focusMode && caps.focusMode.includes('continuous')) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  detector = null;
  if ('BarcodeDetector' in window) {
    try { const f = await window.BarcodeDetector.getSupportedFormats(); if (f.includes('ean_13')) detector = new window.BarcodeDetector({ formats: ['ean_13'] }); } catch {}
  }
  if (!detector) {
    try { await loadZXing(); } catch { return camError('The barcode reader failed to load. You can still type the ISBN.'); }
  }
  schedule(250);
}
function camError(msg) {
  const s = el(); if (!s.classList.contains('open')) return;
  s.querySelector('.mask')?.remove();
  const box = document.createElement('div'); box.className = 'err';
  box.innerHTML = `${icon('camera')}<div class="serif" style="font-size:20px">Camera unavailable</div><div class="small" style="color:rgba(255,255,255,.7)">${msg}</div>
    <div class="btns"><button class="btn primary" data-s="type">${icon('keyboard')}Type ISBN</button><button class="btn" data-s="close">Close</button></div>`;
  s.appendChild(box);
}
function loadZXing() {
  if (window.ZXing) return Promise.resolve(setupZX());
  return new Promise((res, rej) => {
    const sc = document.createElement('script'); sc.src = 'vendor/zxing.min.js';
    sc.onload = () => res(setupZX()); sc.onerror = rej; document.head.appendChild(sc);
  });
}
function setupZX() {
  const Z = window.ZXing;
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  zx = { reader: new Z.MultiFormatReader(), hints, Z };
  canvas = canvas || document.createElement('canvas');
}
function zxDecode(v) {
  const vw = v.videoWidth, vh = v.videoHeight; if (!vw) return null;
  // crop to roughly the viewfinder band, scale to ~900px wide
  const cw = vw * 0.86, ch = vh * 0.42, sx = (vw - cw) / 2, sy = (vh - ch) / 2;
  const scale = Math.min(1, 900 / cw);
  canvas.width = Math.round(cw * scale); canvas.height = Math.round(ch * scale);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(v, sx, sy, cw, ch, 0, 0, canvas.width, canvas.height);
  try {
    const { Z, reader, hints } = zx;
    const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
    return reader.decode(bmp, hints).getText();
  } catch { return null; }
}
function schedule(ms = 110) { clearTimeout(timer); if (isOpen) timer = setTimeout(tick, ms); }
async function tick() {
  if (!isOpen || busy) return schedule();
  const v = el().querySelector('video');
  if (!v || v.readyState < 2) return schedule(200);
  busy = true;
  try {
    let code = null;
    if (detector) { const r = await detector.detect(v); code = r.map(x => x.rawValue).find(Boolean) || null; }
    else if (zx) code = zxDecode(v);
    if (code) onCode(code);
  } catch {}
  busy = false;
  schedule(detector ? 110 : 160);
}

function feedback(ok = true) {
  if (navigator.vibrate) navigator.vibrate(ok ? 45 : [20, 40, 20]);
  try {
    if (audio && ok) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 1320; g.gain.setValueAtTime(0.0001, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.18, audio.currentTime + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.09);
      o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.1);
    }
  } catch {}
  const vf = el().querySelector('.vf'); if (vf) { vf.classList.add('hit'); setTimeout(() => vf.classList.remove('hit'), 450); }
}

let lastBad = 0;
async function onCode(raw) {
  const c = String(raw).replace(/\D/g, '');
  if (!/^97[89]\d{10}$/.test(c) || !isValid13(c)) {
    if (Date.now() - lastBad > 2500) { lastBad = Date.now(); hint('That barcode isn’t a book ISBN — look for the one starting 978 or 979'); }
    return;
  }
  if (!batch) {
    feedback();
    await closeScanner();
    const { searchIsbn } = await import('./views/add.js');
    searchIsbn(c);
    return;
  }
  if (items.find(i => i.isbn === c) || (c === lastCode && Date.now() - lastAt < 2500)) return;
  lastCode = c; lastAt = Date.now();
  feedback();
  addItem(c);
}
function addItem(c) {
  const it = { isbn: c, state: 'loading', ed: null, inLib: !!findByIsbn(c) };
  items.unshift(it);
  paintTray();
  hint(`${items.length} scanned — keep going, or tap Done`);
  lookupIsbn(c).then(r => { it.ed = r.exact; it.state = r.exact ? 'ok' : 'missing'; paintTray(); })
    .catch(() => { it.state = 'missing'; paintTray(); });
}
function paintTray() {
  const t = document.getElementById('tray'); if (!t) return;
  t.innerHTML = batch ? items.map(i => `<div class="ti">${i.ed ? cover(i.ed, { size: 'S' }) : `<div class="cover" style="width:28px"></div>`}
    <div class="grow" style="min-width:0"><b class="clamp2">${i.state === 'loading' ? 'Looking up…' : i.ed ? esc(i.ed.title) : 'Not found'}</b>
    <span>${i.inLib ? 'In library' : fmtIsbn(i.isbn)}</span></div></div>`).join('') : '';
  const d = document.getElementById('sdone'); if (d) d.textContent = items.length ? `Done · ${items.length}` : 'Done';
}

async function typeIsbn() {
  const wasBatch = batch;
  const v = await promptOver();
  if (!v) return;
  const p = parseIsbn(v);
  if (!p) { toast('That doesn’t look like an ISBN'); return; }
  if (wasBatch) { if (!items.find(i => i.isbn === p.isbn13)) addItem(p.isbn13); }
  else { await closeScanner(); const { searchIsbn } = await import('./views/add.js'); searchIsbn(p.isbn13); }
}
/* A tiny inline prompt that sits over the camera (the sheet layer is below the scanner). */
function promptOver() {
  return new Promise(res => {
    const s = el();
    const box = document.createElement('div');
    box.className = 'err'; box.style.background = 'rgba(14,14,18,.94)';
    box.innerHTML = `<div class="serif" style="font-size:21px">Type the ISBN</div><div class="small" style="color:rgba(255,255,255,.6)">10 or 13 digits, usually above the barcode</div>
      <input class="input" id="ti" inputmode="numeric" placeholder="978…" style="max-width:320px;text-align:center;font-size:20px;letter-spacing:1px">
      <div class="btns"><button class="btn" data-t="no">Cancel</button><button class="btn primary" data-t="yes">Look up</button></div>`;
    s.appendChild(box);
    const inp = box.querySelector('#ti'); setTimeout(() => inp.focus(), 50);
    const done = v => { box.remove(); res(v); };
    box.onclick = e => { e.stopPropagation(); const t = e.target.closest('[data-t]'); if (t) done(t.dataset.t === 'yes' ? inp.value : null); };
    inp.onkeydown = e => { if (e.key === 'Enter') done(inp.value); };
  });
}

async function toggleTorch() {
  if (!track) return;
  torchOn = !torchOn;
  try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); } catch { torchOn = false; }
  const b = el().querySelector('[data-s="torch"]');
  b.classList.toggle('on', torchOn); b.innerHTML = icon(torchOn ? 'zapoff' : 'zap');
}

function stopStream() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; track = null; }
function teardown() {
  isOpen = false; clearTimeout(timer); stopStream();
  const s = el(); s.classList.remove('open'); s.innerHTML = ''; s.onclick = null;
  document.body.classList.remove('noscroll');
}
/** Close and wait for history to settle. */
export function closeScanner() {
  if (!isOpen) return Promise.resolve();
  teardown();
  if (!pushed) return Promise.resolve();
  return new Promise(r => { popResolve = r; history.back(); setTimeout(() => { if (popResolve) { popResolve(); popResolve = null; } }, 400); });
}
document.addEventListener('visibilitychange', () => { if (document.hidden && isOpen) closeScanner(); });

/* ---------- batch review ---------- */
async function finishBatch() {
  const list = items.slice().reverse();
  await closeScanner();
  if (!list.length) return;
  batchSheet(list);
}

function batchSheet(list) {
  let mode = 'pre', year = '', listId = '';
  const sel = new Set(list.filter(i => i.ed && !i.inLib).map(i => i.isbn));
  const yrs = Array.from({ length: 70 }, (_, i) => new Date().getFullYear() - i);
  const draw = () => {
    const ok = list.filter(i => i.ed), missing = list.filter(i => !i.ed);
    const lists = Object.values(S.lists);
    setSheet(`<h2>Shelf scan</h2><div class="sheet-sub">${fmtNum(list.length)} scanned · ${fmtNum(sel.size)} selected</div>
      <div class="mt12">${ok.map(i => `<div class="checkrow" data-i="${i.isbn}" style="${i.inLib ? 'opacity:.5' : ''}">
        <div class="cb ${sel.has(i.isbn) ? 'on' : ''}">${icon('check')}</div>${cover(i.ed, { size: 'S' })}
        <div class="grow" style="min-width:0"><div class="ellip" style="font-weight:650">${esc(i.ed.title)}</div>
        <div class="tiny faint ellip">${esc(i.ed.authors.join(', '))}${i.ed.publisher ? ' · ' + esc(i.ed.publisher) : ''}${i.ed.year ? ' · ' + i.ed.year : ''}</div>
        ${i.inLib ? '<span class="tg ok">Already in library</span>' : ''}</div></div>`).join('')}</div>
      ${missing.length ? `<div class="note warn mt12">${icon('alert')}<div>Not found in the catalogues — add these manually later:<div class="chips mt8">${missing.map(i => `<button class="chip" data-m="${i.isbn}">${fmtIsbn(i.isbn)}</button>`).join('')}</div></div></div>` : ''}
      <div class="lbl mt16" style="margin-bottom:8px">Add as</div>
      ${seg([['pre', 'Read before Pagelog', 'history', 'finished'], ['tbr', 'To read', 'bookmark', 'tbr']], mode, '', 'b-mode')}
      ${mode === 'pre' ? `<div class="field mt12"><label>Roughly when were these read? (optional)</label><select class="input" id="by"><option value="">I don't remember / varies</option>${yrs.map(y => `<option ${String(y) === year ? 'selected' : ''}>${y}</option>`).join('')}</select></div>` : ''}
      ${lists.length ? `<div class="field ${mode === 'pre' ? '' : 'mt12'}"><label>Also add to list</label><select class="input" id="bl"><option value="">—</option>${lists.map(l => `<option value="${l.id}" ${listId === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>` : ''}
      <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="add" ${sel.size ? '' : 'disabled'}>${icon('plus')}Add ${fmtNum(sel.size)} ${sel.size === 1 ? 'book' : 'books'}</button></div>`);
  };
  openSheet('', { mount: s => {
    s.onclick = async e => {
      const row = e.target.closest('[data-i]');
      if (row) { const it = list.find(i => i.isbn === row.dataset.i); if (it.inLib) return; sel.has(it.isbn) ? sel.delete(it.isbn) : sel.add(it.isbn); draw(); return; }
      const m = e.target.closest('.b-mode button'); if (m) { mode = m.dataset.v; draw(); return; }
      const mi = e.target.closest('[data-m]');
      if (mi) { await closeSheet(); const { manualSheet } = await import('./views/add.js'); manualSheet(mi.dataset.m); return; }
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'cancel') closeSheet();
      if (x === 'add') {
        let n = 0;
        for (const it of list) {
          if (!sel.has(it.isbn) || !it.ed || findByIsbn(it.isbn)) continue;
          const b = addBook(it.ed, { listId: listId || null });
          if (mode === 'pre') finishBook(b, { pre: true, year: year || null });
          n++;
        }
        commit(); await closeSheet();
        toast(`Added ${n} ${n === 1 ? 'book' : 'books'}`);
        nav.go('#/library');
      }
    };
    s.onchange = e => { if (e.target.id === 'by') year = e.target.value; if (e.target.id === 'bl') listId = e.target.value; };
  } });
  draw();
}
