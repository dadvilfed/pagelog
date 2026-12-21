/* Bottom sheets that act on a single book. */
import {
  S, commit, today, openRead, isRead, setPage, finishBook, startReading, moveToTbr, updateRead, deleteRead, addPastRead,
  setRating, createSeries, setBookSeries, createList, toggleInList, listsOf, toggleCat, addCategory, allCategories,
  updateDetails, seriesBooks, createUniverse, setUniverse, universeOfSeries
} from '../store.js';
import { esc, icon, openSheet, setSheet, closeSheet, confirmSheet, toast, stars, bindStars, fmtNum, fmtRating, langName, cover } from '../ui.js';
import { coverAt } from '../api.js';
import { pickCoverPhoto, isLocalCover } from '../images.js';
import { cleanIsbn, parseIsbn, to10 } from '../isbn.js';

const yearsBack = (n = 80) => { const y = new Date().getFullYear(); return Array.from({ length: n }, (_, i) => y - i); };

/* ---------- progress ---------- */
export function pageSheet(b) {
  let mode = 'pages';
  let val = b.page;
  const draw = () => {
    const P = b.pages || 0;
    const shown = mode === 'pct' && P ? Math.round(val / P * 100) : val;
    setSheet(`<h2>Update progress</h2><div class="sheet-sub ellip">${esc(b.title)}</div>
      ${P ? '' : `<div class="field mt16"><label>Total pages in this edition</label><input class="input" id="tp" type="number" inputmode="numeric" placeholder="e.g. 320"></div>`}
      <div class="progress-card center mt16"><div class="big num" id="big">${fmtNum(val)}<small>${P ? `/ ${fmtNum(P)}` : 'pages'}</small></div>
        <div class="tiny muted mt8" id="pc">${P ? Math.round(val / P * 100) + '% read · ' + fmtNum(Math.max(0, P - val)) + ' pages left' : ''}</div></div>
      <div class="pctl">
        <button class="iconbtn" data-x="dec">${icon('minus')}</button>
        <input class="input grow num" id="pv" type="number" inputmode="numeric" value="${shown}" min="0" ${P ? `max="${mode === 'pct' ? 100 : P}"` : ''}>
        <button class="iconbtn" data-x="inc">${icon('plus')}</button>
      </div>
      ${P ? `<input type="range" id="rg" min="0" max="${P}" value="${val}" style="--p:${val / P * 100}%">` : ''}
      <div class="row mt12" style="justify-content:space-between">
        <div class="chips">${[5, 10, 25, 50].map(n => `<button class="chip" data-add="${n}">+${n}</button>`).join('')}</div>
        ${P ? `<div class="seg sm" style="width:116px"><button class="${mode === 'pages' ? 'on' : ''}" data-mode="pages">Page</button><button class="${mode === 'pct' ? 'on' : ''}" data-mode="pct">%</button></div>` : ''}
      </div>
      <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">${icon('check')}Save</button></div>`);
  };
  const sync = (from) => {
    const P = b.pages || 0;
    const big = document.getElementById('big'), pc = document.getElementById('pc'), rg = document.getElementById('rg'), pv = document.getElementById('pv');
    if (P) val = Math.max(0, Math.min(P, val)); else val = Math.max(0, val);
    big.innerHTML = `${fmtNum(val)}<small>${P ? `/ ${fmtNum(P)}` : 'pages'}</small>`;
    if (P) pc.textContent = Math.round(val / P * 100) + '% read · ' + fmtNum(Math.max(0, P - val)) + ' pages left';
    if (rg && from !== 'rg') { rg.value = val; }
    if (rg) rg.style.setProperty('--p', (val / P * 100) + '%');
    if (from !== 'pv') pv.value = mode === 'pct' && P ? Math.round(val / P * 100) : val;
  };
  openSheet('', { mount: el => {
    el.onclick = async e => {
      const t = e.target.closest('button'); if (!t) return;
      if (t.dataset.add) { val += +t.dataset.add; sync(); }
      else if (t.dataset.mode) { mode = t.dataset.mode; draw(); }
      else if (t.dataset.x === 'dec') { val -= mode === 'pct' ? Math.ceil((b.pages || 100) / 100) : 1; sync(); }
      else if (t.dataset.x === 'inc') { val += mode === 'pct' ? Math.ceil((b.pages || 100) / 100) : 1; sync(); }
      else if (t.dataset.x === 'cancel') closeSheet();
      else if (t.dataset.x === 'save') {
        const tp = document.getElementById('tp');
        if (tp && +tp.value > 0) { b.pages = Math.round(+tp.value); }
        const was = b.page;
        setPage(b, val);
        commit();
        await closeSheet();
        if (b.pages && b.page >= b.pages) finishSheet(b, { pre: false });
        else if (b.page !== was) toast(`Page ${fmtNum(b.page)}${b.pages ? ` · ${Math.round(b.page / b.pages * 100)}%` : ''}`);
      }
    };
    el.oninput = e => {
      const P = b.pages || 0;
      if (e.target.id === 'rg') { val = +e.target.value; sync('rg'); }
      if (e.target.id === 'pv') { const n = +e.target.value || 0; val = mode === 'pct' && P ? Math.round(n / 100 * P) : n; sync('pv'); }
      if (e.target.id === 'tp' && +e.target.value > 0) { b.pages = Math.round(+e.target.value); }
    };
  } });
  draw();
}

