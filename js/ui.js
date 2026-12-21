/* Shared UI helpers: escaping, icons, covers, stars, sheets, toasts, formatting. */
import { ICONS } from './icons.js';
import { coverAt, langName } from './api.js';
import { isLocalCover, localCoverUrl } from './images.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const icon = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;

/* ---------- formatting ---------- */
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS = MON;
export const fmtDate = s => { if (!s) return ''; const [y, m, d] = s.split('-').map(Number); return `${d} ${MON[m - 1]} ${y}`; };
export const fmtShort = s => { if (!s) return ''; const [, m, d] = s.split('-').map(Number); return `${d} ${MON[m - 1]}`; };
export const fmtNum = n => Math.round(n || 0).toLocaleString('en-US');
export const plural = (n, w, pl) => `${fmtNum(n)} ${n === 1 ? w : (pl || w + 's')}`;
export const fmtDays = n => n === 1 ? '1 day' : `${fmtNum(n)} days`;
export const fmtRating = r => r ? (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)) : '–';
export const STATUS = { tbr: 'To read', reading: 'Reading', finished: 'Finished' };
export const STATUS_ICON = { tbr: 'bookmark', reading: 'book', finished: 'bookcheck' };
export { langName };

/* ---------- covers ---------- */
function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export function genBg(title) {
  const h = hash(title || '?');
  const hue = h % 360, hue2 = (hue + 25 + (h >> 9) % 40) % 360;
  return `linear-gradient(155deg,hsl(${hue} 42% 34%),hsl(${hue2} 48% 17%))`;
}
export const coverSrc = (b, size = 'M') => isLocalCover(b.cover) ? localCoverUrl(b.cover) : coverAt(b.cover, size);
/** Book or edition cover with a generated fallback that shows through when there is no image or it fails. */
export function cover(b, { size = 'M', cls = '', style = '' } = {}) {
  const title = b.title || 'Untitled';
  const au = (b.authors || [])[0] || '';
  const url = coverSrc(b, size);
  return `<div class="cover ${cls}" style="${style}"><div class="gen" style="background:${genBg(title)}"><div class="gt">${esc(title)}</div><div class="ga">${esc(au)}</div></div>${url ? `<img src="${esc(url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" onerror="this.remove()" style="position:relative;z-index:1">` : ''}</div>`;
}

/* ---------- stars ---------- */
const STAR = ICONS.star;
export function stars(v, { ro = false, id = '', act = 'rate', size } = {}) {
  let h = '';
  for (let i = 1; i <= 5; i++) {
    const f = Math.max(0, Math.min(1, (v || 0) - (i - 1))) * 100;
    h += `<span class="st" style="--f:${f}%"><svg class="bg" viewBox="0 0 24 24" stroke="currentColor" stroke-linejoin="round">${STAR}</svg><svg class="fg" viewBox="0 0 24 24" stroke="currentColor" stroke-linejoin="round">${STAR}</svg></span>`;
  }
  return `<div class="stars ${ro ? 'ro' : ''}" ${ro ? '' : `data-stars data-id="${esc(id)}" data-act="${act}" data-v="${v || 0}"`} ${size ? `style="--ss:${size}px"` : ''}>${h}</div>`;
}
/** Half-star rating by tap or drag. Calls onSet(value) on release; tapping the current value clears it. */
export function bindStars(root, onSet) {
  root.querySelectorAll('[data-stars]').forEach(el => {
    let val = +el.dataset.v || 0, start = val, active = false;
    const paint = v => el.querySelectorAll('.st').forEach((s, i) => s.style.setProperty('--f', Math.max(0, Math.min(1, v - i)) * 100 + '%'));
    const at = x => { const r = el.getBoundingClientRect(); const v = Math.ceil(((x - r.left) / r.width) * 10) / 2; return Math.max(0.5, Math.min(5, v)); };
    el.addEventListener('pointerdown', e => { active = true; start = +el.dataset.v || 0; el.setPointerCapture(e.pointerId); val = at(e.clientX); paint(val); el.dispatchEvent(new CustomEvent('starpreview', { detail: val, bubbles: true })); });
    el.addEventListener('pointermove', e => { if (!active) return; val = at(e.clientX); paint(val); el.dispatchEvent(new CustomEvent('starpreview', { detail: val, bubbles: true })); });
    const end = () => {
      if (!active) return; active = false;
      if (val === start) val = 0;
      paint(val); el.dataset.v = val;
      if (navigator.vibrate) navigator.vibrate(12);
      onSet(val, el);
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  });
}

/* ---------- toast ---------- */
let toastT;
export function toast(msg, { undo, action, ms = 2600 } = {}) {
  const t = document.getElementById('toast');
  const act = undo ? { label: 'Undo', fn: undo } : action;
  t.innerHTML = `<span class="tx">${esc(msg)}</span>${act ? `<button>${esc(act.label)}</button>` : ''}`;
  if (act) t.querySelector('button').onclick = () => { t.classList.remove('show'); act.fn(); };
  t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), act ? Math.max(ms, 4500) : ms);
}

