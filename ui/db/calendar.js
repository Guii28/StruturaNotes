// Visão Calendário: cada linha no dia da sua data; arrastar muda a data.
import { startDrag } from '../ui.js';
import { h, ic, clear } from './util.js';
import { setProp, createRow, addColumn, newColumn } from './store.js';
import { deadlineCol, isDone, isLate, isoDay, dayOf } from './tasks.js';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function createCalendar(ctx) {
  const { db } = ctx;
  const root = h('div.sdb-cal');
  const now = new Date();
  let year = now.getFullYear(), month = now.getMonth(), dragged = false;

  const dateCol = () => { const v = ctx.view(); const c = v.dateCol && db.col(v.dateCol); return c && c.type === 'date' ? c : deadlineCol(db); };
  const go = d => { const n = new Date(year, month + d, 1); year = n.getFullYear(); month = n.getMonth(); refresh(); };

  async function newOn(col, day) {
    const r = await createRow(db, { ...ctx.prefill(), [col.id]: day });
    ctx.openRow(r.id);
  }

  function chip(col, r) {
    const el = h('div.sdb-cal-item' + (isLate(db, r, col) ? '.late' : isDone(db, r) ? '.done' : ''), {
      tabindex: '0', title: (r.props.title || 'Sem título') + (isLate(db, r, col) ? ' (atrasado)' : ''), text: r.props.title || 'Sem título',
      on: {
        click: e => { e.stopPropagation(); if (!dragged) ctx.openRow(r.id); },
        keydown: e => { if (e.key === 'Enter') ctx.openRow(r.id); },
        pointerdown: e => {
          if (e.button !== 0) return;
          let day = null;
          const clearOver = () => root.querySelectorAll('.over').forEach(n => n.classList.remove('over'));
          startDrag(e, {
            ghost: el,
            onMove(ev) {
              clearOver(); const under = document.elementFromPoint(ev.clientX, ev.clientY); const cell = under && under.closest('.sdb-cal-day');
              day = cell && root.contains(cell) ? cell.dataset.day : null;
              if (day) cell.classList.add('over');
            },
            onEnd(ev, moved) {
              clearOver(); if (!moved) return;
              dragged = true; setTimeout(() => { dragged = false; }, 60);
              if (day && day !== dayOf(r.props[col.id])) setProp(db, r, col.id, day);
            },
            onCancel: clearOver,
          });
        },
      },
    });
    return el;
  }

  function refresh() {
    clear(root);
    const col = dateCol();
    if (!col) {
      root.append(h('div.sdb-empty-s', null, h('p', { text: 'O calendário precisa de uma propriedade de data.' }),
        h('button.sdb-btn.primary', { type: 'button', on: { click: async () => { await addColumn(db, newColumn(db, 'date', 'Prazo')); ctx.refresh(); } } }, 'Criar coluna "Prazo"')));
      return;
    }
    const rows = ctx.rows();
    const byDay = new Map(); const undated = [];
    for (const r of rows) {
      const d = dayOf(r.props[col.id]);
      if (!d) { undated.push(r); continue; }
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push(r);
    }
    const late = rows.filter(r => isLate(db, r, col)).length;
    root.append(h('div.sdb-cal-bar', null,
      h('b', { text: `${MONTHS[month]} ${year}` }), h('span.sdb-cal-col', { text: 'por ' + col.name }),
      late ? h('span.sdb-cal-late', { text: late === 1 ? '1 atrasado' : `${late} atrasados` }) : null,
      h('span.sdb-flex'),
      h('button.sdb-icon-btn', { type: 'button', title: 'Mês anterior', on: { click: () => go(-1) } }, h('span.sdb-rot180', null, ic('chevron-right', 15))),
      h('button.sdb-btn.sm', { type: 'button', text: 'Hoje', on: { click: () => { const t = new Date(); year = t.getFullYear(); month = t.getMonth(); refresh(); } } }),
      h('button.sdb-icon-btn', { type: 'button', title: 'Próximo mês', on: { click: () => go(1) } }, ic('chevron-right', 15))));
    const grid = h('div.sdb-cal-grid', null, WEEK.map(w => h('div.sdb-cal-wd', { text: w })));
    const first = new Date(year, month, 1), lead = first.getDay(), days = new Date(year, month + 1, 0).getDate();
    const cells = Math.ceil((lead + days) / 7) * 7, today = isoDay();
    for (let i = 0; i < cells; i++) {
      const d = new Date(year, month, 1 - lead + i), iso = isoDay(d);
      grid.append(h('div.sdb-cal-day' + (d.getMonth() !== month ? '.out' : '') + (iso === today ? '.today' : ''), { dataset: { day: iso } },
        h('div.sdb-cal-dh', null, h('span.sdb-cal-n', { text: String(d.getDate()) }),
          h('button.sdb-cal-add', { type: 'button', title: 'Novo neste dia', on: { click: () => newOn(col, iso) } }, ic('plus', 12))),
        (byDay.get(iso) || []).map(r => chip(col, r))));
    }
    root.append(grid);
    if (undated.length) root.append(h('div.sdb-cal-undated', null,
      h('span.sdb-cal-col', { text: `Sem ${col.name.toLowerCase()} (${undated.length}) — arraste para um dia` }),
      h('div.sdb-cal-chips', null, undated.map(r => chip(col, r)))));
  }
  return { el: root, refresh, destroy() {} };
}