/* ---------- finishing & reads ---------- */
function readForm({ pre, year, start, end, openOnly = false, showRating = false, rating = 0 }) {
  const ys = yearsBack();
  return `
    ${openOnly ? '' : `<div class="toggle mt16" data-x="pre"><div class="tx"><b>Read before Pagelog</b><span>For books you read before you started tracking. No dates needed, and they're left out of reading-time stats.</span></div><div class="sw ${pre ? 'on' : ''}"></div></div>`}
    <div class="mt16 ${pre ? '' : 'hide'}" id="preF">
      <div class="field"><label>Roughly when? (optional)</label>
        <select class="input" id="fy"><option value="">I don't remember</option>${ys.map(y => `<option ${+year === y ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
    </div>
    <div class="mt16 ${pre ? 'hide' : ''}" id="datF">
      <div class="${openOnly ? '' : 'two'}">
        <div class="field"><label>Started</label><input class="input" type="date" id="ds" value="${start || ''}" max="${today()}"></div>
        ${openOnly ? '' : `<div class="field"><label>Finished</label><input class="input" type="date" id="de" value="${end || today()}" max="${today()}"></div>`}
      </div>
    </div>
    ${showRating ? `<div class="field mt8"><label>Your rating</label><div class="row">${stars(rating, { act: 'sheetrate', size: 36 })}<span class="ratingval" id="rv">${fmtRating(rating)}</span></div></div>` : ''}`;
}
function wireReadForm(el, st) {
  const tg = el.querySelector('[data-x="pre"]');
  if (tg) tg.onclick = () => {
    st.pre = !st.pre;
    tg.querySelector('.sw').classList.toggle('on', st.pre);
    el.querySelector('#preF').classList.toggle('hide', !st.pre);
    el.querySelector('#datF').classList.toggle('hide', st.pre);
  };
  bindStars(el, v => { st.rating = v; const rv = el.querySelector('#rv'); if (rv) rv.textContent = fmtRating(v); });
  el.addEventListener('starpreview', e => { const rv = el.querySelector('#rv'); if (rv) rv.textContent = fmtRating(e.detail); });
}
const readVals = (el, st) => ({
  pre: st.pre, year: el.querySelector('#fy')?.value || null,
  start: el.querySelector('#ds')?.value || null, end: el.querySelector('#de')?.value || today()
});

export function finishSheet(b, { pre = null } = {}) {
  const r = openRead(b);
  const st = { pre: pre ?? !r, rating: b.rating };
  openSheet(`<h2>Finished 🎉</h2><div class="sheet-sub">${esc(b.title)}</div>
    ${readForm({ pre: st.pre, start: r?.start || today(), end: today(), showRating: true, rating: b.rating })}
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">${icon('check')}Mark as read</button></div>`,
    { mount: el => {
      wireReadForm(el, st);
      el.querySelector('[data-x="cancel"]').onclick = () => closeSheet();
      el.querySelector('[data-x="save"]').onclick = async () => {
        const v = readVals(el, st);
        finishBook(b, v.pre ? { pre: true, year: v.year } : { start: v.start, end: v.end });
        setRating(b, st.rating);
        commit(); await closeSheet();
        toast(v.pre ? 'Added to your read books' : 'Finished — nice!');
      };
    } });
}

