/* Add a book: search (title / author / ISBN), scan, exact-edition preview. */
import { S, commit, addBook, findByIsbn, startReading, createList, today } from '../store.js';
import { lookupIsbn, searchText, enrich, langName, gbState, lookupUrl, importPage, fromRO, roUsable, olderThan, LATEST_WORKER } from '../api.js';
import { pickCoverPhoto } from '../images.js';
import { looksLikeIsbn, parseIsbn, fmtIsbn, to10 } from '../isbn.js';
import { esc, icon, cover, openSheet, setSheet, closeSheet, toast, fmtNum, seg, emptyState, fixDesc } from '../ui.js';
import { actions, nav } from '../actions.js';
import { finishSheet } from './sheets.js';
import { openScanner } from '../scanner.js';

const st = { q: '', mode: null, isbn: null, valid: true, res: null, loading: false, token: 0, eds: new Map() };
const LANGS = [['', 'Any language'], ['en', 'English'], ['ro', 'Română']];

/* ---------- edition card ---------- */
export function edLine(e) {
  const bits = [];
  if (e.publisher) bits.push(esc(e.publisher));
  if (e.year) bits.push(e.year);
  return bits.join(' · ');
}
export function edCard(e, { tags = '', act = 'preview', extra = '' } = {}) {
  st.eds.set(e.key, e);
  const inLib = e.isbn13 && findByIsbn(e.isbn13);
  return `<div class="res" data-a="${act}" data-k="${esc(e.key)}">${cover(e, { size: 'M' })}
    <div class="grow">
      <div class="t clamp2">${esc(e.title)}${e.subtitle ? `<span class="muted" style="font-style:italic;font-weight:400">: ${esc(e.subtitle)}</span>` : ''}</div>
      <div class="a ellip">${esc(e.authors.join(', ') || 'Unknown author')}</div>
      <div class="e">
        ${edLine(e) ? `<span>${edLine(e)}</span>` : ''}
        ${e.pages ? `<span>${icon('book')}${fmtNum(e.pages)} p</span>` : ''}
        ${e.format ? `<span>${esc(e.format)}</span>` : ''}
        ${e.language ? `<span>${icon('globe')}${esc(langName(e.language))}</span>` : ''}
      </div>
      <div class="e">${e.isbn13 ? `<span>${icon('barcode')}${fmtIsbn(e.isbn13)}</span>` : '<span class="faint">No ISBN</span>'}</div>
      <div class="tagrow">${inLib ? `<span class="tg ok">In library</span>` : ''}${tags}
        ${e.editionCount > 1 ? `<button class="tg acc" data-a="editions" data-k="${esc(e.key)}">${fmtNum(e.editionCount)} editions ›</button>` : ''}${extra}</div>
    </div></div>`;
}
export const getEd = k => st.eds.get(k);
export const rememberEd = e => st.eds.set(e.key, e);

const srcTags = e => (e.sources || []).map(s => `<span class="tg">${s === 'gb' ? 'Google Books' : s === 'ol' ? 'Open Library'
  : esc((e.roSites || []).length ? (e.roSites.slice(0, 2).join(', ') + (e.roSites.length > 2 ? ` +${e.roSites.length - 2}` : '')) : 'Bookshops')}</span>`).join('');
