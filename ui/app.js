// StruturaNotes - inicialização, roteamento, sidebar, tema, busca (Ctrl+K) e página doc.
import { api, on, emit } from './api.js';
import { el, icon, popover, menu, modal, toast, emojiPicker, confirmDialog, startDrag, debounce, pageIcon } from './ui.js';
import { createEditor } from './editor.js';
import { agendaSchema } from './db/tasks.js';

const $ = s => document.querySelector(s);
const sidebar = $('#sidebar'), topbar = $('#topbar'), view = $('#view'), appEl = $('#app');
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// ---------------------------------------------------------------- estado
const S = { pages: [], byId: new Map(), cur: null, expanded: new Set(), theme: 'system', collapsed: false };
let current = null;          // { destroy() } da página aberta
let showSeq = 0;
const LOGO = 'assets/logo.svg';

let dbMod;
async function getDb() {
  if (dbMod !== undefined) return dbMod;
  try { dbMod = await import('./db/database.js'); } catch (e) { console.warn('db/database.js indisponível:', e); dbMod = null; }
  return dbMod;
}

/** O canvas só é baixado quando a pessoa abre um: quem não usa não paga nada. */
async function getCanvas() {
  if (!$('#cvCss')) await new Promise(ok => document.head.append(el('link', { id: 'cvCss', rel: 'stylesheet', href: 'canvas/canvas.css', on: { load: ok, error: ok } })));
  return import('./canvas/canvas.js');
}

// ---------------------------------------------------------------- dados
function indexPages(list) { S.pages = list; S.byId = new Map(list.map(p => [p.id, p])); }
async function loadPages() { indexPages(await api.listPages()); }
const kids = pid => S.pages.filter(p => pid ? p.parent_id === pid : (!p.parent_id || !S.byId.has(p.parent_id))).sort((a, b) => (a.sort - b.sort) || (a.created - b.created));
const isDesc = (id, anc) => { let p = S.byId.get(id), n = 0; while (p && n++ < 200) { if (p.parent_id === anc) return true; p = S.byId.get(p.parent_id); } return false; };
const ancestors = id => { const out = []; let p = S.byId.get(id), n = 0; while (p && p.parent_id && n++ < 200) { p = S.byId.get(p.parent_id); if (p) out.unshift(p); } return out; };

const queues = new Map();
function patchPage(id, fn) {   // ler -> alterar -> salvar, em fila (evita sobrescrever dados de outros módulos)
  const prev = queues.get(id) || Promise.resolve();
  const next = prev.then(async () => {
    const p = await api.getPage(id); if (!p) return null;
    if (fn(p) === false) return p;
    setSave('saving'); const s = await api.savePage(p); setSave('saved'); return s;
  }).catch(e => { console.error(e); toast('Não foi possível salvar'); });
  queues.set(id, next); return next;
}
let saveTimer;
// muda já na tela (barra lateral, topo) e grava em seguida: sem atraso perceptível
function localPatch(id, fields) {
  const cur = S.byId.get(id); if (!cur) return;
  const np = { ...cur, ...fields };
  const i = S.pages.findIndex(x => x.id === id); if (i >= 0) S.pages[i] = np;
  S.byId.set(id, np);
  renderTree();
  if (S.cur && (S.cur === id || ancestors(S.cur).some(a => a.id === id))) renderTopbar(S.byId.get(S.cur));
}
function setSave(st) {
  const n = $('#saveState'); if (!n) return;
  clearTimeout(saveTimer);
  n.textContent = st === 'saving' ? 'Salvando…' : 'Salvo'; n.style.opacity = '1';
  if (st === 'saved') saveTimer = setTimeout(() => { n.style.opacity = '0'; }, 1600);
}

// ---------------------------------------------------------------- tema
const mq = matchMedia('(prefers-color-scheme: dark)');
function applyTheme(t, animate = true) {
  S.theme = t;
  const dark = t === 'dark' || (t === 'system' && mq.matches);
  const root = document.documentElement;
  if (animate) { root.classList.add('theme-anim'); setTimeout(() => root.classList.remove('theme-anim'), 450); }
  root.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('sn-theme', t); } catch { /* */ }
  const b = $('#themeBtn'); if (b) b.replaceChildren(icon(dark ? 'moon' : 'sun', 17));
}
mq.addEventListener('change', () => { if (S.theme === 'system') applyTheme('system'); });
async function setTheme(t) { applyTheme(t); await api.setSetting('theme', t); }
function themeMenu(anchor) {
  const dark = document.documentElement.dataset.theme === 'dark';
  menu(anchor, [
    { label: 'Claro', icon: 'sun', active: S.theme === 'light', onClick: () => setTheme('light') },
    { label: 'Escuro', icon: 'moon', active: S.theme === 'dark', onClick: () => setTheme('dark') },
    { label: 'Sistema', icon: 'settings', active: S.theme === 'system', onClick: () => setTheme('system') },
  ], { placement: 'top-start' });
  void dark;
}
const toggleTheme = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

// ---------------------------------------------------------------- barra lateral (casca)
function buildSidebar() {
  sidebar.replaceChildren(
    el('div', { class: 'sb-head' },
      el('img', { class: 'sb-logo', src: LOGO, alt: '' }), el('div', { class: 'sb-name' }, 'StruturaNotes'),
      el('button', { class: 'icon-btn', title: 'Recolher barra lateral (Ctrl+\\)', on: { click: () => setCollapsed(true) } }, icon('sidebar', 17))),
    el('button', { class: 'sb-search', on: { click: openPalette } }, icon('search', 15), el('span', {}, 'Buscar'), el('span', { class: 'kbd' }, 'Ctrl K')),
    el('button', { class: 'sb-act today', on: { click: openToday } }, icon('calendar', 17), 'Hoje'),
    el('div', { class: 'sb-scroll' },
      el('div', { class: 'sb-sec', id: 'secFav', hidden: true }, el('div', { class: 'sb-sec-h' }, 'Favoritos'), el('div', { id: 'favList' })),
      el('div', { class: 'sb-sec' },
        el('div', { class: 'sb-sec-h' }, 'Páginas', el('button', { class: 'icon-btn', title: 'Nova página', on: { click: () => createPage('doc') } }, icon('plus', 14))),
        el('div', { id: 'tree' }))),
    el('div', { class: 'sb-foot' },
      el('button', { class: 'sb-act primary', on: { click: () => createPage('doc') } }, icon('plus', 17), 'Nova página'),
      el('button', { class: 'sb-act', on: { click: () => createPage('folder') } }, icon('folder', 17), 'Nova pasta'),
      el('button', { class: 'sb-act', on: { click: () => createPage('database') } }, icon('table', 17), 'Novo banco de dados'),
      el('button', { class: 'sb-act', on: { click: () => createPage('dashboard') } }, icon('dashboard', 17), 'Novo dashboard'),
      el('button', { class: 'sb-act', on: { click: () => createPage('canvas') } }, icon('canvas', 17), 'Novo canvas'),
      el('button', { class: 'sb-act', on: { click: () => createPage('agenda') } }, icon('calendar', 17), 'Nova agenda'),
      el('button', { class: 'sb-act', on: { click: openTrash } }, icon('trash', 17), 'Lixeira'),
      el('div', { class: 'sb-foot-row' }, el('span', {}, 'Tema'),
        el('button', { class: 'icon-btn', id: 'themeBtn', title: 'Tema: claro, escuro ou sistema', on: { click: e => themeMenu(e.currentTarget) } }, icon('sun', 17)))));
}
function setCollapsed(v, persist = true) {
  S.collapsed = v; appEl.classList.toggle('collapsed', v);
  if (persist) api.setSetting('sidebar', v ? 'collapsed' : 'open');
}

