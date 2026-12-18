/**
 * Pagelog Lookup — a tiny personal Cloudflare Worker.
 *
 * Google Books and Open Library miss many Romanian editions, but Romanian bookshops and
 * publishers list them with page count, publisher, year, translator and cover. A web app can't
 * read those sites from the phone (browsers block cross-site reads), so this worker does it:
 *
 *   GET /isbn/9786064029348   → book details gathered from bookshop pages that show this ISBN
 *   GET /page?url=https://…   → book details read from any book page you share into Pagelog
 *   GET /debug?isbn=…         → what each source returned (for fixing things when a site changes)
 *   GET /                     → health check
 *
 * Free plan: 100,000 requests/day. Only the ISBN or the page address you choose is sent anywhere.
 */

// Sites allowed to call this worker from a browser. Add your own if you host Pagelog elsewhere.
const ALLOWED_ORIGINS = ['https://dadvilfed.github.io', 'http://localhost:8765', 'http://localhost:8766'];
const VERSION = '1.2.1';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const MAX_HTML = 600_000;      // bytes of each page we read
const PAGE_TIMEOUT = 7000;     // ms per fetched page
const TOTAL_TIMEOUT = 11000;   // ms for a whole lookup
const WANT = 3;                // stop after this many pages that confirm the ISBN

/* Bookshops searched directly by ISBN — search addresses and product links checked by hand in
   December 2026. `product` finds result links on the search page; links containing the ISBN are tried
   first. Not listed: Cărturești (results load by script), Librarie.net and Librex (their search
   doesn't match ISBNs), Elefant (blocks servers). */
const STORES = [
  { name: 'Libris', search: i => `https://www.libris.ro/search?iv.q=${i}`, product: /href="((?:https:\/\/www\.libris\.ro)?\/carte\/[a-z0-9-]+\/\d+)"/gi },
  { name: 'BookZone', search: i => `https://bookzone.ro/cautare?term=${i}`, product: /href="((?:https:\/\/bookzone\.ro)?\/carte\/[a-z0-9-]+)"/gi },
];

/* Web search engines used to discover any page that lists the ISBN (bookshops, publishers).
   Result links are read generically (any outside link), so small markup changes don't break them. */
const ENGINES = [
  { name: 'Bing RSS', url: i => `https://www.bing.com/search?format=rss&q=${i}&setlang=ro&cc=ro`, own: /(bing|microsoft|msn|live)\.com$/ },
  { name: 'Bing', url: i => `https://www.bing.com/search?q=${i}&setlang=ro&cc=ro`, own: /(bing|microsoft|msn|live)\.com$/ },
  { name: 'DuckDuckGo', url: i => `https://html.duckduckgo.com/html/?q=${i}&kl=ro-ro`, own: /duckduckgo\.com$/ },
]
const SKIP_HOSTS = /(^|\.)(google\.|bing\.|duckduckgo\.|mojeek\.|microsoft\.|facebook\.|instagram\.|youtube\.|twitter\.|x\.com|pinterest\.|wikipedia\.|wikidata\.|amazon\.|ebay\.|goodreads\.|scribd\.|openlibrary\.|archive\.org|price\.ro|compari\.ro|okazii\.ro|olx\.ro|isbnsearch\.|isbndb\.|w3\.org|schema\.org|cloudflare\.)/i;
const MAX_ENGINE_PAGES = 6;

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin');
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ error: 'origin not allowed' }, 403, origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    const url = new URL(request.url);
    try {
      let m;
      if ((m = url.pathname.match(/^\/isbn\/([\dXx-]{10,17})$/))) {
        const isbn = toIsbn13(m[1]);
        if (!isbn) return json({ error: 'not a valid ISBN' }, 400, origin);
        return json(await lookupIsbn(isbn, false), 200, origin);
      }
      if (url.pathname === '/debug') {
        const isbn = toIsbn13(url.searchParams.get('isbn') || '');
        if (!isbn) return json({ error: 'add ?isbn=978…' }, 400, origin);
        return json(await lookupIsbn(isbn, true), 200, origin);
      }
      if (url.pathname === '/page') {
        const target = url.searchParams.get('url') || '';
        if (!/^https?:\/\/[^/]+\.[^/]+/i.test(target)) return json({ error: 'add ?url=https://…' }, 400, origin);
        const page = await getPage(target);
        if (!page.ok) return json({ found: false, error: `the page answered ${page.status || page.error}` }, 200, origin);
        const rec = extract(page.html, page.url);
        const ok = usable(rec, rec.isbn || '##');
        return json({ found: ok, version: VERSION, isbn: rec.isbn || null, record: ok ? rec : null, error: ok ? undefined : 'no book details on that page', sources: [{ site: siteName(page.url), url: page.url }] }, 200, origin);
      }
      if (url.pathname === '/') return json({ ok: true, name: 'pagelog-lookup', version: VERSION, try: '/debug?isbn=9786064029348' }, 200, origin);
      return json({ error: 'not found' }, 404, origin);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500, origin);
    }
  }
};

