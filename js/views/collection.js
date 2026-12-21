/* Detail pages for a list, a series, or a category. */
import { S, commit, allBooks, isRead, listBooks, seriesBooks, seriesProgress, toggleInList, renameList, deleteList,
  setBookSeries, deleteSeries, toggleCat, renameCategory, deleteCategory, pct, createSeries, createList, moveInList,
  universeProgress, universeItems, universeOfSeries, setUniverse, moveUniverseItem, deleteUniverse } from '../store.js';
import { esc, icon, cover, fmtNum, plural, emptyState, openSheet, closeSheet, promptSheet, confirmSheet, toast, catColor, STATUS, reorderSheet } from '../ui.js';
import { actions, nav } from '../actions.js';
import { pickerSheet, universeSheet } from './sheets.js';
import { bookCollection, statusPills, sortBooks, brow, seriesCard, stack } from './library.js';

const st = { status: 'all', key: '' };
const backBtn = `<button class="iconbtn" data-a="cback" aria-label="Back">${icon('back')}</button>`;

function summary(books, extra = '') {
  const done = books.filter(isRead).length, reading = books.filter(b => b.status === 'reading').length;
  const pages = books.reduce((a, b) => a + (b.pages || 0), 0);
  const pagesRead = books.reduce((a, b) => a + (isRead(b) ? (b.pages || 0) : b.status === 'reading' ? b.page : 0), 0);
  const pr = books.length ? Math.round(done / books.length * 100) : 0;
  return `<div class="card mt12"><div class="row"><div class="grow"><div class="serif" style="font-size:24px;font-weight:600">${done}<span class="muted" style="font-size:15px"> / ${books.length} read</span></div>
      <div class="tiny muted">${reading ? `${reading} reading · ` : ''}${fmtNum(pagesRead)} of ${fmtNum(pages)} pages</div></div><div class="serif" style="font-size:26px;color:var(--done);font-weight:600">${pr}%</div></div>
    <div class="bar done mt12"><i style="width:${pr}%"></i></div>${extra}</div>`;
}