// ---------------------------------------------------------------- árvore
let renaming = false, treeDirty = false;
function renderTree() {
  const tree = $('#tree'); if (!tree) return;
  if (renaming) { treeDirty = true; return; }   // não destruir a caixa de renomear enquanto a pessoa digita
  const roots = kids(null);
  tree.replaceChildren(...(roots.length ? roots.map(p => treeNode(p, 0)) : [el('div', { class: 'sb-empty' }, 'Nenhuma página ainda.')]));
  const favs = S.pages.filter(p => p.favorite).sort((a, b) => a.title.localeCompare(b.title));
  $('#secFav').hidden = !favs.length;
  $('#favList').replaceChildren(...favs.map(p => treeRow(p, 0, true)));
  updateActive();
}
function updateActive() {
  document.querySelectorAll('.tr-row.active').forEach(r => r.classList.remove('active'));
  if (S.cur) document.querySelectorAll(`.tr-row[data-id="${CSS.escape(S.cur)}"]`).forEach(r => r.classList.add('active'));
}
function persistExpanded() { api.setSetting('expanded', JSON.stringify([...S.expanded])); }

function treeNode(p, depth) {
  const ch = kids(p.id), open = S.expanded.has(p.id);
  const node = el('div', { class: 'tr-node' + (open ? ' open' : ''), dataset: { id: p.id } });
  node.append(treeRow(p, depth, false, node));
  node.append(el('div', { class: 'tr-kids' }, el('div', { class: 'tr-kids-in' },
    ch.length ? ch.map(c => treeNode(c, depth + 1)) : el('div', { class: 'tr-empty', style: { paddingLeft: (depth * 14 + 38) + 'px' } }, p.kind === 'folder' ? 'Pasta vazia' : 'Sem subpáginas'))));
  return node;
}
let suppressClick = false;
function treeRow(p, depth, fav, node) {
  const chev = fav ? el('span', { style: { width: '4px' } }) : el('button', { class: 'tr-chev', tabindex: '-1', title: 'Expandir ou recolher', on: { click: e => {
    e.stopPropagation(); const o = node.classList.toggle('open'); o ? S.expanded.add(p.id) : S.expanded.delete(p.id); persistExpanded();
  } } }, icon('chevron-right', 13));
  const isFolder = p.kind === 'folder';
  const nKids = isFolder ? kids(p.id).length : 0;
  const row = el('div', { class: 'tr-row' + (isFolder ? ' tr-folder' : '') + (S.cur === p.id ? ' active' : ''), dataset: fav ? { id: p.id, fav: '1' } : { id: p.id }, style: { paddingLeft: (depth * 14 + 4) + 'px' }, role: 'treeitem' },
    chev,
    el('span', { class: 'tr-ic' }, pageIcon(p, 18)),
    el('span', { class: 'tr-title' + (p.title ? '' : ' untitled') }, p.title || (isFolder ? 'Nova pasta' : 'Sem título')),
    isFolder && nKids ? el('span', { class: 'tr-count' }, String(nKids)) : null,
    el('span', { class: 'tr-acts' },
      el('button', { class: 'icon-btn', title: 'Opções', on: { click: e => { e.stopPropagation(); rowMenu(p, e.currentTarget, row); } } }, icon('more', 15)),
      fav ? null : el('button', { class: 'icon-btn', title: isFolder ? 'Criar dentro da pasta' : 'Nova subpágina', on: { click: e => { e.stopPropagation(); isFolder ? newInMenu(p, e.currentTarget) : createPage('doc', p.id); } } }, icon('plus', 15))));
  // pasta: clique abre/fecha (estilo Finder/Notas); duplo clique abre a pasta
  row.addEventListener('click', () => {
    if (suppressClick) return;
    if (isFolder && node) { const o = node.classList.toggle('open'); o ? S.expanded.add(p.id) : S.expanded.delete(p.id); persistExpanded(); return; }
    navigate(p.id);
  });
  if (isFolder) row.addEventListener('dblclick', () => navigate(p.id));
  row.addEventListener('contextmenu', e => { e.preventDefault(); rowMenu(p, { x: e.clientX, y: e.clientY }, row); });
  if (!fav) attachDrag(row, p);
  return row;
}

function attachDrag(row, p) {
  row.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button,input')) return;
    let target = null, zone = null, hot = null; const line = el('div', { class: 'drop-line' }); document.body.append(line);
    const clear = () => { hot && hot.classList.remove('drop-in'); hot = null; line.style.display = 'none'; };
    startDrag(e, {
      ghost: row,
      onMove(ev) {
        clear();
        const under = document.elementFromPoint(ev.clientX, ev.clientY), tr = under && under.closest('#tree .tr-row');
        if (!tr) { target = null; return; }
        const tid = tr.dataset.id; if (tid === p.id || isDesc(tid, p.id)) { target = null; return; }
        const r = tr.getBoundingClientRect(), y = (ev.clientY - r.top) / r.height;
        zone = y < .28 ? 'before' : y > .72 ? 'after' : 'in'; target = tid;
        if (zone === 'in') { tr.classList.add('drop-in'); hot = tr; }
        else { line.style.display = 'block'; line.style.left = (r.left + 8) + 'px'; line.style.width = (r.width - 16) + 'px'; line.style.top = ((zone === 'before' ? r.top : r.bottom) - 1) + 'px'; }
      },
      onEnd(ev, moved) { clear(); line.remove(); if (!moved) return; suppressClick = true; setTimeout(() => { suppressClick = false; }, 60); if (target) movePage(p.id, target, zone); },
      onCancel() { clear(); line.remove(); },
    });
  });
}
async function movePage(id, targetId, zone) {
  const t = S.byId.get(targetId); if (!t) return;
  let parent, sort;
  if (zone === 'in') {
    parent = targetId; const sib = kids(targetId).filter(x => x.id !== id);
    sort = sib.length ? sib[sib.length - 1].sort + 1 : Date.now(); S.expanded.add(targetId); persistExpanded();
  } else {
    parent = t.parent_id || null; const sib = kids(parent).filter(x => x.id !== id), i = sib.findIndex(x => x.id === targetId);
    if (zone === 'before') { const prev = sib[i - 1]; sort = prev ? (prev.sort + t.sort) / 2 : t.sort - 1; }
    else { const next = sib[i + 1]; sort = next ? (t.sort + next.sort) / 2 : t.sort + 1; }
  }
  localPatch(id, { parent_id: parent, sort });
  await patchPage(id, pg => { pg.parent_id = parent; pg.sort = sort; });
}

