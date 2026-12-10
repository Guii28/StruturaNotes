// Visão Kanban: colunas por Seleção/Status, arrastar cartões com animação FLIP.
import { h, ic, clear, between } from './util.js';
import { renderValue, editCell, tag } from './props.js';
import { createRow, saveRow, savePage, addColumn, newColumn, setProp } from './store.js';
import { groupRows } from './query.js';

export function cardProps(db, view, row, max = 6) {
  const hidden = view.hidden || [];
  const out = [];
  for (const c of db.cols) {
    if (c.type === 'title' || hidden.includes(c.id) || (view.type === 'kanban' && c.id === view.groupBy)) continue;
    const v = row.props[c.id];
    if (c.type === 'checkbox' && !v) continue;
    if (!['formula', 'rollup', 'created', 'updated', 'checkbox'].includes(c.type) && (v == null || v === '' || (Array.isArray(v) && !v.length))) continue;
    out.push(h('div.sdb-cprop', { title: c.name, dataset: { col: c.id } }, renderValue(db, row, c)));
    if (out.length >= max) break;
  }
  return out;
}

export function flip(nodes, mutate) {
  const first = new Map(nodes().map(n => [n, n.getBoundingClientRect()]));
  mutate();
  for (const n of nodes()) {
    const a = first.get(n); if (!a) continue;
    const b = n.getBoundingClientRect(); const dx = a.left - b.left, dy = a.top - b.top;
    if (!dx && !dy) continue;
    n.style.transition = 'none'; n.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => { n.style.transition = 'transform var(--t) var(--ease)'; n.style.transform = ''; });
  }
}

