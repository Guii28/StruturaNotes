// StruturaNotes - utilitários de UI compartilhados (JS puro, sem dependências).
// Contrato: el, icon, popover, menu, modal, toast, emojiPicker, colorPicker, confirmDialog.
// Extras (não previstos no contrato, mas inofensivos): EMOJIS, searchEmojis, COLORS, startDrag, debounce.

// ---------------------------------------------------------------- el
export function el(tag, attrs, ...children) {
  const n = document.createElement(tag);
  if (attrs && typeof attrs === 'object' && !(attrs instanceof Node) && !Array.isArray(attrs)) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class' || k === 'className') n.className = v;
      else if (k === 'style') { if (typeof v === 'string') n.style.cssText = v; else for (const [sk, sv] of Object.entries(v)) sk.startsWith('--') ? n.style.setProperty(sk, sv) : (n.style[sk] = sv); }
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
      else if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k === 'html') n.innerHTML = v;
      else if (k === 'text') n.textContent = v;
      else if (k in n && k !== 'list' && typeof v !== 'string' || k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') { try { n[k] = v; } catch { n.setAttribute(k, v); } }
      else n.setAttribute(k, v === true ? '' : v);
    }
  } else if (attrs !== undefined && attrs !== null) children.unshift(attrs);
  const add = c => {
    if (c === undefined || c === null || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  children.forEach(add);
  return n;
}

export const debounce = (fn, ms = 300) => { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.flush = (...a) => { clearTimeout(t); fn(...a); }; d.cancel = () => clearTimeout(t); return d; };

// ---------------------------------------------------------------- ícones (traço 1.6, estilo SF Symbols)
const P = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  'chevron-right': '<path d="M9 5l7 7-7 7"/>',
  'chevron-down': '<path d="M5 9l7 7 7-7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  doc: '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  table: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M10 9.5v10M3.5 14.5h17"/>',
  kanban: '<rect x="3.5" y="4.5" width="5" height="15" rx="1.5"/><rect x="10" y="4.5" width="5" height="9" rx="1.5"/><rect x="16.5" y="4.5" width="4" height="12" rx="1.5"/>',
  dashboard: '<rect x="3.5" y="3.5" width="7.5" height="9" rx="2"/><rect x="13" y="3.5" width="7.5" height="5" rx="2"/><rect x="13" y="10.5" width="7.5" height="10" rx="2"/><rect x="3.5" y="14.5" width="7.5" height="6" rx="2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  more: '<circle cx="5.5" cy="12" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="18.5" cy="12" r="1.2" fill="currentColor"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  drag: '<circle cx="9" cy="6" r="1.2" fill="currentColor"/><circle cx="15" cy="6" r="1.2" fill="currentColor"/><circle cx="9" cy="12" r="1.2" fill="currentColor"/><circle cx="15" cy="12" r="1.2" fill="currentColor"/><circle cx="9" cy="18" r="1.2" fill="currentColor"/><circle cx="15" cy="18" r="1.2" fill="currentColor"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 14a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V20a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H4a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h0a1.6 1.6 0 0 0 1-1.5V4a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v0a1.6 1.6 0 0 0 1.5 1H20a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  hash: '<path d="M5 9h14M4 15h14M10 4L8 20M16 4l-2 16"/>',
  text: '<path d="M5 6.5V5h14v1.5M12 5v14M9 19h6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.8" cy="6" r="1" fill="currentColor"/><circle cx="4.8" cy="12" r="1" fill="currentColor"/><circle cx="4.8" cy="18" r="1" fill="currentColor"/>',
  sigma: '<path d="M18 5H6.5l6 7-6 7H18"/>',
  'arrow-up-right': '<path d="M7 17L17 7M8 7h9v9"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  sort: '<path d="M8 4v16M4.5 16.5L8 20l3.5-3.5M16 20V4M12.5 7.5L16 4l3.5 3.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  // extras usados pelo app/editor
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7.5a2 2 0 0 0 2 2h2.5"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>',
  'star-fill': '<path fill="currentColor" d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9L12 16.9 6.8 19.7l1-5.9L3.5 9.7l5.9-.8z"/>',
  sidebar: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><path d="M9.5 4.5v15"/>',
  quote: '<path d="M5 18V12a5 5 0 0 1 5-5M13 18v-6a5 5 0 0 1 5-5"/>',
  code: '<path d="M8.5 7L3.5 12l5 5M15.5 7l5 5-5 5"/>',
  h1: '<path d="M4 5v14M12 5v14M4 12h8M17 9l2-1v11"/>',
  h2: '<path d="M3 5v14M11 5v14M3 12h8M15 10a2.5 2.5 0 1 1 4 2l-4 4.5V18h5"/>',
  h3: '<path d="M3 5v14M11 5v14M3 12h8M15 8.5h5l-2.5 3.5a2.6 2.6 0 1 1-2.4 3.7"/>',
  todo: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 12.2l2.5 2.5 4.5-5"/>',
  numlist: '<path d="M10 6h10M10 12h10M10 18h10M4 5l1.5-1v4M4 14.5a1.3 1.3 0 0 1 2.4.7c0 1-2.4 1.6-2.4 2.8h2.6"/>',
  divider: '<path d="M4 12h16"/>',
  callout: '<rect x="3.5" y="5" width="17" height="14" rx="3.5"/><path d="M8 10v1M8 14h5"/>',
  toggle: '<path d="M8 6l8 6-8 6z" fill="currentColor"/>',
  'doc-new': '<path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M12 11.5v6M9 14.5h6"/>',
  database: '<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>',
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5v.5M15 9.5v.5"/>',
  bold: '<path d="M7 4.5h6a3.5 3.5 0 0 1 0 7H7zM7 11.5h7a3.5 3.5 0 0 1 0 8H7z"/>',
  italic: '<path d="M10 4.5h8M6 19.5h8M14.5 4.5l-5 15"/>',
  underline: '<path d="M7 4.5v7a5 5 0 0 0 10 0v-7M5 20h14"/>',
  strike: '<path d="M4 12h16M16.5 7.5C16 5.8 14.3 5 12.2 5 9.7 5 8 6.2 8 8s1.5 2.4 4 3M8 16.5c.5 1.6 2.2 2.5 4.4 2.5 2.6 0 4.1-1.2 4.1-3"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-1 1.5-2.2-.5-1.2.2-2.3 1.5-2.3H17a3.5 3.5 0 0 0 3.5-3.5C20.5 6.7 16.7 3.5 12 3.5z"/><circle cx="7.8" cy="11" r="1" fill="currentColor"/><circle cx="10.5" cy="7.5" r="1" fill="currentColor"/><circle cx="15" cy="8" r="1" fill="currentColor"/>',
  home: '<path d="M4 11l8-7 8 7M6 9.5V20h12V9.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  folder: '<path d="M3.5 7a2 2 0 0 1 2-2H10l2 2.5h6.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  canvas: '<rect x="3.5" y="4" width="7.5" height="6" rx="2"/><rect x="13" y="14" width="7.5" height="6" rx="2"/><path d="M7.25 10v2a4 4 0 0 0 4 4H13M11.5 14.5L13 16l-1.5 1.5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M3.5 16l4.5-4.5 3.5 3.5 2.5-2.5 6.5 6.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  fit: '<path d="M4 9V6a2 2 0 0 1 2-2h3M15 4h3a2 2 0 0 1 2 2v3M20 15v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3"/>',
  minus: '<path d="M5 12h14"/>',
};

