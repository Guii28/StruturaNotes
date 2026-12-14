// Dashboard: grade de widgets (KPI, barras, rosca, progresso, lista, visão embutida).
import { api, on, emit } from '../api.js';
import { emojiPicker, confirmDialog } from '../ui.js';
import { h, ic, clear, pop, popMenu, debounce, formatNumber, COLORS, shortDate } from './util.js';
import { loadDeep, peekDb, subscribe, listDatabases, rowTitle } from './store.js';
import { viewRows, groupRows, aggregate, groupable } from './query.js';
import { filterEditor } from './toolbar.js';
import { openRow } from './peek.js';
import { deadlineCol, isDone, isLate, isoDay, plusDays, dayOf } from './tasks.js';
import { mountDatabase } from './database.js';
import { flip } from './kanban.js';
import { renderValue } from './props.js';

const WTYPES = {
  kpi: { label: 'Número / KPI', icon: 'hash', w: 1 },
  bar: { label: 'Gráfico de barras', icon: 'dashboard', w: 2 },
  donut: { label: 'Rosca', icon: 'sigma', w: 2 },
  progress: { label: 'Progresso', icon: 'check', w: 1 },
  list: { label: 'Lista', icon: 'list', w: 2 },
  view: { label: 'Visão embutida', icon: 'table', w: 4 },
  agenda: { label: 'Hoje: prazos e parados', icon: 'calendar', w: 4 },
};
const AGG = { count: 'Contagem de linhas', sum: 'Soma', avg: 'Média', min: 'Mínimo', max: 'Máximo', filled: 'Preenchidos', empty: 'Vazios', percent_checked: '% marcados' };
const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kids) => { const n = document.createElementNS(NS, tag); for (const k in attrs) if (attrs[k] != null) n.setAttribute(k, attrs[k]); kids.forEach(c => c && n.append(c)); return n; };

