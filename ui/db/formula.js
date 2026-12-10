// Fórmulas: tokenizador + parser Pratt + avaliador próprio. Sem eval/Function.
// Valores: number | string | boolean | Date | Array | null.

export class FormulaError extends Error {}
export class CycleError extends Error { constructor() { super('Referência circular entre fórmulas'); } }

const OPS = ['&&', '||', '==', '!=', '<=', '>=', '+', '-', '*', '/', '%', '^', '<', '>', '!', '(', ')', ',', '='];

export function tokenize(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let j = i; while (j < src.length && /[0-9.]/.test(src[j])) j++;
      if (/[eE]/.test(src[j]) && /[-+0-9]/.test(src[j + 1])) { j += 2; while (/[0-9]/.test(src[j])) j++; }
      const n = Number(src.slice(i, j)); if (!Number.isFinite(n)) throw new FormulaError(`Número inválido: ${src.slice(i, j)}`);
      out.push({ t: 'num', v: n, p: i }); i = j; continue;
    }
    if (c === '"' || c === "'" || c === '“' || c === '”') {
      const close = c === '“' ? '”' : c; let j = i + 1, s = '';
      while (j < src.length && src[j] !== close && !(close === '”' && src[j] === '"')) { if (src[j] === '\\' && j + 1 < src.length) { j++; s += src[j] === 'n' ? '\n' : src[j]; } else s += src[j]; j++; }
      if (j >= src.length) throw new FormulaError('Texto sem aspas de fechamento');
      out.push({ t: 'str', v: s, p: i }); i = j + 1; continue;
    }
    if (/[\p{L}_]/u.test(c)) {
      let j = i; while (j < src.length && /[\p{L}\p{N}_]/u.test(src[j])) j++;
      const w = src.slice(i, j); const lw = w.toLowerCase();
      if (lw === 'true' || lw === 'verdadeiro') out.push({ t: 'bool', v: true, p: i });
      else if (lw === 'false' || lw === 'falso') out.push({ t: 'bool', v: false, p: i });
      else if (lw === 'and' || lw === 'e') out.push({ t: 'op', v: '&&', p: i });
      else if (lw === 'or' || lw === 'ou') out.push({ t: 'op', v: '||', p: i });
      else if (lw === 'not') out.push({ t: 'op', v: '!', p: i });
      else out.push({ t: 'id', v: w, p: i });
      i = j; continue;
    }
    const op = OPS.find(o => src.startsWith(o, i));
    if (!op) throw new FormulaError(`Caractere inesperado "${c}"`);
    out.push({ t: 'op', v: op === '=' ? '==' : op, p: i }); i += op.length;
  }
  out.push({ t: 'end', p: src.length });
  return out;
}

const BP = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8 };

export function parse(src) {
  const tk = tokenize(String(src ?? '')); let k = 0;
  const peek = () => tk[k], next = () => tk[k++];
  const expect = v => { const t = next(); if (t.t !== 'op' || t.v !== v) throw new FormulaError(`Esperava "${v}"`); };
  function primary() {
    const t = next();
    if (t.t === 'num' || t.t === 'str' || t.t === 'bool') return { k: 'lit', v: t.v };
    if (t.t === 'op' && t.v === '(') { const e = expr(0); expect(')'); return e; }
    if (t.t === 'op' && (t.v === '-' || t.v === '+' || t.v === '!')) return { k: 'un', op: t.v, a: expr(7) };
    if (t.t === 'id') {
      const n = peek();
      if (n.t === 'op' && n.v === '(') {
        next(); const args = [];
        if (!(peek().t === 'op' && peek().v === ')')) { do { args.push(expr(0)); } while (peek().t === 'op' && peek().v === ',' && next()); }
        expect(')');
        return { k: 'call', fn: t.v.toLowerCase(), name: t.v, args };
      }
      throw new FormulaError(`Nome desconhecido "${t.v}" (use prop("${t.v}") para propriedades)`);
    }
    if (t.t === 'end') throw new FormulaError('Fórmula incompleta');
    throw new FormulaError(`Símbolo inesperado "${t.v}"`);
  }
  function expr(minBp) {
    let left = primary();
    for (;;) {
      const t = peek(); if (t.t !== 'op') break;
      const bp = BP[t.v]; if (!bp || bp <= minBp) break;
      next();
      const right = expr(t.v === '^' ? bp - 1 : bp);
      left = { k: 'bin', op: t.v, a: left, b: right };
    }
    return left;
  }
  if (tk.length === 1) return { k: 'lit', v: null };
  const e = expr(0);
  if (peek().t !== 'end') throw new FormulaError(`Símbolo inesperado "${peek().v ?? ''}"`);
  return e;
}