export function icon(name, size = 16) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.6'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.classList.add('ic');
  s.innerHTML = P[name] || P.doc;
  return s;
}

// ---------------------------------------------------------------- camada de popovers
let layer;
const getLayer = () => (layer && layer.isConnected ? layer : (layer = document.body.appendChild(el('div', { class: 'ui-layer' }))));
const openPops = new Set();

function place(box, anchor, placement = 'bottom-start', gap = 6) {
  let r;
  if (anchor && anchor.getBoundingClientRect) r = anchor.getBoundingClientRect();
  else if (anchor && 'x' in anchor) r = { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
  else r = { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 3, bottom: innerHeight / 3, width: 0, height: 0 };
  const bw = box.offsetWidth, bh = box.offsetHeight, m = 8;
  const [side, al] = placement.split('-');
  let x, y, flipped = false;
  if (side === 'right') { x = r.right + gap; y = al === 'end' ? r.bottom - bh : r.top; if (x + bw > innerWidth - m) x = r.left - bw - gap; }
  else if (side === 'left') { x = r.left - bw - gap; y = r.top; if (x < m) x = r.right + gap; }
  else {
    x = al === 'end' ? r.right - bw : al === 'center' ? r.left + r.width / 2 - bw / 2 : r.left;
    if (side === 'top') { y = r.top - bh - gap; if (y < m) { y = r.bottom + gap; flipped = true; } }
    else { y = r.bottom + gap; if (y + bh > innerHeight - m && r.top - bh - gap > m) { y = r.top - bh - gap; flipped = true; } }
  }
  x = Math.max(m, Math.min(x, innerWidth - bw - m));
  y = Math.max(m, Math.min(y, innerHeight - bh - m));
  box.style.left = x + 'px'; box.style.top = y + 'px';
  box.style.transformOrigin = `${Math.max(0, Math.min(bw, (r.left + r.width / 2) - x))}px ${(side === 'top') !== flipped ? 'bottom' : 'top'}`;
}

export function popover(anchorEl, contentEl, opts = {}) {
  if (anchorEl instanceof Element && performance.now() - (anchorEl._popClosedAt || 0) < 300) { anchorEl._popClosedAt = 0; return { el: document.createElement('div'), reposition() {}, close() {} }; }
  const { placement = 'bottom-start', onClose, className = '', modalLike = false } = opts;
  const box = el('div', { class: 'pop ' + className }, contentEl);
  box.addEventListener('mousedown', e => { if (!e.target.closest('input,textarea,select,[contenteditable="true"]')) e.preventDefault(); });
  getLayer().append(box);
  place(box, anchorEl, placement);
  requestAnimationFrame(() => box.classList.add('in'));
  let closed = false;
  const api = {
    el: box,
    reposition: () => place(box, anchorEl, placement),
    close() {
      if (closed) return; closed = true;
      openPops.delete(api);
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', api.close);
      box.classList.remove('in'); box.classList.add('out');
      setTimeout(() => box.remove(), 140);
      onClose && onClose();
    },
  };
  const onDown = e => {
    if (box.contains(e.target)) return;
    // um popover aninhado (aberto depois deste) não deve fechar o pai
    for (const p of openPops) if (p !== api && p.el.contains(e.target)) return;
    if (anchorEl instanceof Element && anchorEl.contains(e.target)) anchorEl._popClosedAt = performance.now();
    api.close();
  };
  const onKey = e => {
    if (e.key !== 'Escape') return;
    const last = [...openPops].pop();
    if (last === api) { e.stopPropagation(); e.preventDefault(); api.close(); }
  };
  openPops.add(api);
  setTimeout(() => { if (!closed) { document.addEventListener('pointerdown', onDown, true); document.addEventListener('keydown', onKey, true); window.addEventListener('resize', api.close); } }, 0);
  return api;
}

export function menu(anchorEl, items, opts = {}) {
  const list = el('div', { class: 'menu', role: 'menu' });
  let pop, active = -1;
  const rows = [];
  for (const it of items) {
    if (it === 'sep') { list.append(el('div', { class: 'menu-sep' })); continue; }
    if (it.title) { list.append(el('div', { class: 'menu-title' }, it.title)); continue; }
    const row = el('button', { class: 'menu-item' + (it.danger ? ' danger' : '') + (it.active ? ' on' : ''), type: 'button', role: 'menuitem',
      on: { click: e => { e.stopPropagation(); pop.close(); it.onClick && it.onClick(e); } } },
      it.icon ? (it.icon instanceof Node ? it.icon : icon(it.icon, 16)) : el('span', { class: 'menu-ic' }),
      el('span', { class: 'menu-lb' }, it.label),
      it.hint ? el('span', { class: 'menu-hint' }, it.hint) : null,
      it.active ? icon('check', 14) : null);
    row.addEventListener('mouseenter', () => setActive(rows.indexOf(row)));
    rows.push(row); list.append(row);
  }
  function setActive(i) { rows[active]?.classList.remove('hot'); active = i; rows[active]?.classList.add('hot'); rows[active]?.scrollIntoView({ block: 'nearest' }); }
  const onKey = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((active + 1) % rows.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((active - 1 + rows.length) % rows.length); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); rows[active].click(); }
  };
  pop = popover(anchorEl, list, { placement: opts.placement || 'bottom-start', className: 'pop-menu', onClose: () => document.removeEventListener('keydown', onKey, true) });
  document.addEventListener('keydown', onKey, true);
  return pop;
}