/* ---------------- ISBN lookup ---------------- */
async function lookupIsbn(isbn, debug) {
  const diag = [];
  const found = [];          // extracted records from pages that really are this ISBN's product page
  const tried = new Set();
  let done = false, enginePages = 0;
  const deadline = Date.now() + TOTAL_TIMEOUT;
  const note = d => { if (debug) diag.push(d); };

  // fetch a candidate product page; keep it only if the ISBN is shown as the book's own ISBN
  const tryPage = async (u, via) => {
    if (done || !u) return;
    const key = u.replace(/#.*$/, '');
    if (tried.has(key)) return;
    tried.add(key);
    const p = await getPage(u);
    if (done) return;
    if (!p.ok) return note({ via, url: u, status: p.status || p.error });
    const conf = isbnConfirmed(p.html, isbn);
    const rec = conf ? extract(p.html, p.url) : null;
    const ok = rec && usable(rec, isbn);
    note({ via, url: p.url, status: p.status, confirmsIsbn: conf, title: rec ? rec.title : pageTitle(p.html), usable: !!ok });
    if (!ok) return;
    found.push({ rec, site: siteName(p.url), url: p.url });
    if (found.length >= WANT) done = true;
  };

  const storeJobs = STORES.map(async s => {
    const searchUrl = s.search(isbn);
    const p = await getPage(searchUrl);
    if (!p.ok) return note({ via: s.name + ' search', url: searchUrl, status: p.status || p.error });
    const redirected = p.url && p.url !== searchUrl && !isSearchUrl(p.url);   // a product slug like /carte/in-cautarea-soarelui is fine
    const base = new URL(p.url || searchUrl);
    const links = resultLinks(p.html, base, isbn, s.product);
    note({ via: s.name + ' search', url: searchUrl, final: p.url, status: p.status, redirected, title: pageTitle(p.html),
           isbnLinks: links.isbn.slice(0, 3), shopPatternLinks: links.pattern.slice(0, 3), otherProductLikeLinks: links.generic.slice(0, 6) });
    if (done) return;
    if (redirected) {   // some shops jump straight to the product when the ISBN matches exactly
      const key = p.url.replace(/#.*$/, '');
      if (!tried.has(key)) {
        tried.add(key);
        if (isbnConfirmed(p.html, isbn)) {
          const rec = extract(p.html, p.url);
          if (usable(rec, isbn) && !done) { found.push({ rec, site: siteName(p.url), url: p.url }); if (found.length >= WANT) done = true; return; }
        }
      }
    }
    const best = [...new Set([...links.isbn, ...links.pattern])];
    const cands = (best.length ? best : links.generic.slice(0, 1)).slice(0, 3);
    for (const c of cands) { if (done) break; await tryPage(c, s.name); }
  });

  const engineJobs = ENGINES.map(async e => {
    const p = await getPage(e.url(isbn));
    let links = [];
    if (p.ok) links = engineLinks(p.html, e.own);
    note({ via: e.name, status: p.ok ? p.status : (p.status || p.error), title: p.ok ? pageTitle(p.html) : '', links: links.slice(0, 6) });
    const hosts = new Set();
    for (const u of links) {
      const h = hostOf(u);
      if (hosts.has(h)) continue;
      hosts.add(h);
      if (enginePages >= MAX_ENGINE_PAGES || done) break;
      enginePages++;
      await tryPage(u, e.name);
    }
  });

  await Promise.race([
    Promise.all([...storeJobs, ...engineJobs]),
    new Promise(r => setTimeout(r, Math.max(0, deadline - Date.now())))
  ]);
  done = true;
  const out = { isbn, version: VERSION, found: found.length > 0, record: found.length ? consensus(found.map(f => f.rec), isbn) : null, sources: found.map(f => ({ site: f.site, url: f.url })) };
  if (debug) out.debug = diag;
  return out;
}

/* Links on a shop's search page that may be the product: ones containing the ISBN, ones matching the
   shop's product URL pattern, and — as a fallback — internal links shaped like product pages. */
const NOT_PRODUCT = /(search|cautare|catalogsearch|rezultat|\/cont|account|login|logare|register|wishlist|favorite|\/cos|cart|checkout|categor|\/autor|\/author|\/edituri|\/editura\/|publisher|colecti|\/tag|blog|contact|despre|about|livrare|retur|termeni|politic|cookie|gdpr|faq|ajutor|help|newsletter|card-cadou|gift|\.(jpe?g|png|webp|gif|svg|css|js|pdf)(\?|$))/i;
/* A search page's address: a search query parameter or a /search, /cautare… path segment (not a word inside a book's slug). */
function isSearchUrl(u) {
  try { const x = new URL(u); return /[?&](q|t|s|query|searchterm|search|term|keyword|iv\.q)=/i.test(x.search) || /\/(search|cautare|catalogsearch|rezultate?)(?![a-z])/i.test(x.pathname); } catch { return true; }
}
function resultLinks(html, base, isbn, pattern) {
  const hrefs = [...html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)].map(m => decodeEntities(m[1]));
  const abs = h => absolute(h, base);
  const isSearch = isSearchUrl;
  const isbnL = [...new Set(hrefs.filter(h => h.includes(isbn)).map(abs))].filter(u => !isSearch(u));
  const patL = pattern ? [...new Set([...html.matchAll(pattern)].map(m => abs(decodeEntities(m[1]))))] : [];
  const count = new Map();
  for (const h of hrefs) {
    let u; try { u = new URL(h, base); } catch { continue; }
    if (u.hostname !== base.hostname) continue;
    const path = u.pathname;
    if (NOT_PRODUCT.test(path + u.search) || path.length < 12) continue;
    const slug = path.split('/').filter(Boolean).pop() || '';
    if ((slug.match(/-/g) || []).length < 2) continue;
    const k = u.origin + path;
    count.set(k, (count.get(k) || 0) + 1);
  }
  const generic = [...count.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]).filter(u => !patL.includes(u));
  return { isbn: isbnL, pattern: patL, generic };
}