export function createKanban(ctx) {
  const { db } = ctx;
  const root = h('div.sdb-kanban');
  let dragState = null;

  function ensureGroup() {
    const v = ctx.view();
    let c = v.groupBy && db.col(v.groupBy);
    if (c && ['select', 'status'].includes(c.type)) return c;
    c = db.cols.find(x => x.type === 'status') || db.cols.find(x => x.type === 'select');
    if (c) { v.groupBy = c.id; savePage(db); }
    return c;
  }

  function refresh() {
    if (dragState) { dragState.dirty = true; return; }
    const sx = root.scrollLeft;
    clear(root);
    const v = ctx.view();
    const gcol = ensureGroup();
    if (!gcol) {
      root.append(h('div.sdb-empty', null, h('div.sdb-empty-ic', null, ic('kanban', 28)), h('b', { text: 'O kanban precisa de uma coluna Status ou Seleção' }),
        h('button.sdb-btn.primary', { type: 'button', on: { click: async () => { const c = newColumn(db, 'status'); await addColumn(db, c); v.groupBy = c.id; await savePage(db); } } }, ic('plus', 14), 'Criar propriedade Status')));
      return;
    }
    const rows = ctx.rows();
    const groups = groupRows(db, rows, gcol);
    for (const g of groups) {
      if (v.hideEmptyGroups && !g.rows.length) continue;
      const cards = h('div.sdb-kcards', { dataset: { key: g.key } }, g.rows.map(r => cardEl(r)));
      const col = h('div.sdb-kcol', { dataset: { key: g.key } },
        h('div.sdb-khead', null, g.none ? h('span.sdb-muted-tag', { text: g.label }) : tag(g.label, g.color), h('span.sdb-count', { text: String(g.rows.length) }), h('span.sdb-flex'),
          h('button.sdb-icon-btn.sm', { type: 'button', title: 'Novo cartão', on: { click: () => newCard(g, gcol, cards, true) } }, ic('plus', 14))),
        cards,
        h('button.sdb-knew', { type: 'button', on: { click: () => newCard(g, gcol, cards) } }, ic('plus', 13), 'Novo'));
      col.style.setProperty('--kc', `var(--c-${g.color || 'gray'}-bg)`);
      root.append(col);
    }
    root.scrollLeft = sx;
  }

  function cardEl(r) {
    const card = h('div.sdb-card', { dataset: { id: r.id }, tabindex: '0' },
      h('div.sdb-card-t', null, r.props.title ? h('span', { text: r.props.title }) : h('span.muted', { text: 'Sem título' })),
      ...cardProps(db, ctx.view(), r));
    card.addEventListener('pointerdown', e => startDrag(e, card, r));
    card.addEventListener('keydown', e => { if (e.key === 'Enter') ctx.openRow(r.id); });
    return card;
  }

  async function newCard(g, gcol, cardsEl, top) {
    const props = { ...ctx.prefill() };
    if (!g.none) props[gcol.id] = g.key; else delete props[gcol.id];
    const list = g.rows;
    const sort = top ? between(null, list[0]?.sort) : between(list[list.length - 1]?.sort, null);
    const r = await createRow(db, props, sort);
    requestAnimationFrame(() => {
      const card = root.querySelector(`.sdb-card[data-id="${CSS.escape(r.id)}"]`);
      if (!card) return;
      card.classList.add('sdb-appear');
      const t = card.querySelector('.sdb-card-t');
      editCell(db, r, db.col('title'), t, { selectAll: true });
    });
  }

  function startDrag(e, card, row) {
    if (e.button !== 0 || e.target.closest('a,button,input,.sdb-rel')) return;
    const x0 = e.clientX, y0 = e.clientY; let ghost = null, raf = 0, lastEv = e;
    const allCards = () => [...root.querySelectorAll('.sdb-card')];
    const move = ev => {
      lastEv = ev;
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        const r = card.getBoundingClientRect();
        ghost = card.cloneNode(true); ghost.classList.add('sdb-card-ghost');
        Object.assign(ghost.style, { width: r.width + 'px', left: r.left + 'px', top: r.top + 'px' });
        ghost._dx = x0 - r.left; ghost._dy = y0 - r.top;
        document.body.append(ghost); card.classList.add('sdb-card-ph');
        document.body.classList.add('sdb-dragging');
        dragState = { dirty: false };
        tick();
      }
      ghost.style.left = (ev.clientX - ghost._dx) + 'px'; ghost.style.top = (ev.clientY - ghost._dy) + 'px';
      // alvo
      const colEl = [...root.querySelectorAll('.sdb-kcol')].find(c => { const b = c.getBoundingClientRect(); return ev.clientX >= b.left && ev.clientX <= b.right; });
      if (!colEl) return;
      const list = colEl.querySelector('.sdb-kcards');
      const others = [...list.children].filter(n => n !== card);
      let before = null;
      for (const n of others) { const b = n.getBoundingClientRect(); if (ev.clientY < b.top + b.height / 2) { before = n; break; } }
      if (card.parentElement === list && (before ? card.nextElementSibling === before : card === list.lastElementChild)) return;
      flip(allCards, () => list.insertBefore(card, before));
      root.querySelectorAll('.sdb-kcol').forEach(c => c.classList.toggle('over', c === colEl));
    };
    const tick = () => {
      if (!ghost) return;
      const b = root.getBoundingClientRect(); const x = lastEv.clientX;
      if (x < b.left + 60) root.scrollLeft -= 14; else if (x > b.right - 60) root.scrollLeft += 14;
      raf = requestAnimationFrame(tick);
    };
    const up = async ev => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('blur', up); cancelAnimationFrame(raf);
      if (!ghost) { if (ev && ev.type === 'pointerup' && !e.target.closest('.sdb-cprop .sdb-check')) ctx.openRow(row.id); return; }
      const r = card.getBoundingClientRect();
      ghost.style.transition = 'left var(--t) var(--ease), top var(--t) var(--ease), transform var(--t) var(--ease)';
      ghost.style.left = r.left + 'px'; ghost.style.top = r.top + 'px'; ghost.style.transform = 'none';
      root.querySelectorAll('.sdb-kcol').forEach(c => c.classList.remove('over'));
      document.body.classList.remove('sdb-dragging');
      setTimeout(() => { ghost.remove(); card.classList.remove('sdb-card-ph'); }, 200);
      // grava grupo e posição
      const list = card.parentElement; const key = list.dataset.key;
      const gcol = db.col(ctx.view().groupBy);
      const prev = card.previousElementSibling && db.rows.get(card.previousElementSibling.dataset.id);
      const next = card.nextElementSibling && db.rows.get(card.nextElementSibling.dataset.id);
      const st = dragState; dragState = null;
      const oldKey = row.props[gcol.id] || '';
      let changed = false;
      if (!ctx.view().sort?.length) { const ns = between(prev?.sort, next?.sort); if (ns !== row.sort) { row.sort = ns; changed = true; } }
      if (key !== oldKey) { if (key) row.props[gcol.id] = key; else delete row.props[gcol.id]; changed = true; }
      if (changed) setTimeout(() => saveRow(db, row), 200);
      else setTimeout(refresh, 200);
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('blur', up);
  }

  return { el: root, refresh, destroy() {} };
}
export { setProp };