export function modal(contentEl, opts = {}) {
  const { width = 520, onClose, className = '' } = opts;
  const back = el('div', { class: 'modal-back' });
  const box = el('div', { class: 'modal ' + className, style: { width: typeof width === 'number' ? width + 'px' : width }, role: 'dialog', 'aria-modal': 'true' }, contentEl);
  back.append(box); getLayer().append(back);
  requestAnimationFrame(() => back.classList.add('in'));
  let closed = false;
  const prev = document.activeElement;
  const api = {
    el: box,
    close() {
      if (closed) return; closed = true;
      document.removeEventListener('keydown', onKey, true);
      back.classList.remove('in'); back.classList.add('out');
      setTimeout(() => back.remove(), 180);
      onClose && onClose();
      if (prev && prev.focus && document.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch { /* */ } }
    },
  };
  const onKey = e => { if (e.key === 'Escape' && !openPops.size) { e.stopPropagation(); api.close(); } };
  document.addEventListener('keydown', onKey, true);
  let downOnBack = false;
  back.addEventListener('pointerdown', e => { downOnBack = e.target === back; });
  back.addEventListener('click', e => { if (downOnBack && e.target === back) api.close(); });
  return api;
}

export function toast(msg, ms = 2600) {
  let host = document.querySelector('.toasts');
  if (!host) host = getLayer().appendChild(el('div', { class: 'toasts' }));
  const t = el('div', { class: 'toast' }, msg);
  host.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 220); }, ms);
}

