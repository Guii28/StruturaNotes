// Ponte com o núcleo Rust (Tauri). Fora do Tauri (abrindo ui/index.html num
// navegador) cai num armazenamento em localStorage com a MESMA interface, para
// dar para testar a interface sem compilar.

const T = window.__TAURI__;
const invoke = T ? T.core.invoke : null;

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// ---- fallback localStorage ----
const LS = {
  load() { try { return JSON.parse(localStorage.getItem('sn-db') || '{"pages":{},"rows":{},"settings":{}}'); } catch { return { pages: {}, rows: {}, settings: {} }; } },
  save(d) { localStorage.setItem('sn-db', JSON.stringify(d)); },
};
const sortFn = (a, b) => (a.sort - b.sort) || (a.created - b.created);
const mem = {
  list_pages() { return Object.values(LS.load().pages).sort(sortFn); },
  get_page({ id }) { return LS.load().pages[id] || null; },
  save_page({ page }) { const d = LS.load(); const t = Date.now(); page.created ||= t; page.updated = t; d.pages[page.id] = page; LS.save(d); return page; },
  list_trash() { return Object.values(LS.load().trash || {}).map(({ data, ...t }) => t).sort((a, b) => b.deleted - a.deleted); },
  restore_trash({ id }) {
    const d = LS.load(); const t = d.trash && d.trash[id]; if (!t) throw new Error('Item não encontrado');
    for (const p of t.data.pages) { if (p.parent_id && !d.pages[p.parent_id] && !t.data.pages.some(x => x.id === p.parent_id)) p.parent_id = null; d.pages[p.id] ||= p; }
    for (const r of t.data.rows) { if (!d.pages[r.db_id]) throw new Error('A planilha desta linha também foi excluída. Restaure a planilha primeiro.'); d.rows[r.id] ||= r; }
    delete d.trash[id]; LS.save(d); return t.data.rows;
  },
  purge_trash({ id }) { const d = LS.load(); if (id) delete (d.trash || {})[id]; else d.trash = {}; LS.save(d); },
  delete_page({ id }) {
    const d = LS.load(); const kill = new Set([id]); let grew = true;
    while (grew) { grew = false; for (const p of Object.values(d.pages)) if (p.parent_id && kill.has(p.parent_id) && !kill.has(p.id)) { kill.add(p.id); grew = true; } }
    const root = d.pages[id]; if (!root) return;
    const data = { pages: [...kill].map(k => d.pages[k]), rows: Object.values(d.rows).filter(r => kill.has(r.db_id)) };
    const info = [data.pages.length > 1 ? `${data.pages.length - 1} página(s) dentro` : '', data.rows.length ? `${data.rows.length} linha(s)` : ''].filter(Boolean).join(', ');
    (d.trash ||= {})[id] = { id, kind: 'page', title: root.title, icon: root.icon, info, deleted: Date.now(), data };
    for (const k of kill) delete d.pages[k];
    for (const r of data.rows) delete d.rows[r.id];
    LS.save(d);
  },
  list_rows({ dbId }) { return Object.values(LS.load().rows).filter(r => r.db_id === dbId).sort(sortFn); },
  get_row({ id }) { return LS.load().rows[id] || null; },
  save_row({ row }) { const d = LS.load(); const t = Date.now(); row.created ||= t; row.updated = t; d.rows[row.id] = row; LS.save(d); return row; },
  delete_row({ id }) {
    const d = LS.load(); const r = d.rows[id]; if (!r) return;
    const p = d.pages[r.db_id] || {}; let title = ''; try { title = JSON.parse(r.props).title || ''; } catch { /* */ }
    (d.trash ||= {})[id] = { id, kind: 'row', title, icon: p.icon || '', info: 'linha de ' + (p.title || ''), deleted: Date.now(), data: { pages: [], rows: [r] } };
    delete d.rows[id]; LS.save(d);
  },
  search({ q }) {
    const d = LS.load(); q = q.toLowerCase(); const out = [];
    for (const p of Object.values(d.pages)) if ((p.title + p.content).toLowerCase().includes(q)) out.push({ type: 'page', id: p.id, title: p.title, icon: p.icon, kind: p.kind });
    for (const r of Object.values(d.rows)) if ((r.props + r.content).toLowerCase().includes(q)) { const p = d.pages[r.db_id] || {}; out.push({ type: 'row', id: r.id, db_id: r.db_id, props: r.props, db_title: p.title, db_icon: p.icon }); }
    return out.slice(0, 60);
  },
  get_setting({ key }) { return LS.load().settings[key] ?? null; },
  set_setting({ key, value }) { const d = LS.load(); d.settings[key] = value; LS.save(d); },
  data_path() { return 'localStorage (modo navegador)'; },
};
// imagens do canvas no navegador: data URLs sob chaves próprias (fora do sn-db), com cache em memória
const assetCache = new Map();
const readAsset = id => {
  if (!assetCache.has(id)) { let v = null; try { v = JSON.parse(localStorage.getItem('sn-asset:' + id)); } catch { /* */ } assetCache.set(id, v); }
  return assetCache.get(id);
};
const toDataUrl = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
const writes = new Set();   // gravações em andamento (para esperar antes de fechar)
const call = async (cmd, args = {}, opts) => {
  if (!invoke) return mem[cmd](args);
  const p = invoke(cmd, args, opts);
  if (/^(save|delete|set)_/.test(cmd)) { writes.add(p); p.catch(() => {}).finally(() => writes.delete(p)); }
  return p;
};

