/* Settings: goal, search language, Google Books key, categories, backup/restore, install. */
import { S, commit, replaceState, resetAll, allBooks, isRead, doneReads, lastFinishedKey, listsOf, allCategories, universeOfBook, addCategory, renameCategory, deleteCategory, PRESET_CATS } from '../store.js';
import { esc, icon, toast, confirmSheet, promptSheet, openSheet, closeSheet, fmtNum, langName } from '../ui.js';
import { testGBKey, resetKeyState, gbState, testLookup, roUsable, olderThan, LATEST_WORKER } from '../api.js';
import { exportCovers, importCovers } from '../images.js';
const WORKER_CODE = 'https://github.com/dadvilfed/pagelog/blob/main/worker/pagelog-lookup.js';
let lookTest = null;
import { explainGB } from './add.js';
import { actions } from '../actions.js';

export const VERSION = '1.4.0';
let keyTest = null;   // { ok, html } shown under the key field
let persisted = null;
if (navigator.storage?.persisted) navigator.storage.persisted().then(v => { persisted = v; });

function lookTestHtml() {
  if (!lookTest) return '';
  if (lookTest === 'loading') return `<div class="loadrow" style="padding:8px"><div class="spinner"></div>Asking your lookup service for a test book…</div>`;
  const upd = lookTest.ok && olderThan(lookTest.version, LATEST_WORKER)
    ? `<div class="note warn mb8">${icon('alert')}<span><b>Update available for your lookup service</b> (yours: ${esc(lookTest.version)}, latest: ${LATEST_WORKER}). In Cloudflare open the worker → <b>Edit code</b>, replace everything with the latest <a href="${WORKER_CODE}" target="_blank" rel="noopener">pagelog-lookup.js</a> and press <b>Deploy</b>.</span></div>` : '';
  if (lookTest.ok) return upd + `<div class="note" style="border-color:rgba(114,199,156,.45)">${icon(lookTest.found ? 'check' : 'info')}<span>${lookTest.found ? `<b>It works.</b> Found <i>${esc(lookTest.title)}</i> via ${esc(lookTest.sites)}.` : `<b>The service answers</b>, but no bookshop page confirmed the test book. Open <a href="${esc(lookTest.debug)}" target="_blank" rel="noopener"><b>the diagnostics page</b></a> to see what each shop returned — a screenshot of it is enough for fixing.`}</span></div>`;
  return `<div class="note warn">${icon('alert')}<span><b>No answer from that address.</b> ${esc(lookTest.msg)}. Check the address ends in <code>.workers.dev</code>, and that you pressed Deploy after pasting the code.</span></div>`;
}
function keyTestHtml() {
  const aq = (S.settings.gbKey || '').trim().startsWith('AQ.') && (!keyTest || keyTest === 'loading') ? `<div class="note warn mb8">${icon('alert')}<span>This key starts with <code>AQ.</code>, so it's bound to a service account, and Google Books usually refuses those. Create a <b>standard</b> key (starts with <code>AIza</code>): Credentials → Create credentials → API key, and leave <b>“Authenticate API calls through a service account”</b> unticked.</span></div>` : '';
  return aq + keyTestBody();
}
function keyTestBody() {
  if (!keyTest) {
    const ke = gbState.keyError;
    if (ke && gbState.keyFor === (S.settings.gbKey || '').trim()) return `<div class="note warn mb8">${icon('alert')}<span><b>Your key was refused during the last search.</b> ${explainGB(ke).html}</span></div>`;
    return '';
  }
  if (keyTest === 'loading') return `<div class="loadrow" style="padding:8px">${'<div class="spinner"></div>'}Asking Google…</div>`;
  return keyTest.ok ? `<div class="note" style="border-color:rgba(114,199,156,.45)">${icon('check')}<span><b>The key works.</b> Google Books answered${keyTest.title ? ` (test lookup: <i>${esc(keyTest.title)}</i>)` : ''}. Searches now use your own quota.</span></div>`
    : `<div class="note warn">${icon('alert')}<span><b>Google refused the key.</b> ${keyTest.html}</span></div>`;
}

