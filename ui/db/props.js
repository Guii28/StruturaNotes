// Propriedades: exibição de valores, editores por tipo, menu de coluna,
// configuração de relação/rollup e editor de fórmulas.
import { modal, toast, confirmDialog } from '../ui.js';
import { h, ic, clear, pop, popMenu, closeAllPops, debounce, pointerSort, COLORS, COLOR_NAMES, TYPES, TYPE_ORDER, READONLY, formatNumber, parseNumber, formatDate, isoDate, norm } from './util.js';
import {
  fval, computeCell, setProp, savePage, savePageSoon, addOption, optOf, rowTitle, loadDb, peekDb, createRow, listDatabases,
  changeType, deleteColumn, duplicateColumn, pairRelation, unpairRelation, newColumn, addColumn, ROLLUP_FNS, previewFormula,
} from './store.js';
import { isLate, parseTime } from './tasks.js';
import { FUNC_DOCS, toStr } from './formula.js';
import { openRow } from './peek.js';

// ---------- exibição ----------
export function tag(name, color, extra) {
  return h('span.sdb-tag', { style: { '--tc': `var(--c-${color || 'gray'})`, '--tb': `var(--c-${color || 'gray'}-bg)` }, title: name }, h('span.sdb-tag-t', { text: name || ' ' }), extra);
}
export const typeIcon = (type, size = 14) => ic(TYPES[type]?.icon || 'text', size);

export function checkbox(checked, onToggle) {
  const b = h('button.sdb-check' + (checked ? '.on' : ''), { type: 'button', 'aria-pressed': String(!!checked), 'aria-label': 'Marcar' });
  b.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12"><path d="M4 8.5l2.6 2.6L12 5.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  if (onToggle) b.addEventListener('click', e => { e.stopPropagation(); b.classList.toggle('on'); b.classList.add('pop'); setTimeout(() => b.classList.remove('pop'), 300); onToggle(b.classList.contains('on')); });
  else b.disabled = true;
  return b;
}

export function formatComputed(col, v) {
  if (v == null || v === '') return '';
  if (v instanceof Date) return formatDate(v, col.type === 'formula' && (v.getHours() || v.getMinutes()));
  if (typeof v === 'number') {
    const fmt = col.format || (col.type === 'rollup' && col.fn === 'percent_checked' ? 'percent' : 'number');
    return formatNumber(v, fmt);
  }
  if (Array.isArray(v)) return v.map(x => x instanceof Date ? formatDate(x) : typeof x === 'number' ? formatNumber(x, col.format) : toStr(x)).join(', ');
  return toStr(v);
}

