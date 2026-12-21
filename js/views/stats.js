/* Stats page. */
import { S, today, universeProgress } from '../store.js';
import { computeStats, availableYears, pagesByDay, streaks } from '../stats.js';
import { bars, donut, hbars, heatmap } from '../charts.js';
import { esc, icon, cover, fmtNum, fmtDays, fmtRating, plural, emptyState, MONTHS, CAT_COLORS, catColor, langName } from '../ui.js';
import { actions } from '../actions.js';

const st = { year: null, mMetric: 'books', yMetric: 'books' };

const kpi = (v, l, cls = '', em = '') => `<div class="kpi ${cls}"><b>${v}</b><span>${l}</span>${em ? `<em>${em}</em>` : ''}</div>`;
const rec = (label, b, val) => b ? `<a class="rec" href="#/book/${b.id}">${cover(b, { size: 'S' })}<div style="min-width:0"><span>${label}</span><b class="clamp2">${esc(b.title)}</b><em>${val}</em></div></a>` : '';
const toggle = (key, cur) => `<span class="seg sm" style="width:120px;display:inline-flex;padding:3px"><button class="${cur === 'books' ? 'on' : ''}" data-a="smetric" data-k="${key}" data-v="books">Books</button><button class="${cur === 'pages' ? 'on' : ''}" data-a="smetric" data-k="${key}" data-v="pages">Pages</button></span>`;