// ---- coerções ----
const isDate = v => v instanceof Date;
export function toNum(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (isDate(v)) return v.getTime();
  if (Array.isArray(v)) return v.length;
  const s = String(v).trim(); const n = Number(s.includes(',') && !s.includes('.') ? s.replace(',', '.') : s);
  if (Number.isFinite(n)) return n;
  throw new FormulaError(`"${s}" não é um número`);
}
export function toStr(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10).replace('.', ',');
  if (typeof v === 'boolean') return v ? 'verdadeiro' : 'falso';
  if (isDate(v)) return fmtDate(v, 'DD/MM/YYYY');
  if (Array.isArray(v)) return v.map(toStr).join(', ');
  return String(v);
}
const truthy = v => Array.isArray(v) ? v.length > 0 : !!v && !(typeof v === 'number' && isNaN(v));
function toDate(v) {
  if (isDate(v)) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string') { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v) || /^(\d{2})\/(\d{2})\/(\d{4})/.exec(v); if (m) return m[1].length === 4 ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(+m[3], +m[2] - 1, +m[1]); }
  throw new FormulaError('Data inválida');
}
const p2 = n => String(n).padStart(2, '0');
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export function fmtDate(d, f = 'DD/MM/YYYY') {
  return String(f).replace(/YYYY|MMMM|MM|DD|HH|mm/g, t => ({ YYYY: d.getFullYear(), MMMM: MES[d.getMonth()], MM: p2(d.getMonth() + 1), DD: p2(d.getDate()), HH: p2(d.getHours()), mm: p2(d.getMinutes()) })[t]);
}
function eq(a, b) {
  if (isDate(a) || isDate(b)) { try { return toDate(a).getTime() === toDate(b).getTime(); } catch { return false; } }
  if (typeof a === 'number' || typeof b === 'number') { if (a == null || b == null) return a == b; try { return toNum(a) === toNum(b); } catch { return false; } }
  if (Array.isArray(a) || Array.isArray(b)) return toStr(a) === toStr(b);
  return (a ?? '') === (b ?? '');
}
function cmp(a, b) {
  if (typeof a === 'string' && typeof b === 'string') return a.localeCompare(b, 'pt-BR');
  return toNum(a) - toNum(b);
}
const flat = args => args.flatMap(a => Array.isArray(a) ? a.flat(Infinity) : [a]).filter(v => v != null && v !== '');
const nums = args => flat(args).map(toNum);
const arity = (name, args, min, max = min) => { if (args.length < min || args.length > max) throw new FormulaError(`${name}() espera ${min === max ? min : min + ' a ' + max} argumento(s)`); };
const unitMs = { days: 864e5, dias: 864e5, day: 864e5, weeks: 6048e5, semanas: 6048e5, hours: 36e5, horas: 36e5, minutes: 6e4, minutos: 6e4 };