export function render() {
  const s = S.settings;
  const books = allBooks();
  const cats = allCategories();
  const top = `<div class="pagetitle">Settings</div>`;
  const body = `
    <div class="section-label">Reading</div>
    <div class="card">
      <div class="field"><label>Yearly goal (books)</label><input class="input" type="number" inputmode="numeric" min="0" value="${s.goal || ''}" placeholder="No goal" data-change="setgoal"></div>
      <div class="field" style="margin-bottom:0"><label>Preferred search language</label>
        <select class="input" data-change="setlang">${[['', 'Any language'], ['en', 'English'], ['ro', 'Română'], ['fr', 'Français'], ['de', 'Deutsch'], ['es', 'Español'], ['it', 'Italiano'], ['hu', 'Magyar']].map(([c, n]) => `<option value="${c}" ${s.lang === c ? 'selected' : ''}>${n}</option>`).join('')}
        ${s.lang && !['', 'en', 'ro', 'fr', 'de', 'es', 'it', 'hu'].includes(s.lang) ? `<option selected value="${esc(s.lang)}">${esc(langName(s.lang))}</option>` : ''}</select></div>
    </div>

    <div class="section-label">Book data</div>
    <div class="card">
      <div class="small muted">Pagelog looks books up in <b>Google Books</b> and <b>Open Library</b> at the same time and merges them by ISBN. Both work without an account. Google's keyless quota is shared by everyone, though, so it sometimes runs out — a free personal key avoids that.</div>
      <div class="field mt12" style="margin-bottom:8px"><label>Google Books API key (optional)</label>
        <div class="row"><input class="input grow" id="gbkey" type="text" autocomplete="off" spellcheck="false" value="${esc(s.gbKey)}" placeholder="AIza…" data-change="setkey">
        <button class="btn" data-a="testkey" ${s.gbKey ? '' : 'disabled'} id="tkbtn">${icon('check')}Test</button></div></div>
      <div id="keytest">${keyTestHtml()}</div>
      <details class="small muted"><summary style="cursor:pointer;color:var(--accent2);font-weight:650">How to get a free key (2 minutes)</summary>
        <ol style="padding-left:18px;line-height:1.6;margin:8px 0 0">
          <li>Open <b>console.cloud.google.com</b> and sign in with any Google account.</li>
          <li>Create a project (any name), then go to <b>APIs &amp; Services → Library</b>, search <b>Books API</b> and press <b>Enable</b>.</li>
          <li><b>APIs &amp; Services → Credentials → Create credentials → API key</b>. Leave <b>“Authenticate API calls through a service account”</b> <u>unticked</u>, so you get a standard key starting with <code>AIza</code>. Copy it here.</li>
          <li>Optional but smart: edit the key → <b>Website restrictions</b> → add <code>${esc(location.origin)}/*</code>, and under API restrictions pick <b>Books API</b>.</li>
          <li>Paste it above and tap <b>Test</b>.</li>
        </ol></details>
    </div>

    <div class="section-label" id="lookup">Romanian bookshops</div>
    <div class="card">
      <div class="small muted">Many Romanian editions aren't in Google Books or Open Library, but Romanian bookshops and publishers list them with pages, publisher, year, translator and cover. Phones can't read other websites directly, so Pagelog asks a tiny <b>lookup service you own</b> (free on Cloudflare) to read them. It also powers <b>Share → Pagelog</b> from any book page in Chrome.</div>
      <div class="field mt12" style="margin-bottom:8px"><label>Lookup service address</label>
        <div class="row"><input class="input grow" id="lkurl" type="url" inputmode="url" autocomplete="off" spellcheck="false" value="${esc(s.lookupUrl || '')}" placeholder="https://pagelog-lookup.….workers.dev" data-change="setlookup">
        <button class="btn" data-a="testlookup" ${s.lookupUrl ? '' : 'disabled'}>${icon('check')}Test</button></div></div>
      <div id="looktest">${lookTestHtml()}</div>
      <details class="small muted" ${s.lookupUrl ? '' : 'open'}><summary style="cursor:pointer;color:var(--accent2);font-weight:650">Set it up (about 10 minutes, easiest on a computer)</summary>
        <ol style="padding-left:18px;line-height:1.65;margin:8px 0 0">
          <li>Create a free account at <b>dash.cloudflare.com</b> (no card needed).</li>
          <li>Go to <b>Workers &amp; Pages → Create</b>, start from the <b>Hello World</b> worker, name it <code>pagelog-lookup</code> and press <b>Deploy</b>.</li>
          <li>Press <b>Edit code</b>, delete everything in the editor, paste the code from <a href="${WORKER_CODE}" target="_blank" rel="noopener"><b>worker/pagelog-lookup.js</b></a> (use the copy button on that page) and press <b>Deploy</b> again.</li>
          <li>Copy the worker's address (it ends in <code>.workers.dev</code>), paste it above and tap <b>Test</b>.</li>
        </ol>
        <div class="tiny faint mt8">The free plan allows 100,000 lookups a day. Only the ISBN, or the page address you share, is sent to it.</div></details>
    </div>

    <div class="section-label" id="cats">Categories</div>
    <div class="card">
      <div class="chips">${cats.map(c => `<button class="chip" data-a="catedit" data-v="${esc(c)}">${esc(c)}<span class="faint">${fmtNum(books.filter(b => b.cats.includes(c)).length)}</span></button>`).join('')}
        <button class="chip add" data-a="catnew">${icon('plus')}New</button></div>
      <div class="tiny faint mt12">Tap a category to rename or delete it.${cats.length < PRESET_CATS.length ? ' <button class="tg acc" data-a="catpresets">Restore presets</button>' : ''}</div>
    </div>

    <div class="section-label">Your data</div>
    <div class="card">
      <div class="small muted">Everything lives only on this phone, in this browser — no account, no server. Only your search text or ISBN is sent to the book catalogues. Export a backup now and then, and before changing phones.</div>
      <div class="kpis mt12"><div class="kpi"><b>${fmtNum(books.length)}</b><span>Books</span></div><div class="kpi"><b>${fmtNum(books.filter(isRead).length)}</b><span>Read</span></div><div class="kpi"><b>${fmtNum(Object.keys(S.lists).length)}</b><span>Lists</span></div></div>
      <div class="btns mt12"><button class="btn" style="flex:1" data-a="export">${icon('download')}Backup (.json)</button><button class="btn" style="flex:1" data-a="import">${icon('upload')}Restore</button></div>
      <button class="btn block mt8" data-a="csv">${icon('download')}Export spreadsheet (.csv)</button>
      <input type="file" id="impf" accept="application/json,.json" hidden>
      <div class="tiny faint mt12">${persisted === true ? '✓ Storage is marked persistent — Chrome won’t clear it to free space.' : 'Tip: installing Pagelog to your home screen makes Chrome treat its storage as persistent.'}</div>
    </div>

    <div class="section-label">App</div>
    <div class="card">
      ${window.__installPrompt ? `<button class="btn primary block" data-a="install">${icon('download')}Install Pagelog on this phone</button>` :
        `<div class="small muted">${matchMedia('(display-mode: standalone)').matches ? '✓ Running as an installed app.' : 'To install: open the Chrome menu <b>⋮</b> → <b>Add to Home screen</b> (or <b>Install app</b>).'}</div>`}
      <div class="tiny faint mt12">Pagelog ${VERSION} · Book data from Google Books and Open Library · Icons by Lucide · Barcode fallback by ZXing</div>
    </div>
    <button class="btn ghost danger block mt16" data-a="wipe">${icon('trash')}Erase all data</button>`;
  return { top, body };
}