export function confirmDialog(msg, opts = {}) {
  const { okLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = true, title } = opts;
  return new Promise(res => {
    let done = false;
    const finish = v => { if (done) return; done = true; m.close(); res(v); };
    const ok = el('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), on: { click: () => finish(true) } }, okLabel);
    const body = el('div', { class: 'confirm' },
      title ? el('div', { class: 'confirm-title' }, title) : null,
      el('div', { class: 'confirm-msg' }, msg),
      el('div', { class: 'confirm-btns' }, el('button', { class: 'btn', on: { click: () => finish(false) } }, cancelLabel), ok));
    const m = modal(body, { width: 380, onClose: () => finish(false), className: 'modal-sm' });
    setTimeout(() => ok.focus(), 30);
    body.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target === ok || !e.target.closest('button'))) finish(true); });
  });
}

// ---------------------------------------------------------------- cores
export const COLORS = [
  ['gray', 'Cinza'], ['brown', 'Marrom'], ['orange', 'Laranja'], ['yellow', 'Amarelo'], ['green', 'Verde'],
  ['blue', 'Azul'], ['purple', 'Roxo'], ['pink', 'Rosa'], ['red', 'Vermelho'],
];

// onPick({fg,bg}): cor de texto => {fg:'orange'}; realce => {bg:'orange'}; "Padrão" => {fg:null,bg:null}
export function colorPicker(anchorEl, onPick, opts = {}) {
  let pop;
  const pick = v => { pop.close(); onPick(v); };
  const section = (title, kind) => el('div', { class: 'cp-sec' },
    el('div', { class: 'cp-title' }, title),
    el('div', { class: 'cp-grid' },
      COLORS.map(([c, name]) => el('button', { class: 'cp-sw ' + kind, type: 'button', title: name, style: { '--sw': `var(--c-${c})`, '--sw-bg': `var(--c-${c}-bg)` },
        on: { click: () => pick(kind === 'fg' ? { fg: c } : { bg: c }) } }, kind === 'fg' ? 'A' : ''))));
  const body = el('div', { class: 'cp' },
    opts.onlyFg ? null : null,
    section(opts.fgTitle || 'Cor do texto', 'fg'),
    opts.noBg ? null : section(opts.bgTitle || 'Realce', 'bg'),
    el('button', { class: 'menu-item', type: 'button', on: { click: () => pick({ fg: null, bg: null }) } }, el('span', { class: 'menu-ic' }), el('span', { class: 'menu-lb' }, 'Padrão (remover cor)')));
  pop = popover(anchorEl, body, { placement: opts.placement || 'bottom-start', className: 'pop-cp' });
  return pop;
}