const NEW_KINDS = [['doc', 'Página', 'doc-new'], ['database', 'Banco de dados (planilha)', 'table'], ['dashboard', 'Dashboard', 'dashboard'], ['canvas', 'Canvas', 'canvas'], ['folder', 'Pasta', 'folder']];
function newInMenu(p, anchor) {
  menu(anchor, NEW_KINDS.map(([k, l, ic]) => ({ label: l, icon: ic, onClick: () => createPage(k, p.id) })), { placement: 'bottom-start' });
}
// "Mover para": raiz ou qualquer pasta que não seja a própria página nem uma descendente
function moveMenu(p, anchor) {
  const folders = S.pages.filter(f => f.kind === 'folder' && f.id !== p.id && !isDesc(f.id, p.id))
    .map(f => ({ f, path: [...ancestors(f.id), f].map(a => a.title || 'Nova pasta').join(' / ') }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const items = [{ label: 'Raiz (fora de pastas)', icon: 'sidebar', onClick: () => moveInto(p.id, null) }];
  if (folders.length) items.push('sep');
  for (const { f, path } of folders) items.push({ label: path, icon: 'folder', onClick: () => moveInto(p.id, f.id) });
  if (!folders.length) items.push({ label: 'Nenhuma pasta ainda: crie em "Nova pasta"', icon: 'folder', onClick: () => {} });
  menu(anchor, items, { placement: 'bottom-start' });
}
async function moveInto(id, folderId) {
  const sib = kids(folderId).filter(x => x.id !== id);
  const sort = sib.length ? sib[sib.length - 1].sort + 1 : Date.now();
  if (folderId) { S.expanded.add(folderId); persistExpanded(); }
  localPatch(id, { parent_id: folderId, sort });
  await patchPage(id, pg => { pg.parent_id = folderId; pg.sort = sort; });
  toast(folderId ? 'Movido para “' + (S.byId.get(folderId)?.title || 'pasta') + '”' : 'Movido para a raiz');
}
function rowMenu(p, anchor, row) {
  const isFolder = p.kind === 'folder';
  const at = anchor instanceof Element ? anchor : (row || anchor);
  menu(anchor, [
    { label: 'Renomear', icon: 'edit', onClick: () => setTimeout(() => startRename(p, row), 0) },
    { label: 'Trocar ícone', icon: 'smile', onClick: () => setTimeout(() => emojiPicker(at, em => setPageIcon(p.id, em)), 0) },
    { label: p.favorite ? 'Remover dos favoritos' : 'Favoritar', icon: 'star', onClick: () => toggleFav(p.id) },
    ...(isFolder ? NEW_KINDS.map(([k, l, ic]) => ({ label: { doc: 'Nova página', folder: 'Nova pasta', database: 'Nova planilha', dashboard: 'Novo dashboard', canvas: 'Novo canvas' }[k] + ' aqui', icon: ic, onClick: () => createPage(k, p.id) }))
      : [{ label: 'Nova subpágina', icon: 'doc-new', onClick: () => createPage('doc', p.id) }]),
    { label: 'Mover para…', icon: 'folder', onClick: () => setTimeout(() => moveMenu(p, at), 0) },
    { label: 'Duplicar', icon: 'copy', onClick: () => duplicatePage(p.id) },
    'sep',
    { label: 'Excluir', icon: 'trash', danger: true, onClick: () => deletePage(p.id) },
  ], { placement: 'bottom-start' });
}
function startRename(p, row) {
  p = S.byId.get(p.id) || p;
  let t = row && row.querySelector('.tr-title');
  if (!t) {
    // veio do menu do topo: abre os pais na barra lateral e renomeia lá
    let ch = false; for (const a of ancestors(p.id)) if (!S.expanded.has(a.id)) { S.expanded.add(a.id); ch = true; }
    if (ch) { persistExpanded(); renderTree(); }
    if (S.collapsed) setCollapsed(false);
    row = document.querySelector(`#tree .tr-row[data-id="${CSS.escape(p.id)}"]`);
    t = row && row.querySelector('.tr-title');
    if (!t) return;
    row.scrollIntoView({ block: 'nearest' });
  }
  const inp = el('input', { class: 'tr-rename', value: p.title, placeholder: 'Sem título', spellcheck: 'false' });
  t.replaceWith(inp); renaming = true; inp.focus(); inp.select();
  let done = false;
  const finish = ok => {
    if (done) return; done = true; renaming = false;
    const v = inp.value.trim(), oldT = (S.byId.get(p.id) || p).title;
    if (ok && v !== oldT) { localPatch(p.id, { title: v }); syncOpenTitle(p.id, v); patchPage(p.id, pg => { pg.title = v; }); }
    else renderTree();
    treeDirty = false;
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); finish(false); } e.stopPropagation(); });
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('click', e => e.stopPropagation());
}
const toggleFav = id => patchPage(id, pg => { pg.favorite = !pg.favorite; });
function setPageIcon(id, em) {
  em = em || '';
  localPatch(id, { icon: em });
  const host = S.cur === id && document.querySelector('.doc-icon-host'); if (host && host._paint) host._paint(em);
  return patchPage(id, pg => { pg.icon = em; });
}
// título da página aberta acompanha renomeações feitas em outro lugar
function syncOpenTitle(id, v) {
  if (S.cur !== id) return;
  const t = document.querySelector('.doc-title'); if (t && document.activeElement !== t && t.textContent !== v) t.textContent = v;
  document.title = (v ? v + ' · ' : '') + 'StruturaNotes';
}

