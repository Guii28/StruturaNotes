// Popovers da barra da visão: Filtro, Ordenar, Agrupar, Propriedades.
import { h, ic, clear, pop, pointerSort, TYPES } from './util.js';
import { savePage } from './store.js';
import { opsFor, OP_LABEL, opNeedsValue, kindOf, groupable, defaultOp } from './query.js';
import { typeIcon, addPropertyMenu } from './props.js';

/** Editor de lista de filtros reaproveitável (visões e widgets do dashboard). */
export function filterEditor(db, filters, onChange, { compact } = {}) {
  const wrap = h('div.sdb-flist');
  const render = () => {
    clear(wrap);
    if (!filters.length) wrap.append(h('div.sdb-empty-s', { text: 'Nenhum filtro. As linhas aparecem todas.' }));
    filters.forEach((f, i) => {
      const col = db.col(f.col);
      const colSel = h('select.sdb-select.sm', null, db.cols.map(c => h('option', { value: c.id, text: c.name, selected: c.id === f.col })));
      colSel.addEventListener('change', () => { f.col = colSel.value; f.op = defaultOp(db.col(f.col)); f.value = ''; onChange(); render(); });
      const opSel = h('select.sdb-select.sm', null, opsFor(col).map(o => h('option', { value: o, text: OP_LABEL[o], selected: o === (f.op || defaultOp(col)) })));
      opSel.addEventListener('change', () => { f.op = opSel.value; onChange(); render(); });
      let val = null;
      if (opNeedsValue(f.op || defaultOp(col))) {
        const k = kindOf(col);
        if (k === 'select' || k === 'multi') {
          val = h('select.sdb-select.sm', null, h('option', { value: '', text: 'Escolha…' }), (col.options || []).map(o => h('option', { value: o.id, text: o.name, selected: o.id === f.value })));
          val.addEventListener('change', () => { f.value = val.value; onChange(); });
        } else {
          val = h('input.sdb-in.sm', { type: k === 'date' ? 'date' : 'text', value: f.value || '', placeholder: 'Valor', inputmode: k === 'number' ? 'decimal' : null });
          let t; val.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { f.value = val.value; onChange(); }, 220); });
        }
      }
      wrap.append(h('div.sdb-frow', null, colSel, opSel, val || h('span.sdb-flex'),
        h('button.sdb-icon-btn.sm', { type: 'button', 'aria-label': 'Remover filtro', on: { click: () => { filters.splice(i, 1); onChange(); render(); } } }, ic('close', 13))));
    });
    wrap.append(h('button.sdb-link-btn', { type: 'button', on: { click: () => {
      const c = db.cols.find(x => x.type !== 'title') || db.cols[0];
      filters.push({ col: c.id, op: defaultOp(c), value: '' }); onChange(); render();
    } } }, ic('plus', 13), ' Adicionar filtro'));
  };
  render();
  wrap._render = render;
  return wrap;
}

export function filterPop(db, view, anchor, onChange, focusCol) {
  view.filter ||= [];
  if (focusCol && !view.filter.some(f => f.col === focusCol)) { const c = db.col(focusCol); view.filter.push({ col: focusCol, op: defaultOp(c), value: '' }); }
  const save = () => { savePage(db); onChange && onChange(); };
  return pop(anchor, h('div.sdb-tbpop', null, h('div.sdb-menu-h', { text: 'Filtros' }), filterEditor(db, view.filter, save)), { width: 470 });
}

export function sortPop(db, view, anchor, onChange) {
  view.sort ||= [];
  const wrap = h('div.sdb-tbpop');
  const save = () => { savePage(db); onChange && onChange(); };
  const render = () => {
    clear(wrap);
    wrap.append(h('div.sdb-menu-h', { text: 'Ordenar' }));
    if (!view.sort.length) wrap.append(h('div.sdb-empty-s', { text: 'Sem ordenação: vale a ordem manual das linhas.' }));
    view.sort.forEach((s, i) => {
      const cs = h('select.sdb-select.sm', null, db.cols.map(c => h('option', { value: c.id, text: c.name, selected: c.id === s.col })));
      cs.addEventListener('change', () => { s.col = cs.value; save(); });
      const ds = h('select.sdb-select.sm', null, h('option', { value: 'asc', text: 'Crescente', selected: s.dir !== 'desc' }), h('option', { value: 'desc', text: 'Decrescente', selected: s.dir === 'desc' }));
      ds.addEventListener('change', () => { s.dir = ds.value; save(); });
      wrap.append(h('div.sdb-frow', null, cs, ds, h('button.sdb-icon-btn.sm', { type: 'button', 'aria-label': 'Remover', on: { click: () => { view.sort.splice(i, 1); save(); render(); } } }, ic('close', 13))));
    });
    wrap.append(h('button.sdb-link-btn', { type: 'button', on: { click: () => { const c = db.cols.find(x => !view.sort.some(s => s.col === x.id)) || db.cols[0]; view.sort.push({ col: c.id, dir: 'asc' }); save(); render(); } } }, ic('plus', 13), ' Adicionar ordenação'));
  };
  render();
  return pop(anchor, wrap, { width: 380 });
}