/** Elemento de exibição do valor da célula. */
export function renderValue(db, row, col, opts = {}) {
  const v = row.props[col.id];
  switch (col.type) {
    case 'title': return h('span.sdb-v-title', { text: v || (opts.placeholder === false ? '' : 'Sem título'), class: v ? '' : 'muted' });
    case 'text': return h('span.sdb-v-text', { text: v || '' });
    case 'time': return h('span.sdb-v-text', { text: v || '' });
    case 'url': return v ? h('a.sdb-v-url', { href: /^[a-z]+:/i.test(v) ? v : 'https://' + v, target: '_blank', rel: 'noopener', text: v.replace(/^https?:\/\//, ''), on: { click: e => e.stopPropagation() } }) : h('span');
    case 'number': return h('span.sdb-v-num', { text: formatNumber(typeof v === 'number' ? v : parseNumber(v), col.format) });
    case 'select': case 'status': { const o = optOf(col, v); return o ? (col.type === 'status' ? statusTag(o) : tag(o.name, o.color)) : h('span'); }
    case 'multi_select': return h('span.sdb-tags', null, (Array.isArray(v) ? v : []).map(id => optOf(col, id)).filter(Boolean).map(o => tag(o.name, o.color)));
    case 'date': return h('span.sdb-v-date' + (isLate(db, row, col) ? '.late' : ''), { text: v ? formatDate(v) : '', title: isLate(db, row, col) ? 'Atrasado' : null });
    case 'checkbox': return checkbox(!!v, opts.readonly ? null : on => setProp(db, row, col.id, on || undefined));
    case 'created': case 'updated': { const t = col.type === 'created' ? row.created : row.updated; return h('span.sdb-v-date', { text: t ? formatDate(new Date(t), true) : '' }); }
    case 'relation': return relationPills(db, row, col);
    case 'formula': case 'rollup': {
      const c = computeCell(db, row, col);
      if (c.cycle) return h('span.sdb-v-err', { text: '#ciclo', title: c.err });
      if (c.err) return h('span.sdb-v-err', { text: '#erro', title: c.err });
      if (typeof c.v === 'boolean') return checkbox(c.v, null);
      if (Array.isArray(c.v) && col.type === 'rollup') return h('span.sdb-tags', null, c.v.map(x => h('span.sdb-chip', { text: formatComputed(col, [x]) })));
      return h(typeof c.v === 'number' ? 'span.sdb-v-num' : 'span.sdb-v-text', { text: formatComputed(col, c.v) });
    }
  }
  return h('span', { text: v == null ? '' : String(v) });
}
function statusTag(o) {
  return h('span.sdb-tag.status', { style: { '--tc': `var(--c-${o.color || 'gray'})`, '--tb': `var(--c-${o.color || 'gray'}-bg)` } }, h('i.sdb-dot'), h('span.sdb-tag-t', { text: o.name }));
}
// cor da etiqueta de relação: puxa a opção (Seleção/Status) do item vinculado
const colorCols = t => t.cols.filter(c => c.type === 'select' || c.type === 'status');
function relColor(t, r, col) {
  if (col.colorBy === 'none') return '';
  const c = (col.colorBy && colorCols(t).find(x => x.id === col.colorBy)) || colorCols(t)[0];
  const o = c && (c.options || []).find(x => x.id === r.props[c.id]);
  return o ? (o.color || 'gray') : '';
}
function relationPills(db, row, col) {
  const ids = Array.isArray(row.props[col.id]) ? row.props[col.id] : [];
  const t = col.targetDb && peekDb(col.targetDb);
  const wrap = h('span.sdb-tags');
  if (!t) { if (col.targetDb && ids.length) loadDb(col.targetDb); return wrap; }
  for (const id of ids) {
    const r = t.rows.get(id); if (!r) continue;
    const color = relColor(t, r, col);
    wrap.append(h('button.sdb-rel' + (color ? '.colored' : ''), { type: 'button', title: 'Abrir ' + (rowTitle(r) || 'Sem título'), style: color ? { '--tc': `var(--c-${color})`, '--tb': `var(--c-${color}-bg)` } : {}, on: { click: e => { e.stopPropagation(); openRow(id); } } },
      h('span.sdb-rel-i', { text: t.page.icon || '' }), h('span', { text: rowTitle(r) || 'Sem título' })));
  }
  return wrap;
}

// ---------- edição ----------
/** Abre o editor certo para o tipo. anchor = elemento da célula. */
export function editCell(db, row, col, anchor, opts = {}) {
  const done = () => opts.onDone && opts.onDone();
  if (READONLY.has(col.type)) {
    if (col.type === 'formula' && opts.allowConfig !== false) openFormulaEditor(db, col, row);
    return done();
  }
  switch (col.type) {
    case 'checkbox': setProp(db, row, col.id, row.props[col.id] ? undefined : true); return done();
    case 'title': case 'text': case 'url': case 'number': case 'time': return inlineInput(db, row, col, anchor, done, opts);
    case 'select': case 'status': case 'multi_select': return selectEditor(db, row, col, anchor, done);
    case 'date': return dateEditor(db, row, col, anchor, done);
    case 'relation': return relationEditor(db, row, col, anchor, done);
  }
  done();
}

function inlineInput(db, row, col, anchor, done, opts) {
  const r = anchor.getBoundingClientRect();
  const multi = col.type === 'text';
  const cur = row.props[col.id];
  const inp = h(multi ? 'textarea.sdb-inline-in' : 'input.sdb-inline-in', { spellcheck: col.type === 'url' || col.type === 'number' || col.type === 'time' ? 'false' : 'true', placeholder: col.type === 'time' ? '15:30' : null });
  inp.value = col.type === 'number' ? (cur == null ? '' : String(cur).replace('.', ',')) : (cur || '');
  if (col.type === 'number') inp.inputMode = 'decimal';
  Object.assign(inp.style, { left: r.left + 'px', top: r.top + 'px', width: Math.max(r.width, col.type === 'text' ? 260 : 140) + 'px', minHeight: r.height + 'px' });
  if (col.type === 'number') inp.style.textAlign = 'right';
  document.body.append(inp);
  const fit = () => { if (multi) { inp.style.height = 'auto'; inp.style.height = Math.max(r.height, inp.scrollHeight) + 'px'; } };
  fit(); inp.addEventListener('input', fit);
  let closed = false;
  const commit = save => {
    if (closed) return; closed = true;
    if (save) {
      let v = inp.value;
      if (col.type === 'time') { const t = parseTime(v); if (!t && v.trim()) { toast('Hora inválida. Use 15:30'); inp.remove(); done(); opts.onCommit && opts.onCommit(false); return; } v = t || undefined; }
      else if (col.type === 'number') { v = parseNumber(v); if (v == null && inp.value.trim()) { toast('Número inválido'); inp.remove(); done(); opts.onCommit && opts.onCommit(false); return; } }
      else v = v.trim() ? (col.type === 'text' ? v : v.trim()) : undefined;
      if (JSON.stringify(v ?? null) !== JSON.stringify(cur ?? null)) setProp(db, row, col.id, v ?? undefined);
    }
    inp.remove(); done();
    opts.onCommit && opts.onCommit(save);
  };
  inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); commit(false); }
    else if (e.key === 'Enter' && !(multi && e.shiftKey)) { e.preventDefault(); commit(true); opts.onEnter && opts.onEnter(); }
    else if (e.key === 'Tab') { e.preventDefault(); commit(true); opts.onTab && opts.onTab(e.shiftKey); }
  });
  inp.addEventListener('blur', () => commit(true));
  setTimeout(() => { inp.focus(); if (opts.selectAll !== false) inp.select(); }, 0);
}

