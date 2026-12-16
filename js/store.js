/* Pagelog state: one object in localStorage, plus all the domain operations. */
import { to10 } from './isbn.js';

const KEY = 'pagelog.v1';

export const PRESET_CATS = [
  'Fiction', 'Literary Fiction', 'Classics', 'Sci-Fi', 'Fantasy', 'Crime', 'Mystery', 'Thriller', 'Horror',
  'Romance', 'Historical Fiction', 'Young Adult', 'Non-fiction', 'Biography & Memoir', 'History', 'Science',
  'Philosophy', 'Psychology', 'Self-help', 'Poetry', 'Drama', 'Essays', 'Comics & Graphic Novels', 'Travel'
];

/* ---------- dates & ids ---------- */
export const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => ymd(new Date());
export const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);
export const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
export const uid = (p = '') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);

/* ---------- state ---------- */
function blank() {
  return {
    v: 1, books: {}, lists: {}, series: {}, categories: [...PRESET_CATS],
    settings: { gbKey: '', lang: '', goal: 0, view: 'grid', sort: 'added', startedAt: today() }
  };
}

function migrate(d) {
  const b = blank();
  d = d && typeof d === 'object' ? d : b;
  d.v = 1;
  d.settings = { ...b.settings, ...(d.settings || {}) };
  d.books = d.books || {}; d.lists = d.lists || {}; d.series = d.series || {};
  if (!Array.isArray(d.categories)) d.categories = b.categories;
  for (const bk of Object.values(d.books)) {
    bk.reads = bk.reads || []; bk.log = bk.log || []; bk.cats = bk.cats || []; bk.covers = bk.covers || [];
    bk.authors = bk.authors || []; bk.src = bk.src || {}; bk.page = bk.page || 0; bk.rating = bk.rating || 0;
    bk.status = bk.status || 'tbr';
  }
  for (const l of Object.values(d.lists)) l.books = (l.books || []).filter(id => d.books[id]);
  return d;
}

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return migrate(JSON.parse(raw));
  } catch (e) { console.error('load failed', e); }
  return blank();
}

export const S = load();
const listeners = [];
export const onChange = fn => listeners.push(fn);

export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { console.error(e); alert('Pagelog could not save — device storage may be full. Export a backup from Settings.'); }
}
export function commit() { save(); listeners.forEach(f => f()); }

export function replaceState(data) {
  const d = migrate(JSON.parse(JSON.stringify(data)));
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, d);
  commit();
}
export function resetAll() { replaceState(blank()); }

/* ---------- book helpers ---------- */
export const allBooks = () => Object.values(S.books);
export const getBook = id => S.books[id];
export const findByIsbn = isbn13 => isbn13 ? allBooks().find(b => b.isbn13 === isbn13) : null;
export const authorStr = b => (b.authors || []).join(', ');
export const openRead = b => b.reads.find(r => !r.pre && !r.end);
export const doneReads = b => b.reads.filter(r => r.pre || r.end);
export const isRead = b => doneReads(b).length > 0;
export const pct = b => b.pages ? Math.min(100, Math.round((b.page / b.pages) * 100)) : 0;
const touch = b => { b.updated = new Date().toISOString(); };

/** Sort key for "when was this finished": ISO date, approx year for pre-app, '' if unknown. */
export function lastFinishedKey(b) {
  let k = '';
  for (const r of doneReads(b)) {
    const v = r.end || (r.year ? `${r.year}-07-01` : '0000-00-00');
    if (v > k) k = v;
  }
  return k;
}

export function addBook(ed, { listId = null, cats = [] } = {}) {
  const id = uid('b');
  const now = new Date().toISOString();
  const b = {
    id, isbn13: ed.isbn13 || null, isbn10: ed.isbn10 || (ed.isbn13 ? to10(ed.isbn13) : null),
    title: ed.title || 'Untitled', subtitle: ed.subtitle || '', authors: ed.authors || [],
    publisher: ed.publisher || '', published: ed.published || '', pages: ed.pages || 0, pagesAlt: ed.pagesAlt || null,
    format: ed.format || '', language: ed.language || '', cover: ed.cover || '', covers: ed.covers || [],
    description: ed.description || '', src: ed.src || {}, subjects: ed.subjects || [],
    translator: ed.translator || '', originalTitle: ed.originalTitle || '',
    status: 'tbr', page: 0, rating: 0, reads: [], log: [], cats: [...cats], series: null,
    added: now, updated: now
  };
  S.books[id] = b;
  if (listId && S.lists[listId]) S.lists[listId].books.push(id);
  return b;
}

