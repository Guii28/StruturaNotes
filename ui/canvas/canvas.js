// Canvas infinito: imagens, cartões de texto, páginas e setas.
// Leve de propósito: só o que está perto da tela existe no DOM, o quadro se move como uma peça só
// (transform) e cada imagem usa a miniatura até alguém chegar perto.
import { api, on } from '../api.js';
import { el, icon, menu, popover, toast, debounce, pageIcon, COLORS } from '../ui.js';
import { THUMB_SIDE, THUMB_FROM } from './optimize.worker.js';

const NS = 'http://www.w3.org/2000/svg';
const ZMIN = .05, ZMAX = 4, CELL = 24, UNDO_MAX = 200;
const DIR = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const svg = (tag, cls) => { const n = document.createElementNS(NS, tag); if (cls) n.setAttribute('class', cls); return n; };

// ---------------------------------------------------------------- otimizador (worker sob demanda)
let worker = null, jobs = new Map(), jobSeq = 0, workerIdle;
async function optimizeFile(file) {
  // SVG não decodifica no worker: vira bitmap aqui
  let bitmap;
  if (file.type === 'image/svg+xml') {
    const url = URL.createObjectURL(file), im = new Image();
    try {
      im.src = url; await im.decode();
      const k = 1600 / Math.max(im.naturalWidth || 800, im.naturalHeight || 600);
      bitmap = await createImageBitmap(im, { resizeWidth: Math.round((im.naturalWidth || 800) * k), resizeHeight: Math.round((im.naturalHeight || 600) * k) });
    } finally { URL.revokeObjectURL(url); }
  }
  clearTimeout(workerIdle);
  if (!worker) {
    worker = new Worker(new URL('./optimize.worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const j = jobs.get(data.id); jobs.delete(data.id); if (j) data.err ? j.no(new Error(data.err)) : j.ok(data.ok); };
    worker.onerror = e => { for (const j of jobs.values()) j.no(new Error(e.message || 'otimizador')); jobs.clear(); worker.terminate(); worker = null; };
  }
  const id = ++jobSeq;
  try {
    return await new Promise((ok, no) => { jobs.set(id, { ok, no }); worker.postMessage({ id, file, bitmap }, bitmap ? [bitmap] : []); });
  } finally {
    // encerra depois de um tempo parado: devolve a memória usada na compressão
    clearTimeout(workerIdle);
    workerIdle = setTimeout(() => { if (worker && !jobs.size) { worker.terminate(); worker = null; } }, 3000);
  }
}

// ---------------------------------------------------------------- imagens vivas
// Cada imagem recriada vira uma cópia nova na placa de vídeo, e a antiga demora a sair (medido: +40 MB por ida e volta).
// Guardar uma referência por endereço faz o navegador reaproveitar a mesma cópia. As mais antigas saem da lista.
const live = new Map(), LIVE_MAX = 150;
function hold(url) {
  let im = live.get(url);
  if (im) live.delete(url); else { im = new Image(); im.decoding = 'async'; im.src = url; }
  live.set(url, im);
  if (live.size > LIVE_MAX) live.delete(live.keys().next().value);
}
/** Tamanhos em que a imagem cheia é aberta: o menor que cobre o que a tela mostra. */
const HI = [800, 1200, 1600, 2400, 3600, 8000];

// Foto cheia pintada do jeito comum fica num cache interno do navegador que só cresce (medido: +130 MB a cada 12 fotos).
// Passando por uma textura nossa, a memória volta assim que a foto fecha. Um só contexto serve para todas.
let gpu = null, gpuIdle;
function toGpu(bmp) {
  clearTimeout(gpuIdle); gpuIdle = setTimeout(closeGpu, 1500);   // parou de abrir fotos: devolve os buffers
  try {
    if (!gpu || gpu.gl.isContextLost()) {
      const c = new OffscreenCanvas(1, 1), gl = c.getContext('webgl', { antialias: false, depth: false, stencil: false });
      if (!gl) return bmp;
      const p = gl.createProgram();
      for (const [t, src] of [[gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 u;void main(){u=vec2(a.x,1.-a.y);gl_Position=vec4(a*2.-1.,0,1);}'], [gl.FRAGMENT_SHADER, 'precision highp float;uniform sampler2D t;varying vec2 u;void main(){gl_FragColor=texture2D(t,u);}']]) {
        const h = gl.createShader(t); gl.shaderSource(h, src); gl.compileShader(h); gl.attachShader(p, h);
      }
      gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return bmp;
      gl.useProgram(p); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gpu = { c, gl, max: gl.getParameter(gl.MAX_TEXTURE_SIZE) };
    }
    const { c, gl, max } = gpu, w = bmp.width, h = bmp.height;
    if (w > max || h > max) return bmp;
    c.width = w; c.height = h; gl.viewport(0, 0, w, h);
    if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) return bmp;
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.deleteTexture(t);
    if (gl.getError()) return bmp;
    const out = c.transferToImageBitmap(); c.width = c.height = 1; bmp.close();
    return out;
  } catch (e) { console.warn('foto sem textura própria:', e); return bmp; }
}
function closeGpu() { clearTimeout(gpuIdle); if (gpu) { gpu.gl.getExtension('WEBGL_lose_context')?.loseContext(); gpu = null; } }

// ---------------------------------------------------------------- canvas
/** opts: patch(fn(page)) grava; navigate(id); pages() lista de páginas; page(id). */
export function mountCanvas(host, page, opts) {
  const c0 = page.content && !Array.isArray(page.content) ? page.content : {};
  // os objetos nunca são alterados no lugar: mudar = trocar por outro (o desfazer compara referências)
  const nodes = new Map((c0.nodes || []).map(n => [n.id, n]));
  const edges = new Map((c0.edges || []).filter(e => nodes.has(e.fromNode) && nodes.has(e.toNode)).map(e => [e.id, e]));
  const links = new Map();                       // nó -> setas ligadas a ele
  const nEl = new Map(), eEl = new Map();        // só o que está no DOM agora
  const sel = new Set();
  let V = { x: 0, y: 0, z: 1 }, vw = 1, vh = 1, left = 0, top = 0;
  let dead = false, dirty = false, editing = null, hover = null, drag = false, space = false, importing = 0;
  let mouse = null;

  const link = e => { for (const k of [e.fromNode, e.toNode]) { if (!links.has(k)) links.set(k, new Set()); links.get(k).add(e.id); } };
  const unlink = e => { for (const k of [e.fromNode, e.toNode]) links.get(k)?.delete(e.id); };
  edges.forEach(link);

  // ---------- casca
  const grid = el('div', { class: 'cv-grid' });
  const gEdges = svg('svg', 'cv-edges');
  const hd = el('div', { class: 'cv-hd', hidden: true }, ...['top', 'right', 'bottom', 'left', 'size'].map(s => el('i', { dataset: { s } })));
  const world = el('div', { class: 'cv-world' }, gEdges, hd);
  const tip = el('div', { class: 'cv-tip' }, el('b', {}, 'Canvas vazio'), 'Cole ou arraste imagens para cá, ou clique duas vezes para escrever');
  const pct = el('button', { class: 'pct', title: 'Voltar a 100% (Ctrl+0)', on: { click: () => zoomTo(1) } });
  const bUndo = el('button', { class: 'icon-btn', title: 'Desfazer (Ctrl+Z)', on: { click: () => undo() } }, icon('undo', 17));
  const bRedo = el('button', { class: 'icon-btn', title: 'Refazer (Ctrl+Y)', on: { click: () => redo() } }, icon('redo', 17));
  const file = el('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, on: { change: () => { addImages([...file.files]); file.value = ''; } } });
  const bar = el('div', { class: 'cv-bar' },
    el('button', { class: 'btn', title: 'Novo cartão de texto', on: { click: () => newText() } }, icon('text', 16), el('span', {}, 'Texto')),
    el('button', { class: 'btn', title: 'Adicionar imagem', on: { click: () => file.click() } }, icon('image', 16), el('span', {}, 'Imagem')),
    el('button', { class: 'btn', title: 'Adicionar uma página do app', on: { click: e => pickPage(e.currentTarget) } }, icon('doc', 16), el('span', {}, 'Página')),
    el('div', { class: 'sep' }), bUndo, bRedo, el('div', { class: 'sep' }),
    el('button', { class: 'icon-btn', title: 'Afastar', on: { click: () => zoomTo(V.z / 1.25) } }, icon('minus', 16)), pct,
    el('button', { class: 'icon-btn', title: 'Aproximar', on: { click: () => zoomTo(V.z * 1.25) } }, icon('plus', 16)),
    el('button', { class: 'icon-btn', title: 'Ver tudo (Shift+1)', on: { click: () => fit() } }, icon('fit', 17)), file);
  const root = el('div', { class: 'cv', tabindex: '0', 'aria-label': 'Canvas' }, grid, world, tip, bar);
  host.append(root);

  const toWorld = (cx, cy) => ({ x: (cx - left - V.x) / V.z, y: (cy - top - V.y) / V.z });
  const center = () => toWorld(left + vw / 2, top + vh / 2);

  // ---------- quadro: no máximo uma pintura por frame
  let raf = 0, lastZ = 0, idleT = 0, moving = false;
  const schedule = () => { if (!raf && !dead) raf = requestAnimationFrame(frame); };
  function frame() {
    raf = 0; if (dead) return;
    world.style.transform = `translate3d(${V.x}px,${V.y}px,0) scale(${V.z})`;
    let s = CELL * V.z; while (s < 16) s *= 2;
    if (V.z !== lastZ) {
      lastZ = V.z; grid.style.backgroundSize = `${s}px ${s}px`; grid.style.width = vw + s * 2 + 'px'; grid.style.height = vh + s * 2 + 'px';
      pct.textContent = Math.round(V.z * 100) + '%'; hd.style.setProperty('--iz', 1 / V.z);
    }
    grid.style.transform = `translate3d(${((V.x % s) + s) % s - s}px,${((V.y % s) + s) % s - s}px,0)`;
    cull();
  }
  function viewMoved() {
    moving = true; clearTimeout(idleT); idleT = setTimeout(settle, 140);
    schedule();
  }
  function settle() {   // parou de mexer: as imagens escolhem a resolução certa
    moving = false;
    for (const [id, o] of nEl) if (o.img) pickRes(nodes.get(id), o);
    try { localStorage.setItem('sn-cv:' + page.id, JSON.stringify([Math.round(V.x), Math.round(V.y), +V.z.toFixed(4)])); } catch { /* */ }
  }

  /** Monta o que entrou na área visível (com folga) e desmonta o que saiu. */
  function cull() {
    const px = vw * .35 / V.z, py = vh * .35 / V.z;
    const x0 = -V.x / V.z - px, y0 = -V.y / V.z - py, x1 = (vw - V.x) / V.z + px, y1 = (vh - V.y) / V.z + py;
    for (const n of nodes.values()) {
      const vis = n.x < x1 && n.y < y1 && n.x + n.width > x0 && n.y + n.height > y0;
      if (vis || editing === n.id) { if (!nEl.has(n.id)) mountNode(n); } else if (nEl.has(n.id)) dropNode(n.id);
    }
    for (const e of edges.values()) {
      const a = nodes.get(e.fromNode), b = nodes.get(e.toNode), m = 220;
      const vis = Math.min(a.x, b.x) - m < x1 && Math.min(a.y, b.y) - m < y1 && Math.max(a.x + a.width, b.x + b.width) + m > x0 && Math.max(a.y + a.height, b.y + b.height) + m > y0;
      if (vis) { if (!eEl.has(e.id)) mountEdge(e); } else if (eEl.has(e.id)) dropEdge(e.id);
    }
  }

  // ---------- nós
  function mountNode(n) {
    const o = { el: el('div', { class: 'cv-n', dataset: { id: n.id } }) };
    nEl.set(n.id, o);
    if (n.type === 'image') { o.img = el('img', { alt: '', draggable: 'false', decoding: 'async' }); o.el.append(o.img); }
    else o.el.append(el('div', { class: 'cv-tint' }), o.body = el('div', { class: n.type === 'page' ? 'cv-pg' : 'cv-text' }));
    paintNode(n); if (o.img) pickRes(n, o);
    world.append(o.el);
  }
  function dropNode(id) {
    const o = nEl.get(id); nEl.delete(id); if (!o) return;
    if (o.img) { o.want = null; dropHi(o); }
    o.el.remove();
    if (hover === id) setHover(null);
  }
  function paintNode(n) {
    const o = nEl.get(n.id); if (!o) return;
    const s = o.el.style, old = o.n; o.n = n;
    if (!old || old.x !== n.x || old.y !== n.y) s.transform = `translate(${n.x}px,${n.y}px)`;
    if (!old || old.width !== n.width || old.height !== n.height) { s.width = n.width + 'px'; s.height = n.height + 'px'; }
    if (!old || old.o !== n.o) s.zIndex = n.o || 0;
    if (!old || old.color !== n.color) {
      if (n.color) { s.setProperty('--cc', `var(--c-${n.color})`); s.setProperty('--cb', `var(--c-${n.color}-bg)`); } else { s.removeProperty('--cc'); s.removeProperty('--cb'); }
    }
    o.el.className = 'cv-n' + (n.type === 'image' ? ' img' : '') + (n.color ? ' col' : '') + (sel.has(n.id) ? ' sel' : '');
    if (n.type === 'text' && (!old || old.text !== n.text)) o.body.textContent = n.text || '';
    if (n.type === 'page' && (!old || old.page !== n.page)) paintPage(n, o);
    if (hover === n.id) placeHover(n);
  }
  function paintPage(n, o) {
    const p = opts.page(n.page);
    o.body.classList.toggle('gone', !p);
    o.body.replaceChildren(...(p ? [pageIcon(p, 20), el('span', {}, p.title || 'Sem título')] : [el('span', {}, 'Página excluída')]));
  }
  /** A miniatura fica sempre. De perto, a imagem cheia é aberta já no tamanho da tela e fechada ao sair:
   *  a memória depende do que se vê, não de quantas fotos existem. */
  function pickRes(n, o) {
    if (!o.img.getAttribute('src')) { const url = api.assetUrl(n.asset, true); hold(url); o.img.src = url; }
    if (moving) return;                        // só decide parado
    const side = Math.max(n.iw || 1600, n.ih || 1600), need = Math.max(n.width, n.height) * V.z * devicePixelRatio;
    const x = n.x * V.z + V.x, y = n.y * V.z + V.y, onScreen = x < vw && y < vh && x + n.width * V.z > 0 && y + n.height * V.z > 0;
    const want = side > THUMB_FROM && onScreen && need > THUMB_SIDE * 1.2 ? Math.min(side, HI.find(v => v >= need * .95) || side) : 0;
    if (o.want === want) return;
    o.want = want;
    if (!want) { dropHi(o); return; }
    (async () => {
      const blob = await (await fetch(api.assetUrl(n.asset))).blob();
      if (o.want !== want) return;
      const k = want / side, bmp = await createImageBitmap(blob, k < 1 ? { resizeWidth: Math.round(n.iw * k), resizeHeight: Math.round(n.ih * k), resizeQuality: 'high' } : undefined);
      if (o.want !== want) { bmp.close(); return; }
      const c = el('canvas'); c.width = bmp.width; c.height = bmp.height;
      c.getContext('bitmaprenderer').transferFromImageBitmap(toGpu(bmp));
      dropHi(o); o.hi = c; o.img.after(c);
    })().catch(e => { console.error(e); if (o.want === want) o.want = null; });
  }
  function dropHi(o) { if (o.hi) { o.hi.width = o.hi.height = 0; o.hi.remove(); o.hi = null; } }
  const setNode = (id, f) => { const n = { ...nodes.get(id), ...f }; nodes.set(id, n); paintNode(n); for (const e of links.get(id) || []) paintEdge(edges.get(e)); };
  const maxO = () => { let m = 0; for (const n of nodes.values()) if ((n.o || 0) > m) m = n.o; return m; };
  function addNode(n) { n = { id: api.uid(), o: maxO() + 1, ...n, x: Math.round(n.x), y: Math.round(n.y) }; nodes.set(n.id, n); return n; }

  // ---------- setas
  const anchor = (n, s) => s === 'top' ? [n.x + n.width / 2, n.y] : s === 'bottom' ? [n.x + n.width / 2, n.y + n.height] : s === 'left' ? [n.x, n.y + n.height / 2] : [n.x + n.width, n.y + n.height / 2];
  function curve(a, sa, b, sb) {
    const [dx, dy] = DIR[sa] || DIR.right, [ex, ey] = DIR[sb] || DIR.left;
    const tx = b[0] + ex * 10, ty = b[1] + ey * 10;    // a linha para na base da ponta
    const d = clamp(Math.hypot(tx - a[0], ty - a[1]) / 2, 24, 180);
    const c1 = [a[0] + dx * d, a[1] + dy * d], c2 = [tx + ex * d, ty + ey * d];
    return {
      line: `M${a[0]} ${a[1]}C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${tx} ${ty}`,
      head: `M${b[0]} ${b[1]}L${tx + ey * 6} ${ty + ex * 6}L${tx - ey * 6} ${ty - ex * 6}Z`,
      mid: [(a[0] + 3 * c1[0] + 3 * c2[0] + tx) / 8, (a[1] + 3 * c1[1] + 3 * c2[1] + ty) / 8],
    };
  }
  const nearSide = (n, p) => {
    const d = { left: Math.abs(p.x - n.x), right: Math.abs(p.x - n.x - n.width), top: Math.abs(p.y - n.y), bottom: Math.abs(p.y - n.y - n.height) };
    return Object.keys(d).reduce((a, b) => d[b] < d[a] ? b : a);
  };
  function mountEdge(e) {
    const o = { g: svg('g'), ln: svg('path', 'ln'), hd: svg('path', 'hd'), hit: svg('path', 'hit') };
    o.g.dataset.eid = e.id; o.g.append(o.ln, o.hd, o.hit); gEdges.append(o.g);
    eEl.set(e.id, o); paintEdge(e);
  }
  function dropEdge(id) { const o = eEl.get(id); if (!o) return; eEl.delete(id); o.g.remove(); o.lb && o.lb.remove(); }
  function paintEdge(e) {
    const o = e && eEl.get(e.id); if (!o) return;
    const a = nodes.get(e.fromNode), b = nodes.get(e.toNode); if (!a || !b) return;
    const c = curve(anchor(a, e.fromSide), e.fromSide, anchor(b, e.toSide), e.toSide);
    o.ln.setAttribute('d', c.line); o.hit.setAttribute('d', c.line); o.hd.setAttribute('d', c.head);
    o.g.setAttribute('class', 'cv-e' + (sel.has(e.id) ? ' sel' : ''));
    if (e.color) o.g.style.setProperty('--cc', `var(--c-${e.color})`); else o.g.style.removeProperty('--cc');
    if (e.label || o.typing) {
      if (!o.lb) { o.lb = el('div', { class: 'cv-lb', dataset: { eid: e.id } }); world.append(o.lb); }
      if (!o.typing && o.lb.textContent !== e.label) o.lb.textContent = e.label;
      o.lb.style.transform = `translate(${c.mid[0]}px,${c.mid[1]}px) translate(-50%,-50%)`;
    } else if (o.lb) { o.lb.remove(); o.lb = null; }
  }

  // ---------- desfazer: guarda só o que mudou, não cópias do quadro
  let baseN = new Map(nodes), baseE = new Map(edges), done = [], undone = [];
  const diff = (a, b) => { const out = []; for (const [k, v] of b) if (a.get(k) !== v) out.push([k, a.get(k), v]); for (const [k, v] of a) if (!b.has(k)) out.push([k, v, undefined]); return out; };
  function commit() {
    const n = diff(baseN, nodes), e = diff(baseE, edges);
    if (n.length || e.length) {
      done.push({ n, e }); if (done.length > UNDO_MAX) done.shift(); undone = [];
      baseN = new Map(nodes); baseE = new Map(edges); touched();
    }
    refresh();
  }
  function touched() { dirty = true; save(); }
  function step(from, to, i) {
    stopEdit(); const s = from.pop(); if (!s) return; to.push(s);
    for (const [k, ...v] of s.e) { const cur = edges.get(k), nx = v[i]; if (cur) unlink(cur); dropEdge(k); if (nx) { edges.set(k, nx); link(nx); } else { edges.delete(k); sel.delete(k); } }
    for (const [k, ...v] of s.n) { const nx = v[i]; if (nx) { nodes.set(k, nx); paintNode(nx); for (const e of links.get(k) || []) paintEdge(edges.get(e)); } else { nodes.delete(k); dropNode(k); sel.delete(k); } }
    baseN = new Map(nodes); baseE = new Map(edges); touched(); refresh();
  }
  const undo = () => step(done, undone, 0), redo = () => step(undone, done, 1);
  function refresh() { tip.hidden = nodes.size > 0; bUndo.disabled = !done.length; bRedo.disabled = !undone.length; for (const [id, o] of nEl) if (o.img) pickRes(nodes.get(id), o); schedule(); }

  const write = () => { if (!dirty) return; dirty = false; const content = { nodes: [...nodes.values()], edges: [...edges.values()] }; opts.patch(p => { p.content = content; }); };
  const save = debounce(write, 400);

  // ---------- seleção
  function select(ids, add = false) {
    const prev = [...sel]; if (!add) sel.clear(); ids.forEach(i => sel.add(i));
    for (const i of new Set([...prev, ...sel])) { if (nodes.has(i)) paintNode(nodes.get(i)); else if (edges.has(i)) paintEdge(edges.get(i)); }
  }
  const selNodes = () => [...sel].filter(i => nodes.has(i));
  function remove(ids) {
    for (const i of ids) {
      if (nodes.has(i)) { for (const e of [...(links.get(i) || [])]) { unlink(edges.get(e)); edges.delete(e); dropEdge(e); sel.delete(e); } nodes.delete(i); dropNode(i); }
      else if (edges.has(i)) { unlink(edges.get(i)); edges.delete(i); dropEdge(i); }
      sel.delete(i);
    }
    commit();
  }
  function paint(ids, color) {
    for (const i of ids) { if (nodes.has(i)) setNode(i, { color }); else if (edges.has(i)) { const e = { ...edges.get(i), color }; edges.set(i, e); paintEdge(e); } }
    commit();
  }
  const pack = ids => ({ nodes: ids.map(i => nodes.get(i)), edges: [...edges.values()].filter(e => ids.includes(e.fromNode) && ids.includes(e.toNode)) });
  function unpack(d, at) {
    if (!d.nodes || !d.nodes.length) return;
    const b = bounds(d.nodes), map = new Map(), dx = at ? at.x - (b.x0 + b.x1) / 2 : 30, dy = at ? at.y - (b.y0 + b.y1) / 2 : 30;
    for (const n of d.nodes) map.set(n.id, addNode({ ...n, id: api.uid(), o: maxO() + 1, x: n.x + dx, y: n.y + dy }).id);
    for (const e of d.edges || []) { const x = { ...e, id: api.uid(), fromNode: map.get(e.fromNode), toNode: map.get(e.toNode) }; edges.set(x.id, x); link(x); }
    commit(); frame(); select([...map.values()]);
  }

  // ---------- criar
  function newText(at, text = '', edit = true) {
    at ||= center();
    const n = addNode({ type: 'text', text, x: at.x - 120, y: at.y - 40, width: 240, height: 80 });
    commit(); frame(); select([n.id]); fitText(n.id); if (edit) startEdit(n.id, true); return n;
  }
  const IMG = f => f && (/^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(f.name || ''));
  /** Uma imagem de cada vez: o pico de memória é o de uma só, não o de todas. */
  async function addImages(files, at) {
    const imgs = files.filter(IMG);
    if (!imgs.length) { if (files.length) toast('Só dá para colocar imagens no canvas'); return; }
    at ||= center(); importing++; root.classList.add('cv-busy');
    if (imgs.length > 2) toast(`Otimizando ${imgs.length} imagens…`);
    const cols = Math.ceil(Math.sqrt(imgs.length)), ids = []; let x = at.x, y = at.y, rowH = 0, bad = 0;
    for (const [i, f] of imgs.entries()) {
      try {
        const r = await optimizeFile(f), asset = api.uid();
        await api.saveAsset({ id: asset, mime: r.mime, thumbMime: r.thumbMime, w: r.w, h: r.h, full: r.full, thumb: r.thumb });
        const k = Math.min(1, 360 / r.w, 480 / r.h), w = Math.max(24, Math.round(r.w * k)), h = Math.max(24, Math.round(r.h * k));
        if (i && i % cols === 0) { x = at.x; y += rowH + 24; rowH = 0; }
        const one = imgs.length === 1;
        const n = { type: 'image', asset, iw: r.w, ih: r.h, x: one ? x - w / 2 : x, y: one ? y - h / 2 : y, width: w, height: h };
        x += w + 24; rowH = Math.max(rowH, h);
        if (dead) opts.patch(p => { (p.content.nodes ||= []).push({ id: api.uid(), o: 1e6 + i, ...n }); });   // saiu da página no meio: não perde a imagem
        else { ids.push(addNode(n).id); commit(); }
      } catch (e) { console.error(e); bad++; }
    }
    importing--; if (!dead) { if (!importing) root.classList.remove('cv-busy'); frame(); select(ids); }
    if (bad) toast(bad === 1 ? 'Não foi possível abrir uma imagem' : `Não foi possível abrir ${bad} imagens`);
  }
  function pickPage(btn, at) {
    const inp = el('input', { placeholder: 'Buscar página…' }), list = el('div');
    const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const paintList = () => {
      const q = norm(inp.value), ps = opts.pages().filter(p => p.id !== page.id && norm(p.title).includes(q)).slice(0, 40);
      list.replaceChildren(...(ps.length ? ps.map(p => el('button', { class: 'menu-item', on: { click: () => {
        pop.close(); const c = at || center(), n = addNode({ type: 'page', page: p.id, x: c.x - 120, y: c.y - 28, width: 240, height: 56 }); commit(); frame(); select([n.id]);
      } } }, pageIcon(p, 16), el('span', { class: 'menu-lb' }, p.title || 'Sem título'))) : [el('div', { class: 'menu-title' }, 'Nada encontrado')]));
    };
    inp.addEventListener('input', paintList);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') list.querySelector('button')?.click(); });
    paintList();
    const pop = popover(btn, el('div', { class: 'cv-pick' }, inp, list), { placement: 'top-center' });
    setTimeout(() => inp.focus(), 30);
  }

  // ---------- editar texto
  function fitText(id) {   // o cartão cresce com o texto, nunca encolhe sozinho
    const o = nEl.get(id), t = o && (o.ta || o.body); if (!t) return;
    if (t.scrollHeight > nodes.get(id).height) setNode(id, { height: Math.ceil(t.scrollHeight) + 4 });
  }
  function startEdit(id) {
    const n = nodes.get(id), o = nEl.get(id); if (!n || !o || n.type !== 'text') return;
    stopEdit(); editing = id; setHover(null);
    o.ta = el('textarea', { spellcheck: 'true' }); o.ta.value = n.text || ''; o.body.hidden = true; o.el.append(o.ta);
    o.ta.addEventListener('input', () => { setNode(id, { text: o.ta.value }); fitText(id); dirty = true; save(); });
    o.ta.addEventListener('blur', stopEdit);
    o.ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); stopEdit(); root.focus(); } });
    o.ta.focus(); o.ta.setSelectionRange(o.ta.value.length, o.ta.value.length);
  }
  function stopEdit() {
    const id = editing; if (!id) return; editing = null;
    const o = nEl.get(id); if (o && o.ta) { const t = o.ta; o.ta = null; o.body.hidden = false; t.remove(); }
    commit();
  }
  function editLabel(id) {
    const e = edges.get(id), o = eEl.get(id); if (!e || !o || o.typing) return;
    o.typing = true; paintEdge(e);
    const inp = el('input', { placeholder: 'Texto da seta' }); inp.value = e.label || ''; o.lb.replaceChildren(inp);
    let ended = false;
    const end = ok => {
      if (ended) return; ended = true; o.typing = false; inp.remove();
      const cur = edges.get(id); if (!cur) return;
      const nx = ok && inp.value.trim() !== (cur.label || '') ? { ...cur, label: inp.value.trim() } : cur;
      edges.set(id, nx); if (o.lb) o.lb.textContent = ''; paintEdge(nx); commit();
    };
    inp.addEventListener('blur', () => end(true));
    inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') end(true); if (ev.key === 'Escape') end(false); });
    inp.focus();
  }

  // ---------- alças (um único conjunto, que segue o mouse)
  function placeHover(n) { hd.style.transform = `translate(${n.x}px,${n.y}px)`; hd.style.width = n.width + 'px'; hd.style.height = n.height + 'px'; }
  function setHover(id) { if (hover === id) return; hover = id; hd.hidden = !id; if (id) placeHover(nodes.get(id)); }
  root.addEventListener('pointerover', e => {
    if (drag) return;
    if (hd.contains(e.target)) return;
    const n = e.target.closest('.cv-n'); setHover(n && n.dataset.id !== editing ? n.dataset.id : null);
  });
  root.addEventListener('pointerleave', () => { if (!drag) setHover(null); mouse = null; });

  // ---------- zoom e visão
  function zoomAt(z, cx, cy) { z = clamp(z, ZMIN, ZMAX); const k = z / V.z; V = { x: cx - (cx - V.x) * k, y: cy - (cy - V.y) * k, z }; viewMoved(); }
  let anim = 0;
  function glide(to) {
    cancelAnimationFrame(anim); const from = V, t0 = performance.now(), D = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 200;
    const tick = t => { if (dead) return; const k = clamp((t - t0) / D, 0, 1), q = 1 - (1 - k) ** 3; V = { x: from.x + (to.x - from.x) * q, y: from.y + (to.y - from.y) * q, z: from.z + (to.z - from.z) * q }; viewMoved(); if (k < 1) anim = requestAnimationFrame(tick); };
    anim = requestAnimationFrame(tick);
  }
  const zoomTo = z => { z = clamp(z, ZMIN, ZMAX); const k = z / V.z; glide({ x: vw / 2 - (vw / 2 - V.x) * k, y: vh / 2 - (vh / 2 - V.y) * k, z }); };
  const bounds = list => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const n of list) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + n.width); y1 = Math.max(y1, n.y + n.height); } return { x0, y0, x1, y1 }; };
  function fitView(list) {
    if (!list.length) return { x: vw / 2, y: vh / 2, z: 1 };
    const b = bounds(list), z = clamp(Math.min((vw - 100) / (b.x1 - b.x0), (vh - 170) / (b.y1 - b.y0)), ZMIN, 1.5);
    return { x: vw / 2 - (b.x0 + b.x1) / 2 * z, y: vh / 2 - (b.y0 + b.y1) / 2 * z, z };
  }
  const fit = ids => glide(fitView(ids ? ids.map(i => nodes.get(i)) : [...nodes.values()]));
  root.addEventListener('wheel', e => {
    if (e.target.closest('textarea') && !e.ctrlKey && e.target.scrollHeight > e.target.clientHeight + 2) return;
    e.preventDefault(); cancelAnimationFrame(anim);
    const m = e.deltaMode === 1 ? 32 : 1, dx = e.deltaX * m, dy = e.deltaY * m;
    if (e.ctrlKey || e.metaKey) { zoomAt(V.z * Math.exp(-clamp(dy, -120, 120) * .0022), e.clientX - left, e.clientY - top); return; }
    V = { ...V, x: V.x - (e.shiftKey && !dx ? dy : dx), y: V.y - (e.shiftKey && !dx ? 0 : dy) }; viewMoved();
  }, { passive: false });

  // ---------- arrastar
  /** Um gesto por vez; mover só anota, quem pinta é o frame. */
  function gesture(e, { move, end }) {
    drag = true; root.classList.add('cv-busy'); let q = 0, last = null, moved = false;
    const flush = () => { q = 0; if (last) { const l = last; last = null; move(l); } };
    const mv = ev => { if (ev.pointerId !== e.pointerId) return; if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4) return; moved = true; last = ev; if (!q) q = requestAnimationFrame(flush); };
    const up = ev => {
      if (ev.pointerId !== undefined && ev.pointerId !== e.pointerId) return;
      cancelAnimationFrame(q); flush(); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); removeEventListener('blur', up);
      drag = false; cleanup = null; if (!importing) root.classList.remove('cv-busy'); end && end(ev, moved);
    };
    cleanup = () => up({});
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up); addEventListener('blur', up);
  }
  let cleanup = null;
  function pan(e, onClick) {
    cancelAnimationFrame(anim); const s = V; root.classList.add('pan');
    gesture(e, { move: ev => { V = { ...s, x: s.x + ev.clientX - e.clientX, y: s.y + ev.clientY - e.clientY }; viewMoved(); }, end: (_, moved) => { root.classList.remove('pan'); if (!moved && onClick) onClick(); } });
  }
  function marquee(e) {
    const box = el('div', { class: 'cv-marq' }), a = toWorld(e.clientX, e.clientY), keep = [...sel]; root.append(box);
    gesture(e, { move: ev => {
      const b = toWorld(ev.clientX, ev.clientY), x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y), x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
      box.style.transform = `translate(${x0 * V.z + V.x}px,${y0 * V.z + V.y}px)`; box.style.width = (x1 - x0) * V.z + 'px'; box.style.height = (y1 - y0) * V.z + 'px';
      select([...keep, ...[...nodes.values()].filter(n => n.x < x1 && n.y < y1 && n.x + n.width > x0 && n.y + n.height > y0).map(n => n.id)]);
    }, end: () => box.remove() });
  }
  function moveNodes(e, id) {
    const was = sel.has(id);
    if (e.shiftKey) { if (was) { sel.delete(id); paintNode(nodes.get(id)); return; } select([id], true); } else if (!was) select([id]);
    const start = selNodes().map(i => [i, nodes.get(i)]);
    gesture(e, {
      move: ev => { const dx = Math.round((ev.clientX - e.clientX) / V.z), dy = Math.round((ev.clientY - e.clientY) / V.z); for (const [i, n] of start) setNode(i, { x: n.x + dx, y: n.y + dy }); },
      end: (_, moved) => { if (moved) commit(); else if (was && !e.shiftKey && sel.size > 1) select([id]); },
    });
  }
  function resize(e, id) {
    const s = nodes.get(id), r = s.width / s.height;
    gesture(e, { move: ev => {
      let w = s.width + (ev.clientX - e.clientX) / V.z, h = s.height + (ev.clientY - e.clientY) / V.z;
      if (s.type === 'image') { w = Math.max(w, h * r, 24, 24 * r); h = w / r; } else { w = Math.max(w, 90); h = Math.max(h, 40); }
      setNode(id, { width: Math.round(w), height: Math.round(h) });
    }, end: () => commit() });
  }
  function connect(e, id, side) {
    const g = svg('g', 'cv-e sel'), ln = svg('path', 'ln'), hp = svg('path', 'hd'); g.append(ln, hp); gEdges.append(g);
    let over = null; const from = nodes.get(id);
    const mark = t => { if (over === t) return; nEl.get(over)?.el.classList.remove('over'); over = t; nEl.get(t)?.el.classList.add('over'); };
    gesture(e, {
      move: ev => {
        const p = toWorld(ev.clientX, ev.clientY), hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.cv-n');
        mark(hit && root.contains(hit) && hit.dataset.id !== id ? hit.dataset.id : null);
        const n = over && nodes.get(over), s2 = n ? nearSide(n, p) : { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }[side];
        const c = curve(anchor(from, side), side, n ? anchor(n, s2) : [p.x, p.y], s2); ln.setAttribute('d', c.line); hp.setAttribute('d', c.head);
      },
      end: (ev, moved) => {
        g.remove(); const t = over; mark(null); if (!moved || ev.type !== 'pointerup') return;
        const p = toWorld(ev.clientX, ev.clientY); let to = t && nodes.get(t), s2;
        if (to) { s2 = nearSide(to, p); if ([...(links.get(id) || [])].some(k => edges.get(k).fromNode === id && edges.get(k).toNode === t)) { toast('Esses dois já estão ligados'); return; } }
        else {   // soltou no vazio: cria um cartão já ligado
          s2 = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' }[side];
          to = addNode({ type: 'text', text: '', width: 240, height: 80, x: p.x - (s2 === 'left' ? 0 : s2 === 'right' ? 240 : 120), y: p.y - (s2 === 'top' ? 0 : s2 === 'bottom' ? 80 : 40) });
        }
        const x = { id: api.uid(), fromNode: id, fromSide: side, toNode: to.id, toSide: s2 }; edges.set(x.id, x); link(x); commit(); frame();
        if (t) select([x.id]); else { select([to.id]); startEdit(to.id); }
      },
    });
  }

  root.addEventListener('pointerdown', e => {
    if (e.target.closest('.cv-bar, textarea, .cv-lb input')) return;
    if (drag) return;
    root.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && space)) { e.preventDefault(); pan(e); return; }
    if (e.button !== 0) return;
    const s = e.target.dataset && e.target.dataset.s;
    if (s && hover) { const id = hover; if (s === 'size') { select([id]); resize(e, id); } else connect(e, id, s); return; }
    const n = e.target.closest('.cv-n'); if (n) { moveNodes(e, n.dataset.id); return; }
    const g = e.target.closest('[data-eid]'); if (g) { const id = g.dataset.eid; if (e.shiftKey && sel.has(id)) { sel.delete(id); paintEdge(edges.get(id)); } else select([id], e.shiftKey); return; }
    if (e.shiftKey) marquee(e); else pan(e, () => select([]));
  });
  root.addEventListener('pointermove', e => { mouse = { x: e.clientX, y: e.clientY }; });
  root.addEventListener('dblclick', e => {
    if (e.target.closest('.cv-bar, textarea, input, .cv-hd')) return;
    const n = e.target.closest('.cv-n'), g = e.target.closest('[data-eid]');
    if (n) { const x = nodes.get(n.dataset.id); if (x.type === 'text') startEdit(x.id); else if (x.type === 'page') { if (opts.page(x.page)) opts.navigate(x.page); } else fit([x.id]); }
    else if (g) editLabel(g.dataset.eid); else newText(toWorld(e.clientX, e.clientY));
  });
  root.addEventListener('contextmenu', e => {
    if (e.target.closest('textarea, input')) return;
    e.preventDefault(); if (e.target.closest('.cv-bar')) return;
    const at = toWorld(e.clientX, e.clientY), t = e.target.closest('.cv-n, [data-eid]'), id = t && (t.dataset.id || t.dataset.eid), pt = { x: e.clientX, y: e.clientY };
    if (!id) {
      menu(pt, [{ label: 'Novo texto', icon: 'text', onClick: () => newText(at) }, { label: 'Imagem…', icon: 'image', onClick: () => file.click() }, { label: 'Página…', icon: 'doc', onClick: () => setTimeout(() => pickPage(pt, at), 0) }, 'sep',
        { label: 'Ver tudo', icon: 'fit', hint: 'Shift 1', onClick: () => fit() }]);
      return;
    }
    if (!sel.has(id)) select([id]);
    const ids = [...sel], x = nodes.get(id);
    menu(pt, [
      ...(x && x.type === 'page' && ids.length === 1 ? [{ label: 'Abrir página', icon: 'arrow-up-right', onClick: () => opts.navigate(x.page) }] : []),
      ...(!x && ids.length === 1 ? [{ label: 'Texto da seta', icon: 'text', onClick: () => editLabel(id) }] : []),
      { label: 'Cor…', icon: 'eye', onClick: () => setTimeout(() => menu(pt, [{ label: 'Sem cor', onClick: () => paint(ids, undefined) }, ...COLORS.map(([c, name]) => ({ label: name, icon: el('span', { style: { width: '13px', height: '13px', borderRadius: '50%', background: `var(--c-${c})` } }), onClick: () => paint(ids, c) }))]), 0) },
      ...(x ? [{ label: 'Duplicar', icon: 'plus', hint: 'Ctrl D', onClick: () => unpack(pack(selNodes())) },
        { label: 'Trazer para a frente', icon: 'sort', onClick: () => { let o = maxO(); selNodes().forEach(i => setNode(i, { o: ++o })); commit(); } }] : []),
      'sep', { label: 'Excluir', icon: 'trash', danger: true, hint: 'Del', onClick: () => remove(ids) }]);
  });

  // ---------- teclado, copiar e colar
  const mine = () => { const a = document.activeElement; return !dead && (a === root || a === document.body) && !document.querySelector('.ui-layer .modal-back:not(.out), .ui-layer .pop:not(.out)'); };
  const onKey = e => {
    if (!mine()) return;
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey; let hit = true;
    if (ctrl && k === 'z' && !e.shiftKey) undo(); else if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) redo();
    else if (ctrl && k === 'a') select([...nodes.keys()]); else if (ctrl && k === 'd') unpack(pack(selNodes()));
    else if (ctrl && k === '0') zoomTo(1); else if (ctrl && (k === '=' || k === '+')) zoomTo(V.z * 1.25); else if (ctrl && k === '-') zoomTo(V.z / 1.25);
    else if (ctrl || e.altKey) hit = false;
    else if (k === 'delete' || k === 'backspace') { if (sel.size) remove([...sel]); }
    else if (k === 'escape') select([]);
    else if (e.shiftKey && e.code === 'Digit1') fit();
    else if (k === 'enter' && selNodes().length === 1) { const n = nodes.get(selNodes()[0]); if (n.type === 'text') { if (!nEl.has(n.id)) hit = false; else startEdit(n.id); } else if (n.type === 'page') opts.navigate(n.page); }
    else if (/^arrow/.test(k) && selNodes().length) { const d = e.shiftKey ? 20 : 2, dx = k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0, dy = k === 'arrowup' ? -d : k === 'arrowdown' ? d : 0; for (const i of selNodes()) { const n = nodes.get(i); setNode(i, { x: n.x + dx, y: n.y + dy }); } nudge(); }
    else if (k === ' ') { space = true; root.classList.add('space'); }
    else hit = false;
    if (hit) { e.preventDefault(); e.stopPropagation(); }
  };
  const nudge = debounce(() => { if (!dead) commit(); }, 300);
  const onKeyUp = e => { if (e.key === ' ') { space = false; root.classList.remove('space'); } };
  const MIME = 'application/x-sn-canvas';
  const onCopy = e => {
    const ids = selNodes(); if (!mine() || !ids.length) return;
    e.preventDefault(); e.clipboardData.setData(MIME, JSON.stringify(pack(ids)));
    e.clipboardData.setData('text/plain', ids.map(i => nodes.get(i).text).filter(Boolean).join('\n\n'));
    if (e.type === 'cut') remove(ids);
  };
  const onPaste = e => {
    if (!mine()) return;
    const cd = e.clipboardData, at = mouse ? toWorld(mouse.x, mouse.y) : center(), own = cd.getData(MIME), txt = cd.getData('text/plain'), files = [...cd.files];
    e.preventDefault();
    if (own) { try { unpack(JSON.parse(own), at); } catch { /* */ } }
    else if (files.length && !txt.trim()) addImages(files, at);
    else if (txt.trim()) newText(at, txt.replace(/\r/g, '').trim(), false);
    else if (files.length) addImages(files, at);
  };
  document.addEventListener('keydown', onKey, true); document.addEventListener('keyup', onKeyUp);
  document.addEventListener('copy', onCopy); document.addEventListener('cut', onCopy); document.addEventListener('paste', onPaste);

  // ---------- soltar arquivos do Windows
  let depth = 0; const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  root.addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; root.classList.add('drop'); } });
  root.addEventListener('dragleave', () => { if (depth && !--depth) root.classList.remove('drop'); });
  root.addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  root.addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; root.classList.remove('drop'); addImages([...e.dataTransfer.files], toWorld(e.clientX, e.clientY)); });

  // cartões de página acompanham o nome da página
  const pageChanged = id => setTimeout(() => { if (dead) return; for (const [k, o] of nEl) { const n = nodes.get(k); if (n && n.type === 'page' && n.page === id) paintPage(n, o); } }, 40);
  const offs = [on('page:saved', p => { if (p.id !== page.id) pageChanged(p.id); }), on('page:deleted', pageChanged)];

  // ---------- início
  const ro = new ResizeObserver(() => { const r = root.getBoundingClientRect(); if (!r.width) return; vw = r.width; vh = r.height; left = r.left; top = r.top; lastZ = 0; schedule(); });
  const measure = () => { const r = root.getBoundingClientRect(); vw = r.width || 1; vh = r.height || 1; left = r.left; top = r.top; };
  measure();
  let saved = null; try { saved = JSON.parse(localStorage.getItem('sn-cv:' + page.id)); } catch { /* */ }
  V = Array.isArray(saved) && saved.every(Number.isFinite) && saved[2] > 0 ? { x: saved[0], y: saved[1], z: clamp(saved[2], ZMIN, ZMAX) } : fitView([...nodes.values()]);
  frame(); refresh(); ro.observe(root);
  const remeasure = setTimeout(measure, 450);   // a página entra com animação: confere a posição no fim

  return {
    flush() { if (editing) stopEdit(); save.cancel(); write(); },
    destroy() {
      if (dead) return; if (cleanup) cleanup(); if (editing) stopEdit(); nudge.cancel(); commit(); save.cancel(); write(); dead = true;
      cancelAnimationFrame(raf); cancelAnimationFrame(anim); clearTimeout(idleT); clearTimeout(remeasure); ro.disconnect(); offs.forEach(f => f());
      document.removeEventListener('keydown', onKey, true); document.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCopy); document.removeEventListener('paste', onPaste);
      for (const id of [...nEl.keys()]) dropNode(id);
      eEl.clear(); root.remove(); closeGpu();
    },
  };
}
