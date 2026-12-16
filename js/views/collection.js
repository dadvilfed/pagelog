/* Detail pages for a list, a series, or a category. */
import { S, commit, allBooks, isRead, listBooks, seriesBooks, seriesProgress, toggleInList, renameList, deleteList,
  setBookSeries, deleteSeries, toggleCat, renameCategory, deleteCategory, pct } from '../store.js';
import { esc, icon, cover, fmtNum, plural, emptyState, openSheet, closeSheet, promptSheet, confirmSheet, toast, catColor, STATUS } from '../ui.js';
import { actions, nav } from '../actions.js';
import { pickerSheet } from './sheets.js';
import { bookCollection, statusPills, sortBooks, brow } from './library.js';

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
    const shown = sortBooks(books.filter(b => st.status === 'all' || b.status === st.status));
    return {
      top: `${backBtn}<div class="grow"></div><button class="iconbtn" data-a="cmenu" data-k="list" data-id="${id}">${icon('more')}</button>`,
      body: `<div class="colhead"><div class="lbl">List</div><h1>${esc(l.name)}</h1></div>
        ${books.length ? summary(books) : ''}
        <button class="btn block mt12" data-a="cadd" data-k="list" data-id="${id}">${icon('plus')}Add books from library</button>
        ${books.length ? `<div class="mt16">${statusPills(books, st.status, 'cst')}</div>` : ''}
        <div class="mt12">${bookCollection(shown, { emptyHtml: emptyState('list', books.length ? 'Nothing here' : 'Empty list', books.length ? 'No books with this status.' : 'Add books from your library, or from a book’s page (Organize → Lists).') })}</div>`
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
      body: `<div class="colhead"><div class="lbl">Series</div><h1>${esc(s.name)}</h1></div>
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
    if (d.k === 'list') pickerSheet({ title: 'Add to ' + S.lists[d.id].name, isOn: b => S.lists[d.id].books.includes(b.id), onToggle: b => toggleInList(d.id, b.id) });
    if (d.k === 'series') pickerSheet({ title: 'Add to ' + S.series[d.id].name, sub: 'Books are numbered in the order you pick them.', isOn: b => b.series?.id === d.id, onToggle: b => setBookSeries(b, b.series?.id === d.id ? null : d.id) });
    if (d.k === 'cat') pickerSheet({ title: 'Tag as ' + d.id, isOn: b => b.cats.includes(d.id), onToggle: b => toggleCat(b, d.id) });
  },
  stotal: async d => {
    const s = S.series[d.id];
    const v = await promptSheet({ title: 'Books in this series', sub: 'Including ones you don’t own — used for series progress.', type: 'number', value: s.total || '', placeholder: 'e.g. 7' });
    if (v === null) return; s.total = +v > 0 ? Math.round(+v) : null; commit();
  },
  cmenu: d => {
    const label = { list: 'list', series: 'series', cat: 'category' }[d.k];
    openSheet(`<h2>${esc(d.k === 'list' ? S.lists[d.id]?.name : d.k === 'series' ? S.series[d.id]?.name : d.id)}</h2><div class="menu mt12">
      <button data-m="rename">${icon('edit')}Rename ${label}</button>
      ${d.k === 'series' ? `<button data-m="total">${icon('hash')}Number of books</button>` : ''}
      <button data-m="del" class="danger">${icon('trash')}Delete ${label}</button></div>
      <div class="tiny faint mt12">Deleting a ${label} never deletes the books themselves.</div>`,
      { mount: el => el.onclick = async e => {
        const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
        await closeSheet();
        if (m === 'total') return (await import('../actions.js')).ACTIONS.stotal({ id: d.id });
        if (m === 'rename') {
          const cur = d.k === 'list' ? S.lists[d.id].name : d.k === 'series' ? S.series[d.id].name : d.id;
          const v = await promptSheet({ title: `Rename ${label}`, value: cur });
          if (!v || !v.trim()) return;
          if (d.k === 'list') renameList(d.id, v);
          if (d.k === 'series') S.series[d.id].name = v.trim();
          if (d.k === 'cat') { renameCategory(d.id, v); commit(); return nav.go('#/cat/' + encodeURIComponent(v.trim())); }
          commit();
        }
        if (m === 'del') {
          if (!(await confirmSheet({ title: `Delete this ${label}?`, text: 'Books stay in your library.', ok: 'Delete', danger: true }))) return;
          if (d.k === 'list') deleteList(d.id);
          if (d.k === 'series') deleteSeries(d.id);
          if (d.k === 'cat') deleteCategory(d.id);
          commit(); nav.go('#/library?tab=' + (d.k === 'cat' ? 'cats' : d.k === 'list' ? 'lists' : 'series'));
          toast(`${label[0].toUpperCase() + label.slice(1)} deleted`);
        }
      } });
  }
});