export function render(ctx) {
  const kind = ctx.name, id = ctx.params[0];
  if (st.key !== kind + id) { st.key = kind + id; st.status = 'all'; }
  if (kind === 'list') {
    const l = S.lists[id];
    if (!l) return { top: backBtn, body: emptyState('list', 'List not found', '') };
    const books = listBooks(id);
    const empty = emptyState('list', books.length ? 'Nothing here' : 'Empty list', books.length ? 'No books with this status.' : 'Add books from your library, or from a book’s page (Organize → Lists).');
    const keep = b => st.status === 'all' || b.status === st.status;
    let shown, next = '';
    if (l.ordered) {   // your order, numbered; filtering by status keeps each book's number
      const rows = books.map((b, i) => keep(b) ? brow(b, { lead: `<div class="idx">${i + 1}</div>` }) : '').join('');
      shown = rows ? `<div class="serieslist">${rows}</div>` : empty;
      const nb = books.find(b => !isRead(b));
      if (nb) next = `<a class="upnext mt12" href="#/book/${nb.id}">${icon(nb.status === 'reading' ? 'book' : 'right')}<span class="grow ellip">${nb.status === 'reading' ? 'Reading now' : 'Up next'}: <b>#${books.indexOf(nb) + 1} ${esc(nb.title)}</b></span></a>`;
    } else shown = bookCollection(sortBooks(books.filter(keep)), { emptyHtml: empty });
    return {
      top: `${backBtn}<div class="grow"></div><button class="iconbtn" data-a="cmenu" data-k="list" data-id="${id}">${icon('more')}</button>`,
      body: `<div class="colhead"><div class="lbl">${l.ordered ? 'Ordered list' : 'List'}</div><h1>${esc(l.name)}</h1></div>
        ${books.length ? summary(books, next) : ''}
        ${l.ordered && books.length > 1
          ? `<div class="row mt12" style="gap:8px"><button class="btn grow" data-a="cadd" data-k="list" data-id="${id}">${icon('plus')}Add books</button><button class="btn grow" data-a="lorder" data-id="${id}">${icon('sort')}Reorder</button></div>`
          : `<button class="btn block mt12" data-a="cadd" data-k="list" data-id="${id}">${icon('plus')}Add books from library</button>`}
        ${books.length ? `<div class="mt16">${statusPills(books, st.status, 'cst')}</div>` : ''}
        <div class="mt12">${shown}</div>`
    };
  }
  if (kind === 'series') {
    const s = S.series[id];
    if (!s) return { top: backBtn, body: emptyState('series', 'Series not found', '') };
    const p = seriesProgress(id);
    // numbered slots: show gaps for books not in the library when a total is set
    const rows = [];
    const byN = new Map(p.books.map(b => [b.series.n, b]));
    const maxN = Math.max(s.total || 0, ...p.books.map(b => Math.ceil(b.series.n || 0)), 0);
    const nums = [...new Set([...p.books.map(b => b.series.n), ...Array.from({ length: maxN }, (_, i) => i + 1)])].sort((a, c) => a - c);
    for (const n of nums) {
      const b = p.books.find(x => x.series.n === n);
      if (b) rows.push(brow(b, { lead: `<div class="idx">${n}</div>` }));
      else if (Number.isInteger(n) && n <= (s.total || 0)) rows.push(`<div class="brow" style="opacity:.55;border-style:dashed"><div class="idx">${n}</div><div class="cover" style="width:50px;background:transparent;box-shadow:none;border:1.5px dashed var(--line2)"></div><div class="grow"><div class="t">Not in your library</div><div class="s">Book ${n} of ${esc(s.name)}</div></div><a class="btn sm" href="#/add?q=${encodeURIComponent(s.name)}">${icon('search')}Find</a></div>`);
    }
    return {
      top: `${backBtn}<div class="grow"></div><button class="iconbtn" data-a="cmenu" data-k="series" data-id="${id}">${icon('more')}</button>`,
      body: `<div class="colhead"><div class="lbl">Series</div><h1>${esc(s.name)}</h1>
          ${(u => u ? `<a class="uin big" href="#/universe/${u.id}">${icon('universe')}Part of ${esc(u.name)}</a>` : '')(universeOfSeries(id))}</div>
        <div class="card mt12">
          <div class="row"><div class="grow"><div class="serif" style="font-size:24px;font-weight:600">${p.finished}<span class="muted" style="font-size:15px"> / ${p.total} books</span></div>
          <div class="tiny muted">${p.complete ? 'Series complete 🎉' : p.reading ? `Reading book ${p.books.find(b => b.status === 'reading')?.series.n}` : p.finished ? 'In progress' : 'Not started'}</div></div>
          <div class="serif" style="font-size:26px;color:var(--done);font-weight:600">${p.pctBooks}%</div></div>
          <div class="lbl mt12">Books</div><div class="bar done mt8"><i style="width:${p.pctBooks}%"></i></div>
          ${p.pagesTotal ? `<div class="row mt12"><div class="lbl grow">Pages</div><span class="tiny muted num">${fmtNum(p.pagesRead)} / ${p.missing ? '~' : ''}${fmtNum(p.pagesEst)}</span></div><div class="bar mt8"><i style="width:${p.pctPages}%"></i></div>${p.missing ? `<div class="tiny faint mt8">~ includes an estimate for the ${p.missing} ${p.missing === 1 ? 'book' : 'books'} not in your library</div>` : ''}` : ''}
          <button class="btn sm mt12" data-a="stotal" data-id="${id}">${icon('hash')}${s.total ? `${s.total} books in series · edit` : 'Set number of books in series'}</button>
        </div>
        <button class="btn block mt12" data-a="cadd" data-k="series" data-id="${id}">${icon('plus')}Add books from library</button>
        <div class="serieslist mt12">${rows.length ? rows.join('') : emptyState('series', 'No books yet', 'Add books from your library — they get numbered in the order you add them, and you can change numbers on each book.')}</div>`
    };
  }
  if (kind === 'universe') {
    const u = S.universes[id];
    if (!u) return { top: backBtn, body: emptyState('universe', 'Universe not found', '') };
    const p = universeProgress(id);
    const now = p.books.find(b => b.status === 'reading');
    const order = p.parts.map((x, i) => `<div class="uitem"><div class="uidx"><b>${i + 1}</b></div>${x.k === 's'
      ? seriesCard(S.series[x.id], x.p, { uni: false })
      : brow(x.b, { tag: '<span class="tg solo">Standalone</span>' })}</div>`).join('');
    return {
      top: `${backBtn}<div class="grow"></div><button class="iconbtn" data-a="cmenu" data-k="universe" data-id="${id}">${icon('more')}</button>`,
      body: `<div class="colhead"><div class="lbl" style="color:var(--pre)">Universe</div><h1>${esc(u.name)}</h1></div>
        ${p.total ? `<div class="card mt12">
          <div class="row"><div class="grow"><div class="serif" style="font-size:24px;font-weight:600">${p.finished}<span class="muted" style="font-size:15px"> / ${p.total} books</span></div>
          <div class="tiny muted">${p.complete ? 'Universe complete 🎉' : now ? `Reading ${esc(now.title)}` : p.finished ? 'In progress' : 'Not started'}</div></div>
          <div class="serif" style="font-size:26px;color:var(--done);font-weight:600">${p.pctBooks}%</div></div>
          <div class="lbl mt12">Books</div><div class="bar done mt8"><i style="width:${p.pctBooks}%"></i></div>
          ${p.pagesTotal ? `<div class="row mt12"><div class="lbl grow">Pages</div><span class="tiny muted num">${fmtNum(p.pagesRead)} / ${p.missing ? '~' : ''}${fmtNum(p.pagesEst)}</span></div><div class="bar mt8"><i style="width:${p.pctPages}%"></i></div>${p.missing ? `<div class="tiny faint mt8">~ includes an estimate for the ${p.missing} ${p.missing === 1 ? 'book' : 'books'} not in your library</div>` : ''}` : ''}
          ${p.seriesCount ? `<div class="tiny muted mt12">${p.seriesDone} of ${plural(p.seriesCount, 'series', 'series')} complete${p.standalone ? ` · ${plural(p.standalone, 'standalone book')}` : ''}</div>` : ''}
        </div>` : ''}
        <div class="row mt12" style="gap:8px"><button class="btn grow" data-a="uaddser" data-id="${id}">${icon('series')}Add series</button><button class="btn grow" data-a="uaddbook" data-id="${id}">${icon('book')}Add a book</button></div>
        ${p.parts.length ? `<div class="section-label">Reading order${p.parts.length > 1 ? `<button class="act" data-a="uorder" data-id="${id}">Reorder</button>` : ''}</div>
          <div class="uorder">${order}</div>`
        : `<div class="mt12">${emptyState('universe', 'Nothing here yet', 'Add the series set in this universe, and any standalone books. Then put them in the order you want to read them.')}</div>`}`
    };
  }
  // category
  const name = id;
  const books = allBooks().filter(b => b.cats.includes(name));
  const shown = sortBooks(books.filter(b => st.status === 'all' || b.status === st.status));
  const c = catColor(name, S.categories);
  return {
    top: `${backBtn}<div class="grow"></div><button class="iconbtn" data-a="cmenu" data-k="cat" data-id="${esc(name)}">${icon('more')}</button>`,
    body: `<div class="colhead"><div class="lbl" style="color:${c}">Category</div><h1>${esc(name)}</h1></div>
      ${books.length ? summary(books) : ''}
      <button class="btn block mt12" data-a="cadd" data-k="cat" data-id="${esc(name)}">${icon('plus')}Add books from library</button>
      ${books.length ? `<div class="mt16">${statusPills(books, st.status, 'cst')}</div>` : ''}
      <div class="mt12">${bookCollection(shown, { emptyHtml: emptyState('tag', 'No books in this category', 'Add books from your library.') })}</div>`
  };
}