// Funções (exceto if/prop, que são preguiçosas). Cada uma recebe valores já avaliados.
export const FUNCS = {
  round: (a) => { arity('round', a, 1, 2); const p = 10 ** (a[1] != null ? toNum(a[1]) : 0); return Math.round(toNum(a[0]) * p) / p; },
  floor: (a) => (arity('floor', a, 1), Math.floor(toNum(a[0]))),
  ceil: (a) => (arity('ceil', a, 1), Math.ceil(toNum(a[0]))),
  abs: (a) => (arity('abs', a, 1), Math.abs(toNum(a[0]))),
  sqrt: (a) => { arity('sqrt', a, 1); const n = toNum(a[0]); if (n < 0) throw new FormulaError('Raiz de número negativo'); return Math.sqrt(n); },
  pow: (a) => (arity('pow', a, 2), toNum(a[0]) ** toNum(a[1])),
  min: (a) => { const n = nums(a); return n.length ? Math.min(...n) : null; },
  max: (a) => { const n = nums(a); return n.length ? Math.max(...n) : null; },
  sum: (a) => nums(a).reduce((s, x) => s + x, 0),
  avg: (a) => { const n = nums(a); return n.length ? n.reduce((s, x) => s + x, 0) / n.length : null; },
  concat: (a) => a.map(toStr).join(''),
  length: (a) => { arity('length', a, 1); return Array.isArray(a[0]) ? a[0].length : toStr(a[0]).length; },
  contains: (a) => { arity('contains', a, 2); return Array.isArray(a[0]) ? a[0].some(x => eq(x, a[1]) || toStr(x) === toStr(a[1])) : toStr(a[0]).toLowerCase().includes(toStr(a[1]).toLowerCase()); },
  upper: (a) => (arity('upper', a, 1), toStr(a[0]).toUpperCase()),
  lower: (a) => (arity('lower', a, 1), toStr(a[0]).toLowerCase()),
  now: (a) => (arity('now', a, 0), new Date()),
  today: (a) => { arity('today', a, 0); const d = new Date(); d.setHours(0, 0, 0, 0); return d; },
  datebetween: (a) => {
    arity('dateBetween', a, 2, 3); if (a[0] == null || a[1] == null || a[0] === '' || a[1] === '') return null;
    const d1 = toDate(a[0]), d2 = toDate(a[1]); const u = String(a[2] ?? 'days').toLowerCase();
    if (u.startsWith('month') || u.startsWith('mes') || u.startsWith('mês')) { let m = (d1.getFullYear() - d2.getFullYear()) * 12 + d1.getMonth() - d2.getMonth(); if (m > 0 && d1.getDate() < d2.getDate()) m--; else if (m < 0 && d1.getDate() > d2.getDate()) m++; return m; }
    if (u.startsWith('year') || u.startsWith('ano')) { let y = d1.getFullYear() - d2.getFullYear(); const before = d1.getMonth() < d2.getMonth() || (d1.getMonth() === d2.getMonth() && d1.getDate() < d2.getDate()); if (y > 0 && before) y--; else if (y < 0 && !before && (d1.getMonth() !== d2.getMonth() || d1.getDate() !== d2.getDate())) y++; return y; }
    const ms = unitMs[u]; if (!ms) throw new FormulaError(`Unidade desconhecida "${u}" (use "days", "months" ou "years")`);
    return Math.trunc(Math.round((d1 - d2) / 6e4) * 6e4 / ms);
  },
  dateadd: (a) => {
    arity('dateAdd', a, 3); if (a[0] == null || a[0] === '') return null;
    const d = new Date(toDate(a[0])); const n = toNum(a[1]); const u = String(a[2]).toLowerCase();
    if (u.startsWith('month') || u.startsWith('mes') || u.startsWith('mês') || u.startsWith('year') || u.startsWith('ano')) {
      const day = d.getDate(); d.setDate(1);
      if (u.startsWith('y') || u.startsWith('a')) d.setFullYear(d.getFullYear() + n); else d.setMonth(d.getMonth() + n);
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    }
    else if (u.startsWith('day') || u.startsWith('dia')) d.setDate(d.getDate() + n);
    else if (unitMs[u]) d.setTime(d.getTime() + n * unitMs[u]);
    else throw new FormulaError(`Unidade desconhecida "${u}"`);
    return d;
  },
  formatdate: (a) => { arity('formatDate', a, 1, 2); if (a[0] == null || a[0] === '') return ''; return fmtDate(toDate(a[0]), a[1] ?? 'DD/MM/YYYY'); },
  format: (a) => {
    arity('format', a, 1, 2); const v = a[0];
    if (typeof v === 'number') { const d = a[1] != null ? toNum(a[1]) : null; return new Intl.NumberFormat('pt-BR', d == null ? { maximumFractionDigits: 4 } : { minimumFractionDigits: d, maximumFractionDigits: d }).format(v); }
    return toStr(v);
  },
  tonumber: (a) => { arity('toNumber', a, 1); try { return toNum(a[0]); } catch { return null; } },
  empty: (a) => { arity('empty', a, 1); const v = a[0]; return v == null || v === '' || (Array.isArray(v) && !v.length); },
};

// Documentação para o editor (nome, assinatura, descrição)
export const FUNC_DOCS = [
  ['if', 'if(condição, se verdadeiro, se falso)', 'Escolhe um valor conforme a condição'],
  ['round', 'round(número, casas?)', 'Arredonda'], ['floor', 'floor(número)', 'Arredonda para baixo'], ['ceil', 'ceil(número)', 'Arredonda para cima'],
  ['abs', 'abs(número)', 'Valor absoluto'], ['min', 'min(a, b, ...)', 'Menor valor'], ['max', 'max(a, b, ...)', 'Maior valor'],
  ['sqrt', 'sqrt(número)', 'Raiz quadrada'], ['pow', 'pow(base, expoente)', 'Potência'],
  ['sum', 'sum(lista)', 'Soma de uma lista (rollup)'], ['avg', 'avg(lista)', 'Média de uma lista (rollup)'],
  ['concat', 'concat(a, b, ...)', 'Junta textos'], ['length', 'length(texto ou lista)', 'Tamanho'],
  ['contains', 'contains(texto, busca)', 'Verifica se contém'], ['upper', 'upper(texto)', 'MAIÚSCULAS'], ['lower', 'lower(texto)', 'minúsculas'],
  ['format', 'format(número, casas?)', 'Número para texto (1.234,5)'], ['toNumber', 'toNumber(texto)', 'Texto para número'], ['empty', 'empty(valor)', 'Verdadeiro se vazio'],
  ['now', 'now()', 'Data e hora atuais'], ['today', 'today()', 'Data de hoje'],
  ['dateBetween', 'dateBetween(d1, d2, "days")', 'Diferença d1 − d2 em "days", "months" ou "years"'],
  ['dateAdd', 'dateAdd(data, n, "days")', 'Soma dias/meses/anos a uma data'],
  ['formatDate', 'formatDate(data, "DD/MM/YYYY")', 'Data para texto'],
];