// ---------------------------------------------------------------- emojis
// formato: "emoji nome-pt ... | nome-en ..."
const E = `😀 sorriso feliz alegre|smile happy grin
😄 risada rindo|laugh lol
😂 chorando de rir|joy tears
🙂 sorrindo leve|slight smile
😉 piscadinha|wink
😍 apaixonado coracao olhos|heart eyes love
😎 oculos legal|cool sunglasses
🤔 pensando duvida|thinking hmm
😴 dormindo sono|sleep zzz
😭 chorando|cry sob
😡 bravo raiva|angry mad
🥳 festa comemorar|party celebrate
🤯 mente explodindo|mind blown
😅 aliviado suor|sweat relief
🙃 de cabeca para baixo|upside down
🥹 emocionado|touched
😬 constrangido|grimace
🤝 aperto de mao acordo parceria|handshake deal
👍 joinha positivo ok|thumbs up like
👎 negativo|thumbs down
👏 palmas aplauso|clap applause
🙏 obrigado por favor rezar|pray thanks please
💪 forca musculo|muscle strong
👀 olhos olhar|eyes look
✌️ paz vitoria|peace victory
👋 oi tchau aceno|wave hello
✍️ escrever|writing hand
🧠 cerebro ideia mente|brain mind
❤️ coracao amor|heart love red
🧡 coracao laranja|orange heart
💙 coracao azul|blue heart
💚 coracao verde|green heart
💛 coracao amarelo|yellow heart
🖤 coracao preto|black heart
💔 coracao partido|broken heart
✨ brilho estrelas magia|sparkles magic
⭐ estrela favorito|star favorite
🌟 estrela brilhante|glowing star
🔥 fogo quente|fire hot
💡 ideia lampada|idea bulb
⚡ raio energia rapido|bolt lightning energy
🚀 foguete lancamento|rocket launch
🎯 alvo meta objetivo|target goal
🏆 trofeu vitoria|trophy win
🎉 festa confete|tada party
🎁 presente|gift
🎓 formatura estudo|graduation study
📌 alfinete fixado|pin pushpin
📍 local marcador|location pin
📎 clipe anexo|paperclip attachment
🔗 link corrente|link chain
📝 nota anotacao memorando|memo note
📄 documento pagina|page document
📃 pagina|page curl
📑 abas marcadores|bookmark tabs
📋 prancheta lista|clipboard
📚 livros biblioteca|books library
📖 livro aberto|open book
📓 caderno|notebook
📒 caderno razao|ledger
📔 caderno capa|notebook cover
🗒️ bloco de notas|spiral notepad
🗂️ pastas indice|card index dividers
📁 pasta|folder
📂 pasta aberta|open folder
🗃️ arquivo caixa|file box
🗄️ arquivo gaveta|file cabinet
📅 calendario data|calendar date
📆 calendario|tear off calendar
🗓️ agenda planejamento|spiral calendar planner
⏰ despertador alarme|alarm clock
⏳ ampulheta tempo|hourglass time
🕐 relogio hora|clock hour
📊 grafico barras|bar chart
📈 grafico subindo crescimento|chart up growth
📉 grafico descendo queda|chart down
💰 dinheiro saco|money bag
💵 dinheiro dolar nota|dollar cash
💳 cartao credito|credit card
🏦 banco financeiro|bank
🧾 recibo nota fiscal|receipt invoice
🛒 carrinho compras|cart shopping
🏷️ etiqueta preco|label tag price
📦 caixa pacote entrega|package box
🚚 caminhao entrega|truck delivery
✅ feito concluido check|check done
☑️ marcado|checked box
❌ erro cancelar|cross error
⚠️ aviso atencao|warning alert
❗ importante exclamacao|exclamation important
❓ pergunta duvida|question
ℹ️ informacao|info
🔒 trancado seguro|lock secure
🔓 destrancado aberto|unlock
🔑 chave|key
🔔 sino notificacao|bell notification
🔍 lupa busca|search magnifier
⚙️ engrenagem configuracao|gear settings
🛠️ ferramentas|tools
🔧 chave inglesa ferramenta|wrench
🔨 martelo|hammer
🧰 caixa de ferramentas|toolbox
🧱 tijolo parede obra|brick wall
🏗️ construcao obra guindaste|construction crane
🏠 casa|house home
🏢 predio escritorio empresa|office building
🏭 fabrica industria|factory
🏛️ prefeitura publico|classical building
🏥 hospital saude|hospital
🏫 escola|school
🏗 obra|building construction
⛑️ capacete seguranca|helmet safety
📐 esquadro projeto engenharia|triangular ruler engineering
📏 regua medida|ruler measure
✏️ lapis|pencil
🖊️ caneta|pen
🖋️ caneta tinteiro|fountain pen
🖍️ giz de cera|crayon
🎨 arte paleta design|art palette design
🖼️ quadro imagem|framed picture image
📷 camera foto|camera photo
🎥 filmadora video|movie camera video
🎬 claquete cinema|clapper film
🎵 musica nota|music note
🎧 fone audio|headphones
🎤 microfone|microphone
💻 notebook computador|laptop computer
🖥️ computador desktop|desktop computer
⌨️ teclado|keyboard
🖱️ mouse|mouse
📱 celular telefone|phone mobile
☎️ telefone fixo|telephone
📧 email|email
✉️ carta envelope|envelope mail
📢 megafone anuncio|loudspeaker announce
💬 mensagem conversa|speech balloon chat
🌐 globo internet web|globe web
🌍 mundo terra|world earth
🗺️ mapa|map
🧭 bussola|compass
🌱 planta broto|seedling plant
🌳 arvore|tree
🌸 flor|flower blossom
🌞 sol dia|sun day
🌙 lua noite|moon night
☀️ sol|sun
☁️ nuvem|cloud
🌧️ chuva|rain
❄️ neve frio|snow cold
🌈 arco-iris|rainbow
🍎 maca fruta|apple fruit
🍕 pizza|pizza
🍔 hamburguer|burger
☕ cafe|coffee
🍺 cerveja|beer
🚗 carro|car
✈️ aviao viagem|airplane travel
🚲 bicicleta|bicycle
🐶 cachorro|dog
🐱 gato|cat
🦊 raposa|fox
🧩 quebra-cabeca peca|puzzle
🎲 dado jogo|dice game
♟️ xadrez estrategia|chess strategy
🔖 marcador de livro|bookmark
💼 maleta trabalho|briefcase work
🧪 teste experimento|test tube experiment
🔬 microscopio|microscope
🏁 bandeira chegada|finish flag
🚧 em construcao|construction sign
🔄 atualizar repetir|refresh repeat
➕ mais adicionar|plus add
➖ menos|minus
➡️ seta direita|right arrow
⬆️ seta cima|up arrow
🔴 circulo vermelho|red circle
🟠 circulo laranja|orange circle
🟡 circulo amarelo|yellow circle
🟢 circulo verde|green circle
🔵 circulo azul|blue circle
🟣 circulo roxo|purple circle
⚫ circulo preto|black circle
⚪ circulo branco|white circle`;

