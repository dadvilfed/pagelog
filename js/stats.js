/* All statistics, computed from reads + progress logs.
   - "Before Pagelog" reads count toward books/pages/categories/ratings, but not time-to-read or monthly charts.
   - Pages of tracked reads are spread over the days they were actually read (progress log),
     and any pages not logged are spread evenly over the rest of the read. */
import { S, allBooks, doneReads, openRead, seriesProgress, today, addDays, daysBetween, parseYmd, ymd } from './store.js';

const yr = d => +d.slice(0, 4);
const inc = (m, k, v = 1) => { m[k] = (m[k] || 0) + v; };
const median = a => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** date → pages for every tracked read (completed or open). */
export function pagesByDay() {
  const map = {};
  for (const b of allBooks()) {
    for (const r of b.reads) {
      if (r.pre) continue;
      const logs = (b.log || []).filter(l => l.r === r.id).sort((a, c) => a.d.localeCompare(c.d));
      let logged = 0, lastD = null;
      for (const l of logs) { inc(map, l.d, l.p); logged += l.p; lastD = l.d; }
      if (r.end && b.pages) {
        const rem = b.pages - logged;
        if (rem > 0) {
          let from = lastD ? addDays(lastD, 1) : r.start;
          if (from > r.end) from = r.end;
          const n = daysBetween(from, r.end) + 1;
          const per = rem / n;
          for (let i = 0; i < n; i++) inc(map, addDays(from, i), per);
        }
      }
    }
  }
  for (const k of Object.keys(map)) if (map[k] <= 0) delete map[k];
  return map;
}

/** Days with real reading activity (logged progress or a finish date). */
function activeDays() {
  const set = {};
  for (const b of allBooks()) {
    for (const l of b.log || []) if (l.p > 0) inc(set, l.d, l.p);
    for (const r of b.reads) if (!r.pre && r.end) inc(set, r.end, 0.0001);
  }
  return set;
}

export function streaks() {
  const set = activeDays();
  const days = Object.keys(set).sort();
  let longest = 0, run = 0, prev = null;
  for (const d of days) { run = prev && daysBetween(prev, d) === 1 ? run + 1 : 1; longest = Math.max(longest, run); prev = d; }
  let cur = 0, d = today();
  if (!set[d]) d = addDays(d, -1);
  while (set[d]) { cur++; d = addDays(d, -1); }
  return { current: cur, longest, set };
}

export function availableYears() {
  const ys = new Set();
  for (const b of allBooks()) for (const r of doneReads(b)) { if (r.pre) { if (r.year) ys.add(r.year); } else ys.add(yr(r.end)); }
  for (const d of Object.keys(pagesByDay())) ys.add(yr(d));
  ys.add(new Date().getFullYear());
  return [...ys].sort((a, c) => c - a);
}

