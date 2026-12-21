/* Pagelog — app shell: router, nav, event delegation, boot. */
import { S, onChange, commit, getBook } from './store.js';
import { esc, icon, initSheets, handlePop, bindStars, fmtRating, fixDesc } from './ui.js';
import { ACTIONS, nav } from './actions.js';
import { scannerPop, openScanner } from './scanner.js';
import { preloadCovers, gcCovers, isLocalCover } from './images.js';
import * as Home from './views/home.js';
import * as Library from './views/library.js';
import * as Coll from './views/collection.js';
import * as Book from './views/book.js';
import * as Add from './views/add.js';
import * as Editions from './views/editions.js';
import * as Stats from './views/stats.js';
import * as Settings from './views/settings.js';

const routes = { home: Home, library: Library, list: Coll, series: Coll, universe: Coll, cat: Coll, book: Book, add: Add, editions: Editions, stats: Stats, settings: Settings };
const navOf = { home: 'home', library: 'library', list: 'library', series: 'library', universe: 'library', cat: 'library', book: 'library', add: 'add', editions: 'add', stats: 'stats', settings: 'settings' };
const NAV = { home: ['Home', 'home'], library: ['Library', 'library'], add: ['Add', 'plus'], stats: ['Stats', 'stats'], settings: ['Settings', 'settings'] };

function parse() {
  const h = location.hash.replace(/^#\/?/, '').split('#')[0];
  const [path, qs] = h.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] && routes[parts[0]] ? parts[0] : 'home', params: parts.slice(1), query: Object.fromEntries(new URLSearchParams(qs || '')) };
}

window.__navDepth = 0;
const topbar = document.getElementById('topbar');
const view = document.getElementById('view');

function render(keep = false) {
  const cur = parse();
  const V = routes[cur.name];
  const y = window.scrollY;
  let out;
  try { out = V.render(cur); }
  catch (e) { console.error(e); out = { top: '', body: `<div class="empty mt24"><div class="serif">Something went wrong</div><div class="small">${esc(e.message)}</div></div>` }; }
  topbar.innerHTML = out.top || '';
  topbar.style.display = out.top ? '' : 'none';
  if (!keep) { view.classList.remove('anim'); void view.offsetWidth; view.classList.add('anim'); }
  view.innerHTML = out.body;
  try { V.mount && V.mount(view, cur); } catch (e) { console.error(e); }
  bindStars(view, (v, el) => ACTIONS[el.dataset.act]?.({ id: el.dataset.id, v }, el));
  fixDesc(view);
  document.querySelectorAll('#nav [data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === navOf[cur.name]));
  window.scrollTo(0, keep ? y : 0);
  onScroll();
}

function onScroll() {
  const fb = document.getElementById('fbar');
  if (fb) fb.classList.toggle('solid', window.scrollY > 230);
}

/* ---------- boot ---------- */
document.querySelectorAll('#nav [data-nav]').forEach(b => {
  const [label, ic] = NAV[b.dataset.nav];
  b.innerHTML = b.classList.contains('fab') ? `<span>${icon(ic)}</span>` : `${icon(ic)}<span>${label}</span>`;
  b.setAttribute('aria-label', label);
});
initSheets();

document.addEventListener('click', e => {
  const n = e.target.closest('#nav [data-nav]');
  if (n) { nav.go('#/' + n.dataset.nav); return; }
  const a = e.target.closest('[data-a]');
  if (a && a.dataset.a && ACTIONS[a.dataset.a]) { e.preventDefault(); ACTIONS[a.dataset.a]({ ...a.dataset }, a, e); }
});
document.addEventListener('change', e => { const a = e.target.closest('[data-change]'); if (a && ACTIONS[a.dataset.change]) ACTIONS[a.dataset.change]({ ...a.dataset }, a, e); });
document.addEventListener('starpreview', e => { const rv = document.getElementById('rv-' + e.target.dataset.id); if (rv) rv.textContent = fmtRating(e.detail); });
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('hashchange', () => { window.__navDepth++; render(false); });
window.addEventListener('popstate', () => { if (scannerPop()) return; handlePop(); });
window.addEventListener('pl:rerender', () => render(true));
window.addEventListener('pl:render', () => render(true));
onChange(() => render(true));

// long-press the + button to jump straight into the scanner
let lp;
const fab = document.querySelector('#nav .fab');
fab.addEventListener('pointerdown', () => { lp = setTimeout(() => { lp = 'fired'; if (navigator.vibrate) navigator.vibrate(20); openScanner({ batch: false }); }, 450); });
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => fab.addEventListener(ev, () => { if (lp !== 'fired') clearTimeout(lp); }));
fab.addEventListener('click', e => { if (lp === 'fired') { e.stopImmediatePropagation(); e.preventDefault(); lp = null; } }, true);

window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); window.__installPrompt = e; });
if (navigator.storage?.persist) navigator.storage.persisted().then(p => { if (!p) navigator.storage.persist().catch(() => {}); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// Android "Share → Pagelog" from a book page arrives as ./?title=…&text=…&url=…
(function handleShare() {
  const q = new URLSearchParams(location.search);
  if (!q.has('url') && !q.has('text') && !q.has('title')) return;
  const found = [q.get('url'), q.get('text'), q.get('title')].map(v => (v || '').match(/https?:\/\/\S+/)).find(Boolean);
  history.replaceState(null, '', location.pathname + (found ? '#/add?import=' + encodeURIComponent(found[0]) : '#/add'));
})();

preloadCovers().finally(() => {
  render(false);
  const used = new Set(Object.values(S.books).flatMap(b => [b.cover, ...(b.covers || [])]).filter(isLocalCover));
  setTimeout(() => gcCovers(used), 3000);
});