export function mountDashboard(container, page) {
  const root = h('div.sdb-dash');
  container.append(root);
  page.content = page.content && Array.isArray(page.content.widgets) ? page.content : { widgets: [] };
  const W = () => page.content.widgets;
  let destroyed = false, pending = 0;
  const cards = new Map(); // id -> {el, body, render, destroy}

  const save = async () => { pending++; try { const r = await api.savePage(page); if (r) page.updated = r.updated; } catch (e) { console.error(e); } finally { pending--; } };
  const saveSoon = debounce(save, 350);

  // ---- cabeçalho ----
  const iconBtn = h('button.sdb-icon-pick', { type: 'button', title: 'Mudar ícone', on: { click: () => emojiPicker(iconBtn, e => { page.icon = e || ''; paintIcon(); save(); }) } });
  const paintIcon = () => { clear(iconBtn); if (page.icon) { iconBtn.append(h('span', { text: page.icon })); iconBtn.classList.remove('empty'); } else { iconBtn.append(ic('dashboard', 30)); iconBtn.classList.add('empty'); } };
  const titleIn = h('textarea.sdb-title', { rows: 1, placeholder: 'Dashboard sem título' });
  titleIn.value = page.title || '';
  const fit = () => { titleIn.style.height = 'auto'; titleIn.style.height = titleIn.scrollHeight + 'px'; };
  titleIn.addEventListener('input', () => { page.title = titleIn.value.replace(/\n/g, ' '); fit(); saveSoon(); });
  titleIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); titleIn.blur(); } });
  paintIcon(); requestAnimationFrame(fit);
  const addBtn = h('button.sdb-new', { type: 'button', on: { click: e => addMenu(e.currentTarget) } }, ic('plus', 14), 'Widget');
  const grid = h('div.sdb-dgrid');
  root.append(h('div.sdb-head', null, h('div.sdb-titlebar', null, iconBtn, titleIn), h('div.sdb-viewbar', null, h('span.sdb-dsub', { text: 'Arraste pelo topo para mover; puxe a borda direita para mudar a largura.' }), h('span.sdb-flex'), addBtn)), grid);

  function addMenu(anchor) {
    popMenu(anchor, [{ header: 'Adicionar widget' }, ...Object.entries(WTYPES).map(([t, d]) => ({ label: d.label, icon: d.icon, onClick: () => addWidget(t) }))], { placement: 'bottom-end' });
  }
  async function addWidget(type) {
    const dbsList = await listDatabases();
    const w = { id: api.uid(), type, w: WTYPES[type].w, title: '', cfg: { dbId: dbsList[0]?.id || '', fn: 'count', measure: 'count', n: 5, filter: [] } };
    if (dbsList[0]) applyDefaults(w, await loadDeep(dbsList[0].id));
    W().push(w); save(); renderAll();
    requestAnimationFrame(() => { const c = cards.get(w.id); if (c) { c.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); configPop(w, c.el.querySelector('.sdb-wcfg')); } });
  }

  function applyDefaults(w, d) {
    if (!d) return;
    const g = d.cols.find(c => ['status', 'select'].includes(c.type)) || d.cols.find(groupable);
    if (g) w.cfg.groupBy = g.id;
    const cb = d.cols.find(c => c.type === 'checkbox'); const st = d.cols.find(c => c.type === 'status');
    if (w.type === 'progress') { if (cb) { w.cfg.mode = 'checkbox'; w.cfg.col = cb.id; } else if (st) { w.cfg.mode = 'status'; w.cfg.col = st.id; w.cfg.optionId = st.options?.[st.options.length - 1]?.id; } }
    if (w.cfg.measure === 'sum') w.cfg.valueCol = (d.cols.find(c => ['number', 'formula', 'rollup'].includes(c.type)) || {}).id;
    if (w.cfg.fn && w.cfg.fn !== 'count') w.cfg.col = (d.cols.find(c => c.type === 'number') || {}).id;
    w.cfg.viewId = d.schema.activeView;
  }

  // ---- widgets ----
  function renderAll() {
    const ids = new Set(W().map(w => w.id));
    for (const [id, c] of cards) if (!ids.has(id)) { c.destroy(); c.el.remove(); cards.delete(id); }
    for (const w of W()) {
      let c = cards.get(w.id);
      if (!c) { c = widgetCard(w); cards.set(w.id, c); }
      grid.append(c.el);
      c.el.style.gridColumn = `span ${clampW(w.w)}`;
    }
    if (!W().length) grid.append(emptyState()); else grid.querySelector('.sdb-dempty')?.remove();
    for (const w of W()) cards.get(w.id).render();
  }
  const clampW = n => Math.max(1, Math.min(4, n || 1));
  function emptyState() {
    return h('div.sdb-dempty', null, h('div.sdb-empty-ic', null, ic('dashboard', 30)), h('b', { text: 'Monte seu painel' }),
      h('p', { text: 'Some valores, conte tarefas, veja gráficos e progresso dos seus bancos.' }),
      h('button.sdb-btn.primary', { type: 'button', on: { click: e => addMenu(e.currentTarget) } }, ic('plus', 14), 'Adicionar widget'));
  }

  function widgetCard(w) {
    const titleEl = h('span.sdb-wtitle');
    const body = h('div.sdb-wbody');
    const head = h('div.sdb-whead', null, h('span.sdb-wgrip', null, ic('drag', 13)), titleEl, h('span.sdb-flex'),
      h('button.sdb-icon-btn.sm.sdb-wcfg', { type: 'button', title: 'Configurar', on: { click: e => configPop(w, e.currentTarget) } }, ic('settings', 14)),
      h('button.sdb-icon-btn.sm', { type: 'button', title: 'Mais', on: { click: e => popMenu(e.currentTarget, [
        { label: 'Configurar', icon: 'settings', onClick: () => configPop(w, el.querySelector('.sdb-wcfg')) },
        { label: 'Duplicar', icon: 'doc', onClick: () => { const c = JSON.parse(JSON.stringify(w)); c.id = api.uid(); W().splice(W().indexOf(w) + 1, 0, c); save(); renderAll(); } },
        'sep',
        { label: 'Remover widget', icon: 'trash', danger: true, onClick: async () => { if (await confirmDialog('Remover este widget?')) { page.content.widgets = W().filter(x => x !== w); save(); renderAll(); } } },
      ], { placement: 'bottom-end' }) } }, ic('more', 14)));
    const rz = h('div.sdb-wresize', { title: 'Arraste para mudar a largura' });
    const el = h('div.sdb-widget.t-' + w.type + '.sdb-appear', { dataset: { id: w.id } }, head, body, rz);
    let first = true, inlineHandle = null, lastSig = '', prevVal = null;
    head.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; startMove(e, w, el); });
    rz.addEventListener('pointerdown', e => startResize(e, w, el));
    const ro = new ResizeObserver(debounce(() => { if (['bar', 'donut'].includes(w.type)) { lastSig = ''; render(); } }, 120));
    ro.observe(body);

    async function render() {
      titleEl.textContent = w.title || defaultTitle(w);
      const cfg = w.cfg || (w.cfg = {});
      if (!cfg.dbId) { clear(body).append(h('button.sdb-wempty', { type: 'button', on: { click: () => configPop(w, el.querySelector('.sdb-wcfg')) } }, ic('settings', 16), 'Escolha um banco')); lastSig = ''; return; }
      const db = peekDb(cfg.dbId) || await loadDeep(cfg.dbId);
      if (destroyed) return;
      if (!db) { clear(body).append(h('div.sdb-wempty', { text: 'Banco não encontrado' })); return; }
      if (!w.title) titleEl.textContent = defaultTitle(w, db);
      if (w.type === 'view') {
        const sig = cfg.dbId + ':' + cfg.viewId;
        if (sig === lastSig && inlineHandle) return;
        lastSig = sig; inlineHandle && inlineHandle.destroy(); clear(body);
        inlineHandle = mountDatabase(body, cfg.dbId, { inline: true, viewId: cfg.viewId });
        return;
      }
      const anim = first && !reducedMotion(); first = false;
      const rows = viewRows(db, { filter: cfg.filter || [] }, '');
      if (w.type === 'kpi') drawKpi(body, db, rows, cfg, prevVal, v => { prevVal = v; });
      else if (w.type === 'bar' || w.type === 'donut') {
        const data = series(db, rows, cfg);
        const sig = JSON.stringify(data) + body.clientWidth + w.type;
        if (sig === lastSig) return; lastSig = sig;
        (w.type === 'bar' ? drawBars : drawDonut)(body, data, true);
      } else if (w.type === 'agenda') drawAgenda(body, db, cfg);
      else if (w.type === 'progress') drawProgress(body, db, rows, cfg, anim);
      else if (w.type === 'list') drawList(body, db, cfg);
    }
    return { el, render, destroy() { ro.disconnect(); inlineHandle && inlineHandle.destroy(); } };
  }

  function defaultTitle(w, db) {
    const c = w.cfg || {}; db = db || peekDb(c.dbId);
    const name = db ? db.title : '';
    if (w.type === 'kpi') { const col = db && db.col(c.col); return c.label || (c.fn && c.fn !== 'count' && col ? `${AGG[c.fn]} de ${col.name}` : `Total de ${name || 'linhas'}`); }
    if (w.type === 'bar' || w.type === 'donut') { const g = db && db.col(c.groupBy); return g ? `${name} por ${g.name}` : WTYPES[w.type].label; }
    if (w.type === 'progress') return name ? `Progresso de ${name}` : 'Progresso';
    if (w.type === 'agenda') return 'Hoje';
    return name || WTYPES[w.type].label;
  }

  // ---- mover / redimensionar ----
  function startMove(e, w, el) {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY; let ghost = null;
    const all = () => [...grid.querySelectorAll('.sdb-widget')];
    const move = ev => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        const r = el.getBoundingClientRect();
        ghost = h('div.sdb-wghost', { style: { width: r.width + 'px', height: Math.min(r.height, 220) + 'px', left: r.left + 'px', top: r.top + 'px' } }, h('span', { text: el.querySelector('.sdb-wtitle').textContent }));
        ghost._dx = x0 - r.left; ghost._dy = y0 - r.top;
        document.body.append(ghost); el.classList.add('lifting'); document.body.classList.add('sdb-dragging');
      }
      ghost.style.left = ev.clientX - ghost._dx + 'px'; ghost.style.top = ev.clientY - ghost._dy + 'px';
      const over = all().find(n => { if (n === el) return false; const b = n.getBoundingClientRect(); return ev.clientX > b.left && ev.clientX < b.right && ev.clientY > b.top && ev.clientY < b.bottom; });
      if (!over) return;
      const b = over.getBoundingClientRect(); const before = ev.clientX < b.left + b.width / 2;
      const ref = before ? over : over.nextElementSibling;
      if (ref === el || (ref === el.nextElementSibling && ref !== null && before === true && ref === over && el.nextElementSibling === over)) return;
      flip(all, () => grid.insertBefore(el, ref));
    };
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up);
      if (!ghost) return;
      const r = el.getBoundingClientRect();
      ghost.style.transition = 'all var(--t) var(--ease)'; Object.assign(ghost.style, { left: r.left + 'px', top: r.top + 'px', opacity: '0' });
      setTimeout(() => ghost.remove(), 220);
      el.classList.remove('lifting'); document.body.classList.remove('sdb-dragging');
      const order = all().map(n => n.dataset.id);
      page.content.widgets = order.map(id => W().find(x => x.id === id)).filter(Boolean);
      save();
    };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
  function startResize(e, w, el) {
    e.preventDefault(); e.stopPropagation();
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
    const colW = (grid.clientWidth - gap * 3) / 4;
    const x0 = e.clientX, w0 = el.getBoundingClientRect().width;
    el.classList.add('resizing'); document.body.classList.add('sdb-col-resize');
    const move = ev => {
      const n = Math.max(1, Math.min(4, Math.round((w0 + ev.clientX - x0 + gap) / (colW + gap))));
      if (n !== w.w) flip(() => [...grid.querySelectorAll('.sdb-widget')], () => { w.w = n; el.style.gridColumn = `span ${n}`; });
    };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); el.classList.remove('resizing'); document.body.classList.remove('sdb-col-resize'); save(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }

  // ---- configuração ----
  async function configPop(w, anchor) {
    const dbsList = await listDatabases();
    const cfg = w.cfg || (w.cfg = {});
    const box = h('div.sdb-wconf');
    const changed = (rerender = true) => { saveSoon(); const c = cards.get(w.id); if (c) c.render(); if (rerender) draw(); };
    const field = (label, ctl) => h('label.sdb-field', null, h('span', { text: label }), ctl);
    const select = (opts, val, fn) => { const s = h('select.sdb-select', null, opts.map(([v, l]) => h('option', { value: v, text: l, selected: v === val }))); s.addEventListener('change', () => fn(s.value)); return s; };
    async function draw() {
      clear(box);
      const t = h('input.sdb-in', { value: w.title || '', placeholder: defaultTitle(w) });
      t.addEventListener('input', () => { w.title = t.value; changed(false); });
      box.append(h('div.sdb-menu-h', { text: WTYPES[w.type].label }), field('Título', t));
      box.append(field('Banco', select([['', 'Escolha…'], ...dbsList.map(p => [p.id, (p.icon ? p.icon + ' ' : '') + (p.title || 'Sem título')])], cfg.dbId, async v => {
        cfg.dbId = v; cfg.col = cfg.groupBy = cfg.valueCol = cfg.optionId = cfg.viewId = undefined; cfg.filter = [];
        const d = v && await loadDeep(v);
        applyDefaults(w, d);
        changed();
      })));
      const db = cfg.dbId && (peekDb(cfg.dbId) || await loadDeep(cfg.dbId));
      if (db) {
        const colOpts = filt => db.cols.filter(filt).map(c => [c.id, c.name]);
        const numeric = c => ['number', 'formula', 'rollup'].includes(c.type);
        if (w.type === 'kpi') {
          box.append(field('Cálculo', select(Object.entries(AGG), cfg.fn || 'count', v => { cfg.fn = v; if (v !== 'count' && !db.col(cfg.col)) cfg.col = (db.cols.find(v === 'percent_checked' ? (c => c.type === 'checkbox') : numeric) || {}).id; changed(); })));
          if (cfg.fn && cfg.fn !== 'count') box.append(field('Coluna', select(colOpts(c => c.type !== 'title' || ['filled', 'empty'].includes(cfg.fn)), cfg.col, v => { cfg.col = v; changed(false); })));
        }
        if (w.type === 'bar' || w.type === 'donut') {
          box.append(field('Agrupar por', select([['', 'Escolha…'], ...colOpts(groupable)], cfg.groupBy, v => { cfg.groupBy = v; changed(false); })));
          box.append(field('Medida', select([['count', 'Contar linhas'], ['sum', 'Somar coluna']], cfg.measure || 'count', v => { cfg.measure = v; if (v === 'sum' && !cfg.valueCol) cfg.valueCol = (db.cols.find(numeric) || {}).id; changed(); })));
          if (cfg.measure === 'sum') box.append(field('Coluna numérica', select([['', 'Escolha…'], ...colOpts(numeric)], cfg.valueCol, v => { cfg.valueCol = v; changed(false); })));
        }
        if (w.type === 'progress') {
          box.append(field('Medir', select([['checkbox', '% de caixas marcadas'], ['status', '% com status/opção igual a']], cfg.mode || 'checkbox', v => { cfg.mode = v; cfg.col = undefined; cfg.optionId = undefined; changed(); })));
          if ((cfg.mode || 'checkbox') === 'checkbox') box.append(field('Caixa de seleção', select([['', 'Escolha…'], ...colOpts(c => c.type === 'checkbox')], cfg.col, v => { cfg.col = v; changed(false); })));
          else {
            box.append(field('Coluna', select([['', 'Escolha…'], ...colOpts(c => ['status', 'select'].includes(c.type))], cfg.col, v => { cfg.col = v; cfg.optionId = undefined; changed(); })));
            const c = db.col(cfg.col);
            if (c) box.append(field('Igual a', select([['', 'Escolha…'], ...(c.options || []).map(o => [o.id, o.name])], cfg.optionId, v => { cfg.optionId = v; changed(false); })));
          }
        }
        if (w.type === 'list' || w.type === 'view') {
          box.append(field('Visão', select(db.views.map(v => [v.id, v.name]), cfg.viewId || db.schema.activeView, v => { cfg.viewId = v; changed(false); })));
          if (w.type === 'list') { const n = h('input.sdb-in', { type: 'number', min: 1, max: 50, value: cfg.n || 5 }); n.addEventListener('input', () => { cfg.n = Math.max(1, Math.min(50, +n.value || 5)); changed(false); }); box.append(field('Quantas linhas', n)); }
        }
        if (['kpi', 'bar', 'donut', 'progress'].includes(w.type)) {
          cfg.filter ||= [];
          box.append(h('div.sdb-menu-h', { text: 'Filtro (opcional)' }), filterEditor(db, cfg.filter, () => changed(false)));
        }
      }
      const seg = h('div.sdb-seg', null, [1, 2, 3, 4].map(n => h('button' + (clampW(w.w) === n ? '.on' : ''), { type: 'button', text: n === 4 ? 'Inteira' : `${n}/4`, on: { click: () => { flip(() => [...grid.querySelectorAll('.sdb-widget')], () => { w.w = n; const c = cards.get(w.id); c.el.style.gridColumn = `span ${n}`; }); changed(); } } })));
      box.append(field('Largura', seg));
    }
    await draw();
    pop(anchor, box, { width: 400, placement: 'bottom-end', focus: false });
  }

  // ---- atualização ----
  const unsub = subscribe(() => { if (!destroyed) for (const c of cards.values()) c.render(); });
  const offPage = on('page:saved', p => {
    if (!p || p.id !== page.id || pending > 0) return;
    page.title = p.title; page.icon = p.icon; page.favorite = p.favorite; page.parent_id = p.parent_id; page.sort = p.sort;
    if (document.activeElement !== titleIn) { titleIn.value = p.title || ''; fit(); }
    paintIcon();
    if (JSON.stringify(p.content) !== JSON.stringify(page.content)) { page.content = p.content && p.content.widgets ? p.content : { widgets: [] }; for (const c of cards.values()) { c.destroy(); c.el.remove(); } cards.clear(); renderAll(); }
  });
  renderAll();

  const offFlush = on('app:flush', () => saveSoon.flush());

  return { destroy() { destroyed = true; unsub(); offPage(); offFlush(); saveSoon.flush(); for (const c of cards.values()) c.destroy(); root.remove(); } };
}

