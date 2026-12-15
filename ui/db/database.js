// Módulo de bancos de dados do StruturaNotes.
// Exporta: mountDatabase(el, page, {inline, viewId}), mountDashboard(el, page), openRow(rowId).
import { api, emit } from '../api.js';
import { emojiPicker, confirmDialog } from '../ui.js';
import { h, ic, clear, pop, popMenu, debounce, TYPES } from './util.js';
import { adoptPage, loadDeep, peekDb, subscribe, savePage, savePageSoon, createRow, ensureSchema } from './store.js';
import { viewRows, kindOf } from './query.js';
import { createTable } from './table.js';
import { createKanban } from './kanban.js';
import { createCards } from './cards.js';
import { createCalendar } from './calendar.js';
import { templatesOf, cloneBlocks } from './tasks.js';
import { filterPop, sortPop, groupPop, propsPop } from './toolbar.js';
import { openRow } from './peek.js';
import { addPropertyMenu } from './props.js';
import { mountDashboard } from './dashboard.js';
import { mountDayList } from './daylist.js';

export { openRow, mountDashboard, mountDayList };
export { closeRow } from './peek.js';

const VIEW_TYPES = { table: ['Tabela', 'table'], kanban: ['Kanban', 'kanban'], list: ['Lista', 'list'], gallery: ['Galeria', 'dashboard'], calendar: ['Calendário', 'calendar'] };

/** Propriedades iniciais de uma linha nova a partir dos filtros (para ela continuar visível). */
export function prefillFromView(db, view) {
  const out = {};
  for (const f of (view && view.filter) || []) {
    const c = db.col(f.col); if (!c || f.value == null || f.value === '') { if (c && f.op === 'checked') out[c.id] = true; continue; }
    const k = kindOf(c);
    if (k === 'select' && f.op === 'is') out[c.id] = f.value;
    else if (k === 'multi' && f.op === 'has') out[c.id] = [f.value];
    else if (k === 'text' && (f.op === 'eq' || f.op === 'contains' || f.op === 'starts')) out[c.id] = f.value;
    else if (k === 'number' && f.op === 'eq') out[c.id] = Number(String(f.value).replace(',', '.'));
    else if (k === 'date' && f.op === 'on' && c.type === 'date') out[c.id] = f.value;
  }
  return out;
}