export function readSheet(b, rid) {
  const r = rid ? b.reads.find(x => x.id === rid) : null;
  const isOpen = r && !r.pre && !r.end;
  const st = { pre: r ? r.pre : true, rating: b.rating };
  openSheet(`<h2>${r ? (isOpen ? 'Current read' : 'Edit read') : 'Add a past read'}</h2><div class="sheet-sub">${esc(b.title)}</div>
    ${readForm({ pre: st.pre, year: r?.year, start: r?.start || today(), end: r?.end || today(), openOnly: isOpen })}
    <div class="sheetfoot">${r ? `<button class="btn danger" data-x="del">${icon('trash')}</button>` : ''}<button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">Save</button></div>`,
    { mount: el => {
      wireReadForm(el, st);
      el.querySelector('[data-x="cancel"]').onclick = () => closeSheet();
      const del = el.querySelector('[data-x="del"]');
      if (del) del.onclick = async () => {
        await closeSheet();
        if (await confirmSheet({ title: 'Delete this read?', text: isOpen ? 'Your page progress for this read is removed too.' : 'It will no longer count in your stats.', ok: 'Delete', danger: true })) {
          deleteRead(b, rid); commit(); toast('Read deleted');
        }
      };
      el.querySelector('[data-x="save"]').onclick = async () => {
        const v = readVals(el, st);
        if (r) updateRead(b, rid, isOpen ? { start: v.start } : v.pre ? { pre: true, year: v.year } : { start: v.start, end: v.end });
        else addPastRead(b, v);
        commit(); await closeSheet();
      };
    } });
}

/* ---------- status changes ---------- */
export async function changeStatus(b, to) {
  if (b.status === to && to !== 'finished') return;
  if (to === 'finished') return finishSheet(b);
  if (to === 'reading') {
    if (b.status === 'finished' && !(await confirmSheet({ title: 'Start a re-read?', text: 'Your earlier read stays in your history, and a new one starts today.', ok: 'Start re-read' }))) return;
    startReading(b); commit(); toast('Started reading today'); return;
  }
  if (to === 'tbr') {
    if (b.status === 'reading' && (b.page > 0 || (b.log || []).length) &&
      !(await confirmSheet({ title: 'Move back to To read?', text: 'This read and its page progress will be removed. Past reads are kept.', ok: 'Move', danger: true }))) return;
    moveToTbr(b); commit();
  }
}