/** Turn a Google Books refusal into a plain explanation (HTML). */
export function explainGB(e) {
  const r = String(e.reason || '').toUpperCase(), m = e.gmsg || '';
  const site = `<code>${esc(location.origin)}/*</code>`;
  if (e.status === 0) return { kind: 'network', html: `Google Books couldn't be reached (${esc(e.message)}).` };
  if (r.includes('REFERRER') || /referer/i.test(m)) {
    const seen = (m.match(/referer (\S+)/i) || [])[1];
    return { kind: 'referrer', html: `Google refused the key because of its <b>website restriction</b>${seen && seen !== '<empty>' ? ` (it saw <code>${esc(seen)}</code>)` : ''}. In Google Cloud → APIs &amp; Services → Credentials → your key → Website restrictions, add ${site}. Changes can take a few minutes to apply.` };
  }
  if (r.includes('API_KEY_INVALID') || r === 'KEYINVALID' || (e.status === 400 && /key/i.test(m)))
    return { kind: 'invalid', html: `Google says the key isn't valid. Check it was copied completely (it starts with <code>AIza</code>).` };
  if (r.includes('SERVICE_DISABLED') || r === 'ACCESSNOTCONFIGURED' || /has not been used|is disabled/i.test(m))
    return { kind: 'disabled', html: `The <b>Books API</b> isn't enabled in the Google Cloud project that owns this key. Go to APIs &amp; Services → Library → Books API → Enable, then wait a few minutes.` };
  if (/permission denied on the service/i.test(m) || r === 'ACCESS_DENIED' || r.includes('IAM_PERMISSION_DENIED'))
    return { kind: 'bound', html: `${(S.settings.gbKey || '').trim().startsWith('AQ.') ? 'Your key starts with <code>AQ.</code>, which means it is' : 'This usually means the key is'} <b>bound to a service account</b>: Google then checks that account's permissions, and it isn't allowed to use Books. Create a <b>standard</b> key instead: Credentials → Create credentials → API key, and leave <b>“Authenticate API calls through a service account”</b> unticked. A standard key starts with <code>AIza</code>.` };
  if (r.includes('API_KEY_SERVICE_BLOCKED') || /are blocked/i.test(m))
    return { kind: 'apiblocked', html: `The key's <b>API restrictions</b> don't include the Books API. Edit the key and tick Books API (or choose "Don't restrict key").` };
  if (e.status === 429 || /RATE|QUOTA|LIMIT/.test(r) || /quota/i.test(m))
    return { kind: 'quota', html: `Google reports the daily quota as used up. Google sometimes says this even when usage is near zero; it usually clears on its own within a day.` };
  return { kind: 'other', html: `Google answered: ${esc(m || e.message)}${r ? ` <span class="faint">(${esc(r)}, HTTP ${e.status})</span>` : ''}` };
}

function errNote(errors) {
  const out = [];
  const hasKey = !!(S.settings.gbKey || '').trim();
  const ke = hasKey && gbState.keyError;
  if (errors?.gb) {
    if (ke) out.push(`<b>Your Google Books key was refused.</b> ${explainGB(ke).html} Google's shared keyless quota didn't answer either, so these results come from Open Library only.`);
    else if (errors.gb.status === 0) out.push(explainGB(errors.gb).html + ' Results come from Open Library only.');
    else if (hasKey) out.push(`<b>Google Books didn't answer.</b> ${explainGB(errors.gb).html} Results come from Open Library only.`);
    else out.push(`Google Books' shared free quota is used up right now, so these results come from Open Library only. Adding your own free API key in Settings fixes this.`);
  } else if (ke) {
    out.push(`<b>Your Google Books key isn't working</b>, so these results came through Google's shared quota, which can run out. ${explainGB(ke).html} Use <b>Settings → Test key</b> to check the fix.`);
  }
  if (errors?.ol) out.push(`Open Library couldn't be reached (${esc(errors.ol.message)}).`);
  if (errors?.ro) out.push(`Your bookshop lookup service didn't answer (${esc(errors.ro.message)}). Check its address in <b>Settings → Romanian bookshops</b>.`);
  return out.map(t => `<div class="note warn mt8">${icon('alert')}<span>${t}</span></div>`).join('');
}

function notFoundActions(isbn, ro) {
  return `<div class="col mt12" style="gap:8px">
    <a class="btn block" href="https://www.google.com/search?q=${encodeURIComponent(isbn)}" target="_blank" rel="noopener">${icon('search')}Search the web for ${fmtIsbn(isbn)}</a>
    <button class="btn block" data-a="importlink">${icon('ext')}Import from a book page link</button>
    <button class="btn primary block" data-a="manual" data-isbn="${isbn}">${icon('plus')}Add manually (with a cover photo)</button>
    ${ro ? '' : `<a class="btn ghost block" href="#/settings#lookup">${icon('sliders')}Set up the bookshop lookup</a>`}
    <div class="tiny faint center">Found it on a bookshop site? In Chrome tap <b>Share → Pagelog</b> and it’s imported${ro ? '' : ' (needs the bookshop lookup)'}.</div></div>`;
}