export const EMOJIS = E.split('\n').map(l => {
  const sp = l.indexOf(' ');
  const emoji = l.slice(0, sp), [pt, en = ''] = l.slice(sp + 1).split('|');
  return { e: emoji, n: (pt + ' ' + en).trim() };
});

const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const EMOJI_IDX = EMOJIS.map(x => ({ ...x, k: norm(x.n) }));
export function searchEmojis(q, limit = 60) {
  q = norm(q || '').trim();
  if (!q) return EMOJIS.slice(0, limit);
  const out = [], rest = [];
  for (const x of EMOJI_IDX) {
    const words = x.k.split(' ');
    if (words.some(w => w.startsWith(q))) out.push(x); else if (x.k.includes(q)) rest.push(x);
  }
  return [...out, ...rest].slice(0, limit);
}

export function emojiPicker(anchorEl, onPick, opts = {}) {
  let pop;
  const grid = el('div', { class: 'ep-grid' });
  const pick = e => { pop.close(); onPick(e); };
  const fill = q => {
    grid.replaceChildren();
    const res = searchEmojis(q, 200);
    if (!res.length) grid.append(el('div', { class: 'ep-empty' }, 'Nenhum emoji encontrado'));
    for (const x of res) grid.append(el('button', { class: 'ep-e', type: 'button', title: x.n.split(' ')[0], on: { click: () => pick(x.e) } }, x.e));
  };
  const input = el('input', { class: 'ep-search', placeholder: 'Buscar emoji…', spellcheck: 'false', on: { input: () => fill(input.value) } });
  const body = el('div', { class: 'ep' },
    el('div', { class: 'ep-top' }, input,
      el('button', { class: 'btn btn-sm', type: 'button', on: { click: () => pick(EMOJIS[Math.floor(Math.random() * EMOJIS.length)].e) } }, 'Aleatório'),
      opts.noRemove ? null : el('button', { class: 'btn btn-sm', type: 'button', on: { click: () => pick('') } }, 'Remover')),
    grid,
    el('div', { class: 'ep-foot' }, 'Dica: Win + . abre todos os emojis do sistema'));
  fill('');
  pop = popover(anchorEl, body, { placement: opts.placement || 'bottom-start', className: 'pop-ep' });
  setTimeout(() => input.focus(), 30);
  return pop;
}