function dateEditor(db, row, col, anchor, done) {
  const inp = h('input.sdb-in', { type: 'date', value: row.props[col.id] || '' });
  inp.addEventListener('change', () => setProp(db, row, col.id, inp.value || undefined));
  const content = h('div.sdb-date-pop', null,
    inp,
    h('div.sdb-row-btns', null,
      h('button.sdb-btn.sm', { type: 'button', text: 'Hoje', on: { click: () => { inp.value = isoDate(new Date()); setProp(db, row, col.id, inp.value); p.close(); } } }),
      h('button.sdb-btn.sm.ghost', { type: 'button', text: 'Limpar', on: { click: () => { setProp(db, row, col.id, undefined); p.close(); } } })));
  const p = pop(anchor, content, { onClose: done, width: 240 });
  setTimeout(() => { try { inp.showPicker && inp.showPicker(); } catch { /* precisa de gesto */ } }, 60);
}

function selectEditor(db, row, col, anchor, done) {
  const multi = col.type === 'multi_select';
  let hi = 0;
  const q = h('input.sdb-in.bare', { placeholder: 'Buscar ou criar opção…' });
  const chips = h('div.sdb-sel-chips');
  const list = h('div.sdb-sel-list');
  const content = h('div.sdb-sel', null, h('div.sdb-sel-top', null, chips, q), list);
  const current = () => { const v = row.props[col.id]; return multi ? (Array.isArray(v) ? v : []) : (v ? [v] : []); };
  const pick = id => {
    if (multi) { const c = current(); setProp(db, row, col.id, c.includes(id) ? c.filter(x => x !== id) : [...c, id]); q.value = ''; render(); }
    else { setProp(db, row, col.id, row.props[col.id] === id ? undefined : id); p.close(); }
  };
  let lastQ = '';
  function render() {
    if (q.value !== lastQ) { lastQ = q.value; hi = 0; }
    clear(chips);
    for (const id of current()) { const o = optOf(col, id); if (o) chips.append(tag(o.name, o.color, h('button.sdb-tag-x', { type: 'button', 'aria-label': 'Remover', on: { click: e => { e.stopPropagation(); pick(id); } } }, ic('close', 10)))); }
    clear(list);
    const s = norm(q.value.trim());
    const opts = (col.options || []).filter(o => !s || norm(o.name).includes(s));
    const items = opts.map(o => ({ o }));
    if (s && !(col.options || []).some(o => norm(o.name) === s)) items.push({ create: q.value.trim() });
    hi = Math.min(hi, Math.max(0, items.length - 1));
    list.append(h('div.sdb-menu-h', { text: items.length ? (col.type === 'status' ? 'Escolha um status' : 'Escolha uma opção ou crie') : 'Digite para criar uma opção' }));
    items.forEach((it, i) => {
      if (it.create) {
        list.append(h('button.sdb-opt' + (i === hi ? '.hi' : ''), { type: 'button', on: { click: () => create(it.create), mouseenter: () => setHi(i) } }, h('span.sdb-opt-new', { text: 'Criar' }), tag(it.create, nextColor())));
        return;
      }
      const sel = current().includes(it.o.id);
      list.append(h('div.sdb-opt' + (i === hi ? '.hi' : '') + (sel ? '.sel' : ''), { role: 'button', tabindex: '-1', on: { click: () => pick(it.o.id), mouseenter: () => setHi(i) } },
        h('span.sdb-grip', null, ic('drag', 12)), tag(it.o.name, it.o.color),
        h('span.sdb-flex'), sel ? ic('check', 14) : null,
        h('button.sdb-icon-btn.sm', { type: 'button', 'aria-label': 'Editar opção', on: { click: e => { e.stopPropagation(); optionMenu(db, col, it.o, e.currentTarget, render); } } }, ic('more', 14))));
    });
    list._items = items;
  }
  const setHi = i => { hi = i; [...list.querySelectorAll('.sdb-opt')].forEach((n, j) => n.classList.toggle('hi', j === i)); };
  const nextColor = () => COLORS[(col.options || []).length % COLORS.length];
  const create = name => { const o = addOption(db, col, name, nextColor()); q.value = ''; pick(o.id); if (multi) render(); };
  q.addEventListener('input', () => render());
  q.addEventListener('keydown', e => {
    if (q.value !== lastQ) render();
    const items = list._items || [];
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(Math.min(hi + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(Math.max(hi - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); const it = items[hi]; if (it) it.create ? create(it.create) : pick(it.o.id); }
    else if (e.key === 'Backspace' && !q.value && multi) { const c = current(); if (c.length) pick(c[c.length - 1]); }
  });
  render();
  const p = pop(anchor, content, { onClose: done, width: 280 });
}

/** Menu de uma opção: renomear, cor, excluir. */
export function optionMenu(db, col, o, anchor, onChange) {
  const name = h('input.sdb-in', { value: o.name });
  name.addEventListener('input', () => { if (name.value.trim()) { o.name = name.value.trim(); savePageSoon(db); onChange && onChange(); } });
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); p.close(); } });
  const colors = h('div.sdb-colors', null, COLORS.map(c => h('button.sdb-color-row' + (o.color === c ? '.on' : ''), {
    type: 'button', on: { click: () => { o.color = c; savePage(db); onChange && onChange(); p.close(); } },
  }, h('span.sdb-swatch', { style: { background: `var(--c-${c}-bg)`, borderColor: `var(--c-${c})` } }), h('span', { text: COLOR_NAMES[c] }), o.color === c ? ic('check', 14) : null)));
  const del = h('button.sdb-mi.danger', { type: 'button', on: { click: async () => {
    p.close();
    if (!(await confirmDialog(`Excluir a opção "${o.name}"?`))) return;
    col.options = col.options.filter(x => x.id !== o.id); await savePage(db); onChange && onChange();
  } } }, ic('trash', 15), h('span.sdb-mi-l', { text: 'Excluir opção' }));
  const p = pop(anchor, h('div.sdb-optmenu', null, name, del, h('div.sdb-sep'), h('div.sdb-menu-h', { text: 'Cor' }), colors), { placement: 'right-start', width: 220 });
}

