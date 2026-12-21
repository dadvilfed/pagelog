/* Library: books (with filters/sort), lists, series, categories. */
import { S, commit, allBooks, isRead, pct, lastFinishedKey, listBooks, seriesProgress, createList, createSeries, addCategory, allCategories,
  universeProgress, universeOfSeries, createUniverse } from '../store.js';
import { esc, icon, cover, stars, fmtNum, fmtRating, plural, emptyState, openSheet, closeSheet, setSheet, promptSheet, catColor, STATUS } from '../ui.js';
import { actions, nav } from '../actions.js';
import { bcard } from './home.js';

const st = { tab: 'books', status: 'all', q: '' };
const SORTS = [['added', 'Recently added'], ['updated', 'Recently active'], ['finished', 'Date finished'], ['title', 'Title'], ['author', 'Author'], ['rating', 'Rating'], ['pages', 'Length'], ['published', 'Publication year']];

export function sortBooks(list, how = S.settings.sort) {
  const by = {
    added: (a, b) => b.added.localeCompare(a.added),
    updated: (a, b) => (b.updated || '').localeCompare(a.updated || ''),
    finished: (a, b) => lastFinishedKey(b).localeCompare(lastFinishedKey(a)) || b.added.localeCompare(a.added),
    title: (a, b) => a.title.localeCompare(b.title),
    author: (a, b) => (lastName(a) || '~').localeCompare(lastName(b) || '~') || a.title.localeCompare(b.title),
    rating: (a, b) => b.rating - a.rating || a.title.localeCompare(b.title),
    pages: (a, b) => b.pages - a.pages,
    published: (a, b) => (+(b.published.match(/\d{4}/) || [0])[0]) - (+(a.published.match(/\d{4}/) || [0])[0])
  }[how] || ((a, b) => 0);
  return [...list].sort(by);
}
const lastName = b => (b.authors[0] || '').split(' ').pop();

export function brow(b, { lead = '', tag = '' } = {}) {
  const meta = tag ? [tag] : [];
  if (b.status === 'reading') meta.push(`<span class="tg reading">${pct(b)}%</span>`);
  else meta.push(`<span class="tg ${b.status}">${STATUS[b.status]}</span>`);
  if (b.reads.some(r => r.pre)) meta.push('<span class="tg pre">pre-app</span>');
  return `<a class="brow" href="#/book/${b.id}">${lead}${cover(b, { size: 'S' })}<div class="grow" style="min-width:0">
    <div class="t clamp2">${esc(b.title)}</div><div class="s ellip">${esc(b.authors.join(', '))}</div>
    <div class="row mt8" style="gap:6px">${meta.join('')}${b.rating ? stars(b.rating, { ro: true }) : ''}<span class="tiny faint" style="margin-left:auto">${b.pages ? fmtNum(b.pages) + ' p' : ''}</span></div>
    ${b.status === 'reading' ? `<div class="bar thin mt8"><i style="width:${pct(b)}%"></i></div>` : ''}</div></a>`;
}

export function bookCollection(list, { emptyHtml = '' } = {}) {
  if (!list.length) return emptyHtml;
  return S.settings.view === 'rows' ? list.map(b => brow(b)).join('') : `<div class="grid">${list.map(b => bcard(b)).join('')}</div>`;
}

export function statusPills(books, cur, act = 'libst') {
  const n = s => s === 'all' ? books.length : books.filter(b => b.status === s).length;
  return `<div class="pills">${[['all', 'All'], ['reading', 'Reading'], ['tbr', 'To read'], ['finished', 'Finished']]
    .map(([k, l]) => `<button class="pill ${cur === k ? 'on' : ''}" data-a="${act}" data-v="${k}">${k !== 'all' ? `<span class="dot ${k}" style="box-shadow:none;width:7px;height:7px"></span>` : ''}${l}<span class="c">${n(k)}</span></button>`).join('')}</div>`;
}

export function stack(books) {
  const bs = books.slice(0, 3);
  return `<div class="stack">${bs.length ? bs.map(b => cover(b, { size: 'S' })).join('') : `<div class="ph">${icon('plus')}</div>`}</div>`;
}

