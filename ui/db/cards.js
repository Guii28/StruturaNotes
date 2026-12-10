// Visões Lista e Galeria.
import { h, ic, clear } from './util.js';
import { tag } from './props.js';
import { cardProps } from './kanban.js';
import { groupRows } from './query.js';

const plain = html => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
function snippet(row) {
  const out = [];
  const walk = bs => { for (const b of bs || []) { if (out.join(' ').length > 220) return; const t = plain(b.html); if (t) out.push(t); if (b.children) walk(b.children); } };
  walk(Array.isArray(row.content) ? row.content : []);
  return out.join(' ').slice(0, 220);
}

export function createCards(ctx, mode) {
  const { db } = ctx;
  const root = h('div.' + (mode === 'gallery' ? 'sdb-gallery-wrap' : 'sdb-list'));
  let limit = mode === 'gallery' ? 60 : 120;

  function item(r) {
    const title = r.props.title ? h('span', { text: r.props.title }) : h('span.muted', { text: 'Sem título' });
    if (mode === 'gallery') {
      const snip = snippet(r);
      return h('div.sdb-gcard', { tabindex: '0', on: { click: e => { if (!e.target.closest('a,button')) ctx.openRow(r.id); }, keydown: e => { if (e.key === 'Enter') ctx.openRow(r.id); } } },
        h('div.sdb-gprev', null, snip ? h('p', { text: snip }) : h('div.sdb-gprev-ic', null, ic('doc', 26))),
        h('div.sdb-gbody', null, h('div.sdb-card-t', null, title), ...cardProps(db, ctx.view(), r)));
    }
    return h('div.sdb-litem', { tabindex: '0', on: { click: e => { if (!e.target.closest('a,button')) ctx.openRow(r.id); }, keydown: e => { if (e.key === 'Enter') ctx.openRow(r.id); } } },
      h('span.sdb-litem-ic', null, ic('doc', 15)), h('span.sdb-litem-t', null, title), h('span.sdb-flex'), h('span.sdb-litem-props', null, ...cardProps(db, ctx.view(), r, 4)));
  }

  function block(rows) {
    const shown = rows.slice(0, limit);
    const box = h(mode === 'gallery' ? 'div.sdb-gallery' : 'div.sdb-list-box', null, shown.map(item));
    const out = [box];
    if (rows.length > shown.length) out.push(h('button.sdb-tnew.more', { type: 'button', on: { click: () => { limit += 120; refresh(); } } }, ic('chevron-down', 14), `Mostrar mais (${rows.length - shown.length})`));
    return out;
  }

  function refresh() {
    clear(root);
    const v = ctx.view();
    const rows = ctx.rows();
    const gcol = v.groupBy && db.col(v.groupBy);
    if (gcol) {
      for (const g of groupRows(db, rows, gcol)) {
        if (v.hideEmptyGroups && !g.rows.length) continue;
        root.append(h('div.sdb-lgroup', null, g.none ? h('span.sdb-muted-tag', { text: g.label }) : tag(g.label, g.color), h('span.sdb-count', { text: String(g.rows.length) })), ...block(g.rows));
      }
    } else root.append(...block(rows));
    if (!rows.length) root.append(h('div.sdb-empty-s', { text: ctx.search() ? 'Nada encontrado.' : 'Nenhuma linha ainda.' }));
    root.append(h('button.sdb-tnew', { type: 'button', on: { click: () => ctx.newRow() } }, ic('plus', 14), 'Nova'));
  }
  return { el: root, refresh, destroy() {} };
}
