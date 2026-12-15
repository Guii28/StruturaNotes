// Utilitários internos do módulo de bancos (db/). Construtor de DOM leve,
// popovers empilháveis (podem abrir um dentro do outro sem fechar o pai),
// formatação brasileira e metadados dos tipos de propriedade.
import { icon } from '../ui.js';

// ---------- DOM ----------
export function h(tag, attrs, ...kids) {
  const [t, ...cls] = tag.split('.');
  const n = document.createElement(t || 'div');
  if (cls.length) n.className = cls.join(' ');
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') n.className = (n.className ? n.className + ' ' : '') + v;
    else if (k === 'style') { if (typeof v === 'string') n.style.cssText = v; else for (const s in v) s.startsWith('--') ? n.style.setProperty(s, v[s]) : (n.style[s] = v[s]); }
    else if (k === 'on') for (const e in v) n.addEventListener(e, v[e]);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k === 'text') n.textContent = v;
    else if (k === 'html') n.innerHTML = v;
    else if (k === 'value' || (k in n && typeof v !== 'string')) n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  add(n, kids);
  return n;
}
function add(n, kids) {
  for (const c of kids) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) add(n, c);
    else n.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
}
export function ic(name, size = 16) {
  try { const s = icon(name, size); if (s) { s.classList?.add('sdb-ic'); return s; } } catch { /* ícone ausente */ }
  return h('span.sdb-ic', { style: { width: size + 'px', height: size + 'px', display: 'inline-block' } });
}
export const clear = n => { while (n.firstChild) n.firstChild.remove(); return n; };
export const debounce = (fn, ms) => { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.flush = (...a) => { clearTimeout(t); fn(...a); }; d.cancel = () => clearTimeout(t); return d; };
export const raf2 = fn => requestAnimationFrame(() => requestAnimationFrame(fn));

// ---------- popovers empilháveis ----------
const stack = [];
let wired = false;
function wire() {
  if (wired) return; wired = true;
  document.addEventListener('pointerdown', e => {
    if (!stack.length) return;
    let keep = -1;
    for (let i = stack.length - 1; i >= 0; i--) {
      const p = stack[i];
      if (p.el.contains(e.target) || (p.anchor && p.anchor.contains && p.anchor.contains(e.target))) { keep = i; break; }
    }
    // clique na âncora do topo: deixa o handler da âncora decidir (fecha o topo)
    for (let i = stack.length - 1; i > keep; i--) stack[i].close();
  }, true);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && stack.length) { e.stopImmediatePropagation(); e.preventDefault(); stack[stack.length - 1].close(); }
  }, true);
  window.addEventListener('resize', () => stack.slice().forEach(p => p.close()));
}
export const popOpen = () => stack.length > 0;
export function closeAllPops() { stack.slice().reverse().forEach(p => p.close()); }

/** pop(anchor, content, {placement:'bottom-start'|'bottom-end'|'right-start', onClose, width, className}) */
export function pop(anchor, content, opts = {}) {
  wire();
  // clicar de novo na mesma âncora fecha
  const prev = stack.find(p => p.anchor === anchor);
  if (prev) { prev.close(); return { close() {}, el: null }; }
  const el = h('div.sdb-pop' + (opts.className ? '.' + opts.className : ''), { role: 'dialog' }, content);
  if (opts.width) el.style.width = opts.width + 'px';
  document.body.append(el);
  const p = { el, anchor, closed: false, close() {
    if (p.closed) return; p.closed = true;
    const i = stack.indexOf(p); if (i >= 0) stack.splice(i, 1);
    // fecha filhos
    for (let j = stack.length - 1; j >= i && j >= 0; j--) if (stack[j] && stack[j].parent === p) stack[j].close();
    el.classList.remove('in'); el.classList.add('out');
    setTimeout(() => el.remove(), 160);
    opts.onClose && opts.onClose();
  }, reposition };
  p.parent = stack.find(s => s.el.contains(anchor)) || null;
  stack.push(p);
  function reposition() {
    const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
    const w = el.offsetWidth, hh = el.offsetHeight, vw = innerWidth, vh = innerHeight, pl = opts.placement || 'bottom-start';
    let x, y;
    if (pl.startsWith('right')) { x = r.right + 6; y = r.top - 4; if (x + w > vw - 8) x = r.left - w - 6; }
    else { x = pl.endsWith('end') ? r.right - w : r.left; y = r.bottom + 6; if (y + hh > vh - 8 && r.top - hh - 6 > 8) y = r.top - hh - 6; }
    x = Math.max(8, Math.min(x, vw - w - 8)); y = Math.max(8, Math.min(y, vh - hh - 8));
    el.style.left = x + 'px'; el.style.top = y + 'px';
    el.style.transformOrigin = (y < r.top ? 'bottom ' : 'top ') + (pl.endsWith('end') ? 'right' : 'left');
  }
  reposition();
  requestAnimationFrame(() => el.classList.add('in'));
  const f = el.querySelector('[autofocus], input, textarea');
  if (f && opts.focus !== false) setTimeout(() => { f.focus(); f.select && f.type !== 'date' && f.select(); }, 20);
  return p;
}

/** Menu simples: items [{label, icon, danger, onClick, right, checked} | 'sep' | {header}] */
export function popMenu(anchor, items, opts = {}) {
  let p;
  const list = h('div.sdb-menu');
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep') { list.append(h('div.sdb-sep')); continue; }
    if (it.header) { list.append(h('div.sdb-menu-h', { text: it.header })); continue; }
    if (it.node) { list.append(it.node); continue; }
    list.append(h('button.sdb-mi' + (it.danger ? '.danger' : '') + (it.active ? '.active' : ''), {
      type: 'button',
      on: { click: e => { e.stopPropagation(); if (it.keepOpen) { it.onClick && it.onClick(e, p); return; } p.close(); it.onClick && it.onClick(e); } },
    }, it.icon ? (typeof it.icon === 'string' ? ic(it.icon, 15) : it.icon) : h('span.sdb-ic-sp'), h('span.sdb-mi-l', { text: it.label }), it.right ? h('span.sdb-mi-r', null, it.right) : null, it.checked ? ic('check', 14) : null));
  }
  p = pop(anchor, list, { ...opts, className: 'menu' });
  return p;
}

