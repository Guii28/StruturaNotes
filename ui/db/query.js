// Filtros, ordenação, agrupamento e cálculos de rodapé de uma visão.
import { fval, sortKey, displayText, optOf } from './store.js';
import { norm, parseNumber, parseISO, isoDate, formatNumber } from './util.js';
import { toNum } from './formula.js';

export function kindOf(col) {
  if (!col) return 'text';
  switch (col.type) {
    case 'title': case 'text': case 'url': case 'time': return 'text';
    case 'number': return 'number';
    case 'select': case 'status': return 'select';
    case 'multi_select': return 'multi';
    case 'relation': return 'rel';
    case 'date': case 'created': case 'updated': return 'date';
    case 'checkbox': return 'check';
    default: return 'computed';
  }
}
export const OP_LABEL = {
  contains: 'contém', not_contains: 'não contém', eq: 'é igual a', neq: 'é diferente de', starts: 'começa com', ends: 'termina com',
  gt: 'maior que', lt: 'menor que', gte: 'maior ou igual a', lte: 'menor ou igual a',
  is: 'é', is_not: 'não é', has: 'contém', not_has: 'não contém',
  on: 'é em', before: 'é antes de', after: 'é depois de', on_or_before: 'é em ou antes de', on_or_after: 'é em ou depois de',
  empty: 'está vazio', not_empty: 'não está vazio', checked: 'está marcado', unchecked: 'não está marcado',
};
const OPS = {
  text: ['contains', 'not_contains', 'eq', 'neq', 'starts', 'ends', 'empty', 'not_empty'],
  number: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'empty', 'not_empty'],
  select: ['is', 'is_not', 'empty', 'not_empty'],
  multi: ['has', 'not_has', 'empty', 'not_empty'],
  rel: ['contains', 'not_contains', 'empty', 'not_empty'],
  date: ['on', 'before', 'after', 'on_or_before', 'on_or_after', 'empty', 'not_empty'],
  check: ['checked', 'unchecked'],
  computed: ['eq', 'neq', 'contains', 'gt', 'lt', 'gte', 'lte', 'empty', 'not_empty'],
};
export const opsFor = col => OPS[kindOf(col)];
export const opNeedsValue = op => !['empty', 'not_empty', 'checked', 'unchecked'].includes(op);
export const defaultOp = col => opsFor(col)[0];

function isEmptyVal(v) { return v == null || v === '' || v === false && false || (Array.isArray(v) && !v.length); }

export function matchFilter(db, row, f) {
  const col = db.col(f.col); if (!col) return true;
  const op = f.op || defaultOp(col);
  const k = kindOf(col);
  let v;
  try { v = fval(db, row, col); } catch { v = null; }
  if (op === 'empty') return k === 'check' ? !v : isEmptyVal(v);
  if (op === 'not_empty') return k === 'check' ? !!v : !isEmptyVal(v);
  if (op === 'checked') return !!v;
  if (op === 'unchecked') return !v;
  const fv = f.value;
  if (fv == null || fv === '' || (Array.isArray(fv) && !fv.length)) return true; // filtro incompleto não esconde nada
  if (k === 'select') { const id = row.props[col.id]; return op === 'is' ? id === fv : id !== fv; }
  if (k === 'multi') { const ids = Array.isArray(row.props[col.id]) ? row.props[col.id] : []; return op === 'has' ? ids.includes(fv) : !ids.includes(fv); }
  if (k === 'date') {
    if (!(v instanceof Date)) return false;
    const a = isoDate(v), b = isoDate(parseISO(fv) || new Date(NaN));
    return { on: a === b, before: a < b, after: a > b, on_or_before: a <= b, on_or_after: a >= b }[op] ?? true;
  }
  const numOp = ['gt', 'lt', 'gte', 'lte'].includes(op) || k === 'number' || (k === 'computed' && typeof v === 'number' && (op === 'eq' || op === 'neq'));
  if (numOp) {
    let a; try { a = v == null || v === '' ? null : toNum(Array.isArray(v) ? v.length : v); } catch { a = null; }
    const b = parseNumber(fv);
    if (b == null) return true;
    if (a == null) return op === 'neq';
    return { eq: a === b, neq: a !== b, gt: a > b, lt: a < b, gte: a >= b, lte: a <= b }[op] ?? true;
  }
  const s = norm(Array.isArray(v) ? v.join(', ') : v instanceof Date ? v.toLocaleDateString('pt-BR') : typeof v === 'boolean' ? (v ? 'verdadeiro' : 'falso') : v);
  const q = norm(fv);
  switch (op) {
    case 'contains': return s.includes(q);
    case 'not_contains': return !s.includes(q);
    case 'eq': return s === q;
    case 'neq': return s !== q;
    case 'starts': return s.startsWith(q);
    case 'ends': return s.endsWith(q);
  }
  return true;
}