/** Swap in a different edition while keeping all tracking data. */
export function replaceEdition(b, ed) {
  const keep = ['id', 'status', 'page', 'rating', 'reads', 'log', 'cats', 'series', 'added'];
  const fields = ['isbn13', 'isbn10', 'title', 'subtitle', 'authors', 'publisher', 'published', 'pages', 'pagesAlt',
    'format', 'language', 'cover', 'covers', 'description', 'src', 'subjects', 'translator', 'originalTitle'];
  for (const f of fields) if (!keep.includes(f)) b[f] = ed[f] ?? (Array.isArray(b[f]) ? [] : (typeof b[f] === 'number' ? 0 : ''));
  if (!b.isbn10 && b.isbn13) b.isbn10 = to10(b.isbn13);
  if (b.pages && b.page > b.pages) b.page = b.pages;
  touch(b);
}

export function updateDetails(b, patch) { Object.assign(b, patch); if (b.pages && b.page > b.pages) b.page = b.pages; touch(b); }

export function removeBook(b) {
  const snap = { book: JSON.parse(JSON.stringify(b)), lists: Object.values(S.lists).filter(l => l.books.includes(b.id)).map(l => [l.id, l.books.indexOf(b.id)]) };
  for (const l of Object.values(S.lists)) l.books = l.books.filter(x => x !== b.id);
  delete S.books[b.id];
  return snap;
}
export function restoreBook(snap) {
  S.books[snap.book.id] = snap.book;
  for (const [lid, idx] of snap.lists) if (S.lists[lid]) S.lists[lid].books.splice(idx, 0, snap.book.id);
}

/* ---------- reading status ---------- */
function fixStatus(b) {
  if (openRead(b)) b.status = 'reading';
  else if (b.status === 'reading') b.status = isRead(b) ? 'finished' : 'tbr';
  else if (b.status === 'finished' && !isRead(b)) b.status = 'tbr';
}

export function startReading(b, date = today()) {
  if (!openRead(b)) {
    b.reads.push({ id: uid('r'), start: date, end: null, pre: false, year: null });
    b.page = 0;
  }
  b.status = 'reading';
  touch(b);
}

/** Back to "to read": drops the in-progress read (its progress log too). Past reads are kept. */
export function moveToTbr(b) {
  const r = openRead(b);
  if (r) { b.reads = b.reads.filter(x => x !== r); b.log = b.log.filter(l => l.r !== r.id); }
  b.page = 0; b.status = 'tbr'; touch(b);
}

/**
 * Mark finished. pre=true → a "before Pagelog" read with an optional approximate year and no dates.
 * Otherwise closes the open read (or creates one) with start/end dates.
 */
export function finishBook(b, { pre = false, year = null, start = null, end = today() } = {}) {
  const r = openRead(b);
  if (pre) {
    if (r) { b.reads = b.reads.filter(x => x !== r); b.log = b.log.filter(l => l.r !== r.id); }
    b.reads.push({ id: uid('r'), start: null, end: null, pre: true, year: year ? +year : null });
  } else {
    const rr = r || { id: uid('r'), start: start || end, end: null, pre: false, year: null };
    if (!r) b.reads.push(rr);
    if (start) rr.start = start;
    if (rr.start > end) rr.start = end;
    rr.end = end;
  }
  if (b.pages) b.page = b.pages;
  b.status = 'finished';
  touch(b);
}

export function addPastRead(b, { pre, year, start, end }) {
  b.reads.push(pre ? { id: uid('r'), start: null, end: null, pre: true, year: year ? +year : null }
                   : { id: uid('r'), start: start || end, end, pre: false, year: null });
  if (b.status === 'tbr' && !openRead(b)) b.status = 'finished';
  touch(b);
}

export function updateRead(b, rid, patch) {
  const r = b.reads.find(x => x.id === rid); if (!r) return;
  if (patch.pre) { r.pre = true; r.start = null; r.end = null; r.year = patch.year ? +patch.year : null; b.log = b.log.filter(l => l.r !== r.id); }
  else {
    const wasOpen = !r.pre && !r.end;
    r.pre = false; r.year = null;
    if ('start' in patch) r.start = patch.start || r.start;
    if ('end' in patch) r.end = wasOpen && !patch.end ? null : (patch.end || r.end);
    if (!r.start) r.start = r.end || today();
    if (r.end && r.start > r.end) r.start = r.end;
  }
  fixStatus(b); touch(b);
}

export function deleteRead(b, rid) {
  b.reads = b.reads.filter(r => r.id !== rid);
  b.log = b.log.filter(l => l.r !== rid);
  if (!openRead(b) && b.status === 'reading') b.page = 0;
  fixStatus(b); touch(b);
}