const reid = x => { if (Array.isArray(x)) x.forEach(reid); else if (x && typeof x === 'object') { if (x.id && x.type) x.id = api.uid(); Object.values(x).forEach(reid); } return x; };
async function duplicatePage(id) {
  // 1) lê a página e tudo dentro dela, e dá um id novo a cada página e linha
  const ids = new Map(), pages = [];
  const collect = async pid => {
    const p = await api.getPage(pid); if (!p) return;
    const rows = p.kind === 'database' ? await api.listRows(p.id) : [];
    ids.set(p.id, api.uid()); rows.forEach(r => ids.set(r.id, api.uid()));
    pages.push({ p, rows });
    for (const c of kids(pid)) await collect(c.id);
  };
  await collect(id);
  if (!pages.length) return;
  // 2) troca toda referência interna (planilha embutida, link, relação, linha ligada) pelo id da cópia
  const re = new RegExp([...ids.keys()].map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  const remap = v => JSON.parse(JSON.stringify(v ?? null).replace(re, m => ids.get(m)));
  for (const [i, { p, rows }] of pages.entries()) {
    const top = i === 0;
    const content = remap(p.content), schema = remap(p.schema || {});
    if (p.kind === 'doc') reid(content);
    // relação de mão dupla com um banco de fora: a cópia fica de mão única (o espelho é do original)
    for (const c of schema.columns || []) if (c.type === 'relation' && c.twoWay && !pages.some(x => ids.get(x.p.id) === c.targetDb)) { c.twoWay = false; delete c.pairedCol; }
    await api.savePage(api.newPage({ id: ids.get(p.id), kind: p.kind, title: top ? (p.title || 'Sem título') + ' (cópia)' : p.title, icon: p.icon,
      parent_id: top ? p.parent_id : ids.get(p.parent_id), content, schema, favorite: false, sort: top ? p.sort + 0.0001 : p.sort }));
    for (const r of rows) { const nr = api.newRow(ids.get(p.id), remap(r.props)); nr.id = ids.get(r.id); nr.content = reid(remap(r.content)); nr.sort = r.sort; await api.saveRow(nr); }
  }
  toast('Página duplicada');
  navigate(ids.get(id));
}
async function deletePage(id) {
  const p = S.byId.get(id); if (!p) return;
  const n = S.pages.filter(x => isDesc(x.id, id)).length;
  const extra = n ? `\nIsso também apaga ${n} subpágina${n > 1 ? 's' : ''}.` : '';
  const kindTxt = p.kind === 'database' ? ' e todas as linhas do banco' : '';
  const ok = await confirmDialog(`Excluir “${p.title || 'Sem título'}”${kindTxt}? Vai para a lixeira e pode ser restaurada em até 30 dias.${extra}`, { okLabel: 'Excluir', title: 'Excluir página' });
  if (!ok) return;
  await api.deletePage(id);
  toast('Página movida para a lixeira');
}

// ---------------------------------------------------------------- lixeira
async function openTrash() {
  const list = el('div', { class: 'trash-list' });
  const empty = el('button', { class: 'btn', on: { click: async () => {
    if (!(await confirmDialog('Apagar de vez tudo o que está na lixeira? Não dá para desfazer.', { okLabel: 'Esvaziar', title: 'Esvaziar lixeira' }))) return;
    await api.purgeTrash(); paint();
  } } }, 'Esvaziar lixeira');
  const path = await api.dataPath();
  const backups = api.isNative ? el('p', { class: 'trash-note' }, 'Backup automático diário em ' + path.replace(/[^\\/]+$/, 'backups')) : null;
  const m = modal(el('div', { class: 'trash' },
    el('div', { class: 'confirm-title' }, 'Lixeira'),
    el('p', { class: 'trash-note' }, 'O que você exclui fica aqui por 30 dias.'),
    list, backups,
    el('div', { class: 'confirm-btns' }, empty, el('button', { class: 'btn btn-primary', on: { click: () => m.close() } }, 'Fechar'))), { width: 520 });
  async function paint() {
    const items = await api.listTrash();
    empty.hidden = !items.length;
    list.replaceChildren(...(items.length ? items.map(t => el('div', { class: 'trash-item' },
      el('span', { class: 'trash-ic' }, t.icon || icon(t.kind === 'row' ? 'table' : 'doc', 17)),
      el('span', { class: 'trash-txt' },
        el('b', {}, t.title || 'Sem título'),
        el('small', {}, [new Date(t.deleted).toLocaleDateString('pt-BR'), t.info].filter(Boolean).join(' · '))),
      el('button', { class: 'btn', on: { click: () => restore(t) } }, 'Restaurar'),
      el('button', { class: 'icon-btn', title: 'Apagar de vez', on: { click: async () => {
        if (!(await confirmDialog(`Apagar “${t.title || 'Sem título'}” de vez? Não dá para desfazer.`, { okLabel: 'Apagar', title: 'Apagar de vez' }))) return;
        await api.purgeTrash(t.id); paint();
      } } }, icon('trash', 15)))) : [el('div', { class: 'trash-empty' }, 'A lixeira está vazia.')]));
  }
  async function restore(t) {
    try {
      const rows = await api.restoreTrash(t.id);
      const db = await getDb();
      if (db) { db.dropCache(); for (const r of rows) await db.relink(r.db_id, r.id); }
      await loadPages(); renderTree();
      if (S.cur && S.byId.has(S.cur)) await show(S.cur);
      else if (S.byId.has(t.id)) navigate(t.id);
      toast('Restaurado');
    } catch (e) { toast(String(e.message || e)); }
    paint();
  }
  paint();
}

// ---------------------------------------------------------------- criar páginas
async function createPage(kind, parentId = null) {
  const fields = { kind, parent_id: parentId };
  if (kind === 'database') Object.assign(fields, { title: '', schema: { columns: [{ id: 'title', name: 'Nome', type: 'title' }], views: [{ id: api.uid(), name: 'Tabela', type: 'table' }] } });
  else if (kind === 'dashboard') Object.assign(fields, { title: '', content: { widgets: [] } });
  else if (kind === 'canvas') Object.assign(fields, { title: '', content: { nodes: [], edges: [] } });
  else if (kind === 'agenda') Object.assign(fields, { kind: 'database', title: 'Agenda', icon: '📅', schema: agendaSchema(api.uid) });
  else if (kind === 'folder') fields.title = 'Nova pasta';
  else fields.title = '';
  const p = await api.savePage(api.newPage(fields));
  if (parentId) { S.expanded.add(parentId); persistExpanded(); }
  if (kind === 'folder') {
    // pasta: não abre página; entra direto no modo renomear na barra lateral
    S.expanded.add(p.id); persistExpanded();
    setTimeout(() => { const row = document.querySelector(`#tree .tr-row[data-id="${CSS.escape(p.id)}"]`); if (row) { row.scrollIntoView({ block: 'nearest' }); startRename(p, row); } }, 120);
    return p;
  }
  await navigate(p.id, { focusTitle: true });
  return p;
}

// ---------------------------------------------------------------- nota diária
const MESES_NOTA = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
/** Abre a nota do dia (cria se não existir) dentro da página "Notas". */
async function openToday() {
  const d = new Date();
  const title = `${d.getDate()} de ${MESES_NOTA[d.getMonth()]} de ${d.getFullYear()}`;
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const found = S.pages.find(p => p.kind === 'doc' && p.title === title);
  if (found) { navigate(found.id); return; }
  let notas = S.pages.find(p => p.kind === 'doc' && !p.parent_id && p.title === 'Notas');
  if (!notas) notas = await api.savePage(api.newPage({ kind: 'doc', title: 'Notas', icon: '🗒️', parent_id: null }));
  const B = (type, html = '', extra = {}) => ({ id: api.uid(), type, html, ...extra });
  const content = [B('h2', 'Hoje na agenda'), { id: api.uid(), type: 'agenda_day', day: iso }, B('h2', 'Tarefas'), B('todo', '', { checked: false }), B('todo', '', { checked: false }), B('todo', '', { checked: false }), B('h2', 'Anotações'), B('p')];
  const p = await api.savePage(api.newPage({ kind: 'doc', title, icon: '', parent_id: notas.id, content }));
  S.expanded.add(notas.id); persistExpanded();
  await navigate(p.id);
}

// ---------------------------------------------------------------- roteamento
let navOpts = null;
function navigate(pageId, opts = {}) {
  navOpts = opts;
  const h = '#/p/' + pageId;
  if (location.hash === h) return show(pageId, opts);
  location.hash = h; return Promise.resolve();
}
on('navigate', ({ pageId, rowId }) => { if (rowId && pageId === S.cur) openRowIn(rowId); else navigate(pageId, { rowId }); });
window.addEventListener('hashchange', () => { const m = location.hash.match(/^#\/p\/(.+)$/); const o = navOpts || {}; navOpts = null; show(m ? decodeURIComponent(m[1]) : null, o); });
async function openRowIn(rowId) { const m = await getDb(); if (m && m.openRow) m.openRow(rowId); else toast('Módulo de bancos de dados indisponível'); }

function teardown() { if (current) { try { current.destroy(); } catch (e) { console.error(e); } current = null; } }

async function show(id, opts = {}) {
  const my = ++showSeq;
  if (current && current.flush) { try { current.flush(); } catch (e) { console.error(e); } }
  if (id && queues.get(id)) await queues.get(id);
  if (my !== showSeq) return;
  let p = null;
  if (id) { try { p = await api.getPage(id); } catch (e) { console.error(e); } }
  if (my !== showSeq) return;
  teardown();
  if (dbMod && dbMod.closeRow) dbMod.closeRow();
  if (id && !p) { toast('Página não encontrada'); id = null; }
  if (!p && S.pages.length) { const f = kids(null)[0]; if (f && f.id !== id) { location.hash = '#/p/' + f.id; return; } }
  S.cur = p ? p.id : null;
  if (p) {
    api.setSetting('lastPage', p.id);
    let ch = false; for (const a of ancestors(p.id)) if (!S.expanded.has(a.id)) { S.expanded.add(a.id); ch = true; }
    if (ch) { persistExpanded(); renderTree(); }
  }
  updateActive(); renderTopbar(p);
  view.classList.remove('in'); view.replaceChildren(); view.scrollTop = 0;
  if (!p) { view.append(emptyState()); }
  else {
    const hd = await buildPage(p, opts);
    if (my !== showSeq) { try { hd && hd.destroy(); } catch (e) { console.error(e); } return; }
    current = hd;
  }
  void view.offsetWidth; view.classList.add('in');
  document.title = (p && p.title ? p.title + ' · ' : '') + 'StruturaNotes';
  if (opts.rowId) openRowIn(opts.rowId);
}

function emptyState() {
  return el('div', { class: 'empty-state' },
    el('img', { src: LOGO, alt: '' }),
    el('h2', {}, 'Bem-vindo ao StruturaNotes'),
    el('p', {}, 'Crie uma página, um banco de dados ou um dashboard para começar.'),
    el('div', { class: 'empty-btns' },
      el('button', { class: 'btn btn-primary', on: { click: () => createPage('doc') } }, icon('plus', 15), 'Nova página'),
      el('button', { class: 'btn', on: { click: () => createPage('database') } }, icon('table', 15), 'Novo banco de dados'),
      el('button', { class: 'btn', on: { click: () => createPage('dashboard') } }, icon('dashboard', 15), 'Novo dashboard')));
}

// ---------------------------------------------------------------- topbar
function renderTopbar(p) {
  const chain = p ? [...ancestors(p.id), p] : [];
  const crumbs = el('div', { class: 'crumbs' });
  chain.forEach((a, i) => {
    const last = i === chain.length - 1;
    if (i) crumbs.append(el('span', { class: 'crumb-sep' }, icon('chevron-right', 12)));
    crumbs.append(el(last ? 'span' : 'button', { class: 'crumb' + (last ? ' cur' : ''), ...(last ? {} : { on: { click: () => navigate(a.id) } }) }, pageIcon(a, 16), el('span', {}, a.title || 'Sem título')));
  });
  topbar.replaceChildren(
    el('button', { class: 'icon-btn', id: 'sbOpen', title: 'Mostrar barra lateral (Ctrl+\\)', on: { click: () => setCollapsed(false) } }, icon('sidebar', 17)),
    crumbs,
    el('span', { class: 'save-state', id: 'saveState', style: { opacity: '0' } }),
    p ? el('button', { class: 'icon-btn fav-btn' + (p.favorite ? ' on' : ''), title: p.favorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos', on: { click: () => toggleFav(p.id) } }, icon(p.favorite ? 'star-fill' : 'star', 17)) : null,
    p ? el('button', { class: 'icon-btn', title: 'Mais opções', on: { click: e => rowMenu(p, e.currentTarget, document.createElement('div')) } }, icon('more', 17)) : null);
}

// ---------------------------------------------------------------- página
async function buildPage(p, opts) {
  const wide = p.kind !== 'doc';
  const root = el('div', { class: p.kind === 'canvas' ? 'cv-page' : 'doc' + (wide ? ' wide' : '') });
  const iconHost = el('div', { class: 'doc-icon-host' });
  const title = el('div', { class: 'doc-title', contenteditable: 'plaintext-only', spellcheck: 'true', 'data-ph': 'Sem título', role: 'textbox', 'aria-label': 'Título da página' });
  title.textContent = p.title;
  const head = el('div', { class: 'doc-head' }, iconHost, title);
  const body = el('div', { class: p.kind === 'canvas' ? 'cv-host' : wide ? 'db-host' : 'ed-host' });
  // bancos e dashboards desenham o próprio título/emoji editáveis
  if (p.kind === 'database' || p.kind === 'dashboard') root.append(body); else root.append(head, body);
  view.append(root);

  const paintIcon = ic => {
    iconHost.replaceChildren(ic
      ? el('button', { class: 'doc-icon', title: 'Trocar ícone', on: { click: e => pickIcon(e.currentTarget) } }, ic)
      : el('button', { class: 'doc-add-icon', on: { click: e => pickIcon(e.currentTarget) } }, icon('smile', 16), 'Adicionar ícone'));
  };
  const pickIcon = anchor => emojiPicker(anchor, em => { paintIcon(em); setPageIcon(p.id, em); });
  paintIcon(p.icon); iconHost._paint = paintIcon;

  const saveTitle = debounce(() => { const v = title.textContent.replace(/\n/g, ' '); patchPage(p.id, pg => { pg.title = v; }); }, 350);
  title.addEventListener('input', () => { if (title.textContent === '\n') title.textContent = ''; saveTitle(); });
  title.addEventListener('focus', () => { if (title.textContent === 'Sem título') { const r = document.createRange(); r.selectNodeContents(title); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } });
  title.addEventListener('keydown', e => { if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.shiftKey)) { e.preventDefault(); ed ? ed.focus() : 0; } });
  title.addEventListener('blur', () => saveTitle.flush());

  let ed = null, handle = null, dead = false;
  const sc = () => topbar.classList.toggle('scrolled', view.scrollTop > 8);
  view.onscroll = sc; sc();

  if (p.kind === 'folder') {
    // pasta aberta: grade com o que tem dentro + botões para criar aqui
    const grid = el('div', { class: 'fold-grid' });
    const paint = () => {
      const ch = kids(p.id);
      grid.replaceChildren(...ch.map(c => el('button', { class: 'fold-card', on: { click: () => navigate(c.id) } },
        el('span', { class: 'fold-ic' }, pageIcon(c, 28)),
        el('span', { class: 'fold-t' }, c.title || (c.kind === 'folder' ? 'Nova pasta' : 'Sem título')),
        el('span', { class: 'fold-k' }, { doc: 'Página', database: 'Planilha', dashboard: 'Dashboard', canvas: 'Canvas', folder: 'Pasta' }[c.kind] || ''))));
      if (!ch.length) grid.append(el('div', { class: 'fold-empty' }, 'Pasta vazia. Crie algo aqui ou arraste páginas para ela na barra lateral.'));
    };
    paint();
    const off = on('page:saved', () => { if (!dead) setTimeout(paint, 30); });
    const offD = on('page:deleted', () => { if (!dead) setTimeout(paint, 30); });
    body.append(el('div', { class: 'fold-new' }, ...NEW_KINDS.map(([k, l, ic]) => el('button', { class: 'btn', on: { click: () => createPage(k, p.id) } }, icon(ic, 15), l))), grid);
    const prevDestroy = () => { off(); offD(); };
    handle = { destroy: prevDestroy };
  } else if (p.kind === 'canvas') {
    try {
      const m = await getCanvas();
      handle = m.mountCanvas(body, p, { patch: fn => patchPage(p.id, fn), navigate: id => navigate(id), pages: () => S.pages, page: id => S.byId.get(id) });
    } catch (e) { console.error(e); body.append(el('div', { class: 'notice' }, 'Não foi possível abrir este canvas: ' + e.message)); }
  } else if (p.kind === 'doc') {
    const onChange = blocks => { patchPage(p.id, pg => { pg.content = blocks; }); };
    ed = createEditor(body, p.content, onChange, { pageId: p.id });
  } else {
    const m = await getDb();
    const fn = m && (p.kind === 'database' ? m.mountDatabase : m.mountDashboard);
    if (!fn) body.append(el('div', { class: 'notice' }, el('b', {}, p.kind === 'database' ? 'Banco de dados indisponível. ' : 'Dashboard indisponível. '), 'O módulo de bancos de dados ainda não foi instalado nesta versão do aplicativo.'));
    else { try { handle = fn(body, structuredClone(p)); /* cópia: o módulo edita o próprio objeto */ } catch (e) { console.error(e); body.append(el('div', { class: 'notice' }, 'Não foi possível abrir esta página: ' + e.message)); } }
  }
  if (opts.focusTitle) {
    // bancos e dashboards: o título é o textarea do próprio módulo, que monta depois
    let tries = 0;
    const focusIt = () => {
      if (dead) return;
      const t = (p.kind === 'database' || p.kind === 'dashboard') ? body.querySelector('textarea.sdb-title') : title;
      if (t) t.focus(); else if (tries++ < 30) setTimeout(focusIt, 50);
    };
    setTimeout(focusIt, 80);
  }
  return { flush() { saveTitle.flush(); ed && ed.flush && ed.flush(); handle && handle.flush && handle.flush(); }, destroy() { dead = true; saveTitle.flush(); ed && ed.destroy(); handle && handle.destroy && handle.destroy(); view.onscroll = null; } };
}

// ---------------------------------------------------------------- paleta de comandos / busca
function openPalette() {
  if (document.querySelector('.cmdk')) return;
  const input = el('input', { placeholder: 'Buscar páginas e linhas, ou digite um comando…', spellcheck: 'false', autocomplete: 'off' });
  const list = el('div', { class: 'cmdk-list' });
  const body = el('div', { class: 'cmdk' },
    el('div', { class: 'cmdk-in' }, icon('search', 19), input),
    list,
    el('div', { class: 'cmdk-foot' }, el('span', {}, '↑↓ navegar'), el('span', {}, '↵ abrir'), el('span', {}, 'Esc fechar')));
  const m = modal(body, { width: 640 });
  let items = [], idx = 0, seq = 0;
  const go = it => { m.close(); setTimeout(() => it.run(), 60); };
  const actions = [
    { label: 'Nova página', ic: 'doc-new', run: () => createPage('doc') },
    { label: 'Novo banco de dados', ic: 'table', run: () => createPage('database') },
    { label: 'Novo dashboard', ic: 'dashboard', run: () => createPage('dashboard') },
    { label: 'Novo canvas', ic: 'canvas', run: () => createPage('canvas') },
    { label: 'Nova agenda', ic: 'calendar', run: () => createPage('agenda') },
    { label: 'Abrir a nota de hoje', ic: 'calendar', run: openToday },
    { label: 'Alternar tema claro/escuro', ic: 'moon', run: toggleTheme },
    { label: 'Mostrar ou ocultar a barra lateral', ic: 'sidebar', run: () => setCollapsed(!S.collapsed) },
  ];
  const pageItem = p => ({ label: p.title || 'Sem título', sub: ancestors(p.id).map(a => a.title || 'Sem título').join(' › '), ic: pageIcon(p, 18), run: () => navigate(p.id) });
  const rowItem = r => { let pr = {}; try { pr = typeof r.props === 'string' ? JSON.parse(r.props) : r.props || {}; } catch { /* */ } return { label: pr.title || 'Sem título', sub: r.db_title || 'Banco', ic: pageIcon({ icon: r.db_icon, kind: 'database' }, 18), run: () => emit('navigate', { pageId: r.db_id, rowId: r.id }) }; };
  function paint(groups) {
    list.replaceChildren(); items = []; idx = 0;
    for (const [h, arr] of groups) {
      if (!arr.length) continue;
      list.append(el('div', { class: 'cmdk-h' }, h));
      for (const it of arr) {
        const i = items.length; items.push(it);
        const row = el('button', { class: 'cmdk-item' + (i === 0 ? ' hot' : ''), type: 'button', on: { click: () => go(it), mousemove: () => hot(i) } },
          el('span', { class: 'ci' }, it.ic instanceof Node ? it.ic : icon(it.ic, 17)), el('span', { class: 'ct' }, it.label), it.sub ? el('span', { class: 'cs' }, it.sub) : null);
        list.append(row);
      }
    }
    if (!items.length) list.append(el('div', { class: 'cmdk-empty' }, 'Nada encontrado'));
  }
  function hot(i) { if (i === idx) return; idx = i; [...list.querySelectorAll('.cmdk-item')].forEach((r, j) => r.classList.toggle('hot', j === i)); list.querySelectorAll('.cmdk-item')[i]?.scrollIntoView({ block: 'nearest' }); }
  async function refresh() {
    const q = input.value.trim(), my = ++seq;
    if (!q) { paint([['Recentes', [...S.pages].sort((a, b) => b.updated - a.updated).slice(0, 7).map(pageItem)], ['Ações', actions]]); return; }
    const nq = norm(q);
    const local = S.pages.filter(p => norm(p.title || 'sem titulo').includes(nq)).slice(0, 12);
    const acts = actions.filter(a => norm(a.label).includes(nq));
    paint([['Páginas', local.map(pageItem)], ['Ações', acts]]);
    let res = []; try { res = await api.search(q); } catch { /* */ }
    if (my !== seq) return;
    const have = new Set(local.map(p => p.id));
    const pg = res.filter(r => r.type === 'page' && !have.has(r.id) && S.byId.get(r.id)).map(r => pageItem(S.byId.get(r.id)));
    const rows = res.filter(r => r.type === 'row').map(rowItem);
    paint([['Páginas', [...local.map(pageItem), ...pg]], ['Linhas de bancos', rows], ['Ações', acts]]);
  }
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); hot((idx + 1) % Math.max(1, items.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); hot((idx - 1 + items.length) % Math.max(1, items.length)); }
    else if (e.key === 'Enter' && items[idx]) { e.preventDefault(); go(items[idx]); }
  });
  input.focus(); refresh(); setTimeout(() => input.focus(), 30);
}

// ---------------------------------------------------------------- atalhos globais
document.addEventListener('keydown', e => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  else if (mod && e.key === '\\') { e.preventDefault(); setCollapsed(!S.collapsed); }
  else if (mod && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); createPage('doc'); }
});
document.addEventListener('contextmenu', e => { if (!e.target.closest('.t, input, textarea, [contenteditable], .doc-title')) e.preventDefault(); });

