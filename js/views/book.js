/* Book detail. */
import { S, commit, getBook, openRead, doneReads, pct, setRating, setPage, listsOf, removeBook, restoreBook, today, daysBetween, toggleInList, seriesProgress,
  universeOfBook, universeOfSeries, universeProgress } from '../store.js';
import { esc, icon, cover, stars, seg, toast, fmtDate, fmtNum, fmtDays, fmtRating, langName, openSheet, closeSheet, confirmSheet, emptyState, catColor } from '../ui.js';
import { fmtIsbn } from '../isbn.js';
import { actions, nav } from '../actions.js';
import { pageSheet, finishSheet, readSheet, changeStatus, seriesSheet, listsSheet, catsSheet, editSheet, universeSheet } from './sheets.js';
import { openEditions } from './add.js';

export function readLabel(r) {
  if (r.pre) return { t: 'Before Pagelog', s: r.year ? `Around ${r.year}` : 'Date not tracked', ic: 'history', cls: 'pre' };
  if (!r.end) return { t: 'Reading now', s: `Started ${fmtDate(r.start)} · day ${fmtNum(daysBetween(r.start, today()) + 1)}`, ic: 'book', cls: 'open' };
  const d = daysBetween(r.start, r.end) + 1;
  return { t: `${fmtDate(r.start)} → ${fmtDate(r.end)}`, s: `Read in ${fmtDays(d)}`, ic: 'check', cls: 'done' };
}