/** Avalia o AST. ctx.prop(nome) devolve o valor da propriedade (pode lançar CycleError). */
export function evaluate(node, ctx) {
  switch (node.k) {
    case 'lit': return node.v;
    case 'un': {
      const v = evaluate(node.a, ctx);
      if (node.op === '!') return !truthy(v);
      return node.op === '-' ? -toNum(v) : toNum(v);
    }
    case 'bin': {
      const op = node.op;
      if (op === '&&') { const a = evaluate(node.a, ctx); return truthy(a) ? truthy(evaluate(node.b, ctx)) : false; }
      if (op === '||') { const a = evaluate(node.a, ctx); return truthy(a) ? true : truthy(evaluate(node.b, ctx)); }
      const a = evaluate(node.a, ctx), b = evaluate(node.b, ctx);
      switch (op) {
        case '+':
          if (typeof a === 'string' || typeof b === 'string') return toStr(a) + toStr(b);
          if (isDate(a) && !isDate(b)) return new Date(a.getTime() + toNum(b) * 864e5);
          return toNum(a) + toNum(b);
        case '-':
          if (isDate(a) && isDate(b)) return Math.round((a - b) / 864e5);
          if (isDate(a)) return new Date(a.getTime() - toNum(b) * 864e5);
          return toNum(a) - toNum(b);
        case '*': return toNum(a) * toNum(b);
        case '/': { const d = toNum(b); if (d === 0) return null; /* divisão por zero: célula vazia */ return toNum(a) / d; }
        case '%': { const d = toNum(b); if (d === 0) return null; /* divisão por zero: célula vazia */ return toNum(a) % d; }
        case '^': return toNum(a) ** toNum(b);
        case '==': return eq(a, b);
        case '!=': return !eq(a, b);
        case '<': return cmp(a, b) < 0;
        case '>': return cmp(a, b) > 0;
        case '<=': return cmp(a, b) <= 0;
        case '>=': return cmp(a, b) >= 0;
      }
      throw new FormulaError('Operador desconhecido ' + op);
    }
    case 'call': {
      const f = node.fn;
      if (f === 'prop') {
        if (node.args.length !== 1 || node.args[0].k !== 'lit' || typeof node.args[0].v !== 'string') throw new FormulaError('Use prop("Nome da propriedade")');
        return ctx.prop(node.args[0].v);
      }
      if (f === 'if') {
        if (node.args.length < 2 || node.args.length > 3) throw new FormulaError('if() espera 2 ou 3 argumentos');
        return truthy(evaluate(node.args[0], ctx)) ? evaluate(node.args[1], ctx) : (node.args[2] ? evaluate(node.args[2], ctx) : null);
      }
      const fn = FUNCS[f];
      if (!fn) throw new FormulaError(`Função desconhecida "${node.name}"`);
      return fn(node.args.map(a => evaluate(a, ctx)));
    }
  }
  throw new FormulaError('Expressão inválida');
}

const cache = new Map();
/** Compila com cache. Devolve {ast} ou {error}. */
export function compile(expr) {
  const key = String(expr ?? '');
  let c = cache.get(key);
  if (!c) {
    try { c = { ast: parse(key) }; } catch (e) { c = { error: e.message || String(e) }; }
    if (cache.size > 500) cache.clear();
    cache.set(key, c);
  }
  return c;
}

/** Nomes de propriedades referenciados (para checar dependências). */
export function propRefs(expr) {
  const out = []; const re = /prop\(\s*["'“]([^"'”]*)["'”]\s*\)/g; let m;
  while ((m = re.exec(expr || ''))) out.push(m[1]);
  return out;
}
