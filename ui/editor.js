// StruturaNotes - editor de blocos (JS puro). createEditor(container, blocks, onChange, opts?) -> { destroy, focus }
// opts: { pageId }  (pai das subpáginas / bancos criados com "/")

import { api, on, emit } from './api.js';
import { el, icon, popover, menu, toast, emojiPicker, colorPicker, searchEmojis, COLORS, startDrag, debounce, pageIcon } from './ui.js';

const TEXT_TYPES = new Set(['p', 'h1', 'h2', 'h3', 'todo', 'bullet', 'number', 'quote', 'callout', 'toggle', 'code']);
const LISTY = new Set(['bullet', 'number', 'todo']);
const COLOR_NAMES = COLORS.map(c => c[0]);
const PLACEHOLDER = { p: 'Digite “/” para ver os comandos', h1: 'Título 1', h2: 'Título 2', h3: 'Título 3', bullet: 'Item da lista', number: 'Item da lista', todo: 'Tarefa', quote: 'Citação', callout: 'Escreva algo importante', toggle: 'Toggle', code: 'Código' };

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = s => esc(s).replace(/"/g, '&quot;');
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const safeHref = h => /^(https?:|mailto:|tel:|\/|#)/i.test((h || '').trim());

// ------------------------------------------------------------------ sanitização
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'tr', 'blockquote', 'pre', 'ul', 'ol', 'table', 'section', 'article']);
export function sanitizeHTML(html, lineMode = false) {
  const body = new DOMParser().parseFromString(String(html || ''), 'text/html').body;
  const walk = node => {
    let out = '';
    for (const c of node.childNodes) {
      if (c.nodeType === 3) { out += esc(c.nodeValue.replace(/ /g, ' ').replace(/​/g, '')); continue; }
      if (c.nodeType !== 1) continue;
      const t = c.tagName.toLowerCase();
      if (t === 'script' || t === 'style' || t === 'template') continue;
      if (t === 'br') { out += lineMode ? '\u0001' : ''; continue; }
      let inner = walk(c);
      if (lineMode && BLOCK_TAGS.has(t)) inner += '\u0001';
      if (!inner) continue;
      switch (t) {
        case 'b': case 'strong': out += `<b>${inner}</b>`; break;
        case 'i': case 'em': out += `<i>${inner}</i>`; break;
        case 'u': case 'ins': out += `<u>${inner}</u>`; break;
        case 's': case 'strike': case 'del': out += `<s>${inner}</s>`; break;
        case 'code': case 'kbd': case 'samp': out += `<code>${inner}</code>`; break;
        case 'a': {
          const pid = c.getAttribute('data-page'), href = c.getAttribute('href');
          if (pid) out += `<a data-page="${escAttr(pid)}">${inner}</a>`;
          else if (href && safeHref(href)) out += `<a href="${escAttr(href.trim())}">${inner}</a>`;
          else out += inner;
          break;
        }
        case 'span': {
          const fg = c.getAttribute('data-c'), bg = c.getAttribute('data-bg');
          const at = (COLOR_NAMES.includes(fg) ? ` data-c="${fg}"` : '') + (COLOR_NAMES.includes(bg) ? ` data-bg="${bg}"` : '');
          out += at ? `<span${at}>${inner}</span>` : inner;
          break;
        }
        default: out += inner;
      }
    }
    return out;
  };
  return walk(body);
}
const htmlToLines = html => {
  const raw = sanitizeHTML(html, true).split('\u0001').map(l => l.trim() ? sanitizeHTML(l) : '');
  while (raw.length && !raw[raw.length - 1]) raw.pop();
  while (raw.length && !raw[0]) raw.shift();
  return raw;
};

// ------------------------------------------------------------------ seleção / cursor
const getSel = () => window.getSelection();
const caretRange = () => { const s = getSel(); return s && s.rangeCount ? s.getRangeAt(0) : null; };
const inEl = (t, node) => !!node && t.contains(node.nodeType === 3 ? node.parentNode : node);
function textBeforeCaret(t) {
  const r = caretRange(); if (!r || !r.collapsed || !inEl(t, r.startContainer)) return null;
  const pre = document.createRange(); pre.selectNodeContents(t); pre.setEnd(r.startContainer, r.startOffset); return pre.toString();
}
const atStart = t => textBeforeCaret(t) === '';
function atEnd(t) {
  const r = caretRange(); if (!r || !r.collapsed || !inEl(t, r.startContainer)) return false;
  const post = document.createRange(); post.selectNodeContents(t); post.setStart(r.startContainer, r.startOffset); return post.toString() === '';
}
function placeCaret(t, where = 'end') {
  t.focus({ preventScroll: false });
  const r = document.createRange();
  if (typeof where === 'number') {
    const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT); let n, left = where, done = false;
    while ((n = w.nextNode())) {
      if (n.parentElement.closest('a[data-page]')) { left -= n.length; continue; }
      if (left <= n.length) { r.setStart(n, left); done = true; break; } left -= n.length;
    }
    if (!done) { r.selectNodeContents(t); r.collapse(false); } else r.collapse(true);
  } else { r.selectNodeContents(t); r.collapse(where === 'start'); }
  const s = getSel(); s.removeAllRanges(); s.addRange(r);
}
function splitAtCaret(t) {
  const r = caretRange();
  const post = document.createRange(); post.selectNodeContents(t); post.setStart(r.endContainer, r.endOffset);
  const tmp = el('div'); tmp.append(post.extractContents());
  return sanitizeHTML(tmp.innerHTML);
}
function stripLeading(t, n) {
  const w = document.createTreeWalker(t, NodeFilter.SHOW_TEXT); let node, left = n;
  const r = document.createRange(); r.setStart(t, 0);
  while ((node = w.nextNode())) { if (left <= node.length) { r.setEnd(node, left); r.deleteContents(); return; } left -= node.length; }
  r.selectNodeContents(t); r.deleteContents();
}
const insertText = s => document.execCommand('insertText', false, s);
function deleteBackward(n) {
  const s = getSel(); for (let i = 0; i < n; i++) s.modify('extend', 'backward', 'character');
  document.execCommand('delete');
}