export function mountDatabase(container, page, opts = {}) {
  const inline = !!opts.inline;
  const root = h('div.sdb-root' + (inline ? '.inline' : ''));
  root.append(h('div.sdb-loading', null, h('span.sdb-spin'), 'Carregando…'));
  container.append(root);

  let db = null, destroyed = false, viewComp = null, viewCompKey = '', unsub = null, search = '', rowsCache = null, raf = 0;
  let activeId = null;

  (async () => {
    try {
      db = typeof page === 'string' ? await loadDeep(page) : await adoptPage(page);
    } catch (e) { console.error(e); }
    if (destroyed) return;
    if (!db) { clear(root).append(h('div.sdb-empty-s', { text: 'Banco não encontrado.' })); return; }
    if (ensureSchema(db.page)) savePage(db);
    activeId = inline ? (opts.viewId && db.view(opts.viewId) ? opts.viewId : db.schema.activeView) : db.schema.activeView;
    build();
    unsub = subscribe(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; update(); }); });
  })();

  const view = () => db.view(activeId) || db.views[0];

  // ---------- estrutura ----------
  let titleIn, tabsEl, toolEl, bodyEl, iconBtn, searchIn;
  function build() {
    clear(root);
    const header = h('div.sdb-head');
    if (inline) {
      header.append(h('div.sdb-ihead', null,
        h('button.sdb-ititle', { type: 'button', title: 'Abrir banco completo', on: { click: openFull } },
          h('span.sdb-ititle-ic', { text: db.page.icon || '' }), h('span.sdb-ititle-t', { text: db.title })),
        tabsEl = h('div.sdb-tabs.compact'),
        h('span.sdb-flex'),
        h('button.sdb-tb-btn', { type: 'button', title: 'Buscar', on: { click: e => toggleSearch(e.currentTarget) } }, ic('search', 15)),
        h('button.sdb-tb-btn', { type: 'button', on: { click: openFull } }, ic('arrow-up-right', 14), h('span', { text: 'Abrir' })),
        h('button.sdb-new.sm', { type: 'button', on: { click: e => newMenu(e.currentTarget) } }, ic('plus', 14), 'Novo')));
      toolEl = h('div.sdb-isearch');
      header.append(toolEl);
    } else {
      iconBtn = h('button.sdb-icon-pick', { type: 'button', title: 'Mudar ícone', on: { click: () => emojiPicker(iconBtn, emoji => { db.page.icon = emoji || ''; savePage(db); paintIcon(); }) } });
      titleIn = h('textarea.sdb-title', { rows: 1, placeholder: 'Sem título', spellcheck: 'true' });
      titleIn.value = db.page.title || '';
      const fit = () => { titleIn.style.height = 'auto'; titleIn.style.height = titleIn.scrollHeight + 'px'; };
      titleIn.addEventListener('input', () => { db.page.title = titleIn.value.replace(/\n/g, ' '); fit(); savePageSoon(db, 400); });
      titleIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); titleIn.blur(); } });
      requestAnimationFrame(fit);
      header.append(h('div.sdb-titlebar', null, iconBtn, titleIn));
      paintIcon();
      tabsEl = h('div.sdb-tabs');
      toolEl = h('div.sdb-tools');
      header.append(h('div.sdb-viewbar', null, tabsEl, h('span.sdb-flex'), toolEl));
    }
    bodyEl = h('div.sdb-body');
    root.append(header, bodyEl);
    renderTabs(); renderTools(); mountView();
  }
  function paintIcon() {
    if (!iconBtn) return;
    clear(iconBtn);
    if (db.page.icon) iconBtn.append(h('span', { text: db.page.icon })); else iconBtn.append(ic('table', 30)), iconBtn.classList.add('empty');
    if (db.page.icon) iconBtn.classList.remove('empty');
  }
  function openFull() { emit('navigate', { pageId: db.id }); }

  // ---------- abas ----------
  function renderTabs() {
    clear(tabsEl);
    for (const v of db.views) {
      const [, icn] = VIEW_TYPES[v.type] || VIEW_TYPES.table;
      const tab = h('button.sdb-tab' + (v.id === activeId ? '.on' : ''), { type: 'button', dataset: { id: v.id } }, ic(icn, 14), h('span', { text: v.name || 'Visão' }));
      tab.addEventListener('click', e => { if (v.id === activeId && !inline) viewMenu(v, tab); else setActive(v.id); });
      tab.addEventListener('contextmenu', e => { if (inline) return; e.preventDefault(); viewMenu(v, tab); });
      tab.addEventListener('dblclick', () => { if (!inline) renameView(v, tab); });
      tabsEl.append(tab);
    }
    if (!inline) tabsEl.append(h('button.sdb-tab.add', { type: 'button', title: 'Nova visão', on: { click: e => popMenu(e.currentTarget, [{ header: 'Nova visão' },
      ...Object.entries(VIEW_TYPES).map(([t, [l, icn]]) => ({ label: l, icon: icn, onClick: () => addView(t) }))]) } }, ic('plus', 14)));
  }
  function setActive(id) {
    activeId = id;
    if (!inline) { db.schema.activeView = id; savePage(db); }
    renderTabs(); renderTools(); mountView();
  }
  function addView(type, base) {
    const [label] = VIEW_TYPES[type];
    const v = base ? { ...JSON.parse(JSON.stringify(base)), id: api.uid(), name: (base.name || label) + ' (cópia)' } : { id: api.uid(), name: label, type };
    if (!base && (type === 'kanban' || type === 'gallery')) {
      const keep = db.cols.filter(c => c.type !== 'title' && !['status', 'select'].includes(c.type)).slice(2).map(c => c.id);
      v.hidden = keep;
    }
    db.views.push(v);
    setActive(v.id);
  }
  function renameView(v, tab) {
    const inp = h('input.sdb-in', { value: v.name });
    const p = pop(tab, h('div.sdb-tbpop', null, h('div.sdb-menu-h', { text: 'Nome da visão' }), inp), { width: 240 });
    inp.addEventListener('input', () => {
      v.name = inp.value || 'Visão';
      const label = tabsEl.querySelector(`.sdb-tab[data-id="${CSS.escape(v.id)}"] span:last-child`);
      if (label) label.textContent = v.name;   // muda na aba enquanto digita
      savePageSoon(db);
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') p.close(); });
  }
  function viewMenu(v, tab) {
    popMenu(tab, [
      { label: 'Renomear', icon: 'text', onClick: () => setTimeout(() => renameView(v, tab), 0) },
      { header: 'Tipo' },
      ...Object.entries(VIEW_TYPES).map(([t, [l, icn]]) => ({ label: l, icon: icn, checked: v.type === t, onClick: () => changeViewType(v, t) })),
      'sep',
      { label: 'Duplicar visão', icon: 'doc', onClick: () => addView(v.type, v) },
      db.views.length > 1 ? { label: 'Excluir visão', icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmDialog(`Excluir a visão “${v.name || 'Visão'}”? As linhas continuam no banco.`, { okLabel: 'Excluir', title: 'Excluir visão' }))) return;
        db.schema.views = db.views.filter(x => x.id !== v.id);
        if (activeId === v.id) activeId = db.views[0].id;
        db.schema.activeView = activeId; savePage(db); renderTabs(); renderTools(); mountView();
      } } : null,
    ]);
  }

  // Troca o tipo da visão atual (tabela ⇄ kanban ⇄ lista ⇄ galeria) mantendo filtros e ordenação.
  function changeViewType(v, t) {
    if (v.type === t) return;
    const oldLabel = (VIEW_TYPES[v.type] || [])[0];
    if (!v.name || v.name === oldLabel) v.name = VIEW_TYPES[t][0];
    v.type = t;
    if (t === 'kanban' && !(v.groupBy && db.col(v.groupBy))) {
      const g = db.cols.find(c => c.type === 'status') || db.cols.find(c => c.type === 'select');
      if (g) v.groupBy = g.id;
    }
    savePage(db); renderTabs(); renderTools(); mountView();
  }

  // ---------- barra ----------
  function renderTools() {
    if (inline) return;
    clear(toolEl);
    const v = view();
    const seg = h('div.sdb-seg', { role: 'group', 'aria-label': 'Tipo de visualização' });
    for (const [t, [l, icn]] of Object.entries(VIEW_TYPES)) {
      seg.append(h('button.sdb-seg-b' + (v.type === t ? '.on' : ''), { type: 'button', title: 'Ver como ' + l, on: { click: () => changeViewType(v, t) } }, ic(icn, 14), h('span', { text: l })));
    }
    toolEl.append(seg, h('div.sdb-tb-gap'));
    const nf = (v.filter || []).filter(f => db.col(f.col)).length, ns = (v.sort || []).filter(s => db.col(s.col)).length;
    const g = v.groupBy && db.col(v.groupBy);
    const btn = (icn, label, active, fn, extra) => h('button.sdb-tb-btn' + (active ? '.on' : ''), { type: 'button', on: { click: e => fn(e.currentTarget) }, dataset: extra || {} }, ic(icn, 15), h('span', { text: label }));
    toolEl.append(
      btn('filter', nf ? `Filtro · ${nf}` : 'Filtro', nf, a => filterPop(db, v, a, refreshView), { k: 'filter' }),
      btn('sort', ns ? `Ordenar · ${ns}` : 'Ordenar', ns, a => sortPop(db, v, a, refreshView)),
      btn('list', g ? `Agrupar: ${g.name}` : (v.type === 'kanban' ? 'Colunas' : 'Agrupar'), !!g && v.type !== 'kanban', a => groupPop(db, v, a, refreshView)),
      btn('eye', 'Propriedades', (v.hidden || []).length, a => propsPop(db, v, a, refreshView)),
      btn('plus', 'Propriedade', false, a => addPropertyMenu(db, a, () => { renderTools(); refreshView(); })));
    const sbtn = h('button.sdb-tb-btn' + (search ? '.on' : ''), { type: 'button', title: 'Buscar', on: { click: () => toggleSearch(sbtn) } }, ic('search', 15));
    toolEl.append(sbtn);
    if (search || toolEl._searchOpen) openSearchInput(sbtn);
    toolEl.append(h('button.sdb-new', { type: 'button', on: { click: e => newMenu(e.currentTarget) } }, ic('plus', 14), 'Novo'));
  }
  function toggleSearch(btn) {
    const host = inline ? toolEl : toolEl;
    if (searchIn && searchIn.isConnected) { if (!search) { searchIn.remove(); host._searchOpen = false; } else searchIn.focus(); return; }
    host._searchOpen = true; openSearchInput(btn);
    searchIn.focus();
  }
  function openSearchInput(btn) {
    searchIn = h('input.sdb-search', { type: 'search', placeholder: 'Buscar…', value: search });
    const run = debounce(() => { search = searchIn.value; rowsCache = null; if (viewComp && viewComp.refresh) viewComp.refresh(); else refreshView(); btn.classList.toggle('on', !!search); }, 160);
    searchIn.addEventListener('input', run);
    searchIn.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); searchIn.value = ''; search = ''; toolEl._searchOpen = false; searchIn.remove(); refreshView(); } });
    if (inline) toolEl.append(searchIn); else btn.after(searchIn);
  }

  // "Novo": se o banco tem modelos, pergunta qual usar
  function newMenu(anchor) {
    const tpls = templatesOf(db);
    if (!tpls.length) return newRowFromBar();
    popMenu(anchor, [
      { label: 'Linha em branco', icon: 'doc', onClick: () => newRowFromBar() },
      { header: 'Modelos' },
      ...tpls.map(t => ({ label: t.name, icon: 'todo', onClick: () => fromTemplate(t) })),
      'sep',
      ...tpls.map(t => ({ label: `Excluir modelo "${t.name}"`, icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmDialog(`Excluir o modelo “${t.name}”?`, { okLabel: 'Excluir', title: 'Excluir modelo' }))) return;
        db.schema.templates = templatesOf(db).filter(x => x.id !== t.id); savePage(db);
      } })),
    ], { placement: 'bottom-end' });
  }
  async function fromTemplate(t) {
    const props = { ...prefillFromView(db, view()), ...(t.props || {}) };
    const c = t.when && db.col(t.when.col);
    if (c) props[c.id] = c.type === 'multi_select' ? [t.when.opt] : t.when.opt;
    const r = await createRow(db, props, undefined, cloneBlocks(t.content, api.uid));
    openRow(r.id);
  }

  async function newRowFromBar() {
    const v = view();
    if (viewComp && viewComp.newRow && v.type === 'table') return viewComp.newRow();
    const props = prefillFromView(db, v);
    if (v.type === 'kanban' && v.groupBy && !props[v.groupBy]) { const c = db.col(v.groupBy); if (c && c.options && c.options[0]) props[c.id] = c.options[0].id; }
    const r = await createRow(db, props);
    openRow(r.id);
  }

  // ---------- visão ----------
  const ctx = {
    get db() { return db; },
    view: () => view(),
    rows: () => rowsCache || (rowsCache = viewRows(db, view(), search)),
    search: () => search,
    inline,
    openRow: id => openRow(id),
    prefill: () => prefillFromView(db, view()),
    refresh: () => refreshView(),
    newRow: () => newRowFromBar(),
    openFilter: colId => { const a = toolEl && toolEl.querySelector('[data-k="filter"]'); filterPop(db, view(), a || root, refreshView, colId); },
  };
  function mountView() {
    if (viewComp) { viewComp.destroy(); viewComp = null; }
    clear(bodyEl);
    const v = view();
    rowsCache = null;
    viewComp = v.type === 'calendar' ? createCalendar(ctxFor()) : v.type === 'kanban' ? createKanban(ctxFor()) : v.type === 'list' ? createCards(ctxFor(), 'list') : v.type === 'gallery' ? createCards(ctxFor(), 'gallery') : createTable(ctxFor());
    viewCompKey = v.id + ':' + v.type;
    bodyEl.append(viewComp.el);
    bodyEl.classList.remove('sdb-fade'); void bodyEl.offsetWidth; bodyEl.classList.add('sdb-fade');
    viewComp.refresh();
  }
  function ctxFor() { return { ...ctx, db, view: ctx.view, rows: ctx.rows }; }
  function refreshView() {
    rowsCache = null;
    if (!viewComp) return;
    renderTools();
    viewComp.refresh();
  }

  function update() {
    if (destroyed) return;
    if (!peekDb(db.id)) { clear(root).append(h('div.sdb-empty-s', { text: 'Este banco foi excluído.' })); viewComp && viewComp.destroy(); viewComp = null; return; }
    db = peekDb(db.id);
    if (!db.view(activeId)) activeId = db.schema.activeView;
    if (titleIn && document.activeElement !== titleIn && titleIn.value !== (db.page.title || '')) titleIn.value = db.page.title || '';
    if (inline) { const t = root.querySelector('.sdb-ititle-t'); if (t) t.textContent = db.title; const i = root.querySelector('.sdb-ititle-ic'); if (i) i.textContent = db.page.icon || ''; }
    paintIcon();
    renderTabs();
    const v = view();
    if (viewCompKey !== v.id + ':' + v.type) { renderTools(); mountView(); return; }
    // não recria a busca enquanto se digita
    if (!(searchIn && document.activeElement === searchIn)) renderTools();
    rowsCache = null;
    viewComp && viewComp.refresh();
  }

  return {
    destroy() {
      destroyed = true; unsub && unsub(); cancelAnimationFrame(raf);
      viewComp && viewComp.destroy(); root.remove();
    },
  };
}
export { TYPES };
export { dropCache, relink, flushPages } from './store.js';
