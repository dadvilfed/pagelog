/* Book metadata: Google Books + Open Library, merged at the edition (ISBN) level. */
import { S } from './store.js';
import { anyTo13, cleanIsbn, isValid10, to10 } from './isbn.js';

const GB = 'https://www.googleapis.com/books/v1/volumes';
const OL = 'https://openlibrary.org';

/* ---------- languages ---------- */
const MARC = { eng:'en', rum:'ro', ron:'ro', mol:'ro', fre:'fr', fra:'fr', ger:'de', deu:'de', spa:'es', ita:'it', hun:'hu',
  rus:'ru', por:'pt', pol:'pl', dut:'nl', nld:'nl', swe:'sv', jpn:'ja', chi:'zh', zho:'zh', gre:'el', ell:'el', tur:'tr',
  cze:'cs', ces:'cs', bul:'bg', srp:'sr', hrv:'hr', ukr:'uk', lat:'la', nor:'no', dan:'da', fin:'fi', ara:'ar', heb:'he',
  kor:'ko', slo:'sk', slk:'sk', slv:'sl', cat:'ca', hin:'hi', per:'fa', fas:'fa', ice:'is', isl:'is', est:'et', lav:'lv',
  lit:'lt', alb:'sq', sqi:'sq', mac:'mk', mkd:'mk', ind:'id', vie:'vi', tha:'th', wel:'cy', cym:'cy', gle:'ga', baq:'eu',
  eus:'eu', glg:'gl', epo:'eo', arm:'hy', hye:'hy', geo:'ka', kat:'ka', bel:'be', bos:'bs', afr:'af' };
const ISO2MARC = { en:'eng', ro:'rum', fr:'fre', de:'ger', es:'spa', it:'ita', hu:'hun', ru:'rus', pt:'por', pl:'pol', nl:'dut',
  sv:'swe', ja:'jpn', zh:'chi', el:'gre', tr:'tur', cs:'cze', bg:'bul', sr:'srp', hr:'hrv', uk:'ukr', la:'lat', no:'nor', da:'dan', fi:'fin' };
export const olLang = k => { if (!k) return ''; const c = String(k).split('/').pop().toLowerCase(); return MARC[c] ?? (c.length === 2 ? c : ''); };
let DN; try { DN = new Intl.DisplayNames(['en'], { type: 'language' }); } catch { DN = null; }
export const langName = c => { if (!c) return ''; try { return DN ? DN.of(c) : c.toUpperCase(); } catch { return c.toUpperCase(); } };

/* ---------- small utils ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const yearOf = s => { const m = String(s || '').match(/\b(1[4-9]\d\d|20\d\d)\b/); return m ? +m[1] : null; };
const first = v => Array.isArray(v) ? v[0] : v;
const tidy = s => String(s || '').replace(/\s+/g, ' ').replace(/\s*[\/:;,.]\s*$/, '').trim();
const stripHtml = s => String(s || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n').replace(/<[^>]+>/g, '')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\n{3,}/g, '\n\n').trim();
function pagesFrom(pagination) {
  const nums = String(pagination || '').match(/\d+/g);
  if (!nums) return 0;
  const n = Math.max(...nums.map(Number));
  return n > 0 && n < 20000 ? n : 0;
}
export function normFormat(f) {
  const s = String(f || '').toLowerCase().trim();
  if (!s) return '';
  if (/hard|cartonat|relié|gebunden/.test(s)) return 'Hardcover';
  if (/mass/.test(s)) return 'Mass-market paperback';
  if (/paper|soft|broș|bros|trade|poche/.test(s)) return 'Paperback';
  if (/e-?book|electronic|kindle|epub|digital/.test(s)) return 'eBook';
  if (/audio|cd|mp3/.test(s)) return 'Audiobook';
  return f.charAt(0).toUpperCase() + f.slice(1);
}
export function coverAt(url, size = 'M') {
  if (!url) return '';
  if (url.includes('covers.openlibrary.org')) return url.replace(/-[SML]\.jpg/, `-${size}.jpg`);
  return url;
}
function gbCover(u) {
  if (!u) return '';
  return u.replace(/^http:/, 'https:').replace(/&edge=curl/g, '');
}

/* ---------- fetch layer ---------- */
const cache = new Map();
export class ApiError extends Error {
  constructor(msg, status, src, info = {}) { super(msg); this.status = status; this.src = src; this.reason = info.reason || ''; this.gmsg = info.gmsg || ''; }
}