/* ---------- sheets (bottom drawers) — Android back button closes them ---------- */
const wrap = () => document.getElementById('sheetwrap');
const sheetEl = () => document.getElementById('sheet');
let sheetState = null;           // { onClose, refresh }
let pushed = false, popResolve = null;
export const sheetOpen = () => !!sheetState;

export function openSheet(html, opts = {}) {
  const se = sheetEl();
  se.onclick = se.oninput = se.onchange = se.onkeydown = null;
  se.innerHTML = html;
  sheetEl().scrollTop = 0;
  const wasOpen = !!sheetState;
  sheetState = { onClose: opts.onClose, refresh: opts.refresh, mount: opts.mount };
  wrap().classList.add('open');
  document.body.classList.add('noscroll');
  if (!wasOpen && !pushed) { history.pushState({ sheet: 1 }, ''); pushed = true; }
  opts.mount && opts.mount(sheetEl());
  return sheetEl();
}
export function setSheet(html) { if (!sheetState) return; sheetEl().innerHTML = html; sheetState.mount && sheetState.mount(sheetEl()); }
export function refreshSheet() { if (sheetState?.refresh) sheetState.refresh(); }
function hideSheet() {
  const st = sheetState; sheetState = null;
  wrap().classList.remove('open'); document.body.classList.remove('noscroll');
  const se = sheetEl(); se.innerHTML = ''; se.onclick = se.oninput = se.onchange = se.onkeydown = null;
  st?.onClose && st.onClose();
}
/** Close the sheet; resolves once history has settled (so callers can navigate safely). */
export function closeSheet() {
  if (!sheetState) return Promise.resolve();
  hideSheet();
  if (pushed) {
    return new Promise(res => { popResolve = res; history.back(); setTimeout(() => { if (popResolve) { popResolve(); popResolve = null; } }, 400); });
  }
  return Promise.resolve();
}
/** Returns true if the popstate was consumed by a sheet/overlay. */
export function handlePop() {
  if (pushed) {
    pushed = false;
    if (popResolve) { const r = popResolve; popResolve = null; r(); return true; }
    if (sheetState) { hideSheet(); return true; }
    return true;
  }
  return false;
}
export function markPushed() { pushed = true; }

export function initSheets() {
  wrap().addEventListener('click', e => { if (e.target === wrap()) closeSheet(); });
}

/* ---------- common dialogs ---------- */
export function confirmSheet({ title, text = '', ok = 'OK', danger = false, cancel = 'Cancel' }) {
  return new Promise(res => {
    let done = false;
    openSheet(`<h2>${esc(title)}</h2>${text ? `<p class="sheet-sub">${text}</p>` : ''}
      <div class="sheetfoot"><button class="btn" data-x="no">${esc(cancel)}</button><button class="btn ${danger ? 'danger' : 'primary'}" data-x="yes">${esc(ok)}</button></div>`,
      { onClose: () => { if (!done) { done = true; res(false); } },
        mount: el => el.querySelectorAll('[data-x]').forEach(b => b.onclick = async () => { done = true; const v = b.dataset.x === 'yes'; await closeSheet(); res(v); }) });
  });
}
export function promptSheet({ title, label = '', value = '', placeholder = '', ok = 'Save', type = 'text', sub = '' }) {
  return new Promise(res => {
    let done = false;
    openSheet(`<h2>${esc(title)}</h2>${sub ? `<p class="sheet-sub">${sub}</p>` : ''}
      <div class="field mt16">${label ? `<label>${esc(label)}</label>` : ''}<input class="input" id="pv" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off"></div>
      <div class="sheetfoot"><button class="btn" data-x="no">Cancel</button><button class="btn primary" data-x="yes">${esc(ok)}</button></div>`,
      { onClose: () => { if (!done) { done = true; res(null); } },
        mount: el => {
          const inp = el.querySelector('#pv'); setTimeout(() => inp.focus(), 60);
          const finish = async yes => { done = true; const v = inp.value; await closeSheet(); res(yes ? v : null); };
          inp.onkeydown = e => { if (e.key === 'Enter') finish(true); };
          el.querySelectorAll('[data-x]').forEach(b => b.onclick = () => finish(b.dataset.x === 'yes'));
        } });
  });
}

/* ---------- reorder: drag a row by its handle, or nudge it with the arrows ---------- */
/** rows(): [{ title, sub }] in current order; move(from, to) changes the order; remove(i) (optional) takes a row out.
    Each change is passed to onChange (e.g. commit) and the rows are redrawn. */