async function relationEditor(db, row, col, anchor, done) {
  if (!col.targetDb) { toast('Escolha o banco relacionado no menu da coluna'); return done(); }
  const t = await loadDb(col.targetDb);
  if (!t) { toast('O banco relacionado não existe mais'); return done(); }
  const q = h('input.sdb-in.bare', { placeholder: `Buscar em ${t.title}…` });
  const list = h('div.sdb-sel-list');
  const current = () => Array.isArray(row.props[col.id]) ? row.props[col.id] : [];
  let hi = -1;
  const toggle = id => { const c = current(); setProp(db, row, col.id, c.includes(id) ? c.filter(x => x !== id) : [...c, id]).then(render); render(); };
  let lastQ = '';
  function render() {
    if (q.value !== lastQ) { lastQ = q.value; hi = -1; }
    clear(list);
    const s = norm(q.value.trim());
    const cur = current();
    const sel = cur.map(id => t.rows.get(id)).filter(Boolean);
    const rest = t.list().filter(r => !cur.includes(r.id) && (!s || norm(rowTitle(r)).includes(s))).slice(0, 80);
    const items = [];
    if (sel.length) { list.append(h('div.sdb-menu-h', { text: 'Vinculados' })); }
    const line = (r, on) => {
      const i = items.length; items.push({ id: r.id });
      return h('div.sdb-opt.rel' + (on ? '.sel' : ''), { role: 'button', on: { click: () => toggle(r.id), mouseenter: () => { hi = i; } } },
        h('span.sdb-rel-i', { text: t.page.icon || '' }), h('span.sdb-opt-l', { text: rowTitle(r) || 'Sem título' }), h('span.sdb-flex'),
        on ? h('button.sdb-icon-btn.sm', { type: 'button', title: 'Remover', on: { click: e => { e.stopPropagation(); toggle(r.id); } } }, ic('close', 12)) : ic('plus', 13));
    };
    sel.forEach(r => list.append(line(r, true)));
    list.append(h('div.sdb-menu-h', { text: rest.length ? 'Adicionar' : (s ? 'Nada encontrado' : 'Sem mais itens') }));
    rest.forEach(r => list.append(line(r, false)));
    if (s) {
      const i = items.length; items.push({ create: q.value.trim() });
      list.append(h('button.sdb-opt' + (i === hi ? '.hi' : ''), { type: 'button', on: { click: () => createIn(q.value.trim()) } }, ic('plus', 14), h('span.sdb-opt-l', { text: `Criar "${q.value.trim()}" em ${t.title}` })));
    }
    if (hi < 0 || hi >= items.length) hi = Math.max(0, items.findIndex(it => it.create || !cur.includes(it.id)));
    [...list.querySelectorAll('.sdb-opt')].forEach((n, j) => n.classList.toggle('hi', j === hi));
    list._items = items;
  }
  async function createIn(name) {
    const r = await createRow(t, { title: name });
    q.value = ''; await setProp(db, row, col.id, [...current(), r.id]); render();
  }
  q.addEventListener('input', () => render());
  q.addEventListener('keydown', e => {
    if (q.value !== lastQ) render();
    const items = list._items || [];
    if (e.key === 'ArrowDown') { e.preventDefault(); hi = Math.min(hi + 1, items.length - 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); hi = Math.max(0, hi - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); const it = items[hi]; if (it) it.create ? createIn(it.create) : toggle(it.id); }
  });
  render();
  pop(anchor, h('div.sdb-sel', null, h('div.sdb-sel-top', null, h('span.sdb-rel-db', null, h('span', { text: t.page.icon || '' }), h('b', { text: t.title }), col.twoWay ? h('span.sdb-badge', { text: 'mão dupla' }) : null), q), list), { onClose: done, width: 320 });
}