async function fetchJSON(url, src, { timeout = 15000, init = {}, noCache = false } = {}) {
  if (!noCache && cache.has(url)) return cache.get(url);
  const p = (async () => {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(url, { ...init, signal: ctl.signal });
      if (!r.ok) {
        // Google explains refusals in the body: keep its reason so the app can say what actually went wrong
        const info = {};
        try { const j = await r.json(); const er = j.error || {}; info.gmsg = er.message || ''; info.reason = (er.details || []).find(d => d.reason)?.reason || er.errors?.[0]?.reason || er.status || ''; } catch {}
        throw new ApiError(`${src} HTTP ${r.status}`, r.status, src, info);
      }
      return await r.json();
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(e.name === 'AbortError' ? `${src} timed out` : `${src} unreachable`, 0, src);
    } finally { clearTimeout(t); }
  })();
  if (!noCache) { cache.set(url, p); p.catch(() => cache.delete(url)); }
  return p;
}

/* Open Library asks for ≤1 req/s from anonymous clients: a small token bucket keeps us polite. */
let tokens = 3, lastT = Date.now();
async function olSlot() {
  for (;;) {
    const now = Date.now(); tokens = Math.min(3, tokens + (now - lastT) / 1000); lastT = now;
    if (tokens >= 1) { tokens -= 1; return; }
    await sleep((1 - tokens) * 1000 + 25);
  }
}
async function ol(path, params) {
  const u = new URL(OL + path);
  if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
  const url = u.toString();
  if (!cache.has(url)) await olSlot();
  try { return await fetchJSON(url, 'Open Library'); }
  catch (e) {
    if (e.status === 429) { await sleep(2200); cache.delete(url); await olSlot(); return fetchJSON(url, 'Open Library'); }
    throw e;
  }
}
/* Google Books. Browsers send only the site's origin as Referer on cross-site requests by default;
   asking for the full page URL lets API keys restricted to a path (…github.io/pagelog/*) work too. */
const GB_INIT = { referrerPolicy: 'no-referrer-when-downgrade' };
export const gbState = { keyError: null, keyFor: '', at: 0 };
export function resetKeyState() { gbState.keyError = null; gbState.keyFor = ''; gbState.at = 0; }
function gbUrl(params, path, key) {
  const u = new URL(GB + path);
  if (params) for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
  if (key) u.searchParams.set('key', key);
  return u.toString();
}
async function gb(params, path = '') {
  const key = (S.settings.gbKey || '').trim();
  const recentlyRefused = gbState.keyError && gbState.keyFor === key && Date.now() - gbState.at < 5 * 60e3;
  if (key && !recentlyRefused) {
    try {
      const r = await fetchJSON(gbUrl(params, path, key), 'Google Books', { init: GB_INIT });
      if (gbState.keyFor === key) resetKeyState();
      return r;
    } catch (e) {
      if (e.status === 0 || e.status === 404) throw e;
      Object.assign(gbState, { keyError: e, keyFor: key, at: Date.now() });   // key refused → try Google's shared keyless quota
    }
  }
  return fetchJSON(gbUrl(params, path, ''), 'Google Books', { init: GB_INIT });
}