// ---------------------------------------------------------------- eventos de dados
on('page:saved', p => {
  const old = S.byId.get(p.id);
  const idx = S.pages.findIndex(x => x.id === p.id);
  if (idx >= 0) S.pages[idx] = p; else S.pages.push(p);
  S.byId.set(p.id, p);
  const changed = !old || ['title', 'icon', 'parent_id', 'sort', 'favorite', 'kind'].some(k => (old[k] || '') !== (p[k] || ''));
  if (changed) {
    renderTree();
    if (S.cur && (S.cur === p.id || ancestors(S.cur).some(a => a.id === p.id))) {
      renderTopbar(S.byId.get(S.cur));
      const cp = S.byId.get(S.cur); document.title = (cp && cp.title ? cp.title + ' · ' : '') + 'StruturaNotes';
      if (S.cur === p.id) {
        syncOpenTitle(p.id, p.title);
        const ic = document.querySelector('.doc-icon-host'); if (ic && ic._paint && (old?.icon || '') !== (p.icon || '')) ic._paint(p.icon);
      }
    }
  }
});
on('page:deleted', async () => {
  await loadPages(); renderTree();
  if (S.cur && !S.byId.has(S.cur)) {
    const f = kids(null)[0];
    if (f) navigate(f.id); else { location.hash = ''; show(null); }
  }
});