export function seriesCard(s, p, { uni = true } = {}) {
  const u = uni && universeOfSeries(s.id);
  return `<a class="coll" href="#/series/${s.id}">${stack(p.books)}<div class="grow" style="min-width:0"><div class="t ellip">${esc(s.name)}${p.complete ? ` <span class="tg ok" style="vertical-align:3px">Complete</span>` : ''}</div>
    <div class="s">${p.finished} of ${p.total} read${p.missing ? ` · ${p.missing} not in library` : ''}</div>
    ${u ? `<div class="uin">${icon('universe')}${esc(u.name)}</div>` : ''}
    <div class="bars"><div class="bl">${icon('book')}<div class="bar thin done"><i style="width:${p.pctBooks}%"></i></div>${p.pctBooks}%</div>
    ${p.pagesTotal ? `<div class="bl">${icon('hash')}<div class="bar thin"><i style="width:${p.pctPages}%"></i></div>${fmtNum(p.pagesRead)}/${p.missing ? '~' : ''}${fmtNum(p.pagesEst)} p</div>` : ''}</div></div></a>`;
}

/** A universe as a card: covers from each of its parts, what it holds, books and pages read. */
export function universeCard(u, p) {
  const covers = p.parts.map(x => x.k === 's' ? x.p.books[0] : x.b).filter(Boolean);
  const holds = [p.seriesCount ? plural(p.seriesCount, 'series', 'series') : '', p.standalone ? `${p.standalone} standalone` : ''].filter(Boolean).join(' · ') || 'Empty';
  return `<a class="coll" href="#/universe/${u.id}">${stack(covers)}<div class="grow" style="min-width:0"><div class="t ellip">${esc(u.name)}${p.complete ? ` <span class="tg ok" style="vertical-align:3px">Complete</span>` : ''}</div>
    <div class="s">${holds}${p.total ? ` · ${p.finished} of ${p.total} read` : ''}</div>
    ${p.total ? `<div class="bars"><div class="bl">${icon('book')}<div class="bar thin done"><i style="width:${p.pctBooks}%"></i></div>${p.pctBooks}%</div>
    ${p.pagesTotal ? `<div class="bl">${icon('hash')}<div class="bar thin"><i style="width:${p.pctPages}%"></i></div>${fmtNum(p.pagesRead)}/${p.missing ? '~' : ''}${fmtNum(p.pagesEst)} p</div>` : ''}</div>` : ''}</div></a>`;
}

