/* ISBN helpers: validation, ISBN-10 <-> ISBN-13 */

export const cleanIsbn = s => String(s || '').replace(/[^0-9Xx]/g, '').toUpperCase();

export function check13(first12) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += (+first12[i]) * (i % 2 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}

export function isValid13(s) {
  return /^\d{13}$/.test(s) && check13(s.slice(0, 12)) === s[12];
}

export function isValid10(s) {
  if (!/^\d{9}[\dX]$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (s[i] === 'X' ? 10 : +s[i]) * (10 - i);
  return sum % 11 === 0;
}

export function to13(s10) {
  const base = '978' + s10.slice(0, 9);
  return base + check13(base);
}

export function to10(s13) {
  if (!s13 || !s13.startsWith('978')) return null;
  const b = s13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += (+b[i]) * (10 - i);
  const c = (11 - (sum % 11)) % 11;
  return b + (c === 10 ? 'X' : String(c));
}

/** Returns true when a free-text query is clearly meant as an ISBN. */
export function looksLikeIsbn(q) {
  const raw = String(q || '').trim();
  if (!/^(isbn[:\s]*)?[\d\s-]+[\dXx]?$/i.test(raw)) return false;
  const c = cleanIsbn(raw);
  return c.length === 10 || c.length === 13;
}

/** Parse anything ISBN-ish → { isbn13, isbn10, valid } or null. */
export function parseIsbn(q) {
  const c = cleanIsbn(q);
  if (c.length === 13 && /^\d{13}$/.test(c)) {
    return { isbn13: c, isbn10: to10(c), valid: isValid13(c), book: /^97[89]/.test(c) };
  }
  if (c.length === 10) {
    const valid = isValid10(c);
    const i13 = to13(c);
    return { isbn13: i13, isbn10: c, valid, book: true };
  }
  return null;
}

/** Normalise any identifier list to a clean ISBN-13 (or null). */
export function anyTo13(list) {
  for (const v of list || []) {
    const c = cleanIsbn(v);
    if (c.length === 13 && isValid13(c)) return c;
  }
  for (const v of list || []) {
    const c = cleanIsbn(v);
    if (c.length === 10 && isValid10(c)) return to13(c);
  }
  return null;
}

/** Pretty-print with light grouping (prefix-group-rest) — no registrant tables needed. */
export function fmtIsbn(s) {
  if (!s) return '';
  if (s.length === 13) return s.slice(0, 3) + '-' + s.slice(3, 12) + '-' + s.slice(12);
  return s;
}