// ---------- desenho ----------
function series(db, rows, cfg) {
  const col = db.col(cfg.groupBy);
  if (!col) return [];
  const vcol = cfg.measure === 'sum' ? db.col(cfg.valueCol) : null;
  return groupRows(db, rows, col, { keepEmpty: false })
    .map(g => ({ label: g.none ? 'Sem valor' : g.label, color: g.none ? 'gray' : (g.color || 'gray'), value: vcol ? (aggregate(db, g.rows, vcol, 'sum') || 0) : g.rows.length, fmt: vcol && vcol.format }))
    .filter(d => d.value !== 0 || d.label !== 'Sem valor');
}
const fmtV = (v, fmt) => formatNumber(Math.round(v * 100) / 100, fmt || 'number');

function drawKpi(body, db, rows, cfg, prev, setPrev) {
  const col = db.col(cfg.col);
  let v = aggregate(db, rows, cfg.fn === 'count' ? null : col, cfg.fn || 'count');
  const fmt = cfg.fn === 'percent_checked' ? 'percent' : (col && ['sum', 'avg', 'min', 'max'].includes(cfg.fn) ? (col.format || 'number') : 'number');
  let num = body.querySelector('.sdb-kpi-n');
  if (!num) { clear(body); num = h('div.sdb-kpi-n'); body.append(num, h('div.sdb-kpi-sub')); }
  const sub = body.querySelector('.sdb-kpi-sub');
  sub.textContent = `${rows.length} ${rows.length === 1 ? 'linha' : 'linhas'} em ${db.title}${cfg.filter && cfg.filter.length ? ' · filtrado' : ''}`;
  if (v == null) { num.textContent = '—'; setPrev(null); return; }
  if (col && col.type === 'date' && ['min', 'max'].includes(cfg.fn)) { num.textContent = new Date(v).toLocaleDateString('pt-BR'); return; }
  const from = typeof prev === 'number' ? prev : 0; setPrev(v);
  if (from === v || reducedMotion()) { num.textContent = fmtV(v, fmt); return; }
  const t0 = performance.now(), dur = 600;
  const step = t => { const k = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - k, 3); num.textContent = fmtV(from + (v - from) * e, fmt); if (k < 1 && num.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function reducedMotion() { return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches; }

function drawBars(body, data, anim) {
  clear(body);
  if (!data.length) { body.append(h('div.sdb-wempty', { text: 'Sem dados para agrupar' })); return; }
  const W = Math.max(200, body.clientWidth), H = 220, padL = 8, padB = 34, padT = 22;
  const max = Math.max(...data.map(d => d.value), 0) || 1;
  const n = data.length, slot = (W - padL * 2) / n, bw = Math.min(56, slot * 0.62);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, class: 'sdb-chart' });
  for (let i = 0; i <= 3; i++) { const y = padT + (H - padT - padB) * i / 3; s.append(svg('line', { x1: padL, x2: W - padL, y1: y, y2: y, class: 'sdb-gridline' })); }
  data.forEach((d, i) => {
    const bh = Math.max(d.value > 0 ? 3 : 0, (H - padT - padB) * d.value / max);
    const x = padL + slot * i + (slot - bw) / 2, y = H - padB - bh;
    const rect = svg('rect', { x, y, width: bw, height: bh, rx: Math.min(7, bw / 3), class: 'sdb-bar', style: `fill: var(--c-${d.color}); transition-delay:${i * 45}ms` });
    rect.append(svg('title', {}, document.createTextNode(`${d.label}: ${fmtV(d.value, d.fmt)}`)));
    s.append(rect);
    const val = svg('text', { x: x + bw / 2, y: y - 6, 'text-anchor': 'middle', class: 'sdb-bar-v', style: `transition-delay:${i * 45 + 120}ms` }); val.textContent = fmtV(d.value, d.fmt); s.append(val);
    const lab = svg('text', { x: x + bw / 2, y: H - padB + 18, 'text-anchor': 'middle', class: 'sdb-bar-l' });
    const maxCh = Math.max(3, Math.floor(slot / 7)); lab.textContent = d.label.length > maxCh ? d.label.slice(0, maxCh - 1) + '…' : d.label;
    s.append(lab);
  });
  body.append(s);
  if (anim) { s.classList.add('pre'); requestAnimationFrame(() => requestAnimationFrame(() => s.classList.remove('pre'))); }
}