// ---- conversão: o Rust guarda content/schema/props como texto JSON ----
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const inPage = p => p && ({ ...p, content: parse(p.content, p.kind === 'dashboard' ? { widgets: [] } : p.kind === 'canvas' ? { nodes: [], edges: [] } : []), schema: parse(p.schema, {}) });
const outPage = p => ({ ...p, content: JSON.stringify(p.content ?? []), schema: JSON.stringify(p.schema ?? {}) });
const inRow = r => r && ({ ...r, props: parse(r.props, {}), content: parse(r.content, []) });
const outRow = r => ({ ...r, props: JSON.stringify(r.props ?? {}), content: JSON.stringify(r.content ?? []) });

// ---- barramento de eventos simples: views se atualizam quando dados mudam ----
const listeners = new Map();
export function on(evt, fn) { if (!listeners.has(evt)) listeners.set(evt, new Set()); listeners.get(evt).add(fn); return () => listeners.get(evt).delete(fn); }
export function emit(evt, data) { (listeners.get(evt) || []).forEach(fn => { try { fn(data); } catch (e) { console.error(e); } }); }

export const api = {
  uid,
  isNative: !!invoke,
  /** Resolve quando não há mais nada sendo gravado. */
  async idle() { do { await Promise.allSettled([...writes]); await new Promise(r => setTimeout(r, 40)); } while (writes.size); },

  newPage(fields = {}) {
    return { id: uid(), parent_id: null, title: '', icon: '', kind: 'doc', content: [], schema: {}, sort: Date.now(), favorite: false, created: 0, updated: 0, ...fields };
  },
  newRow(dbId, props = {}) {
    return { id: uid(), db_id: dbId, props, content: [], sort: Date.now(), created: 0, updated: 0 };
  },

  async listPages() { return (await call('list_pages')).map(inPage); },
  async getPage(id) { return inPage(await call('get_page', { id })); },
  async savePage(p) { const r = inPage(await call('save_page', { page: outPage(p) })); emit('page:saved', r); return r; },
  async deletePage(id) { await call('delete_page', { id }); emit('page:deleted', id); },

  async listRows(dbId) { return (await call('list_rows', { dbId })).map(inRow); },
  async getRow(id) { return inRow(await call('get_row', { id })); },
  async saveRow(r) { const x = inRow(await call('save_row', { row: outRow(r) })); emit('row:saved', x); return x; },
  async deleteRow(id) { await call('delete_row', { id }); emit('row:deleted', id); },

  async listTrash() { return call('list_trash'); },
  async restoreTrash(id) { return (await call('restore_trash', { id })).map(inRow); },
  async purgeTrash(id = null) { return call('purge_trash', { id }); },

  /** Grava a imagem do canvas: cheia + miniatura (opcional) em binário bruto, sem base64. */
  async saveAsset({ id, mime, thumbMime = '', w, h, full, thumb = null }) {
    if (!invoke) {
      const v = { full: await toDataUrl(full), thumb: thumb ? await toDataUrl(thumb) : '' };
      localStorage.setItem('sn-asset:' + id, JSON.stringify(v)); assetCache.set(id, v); return;
    }
    const f = new Uint8Array(await full.arrayBuffer());
    const t = thumb ? new Uint8Array(await thumb.arrayBuffer()) : new Uint8Array(0);
    const body = new Uint8Array(f.length + t.length); body.set(f); body.set(t, f.length);
    return call('save_asset', body, { headers: { 'x-id': id, 'x-mime': mime, 'x-thumb-mime': thumb ? thumbMime : '', 'x-w': String(w), 'x-h': String(h), 'x-full-len': String(f.length) } });
  },
  /** URL da imagem (síncrona). Nativo: protocolo sn-asset (http://sn-asset.localhost/<id> no Windows). */
  assetUrl(id, thumb = false) {
    if (invoke) return T.core.convertFileSrc(id, 'sn-asset') + (thumb ? '?t=1' : '');
    const v = readAsset(id); return v ? ((thumb && v.thumb) || v.full) : '';
  },

  async search(q) { return call('search', { q }); },
  async getSetting(key) { return call('get_setting', { key }); },
  async setSetting(key, value) { return call('set_setting', { key, value: String(value) }); },
  async dataPath() { return call('data_path'); },
  async dataVersion() { return invoke ? invoke('data_version') : null; },

  // atualização automática (só no app instalado)
  async appVersion() { return invoke ? invoke('app_version') : 'dev'; },
  async checkUpdate() { return invoke ? invoke('check_update') : null; },
  async installUpdate() { return invoke ? invoke('install_update') : null; },
};