export function render(ctx) {
  if (ctx.query.st) { st.tab = 'books'; st.status = ctx.query.st; history.replaceState(history.state, '', '#/library'); }
  if (ctx.query.tab) { st.tab = ctx.query.tab; history.replaceState(history.state, '', '#/library'); }
  const books = allBooks();
  const top = `<div class="pagetitle">Library</div><div class="row" style="gap:8px">
    ${st.tab === 'books' ? `<button class="iconbtn" data-a="libsort" aria-label="Sort">${icon('sort')}</button><button class="iconbtn" data-a="libview" aria-label="View">${icon(S.settings.view === 'rows' ? 'grid' : 'rows')}</button>` : ''}</div>`;
  const tabs = `<div class="seg libtabs">${[['books', 'Books'], ['lists', 'Lists'], ['series', 'Series'], ['universes', 'Universes'], ['cats', 'Categories']]
    .map(([k, l]) => `<button class="${st.tab === k ? 'on' : ''}" data-a="libtab" data-v="${k}">${l}</button>`).join('')}</div>`;
  let body = '';
  if (st.tab === 'books') {
    const q = st.q.toLowerCase();
    let list = books.filter(b => st.status === 'all' || b.status === st.status)
      .filter(b => !q || (b.title + ' ' + b.subtitle + ' ' + b.authors.join(' ') + ' ' + (b.isbn13 || '') + ' ' + b.publisher).toLowerCase().includes(q));
    list = sortBooks(list);
    body = `${tabs}
      <div class="searchbox mt12" style="padding:2px 6px 2px 14px">${icon('search')}<input id="libq" placeholder="Filter by title, author, ISBN" value="${esc(st.q)}"></div>
      <div class="mt12">${statusPills(books, st.status)}</div>
      <div class="row mt12 tiny faint"><span class="grow">${plural(list.length, 'book')} · ${SORTS.find(s => s[0] === S.settings.sort)?.[1]}</span></div>
      <div class="mt12" id="libres">${bookCollection(list, { emptyHtml: books.length ? emptyState('search', 'No matches', 'Try another filter.') : emptyState('book', 'No books yet', 'Add your first book from the Add tab.', `<a class="btn primary" href="#/add">${icon('plus')}Add a book</a>`) })}</div>`;
  } else if (st.tab === 'lists') {
    const lists = Object.values(S.lists).sort((a, c) => c.created.localeCompare(a.created));
    body = `${tabs}<button class="btn block mt12" data-a="newlist">${icon('listplus')}New list</button><div class="mt12">` +
      (lists.length ? lists.map(l => {
        const bs = listBooks(l.id); const done = bs.filter(isRead).length;
        const pr = bs.length ? Math.round(done / bs.length * 100) : 0;
        return `<a class="coll" href="#/list/${l.id}">${stack(bs)}<div class="grow" style="min-width:0"><div class="t ellip">${esc(l.name)}</div>
          <div class="s">${l.ordered ? `<span class="ordtag">${icon('hash')}Ordered</span> · ` : ''}${plural(bs.length, 'book')} · ${done} read${bs.some(b => b.status === 'reading') ? ` · ${bs.filter(b => b.status === 'reading').length} reading` : ''}</div>
          <div class="bars"><div class="bl"><div class="bar thin done"><i style="width:${pr}%"></i></div>${pr}%</div></div></div></a>`;
      }).join('') : emptyState('list', 'No lists yet', 'Make lists like “Summer 2027”, “Romanian classics” or “Gifts to read” — each book keeps its own status.')) + '</div>';
  } else if (st.tab === 'series') {
    const ser = Object.values(S.series).map(s => ({ s, p: seriesProgress(s.id) }))
      .sort((a, c) => (a.p.complete - c.p.complete) || (c.p.finished - a.p.finished) || a.s.name.localeCompare(c.s.name));
    body = `${tabs}<button class="btn block mt12" data-a="newseries">${icon('plus')}New series</button><div class="mt12">` +
      (ser.length ? ser.map(({ s, p }) => seriesCard(s, p)).join('')
        : emptyState('series', 'No series yet', 'Group books into a series from a book’s page (Organize → Series), or create one here and add books to it.')) + '</div>';
  } else if (st.tab === 'universes') {
    const us = Object.values(S.universes).map(u => ({ u, p: universeProgress(u.id) }))
      .sort((a, c) => (a.p.complete - c.p.complete) || (c.p.finished - a.p.finished) || a.u.name.localeCompare(c.u.name));
    body = `${tabs}<button class="btn block mt12" data-a="newuniverse">${icon('plus')}New universe</button><div class="mt12">` +
      (us.length ? us.map(({ u, p }) => universeCard(u, p)).join('')
        : emptyState('universe', 'No universes yet', 'A universe groups series set in the same world — prequels, sequels and spin-offs, or series an author later joined into one, like Asimov’s Robot, Empire and Foundation books. Standalone books can join too.')) + '</div>';
  } else {
    const cats = allCategories();
    const used = cats.map(c => ({ c, bs: books.filter(b => b.cats.includes(c)) })).filter(x => x.bs.length).sort((a, b) => b.bs.length - a.bs.length);
    const unused = cats.filter(c => !used.find(u => u.c === c));
    const unc = books.filter(b => !b.cats.length).length;
    body = `${tabs}<div class="row mt12"><button class="btn grow" data-a="newcat">${icon('plus')}New category</button><a class="btn" href="#/settings#cats">${icon('sliders')}Manage</a></div>
      <div class="catgrid mt12">${used.map(({ c, bs }) => { const r = bs.filter(isRead).length; return `<a class="cat" href="#/cat/${encodeURIComponent(c)}" style="--cc:${catColor(c, S.categories)}"><b class="ellip">${esc(c)}</b><span>${plural(bs.length, 'book')} · ${r} read</span><div class="bar thin"><i style="width:${bs.length ? r / bs.length * 100 : 0}%"></i></div></a>`; }).join('')}</div>
      ${!used.length ? emptyState('tag', 'No categories in use', 'Open a book and tap Organize → Categories to tag it as Sci-Fi, Fantasy, Crime, or your own categories.') : ''}
      ${unc && used.length ? `<div class="note mt12">${icon('info')}<span>${plural(unc, 'book')} without a category.</span></div>` : ''}
      ${unused.length ? `<div class="section-label">Available</div><div class="chips">${unused.map(c => `<a class="chip" href="#/cat/${encodeURIComponent(c)}">${esc(c)}</a>`).join('')}</div>` : ''}`;
  }
  return { top, body };
}