/* Outside links on a search-engine results page (also unwraps DuckDuckGo and Bing redirect links). */
function engineLinks(html, ownHost) {
  const out = [];
  for (const m of html.matchAll(/uddg=([^&"']+)/g)) out.push(safeDecode(m[1]));
  for (const m of html.matchAll(/<link>\s*(https?:\/\/[^<\s]+)\s*<\/link>/gi)) out.push(decodeEntities(m[1]));
  for (const m of html.matchAll(/href\s*=\s*["'](https?:\/\/[^"']+)["']/gi)) {
    const h = decodeEntities(m[1]);
    let u; try { u = new URL(h); } catch { continue; }
    if (/bing\.com$/.test(u.hostname) && u.pathname.startsWith('/ck/')) {
      const enc = (u.searchParams.get('u') || '').replace(/^a1/, '');
      try { out.push(atob(enc.replace(/-/g, '+').replace(/_/g, '/'))); } catch {}
      continue;
    }
    out.push(h);
  }
  return [...new Set(out)].filter(u => { const h = hostOf(u); return /^https?:\/\//.test(u) && h && !ownHost.test(h) && !SKIP_HOSTS.test(h); });
}

/* ---------------- fetching ---------------- */
async function getPage(u) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), PAGE_TIMEOUT);
  try {
    const r = await fetch(u, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml', 'Accept-Language': 'ro-RO,ro;q=0.9,en;q=0.7' } });
    if (!r.ok) return { ok: false, status: r.status, url: r.url };
    const ct = r.headers.get('content-type') || '';
    if (!/html|xml/i.test(ct)) return { ok: false, status: 'not html', url: r.url };
    let html = await r.text();
    if (html.length > MAX_HTML) html = html.slice(0, MAX_HTML);
    return { ok: true, status: r.status, url: r.url || u, html };
  } catch (e) {
    return { ok: false, error: e.name === 'AbortError' ? 'timeout' : 'unreachable' };
  } finally { clearTimeout(t); }
}

/* ---------------- extraction ---------------- */
export function pageHasIsbn(html, isbn) {
  if (html.includes(isbn)) return true;
  const hyph = html.match(/97[89][\d\s\-‐–]{9,16}\d/g) || [];
  return hyph.some(h => h.replace(/\D/g, '') === isbn);
}
/* The ISBN must be shown as THIS page's book: next to an ISBN/EAN/barcode label, or in the page's
   structured product data. A search page that merely repeats your query doesn't count. */
const ISBN_LABEL = /(?:ISBN(?:[\s-]*1[03])?|EAN(?:[\s-]*13)?|GTIN(?:13)?|cod(?:ul)?(?:\s+(?:de\s+)?bare|\s+produs|\s+ISBN)?|barcode)\s*[:#·\-–]?\s*$/i;
export function isbnConfirmed(html, isbn) {
  if (!pageHasIsbn(html, isbn)) return false;
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let d; try { d = JSON.parse(m[1].trim()); } catch { continue; }
    for (const n of flattenLd(d)) {
      if (!/Book|Product/i.test([].concat(n['@type'] || []).join(' '))) continue;
      if (['isbn', 'gtin13', 'gtin', 'sku', 'mpn', 'productID'].some(k => toIsbn13(String(n[k] || '')) === isbn)) return true;
    }
  }
  if (new RegExp(`<meta[^>]+(?:book:isbn|books:isbn)[^>]+content=["'][^"']*${isbn}`, 'i').test(html)) return true;
  const text = toText(html);
  const re = new RegExp(isbn.split('').join('[\\s\\-‐–]?'), 'g');
  for (const m of text.matchAll(re)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index).replace(/[A-Z]{1,5}$/, '');   // Libris: "Cod: TRE978-…"
    if (ISBN_LABEL.test(before)) return true;
  }
  return false;
}
/* Headings of a shop's or search engine's results page ("Căutare: 978…", "Search results…", "0 rezultate", "… - Căutați").
   Matched as a heading, not as a word anywhere: "În căutarea soarelui" or "În căutarea timpului pierdut" are real books. */
const SEARCHY = /^\s*(search results|search\s*([:|–-]|$)|results for|no results|nu am g[ăa]sit|c[ăa]utare\s*([:|–-]|$|avansat|dup[ăa]|pentru)|rezultat(e|ele)?\s*([:|–-]|$|pentru|c[ăa]ut)|\d+\s+rezultat)|rezultat(e|ele)?\s+(pentru|c[ăa]ut)|results for|[|–-]\s*(c[ăa]uta[țţt]i|search)\s*$/i;
/** A record we'd show to the user: a real title (not a search heading), plus at least one real detail. */
export function usable(rec, isbn) {
  if (!rec || !rec.title) return false;
  if (SEARCHY.test(rec.title) || rec.title.replace(/\D/g, '').includes(isbn) || /^\d[\d\s-]{9,}$/.test(rec.title)) return false;
  return !!(rec.authors.length || rec.publisher || rec.pages);
}
const pageTitle = html => clean(stripTags((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '')).slice(0, 90);

export function extract(html, url) {
  const rec = { title: '', subtitle: '', originalTitle: '', authors: [], publisher: '', year: null, published: '', pages: 0, format: '', language: '', translator: '', isbn: '', cover: '', description: '' };
  // 1) schema.org JSON-LD
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data; try { data = JSON.parse(m[1].trim()); } catch { continue; }
    for (const node of flattenLd(data)) {
      const type = [].concat(node['@type'] || []).join(' ');
      if (!/Book|Product/i.test(type)) continue;
      rec.title ||= clean(node.name);
      const au = [].concat(node.author || []).map(a => clean(typeof a === 'string' ? a : a && a.name)).filter(Boolean);
      if (au.length && !rec.authors.length) rec.authors = splitPeople(au.join(', '));
      rec.publisher ||= clean(typeof node.publisher === 'string' ? node.publisher : node.publisher && node.publisher.name) || (/Book/i.test(type) ? '' : clean(node.brand && (node.brand.name || node.brand)));
      rec.pages ||= +node.numberOfPages || 0;
      rec.isbn ||= toIsbn13(String(node.isbn || node.gtin13 || node.gtin || node.sku || node.mpn || '')) || '';
      const img = [].concat(node.image || [])[0];
      rec.cover ||= typeof img === 'string' ? img : (img && img.url) || '';
      rec.description ||= clean(node.description).slice(0, 3000);
      const dp = clean(node.datePublished); if (dp) { rec.published ||= dp; rec.year ||= yearIn(dp); }
      rec.language ||= langCode(clean(node.inLanguage));
      rec.format ||= formatName(clean(node.bookFormat));
      const tr = [].concat(node.translator || []).map(t => clean(typeof t === 'string' ? t : t && t.name)).filter(Boolean);
      if (tr.length) rec.translator ||= tr.join(', ');
    }
  }
  // 2) meta tags
  const meta = {};
  for (const m of html.matchAll(/<meta\s+[^>]*>/gi)) {
    const tag = m[0];
    const k = (tag.match(/(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const v = (tag.match(/content\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (k && v != null && !(k.toLowerCase() in meta)) meta[k.toLowerCase()] = decodeEntities(v);
  }
  rec.cover ||= meta['og:image'] || meta['og:image:secure_url'] || meta['twitter:image'] || '';
  rec.isbn ||= toIsbn13(meta['book:isbn'] || meta['books:isbn'] || '') || '';
  rec.description ||= clean(meta['og:description'] || meta['description'] || '').slice(0, 3000);
  const h1 = clean(stripTags((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || ''));
  // 3) the details table, read as text lines ("Editura: Trei", or "Număr pagini" ↵ "208")
  const text = toText(html);
  const f = labelFields(text);
  if (!rec.authors.length && f.authors) rec.authors = splitPeople(f.authors);
  rec.publisher = cleanPublisher(rec.publisher || f.publisher || '');
  rec.pages ||= f.pages || 0;
  rec.year ||= f.year || null;
  rec.translator ||= f.translator || '';
  rec.format ||= formatName(f.cover || '');
  rec.language ||= langCode(f.language || '');
  rec.subtitle ||= f.subtitle || '';
  rec.originalTitle ||= f.originalTitle || '';
  if (!rec.isbn) {   // "ISBN: 978…", "EAN 978…", Libris' "Cod: ART978-…" (publisher prefix before the ISBN)
    for (const m of text.matchAll(/\b(?:ISBN|EAN|GTIN|cod(?:ul)?(?:\s+(?:de\s+)?bare|\s+produs)?)[^\d\n]{0,12}(97[89][\d\s\-‐–]{9,16}\d)/gi)) { const i = toIsbn13(m[1]); if (i) { rec.isbn = i; break; } }
  }
  // authors only in the page title? ("Title - Author, Author | Shop", "Title - Carte scrisa de Author")
  if (!rec.authors.length) {
    const t = clean(meta['og:title'] || (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    const m = t.match(/(?:carte\s+scris[ăa]\s+de|\bde)\s+([^|»]{3,80})/i) || t.match(/\s[-–]\s([^|»]{3,120}?)(?:\s*[|»]|$)/);
    if (m && !/carte|editura|libr|anticariat/i.test(m[1])) rec.authors = splitPeople(m[1]);
  }
  // title: JSON-LD > h1 > og:title (with shop name / author stripped)
  rec.title ||= h1 || cleanOgTitle(meta['og:title'] || (html.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '', rec.authors);
  rec.title = stripAuthorSuffix(rec.title, rec.authors);
  if (rec.cover) rec.cover = absolute(rec.cover, new URL(url));
  if (/logo|placeholder|no[-_]?image/i.test(rec.cover)) rec.cover = '';
  if (!rec.published && rec.year) rec.published = String(rec.year);
  return rec;
}

const LBL = {
  pages: /(?:^|\n)[^\n]{0,24}?(?:num[ăa]r(?:ul)?\s+(?:de\s+)?pagini|nr\.?\s*(?:de\s+)?pag(?:ini|\.)?|pagini|page count|number of pages|tip[ăa]rit[ăa])\s*[:·\-–]?\s*\n?\s*(\d{2,4})\b/i,
  pagesLoose: /\b(\d{2,4})\s*(?:de\s+)?pagini\b/i,
  publisher: /(?:^|\n)\s*(?:editura|editur[ăa]|publisher)\s*[:·\-–]?\s*\n?\s*([^\n·|]{2,60})/i,
  year: /(?:^|\n)[^\n]{0,10}?(?:an(?:ul)?\s+(?:apari[țţt]iei|apari[țţt]ie|public[ăa]rii)|data\s+(?:public[ăa]rii|apari[țţt]iei|apari[țţt]ie)|publishing date|publication date|data aparitie)\s*[:·\-–]?\s*\n?\s*[^\n]{0,24}?\b((?:1[5-9]|20)\d\d)\b/i,
  translator: /(?:^|\n)\s*(?:traduc[ăa]tor(?:i|ul|\(i\))?|traducere(?:\s+(?:de|din\s+\S+\s+de))?|translator)\s*[:·\-–]?\s*\n?\s*([^\n·|]{3,80})/i,
  cover: /(?:^|\n)\s*(?:tip(?:ul)?\s+(?:de\s+)?cop[ae]rt[ăa]|cop[ae]rt[ăa]|cover type|binding|edi[țţt]ie)\s*[:·\-–]?\s*\n?\s*([^\n·|]{3,30})/i,
  authors: /(?:^|\n)\s*(?:autor(?:i|ul|ii|\(i\))?|authors?)\s*[:·\-–]?\s*\n?\s*([^\n|]{3,160})/i,
  language: /(?:^|\n)\s*(?:limb[ăa]|language)\s*[:·\-–]?\s*\n?\s*([^\n·|]{3,25})/i,
  subtitle: /(?:^|\n)\s*subtitlu\s*[:·\-–]?\s*\n?\s*([^\n|]{3,160})/i,
  originalTitle: /(?:^|\n)\s*titlu(?:l)?\s+original\s*[:·\-–]?\s*\n?\s*([^\n|]{2,160})/i,
};
export function labelFields(text) {
  const g = re => { const m = text.match(re); return m ? clean(m[1]).replace(/^[·:\-–\s]+/, '') : ''; };
  const pages = +g(LBL.pages) || +g(LBL.pagesLoose) || 0;
  const yr = +g(LBL.year) || null;
  return {
    pages: pages > 3 && pages < 10000 ? pages : 0,
    year: yr && yr <= new Date().getFullYear() + 1 ? yr : null,
    publisher: g(LBL.publisher), translator: g(LBL.translator).replace(/\s*\(.*$/, ''), cover: g(LBL.cover),
    authors: g(LBL.authors), language: /origin/i.test((text.match(LBL.language) || [''])[0]) ? '' : g(LBL.language),
    subtitle: g(LBL.subtitle), originalTitle: g(LBL.originalTitle),
  };
}

/* Combine what several shops say about the same ISBN. */
export function consensus(recs, isbn) {
  const mode = arr => { const c = {}; let best = null; for (const v of arr.filter(Boolean)) { c[v] = (c[v] || 0) + 1; if (!best || c[v] > c[best]) best = v; } return best; };
  const titles = recs.map(r => r.title).filter(Boolean);
  const normT = t => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const tMode = mode(titles.map(normT));
  const title = titles.filter(t => normT(t) === tMode).sort((a, b) => diacritics(b) - diacritics(a) || a.length - b.length)[0] || titles[0] || '';
  const authors = recs.map(r => r.authors).sort((a, b) => b.length - a.length)[0] || [];
  const pagesAll = recs.map(r => r.pages).filter(Boolean);
  const covers = [...new Set(recs.map(r => r.cover).filter(Boolean))];
  return {
    isbn, title, authors,
    subtitle: recs.map(r => r.subtitle).filter(Boolean).sort((a, b) => diacritics(b) - diacritics(a))[0] || '',
    originalTitle: mode(recs.map(r => r.originalTitle)) || '',
    publisher: mode(recs.map(r => cleanPublisher(r.publisher))) || '',
    year: (ys => ys.length ? Math.min(...ys) : null)(recs.map(r => r.year).filter(Boolean)),
    published: mode(recs.map(r => r.published)) || '',
    pages: +mode(pagesAll.map(String)) || 0,
    pagesSeen: [...new Set(pagesAll)],
    format: mode(recs.map(r => r.format)) || '',
    language: mode(recs.map(r => r.language)) || '',
    translator: recs.map(r => r.translator).filter(Boolean).sort((a, b) => diacritics(b) - diacritics(a) || b.length - a.length)[0] || '',
    cover: covers[0] || '', covers,
    description: recs.map(r => r.description).filter(d => d && d.length > 40).sort((a, b) => b.length - a.length)[0] || '',
  };
}

/* ---------------- helpers ---------------- */
function flattenLd(d) { const out = []; const walk = x => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(walk); out.push(x); if (x['@graph']) walk(x['@graph']); if (x.mainEntity) walk(x.mainEntity); if (x.workExample) walk(x.workExample); }; walk(d); return out; }
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', bdquo: '„', rdquo: '”', ldquo: '“', rsquo: '’', lsquo: '‘', middot: '·', icirc: 'î', acirc: 'â', Icirc: 'Î', Acirc: 'Â', abreve: 'ă', Abreve: 'Ă' };
export function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m));
}
const stripTags = s => String(s || '').replace(/<[^>]+>/g, ' ');
const clean = s => decodeEntities(String(s ?? '')).replace(/\s+/g, ' ').trim();
const diacritics = s => (String(s).match(/[ăâîșşțţĂÂÎȘŞȚŢ]/g) || []).length;
export function toText(html) {
  return decodeEntities(html
    .replace(/<(script|style|noscript|svg|template)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|td|th|dt|dd|h[1-6]|section|article|span|label|strong|b)>/gi, m => /span|strong|b>|label/i.test(m) ? ' \n' : '\n')
    .replace(/<[^>]+>/g, ' '))
    .split('\n').map(l => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n');
}
function splitPeople(s) {
  return [...new Set(String(s).split(/\s*(?:,|;|\s&\s|\s+și\s+|\s+si\s+|\s+and\s+|\s·\s)\s*/i).map(clean).map(x => x.replace(/^(?:de|by)\s+/i, '')).filter(x => x.length > 2 && x.length < 60 && !/^\d/.test(x)))].slice(0, 8);
}
function cleanPublisher(p) {
  let s = clean(p).replace(/^editura\s+/i, '').replace(/\s*\(.*\)$/, '').replace(/\s*[-–|].*$/, '');
  if (s.length > 3 && s === s.toUpperCase() && /[A-ZĂÂÎȘȚ]{3}/.test(s)) s = s.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());   // "TREI" → "Trei"
  return s;
}
function cleanOgTitle(t, authors) { let s = clean(t).split(/\s+[|–—]\s+|\s+-\s+(?=[^-]*$)/)[0]; return stripAuthorSuffix(s, authors); }
function stripAuthorSuffix(t, authors) {
  let s = clean(t);
  for (const a of authors || []) { const re = new RegExp(`\\s*[-–—|,]\\s*${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*$`, 'i'); s = s.replace(re, ''); }
  return s.replace(/\s*[-–|]\s*(carte|editura).*$/i, '').trim();
}
function langCode(s) {
  s = String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^limba\s+/, '').trim();
  if (!s) return '';
  if (/^ro|roman/.test(s)) return 'ro'; if (/^en|engl/.test(s)) return 'en'; if (/^fr|franc|fren/.test(s)) return 'fr';
  if (/^de|germ/.test(s)) return 'de'; if (/^es|span/.test(s)) return 'es'; if (/^it|ital/.test(s)) return 'it'; if (/^hu|magh|hung/.test(s)) return 'hu';
  return s.length === 2 ? s : '';
}
function formatName(s) {
  s = String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!s) return '';
  if (/hard|cartonat(?!a\b)|cartonata|legat|hardback/.test(s) && !/necartonat/.test(s)) return 'Hardcover';
  if (/paper|brosat|necartonat|soft|flexibil/.test(s)) return 'Paperback';
  if (/e-?book|epub|pdf|digital/.test(s)) return 'eBook';
  if (/audio/.test(s)) return 'Audiobook';
  return '';
}
const yearIn = s => { const m = String(s).match(/\b((?:1[5-9]|20)\d\d)\b/); return m ? +m[1] : null; };
function absolute(h, base) { try { return new URL(decodeEntities(h), base).toString(); } catch { return h; } }
function hostOf(u) { try { return new URL(u).hostname; } catch { return ''; } }
function siteName(u) { const h = hostOf(u).replace(/^www\./, ''); return h; }
function safeDecode(s) { try { return decodeURIComponent(s); } catch { return s; } }
export function toIsbn13(s) {
  const c = String(s || '').replace(/[^\dXx]/g, '').toUpperCase();
  const chk = b => { let t = 0; for (let i = 0; i < 12; i++) t += +b[i] * (i % 2 ? 3 : 1); return String((10 - t % 10) % 10); };
  if (/^97[89]\d{10}$/.test(c)) return chk(c) === c[12] ? c : null;
  if (/^\d{9}[\dX]$/.test(c)) { let t = 0; for (let i = 0; i < 10; i++) t += (c[i] === 'X' ? 10 : +c[i]) * (10 - i); if (t % 11) return null; const b = '978' + c.slice(0, 9); return b + chk(b); }
  return null;
}
function cors(origin) {
  const h = { 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
  if (origin && ALLOWED_ORIGINS.includes(origin)) h['Access-Control-Allow-Origin'] = origin;
  return h;
}
function json(o, status, origin) {
  return new Response(JSON.stringify(o, null, 1), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) } });
}