// ---------- cores e tipos ----------
export const COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'];
export const COLOR_NAMES = { gray: 'Cinza', brown: 'Marrom', orange: 'Laranja', yellow: 'Amarelo', green: 'Verde', blue: 'Azul', purple: 'Roxo', pink: 'Rosa', red: 'Vermelho' };
export const randColor = (i) => COLORS[(i ?? Math.floor(Math.random() * 9)) % COLORS.length];

export const TYPES = {
  title: { label: 'Título', icon: 'text' },
  text: { label: 'Texto', icon: 'text' },
  number: { label: 'Número', icon: 'hash' },
  select: { label: 'Seleção', icon: 'chevron-down' },
  multi_select: { label: 'Seleção múltipla', icon: 'list' },
  status: { label: 'Status', icon: 'check' },
  date: { label: 'Data', icon: 'calendar' },
  time: { label: 'Hora', icon: 'clock' },
  checkbox: { label: 'Caixa de seleção', icon: 'check' },
  url: { label: 'URL', icon: 'link' },
  relation: { label: 'Relação', icon: 'arrow-up-right' },
  rollup: { label: 'Rollup', icon: 'sigma' },
  formula: { label: 'Fórmula', icon: 'sigma' },
  created: { label: 'Criado em', icon: 'calendar' },
  updated: { label: 'Editado em', icon: 'calendar' },
};
export const TYPE_ORDER = ['text', 'number', 'select', 'multi_select', 'status', 'date', 'time', 'checkbox', 'url', 'relation', 'rollup', 'formula', 'created', 'updated'];
export const READONLY = new Set(['rollup', 'formula', 'created', 'updated']);

// ---------- números e datas (pt-BR) ----------
const nf = { };
function fmtN(key, o) { return nf[key] || (nf[key] = new Intl.NumberFormat('pt-BR', o)); }
export function formatNumber(v, format) {
  if (v == null || v === '' || Number.isNaN(v)) return '';
  if (typeof v !== 'number') { const n = Number(v); if (!Number.isFinite(n)) return String(v); v = n; }
  if (!Number.isFinite(v)) return v > 0 ? '∞' : '-∞';
  switch (format) {
    case 'real': return fmtN('r', { style: 'currency', currency: 'BRL' }).format(v);
    case 'percent': return fmtN('p', { maximumFractionDigits: 2 }).format(v) + '%';
    case 'integer': return fmtN('i', { maximumFractionDigits: 0 }).format(Math.round(v));
    default: return fmtN('n', { maximumFractionDigits: 4 }).format(v);
  }
}
/** Aceita "1.234,56", "1234.56", "R$ 10,5", "50%". */
export function parseNumber(s) {
  if (typeof s === 'number') return s;
  if (s == null) return null;
  s = String(s).trim().replace(/[R$\s%]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/\./g) || []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export const pad = n => String(n).padStart(2, '0');
export const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function parseISO(s) {
  if (s instanceof Date) return s;
  if (typeof s === 'number') return new Date(s);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function formatDate(d, withTime) {
  d = parseISO(d); if (!d || isNaN(d)) return '';
  const s = `${d.getDate()} de ${MESES[d.getMonth()]}. de ${d.getFullYear()}`;
  return withTime ? `${s}, ${pad(d.getHours())}:${pad(d.getMinutes())}` : s;
}
export const shortDate = d => { d = parseISO(d); return d && !isNaN(d) ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}` : ''; };
export const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const between = (a, b) => (a == null && b == null) ? Date.now() : a == null ? b - 1024 : b == null ? a + 1024 : (a + b) / 2;

/** Reordenar uma lista vertical arrastando pela alça (eventos de ponteiro; DnD HTML5 falha no Tauri/Windows).
 *  handle: elemento da alça; item: a linha; list: o contêiner; onDrop(fromIndex, toIndex). */
export function pointerSort(handle, item, list, onDrop) {
  handle.style.touchAction = 'none';
  handle.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const rows = () => [...list.children].filter(n => n.classList.contains(item.classList[0]));
    const from = rows().indexOf(item); let to = from, moved = false;
    const y0 = e.clientY;
    const move = ev => {
      if (!moved && Math.abs(ev.clientY - y0) < 4) return;
      if (!moved) { moved = true; item.classList.add('dragging'); document.body.classList.add('sdb-dragging'); }
      const rs = rows(); to = rs.length - 1;
      for (let i = 0; i < rs.length; i++) { const b = rs[i].getBoundingClientRect(); if (ev.clientY < b.top + b.height / 2) { to = i; break; } }
      rs.forEach((n, i) => { n.classList.toggle('over', i === to && i !== from); n.classList.toggle('over-end', false); });
      if (to === rs.length - 1 && ev.clientY > rs[to].getBoundingClientRect().bottom - rs[to].offsetHeight / 2) { rs[to].classList.remove('over'); rs[to].classList.add('over-end'); to = rs.length; }
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      document.body.classList.remove('sdb-dragging');
      rows().forEach(n => n.classList.remove('over', 'over-end', 'dragging'));
      if (!moved) return;
      let t = to > from ? to - 1 : to;
      if (t !== from) onDrop(from, t);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });
}