// ---------- adicionar propriedade ----------
export function addPropertyMenu(db, anchor, onAdded, index) {
  popMenu(anchor, [{ header: 'Tipo da propriedade' }, ...TYPE_ORDER.map(t => ({
    label: TYPES[t].label, icon: typeIcon(t, 15), onClick: async () => {
      const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, bottom: anchor.y };
      const at = { x: r.left, y: r.bottom + 4 };
      const col = newColumn(db, t);
      await addColumn(db, col, index);
      onAdded && onAdded(col);
      // tipos que precisam de configuração abrem a configuração na hora
      // (ex.: Relação já pergunta qual planilha linkar)
      if (t === 'formula') setTimeout(() => openFormulaEditor(db, col), 60);
      else if (['relation', 'rollup', 'select', 'multi_select', 'status'].includes(t)) setTimeout(() => columnMenu(db, col, at, {}), 60);
    },
  }))], { placement: 'bottom-end' });
}

// ---------- menu de coluna ----------
/** ctx: { view, onSort(dir), onFilter(), onHide(), anchorForReopen } */
export function columnMenu(db, col, anchor, ctx = {}) {
  let p;
  const body = h('div.sdb-colmenu');
  const name = h('input.sdb-in', { value: col.name, placeholder: 'Nome da propriedade' });
  name.addEventListener('input', () => { const v = name.value.trim(); if (v) { col.name = v; savePageSoon(db); } });
  name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); p.close(); } });
  body.append(h('div.sdb-colmenu-name', null, h('span.sdb-colmenu-ic', null, typeIcon(col.type, 15)), name));

  const config = h('div.sdb-colmenu-cfg');
  body.append(config);
  renderConfig();

  function renderConfig() {
    clear(config);
    if (col.type !== 'title') {
      const typeBtn = h('button.sdb-mi', { type: 'button', on: { click: e => {
        popMenu(e.currentTarget, TYPE_ORDER.map(t => ({ label: TYPES[t].label, icon: typeIcon(t, 15), checked: t === col.type, onClick: async () => {
          if (t === col.type) return;
          await changeType(db, col.id, t); renderConfig();
          if (t === 'formula') { p.close(); openFormulaEditor(db, col); }
        } })), { placement: 'right-start' });
      } } }, typeIcon(col.type, 15), h('span.sdb-mi-l', { text: 'Tipo' }), h('span.sdb-mi-r', { text: TYPES[col.type].label }), ic('chevron-right', 13));
      config.append(typeBtn);
    }
    if (col.type === 'number' || col.type === 'formula' || col.type === 'rollup') {
      const sel = h('select.sdb-select', { on: { change: () => { col.format = sel.value; savePage(db); } } },
        [['number', 'Número'], ['real', 'Real (R$)'], ['percent', 'Porcentagem'], ['integer', 'Inteiro']].map(([v, l]) => h('option', { value: v, text: l, selected: (col.format || 'number') === v })));
      config.append(h('label.sdb-field', null, h('span', { text: 'Formato do número' }), sel));
    }
    if (col.type === 'formula') {
      config.append(h('button.sdb-mi', { type: 'button', on: { click: () => { p.close(); openFormulaEditor(db, col); } } }, ic('sigma', 15), h('span.sdb-mi-l', { text: 'Editar fórmula…' })));
      if (col.expr) config.append(h('code.sdb-expr-prev', { text: col.expr }));
    }
    if (['select', 'multi_select', 'status'].includes(col.type)) config.append(optionsList(db, col));
    if (col.type === 'relation') config.append(relationConfig(db, col, () => { if (document.activeElement !== name) name.value = col.name || ''; renderConfig(); }));
    if (col.type === 'rollup') config.append(rollupConfig(db, col, renderConfig));
  }

  const items = [];
  if (ctx.onSort) items.push({ label: 'Ordenar crescente', icon: 'sort', onClick: () => ctx.onSort('asc') }, { label: 'Ordenar decrescente', icon: 'sort', onClick: () => ctx.onSort('desc') });
  if (ctx.onFilter) items.push({ label: 'Filtrar por esta propriedade', icon: 'filter', onClick: () => ctx.onFilter() });
  if (ctx.onGroup && ['select', 'status', 'checkbox', 'multi_select'].includes(col.type)) items.push({ label: 'Agrupar por esta propriedade', icon: 'list', onClick: () => ctx.onGroup() });
  if (ctx.onHide && col.type !== 'title') items.push({ label: 'Ocultar nesta visão', icon: 'eye', onClick: () => ctx.onHide() });
  if (col.type !== 'title') {
    items.push('sep', { label: 'Duplicar propriedade', icon: 'doc', onClick: () => duplicateColumn(db, col.id) });
    items.push({ label: 'Excluir propriedade', icon: 'trash', danger: true, onClick: async () => {
      const extra = col.type === 'relation' && col.twoWay ? ' A coluna espelho no outro banco deixa de ser de mão dupla.' : '';
      if (await confirmDialog(`Excluir a propriedade "${col.name}"? Os valores dela deixam de aparecer.${extra}`)) deleteColumn(db, col.id);
    } });
  }
  const menuEl = h('div.sdb-menu');
  for (const it of items) {
    if (it === 'sep') { menuEl.append(h('div.sdb-sep')); continue; }
    menuEl.append(h('button.sdb-mi' + (it.danger ? '.danger' : ''), { type: 'button', on: { click: () => { p.close(); it.onClick(); } } }, ic(it.icon, 15), h('span.sdb-mi-l', { text: it.label })));
  }
  if (items.length) body.append(h('div.sdb-sep'), menuEl);
  p = pop(anchor, body, { width: 280, className: 'menu' });
  return p;
}