export function render(ctx) {
  const b = getBook(ctx.params[0]);
  if (!b) return { top: '', body: `<div style="padding-top:80px">${emptyState('book', 'Book not found', 'It may have been removed.', `<a class="btn" href="#/library">Go to library</a>`)}</div>` };
  const r = openRead(b);
  const reads = [...b.reads].sort((a, c) => (c.end || c.start || (c.year ? c.year + '' : '0')).localeCompare(a.end || a.start || (a.year ? a.year + '' : '0')));
  const lists = listsOf(b.id);
  const ser = b.series && S.series[b.series.id];
  const uni = universeOfBook(b), viaSeries = uni && ser && universeOfSeries(ser.id)?.id === uni.id;
  let prog = '';
  if (b.status === 'reading') {
    const P = b.pages || 0, p = pct(b);
    const days = r ? daysBetween(r.start, today()) + 1 : 1;
    const readThis = (b.log || []).filter(l => r && l.r === r.id).reduce((a, l) => a + l.p, 0) || b.page;
    const pace = readThis / days;
    const left = P ? Math.max(0, P - b.page) : 0;
    const eta = pace > 0 && left ? Math.ceil(left / pace) : null;
    prog = `<div class="card progress-card mt16">
      <div class="row" style="align-items:flex-end"><div class="grow"><div class="lbl">Progress</div>
        <div class="big num mt8">${fmtNum(b.page)}<small>${P ? `/ ${fmtNum(P)} pages` : 'pages'}</small></div></div>
        <div class="serif" style="font-size:28px;font-weight:600;color:var(--accent2)">${P ? p + '%' : ''}</div></div>
      <div class="bar mt12"><i style="width:${p}%"></i></div>
      <div class="tiny muted mt8">${r ? `Day ${fmtNum(days)}` : ''}${pace > 0 ? ` · ${pace >= 10 ? Math.round(pace) : pace.toFixed(1)} pages/day` : ''}${eta ? ` · about ${fmtDays(eta)} to go` : ''}</div>
      <div class="btns mt12"><button class="btn primary" style="flex:1" data-a="pg" data-id="${b.id}">${icon('edit')}Update page</button>
        <button class="btn" data-a="pgadd" data-id="${b.id}" data-n="10">+10</button>
        <button class="btn" data-a="fin" data-id="${b.id}">${icon('bookcheck')}Done</button></div></div>`;
  }
  const facts = `<div class="facts mt16"><div><b>${b.pages ? fmtNum(b.pages) : '—'}</b><span>Pages</span></div>
    <div><b>${esc((b.published.match(/\d{4}/) || ['—'])[0])}</b><span>Published</span></div>
    <div><b>${esc(b.format || (b.language ? langName(b.language) : '—'))}</b><span>${b.format ? 'Format' : 'Language'}</span></div></div>`;
  const body = `
    <div class="floatbar" id="fbar"><button class="iconbtn" data-a="back">${icon('back')}</button><div class="ft">${esc(b.title)}</div><button class="iconbtn" data-a="bookmenu" data-id="${b.id}">${icon('more')}</button></div>
    <div class="hero"><div class="bd">${cover(b, { size: 'M' })}</div>
      ${cover(b, { size: 'L' })}
      <h1>${esc(b.title)}</h1>${b.subtitle ? `<div class="sub">${esc(b.subtitle)}</div>` : ''}
      <div class="au">${esc(b.authors.join(', ') || 'Unknown author')}</div>
      ${ser || uni ? `<div class="herolinks">${ser ? `<a class="serieslink" href="#/series/${ser.id}">${icon('series')}${esc(ser.name)} · #${b.series.n}</a>` : ''}${uni ? `<a class="serieslink uni" href="#/universe/${uni.id}">${icon('universe')}${esc(uni.name)}</a>` : ''}</div>` : ''}
    </div>
    <div class="mt16">${seg([['tbr', 'To read', 'bookmark', 'tbr'], ['reading', 'Reading', 'book', 'reading'], ['finished', 'Finished', 'bookcheck', 'finished']], b.status, 'status')}</div>
    ${prog}
    <div class="card mt12 row"><div class="grow"><div class="lbl">Your rating</div><div class="row mt8">${stars(b.rating, { id: b.id, act: 'rate' })}<span class="ratingval" id="rv-${b.id}">${fmtRating(b.rating)}</span></div></div></div>
    ${facts}

    <div class="section-label">Reading history<button class="act" data-a="addread" data-id="${b.id}">+ Add a read</button></div>
    <div class="card">${reads.length ? reads.map(rd => { const L = readLabel(rd); return `<div class="readrow" data-a="editread" data-id="${b.id}" data-r="${rd.id}"><div class="ic ${L.cls}">${icon(L.ic)}</div><div class="grow"><b>${L.t}</b><span>${L.s}</span></div>${rd.pre ? '<span class="tg pre">pre-app</span>' : ''}<span class="faint">${icon('right')}</span></div>`; }).join('')
      : `<div class="tiny muted">Not read yet. Mark it <b>Finished</b> — or, if you read it before using Pagelog, use <b>+ Add a read</b> and switch on “Read before Pagelog”.</div>`}</div>

    <div class="section-label">Organize</div>
    <div class="card">
      <div class="row"><div class="lbl grow">Series</div><button class="btn sm" data-a="series" data-id="${b.id}">${ser ? 'Change' : 'Add to series'}</button></div>
      ${ser ? (() => { const sp = seriesProgress(ser.id); return `<a href="#/series/${ser.id}" class="row mt8"><div class="grow"><b>${esc(ser.name)}</b> <span class="muted">· book ${b.series.n}${sp.total ? ` of ${sp.total}` : ''}</span><div class="bar thin done mt8"><i style="width:${sp.pctBooks}%"></i></div></div><span class="faint">${icon('right')}</span></a>`; })() : ''}
      <div class="row mt16"><div class="lbl grow">Universe</div><button class="btn sm" data-a="universe" data-id="${b.id}">${uni ? 'Change' : 'Add to universe'}</button></div>
      ${uni ? (() => { const up = universeProgress(uni.id); return `<a href="#/universe/${uni.id}" class="row mt8"><div class="grow"><b>${esc(uni.name)}</b> <span class="muted">· ${viaSeries ? `with ${esc(ser.name)}` : 'standalone'} · ${up.finished} of ${up.total} read</span><div class="bar thin done mt8"><i style="width:${up.pctBooks}%"></i></div></div><span class="faint">${icon('right')}</span></a>`; })() : ''}
      <div class="row mt16"><div class="lbl grow">Lists</div><button class="btn sm" data-a="lists" data-id="${b.id}">Edit</button></div>
      <div class="chips mt8">${lists.length ? lists.map(l => `<a class="chip on" href="#/list/${l.id}">${icon(l.ordered ? 'hash' : 'list')}${esc(l.name)}${l.ordered ? ` · #${l.books.filter(x => S.books[x]).indexOf(b.id) + 1}` : ''}</a>`).join('') : '<span class="tiny faint">Not on any list</span>'}</div>
      <div class="row mt16"><div class="lbl grow">Categories</div><button class="btn sm" data-a="cats" data-id="${b.id}">Edit</button></div>
      <div class="chips mt8">${b.cats.length ? b.cats.map(c => `<a class="chip on" href="#/cat/${encodeURIComponent(c)}" style="border-color:${catColor(c, S.categories)}66;color:${catColor(c, S.categories)};background:${catColor(c, S.categories)}1c">${esc(c)}</a>`).join('') : '<span class="tiny faint">No categories</span>'}</div>
    </div>

    <div class="section-label">This edition</div>
    <div class="card"><dl class="kv" style="margin:0">
      ${b.publisher ? `<dt>Publisher</dt><dd>${esc(b.publisher)}</dd>` : ''}
      ${b.published ? `<dt>Published</dt><dd>${esc(b.published)}</dd>` : ''}
      ${b.language ? `<dt>Language</dt><dd>${esc(langName(b.language))}</dd>` : ''}
      ${b.format ? `<dt>Format</dt><dd>${esc(b.format)}</dd>` : ''}
      ${b.translator ? `<dt>Translator</dt><dd>${esc(b.translator)}</dd>` : ''}
      ${b.originalTitle && b.originalTitle.toLowerCase() !== b.title.toLowerCase() ? `<dt>Original title</dt><dd>${esc(b.originalTitle)}</dd>` : ''}
      <dt>Pages</dt><dd>${b.pages ? fmtNum(b.pages) : '<span class="faint">unknown — tap Edit</span>'}</dd>
      <dt>ISBN-13</dt><dd class="num">${b.isbn13 ? fmtIsbn(b.isbn13) : '—'}</dd>
      ${b.isbn10 ? `<dt>ISBN-10</dt><dd class="num">${esc(b.isbn10)}</dd>` : ''}
      <dt>Added</dt><dd>${fmtDate(b.added.slice(0, 10))}</dd>
    </dl>
    <div class="btns mt16"><button class="btn sm" data-a="chgEd" data-id="${b.id}">${icon('editions')}Change edition</button><button class="btn sm" data-a="edit" data-id="${b.id}">${icon('edit')}Edit details</button></div>
    <div class="tiny faint mt12">${b.src.gb ? `<a href="https://books.google.com/books?id=${esc(b.src.gb)}" target="_blank" rel="noopener">Google Books ↗</a>` : ''}${b.src.gb && b.src.ol ? ' · ' : ''}${b.src.ol ? `<a href="https://openlibrary.org${esc(b.src.ol)}" target="_blank" rel="noopener">Open Library ↗</a>` : ''}${(b.src.ro || []).length ? `${b.src.gb || b.src.ol ? ' · ' : ''}<a href="${esc(b.src.ro[0])}" target="_blank" rel="noopener">${esc(new URL(b.src.ro[0]).hostname.replace(/^www\./, ''))} ↗</a>` : ''}${b.src.manual ? 'Added manually' : ''}</div></div>
    ${b.description ? `<div class="section-label">About</div><div class="card"><div class="desc" id="dsc" data-a="desc">${esc(b.description).replace(/\n/g, '<br>')}</div></div>` : ''}
    <button class="btn ghost danger block mt24" data-a="remove" data-id="${b.id}">${icon('trash')}Remove from library</button>`;
  return { top: '', body, bare: true };
}

