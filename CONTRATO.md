# StruturaNotes: contrato entre as partes

App local estilo Notion. Núcleo Rust (Tauri 2 + SQLite, já pronto em `src-tauri/`).
Interface em **JavaScript puro com ES modules, sem framework, sem bundler, sem dependências npm, sem nada da internet** (fontes do sistema, ícones SVG inline). Tudo em `ui/`.

Meta: **super leve, limpo, estilo Apple** (macOS Notes / Reminders / Freeform): muito branco/preto, laranja `#F26A38` só como destaque, cantos arredondados, sombras suaves, vidro fosco (`backdrop-filter`) em barras e popovers, animações curtas com `var(--ease)` e `var(--spring)`. Tema claro e escuro.

## Arquivos e donos

| Arquivo | Dono | Função |
|---|---|---|
| `ui/api.js` | Opus (pronto) | ponte com Rust; não alterar a interface |
| `ui/tokens.css` | Opus (pronto) | variáveis de cor/tema; pode só ACRESCENTAR |
| `ui/index.html` | Sonnet | casca; carrega `tokens.css`, `app.css`, `db/db.css`, `app.js` (type=module) |
| `ui/app.css` | Sonnet | estilos do shell, sidebar, editor, menus, modais |
| `ui/app.js` | Sonnet | inicialização, roteamento, sidebar, tema, busca (Ctrl+K), página doc |
| `ui/editor.js` | Sonnet | editor de blocos rico |
| `ui/ui.js` | Sonnet | utilitários de UI compartilhados (ver abaixo); escrito PRIMEIRO |
| `ui/canvas/*` | a definir | quadro infinito (`canvas`): `canvas.js` (quadro), `optimizer.js` (otimizador de imagens), `styles.css` (estilos) |
| `ui/db/*.js`, `ui/db/db.css` | Opus (agente) | bancos: tabela, kanban, propriedades, relações, fórmulas, rollups, dashboard |
| `src-tauri/icons/*`, `README.md`, `scripts/*` | Haiku | ícones, instalador, docs |

## API (`import { api, on, emit } from './api.js'`)

```
api.uid() -> string
api.newPage({kind,title,icon,parent_id,...}) -> objeto página (não salvo)
api.newRow(dbId, props) -> objeto linha (não salvo)
api.listPages() / getPage(id) / savePage(p) / deletePage(id)   // deletePage move para a lixeira (com subpáginas e linhas)
api.listRows(dbId) / getRow(id) / saveRow(r) / deleteRow(id)
api.search(q) -> [{type:'page',id,title,icon,kind} | {type:'row',id,db_id,props(string JSON),db_title,db_icon}]
api.getSetting(k) / setSetting(k, v)
api.saveAsset({id,mime,thumbMime,w,h,full,thumb}) -> salva a imagem (bytes em `full` e `thumb`) na tabela `assets`
api.assetUrl(id, thumb) -> URL para exibir o asset (thumb=true para a miniatura)
eventos: 'page:saved'(page) 'page:deleted'(id) 'row:saved'(row) 'row:deleted'(id), e 'navigate'({pageId,rowId?})
```

Página: `{id, parent_id, title, icon (emoji ou ''), kind: 'doc'|'database'|'dashboard'|'canvas', content, schema, sort, favorite, created, updated}`.
- `doc`: `content` = array de blocos (formato do editor, abaixo). `schema` = `{}` (pode guardar `{cover:'#cor'}`).
- `database`: `schema` = `{ columns:[Column], views:[View], activeView:id }`; `content` = blocos de descrição (opcional).
- `dashboard`: `content` = `{ widgets:[Widget] }`.
- `canvas`: `content` = `{ nodes:[{id,type:'text'|'image'|'page',x,y,width,height,color?,text?,asset?,page?}], edges:[{id,fromNode,fromSide,toNode,toSide,color?,label?}] }`. Lados (`fromSide`/`toSide`): `top right bottom left`. `color`: nomes `--c-*`. `asset` = id na tabela `assets`; `page` = id de página (nó `page`). **Os bytes das imagens ficam na tabela `assets`, nunca no `content`.**

Linha: `{id, db_id, props:{[colId]: valor}, content:[blocos], sort}`. A linha abre como página (título = coluna `title`, corpo = editor).