/** Settings → "Test key": one uncached request with the key only. */
export async function testGBKey(key) {
  try {
    const r = await fetchJSON(gbUrl({ q: 'isbn:9780441013593', maxResults: 1 }, '', key.trim()), 'Google Books', { init: GB_INIT, noCache: true });
    resetKeyState();
    return { ok: true, title: r.items?.[0]?.volumeInfo?.title || null };
  } catch (e) { return { ok: false, error: e }; }
}

/* ---------- normalisers ---------- */
export function fromGB(v) {
  const i = v.volumeInfo || {};
  const ids = i.industryIdentifiers || [];
  const raw13 = ids.find(x => x.type === 'ISBN_13')?.identifier;
  const raw10 = ids.find(x => x.type === 'ISBN_10')?.identifier;
  const isbn13 = anyTo13([raw13, raw10].filter(Boolean));
  const c10 = raw10 ? cleanIsbn(raw10) : null;
  const img = i.imageLinks || {};
  const cov = gbCover(img.extraLarge || img.large || img.medium || img.small || img.thumbnail || img.smallThumbnail || '');
  return {
    key: isbn13 ? 'isbn:' + isbn13 : 'gb:' + v.id,
    isbn13, isbn10: c10 && isValid10(c10) ? c10 : (isbn13 ? to10(isbn13) : null),
    title: tidy(i.title), subtitle: tidy(i.subtitle), authors: i.authors || [],
    publisher: tidy(i.publisher).replace(/^"|"$/g, ''), published: i.publishedDate || '', year: yearOf(i.publishedDate),
    pages: i.pageCount || 0, pagesBy: i.pageCount ? { gb: i.pageCount } : {}, pagesAlt: null, format: '', language: (i.language || '').slice(0, 2).toLowerCase(),
    cover: cov, covers: cov ? [cov] : [], description: stripHtml(i.description).slice(0, 3000), subjects: i.categories || [],
    src: { gb: v.id }, sources: ['gb'], editionCount: null, workKey: null
  };
}

