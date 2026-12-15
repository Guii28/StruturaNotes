// Camada de dados dos bancos: cache compartilhado entre todas as visões montadas,
// cálculo de fórmulas/rollups (com detecção de ciclo), relações de mão dupla e
// operações de esquema. Escuta os eventos de api.js para ficar sincronizado.
import { api, on, emit } from '../api.js';
import { autoTemplate, cloneBlocks, emptyBody, parseTime } from './tasks.js';
import { compile, evaluate, CycleError, FormulaError, toNum, toStr } from './formula.js';
import { parseISO, parseNumber, randColor, norm, isoDate } from './util.js';

const dbs = new Map();          // id -> DB
const pendingRows = new Map();  // rowId -> nº de saves em andamento
const pendingPages = new Map();
let gen = 0;
const computed = new Map();     // `${rowId}|${colId}` -> {v, err, cycle}
const subs = new Set();
let queued = null;

export class DB {
  constructor(page, rows) {
    this.id = page.id; this.page = page; this.rows = new Map(rows.map(r => [r.id, r])); this._list = null;
    ensureSchema(page);
  }
  get schema() { return this.page.schema; }
  get cols() { return this.page.schema.columns; }
  get views() { return this.page.schema.views; }
  col(id) { return this.cols.find(c => c.id === id); }
  colByName(n) { return this.cols.find(c => c.name === n) || this.cols.find(c => norm(c.name) === norm(n)); }
  view(id) { return this.views.find(v => v.id === id); }
  list() {
    if (!this._list) this._list = [...this.rows.values()].sort((a, b) => (a.sort - b.sort) || ((a.created || 0) - (b.created || 0)));
    return this._list;
  }
  get title() { return this.page.title || 'Sem título'; }
}

export function ensureSchema(page) {
  let changed = false;
  if (!page.schema || typeof page.schema !== 'object') { page.schema = {}; changed = true; }
  const s = page.schema;
  if (!Array.isArray(s.columns)) { s.columns = []; changed = true; }
  if (!s.columns.find(c => c.type === 'title')) { s.columns.unshift({ id: 'title', name: 'Nome', type: 'title', width: 280 }); changed = true; }
  if (!Array.isArray(s.views) || !s.views.length) { s.views = [{ id: api.uid(), name: 'Tabela', type: 'table' }]; changed = true; }
  if (!s.views.find(v => v.id === s.activeView)) { s.activeView = s.views[0].id; changed = true; }
  return changed;
}

// ---------- notificação ----------
function notify(dbId) {
  gen++; computed.clear();
  if (dbId) { const d = dbs.get(dbId); if (d) d._list = null; }
  if (!queued) { queued = new Set(); queueMicrotask(() => { const q = queued; queued = null; subs.forEach(fn => { try { fn(q); } catch (e) { console.error(e); } }); }); }
  if (dbId) queued.add(dbId);
}
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export const generation = () => gen;

on('row:saved', row => {
  const d = row && dbs.get(row.db_id); if (!d) return;
  if (!(pendingRows.get(row.id) > 0)) d.rows.set(row.id, row);
  notify(d.id);
});
on('row:deleted', id => { for (const d of dbs.values()) if (d.rows.delete(id)) notify(d.id); });
on('page:saved', page => {
  const d = page && dbs.get(page.id);
  if (d && !(pendingPages.get(page.id) > 0) && !pageTimers.has(page.id)) {
    if (page.kind !== 'database') { dbs.delete(page.id); }
    else { d.page = page; ensureSchema(page); }
  }
  notify(page && page.id);
});
on('page:deleted', id => { if (dbs.delete(id)) notify(id); else notify(); });