### Column
```
{ id, name, type, width?, options? , ...config }
type: 'title' (sempre 1, id fixo 'title') | 'text' | 'number' | 'select' | 'multi_select' | 'status'
    | 'date' | 'checkbox' | 'url' | 'relation' | 'rollup' | 'formula' | 'created' | 'updated'
select/multi_select/status: options:[{id,name,color}]  color ∈ gray brown orange yellow green blue purple pink red
number: format: 'number'|'real'(R$)|'percent'|'integer'
relation: { targetDb: pageId, twoWay?: true, pairedCol?: colId }   valor = [rowId,...]
rollup:  { relationCol, targetCol, fn: 'count'|'sum'|'avg'|'min'|'max'|'list'|'percent_checked' }
formula: { expr: 'prop("Preço") * prop("Qtd")' }
```
Valores: text/url → string; number → number|null; select/status → optionId; multi_select → [optionId]; date → 'YYYY-MM-DD'; checkbox → bool.

### View
`{ id, name, type:'table'|'kanban'|'list'|'gallery', groupBy?: colId, sort?: [{col,dir}], filter?: [{col,op,value}], hidden?: [colId] }`

## Utilitários compartilhados (`ui/ui.js`, Sonnet escreve primeiro, Opus-agente usa)

```
el(tag, attrs?, ...children) -> HTMLElement        // attrs: class, style(obj), on{click:...}, dataset, outros viram atributos
icon(name, size=16) -> SVGElement                   // traço 1.6px estilo SF Symbols: plus, trash, chevron-right, chevron-down,
                                                    // search, sun, moon, doc, table, kanban, dashboard, link, more, close,
                                                    // drag, star, settings, calendar, hash, text, check, list, sigma, arrow-up-right, filter, sort, eye
popover(anchorEl, contentEl, {placement}) -> {close()}   // vidro fosco, anima scale .96→1 + fade, fecha com Esc/clique fora
menu(anchorEl, items:[{label, icon?, danger?, onClick} | 'sep']) -> {close()}
modal(contentEl, {width}) -> {close()}
toast(msg)
emojiPicker(anchorEl, onPick(emoji))      // grade de emojis Unicode nativos + "Remover"; sem imagens
colorPicker(anchorEl, onPick({fg,bg}))    // usa as cores --c-*
confirmDialog(msg) -> Promise<bool>
```

## Integração da página de banco/dashboard

`app.js` faz:
```js
import { mountDatabase, mountDashboard, openRow } from './db/database.js';
// página kind 'database': mountDatabase(containerEl, page) -> { destroy() }
// página kind 'dashboard': mountDashboard(containerEl, page) -> { destroy() }
// página kind 'canvas': mountCanvas(containerEl, page, opts) -> { flush(), destroy() }   (implementado em ui/canvas/*)
// bloco do editor tipo 'database_view' (banco "linkado" dentro de um doc): mountDatabase(el, dbPage, { inline:true, viewId })
```
`openRow(rowId)` abre a linha num painel lateral (peek) que desliza da direita, com propriedades em cima e `createEditor` embaixo.
`database.js` importa `createEditor` de `../editor.js` para o corpo da linha.

## Editor (`ui/editor.js`)

`createEditor(containerEl, blocks, onChange(blocks), opts?) -> { destroy(), focus() }`

Bloco: `{ id, type, html, checked?, color?, level?, ... }`
types: `p`, `h1`, `h2`, `h3`, `todo`, `bullet`, `number`, `quote`, `callout`(+`icon`), `divider`, `code`, `toggle`(+`children`),
`page_link` (`{pageId}`), `database_view` (`{dbId, viewId}`, renderizado via `mountDatabase(..., {inline:true})`).
`html` aceita só: `<b> <i> <u> <s> <code> <a href> <span data-c="orange|blue|..." data-bg="...">` e `<a data-page="id">` (link para página, mostra ícone+título).

Recursos obrigatórios: `/` abre menu de comandos (com busca); `[[` abre seletor de página para linkar;
barra flutuante ao selecionar texto: Negrito, Itálico, Sublinhado, Riscado, Código, Cor do texto, Realce, Link;
atalhos Ctrl+B/I/U/E, Ctrl+Shift+S; markdown ao digitar (`# `, `## `, `- `, `1. `, `[] `, `> `, `---`);
Enter cria bloco, Backspace no início junta; arrastar bloco pela alça ⋮⋮; Win+. funciona para emojis (nativo), e `:` + nome sugere emoji.
Salvar com debounce de ~400 ms.