/* ---------- series ---------- */
export function seriesSheet(b) {
  const all = Object.values(S.series).sort((a, c) => a.name.localeCompare(c.name));
  let sel = b.series?.id || (all.length ? '' : '__new');
  const draw = () => setSheet(`<h2>Series</h2><div class="sheet-sub">${esc(b.title)}</div>
    <div class="field mt16"><label>Series</label><select class="input" id="ss">
      <option value="" ${!sel ? 'selected' : ''}>— Not in a series —</option>
      ${all.map(s => `<option value="${s.id}" ${sel === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
      <option value="__new" ${sel === '__new' ? 'selected' : ''}>+ New series…</option></select></div>
    ${sel === '__new' ? `<div class="field"><label>Series name</label><input class="input" id="sn" placeholder="e.g. The Expanse" value="${esc(b.subtitle && /book|vol|#/i.test(b.subtitle) ? '' : '')}"></div>
      <div class="field"><label>Books in the series (optional)</label><input class="input" id="st" type="number" inputmode="numeric" placeholder="e.g. 9"></div>` : ''}
    ${sel ? `<div class="field"><label>Number in series</label><input class="input" id="sx" type="number" step="0.5" inputmode="decimal" value="${b.series && b.series.id === sel ? b.series.n : ''}" placeholder="${sel === '__new' ? '1' : 'next'}"></div>` : ''}
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">Save</button></div>`);
  openSheet('', { mount: el => {
    el.onchange = e => { if (e.target.id === 'ss') { sel = e.target.value; draw(); if (sel === '__new') setTimeout(() => el.querySelector('#sn')?.focus(), 50); } };
    el.onclick = async e => {
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'cancel') closeSheet();
      if (x === 'save') {
        let sid = sel;
        if (sel === '__new') {
          const name = el.querySelector('#sn').value.trim();
          if (!name) { el.querySelector('#sn').focus(); return; }
          sid = createSeries(name, +el.querySelector('#st').value || null).id;
        }
        const n = el.querySelector('#sx')?.value;
        setBookSeries(b, sid || null, n === '' ? undefined : +n);
        commit(); await closeSheet();
      }
    };
  } });
  draw();
}

/* ---------- universe: for a series ('s', with all its books) or a standalone book ('b') ---------- */
export function universeSheet({ k, id }) {
  const all = Object.values(S.universes).sort((a, c) => a.name.localeCompare(c.name));
  const cur = k === 's' ? universeOfSeries(id) : all.find(u => u.items.some(i => i.k === 'b' && i.id === id));
  let sel = cur?.id || (all.length ? '' : '__new');
  const what = k === 's' ? `Series “${esc(S.series[id].name)}” — all its books go with it.` : `“${esc(S.books[id].title)}” as a standalone book.`;
  const draw = () => setSheet(`<h2>Universe</h2><div class="sheet-sub">${what}</div>
    <div class="field mt16"><label>Universe</label><select class="input" id="us">
      <option value="" ${!sel ? 'selected' : ''}>— Not in a universe —</option>
      ${all.map(u => `<option value="${u.id}" ${sel === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}
      <option value="__new" ${sel === '__new' ? 'selected' : ''}>+ New universe…</option></select></div>
    ${sel === '__new' ? `<div class="field"><label>Universe name</label><input class="input" id="un" placeholder="e.g. Asimov’s Foundation universe"></div>` : ''}
    <div class="tiny faint">It goes at the end of the universe’s reading order — change the order on the universe page.</div>
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">Save</button></div>`);
  openSheet('', { mount: el => {
    el.onchange = e => { if (e.target.id === 'us') { sel = e.target.value; draw(); if (sel === '__new') setTimeout(() => el.querySelector('#un')?.focus(), 50); } };
    el.onclick = async e => {
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'cancel') closeSheet();
      if (x === 'save') {
        let uId = sel;
        if (sel === '__new') {
          const name = el.querySelector('#un').value.trim();
          if (!name) { el.querySelector('#un').focus(); return; }
          uId = createUniverse(name).id;
        }
        setUniverse(k, id, uId || null);
        commit(); await closeSheet();
      }
    };
  } });
  draw();
}

/* ---------- lists ---------- */
export function listsSheet(b) {
  const draw = () => {
    const lists = Object.values(S.lists).sort((a, c) => a.name.localeCompare(c.name));
    const mine = new Set(listsOf(b.id).map(l => l.id));
    setSheet(`<h2>Lists</h2><div class="sheet-sub">${esc(b.title)}</div>
      <div class="mt16">${lists.length ? lists.map(l => `<div class="checkrow" data-l="${l.id}"><div class="cb ${mine.has(l.id) ? 'on' : ''}">${icon('check')}</div><div class="grow"><b>${esc(l.name)}</b><div class="tiny faint">${l.books.length} books</div></div></div>`).join('')
        : '<div class="note">' + icon('info') + 'No lists yet. Create your first one below.</div>'}</div>
      <div class="row mt16"><input class="input grow" id="nl" placeholder="New list name…"><button class="btn" data-x="new">${icon('plus')}Create</button></div>
      <div class="sheetfoot"><button class="btn primary" data-x="done">Done</button></div>`);
  };
  openSheet('', { mount: el => {
    el.onclick = e => {
      const row = e.target.closest('[data-l]');
      if (row) { toggleInList(row.dataset.l, b.id); commit(); draw(); return; }
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'new') { const v = el.querySelector('#nl').value.trim(); if (!v) return; const l = createList(v); toggleInList(l.id, b.id, true); commit(); draw(); }
      if (x === 'done') closeSheet();
    };
    el.onkeydown = e => { if (e.target.id === 'nl' && e.key === 'Enter') el.querySelector('[data-x="new"]').click(); };
  } });
  draw();
}