/* ---------- import a book page (shared from Chrome or pasted) ---------- */
export function importSheet(prefill = '') {
  const draw = (state = '', url = prefill) => setSheet(`<h2>Import from a link</h2>
    <div class="sheet-sub">Paste the address of the book's page on a bookshop or publisher site. Pagelog reads the title, authors, publisher, pages, year and cover from it.</div>
    ${lookupUrl() ? '' : `<div class="note warn mt12">${icon('alert')}<span>This needs your free <b>bookshop lookup</b> service (phones can't read other sites directly). Set it up in <a href="#/settings#lookup" data-x="settings"><b>Settings → Romanian bookshops</b></a>.</span></div>`}
    <div class="field mt16"><label>Book page address</label><input class="input" id="iu" type="url" inputmode="url" placeholder="https://…" value="${esc(url)}"></div>
    ${state === 'loading' ? `<div class="loadrow"><div class="spinner"></div>Reading the page…</div>` : state ? `<div class="note warn">${icon('alert')}<span>${state}</span></div>` : ''}
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="go" ${lookupUrl() ? '' : 'disabled'}>${icon('download')}Import</button></div>`);
  openSheet('', { mount: el => {
    el.onclick = async e => {
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'cancel') closeSheet();
      if (x === 'settings') { e.preventDefault(); await closeSheet(); nav.go('#/settings#lookup'); }
      if (x === 'go') {
        const u = (el.querySelector('#iu').value.match(/https?:\/\/\S+/) || [''])[0];
        if (!u) { draw('That doesn’t look like a web address.', el.querySelector('#iu').value); return; }
        draw('loading', u);
        try {
          const r = await importPage(u);
          if (!r.found || !roUsable(r.record)) {
            const old = olderThan(r.version, LATEST_WORKER)
              ? ` Your lookup service is an older version (${esc(r.version || '1.0')}); <a href="#/settings#lookup" data-x="settings"><b>update it</b></a> and try again.` : '';
            draw(`Couldn’t read a book from that page${r.error ? ` (${esc(r.error)})` : ''}.${old || ' Try the shop’s product page itself, or add it manually.'}`, u); return;
          }
          const ed = fromRO(r);
          if (ed.isbn13 && findByIsbn(ed.isbn13)) { draw('That edition is already in your library.', u); return; }
          rememberEd(ed);
          preview(ed);
        } catch (err) { draw(`The lookup service didn’t answer (${esc(err.message)}).`, u); }
      }
    };
    setTimeout(() => { const i = el.querySelector('#iu'); if (i && !i.value) i.focus(); }, 80);
  } });
  draw();
}

/* ---------- view ---------- */
let lastImport = '';
export function render(ctx) {
  if (ctx.query.import && ctx.query.import !== lastImport) { lastImport = ctx.query.import; queueMicrotask(() => importSheet(ctx.query.import)); }
  if (ctx.query.isbn && ctx.query.isbn !== st.isbn) { st.q = ctx.query.isbn; queueMicrotask(() => runSearch(true)); }
  else if (ctx.query.q && ctx.query.q !== st.q) { st.q = ctx.query.q; queueMicrotask(() => runSearch(true)); }
  const lang = S.settings.lang || '';
  const top = `<div class="pagetitle">Add a book</div>`;
  const body = `
    <form class="searchbox" id="sform" autocomplete="off">${icon('search')}
      <input id="q" type="search" enterkeyhint="search" placeholder="Title, author or ISBN" value="${esc(st.q)}">
      ${st.q ? `<button type="button" class="iconbtn ghost" data-a="clearq">${icon('x')}</button>` : ''}
      <button type="button" class="iconbtn" data-a="scan" style="color:var(--accent)">${icon('scan')}</button>
    </form>
    <div class="pills mt12">${LANGS.map(([c, n]) => `<button class="pill ${lang === c ? 'on' : ''}" data-a="lang" data-v="${c}">${c ? icon('globe') : ''}${n}</button>`).join('')}
      ${lang && !LANGS.find(l => l[0] === lang) ? `<button class="pill on" data-a="lang" data-v="${lang}">${icon('globe')}${esc(langName(lang))}</button>` : ''}
      <button class="pill" data-a="langother">Other…</button></div>
    <div id="results">${resultsHtml()}</div>`;
  return { top, body };
}

function resultsHtml() {
  if (!st.mode) {
    return `<button class="scanhero" data-a="scan" style="width:100%;text-align:left"><div class="ic">${icon('scan')}</div><div class="grow"><b>Scan a barcode</b><span>Point at the EAN-13 barcode on the back cover — finds the exact edition.</span></div>${icon('right')}</button>
      <button class="scanhero" data-a="scanbatch" style="width:100%;text-align:left;margin-top:10px;background:var(--panel);border-color:var(--line)"><div class="ic" style="background:var(--high);color:var(--text)">${icon('series')}</div><div class="grow"><b>Shelf scan</b><span>Scan many books in a row, then add them all at once — great for books you've already read.</span></div>${icon('right')}</button>
      <div class="section-label">Tips</div>
      <div class="note">${icon('info')}<span>Typing a 10- or 13-digit ISBN looks up that exact edition. A title search shows editions; tap <b>“editions ›”</b> to browse every printing, translation and format of a work.</span></div>
      <div class="note mt8">${icon('ext')}<span>Found the book on a bookshop site? <button class="tg acc" data-a="importlink">Import from a link</button>, or in Chrome tap <b>Share → Pagelog</b>.</span></div>
      <div class="note mt8">${icon('edit')}<span>Not anywhere online? <button class="tg acc" data-a="manual">Add it manually</button> with a photo of the cover.</span></div>`;
  }
  if (st.mode === 'isbn') {
    const r = st.res;
    const head = `<div class="section-label">ISBN ${fmtIsbn(st.isbn)}</div>${st.valid ? '' : `<div class="note warn" style="margin-bottom:10px">${icon('alert')}<span>That ISBN's check digit doesn't add up — maybe a typo? Searching anyway.</span></div>`}`;
    if (!r || (!r.exact && r.pending)) return head + `<div class="skel"></div><div class="loadrow"><div class="spinner"></div>Checking Google Books and Open Library…</div>`;
    let h = head;
    if (r.exact) {
      h += edCard(r.exact, { tags: `<span class="tg ok">${icon('check')}Exact edition</span>` + srcTags(r.exact) });
      if (r.pending) h += `<div class="loadrow"><div class="spinner"></div>Cross-checking the other catalogue…</div>`;
      h += `<button class="btn ghost block mt8" data-a="editions" data-k="${esc(r.exact.key)}">${icon('editions')}Not this one? Browse other editions</button>`;
    } else {
      const ro = !!lookupUrl();
      h += emptyState('barcode', 'Not found yet', ro
        ? 'Google Books, Open Library and the Romanian bookshops your lookup service checks don’t list this ISBN.'
        : 'Neither Google Books nor Open Library has this ISBN. Romanian bookshops usually do — set up the free <b>bookshop lookup</b> in Settings to search them too.', '');
      h += notFoundActions(st.isbn, ro);
    }
    if (r.close?.length) h += `<div class="section-label">Close matches</div>` + r.close.map(e => edCard(e, { tags: '<span class="tg">ISBN differs</span>' })).join('');
    return h + errNote(r.errors);
  }
  // text
  const r = st.res;
  if (!r || (!r.items.length && r.pending)) return `<div class="section-label">Searching</div><div class="skel"></div><div class="skel"></div><div class="skel"></div>`;
  if (!r.items.length) return `<div class="mt16">${emptyState('search', 'Nothing found', 'Try fewer words, the original title, or the author\'s surname.', `<button class="btn" data-a="manual">${icon('plus')}Add manually</button>`)}</div>` + errNote(r.errors);
  return `<div class="section-label">${fmtNum(r.items.length)} ${r.items.length === 1 ? 'edition' : 'editions'}${r.pending ? ' · loading more…' : ''}</div>` +
    r.items.map(e => edCard(e)).join('') +
    `<div class="note mt12">${icon('info')}<span>Can't spot your exact edition? Open <b>editions ›</b> on the right work, or <button class="tg acc" data-a="manual">add it manually</button>.</span></div>` + errNote(r.errors);
}
const paint = () => { const el = document.getElementById('results'); if (el) el.innerHTML = resultsHtml(); };

export function mount(root) {
  const f = root.querySelector('#sform');
  f.onsubmit = e => { e.preventDefault(); st.q = root.querySelector('#q').value.trim(); runSearch(); root.querySelector('#q').blur(); };
  if (!st.q && !st.mode) setTimeout(() => { if (document.activeElement === document.body) {/* don't pop keyboard on load */} }, 0);
}

export async function runSearch(fromRoute = false) {
  const q = st.q.trim();
  const tok = ++st.token;
  if (!q) { st.mode = null; st.res = null; paint(); return; }
  if (!fromRoute) history.replaceState(history.state, '', '#/add?q=' + encodeURIComponent(q));
  if (looksLikeIsbn(q)) {
    const p = parseIsbn(q);
    st.mode = 'isbn'; st.isbn = p.isbn13; st.valid = p.valid; st.res = null; paint();
    await lookupIsbn(p.isbn13, part => { if (tok === st.token) { st.res = part; paint(); } });
    // A single exact match → jump straight into the preview
    if (tok === st.token && st.res?.exact && !st.res.pending && st.autoOpen) { st.autoOpen = false; preview(st.res.exact); }
  } else {
    st.mode = 'text'; st.res = null; paint();
    await searchText(q, { lang: S.settings.lang || '' }, part => { if (tok === st.token) { st.res = part; paint(); } });
  }
}

/** Entry point used by the scanner (single mode). */
export function searchIsbn(isbn13) {
  st.q = isbn13; st.autoOpen = true; st.isbn = null;
  nav.go('#/add?isbn=' + isbn13);
}

/* ---------- preview & add ---------- */
let previewTok = 0;
export function preview(ed0, { onPick, pickLabel } = {}) {
  let ed = ed0, loading = true, status = 'tbr', listId = '';
  const myTok = ++previewTok;
  const draw = () => {
    const inLib = ed.isbn13 && findByIsbn(ed.isbn13);
    const lists = Object.values(S.lists);
    const alt = ed.pagesAlt ? Object.entries(ed.pagesAlt) : [];
    setSheet(`<div class="prevhead">${cover(ed, { size: 'L' })}<div class="grow">
        <h2>${esc(ed.title)}</h2>${ed.subtitle ? `<div class="sheet-sub" style="font-style:italic">${esc(ed.subtitle)}</div>` : ''}
        <div class="muted small mt8">${esc(ed.authors.join(', ') || 'Unknown author')}</div>
        <div class="tagrow">${srcTags(ed)}${loading ? '<span class="tg">Loading details…</span>' : ''}</div></div></div>
      <div class="facts mt16"><div><b>${ed.pages ? fmtNum(ed.pages) : '—'}</b><span>Pages</span></div><div><b>${ed.year || '—'}</b><span>Published</span></div><div><b>${esc(ed.format || (ed.language ? langName(ed.language) : '—'))}</b><span>${ed.format ? 'Format' : 'Language'}</span></div></div>
      ${alt.length ? `<div class="note warn mt8">${icon('alert')}<span>The catalogues disagree on page count: ${alt.map(([s, n]) => `${s === 'gb' ? 'Google Books' : 'Open Library'} says <b>${n}</b>`).join(', ')}. Using ${fmtNum(ed.pages)} — you can change it any time in <i>Edit details</i>.</span></div>` : ''}
      <div class="card mt12"><dl class="kv" style="margin:0">
        ${ed.publisher ? `<dt>Publisher</dt><dd>${esc(ed.publisher)}</dd>` : ''}
        ${ed.published ? `<dt>Published</dt><dd>${esc(ed.published)}</dd>` : ''}
        ${ed.language ? `<dt>Language</dt><dd>${esc(langName(ed.language))}</dd>` : ''}
        ${ed.format ? `<dt>Format</dt><dd>${esc(ed.format)}</dd>` : ''}
        ${ed.translator ? `<dt>Translator</dt><dd>${esc(ed.translator)}</dd>` : ''}
        ${ed.originalTitle && ed.originalTitle.toLowerCase() !== ed.title.toLowerCase() ? `<dt>Original title</dt><dd>${esc(ed.originalTitle)}</dd>` : ''}
        <dt>ISBN-13</dt><dd class="num">${ed.isbn13 ? fmtIsbn(ed.isbn13) : '—'}</dd>
        ${ed.isbn10 ? `<dt>ISBN-10</dt><dd class="num">${esc(ed.isbn10)}</dd>` : ''}
      </dl></div>
      ${ed.description ? `<div class="card mt12"><div class="desc" id="dsc">${esc(ed.description).replace(/\n/g, '<br>')}</div></div>` : ''}
      ${onPick ? `<div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="pick">${icon('check')}${esc(pickLabel || 'Use this edition')}</button></div>`
      : inLib ? `<div class="note mt16">${icon('check')}<span>This edition is already in your library.</span></div>
          <div class="sheetfoot"><button class="btn" data-x="eds">${icon('editions')}Editions</button><button class="btn primary" data-x="open">Open book</button></div>`
      : `<div class="lbl mt16" style="margin-bottom:8px">Add as</div>
        ${seg([['tbr', 'To read', 'bookmark', 'tbr'], ['reading', 'Reading', 'book', 'reading'], ['finished', 'Read', 'bookcheck', 'finished']], status, '', 'pv-status')}
        ${lists.length ? `<div class="field mt12"><label>Also add to list</label><select class="input" id="pl"><option value="">—</option>${lists.map(l => `<option value="${l.id}" ${listId === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></div>` : ''}
        <div class="sheetfoot"><button class="btn" data-x="eds">${icon('editions')}Editions</button><button class="btn primary" data-x="add">${icon('plus')}Add to library</button></div>`}`);
  };
  openSheet('', { mount: el => {
    fixDesc(el);
    el.onclick = async e => {
      const s = e.target.closest('.pv-status button');
      if (s) { status = s.dataset.v; draw(); return; }
      const dsc = e.target.closest('#dsc'); if (dsc) { if (!dsc.classList.contains('short')) dsc.classList.toggle('open'); return; }
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'cancel') closeSheet();
      if (x === 'pick') { await closeSheet(); onPick(ed); }
      if (x === 'open') { const b = findByIsbn(ed.isbn13); await closeSheet(); nav.go('#/book/' + b.id); }
      if (x === 'eds') { await closeSheet(); openEditions(ed); }
      if (x === 'add') {
        const b = addBook(ed, { listId: el.querySelector('#pl')?.value || null });
        if (status === 'reading') startReading(b);
        commit();
        if (status === 'finished') { finishSheet(b, { pre: true }); return; }
        await closeSheet();
        toast(`Added to ${status === 'reading' ? 'Reading' : 'To read'}`, { action: { label: 'Open', fn: () => nav.go('#/book/' + b.id) } });
        paint();
      }
    };
    el.onchange = e => { if (e.target.id === 'pl') listId = e.target.value; };
  } });
  draw();
  const live = () => myTok === previewTok && document.getElementById('sheet').querySelector('.prevhead');
  enrich(ed0).then(full => { ed = full; loading = false; st.eds.set(ed0.key, ed); if (live()) draw(); })
    .catch(() => { loading = false; if (live()) draw(); });
}

export function openEditions(ed, bookId = '') {
  const p = new URLSearchParams();
  if (ed.src?.olWork || ed.workKey) p.set('work', ed.src?.olWork || ed.workKey);
  if (ed.title) p.set('title', ed.title);
  if (ed.authors?.[0]) p.set('author', ed.authors[0]);
  if (ed.isbn13) p.set('isbn', ed.isbn13);
  if (bookId) p.set('book', bookId);
  nav.go('#/editions?' + p.toString());
}

/* ---------- manual entry ---------- */
export function manualSheet(isbn = '') {
  openSheet(`<h2>Add manually</h2><div class="sheet-sub">For books the catalogues don't know. Only the title is required.</div>
    <div class="field mt16"><label>Title</label><input class="input" id="m_t"></div>
    <div class="field"><label>Authors (comma-separated)</label><input class="input" id="m_a"></div>
    <div class="two"><div class="field"><label>Pages</label><input class="input" id="m_p" type="number" inputmode="numeric"></div>
      <div class="field"><label>Year</label><input class="input" id="m_y" type="number" inputmode="numeric"></div></div>
    <div class="field"><label>Publisher</label><input class="input" id="m_pub"></div>
    <div class="two"><div class="field"><label>ISBN</label><input class="input" id="m_i" inputmode="numeric" value="${esc(isbn)}"></div>
      <div class="field"><label>Language</label><input class="input" id="m_l" placeholder="ro, en…" maxlength="3" value="${esc(S.settings.lang || '')}"></div></div>
    <div class="field"><label>Cover</label><div class="row"><div id="m_cv" style="width:54px"></div><button class="btn grow" data-x="photo">${icon('camera')}Take a photo of the cover</button></div></div>
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="go">Continue</button></div>`,
    { mount: el => {
      let photo = '';
      setTimeout(() => el.querySelector('#m_t').focus(), 80);
      el.onclick = async e => {
        const x = e.target.closest('[data-x]')?.dataset.x;
        if (x === 'photo') {
          const id = await pickCoverPhoto();
          if (id) { photo = id; el.querySelector('#m_cv').innerHTML = cover({ title: el.querySelector('#m_t').value || '?', cover: id }); }
          return;
        }
        if (x === 'cancel') closeSheet();
        if (x === 'go') {
          const v = id => el.querySelector(id).value.trim();
          if (!v('#m_t')) { el.querySelector('#m_t').focus(); return; }
          const p = parseIsbn(v('#m_i'));
          const ed = { key: 'manual:' + Date.now(), title: v('#m_t'), subtitle: '', authors: v('#m_a').split(',').map(s => s.trim()).filter(Boolean),
            pages: Math.round(+v('#m_p') || 0), published: v('#m_y'), year: +v('#m_y') || null, publisher: v('#m_pub'), format: '',
            language: v('#m_l').toLowerCase(), isbn13: p?.isbn13 || null, isbn10: p?.isbn10 || null, cover: photo, covers: photo ? [photo] : [], description: '',
            src: { manual: true }, sources: [], pagesAlt: null };
          if (ed.isbn13 && findByIsbn(ed.isbn13)) { toast('That ISBN is already in your library'); return; }
          await closeSheet();
          manualStatus(ed);
        }
      };
    } });
}
function manualStatus(ed) {
  let status = 'tbr';
  const draw = () => setSheet(`<h2>${esc(ed.title)}</h2><div class="sheet-sub">${esc(ed.authors.join(', '))}</div>
    <div class="lbl mt16" style="margin-bottom:8px">Add as</div>${seg([['tbr', 'To read', 'bookmark', 'tbr'], ['reading', 'Reading', 'book', 'reading'], ['finished', 'Read', 'bookcheck', 'finished']], status, '', 'pv-status')}
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="add">${icon('plus')}Add to library</button></div>`);
  openSheet('', { mount: el => {
    el.onclick = async e => {
      const s = e.target.closest('.pv-status button'); if (s) { status = s.dataset.v; draw(); return; }
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'cancel') closeSheet();
      if (x === 'add') {
        const b = addBook(ed); if (status === 'reading') startReading(b); commit();
        if (status === 'finished') { finishSheet(b, { pre: true }); return; }
        await closeSheet(); nav.go('#/book/' + b.id);
      }
    };
  } });
  draw();
}

/* ---------- actions ---------- */
actions({
  clearq: () => { st.q = ''; st.mode = null; st.res = null; st.isbn = null; history.replaceState(history.state, '', '#/add'); const q = document.getElementById('q'); if (q) { q.value = ''; q.focus(); } paint(); document.querySelector('[data-a="clearq"]')?.remove(); },
  preview: d => { const e = st.eds.get(d.k); if (e) preview(e); },
  editions: (d, el, ev) => { ev.stopPropagation(); const e = st.eds.get(d.k); if (e) openEditions(e); },
  manual: d => manualSheet(d.isbn || (st.mode === 'isbn' ? st.isbn : '')),
  importlink: () => importSheet(''),
  lang: d => { S.settings.lang = d.v; commit(); if (st.mode === 'text') runSearch(true); },
  langother: async () => {
    const { promptSheet } = await import('../ui.js');
    const v = await promptSheet({ title: 'Search language', label: 'Two-letter language code', placeholder: 'fr, de, es, hu…', value: S.settings.lang || '', ok: 'Use' });
    if (v === null) return;
    S.settings.lang = v.trim().toLowerCase().slice(0, 2); commit(); if (st.mode === 'text') runSearch(true);
  },
  scan: () => openScanner({ batch: false }),
  scanbatch: () => openScanner({ batch: true })
});