export function mount() {}

actions({
  status: (d, el) => { const id = location.hash.split('/')[2]?.split('?')[0]; const b = getBook(id); if (b) changeStatus(b, d.v); },
  rate: d => { const b = getBook(d.id); if (!b) return; setRating(b, +d.v); commit(); },
  pg: d => pageSheet(getBook(d.id)),
  pgadd: d => { const b = getBook(d.id); const was = b.page; setPage(b, b.page + (+d.n || 10)); commit(); if (b.pages && b.page >= b.pages) finishSheet(b, { pre: false }); else if (b.page !== was) toast(`Page ${fmtNum(b.page)}${b.pages ? ` · ${pct(b)}%` : ''}`); },
  fin: d => finishSheet(getBook(d.id), { pre: false }),
  addread: d => readSheet(getBook(d.id), null),
  editread: d => readSheet(getBook(d.id), d.r),
  series: d => seriesSheet(getBook(d.id)),
  universe: d => universeSheet(uniTarget(getBook(d.id))),
  lists: d => listsSheet(getBook(d.id)),
  cats: d => catsSheet(getBook(d.id)),
  edit: d => editSheet(getBook(d.id)),
  desc: (d, el) => { if (!el.classList.contains('short')) el.classList.toggle('open'); },
  chgEd: d => { const b = getBook(d.id); openEditions({ ...b, src: b.src, workKey: b.src.olWork }, b.id); },
  back: () => { if (history.length > 1 && document.referrer !== undefined && window.__navDepth > 0) history.back(); else nav.go('#/library'); },
  remove: async d => {
    const b = getBook(d.id);
    if (!(await confirmSheet({ title: 'Remove this book?', text: `“${esc(b.title)}” and its reading history will be removed from your library.`, ok: 'Remove', danger: true }))) return;
    const snap = removeBook(b); commit();
    nav.go('#/library');
    toast('Book removed', { undo: () => { restoreBook(snap); commit(); } });
  },
  bookmenu: d => {
    const b = getBook(d.id);
    openSheet(`<h2 class="ellip">${esc(b.title)}</h2><div class="menu mt12">
      <button data-m="edit">${icon('edit')}Edit details</button>
      <button data-m="ed">${icon('editions')}Change edition</button>
      <button data-m="read">${icon('history')}Add a past read</button>
      <button data-m="series">${icon('series')}Series</button>
      <button data-m="universe">${icon('universe')}Universe</button>
      <button data-m="lists">${icon('list')}Lists</button>
      <button data-m="cats">${icon('tag')}Categories</button>
      <button data-m="rm" class="danger">${icon('trash')}Remove from library</button></div>`,
      { mount: el => el.onclick = async e => {
        const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
        await closeSheet();
        ({ edit: () => editSheet(b), ed: () => actionsRef.chgEd({ id: b.id }), read: () => readSheet(b, null), series: () => seriesSheet(b), universe: () => universeSheet(uniTarget(b)),
           lists: () => listsSheet(b), cats: () => catsSheet(b), rm: () => actionsRef.remove({ id: b.id }) })[m]();
      } });
  }
});
import { ACTIONS as actionsRef } from '../actions.js';
/* What a book's universe belongs to: a book in a series goes with its series, unless it was added to a universe on its own. */
function uniTarget(b) {
  const solo = Object.values(S.universes).some(u => u.items.some(i => i.k === 'b' && i.id === b.id));
  return b.series && S.series[b.series.id] && !solo ? { k: 's', id: b.series.id } : { k: 'b', id: b.id };
}