// ------------------------------------------------------------------ blocos
const newBlock = (type, extra = {}) => {
  const b = { id: api.uid(), type, html: '', ...extra };
  if (type === 'toggle') { b.children ||= []; b.open ??= true; }
  if (type === 'callout') b.icon ??= '💡';
  if (type === 'todo') b.checked ??= false;
  return b;
};
const MD = [
  [/^(#{1,3})[\s ]$/, m => ['h' + m[1].length]],
  [/^[-*+][\s ]$/, () => ['bullet']],
  [/^\d+[.)][\s ]$/, () => ['number']],
  [/^\[[\s ]?\][\s ]$/, () => ['todo']],
  [/^\[[xX]\][\s ]$/, () => ['todo', { checked: true }]],
  [/^>[\s ]$/, () => ['quote']],
  [/^"[\s ]$/, () => ['toggle']],
];
const mdPrefix = text => { for (const [re, f] of MD) { const m = text.match(re); if (m) return { len: m[0].length, res: f(m) }; } return null; };

const EMPTY_FRIENDLY = 'O módulo de bancos de dados ainda não está disponível.';
let dbModule = null;
async function loadDb() {
  if (dbModule) return dbModule;
  try { dbModule = await import('./db/database.js'); return dbModule; } catch (e) { console.warn('db/database.js indisponível', e); return null; }
}

// ================================================================== editor
export function createEditor(container, blocks, onChange, opts = {}) {
  blocks = Array.isArray(blocks) ? blocks : [];
  if (!blocks.length) blocks.push(newBlock('p'));
  const root = el('div', { class: 'ed' });
  const list = el('div', { class: 'ed-list' });
  const tail = el('div', { class: 'ed-tail' });
  root.append(list, tail);
  container.append(root);

  let dirty = false, destroyed = false;
  const fire = debounce(() => { if (!dirty) return; dirty = false; onChange && onChange(blocks); }, 400);
  const markDirty = () => { dirty = true; fire(); refreshSolo(); };

  const pages = new Map();                      // cache para links/títulos
  const dbHandles = new Map();                  // id do bloco -> { destroy }
  const refreshPages = async () => { try { (await api.listPages()).forEach(p => pages.set(p.id, p)); for (const id of [...pages.keys()]) {/* mantém */} decorateAll(); } catch { /* */ } };

  // ---------- localizar blocos
  function loc(id, arr = blocks, parent = null) {
    for (let i = 0; i < arr.length; i++) {
      if (arr[i].id === id) return { arr, idx: i, b: arr[i], parent };
      if (arr[i].children) { const r = loc(id, arr[i].children, arr[i]); if (r) return r; }
    }
    return null;
  }
  const blkEl = id => root.querySelector(`.blk[data-id="${CSS.escape(id)}"]`);
  const blkOf = node => node && node.closest && node.closest('.blk');
  const tOf = blk => blk && blk.querySelector(':scope > .blk-row .t');
  const listElOf = blk => blk.parentElement;     // .ed-list ou .blk-children
  const allBlks = () => [...root.querySelectorAll('.blk')];

  function refreshSolo() {
    const only = blocks.length === 1 && blocks[0].type === 'p' && !blocks[0].html;
    root.classList.toggle('solo', only);
  }

  // ---------- decoração de links de página
  function decorate(scope) {
    scope.querySelectorAll('a[data-page]').forEach(a => {
      const p = pages.get(a.getAttribute('data-page'));
      a.setAttribute('contenteditable', 'false'); a.classList.add('pg-link');
      if (p) { a.textContent = p.title || 'Sem título'; a.dataset.icon = p.icon || (p.kind === 'database' ? '▦' : p.kind === 'dashboard' ? '◫' : p.kind === 'canvas' ? '◰' : '📄'); a.classList.remove('gone'); }
      else if (pages.size) a.classList.add('gone');
    });
  }
  const decorateAll = () => { decorate(root); root.querySelectorAll('.pl').forEach(n => n._refresh && n._refresh()); };

  // ---------- construir DOM de um bloco
  function buildBlock(b) {
    const blk = el('div', { class: 'blk', dataset: { id: b.id, type: b.type } });
    const row = el('div', { class: 'blk-row' });
    const gutter = el('div', { class: 'blk-gutter' },
      el('button', { class: 'hbtn add', type: 'button', tabindex: '-1', title: 'Adicionar bloco abaixo', 'data-act': 'add' }, icon('plus', 15)),
      el('button', { class: 'hbtn drag', type: 'button', tabindex: '-1', title: 'Arraste para mover, clique para opções', 'data-act': 'drag' }, icon('drag', 15)));
    const main = el('div', { class: 'blk-main' });
    row.append(gutter, main);
    blk.append(row);
    applyBlockStyle(blk, b);
    if (b.type === 'todo' && b.checked) blk.classList.add('done');
    const type = b.type;
    if (TEXT_TYPES.has(type)) {
      if (type === 'bullet') main.append(el('span', { class: 'mk mk-bullet' }));
      else if (type === 'number') main.append(el('span', { class: 'mk mk-number' }, '1.'));
      else if (type === 'todo') main.append(el('button', { class: 'chk' + (b.checked ? ' on' : ''), type: 'button', tabindex: '-1', role: 'checkbox', 'aria-checked': String(!!b.checked), 'data-act': 'chk' }, icon('check', 12)));
      else if (type === 'callout') main.append(el('button', { class: 'co-ic', type: 'button', tabindex: '-1', title: 'Trocar ícone', 'data-act': 'coicon' }, b.icon || '💡'));
      else if (type === 'toggle') main.append(el('button', { class: 'tg' + (b.open ? ' open' : ''), type: 'button', tabindex: '-1', title: 'Expandir ou recolher', 'data-act': 'toggle' }, icon('chevron-right', 14)));
      const t = el('div', { class: 't', contenteditable: type === 'code' ? 'plaintext-only' : 'true', spellcheck: 'true', 'data-ph': PLACEHOLDER[type] || '' });
      if (type === 'code') { t.innerHTML = b.html || ''; t.setAttribute('spellcheck', 'false'); }
      else { t.innerHTML = sanitizeHTML(b.html || ''); decorate(t); }
      main.append(t);
      if (type === 'toggle') {
        const ch = el('div', { class: 'blk-children' });
        if (!b.open) ch.hidden = true;
        blk.append(ch);
        (b.children || []).forEach(c => ch.append(buildBlock(c)));
      }
    } else if (type === 'divider') {
      main.append(el('hr', { class: 'dv' }));
    } else if (type === 'page_link') {
      main.append(buildPageLink(b));
    } else if (type === 'database_view') {
      main.append(buildDbView(b));
    } else if (type === 'agenda_day') {
      main.append(buildAgendaDay(b));
    } else { main.append(el('div', { class: 'blk-unknown' }, `Bloco "${type}" não suportado`)); }
    return blk;
  }

  function applyBlockStyle(blk, b) {
    blk.style.setProperty('--ind', String(b.indent || 0));
    if (b.color && COLOR_NAMES.includes(b.color)) { blk.style.setProperty('--bc', `var(--c-${b.color})`); blk.dataset.color = b.color; } else { blk.style.removeProperty('--bc'); delete blk.dataset.color; }
    if (b.bg && COLOR_NAMES.includes(b.bg)) { blk.style.setProperty('--bb', `var(--c-${b.bg}-bg)`); blk.dataset.bg = b.bg; } else { blk.style.removeProperty('--bb'); delete blk.dataset.bg; }
  }

  function buildPageLink(b) {
    const ic = el('span', { class: 'pl-ic' }), tt = el('span', { class: 'pl-t' });
    const card = el('button', { class: 'pl', type: 'button', on: { click: () => b.pageId && emit('navigate', { pageId: b.pageId }) } }, ic, tt, el('span', { class: 'pl-go' }, icon('arrow-up-right', 14)));
    const paint = async () => {
      let p = pages.get(b.pageId);
      if (!p && b.pageId) { try { p = await api.getPage(b.pageId); if (p) pages.set(p.id, p); } catch { /* */ } }
      ic.replaceChildren(p ? pageIcon(p, 18) : icon('doc', 18));
      tt.textContent = p ? (p.title || 'Sem título') : 'Página não encontrada';
      card.classList.toggle('gone', !p);
    };
    card._refresh = paint; paint();
    return card;
  }

  function buildAgendaDay(b) {
    const wrap = el('div', { class: 'dbv agday' });
    wrap.append(el('div', { class: 'agday-h' }, icon('calendar', 15), el('span', {}, 'Agenda do dia')));
    const body = el('div', { class: 'dbv-body' }); wrap.append(body);
    (async () => {
      const m = await loadDb(); if (destroyed) return;
      if (!m || !m.mountDayList) { body.append(el('div', { class: 'ed-note' }, EMPTY_FRIENDLY)); return; }
      try { dbHandles.set(b.id, m.mountDayList(body, { day: b.day })); } catch (e) { console.error(e); }
    })();
    return wrap;
  }
  function buildDbView(b) {
    const wrap = el('div', { class: 'dbv' });
    const body = el('div', { class: 'dbv-body' });
    const head = el('div', { class: 'dbv-head' });
    wrap.append(head, body);
    (async () => {
      let page = null; try { page = b.dbId && await api.getPage(b.dbId); } catch { /* */ }
      if (destroyed) return;
      if (!page || page.kind !== 'database') {
        head.append(el('span', { class: 'dbv-title gone' }, 'Banco de dados não encontrado'),
          el('button', { class: 'btn btn-sm', on: { click: () => pickDatabase(wrap, p => { b.dbId = p.id; b.viewId = p.schema?.views?.[0]?.id; rebuild(b.id); markDirty(); }) } }, 'Escolher outro'));
        return;
      }
      pages.set(page.id, page);
      head.append(
        el('button', { class: 'dbv-title', type: 'button', title: 'Abrir banco em página inteira', on: { click: () => emit('navigate', { pageId: page.id }) } }, pageIcon(page, 16), el('span', {}, page.title || 'Sem título')),
        el('button', { class: 'icon-btn', title: 'Abrir página do banco', on: { click: () => emit('navigate', { pageId: page.id }) } }, icon('arrow-up-right', 14)));
      const m = await loadDb();
      if (destroyed) return;
      if (!m || !m.mountDatabase) { body.append(el('div', { class: 'ed-note' }, EMPTY_FRIENDLY)); return; }
      try {
        const h = m.mountDatabase(body, page, { inline: true, viewId: b.viewId });
        dbHandles.set(b.id, h);
        head.hidden = true; // o banco embutido já mostra título e "Abrir"
      } catch (e) { console.error(e); body.append(el('div', { class: 'ed-note' }, 'Não foi possível exibir este banco de dados.')); }
    })();
    return wrap;
  }
  const killHandle = id => { const h = dbHandles.get(id); if (h && h.destroy) { try { h.destroy(); } catch { /* */ } } dbHandles.delete(id); };

  // ---------- render inicial
  function renderAll() { list.replaceChildren(); blocks.forEach(b => list.append(buildBlock(b))); renumber(); refreshSolo(); }

  function renumber() {
    const lists = [list, ...root.querySelectorAll('.blk-children')];
    for (const lst of lists) {
      let counts = [];
      for (const blk of lst.children) {
        if (!blk.classList.contains('blk')) continue;
        const type = blk.dataset.type, ind = parseInt(blk.style.getPropertyValue('--ind') || '0', 10);
        if (type === 'number') {
          counts.length = ind + 1; counts[ind] = (counts[ind] || 0) + 1;
          const mk = blk.querySelector(':scope > .blk-row .mk-number'); if (mk) mk.textContent = (ind % 2 ? String.fromCharCode(96 + ((counts[ind] - 1) % 26) + 1) : counts[ind]) + '.';
        } else counts = [];
      }
    }
  }

  // ---------- operações estruturais
  function rebuild(id, focus) {   // reconstrói o elemento de um bloco (após mudança de tipo, etc.)
    const L = loc(id); if (!L) return;
    const old = blkEl(id); killHandle(id);
    const kids = old ? [...old.querySelectorAll(':scope > .blk-children > .blk')] : [];
    const nel = buildBlock(L.b);
    if (old) old.replaceWith(nel);
    if (L.b.type !== 'toggle' && kids.length) { nel.after(...kids); L.arr.splice(L.idx + 1, 0, ...(L.b.children || [])); delete L.b.children; }
    renumber(); refreshSolo();
    if (focus !== undefined) focusBlock(nel, focus);
    return nel;
  }
  function setType(id, type, extra = {}, focus = 'end') {
    const L = loc(id); const b = L.b;
    const t = tOf(blkEl(id)); if (t && TEXT_TYPES.has(b.type)) syncBlock(blkEl(id));
    const keep = type === 'code' && b.type !== 'code' ? esc(el('div', { html: b.html }).textContent) : TEXT_TYPES.has(type) ? b.html : '';
    const children = b.children;
    for (const k of Object.keys(b)) if (!['id', 'indent', 'color', 'bg'].includes(k)) delete b[k];
    Object.assign(b, { type, html: keep }, extra);
    if (type === 'toggle') { b.children = children || []; b.open ??= true; }
    if (type === 'todo') b.checked ??= false;
    if (type === 'callout') b.icon ??= '💡';
    if (!LISTY.has(type)) delete b.indent;
    if (children && type !== 'toggle') b.children = children;   // rebuild() eleva os filhos
    const nel = rebuild(id, focus);
    markDirty();
    return nel;
  }
  function insertAfter(refBlk, nb, focus = 'start') {
    let arr, idx;
    if (refBlk) { const L = loc(refBlk.dataset.id); arr = L.arr; idx = L.idx + 1; } else { arr = blocks; idx = blocks.length; }
    arr.splice(idx, 0, nb);
    const nel = buildBlock(nb);
    if (refBlk) refBlk.after(nel); else list.append(nel);
    renumber(); markDirty();
    if (focus !== null) focusBlock(nel, focus);
    return nel;
  }
  function insertBefore(refBlk, nb) {
    const L = loc(refBlk.dataset.id); L.arr.splice(L.idx, 0, nb);
    const nel = buildBlock(nb); refBlk.before(nel); renumber(); markDirty(); return nel;
  }
  function removeBlock(blk, focusPrev = true) {
    const id = blk.dataset.id, L = loc(id); if (!L) return;
    const prev = focusPrev ? prevText(blk) : null;
    blk.querySelectorAll('.blk').forEach(x => killHandle(x.dataset.id)); killHandle(id);
    L.arr.splice(L.idx, 1); blk.remove();
    if (!blocks.length) { const nb = newBlock('p'); blocks.push(nb); list.append(buildBlock(nb)); }
    renumber(); markDirty();
    if (prev) focusBlock(prev, 'end');
  }
  function focusBlock(blk, where = 'end') {
    const t = tOf(blk); if (!t) return false;
    placeCaret(t, where); t.scrollIntoView({ block: 'nearest' }); return true;
  }
  const visibleBlks = () => allBlks().filter(b => !b.closest('[hidden]'));
  function prevText(blk) { const a = visibleBlks(); for (let i = a.indexOf(blk) - 1; i >= 0; i--) if (tOf(a[i])) return a[i]; return null; }
  function nextText(blk) { const a = visibleBlks(); for (let i = a.indexOf(blk) + 1; i < a.length; i++) if (tOf(a[i])) return a[i]; return null; }

  function syncBlock(blk) {
    const L = loc(blk.dataset.id); if (!L) return;
    const t = tOf(blk); if (!t) return;
    if (L.b.type === 'code') L.b.html = esc(t.textContent);
    else {
      if (t.firstChild && t.childNodes.length === 1 && t.firstChild.nodeName === 'BR') t.innerHTML = '';
      L.b.html = sanitizeHTML(t.innerHTML);
    }
  }
  const syncAndDirty = blk => { syncBlock(blk); markDirty(); };

  // ---------- Enter / Backspace
  function onEnter(e, t, blk, b) {
    e.preventDefault();
    if (b.type === 'code') {
      if (e.ctrlKey || e.metaKey) { insertAfter(blk, newBlock('p'), 'start'); return; }
      insertText('\n'); return;
    }
    const empty = t.textContent === '';
    if (empty && (LISTY.has(b.type) || b.type === 'quote' || b.type === 'callout' || b.type === 'toggle')) {
      if (b.indent) { b.indent--; applyBlockStyle(blk, b); renumber(); markDirty(); return; }
      setType(b.id, 'p', {}, 'start'); return;
    }
    if (b.type === 'toggle' && b.open && atEnd(t) && !blk.querySelector(':scope > .blk-children > .blk')) {
      const nb = newBlock('p'); b.children.push(nb); const ch = blk.querySelector(':scope > .blk-children'); ch.hidden = false; const nel = buildBlock(nb); ch.append(nel); markDirty(); focusBlock(nel, 'start'); return;
    }
    if (!empty && atStart(t)) {   // Enter no começo: empurra o bloco para baixo
      const nb = newBlock(LISTY.has(b.type) ? b.type : 'p', LISTY.has(b.type) ? { indent: b.indent } : {});
      insertBefore(blk, nb); return;
    }
    const rest = splitAtCaret(t);
    syncBlock(blk);
    const nt = LISTY.has(b.type) ? b.type : 'p';
    const nb = newBlock(nt, { html: rest, ...(LISTY.has(b.type) && b.indent ? { indent: b.indent } : {}) });
    markDirty();
    insertAfter(blk, nb, 'start');
  }

  function onBackspace(e, t, blk, b) {
    if (!atStart(t)) return;
    if (b.indent) { e.preventDefault(); b.indent--; applyBlockStyle(blk, b); renumber(); markDirty(); return; }
    if (b.type !== 'p') { e.preventDefault(); setType(b.id, 'p', {}, 'start'); return; }
    e.preventDefault();
    const prev = blkAbove(blk);
    if (!prev) return;
    if (!tOf(prev)) { if (prev.dataset.type === 'divider') removeBlock(prev, false); return; }
    const pL = loc(prev.dataset.id);
    if (pL.b.type === 'code') return;
    const pt = tOf(prev); syncBlock(blk); syncBlock(prev);
    const off = pt.textContent.length;
    const cur = loc(blk.dataset.id).b;
    pL.b.html = sanitizeHTML(pL.b.html + cur.html);
    pt.innerHTML = pL.b.html; decorate(pt);
    removeBlock(blk, false);
    placeCaret(pt, off); markDirty();
  }
  function blkAbove(blk) {     // bloco imediatamente acima na ordem visual (qualquer tipo)
    const a = visibleBlks(); const i = a.indexOf(blk); return i > 0 ? a[i - 1] : null;
  }

  // ---------- teclado
  function lineEdge(t, dir) {
    const r = caretRange(); if (!r || !r.collapsed) return false;
    let rect = r.getClientRects()[0];
    const tr = t.getBoundingClientRect();
    if (!rect) return true;
    const lh = parseFloat(getComputedStyle(t).lineHeight) || 24;
    return dir < 0 ? rect.top - tr.top < lh * 0.9 : tr.bottom - rect.bottom < lh * 0.9;
  }

  function onKeyDown(e) {
    const t = e.target.closest && e.target.closest('.t'); if (!t || !root.contains(t)) return;
    const blk = blkOf(t), b = loc(blk.dataset.id)?.b; if (!b) return;
    const mod = e.ctrlKey || e.metaKey;
    if (sg && sgKey(e)) return;
    if (e.isComposing) return;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (b.type !== 'code') {
        if (k === 'b') { e.preventDefault(); fmt('bold'); return; }
        if (k === 'i') { e.preventDefault(); fmt('italic'); return; }
        if (k === 'u') { e.preventDefault(); fmt('underline'); return; }
        if (k === 'e') { e.preventDefault(); toggleWrapSel('code'); return; }
        if (k === 's' && e.shiftKey) { e.preventDefault(); fmt('strikeThrough'); return; }
      }
    }
    if (e.key === 'Escape') { e.preventDefault(); selectBlocks(b.id, b.id); return; }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 'a') {
      const full = t.textContent === '' || getSel().toString().replace(/\n$/, '').length >= t.textContent.length;
      if (full) { e.preventDefault(); const a = visibleBlks(); selectBlocks(a[0].dataset.id, a[a.length - 1].dataset.id); return; }
    }
    if (e.key === 'Enter' && !e.shiftKey) return onEnter(e, t, blk, b);
    if (e.key === 'Enter' && e.shiftKey && b.type !== 'code') { return onEnter(e, t, blk, b); }
    if (e.key === 'Backspace' && !e.ctrlKey) return onBackspace(e, t, blk, b);
    if (e.key === 'Tab') {
      if (b.type === 'code') { e.preventDefault(); insertText('  '); return; }
      if (LISTY.has(b.type)) {
        e.preventDefault();
        const cur = b.indent || 0;
        if (e.shiftKey) b.indent = Math.max(0, cur - 1); else if (blk.previousElementSibling) b.indent = Math.min(3, cur + 1);
        applyBlockStyle(blk, b); renumber(); markDirty(); placeCaret(t, textOffsetOf(t)); return;
      }
    }
    if ((e.key === 'ArrowUp' || e.key === 'ArrowLeft') && !e.shiftKey && !mod) {
      if ((e.key === 'ArrowLeft' ? atStart(t) : lineEdge(t, -1))) { const p = prevText(blk); if (p) { e.preventDefault(); focusBlock(p, 'end'); } }
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && !e.shiftKey && !mod) {
      if ((e.key === 'ArrowRight' ? atEnd(t) : lineEdge(t, 1))) { const n = nextText(blk); if (n) { e.preventDefault(); focusBlock(n, 'start'); } }
    }
  }
  const textOffsetOf = t => (textBeforeCaret(t) || '').length;

  // ---------- input: markdown, gatilhos
  function onInput(e) {
    const t = e.target.closest && e.target.closest('.t'); if (!t || !root.contains(t)) return;
    const blk = blkOf(t), L = loc(blk.dataset.id); if (!L) return;
    const b = L.b;
    if (b.type !== 'code') {
      // markdown de bloco
      if (b.type === 'p' && e.inputType === 'insertText') {
        const before = textBeforeCaret(t);
        if (before !== null && before === t.textContent) {
          if (before === '---') { stripLeading(t, 3); setType(b.id, 'divider', {}, null); ensureNextP(blk.dataset.id); return; }
          if (before === '```') { stripLeading(t, 3); setType(b.id, 'code', {}, 'start'); return; }
          const m = mdPrefix(before);
          if (m) { stripLeading(t, m.len); setType(b.id, m.res[0], m.res[1] || {}, 'start'); return; }
        }
      }
      if (e.inputType === 'insertText' && e.data && /[*`_~]$/.test(e.data)) inlineMd(t);
    }
    syncAndDirty(blk);
    detectTriggers(t, blk, b, e);
    updateTb();
  }
  function ensureNextP(id) { const n = blkEl(id); const nx = n.nextElementSibling; if (nx && nx.classList.contains('blk') && tOf(nx)) focusBlock(nx, 'start'); else insertAfter(n, newBlock('p'), 'start'); }

  function inlineMd(t) {
    const r = caretRange(); if (!r || !r.collapsed) return;
    const n = r.startContainer; if (n.nodeType !== 3 || !inEl(t, n)) return;
    const txt = n.data.slice(0, r.startOffset);
    const pats = [[/\*\*([^*\n]+)\*\*$/, 'b', 2], [/`([^`\n]+)`$/, 'code', 1], [/~~([^~\n]+)~~$/, 's', 2], [/(^|[^*])\*([^*\s][^*\n]*)\*$/, 'i', 1, true], [/(^|[\s(])_([^_\s][^_\n]*)_$/, 'i', 1, true]];
    for (const [re, tag, mark, grp] of pats) {
      const m = txt.match(re); if (!m) continue;
      const inner = grp ? m[2] : m[1];
      const start = txt.length - inner.length - mark * 2;
      const rg = document.createRange(); rg.setStart(n, start); rg.setEnd(n, txt.length); rg.deleteContents();
      const node = el(tag, {}, inner); rg.insertNode(node);
      const z = document.createTextNode('​'); node.after(z);
      const s = getSel(); const nr = document.createRange(); nr.setStart(z, 1); nr.collapse(true); s.removeAllRanges(); s.addRange(nr);
      return;
    }
  }

  // ---------- menus de sugestão (/, [[, :)
  let sg = null;
  const CMDS = [
    { label: 'Texto', desc: 'Parágrafo simples', ic: 'text', kw: 'p paragrafo texto text', turn: 'p' },
    { label: 'Título 1', desc: 'Título grande', ic: 'h1', kw: 'h1 titulo heading 1', turn: 'h1' },
    { label: 'Título 2', desc: 'Título médio', ic: 'h2', kw: 'h2 titulo heading 2', turn: 'h2' },
    { label: 'Título 3', desc: 'Título pequeno', ic: 'h3', kw: 'h3 titulo heading 3', turn: 'h3' },
    { label: 'Lista', desc: 'Lista com marcadores', ic: 'list', kw: 'bullet lista marcadores ul', turn: 'bullet' },
    { label: 'Lista numerada', desc: 'Lista com números', ic: 'numlist', kw: 'number numerada ol 1.', turn: 'number' },
    { label: 'Tarefa', desc: 'Item com caixa de seleção', ic: 'todo', kw: 'todo tarefa checkbox check', turn: 'todo' },
    { label: 'Citação', desc: 'Destaque uma citação', ic: 'quote', kw: 'quote citacao', turn: 'quote' },
    { label: 'Destaque', desc: 'Caixa de destaque com ícone', ic: 'callout', kw: 'callout destaque aviso nota', turn: 'callout' },
    { label: 'Divisor', desc: 'Linha separadora', ic: 'divider', kw: 'divider divisor linha hr', run: 'divider' },
    { label: 'Código', desc: 'Bloco de código', ic: 'code', kw: 'code codigo', turn: 'code' },
    { label: 'Toggle', desc: 'Conteúdo que expande e recolhe', ic: 'toggle', kw: 'toggle expandir recolher', turn: 'toggle' },
    { label: 'Link para página', desc: 'Atalho para outra página', ic: 'link', kw: 'link pagina page', run: 'pagelink' },
    { label: 'Subpágina nova', desc: 'Cria uma página dentro desta', ic: 'doc-new', kw: 'subpagina nova page sub', run: 'subpage' },
    { label: 'Banco de dados inline novo', desc: 'Tabela dentro da página', ic: 'database', kw: 'banco database tabela inline novo', run: 'newdb' },
    { label: 'Agenda do dia', desc: 'Compromissos e tarefas de hoje', ic: 'calendar', kw: 'agenda dia hoje compromissos tarefas', run: 'agendaday' },
    { label: 'Banco existente', desc: 'Mostra um banco já criado', ic: 'table', kw: 'banco database linkado existente view', run: 'existingdb' },
    { label: 'Emoji', desc: 'Inserir um emoji', ic: 'smile', kw: 'emoji', run: 'emoji' },
  ];

  function closeSuggest() { if (sg) { sg.el.remove(); sg = null; } }
  function openSuggest(kind, items, anchorRect, onPick, rowFn) {
    closeSuggest();
    const box = el('div', { class: 'ed-sg pop in' });
    document.body.append(box);
    sg = { el: box, kind, items, idx: 0, onPick, rowFn, rect: anchorRect };
    box.addEventListener('mousedown', e => e.preventDefault());
    paintSuggest();
  }
  function paintSuggest() {
    const s = sg; if (!s) return;
    s.el.replaceChildren();
    if (!s.items.length) { s.el.append(el('div', { class: 'sg-empty' }, 'Nada encontrado')); }
    s.items.forEach((it, i) => {
      const row = s.rowFn(it);
      row.classList.add('sg-item'); if (i === s.idx) row.classList.add('hot');
      row.addEventListener('mousemove', () => { if (s.idx !== i) { s.idx = i; s.el.querySelectorAll('.sg-item').forEach((r, j) => r.classList.toggle('hot', j === i)); } });
      row.addEventListener('click', () => pickSuggest(i));
      s.el.append(row);
    });
    const r = s.rect; const w = s.el.offsetWidth, h = s.el.offsetHeight;
    let x = Math.min(Math.max(8, r.left), innerWidth - w - 8), y = r.bottom + 6;
    if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
    s.el.style.left = x + 'px'; s.el.style.top = y + 'px';
    s.el.querySelector('.hot')?.scrollIntoView({ block: 'nearest' });
  }
  function pickSuggest(i) { const s = sg; if (!s || !s.items[i]) return; closeSuggest(); s.onPick(s.items[i]); }
  function sgKey(e) {
    if (!sg) return false;
    if (e.key === 'ArrowDown') { e.preventDefault(); sg.idx = (sg.idx + 1) % Math.max(1, sg.items.length); paintSuggest(); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); sg.idx = (sg.idx - 1 + sg.items.length) % Math.max(1, sg.items.length); paintSuggest(); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { if (!sg.items.length) { closeSuggest(); return false; } e.preventDefault(); pickSuggest(sg.idx); return true; }
    if (e.key === 'Escape') { e.preventDefault(); closeSuggest(); return true; }
    return false;
  }
  function caretRect(t) {
    const r = caretRange(); let rect = r && r.getClientRects()[0];
    if (!rect || (!rect.width && !rect.height && !rect.top)) { const tr = t.getBoundingClientRect(); rect = { left: tr.left, right: tr.left, top: tr.top, bottom: tr.bottom }; }
    return rect;
  }

  function detectTriggers(t, blk, b, e) {
    if (b.type === 'code') { closeSuggest(); return; }
    const before = textBeforeCaret(t);
    if (before === null) { closeSuggest(); return; }
    let m;
    if ((m = before.match(/(?:^|[\s ])\/([^\s \/]*)$/))) {
      const q = norm(m[1]);
      const items = CMDS.filter(c => !q || norm(c.label + ' ' + c.kw).includes(q));
      if (!items.length && q.length > 2) { closeSuggest(); return; }
      const open = () => openSuggest('slash', items, caretRect(t), c => runCmd(c, blk.dataset.id, m[1].length + 1), cmdRow);
      if (sg && sg.kind === 'slash') { sg.items = items; sg.idx = 0; sg.rect = caretRect(t); sg.onPick = c => runCmd(c, blk.dataset.id, m[1].length + 1); paintSuggest(); } else open();
      return;
    }
    if ((m = before.match(/\[\[([^\[\]]*)$/))) {
      const q = norm(m[1]);
      const items = [...pages.values()].filter(p => !q || norm(p.title || 'sem titulo').includes(q)).sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 8);
      const len = m[1].length + 2;
      const onPick = p => { deleteBackward(len); document.execCommand('insertHTML', false, `<a data-page="${escAttr(p.id)}">${esc(p.title || 'Sem título')}</a>​`); decorate(t); syncAndDirty(blk); };
      if (sg && sg.kind === 'wiki') { sg.items = items; sg.idx = 0; sg.rect = caretRect(t); sg.onPick = onPick; paintSuggest(); } else openSuggest('wiki', items, caretRect(t), onPick, pageRow);
      return;
    }
    if ((m = before.match(/(?:^|[\s (]):([\p{L}\d_]{2,})$/u))) {
      const items = searchEmojis(m[1], 8);
      if (!items.length) { closeSuggest(); return; }
      const len = m[1].length + 1;
      const onPick = x => { deleteBackward(len); insertText(x.e + ' '); syncAndDirty(blk); };
      if (sg && sg.kind === 'emoji') { sg.items = items; sg.idx = 0; sg.rect = caretRect(t); sg.onPick = onPick; paintSuggest(); } else openSuggest('emoji', items, caretRect(t), onPick, emojiRow);
      return;
    }
    closeSuggest();
  }
  const cmdRow = c => el('div', {}, el('span', { class: 'sg-ic' }, icon(c.ic, 18)), el('span', { class: 'sg-tx' }, el('b', {}, c.label), el('small', {}, c.desc)));
  const pageRow = p => el('div', {}, el('span', { class: 'sg-ic' }, pageIcon(p, 18)), el('span', { class: 'sg-tx' }, el('b', {}, p.title || 'Sem título')));
  const emojiRow = x => el('div', {}, el('span', { class: 'sg-ic emo' }, x.e), el('span', { class: 'sg-tx' }, el('b', {}, ':' + x.n.split(' ')[0])));

  // ---------- executar comando "/"
  async function runCmd(c, id, delLen) {
    const blk = blkEl(id); if (!blk) return;
    const t = tOf(blk);
    if (delLen && t) { t.focus(); if (textBeforeCaret(t) !== null) deleteBackward(delLen); }
    syncBlock(blk);
    const b = loc(id).b; const empty = (t ? t.textContent : '') === '';
    const place = (type, extra = {}) => {
      if (empty && TEXT_TYPES.has(b.type) && b.type !== 'toggle') return setType(id, type, extra, TEXT_TYPES.has(type) ? 'start' : null);
      const nb = newBlock(type, extra); const ne = insertAfter(blk, nb, TEXT_TYPES.has(type) ? 'start' : null); return ne;
    };
    if (c.turn) {
      if (c.turn === 'p' && empty) { focusBlock(blk, 'start'); return; }
      place(c.turn, c.turn === 'callout' ? { icon: '💡' } : {}); return;
    }
    switch (c.run) {
      case 'divider': { const ne = place('divider'); ensureNextP(ne.dataset.id); break; }
      case 'pagelink': pickPage(t || blk, p => { const ne = place('page_link', { pageId: p.id }); ensureNextP(ne.dataset.id); }, () => focusBlock(blk, 'end')); break;
      case 'subpage': {
        const p = api.newPage({ kind: 'doc', title: '', parent_id: opts.pageId || null }); const saved = await api.savePage(p); pages.set(saved.id, saved);
        const ne = place('page_link', { pageId: saved.id }); ensureNextP(ne.dataset.id); toast('Subpágina criada'); break;
      }
      case 'newdb': {
        const dbId = api.uid(); const viewId = api.uid();
        const p = api.newPage({ id: dbId, kind: 'database', title: 'Sem título', parent_id: opts.pageId || null, schema: { columns: [{ id: 'title', name: 'Nome', type: 'title' }], views: [{ id: viewId, name: 'Tabela', type: 'table' }] } });
        const saved = await api.savePage(p); pages.set(saved.id, saved);
        const ne = place('database_view', { dbId, viewId }); ensureNextP(ne.dataset.id); break;
      }
      case 'agendaday': { const ne = place('agenda_day', { day: new Date().toISOString().slice(0, 10) }); ensureNextP(ne.dataset.id); break; }
      case 'existingdb': pickPage(t || blk, p => { const ne = place('database_view', { dbId: p.id, viewId: p.schema?.views?.[0]?.id }); ensureNextP(ne.dataset.id); }, () => focusBlock(blk, 'end'), p => p.kind === 'database', 'Buscar banco de dados…'); break;
      case 'emoji': {
        const saved = caretRange()?.cloneRange();
        emojiPicker(t || blk, e => { if (!e) return; placeCaret(t, 'end'); insertText(e); syncAndDirty(blk); }, { noRemove: true });
        break;
      }
    }
  }

  // seletor de página (popover com busca)
  function pickPage(anchor, onPick, onCancel, filter = () => true, ph = 'Buscar página…') {
    let pop; const listEl = el('div', { class: 'pp-list' });
    const input = el('input', { class: 'ep-search', placeholder: ph, spellcheck: 'false' });
    let items = [], idx = 0;
    const paint = () => {
      const q = norm(input.value);
      items = [...pages.values()].filter(p => filter(p) && (!q || norm(p.title || 'sem titulo').includes(q))).slice(0, 30);
      idx = Math.min(idx, Math.max(0, items.length - 1));
      listEl.replaceChildren(...(items.length ? items.map((p, i) => el('button', { class: 'sg-item' + (i === idx ? ' hot' : ''), type: 'button', on: { click: () => { chosen = true; pop.close(); onPick(p); }, mousemove: () => { idx = i; [...listEl.children].forEach((r, j) => r.classList.toggle('hot', j === i)); } } },
        el('span', { class: 'sg-ic' }, pageIcon(p, 18)), el('span', { class: 'sg-tx' }, el('b', {}, p.title || 'Sem título')))) : [el('div', { class: 'sg-empty' }, 'Nada encontrado')]));
    };
    let chosen = false;
    input.addEventListener('input', () => { idx = 0; paint(); });
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); idx = Math.min(items.length - 1, idx + 1); paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = Math.max(0, idx - 1); paint(); }
      else if (e.key === 'Enter' && items[idx]) { e.preventDefault(); chosen = true; pop.close(); onPick(items[idx]); }
    });
    pop = popover(anchor, el('div', { class: 'pp' }, input, listEl), { className: 'pop-pp', onClose: () => { if (!chosen && onCancel) onCancel(); } });
    paint(); setTimeout(() => input.focus(), 30);
  }
  const pickDatabase = (anchor, onPick) => pickPage(anchor, onPick, null, p => p.kind === 'database', 'Buscar banco de dados…');

  // ---------- clique / delegação
  function onClick(e) {
    const act = e.target.closest('[data-act]');
    const blk = blkOf(e.target);
    if (act && blk) {
      const L = loc(blk.dataset.id); if (!L) return; const b = L.b;
      switch (act.dataset.act) {
        case 'chk': b.checked = !b.checked; act.classList.toggle('on', b.checked); act.setAttribute('aria-checked', String(b.checked)); blk.classList.toggle('done', b.checked); markDirty(); break;
        case 'toggle': { b.open = !b.open; act.classList.toggle('open', b.open); const ch = blk.querySelector(':scope > .blk-children'); ch.hidden = !b.open; markDirty(); break; }
        case 'coicon': emojiPicker(act, em => { b.icon = em; act.textContent = em || '💡'; markDirty(); }); break;
        case 'add': {
          const t = tOf(blk); const empty = t && t.textContent === '' && b.type === 'p';
          const target = empty ? blk : insertAfter(blk, newBlock('p'), 'start');
          const tt = tOf(target); placeCaret(tt, 'start'); insertText('/'); break;
        }
      }
      return;
    }
    const a = e.target.closest('a');
    if (a && root.contains(a)) {
      if (a.dataset.page) { e.preventDefault(); emit('navigate', { pageId: a.dataset.page }); }
      else if ((e.ctrlKey || e.metaKey) && a.getAttribute('href')) { e.preventDefault(); window.open(a.getAttribute('href'), '_blank', 'noopener'); }
    }
  }
  if (!root.dataset.titled) root.addEventListener('mouseover', e => { const a = e.target.closest && e.target.closest('a[href]'); if (a && !a.title) a.title = 'Ctrl+clique para abrir'; });

  // empty children toggle placeholder, tail click
  root.addEventListener('click', e => {
    const ch = e.target.closest('.blk-children');
    if (ch && e.target === ch) {   // clique no espaço vazio de um toggle
      const blk = blkOf(ch); const b = loc(blk.dataset.id).b; if (!b.children.length) { const nb = newBlock('p'); b.children.push(nb); const nel = buildBlock(nb); ch.append(nel); markDirty(); focusBlock(nel, 'start'); }
    }
  });
  tail.addEventListener('click', () => {
    const last = blocks[blocks.length - 1];
    if (last && last.type === 'p' && !last.html) { focusBlock(list.lastElementChild, 'start'); return; }
    insertAfter(list.lastElementChild, newBlock('p'), 'start');
  });

  // ---------- arrastar / opções do bloco
  root.addEventListener('pointerdown', e => {
    const h = e.target.closest('.hbtn.drag'); if (!h || e.button !== 0) return;
    e.preventDefault();
    const blk = blkOf(h); const line = el('div', { class: 'drop-line' }); document.body.append(line);
    let target = null, pos = 'after';
    startDrag(e, {
      ghost: blk.querySelector(':scope > .blk-row'),
      onMove(ev) {
        const under = document.elementFromPoint(ev.clientX, ev.clientY);
        const tb = under && under.closest('.blk');
        if (!tb || !root.contains(tb) || blk.contains(tb)) { target = null; line.style.display = 'none'; return; }
        const r = tb.querySelector(':scope > .blk-row').getBoundingClientRect();
        pos = ev.clientY < r.top + r.height / 2 ? 'before' : 'after'; target = tb;
        const rr = tb.getBoundingClientRect();
        line.style.display = 'block'; line.style.left = r.left + 'px'; line.style.width = r.width + 'px';
        line.style.top = (pos === 'before' ? r.top - 1 : rr.bottom - 1) + 'px';
      },
      onEnd(ev, moved) {
        line.remove();
        if (!moved) { blockMenu(h, blk); return; }
        if (target) moveBlock(blk, target, pos);
      },
      onCancel() { line.remove(); },
    });
  });
  function moveBlock(blk, target, pos) {
    const L = loc(blk.dataset.id); L.arr.splice(L.idx, 1);
    const T = loc(target.dataset.id); T.arr.splice(T.idx + (pos === 'after' ? 1 : 0), 0, L.b);
    pos === 'before' ? target.before(blk) : target.after(blk);
    renumber(); markDirty();
  }
  function blockMenu(anchor, blk) {
    const L = loc(blk.dataset.id); const b = L.b; const textual = TEXT_TYPES.has(b.type);
    const items = [
      { label: 'Duplicar', icon: 'copy', onClick: () => { const clone = JSON.parse(JSON.stringify(b)); const reid = x => { x.id = api.uid(); (x.children || []).forEach(reid); }; reid(clone); insertAfter(blk, clone, null); } },
      textual || b.type === 'callout' ? { label: 'Cor…', icon: 'palette', onClick: () => colorPicker(anchor, v => { if ('fg' in v) { if (v.fg) b.color = v.fg; else delete b.color; } if ('bg' in v) { if (v.bg) b.bg = v.bg; else delete b.bg; } applyBlockStyle(blk, b); markDirty(); }, { fgTitle: 'Cor do texto', bgTitle: 'Cor de fundo' }) } : null,
      { label: 'Excluir', icon: 'trash', danger: true, onClick: () => removeBlock(blk, true) },
    ].filter(Boolean);
    if (textual) {
      items.push('sep', { title: 'Transformar em' });
      for (const [lb, ty, ic] of [['Texto', 'p', 'text'], ['Título 1', 'h1', 'h1'], ['Título 2', 'h2', 'h2'], ['Título 3', 'h3', 'h3'], ['Lista', 'bullet', 'list'], ['Lista numerada', 'number', 'numlist'], ['Tarefa', 'todo', 'todo'], ['Citação', 'quote', 'quote'], ['Destaque', 'callout', 'callout'], ['Toggle', 'toggle', 'toggle']])
        if (ty !== b.type) items.push({ label: lb, icon: ic, onClick: () => setType(b.id, ty, ty === 'callout' ? { icon: '💡' } : {}, 'end') });
    }
    menu(anchor, items, { placement: 'right-start' });
  }

  // ---------- seleção de blocos (Esc, Shift+setas, arrastar sobre vários blocos, Ctrl+A duas vezes)
  const bsel = new Set(); let bAnchor = null, bFocus = null;
  function clearBsel() { bsel.forEach(id => blkEl(id)?.classList.remove('sel')); bsel.clear(); bAnchor = bFocus = null; root.classList.remove('bsel-mode'); }
  function selectBlocks(aId, bId) {
    const a = visibleBlks(); const i = a.findIndex(x => x.dataset.id === aId), j = a.findIndex(x => x.dataset.id === bId); if (i < 0 || j < 0) return;
    bsel.forEach(id => blkEl(id)?.classList.remove('sel')); bsel.clear();
    a.slice(Math.min(i, j), Math.max(i, j) + 1).forEach(x => { bsel.add(x.dataset.id); x.classList.add('sel'); });
    bAnchor = aId; bFocus = bId; root.classList.add('bsel-mode');
    if (document.activeElement && root.contains(document.activeElement)) document.activeElement.blur();
    getSel().removeAllRanges();
  }
  function deleteSelected() {
    const ids = [...bsel]; const a = visibleBlks(); const last = Math.max(...ids.map(id => a.findIndex(x => x.dataset.id === id)));
    const after = a.slice(last + 1).find(x => !bsel.has(x.dataset.id) && tOf(x)); const before = [...a.slice(0, Math.min(...ids.map(id => a.findIndex(x => x.dataset.id === id))))].reverse().find(x => tOf(x));
    clearBsel();
    ids.forEach(id => { const b = blkEl(id); if (b) removeBlock(b, false); });
    const tgt = after && after.isConnected ? after : before && before.isConnected ? before : null;
    if (tgt) focusBlock(tgt, after ? 'start' : 'end');
  }
  const plainOf = b => { const L = loc(b.dataset.id); return L ? (el('div', { html: L.b.html || '' }).textContent) : ''; };
  const onDocKey = e => {
    if (!bsel.size || destroyed) return;
    const k = e.key, mod = e.ctrlKey || e.metaKey;
    if (k === 'Escape') { e.preventDefault(); const id = bFocus; clearBsel(); const b = blkEl(id); b && tOf(b) && focusBlock(b, 'end'); return; }
    if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); deleteSelected(); return; }
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      e.preventDefault(); const a = visibleBlks(); const i = a.findIndex(x => x.dataset.id === bFocus); const n = a[i + (k === 'ArrowUp' ? -1 : 1)]; if (!n) return;
      selectBlocks(e.shiftKey ? bAnchor : n.dataset.id, n.dataset.id); n.scrollIntoView({ block: 'nearest' }); return;
    }
    if (k === 'Enter') { e.preventDefault(); const b = blkEl(bFocus); clearBsel(); b && focusBlock(b, 'end'); return; }
    if (mod && (k === 'c' || k === 'x')) {
      e.preventDefault(); const txt = visibleBlks().filter(b => bsel.has(b.dataset.id)).map(plainOf).join('\n');
      try { navigator.clipboard.writeText(txt); } catch { /* */ }
      if (k === 'x') deleteSelected(); else toast('Copiado');
      return;
    }
    if (mod && k.toLowerCase() === 'a') { e.preventDefault(); const a = visibleBlks(); selectBlocks(a[0].dataset.id, a[a.length - 1].dataset.id); }
  };
  document.addEventListener('keydown', onDocKey);
  let dragFrom = null;
  const onDocDown2 = e => {
    if (e.target.closest && e.target.closest('.ed-tb,.pop,.ed-sg')) return;
    if (bsel.size && !(e.target.closest && e.target.closest('.hbtn'))) clearBsel();
    const t = e.target.closest && e.target.closest('.t'); dragFrom = e.button === 0 && t && root.contains(t) ? blkOf(t).dataset.id : null;
  };
  const onDocMove = e => {
    if (!dragFrom || !(e.buttons & 1)) return;
    const under = document.elementFromPoint(e.clientX, e.clientY); const b = under && under.closest && under.closest('.blk');
    if (b && root.contains(b) && b.dataset.id !== dragFrom) selectBlocks(dragFrom, b.dataset.id);
  };
  const onDocUp = () => { dragFrom = null; };
  document.addEventListener('pointerdown', onDocDown2, true); document.addEventListener('pointermove', onDocMove); document.addEventListener('pointerup', onDocUp);

  // ---------- colar
  function onPaste(e) {
    const t = e.target.closest && e.target.closest('.t'); if (!t || !root.contains(t)) return;
    const blk = blkOf(t), b = loc(blk.dataset.id)?.b; if (!b) return;
    e.preventDefault();
    const cd = e.clipboardData; const plain = cd.getData('text/plain'); const html = cd.getData('text/html');
    if (b.type === 'code') { insertText(plain.replace(/\r/g, '')); return; }
    const sel = getSel();
    if (plain && /^https?:\/\/\S+$/.test(plain.trim()) && !sel.isCollapsed) { document.execCommand('createLink', false, plain.trim()); syncAndDirty(blk); return; }
    let lines = html ? htmlToLines(html) : [];
    if (!lines.length) lines = plain.replace(/\r/g, '').split('\n').map(l => esc(l)).filter((l, i, a) => !(l === '' && (i === 0 || i === a.length - 1)));
    if (!lines.length) return;
    if (lines.length === 1) { document.execCommand('insertHTML', false, lines[0]); decorate(t); syncAndDirty(blk); return; }
    // várias linhas: primeira no bloco atual, restantes viram blocos
    if (!sel.isCollapsed) document.execCommand('delete');
    const tailHtml = splitAtCaret(t);
    document.execCommand('insertHTML', false, lines[0]); syncBlock(blk);
    let ref = blk, last = null;
    for (let i = 1; i < lines.length; i++) {
      let type = LISTY.has(b.type) ? b.type : 'p'; let ln = lines[i]; let extra = {};
      const plainLine = el('div', { html: ln }).textContent;
      const mm = plainLine.match(/^(#{1,3}|[-*+]|\d+[.)]|\[\s?\]|\[[xX]\])\s+/);
      if (mm) { const r = mdPrefix(mm[0].replace(/\s+$/, ' ')); if (r) { type = r.res[0]; extra = r.res[1] || {}; ln = sanitizeHTML(ln.replace(/^\s*[^\s<]+\s+/, '')); } }
      const nb = newBlock(type, { html: ln, ...extra });
      ref = insertAfter(ref, nb, null); last = { nb, ref };
    }
    if (last) { const L = loc(last.nb.id); const off = (el('div', { html: L.b.html }).textContent).length; L.b.html = sanitizeHTML(L.b.html + tailHtml); const tt = tOf(last.ref); tt.innerHTML = L.b.html; decorate(tt); placeCaret(tt, off); }
    markDirty();
  }

  // ---------- barra flutuante
  const tb = el('div', { class: 'ed-tb pop' });
  let tbRange = null, tbLock = false, tbOpen = false;
  const tbBtn = (ic, title, fn, key) => el('button', { class: 'tb-btn', type: 'button', title, 'data-k': key || '', on: { mousedown: e => e.preventDefault(), click: fn } }, typeof ic === 'string' ? icon(ic, 16) : ic);
  function buildTb() {
    tb.replaceChildren(
      tbBtn('bold', 'Negrito (Ctrl+B)', () => fmt('bold'), 'bold'),
      tbBtn('italic', 'Itálico (Ctrl+I)', () => fmt('italic'), 'italic'),
      tbBtn('underline', 'Sublinhado (Ctrl+U)', () => fmt('underline'), 'underline'),
      tbBtn('strike', 'Riscado (Ctrl+Shift+S)', () => fmt('strikeThrough'), 'strikeThrough'),
      tbBtn('code', 'Código (Ctrl+E)', () => toggleWrapSel('code'), 'code'),
      el('span', { class: 'tb-sep' }),
      tbBtn('palette', 'Cor do texto e realce', ev => { saveTbRange(); tbLock = true; colorPicker(ev.currentTarget, applyColor, { placement: 'bottom-start' }); }, 'color'),
      tbBtn('link', 'Link', () => linkMode(), 'link'));
  }
  buildTb();
  document.body.append(tb);
  function saveTbRange() { const r = caretRange(); if (r) tbRange = r.cloneRange(); }
  function restoreTbRange() { if (!tbRange) return; const t = (tbRange.commonAncestorContainer.nodeType === 3 ? tbRange.commonAncestorContainer.parentElement : tbRange.commonAncestorContainer).closest('.t'); if (t) t.focus(); const s = getSel(); s.removeAllRanges(); s.addRange(tbRange); }
  function selT() {
    const s = getSel(); if (!s || !s.rangeCount || s.isCollapsed) return null;
    const r = s.getRangeAt(0); const n = r.commonAncestorContainer; const e = n.nodeType === 3 ? n.parentElement : n;
    const t = e && e.closest && e.closest('.t'); if (!t || !root.contains(t) || t.getAttribute('contenteditable') === 'plaintext-only') return null;
    return t;
  }
  let tbRaf = 0;
  const updateTb = () => { cancelAnimationFrame(tbRaf); tbRaf = requestAnimationFrame(() => {
    if (tbLock || destroyed) return;
    const t = selT(); if (!t) { hideTb(); return; }
    const r = getSel().getRangeAt(0); const rect = r.getBoundingClientRect(); if (!rect.width && !rect.height) { hideTb(); return; }
    tb.classList.add('show'); tbOpen = true;
    const w = tb.offsetWidth, h = tb.offsetHeight;
    let x = rect.left + rect.width / 2 - w / 2, y = rect.top - h - 8; if (y < 8) y = rect.bottom + 8;
    tb.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px'; tb.style.top = y + 'px';
    for (const k of ['bold', 'italic', 'underline', 'strikeThrough']) tb.querySelector(`[data-k="${k}"]`)?.classList.toggle('on', document.queryCommandState(k));
    const inCode = !!(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentElement : r.commonAncestorContainer).closest('code');
    tb.querySelector('[data-k="code"]')?.classList.toggle('on', inCode);
  }); };
  function hideTb() { if (tbOpen) { tb.classList.remove('show'); tbOpen = false; if (tb.querySelector('.tb-link')) buildTb(); } }
  const onSelChange = () => { if (!tbLock) updateTb(); };
  document.addEventListener('selectionchange', onSelChange);
  root.addEventListener('mouseup', updateTb);
  root.addEventListener('keyup', e => { if (e.shiftKey || e.key.startsWith('Arrow')) updateTb(); });

  function afterFormat() { const t = selT() || (caretRange() && (caretRange().startContainer.nodeType === 3 ? caretRange().startContainer.parentElement : caretRange().startContainer).closest?.('.t')); const blk = t && blkOf(t); if (blk) syncAndDirty(blk); updateTb(); }
  function fmt(cmd) { document.execCommand('styleWithCSS', false, false); document.execCommand(cmd); afterFormat(); }
  function toggleWrapSel(tag) {
    const s = getSel(); if (!s.rangeCount) return; const r = s.getRangeAt(0);
    const startEl = r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentElement : r.commonAncestorContainer;
    const existing = startEl.closest && startEl.closest(tag);
    if (existing && root.contains(existing)) { const f = document.createDocumentFragment(); const kids = [...existing.childNodes]; kids.forEach(k => f.append(k)); existing.replaceWith(f); const nr = document.createRange(); nr.setStartBefore(kids[0]); nr.setEndAfter(kids[kids.length - 1]); s.removeAllRanges(); s.addRange(nr); }
    else if (!r.collapsed) { const node = el(tag); node.append(r.extractContents()); node.querySelectorAll(tag).forEach(x => x.replaceWith(...x.childNodes)); r.insertNode(node); const nr = document.createRange(); nr.selectNodeContents(node); s.removeAllRanges(); s.addRange(nr); }
    afterFormat();
  }
  function applyColor(v) {
    tbLock = false; restoreTbRange();
    const s = getSel(); if (!s.rangeCount) return; const r = s.getRangeAt(0); if (r.collapsed) return;
    const clean = frag => frag.querySelectorAll('span[data-c],span[data-bg]').forEach(x => x.replaceWith(...x.childNodes));
    const startEl = r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentElement : r.commonAncestorContainer;
    const ex = startEl.closest && startEl.closest('span[data-c],span[data-bg]');
    const frag = r.extractContents();
    let attrs = {};
    if (v.fg === null && v.bg === null) attrs = null;
    else {
      if (ex && root.contains(ex) && ex.textContent === '') { /* span esvaziado */ }
      attrs = { ...(v.fg ? { 'data-c': v.fg } : {}), ...(v.bg ? { 'data-bg': v.bg } : {}) };
    }
    clean(frag);
    let node;
    if (attrs) { node = el('span', attrs); node.append(frag); r.insertNode(node); }
    else { const k = [...frag.childNodes]; r.insertNode(frag); node = null; if (k.length) { const nr = document.createRange(); nr.setStartBefore(k[0]); nr.setEndAfter(k[k.length - 1]); s.removeAllRanges(); s.addRange(nr); } }
    if (node) { const nr = document.createRange(); nr.selectNodeContents(node); s.removeAllRanges(); s.addRange(nr); }
    root.querySelectorAll('.t span[data-c]:empty,.t span[data-bg]:empty').forEach(x => x.remove());
    afterFormat();
  }
  function linkMode() {
    saveTbRange(); tbLock = true;
    const a = (tbRange.commonAncestorContainer.nodeType === 3 ? tbRange.commonAncestorContainer.parentElement : tbRange.commonAncestorContainer).closest('a[href]');
    const input = el('input', { class: 'tb-link', placeholder: 'Cole ou digite um link…', value: a ? a.getAttribute('href') : '', spellcheck: 'false' });
    const done = () => { tbLock = false; };
    const apply = () => {
      let u = input.value.trim(); restoreTbRange();
      if (!u) document.execCommand('unlink');
      else { if (!/^[a-z][a-z0-9+.-]*:/i.test(u) && !u.startsWith('/') && !u.startsWith('#')) u = 'https://' + u; if (safeHref(u)) document.execCommand('createLink', false, u); }
      done(); buildTb(); afterFormat();
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } else if (e.key === 'Escape') { e.preventDefault(); done(); buildTb(); restoreTbRange(); } });
    tb.replaceChildren(icon('link', 15), input, tbBtn('check', 'Aplicar', apply), a ? tbBtn('trash', 'Remover link', () => { input.value = ''; apply(); }) : null);
    tb.querySelectorAll('.tb-btn').forEach(x => x.addEventListener('mousedown', e => e.preventDefault()));
    setTimeout(() => { input.focus(); input.select(); }, 20);
  }
  const onDocDown = e => { if (tbLock && !tb.contains(e.target) && !e.target.closest('.pop')) { tbLock = false; buildTb(); updateTb(); } };
  document.addEventListener('pointerdown', onDocDown, true);
  // ---------- listeners principais
  root.addEventListener('keydown', onKeyDown);
  root.addEventListener('input', onInput);
  root.addEventListener('paste', onPaste);
  root.addEventListener('click', onClick);
  root.addEventListener('focusout', e => { const t = e.target.closest && e.target.closest('.t'); if (t) { setTimeout(() => { if (sg && !root.contains(document.activeElement)) closeSuggest(); }, 0); const blk = blkOf(t); if (blk && loc(blk.dataset.id)) syncBlock(blk); } });
  root.addEventListener('focusin', () => { if (sg && sg.kind !== 'x') { /* mantém */ } });
  root.addEventListener('beforeinput', e => { if (e.inputType === 'insertParagraph') e.preventDefault(); });

  const offSaved = on('page:saved', p => { pages.set(p.id, p); decorateAll(); });
  const offDel = on('page:deleted', id => { pages.delete(id); decorateAll(); });

  renderAll();
  refreshPages();

  return {
    destroy() {
      if (destroyed) return; destroyed = true;
      fire.cancel(); if (dirty) { dirty = false; try { onChange && onChange(blocks); } catch (e) { console.error(e); } }
      offSaved(); offDel(); closeSuggest();
      document.removeEventListener('selectionchange', onSelChange); document.removeEventListener('keydown', onDocKey); document.removeEventListener('pointerdown', onDocDown2, true); document.removeEventListener('pointermove', onDocMove); document.removeEventListener('pointerup', onDocUp); document.removeEventListener('pointerdown', onDocDown, true);
      [...dbHandles.keys()].forEach(killHandle);
      tb.remove(); root.remove();
    },
    focus() { const bl = visibleBlks().filter(b => tOf(b)); if (bl.length) focusBlock(bl[bl.length - 1], 'end'); },
    flush() { fire.cancel(); if (dirty) { dirty = false; onChange && onChange(blocks); } },
    getBlocks: () => blocks,
  };
}
