/* Every edition of a work — pick the exact one (or swap a library book to another edition). */
import { S, commit, getBook, replaceEdition, findByIsbn } from '../store.js';
import { workEditions, resolveWork, langName } from '../api.js';
import { esc, icon, fmtNum, emptyState, confirmSheet, toast } from '../ui.js';
import { actions, nav } from '../actions.js';
import { edCard, getEd, preview } from './add.js';

const st = { sig: '', work: null, title: '', author: '', isbn: '', book: '', items: [], total: 0, offset: 0, loading: false, errors: {}, lang: '', fmt: '', isbnOnly: false };

async function load(more = false) {
  st.loading = true; paint();
  if (!st.work) st.work = await resolveWork({ title: st.title, authors: st.author ? [st.author] : [], isbn13: st.isbn || null });
  const off = more ? st.offset + 100 : 0;
  const r = await workEditions(st.work, { title: st.title, author: st.author, offset: off, withGB: !more });
  const seen = new Set(st.items.map(e => e.key));
  st.items = more ? [...st.items, ...r.items.filter(e => !seen.has(e.key))] : r.items;
  st.items.sort((a, b) => (b.year || 0) - (a.year || 0));
  st.total = r.total; st.offset = off; st.errors = r.errors;
  if (!more) { st.title = r.title || st.title; if (!st.author && r.authors[0]) st.author = r.authors[0]; }
  st.loading = false; paint();
}

function listHtml() {
  if (st.loading && !st.items.length) return `<div class="skel"></div><div class="skel"></div><div class="loadrow"><div class="spinner"></div>Loading editions…</div>`;
  if (!st.items.length) return emptyState('editions', 'No editions found', st.work ? 'The catalogues list no editions for this work.' : 'Couldn’t match this book to a work in Open Library. Try searching by ISBN instead.');
  const langs = {}, fmts = {};
  for (const e of st.items) { langs[e.language || '?'] = (langs[e.language || '?'] || 0) + 1; if (e.format) fmts[e.format] = (fmts[e.format] || 0) + 1; }
  const shown = st.items.filter(e => (!st.lang || (e.language || '?') === st.lang) && (!st.fmt || e.format === st.fmt) && (!st.isbnOnly || e.isbn13));
  const book = st.book && getBook(st.book);
  const pills = `<div class="pills"><button class="pill ${!st.lang ? 'on' : ''}" data-a="edlang" data-v="">All languages<span class="c">${st.items.length}</span></button>
      ${Object.entries(langs).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<button class="pill ${st.lang === k ? 'on' : ''}" data-a="edlang" data-v="${k}">${k === '?' ? 'Unknown' : esc(langName(k))}<span class="c">${n}</span></button>`).join('')}</div>
    <div class="pills mt8"><button class="pill ${st.isbnOnly ? 'on' : ''}" data-a="edisbn">${icon('barcode')}Has ISBN</button>
      ${Object.entries(fmts).map(([k, n]) => `<button class="pill ${st.fmt === k ? 'on' : ''}" data-a="edfmt" data-v="${esc(k)}">${esc(k)}<span class="c">${n}</span></button>`).join('')}</div>`;
  return `${pills}<div class="tiny faint mt12">${fmtNum(shown.length)} shown${st.total > st.items.length ? ` · ${fmtNum(st.total)} editions in Open Library` : ''} · newest first</div><div class="mt12">` +
    shown.map(e => edCard(e, { act: 'edpick', tags: book && e.isbn13 && e.isbn13 === book.isbn13 ? '<span class="tg ok">Current edition</span>' : '' })).join('') + '</div>' +
    (st.total > st.offset + 100 ? `<button class="btn block mt8" data-a="edmore" ${st.loading ? 'disabled' : ''}>${st.loading ? 'Loading…' : 'Load more editions'}</button>` : '') +
    (st.errors.gb ? `<div class="note warn mt8">${icon('alert')}<span>Google Books wasn't available, so only Open Library editions are listed.</span></div>` : '');
}
const paint = () => { const el = document.getElementById('edl'); if (el) el.innerHTML = listHtml(); const h = document.getElementById('edh'); if (h) h.innerHTML = headHtml(); };
const headHtml = () => `<div class="lbl">${st.book ? 'Change edition' : 'Editions'}</div><h1>${esc(st.title || 'Editions')}</h1><div class="muted small mt8">${esc(st.author)}</div>`;

export function render(ctx) {
  const q = ctx.query;
  const sig = [q.work, q.title, q.author, q.isbn, q.book].join('|');
  if (sig !== st.sig) {
    Object.assign(st, { sig, work: q.work || null, title: q.title || '', author: q.author || '', isbn: q.isbn || '', book: q.book || '', items: [], total: 0, offset: 0, errors: {}, lang: '', fmt: '', isbnOnly: false });
    queueMicrotask(() => load());
  }
  return {
    top: `<button class="iconbtn" data-a="cback">${icon('back')}</button>`,
    body: `<div class="colhead" id="edh">${headHtml()}</div>
      ${st.book ? `<div class="note mt12">${icon('info')}<span>Pick the edition you actually own. Your status, progress, ratings and reads are kept.</span></div>` : ''}
      <div id="edl" class="mt16">${listHtml()}</div>`
  };
}

actions({
  edlang: d => { st.lang = d.v; paint(); },
  edfmt: d => { st.fmt = st.fmt === d.v ? '' : d.v; paint(); },
  edisbn: () => { st.isbnOnly = !st.isbnOnly; paint(); },
  edmore: () => load(true),
  edpick: d => {
    const e = getEd(d.k); if (!e) return;
    const book = st.book && getBook(st.book);
    if (!book) return preview(e);
    preview(e, { pickLabel: 'Use this edition', onPick: async full => {
      const dup = full.isbn13 && findByIsbn(full.isbn13);
      if (dup && dup.id !== book.id) { toast('That edition is already in your library as another book'); return; }
      replaceEdition(book, full); commit();
      if (window.__navDepth > 0) history.back(); else nav.go('#/book/' + book.id);
      toast('Edition updated');
    } });
  }
});