// ---------- carregamento ----------
const loading = new Map();
export function peekDb(id) { return dbs.get(id); }
/** Esquece os bancos em memória (os dados mudaram fora do app). */
export function dropCache() { dbs.clear(); }
export function loadDb(id) {
  if (dbs.has(id)) return Promise.resolve(dbs.get(id));
  if (loading.has(id)) return loading.get(id);
  const p = (async () => {
    const page = await api.getPage(id);
    if (!page) return null;
    const rows = await api.listRows(id);
    const d = new DB(page, rows);
    dbs.set(id, d);
    return d;
  })().finally(() => loading.delete(id));
  loading.set(id, p);
  return p;
}
/** Carrega o banco e todos os bancos alcançáveis por relações (para rollups). */
export async function loadDeep(id) {
  const seen = new Set(); let frontier = [id]; let first = null;
  while (frontier.length) {
    const got = await Promise.all(frontier.filter(x => x && !seen.has(x)).map(x => { seen.add(x); return loadDb(x); }));
    if (!first) first = got[0];
    frontier = [];
    for (const d of got) if (d) for (const c of d.cols) if (c.type === 'relation' && c.targetDb && !seen.has(c.targetDb)) frontier.push(c.targetDb);
  }
  return dbs.get(id) || first;
}
/** Adota um objeto página vindo do app (sem buscar de novo). */
export async function adoptPage(page) {
  if (dbs.has(page.id)) return loadDeep(page.id);
  if (!loading.has(page.id)) {
    const p = (async () => { const rows = await api.listRows(page.id); const d = new DB(page, rows); dbs.set(page.id, d); return d; })().finally(() => loading.delete(page.id));
    loading.set(page.id, p);
  }
  await loading.get(page.id);
  return loadDeep(page.id);
}
export async function listDatabases() { return (await api.listPages()).filter(p => p.kind === 'database'); }

// ---------- gravação ----------
const inc = (m, k, d) => m.set(k, (m.get(k) || 0) + d);
export async function saveRow(db, row) {
  row.updated = Date.now(); if (!row.created) row.created = row.updated;
  db.rows.set(row.id, row); notify(db.id);
  inc(pendingRows, row.id, 1);
  try { const r = await api.saveRow(row); if (r) { row.created = r.created || row.created; row.updated = r.updated || row.updated; } }
  catch (e) { console.error('saveRow', e); }
  finally { inc(pendingRows, row.id, -1); }
  return row;
}
const pageTimers = new Map();
export async function savePage(db) {
  clearTimeout(pageTimers.get(db.id)); pageTimers.delete(db.id);
  notify(db.id);
  inc(pendingPages, db.id, 1);
  try { const r = await api.savePage(db.page); if (r) db.page.updated = r.updated; }
  catch (e) { console.error('savePage', e); }
  finally { inc(pendingPages, db.id, -1); }
}
/** Notifica já e grava com debounce (para digitação/arraste). */
export function flushPages() { for (const id of [...pageTimers.keys()]) { const d = dbs.get(id); if (d) savePage(d); } }
export function savePageSoon(db, ms = 350) {
  notify(db.id);
  clearTimeout(pageTimers.get(db.id));
  pageTimers.set(db.id, setTimeout(() => savePage(db), ms));
}

export async function createRow(db, props = {}, sort, content) {
  const row = api.newRow(db.id, { ...props });
  const tpl = autoTemplate(db, row);
  if (content) row.content = content; else if (tpl) row.content = cloneBlocks(tpl.content, api.uid);
  if (sort != null) row.sort = sort;
  else { const l = db.list(); row.sort = Math.max(Date.now(), l.length ? l[l.length - 1].sort + 1 : 0); }
  await saveRow(db, row);
  // relações de mão dupla preenchidas na criação
  for (const c of db.cols) if (c.type === 'relation' && Array.isArray(props[c.id]) && props[c.id].length) await syncPair(db, row, c, [], props[c.id]);
  return row;
}
export async function deleteRows(db, ids) {
  for (const id of ids) {
    db.rows.delete(id); notify(db.id);
    inc(pendingRows, id, 1);
    try { await api.deleteRow(id); } catch (e) { console.error(e); } finally { inc(pendingRows, id, -1); }
  }
}

/** Grava o valor de uma propriedade, cuidando do lado espelho das relações. */
export async function setProp(db, row, colId, value) {
  const col = db.col(colId);
  const old = row.props[colId];
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) delete row.props[colId];
  else row.props[colId] = value;
  // modelo automático: só entra em linha ainda sem texto
  const tpl = autoTemplate(db, row);
  const filled = !!tpl && tpl.when.col === colId && emptyBody(row.content);
  if (filled) row.content = cloneBlocks(tpl.content, api.uid);
  await saveRow(db, row);
  if (filled) emit('row:template', row.id);
  if (col && col.type === 'relation') await syncPair(db, row, col, Array.isArray(old) ? old : [], Array.isArray(value) ? value : []);
}