actions({
  cback: () => { if (window.__navDepth > 0) history.back(); else nav.go('#/library'); },
  cst: d => { st.status = d.v; window.dispatchEvent(new Event('pl:rerender')); },
  cadd: d => {
    if (d.k === 'list') pickerSheet({ title: 'Add to ' + S.lists[d.id].name, sub: S.lists[d.id].ordered ? 'Books go at the end, in the order you pick them. Rearrange them with Reorder.' : '', isOn: b => S.lists[d.id].books.includes(b.id), onToggle: b => toggleInList(d.id, b.id) });
    if (d.k === 'series') pickerSheet({ title: 'Add to ' + S.series[d.id].name, sub: 'Books are numbered in the order you pick them.', isOn: b => b.series?.id === d.id, onToggle: b => setBookSeries(b, b.series?.id === d.id ? null : d.id) });
    if (d.k === 'cat') pickerSheet({ title: 'Tag as ' + d.id, isOn: b => b.cats.includes(d.id), onToggle: b => toggleCat(b, d.id) });
  },
  uaddser: d => seriesPicker(d.id),
  uaddbook: d => {
    const inU = b => S.universes[d.id]?.items.some(i => i.k === 'b' && i.id === b.id);
    const covered = b => b.series && universeOfSeries(b.series.id)?.id === d.id;
    pickerSheet({ title: 'Add to ' + S.universes[d.id].name, sub: 'For books that stand on their own. A book in a series comes with its series — use <b>Add series</b> for those.',
      filter: b => !covered(b), isOn: inU, onToggle: b => setUniverse('b', b.id, inU(b) ? null : d.id) });
  },
  uorder: d => orderSheet(d.id),
  lorder: d => listOrderSheet(d.id),
  stotal: async d => {
    const s = S.series[d.id];
    const v = await promptSheet({ title: 'Books in this series', sub: 'Including ones you don’t own — used for series progress.', type: 'number', value: s.total || '', placeholder: 'e.g. 7' });
    if (v === null) return; s.total = +v > 0 ? Math.round(+v) : null; commit();
  },
  cmenu: d => {
    const label = { list: 'list', series: 'series', universe: 'universe', cat: 'category' }[d.k];
    const coll = { list: S.lists, series: S.series, universe: S.universes }[d.k];
    openSheet(`<h2>${esc(coll ? coll[d.id]?.name : d.id)}</h2><div class="menu mt12">
      <button data-m="rename">${icon('edit')}Rename ${label}</button>
      ${d.k === 'series' ? `<button data-m="total">${icon('hash')}Number of books</button><button data-m="universe">${icon('universe')}Universe</button>` : ''}
      ${d.k === 'universe' && universeItems(d.id).length > 1 ? `<button data-m="order">${icon('sort')}Reading order</button>` : ''}
      ${d.k === 'universe' && universeProgress(d.id).books.length ? `<button data-m="mklist">${icon('listplus')}Make a reading-order list</button>` : ''}
      ${d.k === 'list' && S.lists[d.id]?.ordered && S.lists[d.id].books.length > 1 ? `<button data-m="lorder">${icon('sort')}Reorder books</button>` : ''}
      ${d.k === 'list' ? `<button data-m="ordered">${icon(S.lists[d.id]?.ordered ? 'list' : 'hash')}${S.lists[d.id]?.ordered ? 'Stop numbering (sort like the library)' : 'Make it an ordered list'}</button>` : ''}
      <button data-m="del" class="danger">${icon('trash')}Delete ${label}</button></div>
      <div class="tiny faint mt12">Deleting a ${label} never deletes the ${d.k === 'universe' ? 'series or books in it' : 'books themselves'}.</div>`,
      { mount: el => el.onclick = async e => {
        const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
        await closeSheet();
        if (m === 'total') return (await import('../actions.js')).ACTIONS.stotal({ id: d.id });
        if (m === 'universe') return universeSheet({ k: 's', id: d.id });
        if (m === 'order') return orderSheet(d.id);
        if (m === 'lorder') return listOrderSheet(d.id);
        if (m === 'ordered') {
          const l = S.lists[d.id]; l.ordered = !l.ordered; commit();
          return toast(l.ordered ? 'Numbered in the order you added the books — use Reorder to change it' : 'This list now follows your library sort');
        }
        if (m === 'mklist') {
          const u = S.universes[d.id], l = createList(u.name, true);
          l.books = [...new Set(universeProgress(d.id).parts.flatMap(x => x.k === 's' ? x.p.books : [x.b]).map(b => b.id))];   // the universe's own order
          commit(); nav.go('#/list/' + l.id);
          return toast('Ordered list made from the universe — rearrange it with Reorder');
        }
        if (m === 'rename') {
          const cur = coll ? coll[d.id].name : d.id;
          const v = await promptSheet({ title: `Rename ${label}`, value: cur });
          if (!v || !v.trim()) return;
          if (d.k === 'list') renameList(d.id, v);
          if (d.k === 'series' || d.k === 'universe') coll[d.id].name = v.trim();
          if (d.k === 'cat') { renameCategory(d.id, v); commit(); return nav.go('#/cat/' + encodeURIComponent(v.trim())); }
          commit();
        }
        if (m === 'del') {
          if (!(await confirmSheet({ title: `Delete this ${label}?`, text: d.k === 'universe' ? 'Its series and books stay in your library.' : 'Books stay in your library.', ok: 'Delete', danger: true }))) return;
          if (d.k === 'list') deleteList(d.id);
          if (d.k === 'series') deleteSeries(d.id);
          if (d.k === 'universe') deleteUniverse(d.id);
          if (d.k === 'cat') deleteCategory(d.id);
          commit(); nav.go('#/library?tab=' + ({ cat: 'cats', list: 'lists', universe: 'universes' }[d.k] || 'series'));
          toast(`${label[0].toUpperCase() + label.slice(1)} deleted`);
        }
      } });
  }
});