function drawDonut(body, data, anim) {
  clear(body);
  const total = data.reduce((a, d) => a + Math.max(0, d.value), 0);
  if (!data.length || !total) { body.append(h('div.sdb-wempty', { text: 'Sem dados para agrupar' })); return; }
  const R = 64, SW = 20, C = 2 * Math.PI * R, size = 2 * R + SW + 4;
  const s = svg('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size, class: 'sdb-donut' });
  const g = svg('g', { transform: `rotate(-90 ${size / 2} ${size / 2})` });
  g.append(svg('circle', { cx: size / 2, cy: size / 2, r: R, class: 'sdb-donut-track', 'stroke-width': SW, fill: 'none' }));
  let off = 0; const gapPx = data.length > 1 ? 2 : 0;
  const segs = [];
  data.forEach((d, i) => {
    const len = Math.max(0, C * d.value / total - gapPx);
    const c = svg('circle', { cx: size / 2, cy: size / 2, r: R, fill: 'none', 'stroke-width': SW, class: 'sdb-donut-seg', style: `stroke: var(--c-${d.color}); transition-delay:${i * 60}ms`, 'stroke-dasharray': `${anim ? 0 : len} ${C}`, 'stroke-dashoffset': -off });
    c.append(svg('title', {}, document.createTextNode(`${d.label}: ${fmtV(d.value, d.fmt)} (${Math.round(d.value / total * 100)}%)`)));
    segs.push([c, len]); g.append(c); off += C * d.value / total;
  });
  s.append(g);
  const tt = fmtV(total, data[0].fmt);
  const center = h('div.sdb-donut-c', null, h('b', { text: tt, style: { fontSize: tt.length > 9 ? '13px' : tt.length > 6 ? '16px' : '22px' } }), h('small', { text: 'total' }));
  const legend = h('div.sdb-legend', null, data.map(d => h('div.sdb-leg', null, h('i', { style: { background: `var(--c-${d.color})` } }), h('span.sdb-leg-l', { text: d.label }), h('span.sdb-leg-v', { text: `${fmtV(d.value, d.fmt)} · ${Math.round(d.value / total * 100)}%` }))));
  body.append(h('div.sdb-donut-wrap', null, h('div.sdb-donut-box', null, s, center), legend));
  if (anim) requestAnimationFrame(() => requestAnimationFrame(() => segs.forEach(([c, len]) => c.setAttribute('stroke-dasharray', `${len} ${C}`))));
}

function drawProgress(body, db, rows, cfg, anim) {
  clear(body);
  const col = db.col(cfg.col);
  if (!col) { body.append(h('div.sdb-wempty', { text: 'Escolha a coluna no ⚙' })); return; }
  const done = rows.filter(r => (cfg.mode || 'checkbox') === 'checkbox' ? !!r.props[col.id] : (cfg.optionId && r.props[col.id] === cfg.optionId)).length;
  const pct = rows.length ? done / rows.length * 100 : 0;
  const bar = h('div.sdb-prog-fill', { style: { width: anim ? '0%' : pct + '%' } });
  body.append(h('div.sdb-prog', null,
    h('div.sdb-prog-top', null, h('b.sdb-kpi-n.sm', { text: formatNumber(Math.round(pct), 'number') + '%' }), h('span.sdb-prog-sub', { text: `${done} de ${rows.length}` })),
    h('div.sdb-prog-track', null, bar)));
  if (anim) requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = pct + '%'; }));
}