/** Refaz o lado espelho das relações de uma linha que voltou da lixeira. */
export async function relink(dbId, rowId) {
  const db = await loadDb(dbId); const row = db && db.rows.get(rowId); if (!row) return;
  for (const c of db.cols) if (c.type === 'relation' && Array.isArray(row.props[c.id])) await syncPair(db, row, c, [], row.props[c.id]);
}

async function syncPair(db, row, col, oldIds, newIds) {
  if (!col.twoWay || !col.pairedCol || !col.targetDb) return;
  const tdb = await loadDb(col.targetDb); if (!tdb) return;
  const pc = tdb.col(col.pairedCol); if (!pc) return;
  const added = newIds.filter(x => !oldIds.includes(x)), removed = oldIds.filter(x => !newIds.includes(x));
  for (const id of added) {
    const t = tdb.rows.get(id); if (!t) continue;
    const arr = Array.isArray(t.props[pc.id]) ? t.props[pc.id] : [];
    if (!arr.includes(row.id)) { t.props[pc.id] = [...arr, row.id]; await saveRow(tdb, t); }
  }
  for (const id of removed) {
    const t = tdb.rows.get(id); if (!t) continue;
    const arr = Array.isArray(t.props[pc.id]) ? t.props[pc.id] : [];
    if (arr.includes(row.id)) { const n = arr.filter(x => x !== row.id); if (n.length) t.props[pc.id] = n; else delete t.props[pc.id]; await saveRow(tdb, t); }
  }
}

// ---------- esquema ----------
export function newColumn(db, type, name) {
  const base = { id: api.uid(), name: name || uniqueName(db, defaultName(type)), type, width: 180 };
  if (type === 'select' || type === 'multi_select') base.options = [];
  if (type === 'status') base.options = [
    { id: api.uid(), name: 'A fazer', color: 'gray' }, { id: api.uid(), name: 'Em andamento', color: 'blue' }, { id: api.uid(), name: 'Concluído', color: 'green' }];
  if (type === 'number') base.format = 'number';
  if (type === 'formula') base.expr = '';
  if (type === 'rollup') { base.fn = 'count'; }
  if (type === 'checkbox') base.width = 120;
  return base;
}
const DEF_NAMES = { text: 'Texto', number: 'Número', select: 'Seleção', multi_select: 'Tags', status: 'Status', date: 'Data', time: 'Hora', checkbox: 'Feito', url: 'Link', relation: 'Relação', rollup: 'Rollup', formula: 'Fórmula', created: 'Criado em', updated: 'Editado em' };
const defaultName = t => DEF_NAMES[t] || 'Propriedade';
export function uniqueName(db, base) {
  let n = base, i = 2; while (db.cols.some(c => c.name === n)) n = `${base} ${i++}`; return n;
}
export async function addColumn(db, col, index) {
  if (index == null) db.cols.push(col); else db.cols.splice(index, 0, col);
  await savePage(db);
  return col;
}
export async function deleteColumn(db, colId) {
  const col = db.col(colId); if (!col || col.type === 'title') return;
  db.schema.columns = db.cols.filter(c => c.id !== colId);
  for (const v of db.views) {
    if (v.groupBy === colId) delete v.groupBy;
    if (v.sort) v.sort = v.sort.filter(s => s.col !== colId);
    if (v.filter) v.filter = v.filter.filter(f => f.col !== colId);
    if (v.calc) delete v.calc[colId];
  }
  // desfaz o par da relação de mão dupla
  if (col.type === 'relation' && col.twoWay && col.pairedCol && col.targetDb) {
    const t = await loadDb(col.targetDb); const pc = t && t.col(col.pairedCol);
    if (pc && t !== db) { pc.twoWay = false; delete pc.pairedCol; await savePage(t); }
    else if (pc) { pc.twoWay = false; delete pc.pairedCol; }
  }
  await savePage(db);
}
export async function duplicateColumn(db, colId) {
  const col = db.col(colId); if (!col || col.type === 'title') return;
  const copy = JSON.parse(JSON.stringify(col)); copy.id = api.uid(); copy.name = uniqueName(db, col.name + ' (cópia)');
  if (copy.type === 'relation') { copy.twoWay = false; delete copy.pairedCol; }
  db.cols.splice(db.cols.indexOf(col) + 1, 0, copy);
  await savePage(db);
  if (!['formula', 'rollup', 'created', 'updated'].includes(col.type))
    for (const r of db.list()) if (r.props[colId] !== undefined) { r.props[copy.id] = JSON.parse(JSON.stringify(r.props[colId])); await saveRow(db, r); }
  return copy;
}