function optionsList(db, col) {
  const wrap = h('div.sdb-optlist');
  const render = () => {
    clear(wrap);
    wrap.append(h('div.sdb-menu-h', null, 'Opções', h('button.sdb-link-btn', { type: 'button', on: { click: () => { const o = addOption(db, col, 'Nova opção'); render(); setTimeout(() => wrap.querySelector(`[data-oid="${o.id}"]`)?.click(), 30); } } }, ic('plus', 12), ' Adicionar')));
    (col.options || []).forEach((o, i) => {
      const grip = h('span.sdb-grip', null, ic('drag', 12));
      const row = h('div.sdb-optline', { dataset: { idx: i } },
        grip, tag(o.name, o.color), h('span.sdb-flex'),
        h('button.sdb-icon-btn.sm', { type: 'button', dataset: { oid: o.id }, 'aria-label': 'Editar opção', on: { click: e => { e.stopPropagation(); optionMenu(db, col, o, e.currentTarget, render); } } }, ic('more', 14)));
      pointerSort(grip, row, wrap, (from, to) => { const [m] = col.options.splice(from, 1); col.options.splice(to, 0, m); savePage(db); render(); });
      wrap.append(row);
    });
  };
  render();
  return wrap;
}

function relationConfig(db, col, rerender) {
  const wrap = h('div.sdb-relcfg');
  const sel = h('select.sdb-select', null, h('option', { value: '', text: 'Escolha um banco…' }));
  listDatabases().then(list => {
    for (const p of list) sel.append(h('option', { value: p.id, text: `${p.icon ? p.icon + ' ' : ''}${p.title || 'Sem título'}${p.id === db.id ? ' (este banco)' : ''}`, selected: p.id === col.targetDb }));
  });
  sel.addEventListener('change', async () => {
    const was2 = col.twoWay;
    if (col.twoWay) await unpairRelation(db, col, true);
    col.targetDb = sel.value || undefined;
    // nome automático: "Relação" vira o nome da planilha linkada (ex.: "Clientes")
    if (col.targetDb && (!col.name || col.name.startsWith(TYPES.relation.label))) {
      const tp = peekDb(col.targetDb); const tt = (tp && (tp.title || tp.page?.title)) || sel.selectedOptions[0]?.text.replace(/^\S+\s/, '');
      if (tt) col.name = tt.replace(/ \(este banco\)$/, '');
    }
    if (col.targetDb && was2) await pairRelation(db, col); else await savePage(db);
    rerender();
  });
  wrap.append(h('label.sdb-field', null, h('span', { text: 'Relacionar com' }), sel));
  if (col.targetDb) {
    const t = peekDb(col.targetDb);
    const sw = h('input', { type: 'checkbox', checked: !!col.twoWay });
    sw.addEventListener('change', async () => {
      if (sw.checked) { await pairRelation(db, col); toast(`Coluna espelho criada em ${t ? t.title : 'outro banco'}`); }
      else if (await confirmDialog('Desligar a mão dupla? A coluna espelho no outro banco será removida.')) await unpairRelation(db, col, true);
      else sw.checked = true;
      rerender();
    });
    let pairedName = '';
    if (col.twoWay && col.pairedCol && t) pairedName = (t.col(col.pairedCol) || {}).name || '';
    wrap.append(h('label.sdb-switch-row', null, h('span.sdb-switch', null, sw, h('i')), h('span', null, h('b', { text: 'Relação de mão dupla' }),
      h('small', { text: col.twoWay ? `Espelho em ${t ? t.title : '…'}: "${pairedName}"` : 'Cria uma coluna espelho no outro banco e mantém os dois lados sincronizados' }))));
    if (t && colorCols(t).length) {
      const cSel = h('select.sdb-select', null,
        h('option', { value: '', text: `Automática (${colorCols(t)[0].name})` }),
        colorCols(t).map(c => h('option', { value: c.id, text: c.name, selected: c.id === col.colorBy })),
        h('option', { value: 'none', text: 'Sem cor', selected: col.colorBy === 'none' }));
      cSel.addEventListener('change', () => { col.colorBy = cSel.value || undefined; savePage(db); });
      wrap.append(h('label.sdb-field', null, h('span', { text: 'Cor das etiquetas' }), cSel));
    }
    if (!t) loadDb(col.targetDb).then(rerender);
  }
  return wrap;
}