function drawList(body, db, cfg) {
  clear(body);
  const v = db.view(cfg.viewId) || db.views[0];
  const rows = viewRows(db, v, '').slice(0, cfg.n || 5);
  const extra = db.cols.find(c => c.id !== 'title' && !(v.hidden || []).includes(c.id) && ['status', 'select', 'date', 'number', 'formula'].includes(c.type));
  const list = h('div.sdb-wlist', null, rows.map(r => h('button.sdb-wli', { type: 'button', on: { click: () => openRow(r.id) } },
    ic('doc', 14), h('span.sdb-wli-t', { text: rowTitle(r) || 'Sem título' }), h('span.sdb-flex'),
    extra ? h('span.sdb-wli-x', null, renderValue(db, r, extra, { readonly: true })) : null)));
  if (!rows.length) list.append(h('div.sdb-wempty', { text: 'Nenhuma linha' }));
  body.append(list, h('button.sdb-link-btn.sdb-wopen', { type: 'button', on: { click: () => emit('navigate', { pageId: db.id }) } }, 'Abrir ', db.title, ' ', ic('arrow-up-right', 12)));
}
// "Hoje": o que atrasou, o que vence em 7 dias e o que não é mexido há tempo
function drawAgenda(body, db, cfg) {
  clear(body);
  const col = deadlineCol(db), today = isoDay(), end = plusDays(6), idle = Date.now() - (cfg.days || 7) * 864e5;
  const late = [], week = [], stuck = [];
  for (const r of db.list()) {
    if (isDone(db, r)) continue;
    const d = col ? dayOf(r.props[col.id]) : '';
    if (col && isLate(db, r, col)) late.push(r);
    else if (d && d >= today && d <= end) week.push(r);
    else if ((r.updated || 0) < idle) stuck.push(r);
  }
  const byDate = (a, b) => dayOf(a.props[col?.id]).localeCompare(dayOf(b.props[col?.id]));
  late.sort(byDate); week.sort(byDate); stuck.sort((a, b) => (a.updated || 0) - (b.updated || 0));
  const block = (title, cls, rows, info, empty) => h('div.sdb-ag-col.' + cls, null,
    h('div.sdb-ag-h', null, h('b', { text: title }), h('span.sdb-count', { text: String(rows.length) })),
    rows.length ? rows.map(r => h('button.sdb-wli', { type: 'button', on: { click: () => openRow(r.id) } },
      h('span.sdb-wli-t', { text: rowTitle(r) || 'Sem título' }), h('span.sdb-flex'), h('span.sdb-ag-x', { text: info(r) })))
      : h('div.sdb-ag-empty', { text: empty }));
  const short = r => shortDate(dayOf(r.props[col.id])).slice(0, 5);
  body.append(h('div.sdb-ag', null,
    block('Atrasados', 'late', late, short, 'Nada atrasado'),
    block('Vence nesta semana', 'week', week, r => (dayOf(r.props[col.id]) === today ? 'hoje' : short(r)), col ? 'Nada vencendo' : 'Crie uma coluna "Prazo"'),
    block('Parados', 'stuck', stuck, r => Math.floor((Date.now() - (r.updated || 0)) / 864e5) + ' dias', `Nada parado há ${cfg.days || 7} dias`)));
}
export { COLORS };