// ---------------------------------------------------------------- primeira execução
const B = (type, html, extra = {}) => ({ id: api.uid(), type, html, ...extra });
function welcomeBlocks() {
  return [
    B('p', 'Este é o seu espaço de trabalho. Tudo fica salvo <b>localmente</b>, neste computador, e abre rápido.'),
    B('callout', 'Clique em qualquer lugar da página e comece a escrever. Digite <code>/</code> para ver todos os tipos de bloco.', { icon: '💡' }),
    B('h2', 'O que você pode fazer'),
    B('bullet', '<b>Páginas</b> com texto, títulos, listas, tarefas, citações, destaques, código e toggles.'),
    B('bullet', '<b>Subpáginas</b>: use o botão <code>+</code> ao passar o mouse sobre uma página, ou arraste páginas na barra lateral para reorganizar e aninhar.'),
    B('bullet', '<b>Bancos de dados</b> em tabela, kanban, lista e galeria, com propriedades, relações, fórmulas e rollups.'),
    B('bullet', '<b>Dashboards</b> para resumir seus dados em um só lugar.'),
    B('bullet', 'Tema <b>claro ou escuro</b> pelo botão de sol/lua na barra lateral.'),
    B('h2', 'Atalhos úteis'),
    B('bullet', '<code>Ctrl</code> + <code>K</code>  buscar páginas e linhas, e executar comandos'),
    B('bullet', '<code>/</code>  menu de blocos (Título, Lista, Tarefa, Banco de dados…)'),
    B('bullet', '<code>[[</code>  linkar outra página'),
    B('bullet', '<code>:</code> e o nome  sugere emojis, por exemplo <code>:foguete</code>'),
    B('bullet', '<code>Ctrl</code> + <code>B</code> / <code>I</code> / <code>U</code>  negrito, itálico e sublinhado; <code>Ctrl</code> + <code>E</code> código; <code>Ctrl</code> + <code>Shift</code> + <code>S</code> riscado'),
    B('bullet', 'Selecione um texto para formatar, mudar a cor, aplicar realce ou criar um link'),
    B('bullet', '<code>Ctrl</code> + <code>\\</code>  mostra ou oculta a barra lateral'),
    B('h2', 'Atalhos de escrita (markdown)'),
    B('p', 'Digite <code># </code> para Título 1, <code>## </code> para Título 2, <code>- </code> para lista, <code>1. </code> para lista numerada, <code>[] </code> para tarefa, <code>&gt; </code> para citação e <code>---</code> para um divisor.'),
    B('h2', 'Primeiros passos'),
    B('todo', 'Criar uma página com <b>Nova página</b>', { checked: false }),
    B('todo', 'Criar um banco de dados em <b>Novo banco de dados</b>', { checked: false }),
    B('todo', 'Trocar o ícone desta página clicando no emoji ao lado do título', { checked: true }),
    B('divider', ''),
    B('p', 'Quando quiser, exclua esta página pela barra lateral (menu <b>⋯</b>).'),
  ];
}
async function firstRun() {
  const welcomed = await api.getSetting('welcomed');
  if (S.pages.length === 0 && welcomed !== '1') {
    const p = await api.savePage(api.newPage({ kind: 'doc', title: 'Bem-vindo', icon: '👋', content: welcomeBlocks() }));
    await api.setSetting('welcomed', '1'); await loadPages(); return p.id;
  }
  if (welcomed !== '1') api.setSetting('welcomed', '1');
  return null;
}

