// Prazos, "o que está feito" e modelos de linha.
import { norm, parseISO } from './util.js';

export const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const plusDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return isoDay(d); };
export const dayOf = v => (typeof v === 'string' ? v.slice(0, 10) : '');

export const statusCol = db => db.cols.find(c => c.type === 'status') || db.cols.find(c => c.type === 'select' && norm(c.name) === 'status');
const DONE = /conclu|entreg|feito|finaliz|arquiv|cancel|pago|done/;
export const timeCol = db => db.cols.find(c => c.type === 'time');
/** Caixa "Feito" (ou parecida), quando o banco tem uma. */
export const doneCol = db => db.cols.find(c => c.type === 'checkbox' && /feito|conclu|pronto|ok/.test(norm(c.name))) || db.cols.find(c => c.type === 'checkbox');
export function isDone(db, row) {
  const k = doneCol(db); if (k && row.props[k.id]) return true;
  const c = statusCol(db); if (!c) return false;
  const o = (c.options || []).find(x => x.id === row.props[c.id]);
  return !!o && DONE.test(norm(o.name));
}
/** Coluna de data que funciona como prazo (só ela deixa uma linha "atrasada"). */
export const isDeadline = c => c.type === 'date' && (c.deadline ?? /prazo|entrega|vencimento/.test(norm(c.name)));
export const deadlineCol = db => db.cols.find(isDeadline) || db.cols.find(c => c.type === 'date');
export function isLate(db, row, col) {
  const v = col && isDeadline(col) && dayOf(row.props[col.id]);
  return !!v && !!parseISO(v) && v < isoDay() && !isDone(db, row);
}

// ---------- modelos ----------
export const templatesOf = db => (Array.isArray(db.schema.templates) ? db.schema.templates : []);
export const emptyBody = blocks => !(blocks || []).some(b => (b.html && b.html.replace(/<[^>]*>|&nbsp;/g, '').trim()) || !['p', undefined].includes(b.type) || !emptyBody(b.children));
export function cloneBlocks(blocks, uid) {
  return JSON.parse(JSON.stringify(blocks || [])).map(function fresh(b) {
    b.id = uid(); if (b.type === 'todo') b.checked = false;
    if (b.children) b.children = b.children.map(fresh);
    return b;
  });
}
/** Modelo que entra sozinho quando uma propriedade tem certo valor (ex.: Serviço = Reels). */
export function autoTemplate(db, row) {
  return templatesOf(db).find(t => {
    if (!t.when) return false;
    const v = row.props[t.when.col];
    return Array.isArray(v) ? v.includes(t.when.opt) : v === t.when.opt;
  });
}

// ---------- hora ----------
/** "15", "1530", "15h", "15h30", "15:30" -> "15:30" (ou null). */
export function parseTime(s) {
  const m = /^\s*(\d{1,2})\s*(?:[:h]\s*(\d{1,2}))?\s*(?:h|hs)?\s*$/i.exec(String(s ?? '')) || /^\s*(\d{2})(\d{2})\s*$/.exec(String(s ?? ''));
  if (!m) return null;
  const hh = +m[1], mm = m[2] == null ? 0 : +m[2];
  return hh > 23 || mm > 59 ? null : `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
/** "Reunião Irati 15h30" -> { title: "Reunião Irati", time: "15:30" } */
export function quickParse(text) {
  const t = String(text || '').trim();
  const m = /(?:^|\s)(?:às\s+|as\s+)?(\d{1,2})(?::(\d{2})|h(\d{2})?)(?=\s|$)/i.exec(t);
  if (!m) return { title: t, time: '' };
  const time = parseTime(`${m[1]}:${m[2] || m[3] || '00'}`);
  if (!time) return { title: t, time: '' };
  const title = (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  return { title: title || t, time };
}

// ---------- agenda pronta ----------
export const REMIND = ['No horário', '10 min antes', '30 min antes', '1 hora antes', '1 dia antes'];
/** Banco "Agenda": compromissos e tarefas com data, hora e aviso. */
export function agendaSchema(uid) {
  const opt = (name, color) => ({ id: uid(), name, color });
  const data = { id: uid(), name: 'Data', type: 'date', width: 150, deadline: true };
  return {
    columns: [
      { id: 'title', name: 'Compromisso', type: 'title' },
      data,
      { id: uid(), name: 'Hora', type: 'time', width: 100 },
      { id: uid(), name: 'Tipo', type: 'select', width: 150, options: [opt('Compromisso', 'blue'), opt('Tarefa', 'green'), opt('Lembrete', 'orange')] },
      { id: uid(), name: 'Feito', type: 'checkbox', width: 100 },
      { id: uid(), name: 'Avisar', type: 'select', width: 150, options: REMIND.map((n, i) => opt(n, ['orange', 'yellow', 'yellow', 'brown', 'gray'][i])) },
      { id: uid(), name: 'Notas', type: 'text', width: 260 },
    ],
    views: [
      { id: uid(), name: 'Calendário', type: 'calendar', dateCol: data.id, color: 'blue', mode: 'month' },
      { id: uid(), name: 'Lista', type: 'table', sort: [{ col: data.id, dir: 'asc' }] },
    ],
  };
}