/* New list: a name, and whether it keeps your own numbered order (a reading order) or follows the library sort. */
function newListSheet() {
  let ordered = false, name = '';
  const draw = () => setSheet(`<h2>New list</h2>
    <div class="field mt16"><label>Name</label><input class="input" id="ln" placeholder="e.g. Foundation — chronological order" value="${esc(name)}" autocomplete="off"></div>
    <div class="toggle" data-x="ord"><div class="tx"><b>Ordered list</b><span>Numbered, in the order you set — a reading order. Books keep their place whether they’re read or not.</span></div><div class="sw acc ${ordered ? 'on' : ''}"></div></div>
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="ok">Create</button></div>`);
  openSheet('', { mount: el => {
    el.oninput = e => { if (e.target.id === 'ln') name = e.target.value; };
    el.onkeydown = e => { if (e.target.id === 'ln' && e.key === 'Enter') el.querySelector('[data-x="ok"]').click(); };
    el.onclick = async e => {
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'ord') { ordered = !ordered; draw(); }
      if (x === 'cancel') closeSheet();
      if (x === 'ok') {
        if (!name.trim()) { el.querySelector('#ln').focus(); return; }
        const l = createList(name, ordered); commit(); await closeSheet(); nav.go('#/list/' + l.id);
      }
    };
  } });
  draw(); setTimeout(() => document.getElementById('ln')?.focus(), 60);
}

export function mount(root) {
  const tabs = root.querySelector('.libtabs'), on = tabs?.querySelector('.on');
  if (tabs && on && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = on.offsetLeft - (tabs.clientWidth - on.offsetWidth) / 2;
  const q = root.querySelector('#libq');
  if (q) q.oninput = () => {
    st.q = q.value;
    const books = allBooks(), qq = st.q.toLowerCase();
    const list = sortBooks(books.filter(b => st.status === 'all' || b.status === st.status)
      .filter(b => !qq || (b.title + ' ' + b.subtitle + ' ' + b.authors.join(' ') + ' ' + (b.isbn13 || '') + ' ' + b.publisher).toLowerCase().includes(qq)));
    root.querySelector('#libres').innerHTML = bookCollection(list, { emptyHtml: emptyState('search', 'No matches', 'Try another filter.') });
  };
}

actions({
  libtab: d => { st.tab = d.v; window.dispatchEvent(new Event('pl:rerender')); },
  libst: d => { st.status = d.v; window.dispatchEvent(new Event('pl:rerender')); },
  libview: () => { S.settings.view = S.settings.view === 'rows' ? 'grid' : 'rows'; commit(); },
  libsort: () => openSheet(`<h2>Sort by</h2><div class="menu mt12">${SORTS.map(([k, l]) => `<button data-s="${k}" class="${S.settings.sort === k ? 'on' : ''}">${S.settings.sort === k ? icon('check') : icon('sort')}${l}</button>`).join('')}</div>`,
    { mount: el => el.onclick = async e => { const s = e.target.closest('[data-s]'); if (!s) return; S.settings.sort = s.dataset.s; await closeSheet(); commit(); } }),
  newlist: () => newListSheet(),
  newseries: async () => { const n = await promptSheet({ title: 'New series', label: 'Series name', placeholder: 'e.g. The Witcher', ok: 'Create' }); if (n && n.trim()) { const s = createSeries(n); commit(); nav.go('#/series/' + s.id); } },
  newuniverse: async () => { const n = await promptSheet({ title: 'New universe', label: 'Universe name', placeholder: 'e.g. Asimov’s Foundation universe', ok: 'Create' }); if (n && n.trim()) { const u = createUniverse(n); commit(); nav.go('#/universe/' + u.id); } },
  newcat: async () => { const n = await promptSheet({ title: 'New category', label: 'Name', placeholder: 'e.g. Romanian literature', ok: 'Add' }); if (n && n.trim()) { const c = addCategory(n); commit(); nav.go('#/cat/' + encodeURIComponent(c)); } }
});