// ---------------------------------------------------------------- init
(async function init() {
  buildSidebar();
  const theme = (await api.getSetting('theme')) || localStorage.getItem('sn-theme') || 'system';
  applyTheme(theme, false);
  setCollapsed((await api.getSetting('sidebar')) === 'collapsed', false);
  try { S.expanded = new Set(JSON.parse((await api.getSetting('expanded')) || '[]')); } catch { S.expanded = new Set(); }
  await loadPages();
  const first = await firstRun();
  renderTree(); renderTopbar(null);
  let id = null; const m = location.hash.match(/^#\/p\/(.+)$/);
  if (m && S.byId.has(decodeURIComponent(m[1]))) id = decodeURIComponent(m[1]);
  if (!id) { const last = await api.getSetting('lastPage'); if (last && S.byId.has(last)) id = last; }
  if (!id) id = first || (kids(null)[0] && kids(null)[0].id) || null;
  if (id) { if (location.hash !== '#/p/' + id) { navOpts = {}; location.hash = '#/p/' + id; } else await show(id); }
  else await show(null);
  setupUpdates();
  guardClose();
  watchExternal();
})();

// ---------------------------------------------------------------- mudanças de fora
// Outra ferramenta (ex.: uma IA com a skill StruturaNotes) gravou no arquivo:
// recarrega a barra lateral e a página aberta, sem atrapalhar quem está digitando.
function watchExternal() {
  let last = null, pending = false;
  const busy = () => { const a = document.activeElement; return a && view.contains(a) && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)); };
  const reload = async () => {
    if (busy() || document.querySelector('.ui-layer .pop:not(.out), .ui-layer .modal-back:not(.out), .ed-tb.show, .ed-sg, .sdb-pop, .sdb-peek, .cv-busy')) { pending = true; return; }
    pending = false;
    const y = view.scrollTop;
    const m = await getDb(); if (m && m.dropCache) m.dropCache();
    await loadPages(); renderTree();
    if (S.cur && S.byId.has(S.cur)) { await show(S.cur); view.scrollTop = y; }
    else if (S.cur) location.hash = '';
  };
  setInterval(async () => {
    let v; try { v = await api.dataVersion(); } catch { return; }
    if (v == null) return;
    if (last !== null && v !== last) await reload(); else if (pending) await reload();
    last = v;
  }, 2000);
}