/** Linhas da visão: filtros salvos + busca + ordenação. */
export function viewRows(db, view, search) {
  let rows = db.list();
  const fs = (view && view.filter || []).filter(f => db.col(f.col));
  if (fs.length) rows = rows.filter(r => fs.every(f => matchFilter(db, r, f)));
  if (search && search.trim()) {
    const q = norm(search.trim());
    const cols = db.cols.filter(c => !['checkbox'].includes(c.type));
    rows = rows.filter(r => cols.some(c => norm(displayText(db, r, c)).includes(q)));
  }
  const ss = (view && view.sort || []).map(s => ({ ...s, c: db.col(s.col) })).filter(s => s.c);
  if (ss.length) {
    const keyed = rows.map((r, i) => ({ r, i, k: ss.map(s => sortKey(db, r, s.c)) }));
    keyed.sort((A, B) => {
      for (let j = 0; j < ss.length; j++) {
        const a = A.k[j], b = B.k[j];
        if (a === b) continue;
        if (a == null) return 1; if (b == null) return -1;
        const d = typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b), 'pt-BR', { numeric: true }) : a - b;
        if (d) return ss[j].dir === 'desc' ? -d : d;
      }
      return A.i - B.i;
    });
    rows = keyed.map(x => x.r);
  }
  return rows;
}

export const groupable = col => col && ['select', 'status', 'checkbox', 'multi_select'].includes(col.type);

/** Grupos: [{key, label, color, rows}]. key '' = Sem valor. */
export function groupRows(db, rows, col, { keepEmpty = true } = {}) {
  if (!col) return [{ key: '*', label: '', rows }];
  if (col.type === 'checkbox') {
    const on = [], off = []; for (const r of rows) (r.props[col.id] ? on : off).push(r);
    return [{ key: 'true', label: 'Marcado', color: 'green', rows: on }, { key: 'false', label: 'Não marcado', color: 'gray', rows: off }];
  }
  const map = new Map((col.options || []).map(o => [o.id, { key: o.id, label: o.name, color: o.color, rows: [] }]));
  const none = { key: '', label: 'Sem ' + col.name.toLowerCase(), color: 'gray', rows: [], none: true };
  for (const r of rows) {
    const v = r.props[col.id];
    const ids = col.type === 'multi_select' ? (Array.isArray(v) ? v : []) : (v ? [v] : []);
    const hits = ids.map(id => map.get(id)).filter(Boolean);
    if (!hits.length) none.rows.push(r); else hits.forEach(g => g.rows.push(r));
  }
  const out = [...map.values()];
  if (keepEmpty || none.rows.length) out.unshift(none);
  return out;
}

// ---- cálculos de rodapé ----
export const CALCS = {
  none: 'Nenhum', count: 'Contagem', filled: 'Preenchidos', empty: 'Vazios', sum: 'Soma', avg: 'Média', min: 'Mín', max: 'Máx', percent_checked: '% marcados', percent_unchecked: '% desmarcados',
};
export function calcsFor(col) {
  const k = kindOf(col);
  if (k === 'check') return ['none', 'count', 'percent_checked', 'percent_unchecked'];
  if (k === 'number' || k === 'computed') return ['none', 'count', 'filled', 'empty', 'sum', 'avg', 'min', 'max'];
  if (k === 'date') return ['none', 'count', 'filled', 'empty', 'min', 'max'];
  return ['none', 'count', 'filled', 'empty'];
}
export function calc(db, rows, col, fn) {
  if (!fn || fn === 'none') return '';
  if (fn === 'count') return String(rows.length);
  const vals = rows.map(r => { try { return fval(db, r, col); } catch { return null; } });
  if (fn === 'filled') return String(vals.filter(v => !isEmptyVal(v) && v !== false).length);
  if (fn === 'empty') return String(vals.filter(v => isEmptyVal(v) || v === false).length);
  if (fn === 'percent_checked' || fn === 'percent_unchecked') {
    if (!rows.length) return '';
    const n = vals.filter(Boolean).length; const p = (fn === 'percent_checked' ? n : rows.length - n) / rows.length * 100;
    return formatNumber(Math.round(p * 10) / 10) + '%';
  }
  const isDate = kindOf(col) === 'date';
  const nums = vals.filter(v => v != null && v !== '').map(v => { try { return toNum(v); } catch { return null; } }).filter(v => v != null && !isNaN(v));
  if (!nums.length) return '';
  let r;
  if (fn === 'sum') r = nums.reduce((a, b) => a + b, 0);
  else if (fn === 'avg') r = nums.reduce((a, b) => a + b, 0) / nums.length;
  else if (fn === 'min') r = Math.min(...nums);
  else if (fn === 'max') r = Math.max(...nums);
  if (isDate) return new Date(r).toLocaleDateString('pt-BR');
  const fmt = col.type === 'number' ? col.format : col.format || 'number';
  return formatNumber(fn === 'avg' && fmt === 'integer' ? Math.round(r * 100) / 100 : r, fn === 'avg' && fmt === 'integer' ? 'number' : fmt);
}

/** Agregação usada pelo dashboard (número cru). */
export function aggregate(db, rows, col, fn) {
  if (fn === 'count' || !col) return rows.length;
  const vals = rows.map(r => { try { return fval(db, r, col); } catch { return null; } });
  if (fn === 'filled') return vals.filter(v => !isEmptyVal(v) && v !== false).length;
  if (fn === 'empty') return vals.filter(v => isEmptyVal(v) || v === false).length;
  if (fn === 'percent_checked') return rows.length ? vals.filter(Boolean).length / rows.length * 100 : 0;
  const nums = vals.filter(v => v != null && v !== '').map(v => { try { return toNum(v); } catch { return null; } }).filter(v => v != null && !isNaN(v));
  if (!nums.length) return null;
  if (fn === 'sum') return nums.reduce((a, b) => a + b, 0);
  if (fn === 'avg') return nums.reduce((a, b) => a + b, 0) / nums.length;
  if (fn === 'min') return Math.min(...nums);
  if (fn === 'max') return Math.max(...nums);
  return null;
}
export { optOf };