/** Cria/atualiza a coluna espelho no banco de destino. */
export async function pairRelation(db, col) {
  const t = await loadDb(col.targetDb); if (!t) return;
  let pc = col.pairedCol && t.col(col.pairedCol);
  if (!pc) {
    pc = { id: api.uid(), name: uniqueName(t, db.page.title || 'Relação'), type: 'relation', targetDb: db.id, twoWay: true, pairedCol: col.id, width: 200 };
    t.cols.push(pc);
  } else { pc.twoWay = true; pc.pairedCol = col.id; pc.targetDb = db.id; }
  col.twoWay = true; col.pairedCol = pc.id;
  if (t !== db) await savePage(t);
  await savePage(db);
  // preenche o lado espelho com o que já existe
  for (const r of db.list()) { const ids = r.props[col.id]; if (Array.isArray(ids) && ids.length) await syncPair(db, r, col, [], ids); }
  // e o contrário (valores que já existiam do outro lado)
  for (const r of t.list()) { const ids = r.props[pc.id]; if (Array.isArray(ids) && ids.length) await syncPair(t, r, pc, [], ids); }
}
export async function unpairRelation(db, col, removeOther) {
  if (!col.pairedCol) { col.twoWay = false; await savePage(db); return; }
  const t = await loadDb(col.targetDb); const pc = t && t.col(col.pairedCol);
  col.twoWay = false; delete col.pairedCol;
  if (pc) {
    if (removeOther) t.schema.columns = t.cols.filter(c => c.id !== pc.id);
    else { pc.twoWay = false; delete pc.pairedCol; }
    if (t !== db) await savePage(t);
  }
  await savePage(db);
}

/** Muda o tipo da coluna convertendo os valores existentes quando faz sentido. */
export async function changeType(db, colId, type) {
  const col = db.col(colId); if (!col || col.type === type || col.type === 'title') return;
  const from = col.type;
  const rows = db.list();
  const disp = rows.map(r => [r, displayText(db, r, col)]);
  if (from === 'relation' && col.twoWay) await unpairRelation(db, col, false);
  const oldOptions = col.options;
  const fresh = newColumn(db, type, col.name);
  for (const k of Object.keys(col)) if (!['id', 'name', 'width'].includes(k)) delete col[k];
  Object.assign(col, { ...fresh, id: col.id, name: col.name, width: col.width });
  const SEL = ['select', 'multi_select', 'status'];
  const changed = [];
  if (SEL.includes(type) && SEL.includes(from)) {
    col.options = oldOptions || [];
    for (const r of rows) {
      const old = r.props[colId]; const ids = Array.isArray(old) ? old : old ? [old] : [];
      const nv = type === 'multi_select' ? (ids.length ? ids : undefined) : ids[0];
      if (JSON.stringify(nv) !== JSON.stringify(old)) { if (nv === undefined) delete r.props[colId]; else r.props[colId] = nv; changed.push(r); }
    }
    await savePage(db);
    for (const r of changed) await saveRow(db, r);
    return;
  }
  const optByName = new Map((col.options || []).map(o => [norm(o.name), o]));
  const getOpt = name => { const k = norm(name); let o = optByName.get(k); if (!o) { o = { id: api.uid(), name, color: randColor(optByName.size) }; col.options.push(o); optByName.set(k, o); } return o; };
  for (const [r, text] of disp) {
    const old = r.props[colId]; let nv;
    const t = String(text || '').trim();
    if (['formula', 'rollup', 'created', 'updated'].includes(type)) nv = undefined;
    else if (!t) nv = undefined;
    else if (type === 'text' || type === 'url') nv = t;
    else if (type === 'time') nv = parseTime(t) || undefined;
    else if (type === 'number') nv = parseNumber(t) ?? undefined;
    else if (type === 'checkbox') nv = !!t && !['falso', 'false', '0', 'não', 'nao', 'no'].includes(norm(t));
    else if (type === 'date') { const d = from === 'date' ? old : (/^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null); nv = d || undefined; }
    else if (type === 'select' || type === 'status') nv = getOpt(t.split(',')[0].trim()).id;
    else if (type === 'multi_select') nv = t.split(',').map(s => s.trim()).filter(Boolean).map(s => getOpt(s).id);
    else nv = undefined;
    if (JSON.stringify(nv) !== JSON.stringify(old)) { if (nv === undefined) delete r.props[colId]; else r.props[colId] = nv; changed.push(r); }
  }
  if (type === 'status' && from !== 'select' && from !== 'multi_select' && from !== 'status' && !col.options.length) col.options = fresh.options;
  await savePage(db);
  for (const r of changed) await saveRow(db, r);
}