/* ---------- categories ---------- */
export function catsSheet(b) {
  const draw = () => {
    const cats = allCategories();
    const hints = (b.subjects || []).filter(s => s.length < 30).slice(0, 6);
    setSheet(`<h2>Categories</h2><div class="sheet-sub">${esc(b.title)}</div>
      <div class="chips mt16">${cats.map(c => `<button class="chip ${b.cats.includes(c) ? 'on' : ''}" data-c="${esc(c)}">${b.cats.includes(c) ? icon('check') : ''}${esc(c)}</button>`).join('')}</div>
      <div class="row mt16"><input class="input grow" id="nc" placeholder="Custom category…"><button class="btn" data-x="new">${icon('plus')}Add</button></div>
      ${hints.length ? `<div class="tiny faint mt12">Subjects from the catalogue: ${hints.map(esc).join(' · ')}</div>` : ''}
      <div class="sheetfoot"><button class="btn primary" data-x="done">Done</button></div>`);
  };
  openSheet('', { mount: el => {
    el.onclick = e => {
      const c = e.target.closest('[data-c]');
      if (c) { toggleCat(b, c.dataset.c); commit(); draw(); return; }
      const x = e.target.closest('[data-x]')?.dataset.x;
      if (x === 'new') { const n = addCategory(el.querySelector('#nc').value); if (n && !b.cats.includes(n)) toggleCat(b, n); commit(); draw(); }
      if (x === 'done') closeSheet();
    };
    el.onkeydown = e => { if (e.target.id === 'nc' && e.key === 'Enter') el.querySelector('[data-x="new"]').click(); };
  } });
  draw();
}

/* ---------- edit details ---------- */
const FORMATS = ['', 'Paperback', 'Hardcover', 'Mass-market paperback', 'eBook', 'Audiobook'];
export function editSheet(b) {
  let chosen = b.cover;
  const covers = [...new Set([b.cover, ...(b.covers || [])].filter(Boolean))];
  const alt = b.pagesAlt ? Object.entries(b.pagesAlt) : [];
  const srcName = { gb: 'Google Books', ol: 'Open Library' };
  openSheet(`<h2>Edit details</h2><div class="sheet-sub">Fix anything the catalogue got wrong — page count matters most for your stats.</div>
    <div class="field mt16"><label>Title</label><input class="input" id="e_title" value="${esc(b.title)}"></div>
    <div class="field"><label>Subtitle</label><input class="input" id="e_sub" value="${esc(b.subtitle)}"></div>
    <div class="field"><label>Authors (comma-separated)</label><input class="input" id="e_au" value="${esc(b.authors.join(', '))}"></div>
    <div class="two"><div class="field"><label>Pages</label><input class="input" id="e_pg" type="number" inputmode="numeric" value="${b.pages || ''}"></div>
      <div class="field"><label>Published</label><input class="input" id="e_pd" value="${esc(b.published)}" placeholder="2019"></div></div>
    ${alt.length ? `<div class="chips" style="margin:-4px 0 12px">${alt.map(([s, n]) => `<button class="chip" data-pg="${n}">${srcName[s] || s}: ${n}</button>`).join('')}</div>` : ''}
    <div class="field"><label>Publisher</label><input class="input" id="e_pub" value="${esc(b.publisher)}"></div>
    <div class="two"><div class="field"><label>Format</label><select class="input" id="e_fmt">${FORMATS.map(f => `<option value="${f}" ${b.format === f ? 'selected' : ''}>${f || '—'}</option>`).join('')}${b.format && !FORMATS.includes(b.format) ? `<option selected>${esc(b.format)}</option>` : ''}</select></div>
      <div class="field"><label>Language code</label><input class="input" id="e_lang" value="${esc(b.language)}" placeholder="en, ro…" maxlength="3"></div></div>
    <div class="field"><label>ISBN-13</label><input class="input" id="e_isbn" inputmode="numeric" value="${esc(b.isbn13 || '')}"></div>
    <div class="field"><label>Cover</label>
      ${covers.length > 1 ? `<div class="alts">${covers.map(u => `<button data-cv="${esc(u)}" class="${u === chosen ? 'on' : ''}">${cover({ title: b.title, cover: u }, { size: 'M' })}</button>`).join('')}</div>` : ''}
      <div class="row mt8"><input class="input grow" id="e_cov" value="${esc(isLocalCover(chosen) ? '' : chosen)}" placeholder="${isLocalCover(chosen) ? 'Your photo' : 'Image URL'}"><button class="btn" data-x="photo">${icon('camera')}Photo</button></div></div>
    <div class="sheetfoot"><button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">Save</button></div>`,
    { mount: el => {
      el.onclick = async e => {
        const pg = e.target.closest('[data-pg]'); if (pg) { el.querySelector('#e_pg').value = pg.dataset.pg; return; }
        if (e.target.closest('[data-x="photo"]')) {
          const id = await pickCoverPhoto();
          if (id) { chosen = id; b.covers = [...new Set([id, ...(b.covers || [])])]; const ci = el.querySelector('#e_cov'); ci.value = ''; ci.placeholder = 'Your photo ✓'; toast('Photo ready — tap Save'); }
          return;
        }
        const cv = e.target.closest('[data-cv]');
        if (cv) { chosen = cv.dataset.cv; el.querySelector('#e_cov').value = isLocalCover(chosen) ? '' : chosen; el.querySelectorAll('[data-cv]').forEach(x => x.classList.toggle('on', x === cv)); return; }
        const x = e.target.closest('[data-x]')?.dataset.x;
        if (x === 'cancel') closeSheet();
        if (x === 'save') {
          const v = id => el.querySelector(id).value.trim();
          const isb = parseIsbn(v('#e_isbn'));
          updateDetails(b, {
            title: v('#e_title') || b.title, subtitle: v('#e_sub'), authors: v('#e_au').split(',').map(s => s.trim()).filter(Boolean),
            pages: Math.max(0, Math.round(+v('#e_pg') || 0)), published: v('#e_pd'), publisher: v('#e_pub'),
            format: v('#e_fmt'), language: v('#e_lang').toLowerCase(), cover: v('#e_cov') || (isLocalCover(chosen) ? chosen : ''),
            isbn13: isb?.isbn13 || (v('#e_isbn') ? cleanIsbn(v('#e_isbn')) : null), isbn10: isb?.isbn10 || null
          });
          if (b.cover && !b.covers.includes(b.cover)) b.covers.push(b.cover);
          commit(); await closeSheet(); toast('Saved');
        }
      };
    } });
}

