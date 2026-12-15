// Bloco "Agenda do dia": tudo que vence naquele dia (de qualquer banco), mais os atrasados quando é hoje.
import { api } from '../api.js';
import { h, ic, clear } from './util.js';
import { listDatabases, loadDb, setProp, createRow, subscribe } from './store.js';
import { isDeadline, isDone, isLate, timeCol, doneCol, quickParse, dayOf, isoDay, agendaSchema } from './tasks.js';
import { openRow } from './peek.js';

export function mountDayList(container, { day } = {}) {
  const today = isoDay(), target = day || today, isToday = target === today;
  const root = h('div.sdb-dl');
  container.append(root);
  let dbs = [], destroyed = false, raf = 0, input = '';

  const agenda = () => dbs.find(d => d.cols.some(c => c.type === 'time') && d.cols.some(c => c.type === 'date' && c.deadline)) || null;

  async function load() {
    const pages = await listDatabases();
    dbs = (await Promise.all(pages.map(p => loadDb(p.id)))).filter(Boolean);
    if (!destroyed) paint();
  }

  function items() {
    const out = [];
    for (const d of dbs) {
      for (const c of d.cols.filter(isDeadline)) for (const r of d.list()) {
        const v = dayOf(r.props[c.id]); if (!v) continue;
        const late = isLate(d, r, c) && isToday;
        if (v === target || late) out.push({ d, r, c, late: late && v !== target, day: v });
      }
    }
    return out;
  }

  const tOf = it => { const tc = timeCol(it.d); return (tc && it.r.props[tc.id]) || ''; };

  function row(it) {
    const dc = doneCol(it.d), done = isDone(it.d, it.r), t = tOf(it);
    return h('div.sdb-dl-i' + (done ? '.done' : '') + (it.late ? '.late' : ''), null,
      dc && dc.type === 'checkbox'
        ? h('button.sdb-cal-chk' + (it.r.props[dc.id] ? '.on' : ''), { type: 'button', title: 'Marcar como feito', on: { click: () => setProp(it.d, it.r, dc.id, it.r.props[dc.id] ? undefined : true) } }, it.r.props[dc.id] ? ic('check', 10) : null)
        : h('span.sdb-dl-dot'),
      t ? h('span.sdb-cal-t', { text: t }) : null,
      h('button.sdb-dl-t', { type: 'button', text: it.r.props.title || 'Sem título', on: { click: () => openRow(it.r.id) } }),
      h('span.sdb-dl-src', { text: it.d.title }));
  }

  function paint() {
    if (destroyed) return;
    const list = items().sort((a, b) => (isDone(a.d, a.r) - isDone(b.d, b.r)) || (a.late ? -1 : 0) - (b.late ? -1 : 0) || tOf(a).localeCompare(tOf(b)));
    clear(root);
    if (!list.length) root.append(h('div.sdb-dl-empty', { text: isToday ? 'Nada marcado para hoje.' : 'Nada marcado para este dia.' }));
    list.forEach(it => root.append(row(it)));
    const ag = agenda();
    if (!ag) { root.append(h('button.sdb-btn.sm', { type: 'button', on: { click: async () => { await api.savePage(api.newPage({ kind: 'database', title: 'Agenda', icon: '📅', schema: agendaSchema(api.uid) })); load(); } } }, ic('plus', 13), ' Criar a Agenda')); return; }
    const inp = h('input.sdb-dl-in', { placeholder: 'Adicionar à agenda… (ex.: Ligar para o cliente 15h)', value: input, spellcheck: 'true' });
    inp.addEventListener('input', () => { input = inp.value; });
    inp.addEventListener('keydown', async e => {
      e.stopPropagation();
      if (e.key !== 'Enter' || !inp.value.trim()) return;
      e.preventDefault();
      const { title, time } = quickParse(inp.value); input = '';
      const dc = ag.cols.find(c => c.type === 'date' && c.deadline), tc = timeCol(ag);
      await createRow(ag, { title, [dc.id]: target, ...(tc && time ? { [tc.id]: time } : {}) });
      requestAnimationFrame(() => root.querySelector('.sdb-dl-in') && root.querySelector('.sdb-dl-in').focus());
    });
    root.append(inp);
  }

  const unsub = subscribe(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (document.activeElement && document.activeElement.classList.contains('sdb-dl-in')) { input = document.activeElement.value; } paint(); }); });
  load();
  return { destroy() { destroyed = true; unsub(); } };
}
