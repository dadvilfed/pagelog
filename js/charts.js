/* Tiny SVG charts — no libraries. */
import { esc, fmtNum } from './ui.js';

const short = n => n >= 10000 ? (n / 1000).toFixed(0) + 'k' : n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(Math.round(n));

/** Vertical bars. data: [{label, value, hi?}] */
export function bars(data, { color = 'var(--accent)', h = 150, fmt = short, minW = 320, hiColor = null } = {}) {
  const n = data.length || 1;
  const W = Math.max(minW, n * 26), padT = 18, padB = 20, ch = h - padT - padB;
  const max = Math.max(1, ...data.map(d => d.value));
  const bw = W / n, gap = Math.min(10, bw * 0.28);
  const grid = [0.5, 1].map(f => `<line x1="0" x2="${W}" y1="${padT + ch * (1 - f)}" y2="${padT + ch * (1 - f)}" stroke="var(--line)" stroke-dasharray="2 4"/>`).join('');
  const body = data.map((d, i) => {
    const bh = d.value ? Math.max(3, (d.value / max) * ch) : 0;
    const x = i * bw + gap / 2, y = padT + ch - bh, w = bw - gap;
    const c = d.hi && hiColor ? hiColor : color;
    return `${bh ? `<rect x="${x}" y="${y}" width="${w}" height="${bh}" rx="${Math.min(4, w / 3)}" fill="${c}" opacity="${d.dim ? .45 : 1}"><title>${esc(d.label)}: ${fmtNum(d.value)}</title></rect>` : `<rect x="${x}" y="${padT + ch - 1.5}" width="${w}" height="1.5" rx=".75" fill="var(--line2)"/>`}
      ${d.value ? `<text class="val" x="${x + w / 2}" y="${y - 5}" text-anchor="middle">${fmt(d.value)}</text>` : ''}
      <text class="axis" x="${x + w / 2}" y="${h - 5}" text-anchor="middle">${esc(d.label)}</text>`;
  }).join('');
  const svg = `<svg viewBox="0 0 ${W} ${h}" style="${W > minW ? `width:${W}px;max-width:none` : ''}">${grid}${body}</svg>`;
  return W > minW ? `<div style="overflow-x:auto;margin:0 -4px;padding:0 4px" class="xs">${svg}</div>` : svg;
}

/** Donut with legend. data: [{label, value, color}] */
export function donut(data, { center = '', centerSub = '' } = {}) {
  const total = data.reduce((a, d) => a + d.value, 0) || 1;
  const R = 52, r = 34, cx = 66, cy = 66;
  let a0 = -Math.PI / 2;
  const segs = data.map(d => {
    const frac = d.value / total;
    if (frac >= 0.9999) return `<circle cx="${cx}" cy="${cy}" r="${(R + r) / 2}" fill="none" stroke="${d.color}" stroke-width="${R - r}"/>`;
    const a1 = a0 + frac * Math.PI * 2, gapA = data.length > 1 ? 0.025 : 0;
    const s = a0 + gapA / 2, e = a1 - gapA / 2;
    const large = e - s > Math.PI ? 1 : 0;
    const p = (ang, rad) => `${cx + rad * Math.cos(ang)} ${cy + rad * Math.sin(ang)}`;
    a0 = a1;
    return `<path d="M ${p(s, R)} A ${R} ${R} 0 ${large} 1 ${p(e, R)} L ${p(e, r)} A ${r} ${r} 0 ${large} 0 ${p(s, r)} Z" fill="${d.color}"><title>${esc(d.label)}: ${d.value}</title></path>`;
  }).join('');
  const svg = `<svg viewBox="0 0 132 132">${segs}<text x="66" y="66" text-anchor="middle" dominant-baseline="central" style="font-family:var(--serif);font-size:24px;font-weight:600;fill:var(--text)">${esc(center)}</text>${centerSub ? `<text x="66" y="86" text-anchor="middle" class="axis">${esc(centerSub)}</text>` : ''}</svg>`;
  const legend = `<div class="legend">${data.map(d => `<div><i style="background:${d.color}"></i><span>${esc(d.label)}</span><b>${fmtNum(d.value)}</b><span class="faint" style="flex:0 0 auto;font-size:11px">${Math.round(d.value / total * 100)}%</span></div>`).join('')}</div>`;
  return `<div class="donutwrap">${svg}${legend}</div>`;
}

/** Horizontal bars as HTML rows. */
export function hbars(rows, { color = 'var(--accent)' } = {}) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return rows.map(r => `<div class="hbar"><span class="l">${esc(r.label)}</span><div class="bar"><i style="width:${r.value / max * 100}%;background:${r.color || color}"></i></div><span class="v">${fmtNum(r.value)}</span></div>`).join('');
}

/** GitHub-style activity grid. map: date → pages. */
export function heatmap(map, endDate, weeks = 20) {
  const end = new Date(endDate + 'T00:00:00');
  // each column is one week, Mon..Sun
  const s = new Date(end); s.setDate(s.getDate() - ((end.getDay() + 6) % 7) - (weeks - 1) * 7);
  const vals = Object.values(map).filter(v => v > 0).sort((a, b) => a - b);
  const q = p => vals.length ? vals[Math.min(vals.length - 1, Math.floor(vals.length * p))] : 1;
  const t1 = q(.25), t2 = q(.5), t3 = q(.8);
  let cells = '';
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(s); d.setDate(s.getDate() + i);
    if (d > end) { cells += '<i class="x"></i>'; continue; }
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const v = map[k] || 0;
    const l = !v ? '' : v <= t1 ? 'l1' : v <= t2 ? 'l2' : v <= t3 ? 'l3' : 'l4';
    cells += `<i class="${l}" title="${k}${v ? ': ' + Math.round(v) + ' pages' : ''}"></i>`;
  }
  return `<div class="heat" style="grid-template-columns:repeat(${weeks},1fr)">${cells}</div>`;
}
