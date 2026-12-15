// Visão Calendário (mês e semana): linhas no dia da data, várias fontes coloridas,
// adicionar direto no dia ("Reunião 15h") e arrastar para mudar a data.
import { startDrag } from '../ui.js';
import { h, ic, clear, pop } from './util.js';
import { setProp, createRow, addColumn, newColumn, loadDb, peekDb, savePageSoon, listDatabases } from './store.js';
import { deadlineCol, isDone, isLate, isoDay, dayOf, timeCol, doneCol, quickParse } from './tasks.js';

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MON = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const PALETTE = ['blue', 'green', 'purple', 'orange', 'pink', 'yellow', 'red'];

export function createCalendar(ctx) {
  const { db } = ctx;
  const root = h('div.sdb-cal');
  const now = new Date();
  let cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let dragged = false, adding = null;
  const tried = new Set();

  const view = () => ctx.view();
  const week = () => view().mode === 'week';
  const ownCol = () => { const c = view().dateCol && db.col(view().dateCol); return c && c.type === 'date' ? c : deadlineCol(db); };
  const save = () => savePageSoon(db);
  const move = d => { cursor = week() ? new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 7 * d) : new Date(cursor.getFullYear(), cursor.getMonth() + d, 1); refresh(); };

  /** Camadas: o próprio banco e as outras fontes que o usuário ligou. */
  function layers() {
    const v = view(), out = [], oc = ownCol();
    if (oc) out.push({ db, col: oc, color: v.color || '', own: true, rows: ctx.rows() });
    for (const s of v.sources || []) {
      const d = peekDb(s.db);
      if (!d) { if (!tried.has(s.db)) { tried.add(s.db); loadDb(s.db).then(() => refresh()); } continue; }
      const c = d.col(s.col); if (c) out.push({ db: d, col: c, color: s.color || 'blue', rows: d.list() });
    }
    return out;
  }

  async function addIn(l, day, text) {
    const { title, time } = quickParse(text); if (!title) return;
    const props = { ...ctx.prefill(), title, [l.col.id]: day };
    const tc = timeCol(db); if (tc && time) props[tc.id] = time;
    await createRow(db, props);
  }

  function chip(l, r) {
    const dc = doneCol(l.db), tc = timeCol(l.db), t = tc ? r.props[tc.id] : '';
    const late = isLate(l.db, r, l.col), done = isDone(l.db, r), title = r.props.title || 'Sem título';
    const el = h('div.sdb-cal-item' + (late ? '.late' : '') + (done ? '.done' : '') + (l.color ? '.colored' : ''), {
      tabindex: '0', title: (t ? t + ' · ' : '') + title + (late ? ' (atrasado)' : ''),
      style: l.color ? { '--tc': `var(--c-${l.color})`, '--tb': `var(--c-${l.color}-bg)` } : {},
      on: {
        click: e => { e.stopPropagation(); if (!dragged) ctx.openRow(r.id); },
        keydown: e => { if (e.key === 'Enter') ctx.openRow(r.id); },
        pointerdown: e => {
          if (e.button !== 0 || e.target.closest('.sdb-cal-chk')) return;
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
              if (day && day !== dayOf(r.props[l.col.id])) setProp(l.db, r, l.col.id, day);
            },
            onCancel: clearOver,
          });
        },
      },
    });
    if (dc && dc.type === 'checkbox') el.append(h('button.sdb-cal-chk' + (r.props[dc.id] ? '.on' : ''), { type: 'button', title: r.props[dc.id] ? 'Desmarcar' : 'Marcar como feito', on: { click: e => { e.stopPropagation(); setProp(l.db, r, dc.id, r.props[dc.id] ? undefined : true); } } }, r.props[dc.id] ? ic('check', 10) : null));
    if (t) el.append(h('span.sdb-cal-t', { text: t }));
    el.append(h('span.sdb-cal-n2', { text: title }));
    return el;
  }

  function adder(l, day) {
    const inp = h('input.sdb-cal-in', { placeholder: timeCol(db) ? 'Ex.: Reunião 15h' : 'Novo item', spellcheck: 'true' });
    let closed = false;
    const close = () => { if (closed) return; closed = true; adding = null; refresh(); };
    inp.addEventListener('keydown', async e => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter') { e.preventDefault(); const v = inp.value; inp.value = ''; if (v.trim()) await addIn(l, day, v); }
    });
    inp.addEventListener('blur', () => setTimeout(() => { if (!closed && document.activeElement !== inp) { if (inp.value.trim()) addIn(l, day, inp.value); close(); } }, 120));
    requestAnimationFrame(() => inp.focus());
    return inp;
  }

  function sourcesPop(anchor) {
    const v = view();
    const body = h('div.sdb-cal-src');
    const paint = async () => {
      const dbs = (await listDatabases()).filter(p => p.id !== db.id);
      clear(body).append(h('div.sdb-menu-h', { text: 'Mostrar também neste calendário' }));
      if (!dbs.length) body.append(h('div.sdb-hint', { text: 'Não há outros bancos.' }));
      for (const p of dbs) {
        const dcols = (p.schema.columns || []).filter(c => c.type === 'date'); if (!dcols.length) continue;
        const s = (v.sources || []).find(x => x.db === p.id);
        const row = h('div.sdb-cal-srow', null,
          h('label', null, h('input', { type: 'checkbox', checked: !!s, on: { change: e => {
            if (e.target.checked) { const dc = dcols.find(c => c.deadline || /prazo|entrega|data|postagem/i.test(c.name)) || dcols[0]; v.sources = [...(v.sources || []), { db: p.id, col: dc.id, color: PALETTE[(v.sources || []).length % PALETTE.length] }]; }
            else v.sources = (v.sources || []).filter(x => x.db !== p.id);
            save(); refresh(); paint();
          } } }), h('span', { text: `${p.icon || ''} ${p.title || 'Sem título'}` })));
        if (s) {
          if (dcols.length > 1) row.append(h('select.sdb-in.sm', { on: { change: e => { s.col = e.target.value; save(); refresh(); } } }, dcols.map(c => h('option', { value: c.id, selected: c.id === s.col, text: c.name }))));
          row.append(h('span.sdb-cal-dots', null, PALETTE.map(c => h('button.sdb-cal-dot' + (c === s.color ? '.on' : ''), { type: 'button', title: c, style: { background: `var(--c-${c})` }, on: { click: () => { s.color = c; save(); refresh(); paint(); } } }))));
        }
        body.append(row);
      }
    };
    paint();
    pop(anchor, body, { width: 340 });
  }

  function refresh() {
    clear(root);
    const ls = layers(), l0 = ls[0];
    if (!l0) {
      root.append(h('div.sdb-empty-s', null, h('p', { text: 'O calendário precisa de uma propriedade de data.' }),
        h('button.sdb-btn.primary', { type: 'button', on: { click: async () => { await addColumn(db, newColumn(db, 'date', 'Prazo')); ctx.refresh(); } } }, 'Criar coluna "Prazo"')));
      return;
    }
    const isWeek = week(), today = isoDay(), year = cursor.getFullYear(), month = cursor.getMonth();
    const byDay = new Map(); let late = 0; const undated = [];
    for (const l of ls) for (const r of l.rows) {
      const d = dayOf(r.props[l.col.id]);
      if (!d) { if (l.own) undated.push(r); continue; }
      if (isLate(l.db, r, l.col)) late++;
      if (!byDay.has(d)) byDay.set(d, []);
      byDay.get(d).push({ l, r });
    }
    // início da grade
    let start, cells;
    if (isWeek) { start = new Date(year, month, cursor.getDate() - cursor.getDay()); cells = 7; }
    else { const lead = new Date(year, month, 1).getDay(); start = new Date(year, month, 1 - lead); cells = Math.ceil((lead + new Date(year, month + 1, 0).getDate()) / 7) * 7; }
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + cells - 1);
    const label = isWeek ? `${start.getDate()} ${start.getMonth() === end.getMonth() ? '' : MON[start.getMonth()] + ' '}– ${end.getDate()} ${MON[end.getMonth()]} ${end.getFullYear()}` : `${MONTHS[month]} ${year}`;

    const mode = (k, txt) => h('button.sdb-seg-b' + ((isWeek ? 'week' : 'month') === k ? '.on' : ''), { type: 'button', text: txt, on: { click: () => { view().mode = k; save(); refresh(); } } });
    root.append(h('div.sdb-cal-bar', null,
      h('b', { text: label }),
      late ? h('span.sdb-cal-late', { text: late === 1 ? '1 atrasado' : `${late} atrasados` }) : null,
      ls.length > 1 ? h('span.sdb-cal-leg', null, ls.map(l => h('span.sdb-cal-lg', { style: { '--tc': l.color ? `var(--c-${l.color})` : 'var(--text-2)' } }, h('i'), l.db.title))) : null,
      h('span.sdb-flex'),
      h('span.sdb-seg', null, mode('month', 'Mês'), mode('week', 'Semana')),
      h('button.sdb-btn.sm', { type: 'button', on: { click: e => sourcesPop(e.currentTarget) } }, ic('calendar', 13), ' Fontes'),
      h('button.sdb-icon-btn', { type: 'button', title: 'Anterior', on: { click: () => move(-1) } }, h('span.sdb-rot180', null, ic('chevron-right', 15))),
      h('button.sdb-btn.sm', { type: 'button', text: 'Hoje', on: { click: () => { const t = new Date(); cursor = new Date(t.getFullYear(), t.getMonth(), t.getDate()); refresh(); } } }),
      h('button.sdb-icon-btn', { type: 'button', title: 'Próximo', on: { click: () => move(1) } }, ic('chevron-right', 15))));

    const grid = h('div.sdb-cal-grid' + (isWeek ? '.week' : ''), null, WEEK.map(w => h('div.sdb-cal-wd', { text: w })));
    for (let i = 0; i < cells; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), iso = isoDay(d);
      const items = (byDay.get(iso) || []).sort((a, b) => {
        const ta = (timeCol(a.l.db) && a.r.props[timeCol(a.l.db).id]) || '', tb = (timeCol(b.l.db) && b.r.props[timeCol(b.l.db).id]) || '';
        return ta === tb ? String(a.r.props.title || '').localeCompare(String(b.r.props.title || '')) : !ta ? -1 : !tb ? 1 : ta.localeCompare(tb);
      });
      const cell = h('div.sdb-cal-day' + (!isWeek && d.getMonth() !== month ? '.out' : '') + (iso === today ? '.today' : ''), { dataset: { day: iso }, on: { dblclick: e => { if (e.target === cell) { adding = iso; refresh(); } } } },
        h('div.sdb-cal-dh', null, h('span.sdb-cal-n', { text: String(d.getDate()) }),
          h('button.sdb-cal-add', { type: 'button', title: 'Adicionar neste dia', on: { click: () => { adding = iso; refresh(); } } }, ic('plus', 12))),
        adding === iso ? adder(l0, iso) : null,
        items.map(({ l, r }) => chip(l, r)));
      grid.append(cell);
    }
    root.append(grid);
    if (undated.length) root.append(h('div.sdb-cal-undated', null,
      h('span.sdb-cal-col', { text: `Sem ${l0.col.name.toLowerCase()} (${undated.length}) — arraste para um dia` }),
      h('div.sdb-cal-chips', null, undated.map(r => chip(l0, r)))));
  }
  return { el: root, refresh, destroy() {} };
}
