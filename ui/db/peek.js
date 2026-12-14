// Peek da linha: painel que desliza da direita com propriedades e o corpo (editor).
import { api, on, emit } from '../api.js';
import { createEditor } from '../editor.js';
import { confirmDialog, toast } from '../ui.js';
import { h, ic, clear, debounce, popOpen, popMenu, READONLY } from './util.js';
import { loadDeep, peekDb, saveRow, savePage, deleteRows, subscribe } from './store.js';
import { templatesOf, cloneBlocks, emptyBody } from './tasks.js';
import { renderValue, editCell, columnMenu, typeIcon, addPropertyMenu } from './props.js';

let cur = null;

async function findRow(rowId) {
  for (const id of [...(cur ? [cur.db.id] : [])]) { const d = peekDb(id); if (d && d.rows.has(rowId)) return { db: d, row: d.rows.get(rowId) }; }
  const r = await api.getRow(rowId);
  if (!r) return null;
  const db = await loadDeep(r.db_id);
  if (!db) return null;
  return { db, row: db.rows.get(rowId) || r };
}

export async function openRow(rowId, opts = {}) {
  const found = await findRow(rowId);
  if (!found) { console.warn('Linha não encontrada', rowId); return; }
  if (cur && cur.row.id === rowId) return;
  if (cur) { const prev = cur.row.id; cur.teardown(); cur.history.push(prev); cur.mount(found); return; }
  build(found, opts);
}
export function closeRow() { cur && cur.close(); }