/* ---------- picker: add library books to a list / series / category ---------- */
export function pickerSheet({ title, isOn, onToggle, sub = '', filter = () => true }) {
  let q = '';
  const draw = () => {
    const books = Object.values(S.books).filter(filter)
      .filter(b => !q || (b.title + ' ' + b.authors.join(' ')).toLowerCase().includes(q))
      .sort((a, c) => a.title.localeCompare(c.title));
    const listEl = document.getElementById('pk');
    const html = books.length ? books.map(b => `<div class="checkrow" data-b="${b.id}"><div class="cb ${isOn(b) ? 'on' : ''}">${icon('check')}</div>${cover(b, { size: 'S' })}<div class="grow"><div class="ellip" style="font-weight:650">${esc(b.title)}</div><div class="tiny faint ellip">${esc(b.authors.join(', '))}</div></div></div>`).join('')
      : `<div class="note">${icon('info')}No matching books in your library.</div>`;
    if (listEl) listEl.innerHTML = html; else return html;
  };
  openSheet(`<h2>${esc(title)}</h2>${sub ? `<div class="sheet-sub">${sub}</div>` : ''}
    <div class="searchbox mt16">${icon('search')}<input id="pq" placeholder="Filter your library"></div>
    <div id="pk" class="mt12">${draw()}</div>
    <div class="sheetfoot"><button class="btn primary" data-x="done">Done</button></div>`,
    { mount: el => {
      el.oninput = e => { if (e.target.id === 'pq') { q = e.target.value.toLowerCase().trim(); draw(); } };
      el.onclick = e => {
        const r = e.target.closest('[data-b]');
        if (r) { onToggle(S.books[r.dataset.b]); commit(); r.querySelector('.cb').classList.toggle('on', isOn(S.books[r.dataset.b])); return; }
        if (e.target.closest('[data-x="done"]')) closeSheet();
      };
    } });
}