function rollupConfig(db, col, rerender) {
  const wrap = h('div.sdb-relcfg');
  const rels = db.cols.filter(c => c.type === 'relation');
  if (!rels.length) { wrap.append(h('p.sdb-hint', { text: 'Crie primeiro uma propriedade Relação; o rollup calcula sobre os itens vinculados.' })); return wrap; }
  const relSel = h('select.sdb-select', null, h('option', { value: '', text: 'Escolha a relação…' }), rels.map(r => h('option', { value: r.id, text: r.name, selected: r.id === col.relationCol })));
  relSel.addEventListener('change', () => { col.relationCol = relSel.value || undefined; col.targetCol = undefined; savePage(db); rerender(); });
  wrap.append(h('label.sdb-field', null, h('span', { text: 'Relação' }), relSel));
  const rc = db.col(col.relationCol);
  if (rc && rc.targetDb) {
    const t = peekDb(rc.targetDb);
    if (!t) { loadDb(rc.targetDb).then(rerender); return wrap; }
    const tSel = h('select.sdb-select', null, h('option', { value: '', text: '(itens vinculados)' }), t.cols.map(c => h('option', { value: c.id, text: c.name, selected: c.id === col.targetCol })));
    tSel.addEventListener('change', () => { col.targetCol = tSel.value || undefined; savePage(db); });
    wrap.append(h('label.sdb-field', null, h('span', { text: 'Propriedade de ' + t.title }), tSel));
    const fSel = h('select.sdb-select', null, Object.entries(ROLLUP_FNS).map(([k, l]) => h('option', { value: k, text: l, selected: (col.fn || 'count') === k })));
    fSel.addEventListener('change', () => { col.fn = fSel.value; savePage(db); });
    wrap.append(h('label.sdb-field', null, h('span', { text: 'Calcular' }), fSel));
  }
  return wrap;
}