export function computeStats({ year = null } = {}) {
  const books = allBooks();
  const events = [];   // completed reads in scope
  for (const b of books) for (const r of doneReads(b)) {
    const y = r.pre ? r.year : yr(r.end);
    if (year && y !== year) continue;
    events.push({ b, r, y, pre: r.pre });
  }
  const readBooks = [...new Set(events.map(e => e.b))];
  const tracked = events.filter(e => !e.pre);

  // pages
  const pbd = pagesByDay();
  const pagesByYear = {}, pagesByMonth = {};
  for (const [d, p] of Object.entries(pbd)) { inc(pagesByYear, yr(d), p); inc(pagesByMonth, d.slice(0, 7), p); }
  let preUnknownPages = 0;
  for (const b of books) for (const r of b.reads) if (r.pre) { if (r.year) inc(pagesByYear, r.year, b.pages || 0); else preUnknownPages += b.pages || 0; }
  const pagesRead = year ? (pagesByYear[year] || 0) : Object.values(pagesByYear).reduce((a, v) => a + v, 0) + preUnknownPages;

  // books per year (all reads, incl. pre with a year) & per month (tracked only)
  const booksByYear = {}; let unknownYear = 0;
  for (const b of books) for (const r of doneReads(b)) { const y = r.pre ? r.year : yr(r.end); if (y) inc(booksByYear, y); else unknownYear++; }
  const monthKeys = [];
  if (year) for (let m = 1; m <= 12; m++) monthKeys.push(`${year}-${String(m).padStart(2, '0')}`);
  else { const d = new Date(); d.setDate(1); for (let i = 11; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); monthKeys.push(ymd(x).slice(0, 7)); } }
  const booksByMonthAll = {};
  for (const b of books) for (const r of doneReads(b)) if (!r.pre) inc(booksByMonthAll, r.end.slice(0, 7));
  const months = monthKeys.map(k => ({ k, books: booksByMonthAll[k] || 0, pages: Math.round(pagesByMonth[k] || 0) }));

  // ratings
  const rated = readBooks.filter(b => b.rating > 0);
  const avgRating = rated.length ? rated.reduce((a, b) => a + b.rating, 0) / rated.length : 0;
  const ratingHist = Array.from({ length: 10 }, (_, i) => ({ v: (i + 1) / 2, n: rated.filter(b => b.rating === (i + 1) / 2).length }));

  // time to read (tracked, completed)
  const durs = tracked.map(e => ({ e, days: daysBetween(e.r.start, e.r.end) + 1 }));
  const sumDays = durs.reduce((a, d) => a + d.days, 0);
  const sumPagesTracked = durs.reduce((a, d) => a + (d.e.b.pages || 0), 0);
  const withPages = durs.filter(d => d.e.b.pages);
  const pagesPerDay = withPages.length ? withPages.reduce((a, d) => a + d.e.b.pages, 0) / withPages.reduce((a, d) => a + d.days, 0) : 0;
  const fastest = durs.length ? durs.reduce((a, d) => d.days < a.days ? d : a) : null;
  const slowest = durs.length ? durs.reduce((a, d) => d.days > a.days ? d : a) : null;
  const fastestPace = withPages.length ? withPages.reduce((a, d) => (d.e.b.pages / d.days) > (a.e.b.pages / a.days) ? d : a) : null;

  // categories, authors, languages, formats (distinct books read in scope)
  const cats = {}; let uncategorized = 0;
  for (const b of readBooks) { if (!b.cats.length) uncategorized++; for (const c of b.cats) inc(cats, c); }
  const authors = {};
  for (const b of readBooks) for (const a of b.authors.slice(0, 2)) inc(authors, a);
  const langs = {}, formats = {};
  for (const b of readBooks) { inc(langs, b.language || '?'); inc(formats, b.format || 'Unknown'); }

  // lengths & publication
  const withP = readBooks.filter(b => b.pages);
  const avgLen = withP.length ? withP.reduce((a, b) => a + b.pages, 0) / withP.length : 0;
  const longest = withP.length ? withP.reduce((a, b) => b.pages > a.pages ? b : a) : null;
  const shortest = withP.length ? withP.reduce((a, b) => b.pages < a.pages ? b : a) : null;
  const lenBuckets = [['< 200', 0, 199], ['200–349', 200, 349], ['350–499', 350, 499], ['500–699', 500, 699], ['700+', 700, 1e9]]
    .map(([l, lo, hi]) => ({ l, n: withP.filter(b => b.pages >= lo && b.pages <= hi).length }));
  const decades = {};
  let oldest = null;
  for (const b of readBooks) {
    const y = +(String(b.published).match(/\b(1[5-9]\d\d|20\d\d)\b/) || [])[1];
    if (!y) continue;
    inc(decades, Math.floor(y / 10) * 10);
    if (!oldest || y < oldest.y) oldest = { b, y };
  }

  // series
  const series = Object.values(S.series).map(s => ({ s, p: seriesProgress(s.id) }));
  const seriesDone = series.filter(x => x.p.complete);
  const seriesActive = series.filter(x => !x.p.complete && (x.p.finished || x.p.reading));

  // global counts
  const readingNow = books.filter(b => b.status === 'reading').length;
  const toRead = books.filter(b => b.status === 'tbr').length;

  return {
    year, events, booksRead: readBooks, booksReadCount: year ? events.length : readBooks.length,
    distinctBooks: readBooks.length, reads: events.length, rereads: events.length - readBooks.length,
    preCount: events.filter(e => e.pre).length, trackedCount: tracked.length,
    pagesRead: Math.round(pagesRead), pagesByYear, booksByYear, unknownYear, months,
    avgRating, ratedCount: rated.length, ratingHist,
    avgDays: durs.length ? sumDays / durs.length : 0, medianDays: median(durs.map(d => d.days)),
    pagesPerDay, fastest, slowest, fastestPace, sumPagesTracked,
    cats, uncategorized, authors, langs, formats,
    avgLen, longest, shortest, lenBuckets, decades, oldest,
    series, seriesDone, seriesActive, readingNow, toRead, totalBooks: books.length
  };
}