/* Pick the series that belong to a universe. A series sits in one universe, so picking one that's elsewhere moves it here. */
function seriesPicker(uId) {
  const rows = () => {
    const all = Object.values(S.series).sort((a, c) => a.name.localeCompare(c.name));
    return (all.length ? all.map(s => {
      const u = universeOfSeries(s.id), on = u?.id === uId, n = seriesBooks(s.id);
      return `<div class="checkrow" data-s="${s.id}"><div class="cb ${on ? 'on' : ''}">${icon('check')}</div>${stack(n)}<div class="grow" style="min-width:0"><div class="ellip" style="font-weight:650">${esc(s.name)}</div>
        <div class="tiny faint ellip">${plural(n.length, 'book')}${u && !on ? ` · now in ${esc(u.name)}` : ''}</div></div></div>`;
    }).join('') : `<div class="note">${icon('info')}<span>No series yet. Create one below, or group books into a series from a book’s page.</span></div>`)
      + `<button class="btn block mt12" data-x="new">${icon('plus')}New series</button>`;
  };
  openSheet(`<h2>Series in ${esc(S.universes[uId].name)}</h2><div class="sheet-sub">A series belongs to one universe — picking one that’s in another universe moves it here.</div>
    <div id="sp" class="mt12 spick">${rows()}</div><div class="sheetfoot"><button class="btn primary" data-x="done">Done</button></div>`,
    { mount: el => el.onclick = async e => {
      const r = e.target.closest('[data-s]');
      if (r) { const sid = r.dataset.s; setUniverse('s', sid, universeOfSeries(sid)?.id === uId ? null : uId); commit(); el.querySelector('#sp').innerHTML = rows(); return; }
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'done') closeSheet();
      if (x === 'new') {
        await closeSheet();
        const n = await promptSheet({ title: 'New series', label: 'Series name', placeholder: 'e.g. Foundation', ok: 'Create' });
        if (n && n.trim()) { const s = createSeries(n); setUniverse('s', s.id, uId); commit(); toast(`Added “${s.name}” — add its books from the series page`); }
      }
    } });
}