export function reorderSheet({ title, sub = '', rows, move, remove = null, onChange = () => {}, empty = 'Nothing here.' }) {
  const html = () => {
    const rs = rows();
    return rs.map((r, i) => `<div class="orow" data-i="${i}"><div class="grip" data-grip aria-label="Drag to reorder">${icon('grip')}</div><div class="oi">${i + 1}</div>
      <div class="grow" style="min-width:0"><div class="ellip" style="font-weight:650">${esc(r.title)}</div><div class="tiny faint ellip">${r.sub || ''}</div></div>
      <button class="iconbtn" data-mv="-1" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('up')}</button>
      <button class="iconbtn" data-mv="1" data-i="${i}" ${i === rs.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('down')}</button>
      ${remove ? `<button class="iconbtn" data-rm="${i}" aria-label="Remove">${icon('x')}</button>` : ''}</div>`).join('')
      || `<div class="note">${icon('info')}<span>${empty}</span></div>`;
  };
  const changed = el => { onChange(); el.querySelector('#ro').innerHTML = html(); };
  openSheet(`<h2>${esc(title)}</h2>${sub ? `<div class="sheet-sub">${sub}</div>` : ''}
    <div id="ro" class="mt12 olist">${html()}</div><div class="sheetfoot"><button class="btn primary" data-x="done">Done</button></div>`,
    { mount: el => {
      el.onclick = e => {
        const mv = e.target.closest('[data-mv]'), rm = e.target.closest('[data-rm]');
        if (mv) { const i = +mv.dataset.i; move(i, i + +mv.dataset.mv); changed(el); }
        else if (rm) { remove(+rm.dataset.rm); changed(el); }
        else if (e.target.closest('[data-x="done"]')) closeSheet();
      };
      el.onpointerdown = e => {
        const grip = e.target.closest('[data-grip]'); if (!grip) return;
        e.preventDefault();
        const box = el.querySelector('#ro'), rowsEl = [...box.querySelectorAll('.orow')], row = grip.closest('.orow');
        const from = rowsEl.indexOf(row), tops = rowsEl.map(r => r.offsetTop), hs = rowsEl.map(r => r.offsetHeight);
        const y0 = e.clientY, s0 = el.scrollTop; let y = y0, to = from, raf = 0;
        row.classList.add('drag'); box.classList.add('dragging');
        try { grip.setPointerCapture(e.pointerId); } catch {}
        const place = () => {
          const dy = y - y0 + el.scrollTop - s0, mid = tops[from] + hs[from] / 2 + dy;
          to = from;
          rowsEl.forEach((r, j) => { if (j < from && mid < tops[j] + hs[j] / 2) to = Math.min(to, j); if (j > from && mid > tops[j] + hs[j] / 2) to = Math.max(to, j); });
          rowsEl.forEach((r, j) => {
            if (j === from) r.style.transform = `translateY(${dy}px)`;
            else r.style.transform = to < from && j >= to && j < from ? `translateY(${hs[from]}px)` : to > from && j > from && j <= to ? `translateY(${-hs[from]}px)` : '';
          });
        };
        const tick = () => {   // scroll the sheet while dragging near its top or bottom edge
          const r = el.getBoundingClientRect(), edge = 70;
          const v = y < r.top + edge ? -Math.ceil((r.top + edge - y) / 6) : y > r.bottom - edge ? Math.ceil((y - (r.bottom - edge)) / 6) : 0;
          if (v) { el.scrollTop += v; place(); }
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        const moveH = ev => { y = ev.clientY; place(); };
        const end = () => {
          cancelAnimationFrame(raf);
          grip.removeEventListener('pointermove', moveH); grip.removeEventListener('pointerup', end); grip.removeEventListener('pointercancel', end);
          box.classList.remove('dragging'); rowsEl.forEach(r => { r.style.transform = ''; r.classList.remove('drag'); });
          if (to !== from) { move(from, to); changed(el); }
        };
        grip.addEventListener('pointermove', moveH); grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
      };
    } });
}

/* ---------- misc ---------- */
/** Long descriptions are clamped with a fade; short ones are shown whole. */
export function fixDesc(root) {
  root.querySelectorAll('.desc:not(.open)').forEach(d => { if (d.scrollHeight <= d.clientHeight + 2) d.classList.add('open', 'short'); });
}
export function seg(options, value, act, extra = '') {
  return `<div class="seg ${extra}">${options.map(([v, label, ic, cls]) =>
    `<button class="${v === value ? 'on' : ''} ${cls || ''}" data-a="${act}" data-v="${esc(v)}">${ic ? icon(ic) : ''}${esc(label)}</button>`).join('')}</div>`;
}
export const emptyState = (ic, title, text, btn = '') =>
  `<div class="empty">${icon(ic)}<div class="serif">${esc(title)}</div><div class="small">${text}</div>${btn ? `<div class="mt16">${btn}</div>` : ''}</div>`;
export const CAT_COLORS = ['#F0855B', '#94A8F5', '#72C79C', '#F6C453', '#B8A0F2', '#5EC4D6', '#EC6A8E', '#C9A27E', '#8FD06A', '#E59B4F', '#7D8BE0', '#D27AD8'];
export function catColor(name, all) {
  const i = all ? all.indexOf(name) : -1;
  if (i >= 0) return CAT_COLORS[i % CAT_COLORS.length];
  return CAT_COLORS[hash(name) % CAT_COLORS.length];
}