export function addOption(db, col, name, color) {
  const o = { id: api.uid(), name: name.trim(), color: color || randColor((col.options || []).length) };
  (col.options ||= []).push(o);
  savePage(db);
  return o;
}

// ---------- valores ----------
export const rowTitle = row => (row && row.props && row.props.title) || '';
export const optOf = (col, id) => (col.options || []).find(o => o.id === id);

/** Valor "tipado" usado por fórmulas, rollups, filtros e ordenação. */
export function fval(db, row, col, stack) {
  if (!col) return null;
  const v = row.props[col.id];
  switch (col.type) {
    case 'title': case 'text': case 'url': case 'time': return v == null ? '' : String(v);
    case 'number': return typeof v === 'number' ? v : (v == null || v === '' ? null : parseNumber(v));
    case 'select': case 'status': { const o = optOf(col, v); return o ? o.name : ''; }
    case 'multi_select': return (Array.isArray(v) ? v : []).map(id => optOf(col, id)).filter(Boolean).map(o => o.name);
    case 'date': return v ? parseISO(v) : null;
    case 'checkbox': return !!v;
    case 'relation': {
      const t = col.targetDb && dbs.get(col.targetDb); if (!t) return [];
      return (Array.isArray(v) ? v : []).map(id => t.rows.get(id)).filter(Boolean).map(r => rowTitle(r) || 'Sem título');
    }
    case 'created': return row.created ? new Date(row.created) : null;
    case 'updated': return row.updated ? new Date(row.updated) : null;
    case 'formula': case 'rollup': {
      const c = computeCell(db, row, col, stack);
      if (c.cycle) throw new CycleError();
      if (c.err) throw new FormulaError(c.err);
      return c.v;
    }
  }
  return v ?? null;
}