/* Reading order of a universe: drag series and standalone books into place, or take them out of the universe. */
function orderSheet(uId) {
  reorderSheet({
    title: 'Reading order',
    sub: `Put the series and books of ${esc(S.universes[uId].name)} in the order you want to read them — publication order, story order, or your own. Drag by the handle.`,
    rows: () => universeItems(uId).map(it => it.k === 's'
      ? { title: S.series[it.id].name, sub: `Series · ${plural(seriesBooks(it.id).length, 'book')}` }
      : { title: S.books[it.id].title, sub: `Standalone${S.books[it.id].authors.length ? ' · ' + esc(S.books[it.id].authors[0]) : ''}` }),
    move: (a, b) => moveUniverseItem(uId, a, b),
    remove: i => { const it = universeItems(uId)[i]; if (it) setUniverse(it.k, it.id, null); },
    onChange: commit, empty: 'Nothing in this universe.'
  });
}

/* An ordered list: drag books into your reading order. */
function listOrderSheet(lid) {
  reorderSheet({
    title: 'Reorder ' + S.lists[lid].name,
    sub: 'Drag books by the handle into the order you want to read them. Their place stays the same whether they’re read or not.',
    rows: () => listBooks(lid).map(b => ({ title: b.title, sub: `${esc(b.authors[0] || '')}${b.authors.length ? ' · ' : ''}${STATUS[b.status]}` })),
    move: (a, b) => moveInList(lid, a, b),
    remove: i => { const b = listBooks(lid)[i]; if (b) toggleInList(lid, b.id, false); },
    onChange: commit, empty: 'No books in this list.'
  });
}
