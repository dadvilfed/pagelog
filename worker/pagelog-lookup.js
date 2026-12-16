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
const VERSION = '1.0.0';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const MAX_HTML = 600_000;      // bytes of each page we read
const PAGE_TIMEOUT = 7000;     // ms per fetched page
const TOTAL_TIMEOUT = 11000;   // ms for a whole lookup
const WANT = 3;                // stop after this many pages that confirm the ISBN

/* Bookshops searched directly by ISBN. `product` finds result links on the search page; a link
   that contains the ISBN itself is always tried first. If a shop redirects straight to the
   product page, that works too. Adjust here if a shop changes its site. */
const STORES = [
  { name: 'Cărturești', search: i => `https://carturesti.ro/product/search/${i}`, product: /href="((?:https:\/\/carturesti\.ro)?\/carte\/[a-z0-9-]+-\d+)[^"]*"/gi },
  { name: 'Libris', search: i => `https://www.libris.ro/search?q=${i}`, product: /href="((?:https:\/\/www\.libris\.ro)?\/[a-z0-9-]+--p\d+\.html)"/gi },
  { name: 'Librarie.net', search: i => `https://www.librarie.net/cautare-rezultate.php?t=${i}`, product: /href="((?:https:\/\/www\.librarie\.net)?\/p\/\d+\/[a-z0-9-]+)"/gi },
  { name: 'Elefant', search: i => `https://www.elefant.ro/search?SearchTerm=${i}`, product: /href="((?:https:\/\/www\.elefant\.ro)?\/[a-z0-9-]+_[0-9a-f-]{20,})"/gi },
  { name: 'Librex', search: i => `https://www.librex.ro/catalogsearch/result/?q=${i}`, product: /href="(https:\/\/www\.librex\.ro\/[a-z0-9\/-]+\.html)"/gi },
];

/* Web search engines used to discover any page that lists the ISBN (bookshops, publishers). */
const ENGINES = [
  { name: 'DuckDuckGo', url: i => `https://html.duckduckgo.com/html/?q=${i}&kl=ro-ro`, links: html => [...html.matchAll(/uddg=([^&"]+)/g)].map(m => safeDecode(m[1])) },
  { name: 'Bing', url: i => `https://www.bing.com/search?q=${i}&setlang=ro&cc=ro`, links: html => [...html.matchAll(/<li class="b_algo"[\s\S]*?<a[^>]+href="(https?:\/\/[^"]+)"/g)].map(m => decodeEntities(m[1])) },
];
const SKIP_HOSTS = /(^|\.)(google\.|bing\.|duckduckgo\.|facebook\.|instagram\.|youtube\.|twitter\.|x\.com|pinterest\.|wikipedia\.|amazon\.|ebay\.|goodreads\.|scribd\.|openlibrary\.|archive\.org|price\.ro|compari\.ro|okazii\.ro|olx\.ro)/i;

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
        return json({ found: !!rec.title, isbn: rec.isbn || null, record: rec, sources: [{ site: siteName(page.url), url: page.url }] }, 200, origin);
      }
      if (url.pathname === '/') return json({ ok: true, name: 'pagelog-lookup', version: VERSION }, 200, origin);
      return json({ error: 'not found' }, 404, origin);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500, origin);
    }
  }
};

/* ---------------- ISBN lookup ---------------- */
async function lookupIsbn(isbn, debug) {
  const diag = [];
  const found = [];          // extracted records that confirm the ISBN
  const tried = new Set();
  let done = false;
  const deadline = Date.now() + TOTAL_TIMEOUT;

  const tryPage = async (u, via) => {
    if (done || !u) return;
    const key = u.replace(/[?#].*$/, '');
    if (tried.has(key)) return;
    tried.add(key);
    const p = await getPage(u);
    if (done) return;
    const has = p.ok && pageHasIsbn(p.html, isbn);
    if (debug) diag.push({ via, url: p.url || u, status: p.status || p.error, confirmsIsbn: has });
    if (!has) return;
    const rec = extract(p.html, p.url);
    if (!rec.title) return;
    found.push({ rec, site: siteName(p.url), url: p.url });
    if (found.length >= WANT) done = true;
  };

  const storeJobs = STORES.map(async s => {
    const p = await getPage(s.search(isbn));
    if (debug) diag.push({ via: s.name + ' search', url: s.search(isbn), status: p.status || p.error, confirmsIsbn: p.ok && pageHasIsbn(p.html, isbn) });
    if (!p.ok || done) return;
    // redirected straight to the product page?
    if (pageHasIsbn(p.html, isbn) && looksLikeProduct(p.html)) {
      const key = p.url.replace(/[?#].*$/, '');
      if (!tried.has(key)) {
        tried.add(key);
        const rec = extract(p.html, p.url);
        if (rec.title && !done) { found.push({ rec, site: s.name, url: p.url }); if (found.length >= WANT) done = true; }
        return;
      }
    }
    const base = new URL(p.url);
    const withIsbn = [...p.html.matchAll(/href="([^"]+)"/g)].map(m => m[1]).filter(h => h.includes(isbn));
    const products = [...p.html.matchAll(s.product)].map(m => m[1]);
    const cands = [...new Set([...withIsbn, ...products])].slice(0, 2).map(h => absolute(h, base));
    for (const c of cands) await tryPage(c, s.name);
  });

  const engineJobs = ENGINES.map(async e => {
    const p = await getPage(e.url(isbn));
    let links = [];
    if (p.ok) links = e.links(p.html).filter(u => /^https?:\/\//.test(u) && !SKIP_HOSTS.test(hostOf(u)));
    if (debug) diag.push({ via: e.name, status: p.status || p.error, links: links.slice(0, 6) });
    const hosts = new Set();
    const pick = [];
    for (const u of links) { const h = hostOf(u); if (!hosts.has(h)) { hosts.add(h); pick.push(u); } if (pick.length >= 4) break; }
    await Promise.all(pick.map(u => tryPage(u, e.name)));
  });

  await Promise.race([
    Promise.all([...storeJobs, ...engineJobs]),
    new Promise(r => setTimeout(r, Math.max(0, deadline - Date.now())))
  ]);
  done = true;
  const out = { isbn, found: found.length > 0, record: found.length ? consensus(found.map(f => f.rec), isbn) : null, sources: found.map(f => ({ site: f.site, url: f.url })) };
  if (debug) out.debug = diag;
  return out;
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
const looksLikeProduct = html => /"@type"\s*:\s*"(Book|Product)"|og:type"\s+content="(product|book)|pagini|Page Count|Număr pagini/i.test(html);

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
  if (!rec.isbn) { const i = (text.match(/ISBN[^\d\n]{0,12}(97[89][\d\s\-‐–]{9,16}\d)/i) || [])[1]; rec.isbn = i ? toIsbn13(i) || '' : ''; }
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
  cover: /(?:^|\n)\s*(?:tip(?:ul)?\s+(?:de\s+)?cop[ae]rt[ăa]|cop[ae]rt[ăa]|cover type|binding)\s*[:·\-–]?\s*\n?\s*([^\n·|]{3,30})/i,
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
    year: +mode(recs.map(r => r.year && String(r.year))) || null,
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
function cleanPublisher(p) { return clean(p).replace(/^editura\s+/i, '').replace(/\s*\(.*\)$/, '').replace(/\s*[-–|].*$/, ''); }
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