/** Set current page; logs the delta against today's date for stats/streaks. */
export function setPage(b, p) {
  p = Math.max(0, Math.round(+p || 0));
  if (b.pages) p = Math.min(p, b.pages);
  const delta = p - b.page;
  if (!delta) return 0;
  let r = openRead(b);
  if (!r) { startReading(b); r = openRead(b); }
  const d = today();
  const last = b.log[b.log.length - 1];
  if (last && last.d === d && last.r === r.id) { last.p += delta; if (!last.p) b.log.pop(); }
  else b.log.push({ d, p: delta, r: r.id });
  b.page = p; touch(b);
  return delta;
}

export function setRating(b, v) { b.rating = Math.max(0, Math.min(5, Math.round(v * 2) / 2)); touch(b); }

/* ---------- lists ---------- */
export function createList(name) {
  const id = uid('l');
  S.lists[id] = { id, name: name.trim() || 'Untitled list', books: [], created: new Date().toISOString() };
  return S.lists[id];
}
export const renameList = (id, name) => { if (S.lists[id] && name.trim()) S.lists[id].name = name.trim(); };
export const deleteList = id => { delete S.lists[id]; };
export function toggleInList(lid, bid, on) {
  const l = S.lists[lid]; if (!l) return;
  const has = l.books.includes(bid);
  if (on === undefined) on = !has;
  if (on && !has) l.books.push(bid);
  if (!on && has) l.books = l.books.filter(x => x !== bid);
}
export const listsOf = bid => Object.values(S.lists).filter(l => l.books.includes(bid));
export const listBooks = lid => (S.lists[lid]?.books || []).map(id => S.books[id]).filter(Boolean);

/* ---------- series ---------- */
export function createSeries(name, total = null) {
  const id = uid('s');
  S.series[id] = { id, name: name.trim() || 'Untitled series', total: total ? +total : null, created: new Date().toISOString() };
  return S.series[id];
}
export const seriesBooks = sid => allBooks().filter(b => b.series?.id === sid)
  .sort((a, c) => (a.series.n ?? 999) - (c.series.n ?? 999) || a.title.localeCompare(c.title));
export function setBookSeries(b, sid, n) {
  if (!sid) b.series = null;
  else {
    if (n === undefined || n === null || n === '') {
      const nums = seriesBooks(sid).filter(x => x.id !== b.id).map(x => x.series.n || 0);
      n = nums.length ? Math.floor(Math.max(...nums)) + 1 : 1;
    }
    b.series = { id: sid, n: +n };
  }
  touch(b);
}
export function deleteSeries(sid) { for (const b of seriesBooks(sid)) b.series = null; delete S.series[sid]; }

/** Series progress: books + pages (partial pages of books in progress count). */
export function seriesProgress(sid) {
  const s = S.series[sid]; const books = seriesBooks(sid);
  const total = Math.max(s?.total || 0, books.length);
  const finished = books.filter(isRead).length;
  const reading = books.filter(b => b.status === 'reading').length;
  const pagesTotal = books.reduce((a, b) => a + (b.pages || 0), 0);
  const pagesRead = books.reduce((a, b) => a + (isRead(b) ? (b.pages || 0) : (b.status === 'reading' ? b.page : 0)), 0);
  const missing = Math.max(0, total - books.length);
  const known = books.filter(b => b.pages);
  // books not in the library yet are estimated at the series' average length
  const pagesEst = pagesTotal + (missing && known.length ? Math.round(missing * pagesTotal / known.length) : 0);
  return { books, total, finished, reading, pagesTotal, pagesEst, pagesRead, missing,
    pctBooks: total ? Math.round(finished / total * 100) : 0,
    pctPages: pagesEst ? Math.round(pagesRead / pagesEst * 100) : 0,
    complete: total > 0 && finished >= total };
}

/* ---------- categories ---------- */
export function toggleCat(b, name) { b.cats = b.cats.includes(name) ? b.cats.filter(c => c !== name) : [...b.cats, name]; touch(b); }
export function addCategory(name) {
  name = name.trim(); if (!name) return null;
  const ex = S.categories.find(c => c.toLowerCase() === name.toLowerCase());
  if (ex) return ex;
  S.categories.push(name); return name;
}
export function renameCategory(oldN, newN) {
  newN = newN.trim(); if (!newN || oldN === newN) return;
  S.categories = S.categories.map(c => c === oldN ? newN : c).filter((c, i, a) => a.indexOf(c) === i);
  for (const b of allBooks()) if (b.cats.includes(oldN)) b.cats = [...new Set(b.cats.map(c => c === oldN ? newN : c))];
}
export function deleteCategory(name) {
  S.categories = S.categories.filter(c => c !== name);
  for (const b of allBooks()) b.cats = b.cats.filter(c => c !== name);
}
/** Categories in use but missing from the list (e.g. after a restore) are kept visible. */
export const allCategories = () => [...new Set([...S.categories, ...allBooks().flatMap(b => b.cats)])];