/** Resultado calculado de fórmula/rollup: {v} | {err} | {cycle:true}. Com cache por geração. */
export function computeCell(db, row, col, stack) {
  const key = row.id + '|' + col.id;
  if (stack && stack.has(key)) throw new CycleError();
  const nocache = stack && stack.preview;
  const hit = !nocache && computed.get(key); if (hit) return hit;
  stack = stack || new Set();
  stack.add(key);
  let res;
  try {
    res = { v: col.type === 'formula' ? runFormula(db, row, col, stack) : runRollup(db, row, col, stack) };
    if (typeof res.v === 'number' && !Number.isFinite(res.v)) res = Number.isNaN(res.v) ? { err: 'Resultado não é um número' } : res;
  } catch (e) {
    if (e instanceof CycleError) res = { cycle: true, err: 'Referência circular entre fórmulas/rollups' };
    else res = { err: e.message || String(e) };
  } finally { stack.delete(key); }
  if (!nocache) computed.set(key, res);
  return res;
}
function runFormula(db, row, col, stack) {
  const expr = col.expr || '';
  if (!expr.trim()) return null;
  const c = compile(expr);
  if (c.error) throw new FormulaError(c.error);
  return evaluate(c.ast, {
    prop: name => {
      const pc = db.colByName(name);
      if (!pc) throw new FormulaError(`Propriedade "${name}" não existe`);
      return fval(db, row, pc, stack);
    },
  });
}
export const ROLLUP_FNS = { count: 'Contar', sum: 'Soma', avg: 'Média', min: 'Mínimo', max: 'Máximo', list: 'Listar valores', percent_checked: '% marcados' };
function runRollup(db, row, col, stack) {
  const rc = db.col(col.relationCol);
  if (!rc || rc.type !== 'relation') throw new FormulaError('Escolha a relação do rollup');
  const t = dbs.get(rc.targetDb);
  if (!t) { if (rc.targetDb) loadDb(rc.targetDb).then(() => notify(db.id)); return null; }
  const ids = Array.isArray(row.props[rc.id]) ? row.props[rc.id] : [];
  const trs = ids.map(id => t.rows.get(id)).filter(Boolean);
  const fn = col.fn || 'count';
  if (fn === 'count' && !col.targetCol) return trs.length;
  const tc = t.col(col.targetCol);
  if (!tc) { if (fn === 'count') return trs.length; throw new FormulaError('Escolha a propriedade do rollup'); }
  const vals = [];
  for (const r of trs) { try { vals.push(fval(t, r, tc, stack)); } catch (e) { if (e instanceof CycleError) throw e; } }
  const flatV = vals.flatMap(v => Array.isArray(v) ? v : [v]);
  const numsOf = () => flatV.filter(v => v != null && v !== '').map(v => { try { return toNum(v); } catch { return null; } }).filter(v => v != null && !isNaN(v));
  switch (fn) {
    case 'count': return trs.length;
    case 'sum': return numsOf().reduce((s, x) => s + x, 0);
    case 'avg': { const n = numsOf(); return n.length ? n.reduce((s, x) => s + x, 0) / n.length : null; }
    case 'min': { const n = numsOf(); return n.length ? (tc.type === 'date' ? new Date(Math.min(...n)) : Math.min(...n)) : null; }
    case 'max': { const n = numsOf(); return n.length ? (tc.type === 'date' ? new Date(Math.max(...n)) : Math.max(...n)) : null; }
    case 'list': return flatV.filter(v => v != null && v !== '');
    case 'percent_checked': return trs.length ? Math.round(vals.filter(Boolean).length / trs.length * 1000) / 10 : null;
  }
  return null;
}

/** Texto simples do valor (busca, conversão de tipo, lista do dashboard). */
export function displayText(db, row, col) {
  try {
    const v = fval(db, row, col);
    if (v == null) return '';
    if (v instanceof Date) return col.type === 'date' ? isoDate(v) : v.toLocaleString('pt-BR');
    if (Array.isArray(v)) return v.map(x => x instanceof Date ? x.toLocaleDateString('pt-BR') : toStr(x)).join(', ');
    if (typeof v === 'boolean') return col.type === 'checkbox' ? (v ? 'verdadeiro' : '') : toStr(v);
    if (typeof v === 'number') return String(v);
    return String(v);
  } catch { return ''; }
}

/** Chave comparável para ordenação. */
export function sortKey(db, row, col) {
  let v;
  try { v = fval(db, row, col); } catch { return null; }
  if (v == null || v === '') return null;
  if (col.type === 'select' || col.type === 'status') { const i = (col.options || []).findIndex(o => o.id === row.props[col.id]); return i < 0 ? null : i; }
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (Array.isArray(v)) return v.length ? norm(v.map(toStr).join(', ')) : null;
  if (typeof v === 'number') return v;
  return norm(v);
}

/** Pré-visualização no editor de fórmula (sem cache; a própria coluna conta como ciclo). */
export function previewFormula(db, row, expr, selfColId) {
  const stack = new Set([row.id + '|' + selfColId]); stack.preview = true;
  try {
    if (!String(expr || '').trim()) return { v: null };
    const c = compile(expr); if (c.error) return { err: c.error };
    const v = evaluate(c.ast, { prop: name => {
      const pc = db.colByName(name);
      if (!pc) throw new FormulaError(`Propriedade "${name}" não existe`);
      if (pc.id === selfColId) throw new CycleError();
      return fval(db, row, pc, stack);
    } });
    if (typeof v === 'number' && Number.isNaN(v)) return { err: 'Resultado não é um número' };
    return { v };
  } catch (e) {
    if (e instanceof CycleError) return { cycle: true, err: 'Referência circular (a fórmula depende dela mesma)' };
    return { err: e.message || String(e) };
  }
}

export { notify as touch };
