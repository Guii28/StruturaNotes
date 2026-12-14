// Prazos, "o que está feito" e modelos de linha.
import { norm, parseISO } from './util.js';

export const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const plusDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return isoDay(d); };
export const dayOf = v => (typeof v === 'string' ? v.slice(0, 10) : '');

export const statusCol = db => db.cols.find(c => c.type === 'status') || db.cols.find(c => c.type === 'select' && norm(c.name) === 'status');
const DONE = /conclu|entreg|feito|finaliz|arquiv|cancel|pago|done/;
export function isDone(db, row) {
  const c = statusCol(db); if (!c) return false;
  const o = (c.options || []).find(x => x.id === row.props[c.id]);
  return !!o && DONE.test(norm(o.name));
}
/** Coluna de data que funciona como prazo (só ela deixa uma linha "atrasada"). */
export const isDeadline = c => c.type === 'date' && /prazo|entrega|vencimento/.test(norm(c.name));
export const deadlineCol = db => db.cols.find(isDeadline) || db.cols.find(c => c.type === 'date');
export function isLate(db, row, col) {
  const v = col && isDeadline(col) && dayOf(row.props[col.id]);
  return !!v && !!parseISO(v) && v < isoDay() && !isDone(db, row);
}

// ---------- modelos ----------
export const templatesOf = db => (Array.isArray(db.schema.templates) ? db.schema.templates : []);
export const emptyBody = blocks => !(blocks || []).some(b => (b.html && b.html.replace(/<[^>]*>|&nbsp;/g, '').trim()) || !['p', undefined].includes(b.type) || !emptyBody(b.children));
export function cloneBlocks(blocks, uid) {
  return JSON.parse(JSON.stringify(blocks || [])).map(function fresh(b) {
    b.id = uid(); if (b.type === 'todo') b.checked = false;
    if (b.children) b.children = b.children.map(fresh);
    return b;
  });
}
/** Modelo que entra sozinho quando uma propriedade tem certo valor (ex.: Serviço = Reels). */
export function autoTemplate(db, row) {
  return templatesOf(db).find(t => {
    if (!t.when) return false;
    const v = row.props[t.when.col];
    return Array.isArray(v) ? v.includes(t.when.opt) : v === t.when.opt;
  });
}