export function mount(root) {
  const f = root.querySelector('#impf');
  if (f) f.onchange = async () => {
    const file = f.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const d = data.pagelog ? data.data : data;
      if (!d || typeof d !== 'object' || !d.books) throw new Error('Not a Pagelog backup');
      const n = Object.keys(d.books).length;
      if (!(await confirmSheet({ title: 'Restore this backup?', text: `It contains ${fmtNum(n)} books. Everything currently in Pagelog on this phone will be replaced.`, ok: 'Replace & restore', danger: true }))) return;
      if (data.covers) await importCovers(data.covers);
      replaceState(d); toast(`Restored ${fmtNum(n)} books`);
    } catch (e) { toast('That file isn’t a Pagelog backup'); }
    f.value = '';
  };
  const anchor = (location.hash.match(/#(cats|lookup)$/) || [])[1];
  if (anchor) setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ block: 'start' }), 60);
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
const stamp = () => new Date().toISOString().slice(0, 10);
const csvCell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

actions({
  setgoal: (d, el) => { S.settings.goal = Math.max(0, Math.round(+el.value || 0)); commit(); toast(S.settings.goal ? `Goal: ${S.settings.goal} books a year` : 'Goal removed'); },
  setlang: (d, el) => { S.settings.lang = el.value; commit(); },
  setlookup: (d, el) => {
    let v = el.value.trim(); if (v && !/^https?:\/\//.test(v)) v = 'https://' + v;
    S.settings.lookupUrl = v.replace(/\/+$/, ''); lookTest = null; commit(); toast(v ? 'Lookup service saved' : 'Lookup service removed');
  },
  testlookup: async () => {
    const inp = document.getElementById('lkurl'); let v = (inp?.value || S.settings.lookupUrl || '').trim();
    if (!v) return; if (!/^https?:\/\//.test(v)) v = 'https://' + v;
    S.settings.lookupUrl = v.replace(/\/+$/, '');
    lookTest = 'loading'; document.getElementById('looktest').innerHTML = lookTestHtml();
    try {
      const r = await testLookup(v);
      const good = !!r.found && roUsable(r.record, '9786064029348');
      lookTest = { ok: true, found: good, version: r.version || '1.0.0', title: r.record?.title || '', sites: (r.sources || []).map(s => s.site).join(', '), debug: S.settings.lookupUrl + '/debug?isbn=9786064029348' };
    } catch (e) { lookTest = { ok: false, msg: e.status === 403 ? 'The service refused this app (check ALLOWED_ORIGINS in the code)' : e.message }; }
    commit();
  },
  setkey: (d, el) => { S.settings.gbKey = el.value.trim(); keyTest = null; resetKeyState(); commit(); toast(S.settings.gbKey ? 'API key saved' : 'API key removed'); },
  testkey: async () => {
    const inp = document.getElementById('gbkey');
    const key = (inp?.value || S.settings.gbKey || '').trim();
    if (!key) return;
    if (key !== S.settings.gbKey) { S.settings.gbKey = key; resetKeyState(); }
    keyTest = 'loading'; document.getElementById('keytest').innerHTML = keyTestHtml();
    const r = await testGBKey(key);
    keyTest = r.ok ? { ok: true, title: r.title } : { ok: false, html: explainGB(r.error).html };
    commit();
  },
  export: async () => { const covers = await exportCovers(); download(`pagelog-backup-${stamp()}.json`, JSON.stringify({ pagelog: 1, exported: new Date().toISOString(), data: S, covers }), 'application/json'); toast('Backup downloaded'); },
  import: () => document.getElementById('impf').click(),
  csv: () => {
    const head = ['Title', 'Subtitle', 'Authors', 'Translator', 'ISBN-13', 'Publisher', 'Published', 'Pages', 'Format', 'Language', 'Status', 'Current page', 'Rating', 'Times read', 'Read before Pagelog', 'Last finished', 'Categories', 'Series', 'Series #', 'Universe', 'Lists', 'Added'];
    const rows = allBooks().map(b => [b.title, b.subtitle, b.authors.join('; '), b.translator || '', b.isbn13, b.publisher, b.published, b.pages, b.format, b.language, b.status, b.page, b.rating || '',
      doneReads(b).length, b.reads.some(r => r.pre) ? 'yes' : '', lastFinishedKey(b).replace(/^0000.*/, ''), b.cats.join('; '), b.series ? S.series[b.series.id]?.name : '', b.series?.n ?? '', universeOfBook(b)?.name || '',
      listsOf(b.id).map(l => l.name).join('; '), b.added.slice(0, 10)]);
    download(`pagelog-${stamp()}.csv`, '﻿' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n'), 'text/csv');
  },
  install: async () => { const p = window.__installPrompt; if (!p) return; p.prompt(); await p.userChoice; window.__installPrompt = null; commit(); },
  catnew: async () => { const n = await promptSheet({ title: 'New category', placeholder: 'e.g. Romanian literature', ok: 'Add' }); if (n && n.trim()) { addCategory(n); commit(); } },
  catpresets: () => { for (const c of PRESET_CATS) addCategory(c); commit(); },
  catedit: d => {
    openSheet(`<h2>${esc(d.v)}</h2><div class="menu mt12"><button data-m="ren">${icon('edit')}Rename</button><button data-m="del" class="danger">${icon('trash')}Delete</button></div>`,
      { mount: el => el.onclick = async e => {
        const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
        await closeSheet();
        if (m === 'ren') { const v = await promptSheet({ title: 'Rename category', value: d.v }); if (v && v.trim()) { renameCategory(d.v, v); commit(); } }
        if (m === 'del' && await confirmSheet({ title: `Delete “${esc(d.v)}”?`, text: 'It is removed from every book. Books are not deleted.', ok: 'Delete', danger: true })) { deleteCategory(d.v); commit(); }
      } });
  },
  wipe: async () => {
    if (!(await confirmSheet({ title: 'Erase everything?', text: 'All books, reads, lists, series, universes and settings on this phone will be deleted. Export a backup first if you might want them back.', ok: 'Erase all', danger: true }))) return;
    const v = await promptSheet({ title: 'Type ERASE to confirm', placeholder: 'ERASE', ok: 'Erase' });
    if ((v || '').trim().toUpperCase() !== 'ERASE') return toast('Nothing was erased');
    resetAll(); toast('All data erased');
  }
});