// arquivo solto fora do canvas: sem isto a janela abriria o arquivo no lugar do app
for (const t of ['dragover', 'drop']) window.addEventListener(t, e => { if (!e.defaultPrevented && e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } });

// ---------------------------------------------------------------- fechar sem perder nada
// grava já tudo o que ainda está esperando o "parou de digitar"
async function flushAll() {
  const a = document.activeElement; if (a && a.blur) a.blur();   // confirma célula ou nome em edição
  try { current && current.flush && current.flush(); } catch (e) { console.error(e); }
  if (dbMod) { try { dbMod.closeRow(); dbMod.flushPages(); } catch (e) { console.error(e); } }
  emit('app:flush');
  await Promise.all([...queues.values()]);
  await api.idle();
}
window.__flush = () => flushAll();
function guardClose() {
  if (!api.isNative) return;
  const win = window.__TAURI__.window.getCurrentWindow();
  win.onCloseRequested(async e => {
    e.preventDefault();
    // nunca prende a janela: depois de 2 s fecha de qualquer jeito
    try { await Promise.race([flushAll(), new Promise(r => setTimeout(r, 2000))]); }
    catch (err) { console.error(err); }
    finally {
      // continua na bandeja para os lembretes (ou fecha, se a opção estiver desligada)
      try { await window.__TAURI__.core.invoke('close_app'); } catch { await win.destroy(); }
    }
  });
}

// ---------------------------------------------------------------- atualização automática
async function setupUpdates() {
  if (!api.isNative) return;
  const ver = await api.appVersion();
  const row = $('.sb-foot-row');
  const vbtn = el('button', { class: 'sb-ver', title: 'Verificar atualizações', on: { click: () => checkUpdates(true) } }, 'v' + ver);
  if (row) row.insertBefore(vbtn, row.lastChild);
  setTimeout(() => checkUpdates(false), 4000); // checa sozinho ao abrir, sem atrapalhar
}
async function checkUpdates(manual) {
  let u = null;
  try { u = await api.checkUpdate(); }
  catch (e) { if (manual) toast('Não foi possível verificar atualizações agora.'); return; }
  if (!u) { if (manual) toast('Você já está na versão mais recente.'); return; }
  if (document.querySelector('.upd-banner')) return;
  const go = el('button', { class: 'btn btn-primary' }, 'Atualizar agora');
  const banner = el('div', { class: 'upd-banner' },
    el('div', { class: 'upd-txt' }, el('b', {}, 'Nova versão ' + u.version), el('span', {}, 'Seus dados são mantidos. O app reinicia sozinho.')),
    el('button', { class: 'btn', on: { click: () => banner.remove() } }, 'Depois'), go);
  go.addEventListener('click', async () => {
    go.disabled = true; go.textContent = 'Baixando…';
    try { await flushAll(); await api.installUpdate(); } catch (e) { go.disabled = false; go.textContent = 'Tentar de novo'; toast('Falha ao atualizar: ' + e); }
  });
  document.body.append(banner);
}