// ---------- editor de fórmula ----------
export function openFormulaEditor(db, col, sampleRow) {
  closeAllPops();
  const row = sampleRow || db.list()[0];
  const ta = h('textarea.sdb-fx-in', { spellcheck: 'false', placeholder: 'Ex.: prop("Preço") * prop("Qtd")' });
  ta.value = col.expr || '';
  const prev = h('div.sdb-fx-prev');
  const hint = h('div.sdb-fx-hint', { text: 'Clique numa propriedade ou função para inserir.' });
  const insert = (s, caretBack = 0) => {
    const a = ta.selectionStart, b = ta.selectionEnd;
    ta.value = ta.value.slice(0, a) + s + ta.value.slice(b);
    ta.focus(); const pos = a + s.length - caretBack; ta.setSelectionRange(pos, pos); update();
  };
  const props = h('div.sdb-fx-list', null, h('div.sdb-menu-h', { text: 'Propriedades' }),
    db.cols.filter(c => c.id !== col.id).map(c => h('button.sdb-fx-item', { type: 'button', on: { click: () => insert(`prop("${c.name}")`), mouseenter: () => { hint.textContent = `${c.name} · ${TYPES[c.type].label}`; } } }, typeIcon(c.type, 13), h('span', { text: c.name }))));
  const funcs = h('div.sdb-fx-list', null, h('div.sdb-menu-h', { text: 'Funções' }),
    FUNC_DOCS.map(([n, sig, d]) => h('button.sdb-fx-item', { type: 'button', on: { click: () => insert(n + '()', 1), mouseenter: () => { hint.textContent = `${sig}: ${d}`; } } }, h('code', { text: n }))),
    h('div.sdb-menu-h', { text: 'Operadores' }),
    h('div.sdb-fx-ops', null, ['+', '-', '*', '/', '%', '^', '==', '!=', '>', '<', '>=', '<=', '&&', '||', '!'].map(o => h('button.sdb-fx-op', { type: 'button', text: o, on: { click: () => insert(` ${o} `) } }))));
  function update() {
    clear(prev);
    if (!row) { prev.append(h('span.muted', { text: 'Sem linhas para pré-visualizar.' })); return; }
    const r = previewFormula(db, row, ta.value, col.id);
    prev.append(h('span.sdb-fx-row', { text: (rowTitle(row) || 'Sem título') + ' →' }));
    if (r.cycle) prev.append(h('span.sdb-v-err', { text: '#ciclo' }), h('small', { text: ' ' + r.err }));
    else if (r.err) prev.append(h('span.sdb-v-err', { text: '#erro' }), h('small', { text: ' ' + r.err }));
    else prev.append(h('b', { text: r.v == null || r.v === '' ? '(vazio)' : typeof r.v === 'boolean' ? (r.v ? 'verdadeiro' : 'falso') : formatComputed(col, r.v) }));
  }
  const upd = debounce(update, 120);
  ta.addEventListener('input', upd);
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } e.stopPropagation(); });
  let m;
  const save = () => { col.expr = ta.value.trim(); savePage(db); m && m.close(); };
  const content = h('div.sdb-fx', null,
    h('div.sdb-fx-head', null, ic('sigma', 18), h('b', { text: `Fórmula: ${col.name}` })),
    ta, prev,
    h('div.sdb-fx-cols', null, props, funcs),
    hint,
    h('div.sdb-fx-foot', null, h('span.muted', { text: 'Ctrl+Enter salva' }), h('span.sdb-flex'),
      h('button.sdb-btn.ghost', { type: 'button', text: 'Cancelar', on: { click: () => m.close() } }),
      h('button.sdb-btn.primary', { type: 'button', text: 'Salvar', on: { click: save } })));
  m = modal(content, { width: 640 });
  update();
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 50);
  return m;
}
