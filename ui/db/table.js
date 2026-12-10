// Visão Tabela: virtualizada (só desenha as linhas visíveis), colunas
// redimensionáveis e reordenáveis, edição no lugar, rodapé de cálculo,
// seleção múltipla e agrupamento.
import { h, ic, clear, popMenu } from './util.js';
import { renderValue, editCell, columnMenu, addPropertyMenu, typeIcon, tag } from './props.js';
import { createRow, deleteRows, savePage, savePageSoon, generation } from './store.js';
import { groupRows, calcsFor, CALCS, calc } from './query.js';
import { confirmDialog } from '../ui.js';

const ROW_H = 36, GROUP_H = 44, SEL_W = 34, ADD_W = 44;

export function scrollParentOf(el) {
  for (let n = el.parentElement; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (/(auto|scroll|overlay)/.test(s.overflowY) && n.scrollHeight >= n.clientHeight) return n;
  }
  return window;
}

export function createTable(ctx) {
  const { db } = ctx;
  const sel = new Set();
  const collapsed = new Set();
  let items = [], offs = [], total = 0, cols = [], limit = ctx.inline ? 30 : Infinity, allRows = [];
  const cache = new Map(); // rowId -> {el, g}
  let sig = '';

  const root = h('div.sdb-table');
  const headIn = h('div.sdb-thead-in');
  const head = h('div.sdb-thead', null, headIn);
  const space = h('div.sdb-tspace');
  const after = h('div.sdb-tafter');
  const scroller = h('div.sdb-tscroll', null, space, after);
  const selbar = h('div.sdb-selbar');
  root.append(selbar, head, scroller);

  scroller.addEventListener('scroll', () => { headIn.style.transform = `translateX(${-scroller.scrollLeft}px)`; }, { passive: true });

  let sp = null, rafId = 0;
  const onScroll = () => { if (!rafId) rafId = requestAnimationFrame(() => { rafId = 0; paint(); }); };
  const ro = new ResizeObserver(onScroll);
  requestAnimationFrame(() => {
    sp = scrollParentOf(root);
    (sp === window ? window : sp).addEventListener('scroll', onScroll, { passive: true });
    ro.observe(root);
    paint();
  });

  const view = () => ctx.view();
  const visibleCols = () => db.cols.filter(c => c.type === 'title' || !(view().hidden || []).includes(c.id));
  const cw = c => c.width || (c.type === 'title' ? 280 : 180);

  function setWidths() {
    let w = SEL_W;
    for (const c of cols) { root.style.setProperty('--cw-' + c.id, cw(c) + 'px'); w += cw(c); }
    w += ADD_W;
    root.style.setProperty('--tw', w + 'px');
    return w;
  }

  // ---------- cabeçalho ----------
  function renderHead() {
    clear(headIn);
    const allSel = allRows.length && allRows.every(r => sel.has(r.id));
    headIn.append(h('div.sdb-th.sel', null, selBox(allSel, () => { if (allSel) sel.clear(); else allRows.forEach(r => sel.add(r.id)); refreshSel(); })));
    cols.forEach((c, i) => {
      const th = h('div.sdb-th', { style: { width: `var(--cw-${c.id})` }, dataset: { col: c.id }, title: c.name },
        typeIcon(c.type, 14), h('span.sdb-th-l', { text: c.name }),
        c.type === 'relation' && c.twoWay ? h('span.sdb-th-badge', { title: 'Relação de mão dupla', text: '⇄' }) : null);
      const grip = h('div.sdb-resize', { title: 'Arraste para redimensionar' });
      th.append(grip);
      grip.addEventListener('pointerdown', e => startResize(e, c, th));
      th.addEventListener('pointerdown', e => { if (e.target === grip || e.button !== 0) return; startColDrag(e, c, th, i); });
      headIn.append(th);
    });
    if (!ctx.inline || true) headIn.append(h('button.sdb-th.add', { type: 'button', title: 'Nova propriedade', on: { click: e => addPropertyMenu(db, e.currentTarget, col => {
      ctx.refresh(); requestAnimationFrame(() => { const th = headIn.querySelector(`[data-col="${col.id}"]`); th && openColMenu(col, th); });
    }) } }, ic('plus', 15)));
  }
  function openColMenu(c, th) {
    columnMenu(db, c, th, {
      onSort: dir => { view().sort = [{ col: c.id, dir }]; savePage(db); },
      onFilter: () => ctx.openFilter(c.id),
      onGroup: () => { view().groupBy = c.id; savePage(db); },
      onHide: () => { const v = view(); v.hidden = [...(v.hidden || []), c.id]; savePage(db); },
    });
  }
  function startResize(e, c, th) {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = cw(c);
    th.classList.add('resizing'); document.body.classList.add('sdb-col-resize');
    const move = ev => { c.width = Math.max(70, Math.round(w0 + ev.clientX - x0)); setWidths(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); th.classList.remove('resizing'); document.body.classList.remove('sdb-col-resize'); savePageSoon(db, 200); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
  function startColDrag(e, c, th) {
    const x0 = e.clientX, y0 = e.clientY; let dragging = false, ghost, line, target = null;
    const move = ev => {
      if (!dragging && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!dragging) {
        dragging = true;
        const r = th.getBoundingClientRect();
        ghost = th.cloneNode(true); ghost.classList.add('sdb-th-ghost');
        Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
        document.body.append(ghost); th.classList.add('dragging');
        line = h('div.sdb-col-line'); document.body.append(line);
        ghost._dx = x0 - r.left;
      }
      ghost.style.left = (ev.clientX - ghost._dx) + 'px';
      const ths = [...headIn.querySelectorAll('.sdb-th[data-col]')];
      let best = null;
      for (const t of ths) { const r = t.getBoundingClientRect(); if (ev.clientX < r.left + r.width / 2) { best = { el: t, x: r.left, before: true }; break; } best = { el: t, x: r.right, before: false }; }
      target = best;
      if (best) { const hr = head.getBoundingClientRect(); Object.assign(line.style, { left: best.x - 1 + 'px', top: hr.top + 'px', height: Math.min(innerHeight - hr.top, root.getBoundingClientRect().bottom - hr.top) + 'px' }); }
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      if (!dragging) { openColMenu(c, th); return; }
      ghost.remove(); line.remove(); th.classList.remove('dragging');
      if (target && target.el.dataset.col !== c.id) {
        const all = db.cols; const from = all.indexOf(c); all.splice(from, 1);
        let to = all.findIndex(x => x.id === target.el.dataset.col); if (!target.before) to++;
        all.splice(to, 0, c); savePage(db);
      }
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }

  // ---------- itens virtuais ----------
  function buildItems() {
    const v = view();
    allRows = ctx.rows();
    const gcol = v.groupBy && db.col(v.groupBy);
    items = [];
    if (gcol) {
      for (const g of groupRows(db, allRows, gcol)) {
        if (v.hideEmptyGroups && !g.rows.length) continue;
        items.push({ g, h: GROUP_H });
        if (!collapsed.has(g.key)) for (const r of g.rows) items.push({ r, h: ROW_H, g });
      }
    } else {
      const lim = Math.min(allRows.length, limit);
      for (let i = 0; i < lim; i++) items.push({ r: allRows[i], h: ROW_H });
    }
    offs = new Array(items.length); total = 0;
    for (let i = 0; i < items.length; i++) { offs[i] = total; total += items[i].h; }
    space.style.height = total + 'px';
  }
  function findIndex(y) { let lo = 0, hi = items.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (offs[m] <= y) lo = m; else hi = m - 1; } return lo; }

  function paint() {
    if (!root.isConnected) return;
    const rr = space.getBoundingClientRect();
    let vt = 0, vb = innerHeight;
    if (sp && sp !== window) { const s = sp.getBoundingClientRect(); vt = Math.max(0, s.top); vb = Math.min(innerHeight, s.bottom); }
    const y0 = Math.max(0, vt - rr.top - 400), y1 = Math.max(0, vb - rr.top + 400);
    const keep = new Set();
    if (items.length && y1 > 0 && y0 < total) {
      const a = findIndex(y0), b = findIndex(y1);
      const g = generation();
      for (let i = a; i <= b; i++) {
        const it = items[i]; const key = it.r ? it.r.id + (it.g ? '@' + it.g.key : '') : 'g:' + it.g.key + (collapsed.has(it.g.key) ? ':c' : ':o') + ':' + it.g.rows.length;
        keep.add(key);
        let c = cache.get(key);
        if (!c || c.g !== g || c.sig !== sig || c.sel !== (it.r ? sel.has(it.r.id) : null)) {
          const el = it.r ? rowEl(it.r) : groupEl(it.g);
          if (c) c.el.replaceWith(el); else space.append(el);
          c = { el, g, sig, sel: it.r ? sel.has(it.r.id) : null }; cache.set(key, c);
        }
        c.el.style.transform = `translateY(${offs[i]}px)`;
      }
    }
    for (const [k, c] of cache) if (!keep.has(k)) { c.el.remove(); cache.delete(k); }
  }

  function selBox(on, fn) {
    return h('button.sdb-rowsel' + (on ? '.on' : ''), { type: 'button', 'aria-label': 'Selecionar', on: { click: e => { e.stopPropagation(); fn(); } } },
      h('span', { html: '<svg viewBox="0 0 16 16" width="11" height="11"><path d="M4 8.5l2.6 2.6L12 5.6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' }));
  }
  function rowEl(r) {
    const tr = h('div.sdb-tr' + (sel.has(r.id) ? '.selected' : ''), { dataset: { id: r.id } });
    tr.append(h('div.sdb-td.sel', null, selBox(sel.has(r.id), () => { sel.has(r.id) ? sel.delete(r.id) : sel.add(r.id); refreshSel(); })));
    for (const c of cols) {
      const td = h('div.sdb-td.t-' + c.type, { style: { width: `var(--cw-${c.id})` }, dataset: { col: c.id } }, renderValue(db, r, c));
      if (c.type === 'title') td.append(h('button.sdb-open', { type: 'button', on: { click: e => { e.stopPropagation(); ctx.openRow(r.id); } } }, ic('arrow-up-right', 12), 'Abrir'));
      td.addEventListener('click', e => { if (e.target.closest('a,.sdb-rel,.sdb-check,.sdb-open')) return; startEdit(r, c, td); });
      tr.append(td);
    }
    tr.append(h('div.sdb-td.addc'));
    return tr;
  }
  function startEdit(r, c, td) {
    td.classList.add('editing');
    editCell(db, r, c, td, {
      onDone: () => td.classList.remove('editing'),
      onEnter: () => { if (c.type === 'title') moveEdit(r, c, 1); },
      onTab: back => moveEditCol(r, c, back ? -1 : 1),
    });
  }
  function cellOf(rowId, colId) { return space.querySelector(`.sdb-tr[data-id="${CSS.escape(rowId)}"] .sdb-td[data-col="${CSS.escape(colId)}"]`); }
  function moveEdit(r, c, d) {
    const i = items.findIndex(it => it.r && it.r.id === r.id); const n = items[i + d];
    if (n && n.r) requestAnimationFrame(() => { const td = cellOf(n.r.id, c.id); td && startEdit(n.r, c, td); });
  }
  function moveEditCol(r, c, d) {
    const i = cols.indexOf(c); const n = cols[i + d];
    if (n && ['title', 'text', 'number', 'url'].includes(n.type)) requestAnimationFrame(() => { const td = cellOf(r.id, n.id); td && startEdit(r, n, td); });
  }
  function groupEl(g) {
    const n = g.rows.length; const isC = collapsed.has(g.key);
    return h('div.sdb-tgroup', null,
      h('button.sdb-tgroup-h', { type: 'button', on: { click: () => { collapsed.has(g.key) ? collapsed.delete(g.key) : collapsed.add(g.key); ctx.refresh(); } } },
        h('span.sdb-chev' + (isC ? '' : '.open'), null, ic('chevron-right', 13)), g.none ? h('span.sdb-muted-tag', { text: g.label }) : tag(g.label, g.color), h('span.sdb-count', { text: String(n) })),
      h('button.sdb-icon-btn.sm.sdb-tgroup-add', { type: 'button', title: 'Nova linha neste grupo', on: { click: () => newRow(groupProps(g)) } }, ic('plus', 14)));
  }
  function groupProps(g) {
    const c = db.col(view().groupBy); if (!c || g.none) return {};
    if (c.type === 'checkbox') return g.key === 'true' ? { [c.id]: true } : {};
    if (c.type === 'multi_select') return { [c.id]: [g.key] };
    return { [c.id]: g.key };
  }

  async function newRow(extra = {}) {
    const r = await createRow(db, { ...ctx.prefill(), ...extra });
    if (limit !== Infinity && !view().groupBy) limit = Math.max(limit, allRows.length + 1);
    ctx.refresh();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const i = items.findIndex(it => it.r && it.r.id === r.id);
      if (i < 0) return;
      const rr = space.getBoundingClientRect(); const y = rr.top + offs[i];
      if (y < 0 || y > innerHeight - 80) {
        const target = offs[i] - 120;
        if (sp === window || !sp) window.scrollBy({ top: y - innerHeight / 2 }); else sp.scrollTop += y - (sp.getBoundingClientRect().top + sp.clientHeight / 2);
        void target;
      }
      paint();
      const td = cellOf(r.id, 'title'); const c = db.col('title');
      if (td && c) startEdit(r, c, td);
    }));
  }

  // ---------- depois das linhas: "Novo", "mostrar mais" e cálculos ----------
  function renderAfter() {
    clear(after);
    if (limit !== Infinity && !view().groupBy && allRows.length > limit) {
      after.append(h('button.sdb-tnew.more', { type: 'button', on: { click: () => { limit += 50; ctx.refresh(); } } }, ic('chevron-down', 14), `Mostrar mais (${allRows.length - limit})`));
    }
    after.append(h('button.sdb-tnew', { type: 'button', on: { click: () => newRow() } }, ic('plus', 14), 'Nova linha'));
    const v = view(); v.calc ||= {};
    const foot = h('div.sdb-tfoot', null, h('div.sdb-td.sel'));
    for (const c of cols) {
      const fn = v.calc[c.id];
      const val = fn && fn !== 'none' ? calc(db, allRows, c, fn) : '';
      foot.append(h('button.sdb-tcalc' + (fn && fn !== 'none' ? '.on' : ''), { type: 'button', style: { width: `var(--cw-${c.id})` }, on: { click: e => {
        popMenu(e.currentTarget, calcsFor(c).map(k => ({ label: CALCS[k], checked: (fn || 'none') === k, onClick: () => { if (k === 'none') delete v.calc[c.id]; else v.calc[c.id] = k; savePage(db); } })), { placement: 'bottom-start' });
      } } }, fn && fn !== 'none' ? [h('span.sdb-tcalc-k', { text: CALCS[fn] }), h('span.sdb-tcalc-v', { text: val || '—' })] : h('span.sdb-tcalc-k.hint', { text: 'Calcular' }), ic('chevron-down', 11)));
    }
    after.append(foot);
  }

  function refreshSel() {
    clear(selbar);
    const ids = [...sel].filter(id => db.rows.has(id));
    sel.clear(); ids.forEach(id => sel.add(id));
    selbar.classList.toggle('show', ids.length > 0);
    if (ids.length) selbar.append(
      h('span', { text: ids.length === 1 ? '1 selecionada' : `${ids.length} selecionadas` }),
      h('button.sdb-btn.sm.danger', { type: 'button', on: { click: async () => {
        if (!(await confirmDialog(`Excluir ${ids.length === 1 ? 'a linha selecionada' : ids.length + ' linhas'}? Não dá para desfazer.`))) return;
        sel.clear(); await deleteRows(db, ids);
      } } }, ic('trash', 13), 'Excluir'),
      h('button.sdb-btn.sm.ghost', { type: 'button', on: { click: () => { sel.clear(); refreshSel(); } } }, 'Limpar seleção'));
    renderHead();
    paint();
  }
  const onKey = e => {
    if (!sel.size || !root.isConnected || /INPUT|TEXTAREA/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
    if (e.key === 'Escape') { sel.clear(); refreshSel(); }
    if (e.key === 'Delete') { e.preventDefault(); selbar.querySelector('.danger')?.click(); }
  };
  document.addEventListener('keydown', onKey);

  function refresh() {
    cols = visibleCols();
    const newSig = cols.map(c => c.id + ':' + c.type + ':' + (c.format || '') + ':' + (c.options || []).map(o => o.id + o.name + o.color).join(',')).join('|') + '#' + generation();
    sig = newSig;
    const w = setWidths();
    head.style.width = '100%';
    space.style.width = w + 'px'; after.style.width = w + 'px';
    buildItems(); renderHead(); renderAfter();
    if (sel.size) refreshSel();
    paint();
  }

  return {
    el: root, refresh, newRow,
    destroy() {
      document.removeEventListener('keydown', onKey);
      if (sp) (sp === window ? window : sp).removeEventListener('scroll', onScroll);
      ro.disconnect(); cancelAnimationFrame(rafId);
    },
  };
}
