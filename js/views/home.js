/* Home: what you're reading, goal, up next, recently finished. */
import { S, allBooks, isRead, pct, lastFinishedKey, openRead, today, daysBetween } from '../store.js';
import { esc, icon, cover, coverSrc, fmtNum, fmtRating, emptyState, plural } from '../ui.js';
import { computeStats } from '../stats.js';

export function bcard(b, { sub = '' } = {}) {
  const p = b.status === 'reading' ? pct(b) : 0;
  return `<a class="bcard" href="#/book/${b.id}"><div style="position:relative">${cover(b)}
    ${b.rating ? `<span class="badge r">${icon('star')}${fmtRating(b.rating)}</span>` : ''}
    ${b.status === 'reading' ? `<div class="cov-prog"><i style="width:${p}%"></i></div>` : ''}</div>
    <div class="t clamp2">${esc(b.title)}</div><div class="s ellip">${sub || esc(b.authors[0] || '')}</div></a>`;
}

function nowCard(b) {
  const P = b.pages || 0, p = pct(b), r = openRead(b);
  const day = r ? daysBetween(r.start, today()) + 1 : null;
  return `<div class="nowcard"><div class="glow">${b.cover ? `<img src="${esc(coverSrc(b))}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</div>
    <a href="#/book/${b.id}" style="width:84px;flex:0 0 auto">${cover(b)}</a>
    <div class="grow"><a href="#/book/${b.id}"><div class="t clamp2">${esc(b.title)}</div><div class="a ellip">${esc(b.authors.join(', '))}</div></a>
      <div class="pg"><span><b class="num">${fmtNum(b.page)}</b>${P ? ` / ${fmtNum(P)}` : ' pages'}</span><span>${P ? p + '%' : ''}${day ? ` · day ${day}` : ''}</span></div>
      <div class="bar"><i style="width:${p}%"></i></div>
      <div class="ctl"><button class="btn" data-a="pg" data-id="${b.id}">${icon('edit')}Page</button><button class="btn" data-a="pgadd" data-id="${b.id}" data-n="10">+10</button><button class="btn" data-a="fin" data-id="${b.id}">${icon('bookcheck')}Done</button></div>
    </div></div>`;
}

export function render() {
  const books = allBooks();
  const top = `<div id="wordmark">Page<b>log</b></div><button class="iconbtn" data-a="scan" aria-label="Scan">${icon('scan')}</button>`;
  if (!books.length) {
    return { top, body: `<div class="mt24">${emptyState('book', 'Your shelf is empty', 'Scan a barcode or search for a book to begin. Books you read before Pagelog can be added as <b>Read before Pagelog</b> — no dates needed.',
      `<div class="btns" style="justify-content:center"><button class="btn primary" data-a="scan">${icon('scan')}Scan a book</button><a class="btn" href="#/add">${icon('search')}Search</a></div>`)}
      <div class="note mt16">${icon('series')}<span>Got a shelf of books you've already read? Use <b>Shelf scan</b> on the Add screen to scan them one after another and add them all at once.</span></div></div>` };
  }
  const reading = books.filter(b => b.status === 'reading').sort((a, c) => (c.updated || '').localeCompare(a.updated || ''));
  const tbr = books.filter(b => b.status === 'tbr').sort((a, c) => c.added.localeCompare(a.added)).slice(0, 20);
  const recent = books.filter(isRead).sort((a, c) => lastFinishedKey(c).localeCompare(lastFinishedKey(a))).slice(0, 20);
  const y = new Date().getFullYear();
  const st = computeStats({ year: y });
  const goal = +S.settings.goal || 0;
  let goalHtml = '';
  if (goal) {
    const done = st.booksReadCount;
    const frac = Math.min(1, done / goal);
    const now = new Date(), start = new Date(y, 0, 1), end = new Date(y + 1, 0, 1);
    const expected = goal * ((now - start) / (end - start));
    const diff = Math.round(done - expected);
    const C = 2 * Math.PI * 34;
    goalHtml = `<a class="card goal" href="#/stats"><div class="ring"><svg viewBox="0 0 78 78"><circle cx="39" cy="39" r="34" fill="none" stroke="var(--high)" stroke-width="7"/><circle cx="39" cy="39" r="34" fill="none" stroke="url(#gg)" stroke-width="7" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - frac)}"/><defs><linearGradient id="gg"><stop offset="0" stop-color="#FF9D73"/><stop offset="1" stop-color="#F0855B"/></linearGradient></defs></svg><div class="v">${done}<small>of ${goal}</small></div></div>
      <div class="grow"><div class="serif" style="font-size:19px;font-weight:560">${y} reading goal</div>
      <div class="small muted mt8">${done >= goal ? 'Goal reached — every book from here is a bonus 🎉' : diff > 0 ? `${plural(diff, 'book')} ahead of schedule` : diff < 0 ? `${plural(-diff, 'book')} behind schedule` : 'Right on schedule'}</div>
      <div class="tiny faint mt8">${fmtNum(st.pagesRead)} pages this year</div></div></a>`;
  }
  const kpis = `<div class="kpis ${goal ? 'mt12' : ''}"><a class="kpi done" href="#/stats"><b>${st.booksReadCount}</b><span>Read in ${y}</span></a><a class="kpi" href="#/stats"><b>${fmtNum(st.pagesRead)}</b><span>Pages</span></a><a class="kpi star" href="#/stats"><b>${st.avgRating ? st.avgRating.toFixed(1) : '–'}</b><span>Avg rating</span></a></div>`;
  const body = `
    ${goalHtml}${kpis}
    <div class="section-label">Reading now${reading.length ? `<span class="act">${reading.length}</span>` : ''}</div>
    ${reading.length ? reading.map(nowCard).join('') : `<div class="note">${icon('book')}<span>Nothing on the go. Open a book from <b>Up next</b> and set it to <b>Reading</b>.</span></div>`}
    ${tbr.length ? `<div class="section-label">Up next<a class="act" href="#/library?st=tbr">See all</a></div><div class="hscroll">${tbr.map(b => bcard(b)).join('')}</div>` : ''}
    ${recent.length ? `<div class="section-label">Recently finished<a class="act" href="#/library?st=finished">See all</a></div><div class="hscroll">${recent.map(b => bcard(b)).join('')}</div>` : ''}
    ${Object.keys(S.lists).length ? `<div class="section-label">Your lists<a class="act" href="#/library?tab=lists">All</a></div><div class="pills">${Object.values(S.lists).map(l => `<a class="pill" href="#/list/${l.id}">${icon('list')}${esc(l.name)}<span class="c">${l.books.length}</span></a>`).join('')}</div>` : ''}`;
  return { top, body };
}