export function fromOLEdition(e, { authors = [], workKey = null, editionCount = null } = {}) {
  const isbn13 = anyTo13([...(e.isbn_13 || []), ...(e.isbn_10 || []), ...(e.isbn || [])]);
  const c10 = [...(e.isbn_10 || []), ...(e.isbn || [])].map(cleanIsbn).find(x => x.length === 10 && isValid10(x));
  const coverId = (e.covers || []).find(c => c > 0) || (e.cover_i > 0 ? e.cover_i : null);
  const cov = coverId ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg` : '';
  const langKey = e.languages?.[0]?.key || first(e.language);
  const pub = first(e.publish_date) || '';
  const desc = typeof e.description === 'string' ? e.description : (e.description?.value || '');
  const wk = workKey || e.works?.[0]?.key || null;
  return {
    key: isbn13 ? 'isbn:' + isbn13 : 'ol:' + e.key,
    isbn13, isbn10: c10 || (isbn13 ? to10(isbn13) : null),
    title: tidy(e.title), subtitle: tidy(e.subtitle), authors,
    publisher: tidy(first(e.publishers) || first(e.publisher) || ''), published: pub, year: yearOf(pub),
    pages: e.number_of_pages || pagesFrom(e.pagination) || 0, pagesAlt: null,
    pagesBy: (e.number_of_pages || pagesFrom(e.pagination)) ? { ol: e.number_of_pages || pagesFrom(e.pagination) } : {},
    format: normFormat(e.physical_format), language: olLang(langKey),
    cover: cov, covers: cov ? [cov] : [], description: desc.slice(0, 3000), subjects: [],
    src: { ol: e.key, olWork: wk }, sources: ['ol'], editionCount, workKey: wk
  };
}

/** Merge two records of the SAME edition. Page counts that disagree are kept side by side. */
function mergeInto(a, b) {
  for (const f of ['title', 'subtitle', 'publisher', 'format', 'language', 'description', 'isbn10', 'isbn13', 'workKey', 'translator', 'originalTitle'])
    if (!a[f] && b[f]) a[f] = b[f];
  if (b.published && (!a.published || (b.published.length > a.published.length && yearOf(b.published) === yearOf(a.published)))) a.published = b.published;
  a.year = a.year || b.year;
  if (!a.authors.length && b.authors.length) a.authors = b.authors;
  a.pagesBy = { ...(b.pagesBy || {}), ...(a.pagesBy || {}) };
  // printed page counts: library catalogue first, then bookshops, then Google (often the ebook count)
  a.pages = a.pagesBy.ol || a.pagesBy.ro || a.pagesBy.gb || a.pages || b.pages || 0;
  a.pagesAlt = new Set(Object.values(a.pagesBy)).size > 1 ? { ...a.pagesBy } : null;
  const covs = [...b.covers, ...a.covers];
  a.covers = [...new Set(covs)];
  if (b.cover && b.sources.includes('ol')) a.cover = b.cover; else if (!a.cover) a.cover = b.cover;
  a.subjects = [...new Set([...(a.subjects || []), ...(b.subjects || [])])].slice(0, 12);
  a.src = { ...a.src, ...Object.fromEntries(Object.entries(b.src).filter(([, v]) => v)) };
  a.sources = [...new Set([...a.sources, ...b.sources])];
  if (b.roSites) a.roSites = [...new Set([...(a.roSites || []), ...b.roSites])];
  a.editionCount = Math.max(a.editionCount || 0, b.editionCount || 0) || null;
  if (a.isbn13) a.key = 'isbn:' + a.isbn13;
  return a;
}
const clone = e => ({ ...e, roSites: e.roSites ? [...e.roSites] : undefined, pagesBy: { ...(e.pagesBy || {}) }, covers: [...e.covers], sources: [...e.sources], src: { ...e.src }, authors: [...e.authors], subjects: [...(e.subjects || [])] });
export function mergeEds(list) {
  const map = new Map(), out = [];
  for (const e of list) {
    if (!e) continue;
    const k = e.isbn13 ? 'isbn:' + e.isbn13 : e.key;
    if (map.has(k)) mergeInto(map.get(k), e);
    else { const c = clone(e); map.set(k, c); out.push(c); }
  }
  return out;
}

/* ---------- public API ---------- */
const OL_SEARCH_FIELDS = 'key,title,author_name,first_publish_year,edition_count,cover_i,subject,editions,editions.key,editions.title,editions.subtitle,editions.isbn,editions.publisher,editions.publish_date,editions.language,editions.cover_i,editions.number_of_pages';

/**
 * Exact-edition lookup by ISBN-13. Calls onUpdate(partial) as each source answers.
 * Resolves { exact: Ed|null, close: Ed[], errors: {gb?, ol?} }.
 */
export async function lookupIsbn(isbn13, onUpdate = () => {}) {
  const res = { exact: null, close: [], errors: {}, pending: 2, roChecked: false };
  const parts = [];
  const emit = () => {
    const merged = mergeEds(parts.filter(p => p.isbn13 === isbn13));
    res.exact = merged[0] || null;
    onUpdate({ ...res });
  };
  const gbP = gb({ q: 'isbn:' + isbn13, maxResults: 10 })
    .then(r => {
      for (const v of r.items || []) {
        const e = fromGB(v);
        if (e.isbn13 === isbn13) parts.unshift(e); else if (!res.close.find(c => c.key === e.key)) res.close.push(e);
      }
    })
    .catch(e => { res.errors.gb = e; })
    .finally(() => { res.pending--; emit(); });
  const olP = Promise.all([
    ol(`/isbn/${isbn13}.json`).catch(e => { if (e.status === 404) return null; throw e; }),
    ol('/search.json', { q: 'isbn:' + isbn13, fields: 'key,title,author_name,edition_count,subject', limit: 1 }).catch(() => null)
  ]).then(([ed, s]) => {
    if (!ed) return;
    const doc = s?.docs?.[0];
    let authors = doc?.author_name || [];
    const e = fromOLEdition(ed, { authors, workKey: doc?.key || ed.works?.[0]?.key, editionCount: doc?.edition_count || null });
    if (doc?.subject) e.subjects = doc.subject.slice(0, 8);
    if (!e.isbn13) e.isbn13 = isbn13;
    parts.push(e);
  }).catch(e => { res.errors.ol = e; })
    .finally(() => { res.pending--; emit(); });
  // Romanian bookshops (via your lookup service): straight away for Romanian/Moldovan ISBNs,
  // otherwise only when neither catalogue knows the ISBN.
  const roJob = () => {
    res.pending++; emit();
    return roLookup(isbn13)
      .then(r => { res.roChecked = true; res.roVersion = r?.version || '1.0.0'; if (r?.found && roUsable(r.record, isbn13)) parts.push(fromRO(r, isbn13)); })
      .catch(e => { res.errors.ro = e; })
      .finally(() => { res.pending--; emit(); });
  };
  const jobs = [gbP, olP];
  if (lookupUrl() && isRomanianIsbn(isbn13)) jobs.push(roJob());
  await Promise.all(jobs);
  if (lookupUrl() && !isRomanianIsbn(isbn13) && !res.exact) await roJob();
  return res;
}

/* ---------- your bookshop lookup service (Cloudflare Worker) ---------- */
export const isRomanianIsbn = i => /^978(973|606|9975)/.test(i);
export const LATEST_WORKER = '1.2.1';
/* Headings of a shop's or search engine's results page ("Căutare: 978…", "Search results…", "0 rezultate", "… - Căutați").
   Matched as a heading, not as a word anywhere: "În căutarea soarelui" or "În căutarea timpului pierdut" are real books. */
const SEARCHY = /^\s*(search results|search\s*([:|–-]|$)|results for|no results|nu am g[ăa]sit|c[ăa]utare\s*([:|–-]|$|avansat|dup[ăa]|pentru)|rezultat(e|ele)?\s*([:|–-]|$|pentru|c[ăa]ut)|\d+\s+rezultat)|rezultat(e|ele)?\s+(pentru|c[ăa]ut)|results for|[|–-]\s*(c[ăa]uta[țţt]i|search)\s*$/i;
/** Guard against a shop's search page being read as a book (older lookup service versions did this). */
export function roUsable(rec, isbn = '') {
  if (!rec || !rec.title) return false;
  if (SEARCHY.test(rec.title) || (isbn && rec.title.replace(/\D/g, '').includes(isbn)) || /^\d[\d\s-]{9,}$/.test(rec.title)) return false;
  return !!((rec.authors || []).length || rec.publisher || rec.pages);
}
export const olderThan = (v, w) => { const a = String(v || '0').split('.').map(Number), b = w.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) < (b[i] || 0); } return false; };
export const lookupUrl = () => (S.settings.lookupUrl || '').trim().replace(/\/+$/, '');
export function roLookup(isbn13) {
  const base = lookupUrl(); if (!base) return Promise.resolve(null);
  return fetchJSON(`${base}/isbn/${isbn13}`, 'Bookshop lookup', { timeout: 16000, noCache: true });
}
export function importPage(url) {
  const base = lookupUrl(); if (!base) return Promise.reject(new ApiError('No lookup service set up', -1, 'Bookshop lookup'));
  return fetchJSON(`${base}/page?url=${encodeURIComponent(url)}`, 'Bookshop lookup', { timeout: 16000, noCache: true });
}
export function testLookup(base) {
  return fetchJSON(`${base.trim().replace(/\/+$/, '')}/isbn/9786064029348`, 'Bookshop lookup', { timeout: 16000, noCache: true });
}
export function fromRO(res, fallbackIsbn = null) {
  const r = res.record || {};
  const isbn13 = anyTo13([r.isbn, res.isbn, fallbackIsbn].filter(Boolean));
  const sites = (res.sources || []).map(s => s.site);
  return {
    key: isbn13 ? 'isbn:' + isbn13 : 'ro:' + ((res.sources || [])[0]?.url || r.title),
    isbn13, isbn10: isbn13 ? to10(isbn13) : null,
    title: tidy(r.title), subtitle: tidy(r.subtitle), authors: r.authors || [],
    publisher: r.publisher || '', published: r.published || (r.year ? String(r.year) : ''), year: r.year || yearOf(r.published),
    pages: r.pages || 0, pagesBy: r.pages ? { ro: r.pages } : {}, pagesAlt: null,
    format: r.format || '', language: r.language || '', translator: r.translator || '', originalTitle: r.originalTitle || '',
    cover: r.cover || '', covers: r.covers?.length ? r.covers : (r.cover ? [r.cover] : []),
    description: (r.description || '').slice(0, 3000), subjects: [],
    src: { ro: (res.sources || []).map(s => s.url) }, sources: ['ro'], roSites: sites, editionCount: null, workKey: null
  };
}

/** Free-text search across both catalogues. Results are editions; OL ones know their work + edition count. */
export async function searchText(q, { lang = '' } = {}, onUpdate = () => {}) {
  const res = { items: [], errors: {}, pending: 2 };
  let gbItems = [], olItems = [];
  const emit = () => {
    const withIsbn = e => e.isbn13 ? 0 : 1;
    const merged = mergeEds([...gbItems, ...olItems]);
    merged.sort((a, b) => withIsbn(a) - withIsbn(b));
    res.items = merged;
    onUpdate({ ...res });
  };
  const gbP = gb({ q, maxResults: 30, printType: 'books', langRestrict: lang || undefined })
    .then(r => { gbItems = (r.items || []).map(fromGB); })
    .catch(e => { res.errors.gb = e; })
    .finally(() => { res.pending--; emit(); });
  const marc = lang ? ISO2MARC[lang] : '';
  const olP = ol('/search.json', { q: marc ? `${q} language:${marc}` : q, fields: OL_SEARCH_FIELDS, limit: 20, lang: lang || undefined })
    .then(r => {
      olItems = (r.docs || []).map(doc => {
        const ed = doc.editions?.docs?.[0];
        const e = ed
          ? fromOLEdition(ed, { authors: doc.author_name || [], workKey: doc.key, editionCount: doc.edition_count })
          : fromOLEdition({ key: doc.key, title: doc.title, cover_i: doc.cover_i }, { authors: doc.author_name || [], workKey: doc.key, editionCount: doc.edition_count });
        if (!ed) { e.key = 'olw:' + doc.key; e.workOnly = true; e.src = { olWork: doc.key }; }
        e.firstYear = doc.first_publish_year || null;
        e.subjects = (doc.subject || []).slice(0, 8);
        return e;
      });
    })
    .catch(e => { res.errors.ol = e; })
    .finally(() => { res.pending--; emit(); });
  await Promise.all([gbP, olP]);
  return res;
}

/** Find the Open Library work for an edition (for the "other editions" browser). */
export async function resolveWork(ed) {
  if (ed.src?.olWork) return ed.src.olWork;
  if (ed.workKey) return ed.workKey;
  try {
    if (ed.isbn13) {
      const r = await ol('/search.json', { q: 'isbn:' + ed.isbn13, fields: 'key', limit: 1 });
      if (r.docs?.[0]) return r.docs[0].key;
    }
    const q = [ed.title && `title:(${ed.title})`, ed.authors?.[0] && `author:(${ed.authors[0]})`].filter(Boolean).join(' ');
    if (!q) return null;
    const r = await ol('/search.json', { q, fields: 'key', limit: 1 });
    return r.docs?.[0]?.key || null;
  } catch { return null; }
}

/** Editions of a work: Open Library's edition list + Google Books volumes with the same title/author. */
export async function workEditions(workKey, { title = '', author = '', offset = 0, withGB = true } = {}) {
  const out = { items: [], total: 0, errors: {}, title, authors: author ? [author] : [] };
  const tasks = [];
  let olEds = [], gbEds = [];
  if (workKey) {
    tasks.push((async () => {
      try {
        const [eds, work] = await Promise.all([
          ol(`${workKey}/editions.json`, { limit: 100, offset }),
          offset ? null : ol(`${workKey}.json`).catch(() => null)
        ]);
        let authors = out.authors;
        if (work) {
          out.title = out.title || work.title;
          if (!authors.length && work.authors?.length) {
            const names = await Promise.all(work.authors.slice(0, 3).map(a => ol(`${a.author?.key || a.key}.json`).then(x => x.name).catch(() => null)));
            authors = names.filter(Boolean); out.authors = authors;
          }
        }
        out.total = eds.size || (eds.entries || []).length;
        olEds = (eds.entries || []).map(e => fromOLEdition(e, { authors, workKey }));
      } catch (e) { out.errors.ol = e; }
    })());
  }
  if (withGB && !offset && title) {
    const q = `intitle:"${title.replace(/"/g, '')}"` + (author ? `+inauthor:"${author.replace(/"/g, '')}"` : '');
    tasks.push(gb({ q, maxResults: 40, printType: 'books' })
      .then(r => { gbEds = (r.items || []).map(fromGB).filter(e => e.isbn13); })
      .catch(e => { out.errors.gb = e; }));
  }
  await Promise.all(tasks);
  out.items = mergeEds([...olEds, ...gbEds]);
  for (const e of out.items) if (!e.authors.length) e.authors = out.authors;
  out.items.sort((a, b) => (b.year || 0) - (a.year || 0));
  return out;
}

/**
 * Fill in an edition before adding it: full Google volume (description, larger cover),
 * full Open Library edition (pages, format, language), and cross-check the other source by ISBN.
 */
export async function enrich(ed) {
  const parts = [ed];
  const jobs = [];
  if (ed.src?.gb) jobs.push(gb(null, '/' + ed.src.gb).then(v => parts.push(fromGB(v))).catch(() => {}));
  else if (ed.isbn13) jobs.push(gb({ q: 'isbn:' + ed.isbn13, maxResults: 5 }).then(r => {
    for (const v of r.items || []) { const e = fromGB(v); if (e.isbn13 === ed.isbn13) parts.push(e); }
  }).catch(() => {}));
  const olKey = ed.src?.ol;
  const olJob = (olKey ? ol(`${olKey}.json`) : ed.isbn13 ? ol(`/isbn/${ed.isbn13}.json`) : Promise.resolve(null))
    .then(async e => {
      if (!e) return;
      let authors = ed.authors?.length ? ed.authors : [];
      if (!authors.length) {
        const keys = (e.authors || []).map(a => a.key).slice(0, 3);
        if (keys.length) authors = (await Promise.all(keys.map(k => ol(`${k}.json`).then(x => x.name).catch(() => null)))).filter(Boolean);
      }
      const n = fromOLEdition(e, { authors, workKey: ed.src?.olWork || ed.workKey });
      if (ed.isbn13 && !n.isbn13) n.isbn13 = ed.isbn13;
      parts.push(n);
    }).catch(() => {});
  jobs.push(olJob);
  await Promise.all(jobs);
  const same = parts.filter(p => !ed.isbn13 || !p.isbn13 || p.isbn13 === ed.isbn13);
  const merged = mergeEds(same.map(p => ({ ...p, isbn13: p.isbn13 || ed.isbn13, key: ed.key })));
  const m = merged[0];
  // keep the original's choices where it had them
  if (ed.workOnly) m.workOnly = !m.isbn13 && !m.src.ol && !m.src.gb;
  return m;
}