export function groupPop(db, view, anchor, onChange) {
  const wrap = h('div.sdb-tbpop.menu');
  const opts = db.cols.filter(groupable);
  const save = () => { savePage(db); onChange && onChange(); };
  const render = () => {
    clear(wrap);
    wrap.append(h('div.sdb-menu-h', { text: view.type === 'kanban' ? 'Colunas do kanban por' : 'Agrupar por' }));
    if (view.type !== 'kanban') wrap.append(h('button.sdb-mi' + (!view.groupBy ? '.active' : ''), { type: 'button', on: { click: () => { delete view.groupBy; save(); render(); } } }, h('span.sdb-ic-sp'), h('span.sdb-mi-l', { text: 'Nenhum' }), !view.groupBy ? ic('check', 14) : null));
    for (const c of opts) {
      if (view.type === 'kanban' && !['select', 'status'].includes(c.type)) continue;
      wrap.append(h('button.sdb-mi' + (view.groupBy === c.id ? '.active' : ''), { type: 'button', on: { click: () => { view.groupBy = c.id; save(); render(); } } }, typeIcon(c.type, 15), h('span.sdb-mi-l', { text: c.name }), view.groupBy === c.id ? ic('check', 14) : null));
    }
    if (!opts.length) wrap.append(h('div.sdb-empty-s', { text: 'Crie uma propriedade Seleção, Status ou Caixa de seleção para agrupar.' }));
    if (view.groupBy) {
      wrap.append(h('div.sdb-sep'));
      const sw = h('input', { type: 'checkbox', checked: !!view.hideEmptyGroups });
      sw.addEventListener('change', () => { view.hideEmptyGroups = sw.checked; save(); });
      wrap.append(h('label.sdb-switch-row.sm', null, h('span.sdb-switch', null, sw, h('i')), h('span', { text: 'Ocultar grupos vazios' })));
    }
  };
  render();
  return pop(anchor, wrap, { width: 260 });
}

export function propsPop(db, view, anchor, onChange) {
  view.hidden ||= [];
  const wrap = h('div.sdb-tbpop.menu');
  const save = () => { savePage(db); onChange && onChange(); };
  const render = () => {
    clear(wrap);
    const shown = db.cols.filter(c => !view.hidden.includes(c.id)).length;
    wrap.append(h('div.sdb-menu-h', null, view.type === 'table' ? 'Propriedades na tabela' : 'Propriedades nos cartões',
      h('button.sdb-link-btn', { type: 'button', on: { click: () => { view.hidden = shown > 1 ? db.cols.filter(c => c.type !== 'title').map(c => c.id) : []; save(); render(); } } }, shown > 1 ? 'Ocultar todas' : 'Mostrar todas')));
    db.cols.forEach((c, i) => {
      const hid = view.hidden.includes(c.id);
      const grip = h('span.sdb-grip', null, ic('drag', 12));
      const line = h('div.sdb-propline' + (hid ? '.off' : ''), null,
        grip, typeIcon(c.type, 14), h('span.sdb-mi-l', { text: c.name }),
        c.type === 'title' ? h('span.sdb-mi-r', { text: 'sempre' }) :
          h('button.sdb-icon-btn.sm' + (hid ? '' : '.on'), { type: 'button', 'aria-label': hid ? 'Mostrar' : 'Ocultar', title: hid ? 'Mostrar' : 'Ocultar', on: { click: () => {
            view.hidden = hid ? view.hidden.filter(x => x !== c.id) : [...view.hidden, c.id]; save(); render();
          } } }, ic('eye', 14)));
      pointerSort(grip, line, wrap, (from, to) => { const [m] = db.cols.splice(from, 1); db.cols.splice(to, 0, m); save(); render(); });
      wrap.append(line);
    });
    wrap.append(h('div.sdb-sep'), h('button.sdb-mi', { type: 'button', on: { click: e => addPropertyMenu(db, e.currentTarget, () => { render(); onChange && onChange(); }) } }, ic('plus', 15), h('span.sdb-mi-l', { text: 'Nova propriedade' })));
  };
  render();
  return pop(anchor, wrap, { width: 290 });
}
export { TYPES };