export function render() {
  const years = availableYears();
  const s = computeStats({ year: st.year });
  const top = `<div class="pagetitle">Stats</div>`;
  const pills = `<div class="pills">${[null, ...years].map(y => `<button class="pill ${st.year === y ? 'on' : ''}" data-a="syear" data-v="${y || ''}">${y || 'All time'}</button>`).join('')}</div>`;
  if (!s.events.length && !s.pagesRead) {
    return { top, body: pills + `<div class="mt16">${emptyState('stats', st.year ? `Nothing finished in ${st.year}` : 'No stats yet', 'Finish a book — or add books you read before Pagelog — and your stats will build up here.')}</div>` };
  }
  const goal = +S.settings.goal || 0;
  const thisYear = new Date().getFullYear();

  // KPIs
  const kpis = `<div class="kpis">
    ${kpi(fmtNum(s.booksReadCount), st.year ? 'Books read' : 'Books read', 'done', s.rereads ? `incl. ${plural(s.rereads, 're-read')}` : (st.year === thisYear && goal ? `goal ${goal}` : ''))}
    ${kpi(fmtNum(s.pagesRead), 'Pages read', '', s.booksReadCount ? `~${fmtNum(s.pagesRead / Math.max(1, s.booksReadCount))} per book` : '')}
    ${kpi(s.avgRating ? s.avgRating.toFixed(2) : '–', 'Avg rating', 'star', s.ratedCount ? `${s.ratedCount} rated` : '')}
    ${kpi(s.avgDays ? fmtNum(Math.round(s.avgDays)) : '–', 'Days / book', 'acc', s.avgDays ? `median ${fmtNum(Math.round(s.medianDays))}` : 'tracked reads')}
    ${kpi(s.pagesPerDay ? (s.pagesPerDay >= 10 ? fmtNum(s.pagesPerDay) : s.pagesPerDay.toFixed(1)) : '–', 'Pages / day', '', 'while reading')}
    ${kpi(fmtNum(s.seriesDone.length), 'Series done', 'pre', s.seriesActive.length ? `${s.seriesActive.length} in progress` : '')}
  </div>
  <div class="tiny faint mt8">${s.preCount ? `${plural(s.preCount, 'read')} from before Pagelog included · ` : ''}${s.trackedCount ? `${plural(s.trackedCount, 'tracked read')}` : 'No tracked reads yet'} · ${fmtNum(s.readingNow)} reading now · ${fmtNum(s.toRead)} to read</div>`;

  // goal
  let goalCard = '';
  if (goal && (st.year === thisYear)) {
    const frac = Math.min(1, s.booksReadCount / goal);
    goalCard = `<div class="chart"><h3>${thisYear} goal<span class="muted">${s.booksReadCount} / ${goal}</span></h3><div class="bar done mt12" style="height:10px"><i style="width:${frac * 100}%"></i></div></div>`;
  }

  // months
  const mData = s.months.map(m => ({ label: st.year ? MONTHS[+m.k.slice(5) - 1].slice(0, 1) : MONTHS[+m.k.slice(5) - 1].slice(0, 3), value: st.mMetric === 'books' ? m.books : m.pages, hi: m.k === today().slice(0, 7) }));
  const monthChart = `<div class="chart"><h3>${st.year ? `Month by month` : 'Last 12 months'}${toggle('m', st.mMetric)}</h3>${bars(mData, { color: st.mMetric === 'books' ? 'var(--done)' : 'var(--accent)', hiColor: st.mMetric === 'books' ? '#9ae0bd' : 'var(--accent2)' })}
    <div class="tiny faint">Tracked reads only — books read before Pagelog have no month.</div></div>`;

  // years (all-time view)
  let yearChart = '';
  if (!st.year) {
    const src = st.yMetric === 'books' ? s.booksByYear : s.pagesByYear;
    const ys = Object.keys(src).map(Number).filter(Boolean);
    if (ys.length) {
      const min = Math.min(...ys), max = Math.max(thisYear, ...ys);
      let list = []; for (let y = min; y <= max; y++) list.push(y);
      let earlier = 0;
      if (list.length > 14) { const cut = list.slice(0, list.length - 14); earlier = cut.reduce((a, y) => a + (src[y] || 0), 0); list = list.slice(-14); }
      const data = [...(earlier ? [{ label: 'earlier', value: Math.round(earlier), dim: true }] : []), ...list.map(y => ({ label: "'" + String(y).slice(2), value: Math.round(src[y] || 0), hi: y === thisYear }))];
      yearChart = `<div class="chart"><h3>Year by year${toggle('y', st.yMetric)}</h3>${bars(data, { color: st.yMetric === 'books' ? 'var(--done)' : 'var(--accent)', hiColor: st.yMetric === 'books' ? '#9ae0bd' : 'var(--accent2)' })}
        ${s.unknownYear && st.yMetric === 'books' ? `<div class="tiny faint">+ ${plural(s.unknownYear, 'book')} read before Pagelog with no year</div>` : ''}</div>`;
    }
  }

  // categories
  let catCard = '';
  const catEntries = Object.entries(s.cats).sort((a, b) => b[1] - a[1]);
  if (catEntries.length) {
    const topC = catEntries.slice(0, 7), rest = catEntries.slice(7).reduce((a, [, n]) => a + n, 0);
    const data = topC.map(([l, v]) => ({ label: l, value: v, color: catColor(l, S.categories) }));
    if (rest) data.push({ label: 'Other', value: rest, color: '#55525A' });
    catCard = `<div class="chart"><h3>Categories<span class="muted">${s.uncategorized ? `${s.uncategorized} uncategorised` : ''}</span></h3>${donut(data, { center: String(s.distinctBooks), centerSub: 'books' })}</div>`;
  } else if (s.distinctBooks) {
    catCard = `<div class="chart"><h3>Categories</h3><div class="note mt8">${icon('tag')}<span>Tag your books with categories (Sci-Fi, Fantasy, Crime…) on each book's page to see this chart.</span></div></div>`;
  }

  // time to read
  const timeCard = s.trackedCount ? `<div class="chart"><h3>Time to read<span class="muted">${plural(s.trackedCount, 'tracked read')}</span></h3>
    <div class="kpis mt12">${kpi(fmtNum(Math.round(s.avgDays)), 'Avg days')}${kpi(fmtNum(Math.round(s.medianDays)), 'Median')}${kpi(s.pagesPerDay >= 10 ? fmtNum(s.pagesPerDay) : s.pagesPerDay.toFixed(1), 'Pages/day')}</div>
    <div class="recs mt12">${rec('Fastest', s.fastest?.e.b, s.fastest ? fmtDays(s.fastest.days) : '')}${rec('Longest read', s.slowest?.e.b, s.slowest ? fmtDays(s.slowest.days) : '')}
    ${s.fastestPace ? rec('Best pace', s.fastestPace.e.b, `${fmtNum(s.fastestPace.e.b.pages / s.fastestPace.days)} pages/day`) : ''}</div></div>`
    : `<div class="chart"><h3>Time to read</h3><div class="note mt8">${icon('timer')}<span>Reading time is measured from books you track in Pagelog (Reading → Finished). Books read before Pagelog don't count here.</span></div></div>`;

  // ratings
  const ratingCard = s.ratedCount ? `<div class="chart"><h3>Ratings<span class="muted">avg ${s.avgRating.toFixed(2)} ★</span></h3>${bars(s.ratingHist.map(r => ({ label: Number.isInteger(r.v) ? r.v + '★' : Math.floor(r.v) ? Math.floor(r.v) + '½' : '½', value: r.n })), { color: 'var(--star)', h: 130 })}</div>` : '';

  // length
  const lenCard = s.longest ? `<div class="chart"><h3>Book length<span class="muted">avg ${fmtNum(s.avgLen)} pages</span></h3>${hbars(s.lenBuckets.map(b => ({ label: b.l + ' p', value: b.n })), { color: 'var(--tbr)' })}
    <div class="recs mt12">${rec('Longest', s.longest, plural(s.longest.pages, 'page'))}${rec('Shortest', s.shortest, plural(s.shortest.pages, 'page'))}</div></div>` : '';

  // authors
  const auth = Object.entries(s.authors).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const authCard = auth.length ? `<div class="chart"><h3>Most-read authors</h3><div class="toplist mt8">${auth.map(([a, n], i) => {
    const bk = s.booksRead.find(b => b.authors.includes(a));
    return `<div class="tr"><span class="rk">${i + 1}</span>${cover(bk, { size: 'S' })}<span class="grow ellip">${esc(a)}</span><b>${plural(n, 'book')}</b></div>`; }).join('')}</div></div>` : '';

  // languages & formats
  const L = Object.entries(s.langs).sort((a, b) => b[1] - a[1]);
  const F = Object.entries(s.formats).filter(([k]) => k !== 'Unknown').sort((a, b) => b[1] - a[1]);
  const langCard = L.length > 1 || (L.length === 1 && L[0][0] !== '?') ? `<div class="chart"><h3>Languages</h3>${donut(L.slice(0, 6).map(([k, v], i) => ({ label: k === '?' ? 'Unknown' : langName(k), value: v, color: k === '?' ? '#55525A' : CAT_COLORS[(i + 1) % CAT_COLORS.length] })), { center: String(L.filter(([k]) => k !== '?').length), centerSub: L.length === 1 ? 'language' : 'languages' })}
    ${F.length ? `<div class="lbl mt16">Formats</div>${hbars(F.map(([k, v]) => ({ label: k, value: v })), { color: 'var(--pre)' })}` : ''}</div>` : '';

  // publication decades
  const D = Object.keys(s.decades).map(Number).sort((a, b) => a - b);
  const decCard = D.length > 1 ? `<div class="chart"><h3>When they were published<span class="muted">${s.oldest ? `oldest ${s.oldest.y}` : ''}</span></h3>${bars(D.map(d => ({ label: d < 2000 ? `'${String(d).slice(2)}s` : `${d}s`, value: s.decades[d] })), { color: 'var(--pre)', h: 120 })}</div>` : '';

  // series
  const serCard = s.series.length ? `<div class="chart"><h3>Series<span class="muted">${s.seriesDone.length} finished</span></h3>
    ${[...s.seriesActive, ...s.series.filter(x => !s.seriesActive.includes(x) && !x.p.complete), ...s.seriesDone].slice(0, 8).map(({ s: se, p }) => `<a href="#/series/${se.id}" class="hbar" style="margin-top:12px"><span class="l" style="width:120px">${esc(se.name)}</span><div class="bar ${p.complete ? 'done' : ''}"><i style="width:${p.pctBooks}%"></i></div><span class="v" style="width:44px">${p.finished}/${p.total}</span></a>`).join('')}</div>` : '';

  // universes
  const us = Object.values(S.universes).map(u => ({ u, p: universeProgress(u.id) })).filter(x => x.p.total);
  const uniCard = us.length ? `<div class="chart"><h3>Universes<span class="muted">${us.filter(x => x.p.complete).length} finished</span></h3>
    ${us.sort((a, c) => (a.p.complete - c.p.complete) || c.p.pctBooks - a.p.pctBooks).slice(0, 8).map(({ u, p }) => `<a href="#/universe/${u.id}" class="hbar" style="margin-top:12px"><span class="l" style="width:120px">${esc(u.name)}</span><div class="bar ${p.complete ? 'done' : 'uni'}"><i style="width:${p.pctBooks}%"></i></div><span class="v" style="width:44px">${p.finished}/${p.total}</span></a>`).join('')}</div>` : '';

  // activity
  const stks = streaks();
  const endD = st.year && st.year !== thisYear ? `${st.year}-12-31` : today();
  const actCard = `<div class="chart"><h3>Reading activity<span class="muted">${st.year && st.year !== thisYear ? st.year : 'last 20 weeks'}</span></h3>
    ${heatmap(stks.set, endD, st.year && st.year !== thisYear ? 53 : 20)}
    <div class="kpis two mt12">${kpi(`${stks.current}<span style="font-size:13px;color:var(--faint);font-family:var(--sans);font-weight:600"> ${stks.current === 1 ? 'day' : 'days'}</span>`, 'Current streak', 'acc')}${kpi(`${stks.longest}<span style="font-size:13px;color:var(--faint);font-family:var(--sans);font-weight:600"> ${stks.longest === 1 ? 'day' : 'days'}</span>`, 'Longest streak')}</div>
    <div class="tiny faint mt8">A day counts when you log pages or finish a book.</div></div>`;

  const body = `${pills}<div class="mt16">${kpis}</div>
    <div class="section-label">Over time</div>${goalCard}${monthChart}${yearChart}${actCard}
    <div class="section-label">What you read</div>${catCard}${authCard}${langCard}${lenCard}${decCard}
    <div class="section-label">How you read</div>${timeCard}${ratingCard}${serCard}${uniCard}`;
  return { top, body };
}

actions({
  syear: d => { st.year = d.v ? +d.v : null; window.dispatchEvent(new Event('pl:render')); },
  smetric: d => { if (d.k === 'm') st.mMetric = d.v; else st.yMetric = d.v; window.dispatchEvent(new Event('pl:rerender')); }
});