// ---------------------------------------------------------------- arrastar com ponteiro (não depende do DnD HTML5, que o Tauri pode bloquear no Windows)
// startDrag(downEvent, { ghost: Element|null, onMove(ev, moved), onEnd(ev, moved), onCancel() })
export function startDrag(down, { ghost, onMove, onEnd, onCancel, threshold = 4 } = {}) {
  const sx = down.clientX, sy = down.clientY;
  let moved = false, g = null, ended = false;
  const move = e => {
    if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < threshold) return;
    if (!moved) {
      moved = true;
      document.body.classList.add('dragging');
      if (ghost) { g = ghost.cloneNode(true); g.classList.add('drag-ghost'); g.style.width = ghost.offsetWidth + 'px'; document.body.append(g); }
    }
    if (g) g.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 6}px)`;
    onMove && onMove(e, moved);
  };
  const cleanup = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); window.removeEventListener('blur', up); window.removeEventListener('keydown', key, true);
    document.body.classList.remove('dragging'); g && g.remove();
  };
  const up = e => { if (ended) return; ended = true; cleanup(); onEnd && onEnd(e, moved); };
  const key = e => { if (e.key === 'Escape') { ended = true; cleanup(); onCancel && onCancel(); } };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); window.addEventListener('blur', up); window.addEventListener('keydown', key, true);
}

// ícone de página: emoji ou ícone padrão por tipo
export function pageIcon(p, size = 18) {
  if (p && p.icon) return el('span', { class: 'pg-emoji', style: { fontSize: Math.round(size * 0.88) + 'px', width: size + 'px', height: size + 'px' } }, p.icon);
  return icon(p && p.kind === 'database' ? 'table' : p && p.kind === 'dashboard' ? 'dashboard' : p && p.kind === 'folder' ? 'folder' : p && p.kind === 'canvas' ? 'canvas' : 'doc', size);
}