function build(found, opts) {
  const back = h('div.sdb-peek-back');
  const panel = h('div.sdb-peek' + (opts.full ? '.full' : ''), { role: 'dialog', 'aria-label': 'Linha do banco' });
  const bar = h('div.sdb-peek-bar');
  const scroll = h('div.sdb-peek-scroll');
  panel.append(bar, scroll);
  document.body.append(back, panel);
  requestAnimationFrame(() => { back.classList.add('in'); panel.classList.add('in'); });

  const state = cur = { history: [], db: null, row: null, editor: null, unsub: null, saveTitle: null };

  const close = () => {
    if (state.closed) return; state.closed = true;
    state.teardown();
    back.classList.remove('in'); panel.classList.remove('in');
    setTimeout(() => { back.remove(); panel.remove(); }, 340);
    removeEventListener('keydown', onKey, true);
    if (cur === state) cur = null;
  };
  state.close = close;
  back.addEventListener('click', close);
  const onKey = e => {
    if (e.key !== 'Escape' || e.defaultPrevented || popOpen()) return;
    // não fecha se houver um modal por cima
    // não fecha se houver modal ou popover do ui.js por cima (menu "/", seletor de emoji...)
    if (document.querySelector('.ui-layer .modal-back:not(.out), .ui-layer .pop:not(.out), [aria-modal="true"], .ed-sg, .ed-tb.show')) return;
    if (document.querySelector('.sdb-inline-in')) return;
    e.preventDefault(); close();
  };
  addEventListener('keydown', onKey, true);

  state.teardown = () => {
    try { state.editor && state.editor.flush && state.editor.flush(); } catch { /* */ }
    state.saveTitle && state.saveTitle.flush();
    state.flushBody && state.flushBody(); state.flushBody = null;
    state.unsub && state.unsub(); state.unsub = null;
    state.offTpl && state.offTpl(); state.offTpl = null;
    try { state.editor && state.editor.destroy && state.editor.destroy(); } catch (e) { console.error(e); }
    state.editor = null;
  };

  state.mount = ({ db, row }) => {
    state.db = db; state.row = row;
    renderBar();
    clear(scroll);
    const title = h('textarea.sdb-peek-title', { rows: 1, placeholder: 'Sem título', spellcheck: 'true' });
    title.value = row.props.title || '';
    const fit = () => { title.style.height = 'auto'; title.style.height = title.scrollHeight + 'px'; };
    let tDirty = false;
    state.saveTitle = debounce(() => { if (!tDirty) return; tDirty = false; saveRow(db, row); }, 350);
    title.addEventListener('input', () => { row.props.title = title.value.replace(/\n/g, ' '); tDirty = true; fit(); state.saveTitle(); });
    title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); state.editor && state.editor.focus && state.editor.focus(); } });
    const propsBox = h('div.sdb-peek-props');
    const edBox = h('div.sdb-peek-editor');
    scroll.append(h('div.sdb-peek-inner', null, h('div.sdb-peek-db', null, h('span', { text: db.page.icon || '' }), h('span', { text: db.title })), title, propsBox,
      h('button.sdb-peek-addprop', { type: 'button', on: { click: e => addPropertyMenu(db, e.currentTarget, () => renderProps()) } }, ic('plus', 14), 'Adicionar propriedade'),
      h('div.sdb-peek-sep'), edBox));
    requestAnimationFrame(fit);

    function renderProps() {
      clear(propsBox);
      for (const c of db.cols) {
        if (c.type === 'title') continue;
        const val = h('div.sdb-peek-val.t-' + c.type + (READONLY.has(c.type) ? '.ro' : ''), { tabindex: '0' }, renderValue(db, row, c));
        if (!val.textContent.trim() && !val.querySelector('.sdb-check')) val.append(h('span.sdb-peek-empty', { text: READONLY.has(c.type) ? '' : 'Vazio' }));
        const open = () => { val.classList.add('editing'); editCell(db, row, c, val, { onDone: () => val.classList.remove('editing'), selectAll: false }); };
        val.addEventListener('click', e => { if (e.target.closest('a,.sdb-rel,.sdb-check')) return; open(); });
        val.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); open(); } });
        const label = h('button.sdb-peek-label', { type: 'button', title: c.name, on: { click: e => columnMenu(db, c, e.currentTarget, {}) } }, typeIcon(c.type, 14), h('span', { text: c.name }));
        propsBox.append(h('div.sdb-peek-prop', null, label, val));
      }
    }
    renderProps();
    state.unsub = subscribe(() => {
      const fresh = db.rows.get(row.id);
      if (!fresh) { close(); return; }
      if (fresh !== row) { state.row = row = fresh; }
      if (document.activeElement !== title && (row.props.title || '') !== title.value) { title.value = row.props.title || ''; fit(); }
      renderProps();
    });

    // corpo
    let pending = null;
    const saveBody = debounce(() => { if (!pending) return; row.content = pending; pending = null; saveRow(db, row); }, 250);
    state.flushBody = () => saveBody.flush();
    const mountBody = () => {
      try {
        state.editor = createEditor(edBox, Array.isArray(row.content) ? row.content : [], blocks => { pending = blocks; saveBody(); }, { placeholder: 'Escreva algo, ou digite / para comandos…' });
      } catch (e) {
        console.error('createEditor falhou', e);
        edBox.append(h('p.sdb-hint', { text: 'Editor indisponível.' }));
      }
    };
    mountBody();
    // um modelo preencheu o corpo agora (ex.: marcou Serviço = Reels): redesenha o editor
    state.offTpl = on('row:template', id => {
      if (id !== row.id) return;
      saveBody.cancel(); pending = null;
      try { state.editor && state.editor.destroy && state.editor.destroy(); } catch (e) { console.error(e); }
      clear(edBox); mountBody();
    });
  };

  function renderBar() {
    clear(bar);
    const { db, row } = state;
    if (state.history.length) bar.append(h('button.sdb-icon-btn', { type: 'button', title: 'Voltar', on: { click: async () => {
      const id = state.history.pop(); const f = await findRow(id); if (!f) return; state.teardown(); state.mount(f);
    } } }, h('span.sdb-rot180', null, ic('chevron-right', 16))));
    bar.append(
      h('button.sdb-icon-btn', { type: 'button', title: panel.classList.contains('full') ? 'Recolher' : 'Expandir para tela cheia', on: { click: () => { panel.classList.toggle('full'); renderBar(); } } }, ic(panel.classList.contains('full') ? 'chevron-right' : 'arrow-up-right', 16)),
      h('span.sdb-peek-crumb', null, h('span', { text: db.page.icon || '' }), h('span', { text: db.title })),
      h('span.sdb-flex'),
      h('button.sdb-icon-btn', { type: 'button', title: 'Mais', on: { click: e => popMenu(e.currentTarget, [
        { label: 'Abrir no banco', icon: 'table', onClick: () => { emit('navigate', { pageId: db.id, rowId: row.id }); } },
        { label: 'Salvar como modelo', icon: 'todo', onClick: () => {
          state.flushBody && state.flushBody();
          if (emptyBody(row.content)) { toast('Escreva o checklist no corpo antes de salvar o modelo'); return; }
          const name = row.props.title || 'Modelo';
          db.schema.templates = [...templatesOf(db).filter(t => t.name !== name), { id: api.uid(), name, content: cloneBlocks(row.content, api.uid) }];
          savePage(db); toast(`Modelo “${name}” salvo. Ele aparece no botão Novo.`);
        } },
        { label: 'Copiar ID da linha', icon: 'link', onClick: () => navigator.clipboard && navigator.clipboard.writeText(row.id) },
        'sep',
        { label: 'Excluir linha', icon: 'trash', danger: true, onClick: async () => { if (await confirmDialog('Excluir esta linha? Ela vai para a lixeira.')) { close(); deleteRows(db, [row.id]); } } },
      ], { placement: 'bottom-end' }) } }, ic('more', 16)),
      h('button.sdb-icon-btn', { type: 'button', title: 'Fechar (Esc)', on: { click: close } }, ic('close', 16)));
  }

  state.mount(found);
}
