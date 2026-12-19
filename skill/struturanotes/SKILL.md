---
name: struturanotes
description: Lê, cria e edita os dados do StruturaNotes (app local de notas, planilhas, kanban e dashboards da Strutura) direto no arquivo SQLite, sem abrir o app. Use quando a pessoa pedir para ler, resumir, buscar, criar ou organizar páginas, pastas, planilhas/bancos de dados, linhas, colunas, relações entre planilhas, kanban, visões ou dashboards do StruturaNotes, ou para importar/exportar dados dele (markdown, CSV), mesmo sem citar a skill.
---

# StruturaNotes

O StruturaNotes guarda tudo em **um arquivo SQLite** no PC da pessoa. Esta skill traz `scripts/sn.py`, uma ferramenta de linha de comando que só usa Python 3.8+ padrão, para **ler, criar e personalizar** esses dados com segurança: ela grava exatamente no formato do app, mantém as relações de mão dupla em sincronia e cria opções de seleção que faltarem.

Funciona com qualquer IA ou pessoa que consiga rodar um comando no terminal.

## Antes de começar

1. Rode a ferramenta assim (troque o caminho pela pasta onde a skill está):
   ```
   python scripts/sn.py info
   ```
   No Windows, se `python` não existir, tente `py`.
2. O arquivo padrão é encontrado sozinho:
   - Windows: `%APPDATA%\com.strutura.notes\struturanotes.db`
   - macOS: `~/Library/Application Support/com.strutura.notes/struturanotes.db`
   - Linux: `~/.local/share/com.strutura.notes/struturanotes.db`

   Para outro arquivo: `--file CAMINHO` (antes do comando) ou a variável `STRUTURANOTES_DB`.
3. **Antes de mudanças grandes** (muitas linhas, apagar, reorganizar), faça `python scripts/sn.py backup`. O backup vai para a pasta `backups` ao lado do arquivo.
4. O app pode ficar aberto. A partir da versão 0.1.2, ele recarrega sozinho em ~2 s quando o arquivo muda por fora. Se a pessoa estiver digitando, ele espera ela terminar. Em versões antigas, peça para trocar de página ou reabrir o app.

Toda saída é JSON em UTF-8 (menos `export`). Erros saem no stderr como `{"ok": false, "error": "..."}` com a explicação em português. Leia o erro e corrija o comando.

## Como as coisas se chamam

| Tipo (`kind`) | O que é |
|---|---|
| `folder` | Pasta: só agrupa outras coisas |
| `doc` | Página de texto (blocos: títulos, listas, tarefas, destaques, bancos embutidos) |
| `database` | Planilha/banco de dados: colunas tipadas, linhas e visões (tabela, kanban, lista, galeria) |
| `dashboard` | Painel com widgets: KPI, barras, rosca, progresso, lista |
| `canvas` | Quadro infinito com imagens, cartões e setas ligando tudo |

Qualquer página pode ficar dentro de uma pasta ou de outra página (`--parent`).

**Referências:** onde um comando pede uma página, banco ou linha, aceite o **id** ou o **título exato** (maiúsculas e acentos não importam). Se dois itens tiverem o mesmo título, a ferramenta pede o id: use `tree` ou `find` para achá-lo.

## Ler

```
python scripts/sn.py tree                         # árvore inteira com ids
python scripts/sn.py find "Silvana"               # busca em títulos, textos e linhas
python scripts/sn.py show "Reunião semanal"       # página em markdown
python scripts/sn.py show Obras                   # colunas, opções, visões, nº de linhas
python scripts/sn.py rows Obras                   # linhas com nomes legíveis
python scripts/sn.py rows Obras --where "Status=Em andamento" --content --limit 20
python scripts/sn.py export Obras --csv > obras.csv
python scripts/sn.py export "Reunião semanal" > ata.md
```

Em `rows`:
- seleções aparecem pelo **nome** da opção;
- relações aparecem pelos **títulos** das linhas ligadas;
- rollups vêm calculados;
- fórmulas aparecem como `{"formula": ..., "nota": "calculada no app"}`. Para ter o valor, calcule a partir das outras colunas ou peça para a pessoa olhar no app.

## Criar

### Pasta, página e dashboard
```
python scripts/sn.py new folder "Clientes 2027" --icon "📁"
python scripts/sn.py new doc "Ata 10/12" --icon "📝" --parent "Clientes 2027" --markdown @ata.md
python scripts/sn.py new dashboard "Visão geral" --icon "📊" --parent "Clientes 2027"
python scripts/sn.py new canvas "Mapa do projeto" --parent "Clientes 2027"
```
`--markdown` aceita o texto direto, `@arquivo` ou `-` (lê da entrada padrão).

### Markdown aceito nas páginas
| Escreva | Vira |
|---|---|
| `# `, `## `, `### ` | Títulos |
| `- item` / `1. item` | Lista / lista numerada (2 espaços antes = recuo) |
| `- [ ] tarefa` / `- [x] feita` | Tarefas |
| `> texto` | Citação |
| `> 💡 texto` | Destaque (callout) com o emoji |
| `---` | Divisória |
| ```` ``` ```` | Bloco de código |
| `**negrito**` `*itálico*` `__sublinhado__` `~~riscado~~` `` `código` `` | Formatação |
| `[texto](https://...)` | Link |
| `{orange:texto}` | Texto colorido (gray, blue, green, orange, purple, pink, yellow, red, brown) |
| `[[db:Obras]]` ou `[[db:Obras\|Kanban]]` sozinho na linha | Banco embutido na página (na visão escolhida) |
| `[[Título da página]]` sozinho na linha | Cartão de link para a página |

### Banco de dados (planilha)
```
python scripts/sn.py new database "Obras" --icon "🧱" --parent Strutura --title-col Obra \
  --columns '[{"name":"Status","type":"status","options":["Orçamento","Em andamento","Concluída"]},
              {"name":"Cliente","type":"relation","target":"Clientes"},
              {"name":"Valor","type":"number","format":"real"},
              {"name":"Prazo","type":"date"},
              {"name":"Pago","type":"checkbox"},
              {"name":"Serviços","type":"multi_select","options":["Residencial","Comercial"]},
              {"name":"R$ por m²","type":"formula","expr":"round(prop(\"Valor\") / prop(\"Área\"), 2)","format":"real"}]'
```
- A coluna de título sempre existe (nome padrão "Nome"; troque com `--title-col`).
- Visões: sempre "Tabela". Se houver coluna `status` ou `select`, ganha também "Kanban" agrupado por ela. Para escolher as visões: `--views kanban,gallery`.
- No PowerShell, JSON com aspas fica mais fácil em arquivo: `--columns @colunas.json`.

### Tipos de coluna (`type`)
| Tipo | Valor ao gravar | Configuração extra |
|---|---|---|
| `text`, `url` | texto | |
| `number` | `1234.5`, `"R$ 1.234,50"`, `"15%"` | `format`: `number`, `integer`, `real` (R$), `percent` (guarda 15 para 15%) |
| `select`, `status` | nome da opção | `options`: lista de nomes ou `{"name","color"}`. Opção nova é criada sozinha |
| `multi_select` | lista ou `"a, b"` | `options` |
| `date` | `AAAA-MM-DD` ou `DD/MM/AAAA` | |
| `time` | `15:30`, `15h`, `15h30` | hora do dia (agenda) |
| `checkbox` | `true`, `"sim"`, `"x"` | |
| `relation` | título(s) ou id(s) das linhas do outro banco | `target`: banco de destino. Mão dupla por padrão: cria a coluna espelho no outro banco (nome = título deste banco, ou `back_name`). `"twoWay": false` desliga |
| `rollup` | (calculado) | `relation`: coluna de relação deste banco; `of`: coluna do outro banco; `fn`: `count`, `sum`, `avg`, `min`, `max`, `list`, `percent_checked`; `format` opcional |
| `formula` | (calculado) | `expr`, ver abaixo; `format` opcional |
| `created`, `updated` | (automático) | |

**Fórmulas:** `prop("Nome da coluna")`, `+ - * / % ^`, `== != < > <= >=`, `&& || !`, texto entre aspas.
Funções:
- condição: `if(cond, a, b)`;
- números: `round(n, casas)`, `floor`, `ceil`, `abs`, `min`, `max`, `sqrt`, `pow`;
- listas: `sum(lista)`, `avg(lista)`;
- texto: `concat`, `length`, `contains`, `upper`, `lower`, `format(n, casas)`, `toNumber`, `empty`;
- datas: `now()`, `today()`, `dateBetween(d1, d2, "days"|"months"|"years")`, `dateAdd(data, n, "days")`, `formatDate(data, "DD/MM/YYYY")`.

### Linhas
```
python scripts/sn.py add-row Clientes --set "Nome=Construtora Beto" --set "Cidade=Irati" --set "Tipo=Empresa"
python scripts/sn.py add-row Obras --json '{"Obra":"Casa Jardim","Status":"Concluída","Cliente":"Silvana Martins","Valor":310000,"Pago":true}' --body "- [ ] Conferir ART"
python scripts/sn.py add-row Obras --json @varias-linhas.json      # lista de objetos = várias linhas de uma vez
python scripts/sn.py update-row <id-da-linha> --set "Status=Vistoria" --set "Pago=sim"
python scripts/sn.py update-row <id-da-linha> --body "- [x] ART conferida" --append
```
- Use o **nome da coluna** como chave; a coluna de título também aceita `title` ou `Nome`.
- Mande `""` ou `null` para limpar um valor.
- `_corpo` dentro do JSON da linha também define o corpo em markdown.
- Para ligar linhas (relação), a linha de destino **precisa existir antes**: crie os Clientes primeiro, depois as Obras que apontam para eles.

### Colunas, visões e dashboard
```
python scripts/sn.py add-column Clientes '{"name":"Total em obras","type":"rollup","relation":"Obras","of":"Valor","fn":"sum","format":"real"}'
python scripts/sn.py edit-column Obras Status --add-option Vistoria --color "Concluída=green"
python scripts/sn.py edit-column Obras "Valor" --rename "Valor do contrato" --format real
python scripts/sn.py add-view Obras kanban --name "Por status" --group-by Status --hide "R$ por m²"
python scripts/sn.py add-view Obras table --name "Abertas" --filter "Status is_not Concluída" --sort "Prazo:asc"
python scripts/sn.py add-widget "Visão geral" kpi --db Obras --fn sum --column Valor --title "Carteira total"
python scripts/sn.py add-widget "Visão geral" kpi --db Obras --filter "Status is Em andamento" --title "Obras ativas"
python scripts/sn.py add-widget "Visão geral" bar --db Obras --group-by Status --column Valor --title "Valor por status"
python scripts/sn.py add-widget "Visão geral" donut --db Obras --group-by Serviços
python scripts/sn.py add-widget "Visão geral" progress --db Obras --column Pago --title "Pagas"
python scripts/sn.py add-widget "Visão geral" list --db Obras --view Tabela --n 5 --width 4
```
**Filtros:** `"Coluna operador valor"`. Os operadores dependem do tipo da coluna:
- seleção: `is`, `is_not`;
- seleção múltipla e relação: `has`, `has_not`;
- número: `eq`, `neq`, `gt`, `lt`, `gte`, `lte`;
- texto: `contains`, `not_contains`, `starts`, `ends`, `eq`;
- data: `on`, `before`, `after`, `on_or_before`, `on_or_after`;
- caixa de seleção: `checked`, `unchecked`;
- qualquer tipo: `empty`, `not_empty`.

**Widgets:** `kpi` (`--fn` count, sum, avg, min, max), `bar`/`donut` (`--group-by`; com `--column` soma, sem ela conta), `progress` (checkbox, ou status com `--done`), `list`/`view`, `agenda` ("Hoje": atrasados, vence em 7 dias e parados, de `--db`). `--width` 1 a 4 colunas.

**Prazos:** uma coluna `date` chamada Prazo (ou Entrega/Vencimento) deixa a linha em vermelho quando passa da data e o Status não é de conclusão. A visão `calendar` mostra as linhas por data.

**Modelos:** `schema.templates` = `[{"id","name","content":[blocos],"when":{"col","opt"}}]`; com `when`, o app preenche o corpo vazio quando a linha recebe aquela opção.

### Organizar
```
python scripts/sn.py edit Obras --parent "Clientes 2027"          # mover (use 'raiz' para tirar da pasta)
python scripts/sn.py edit "Ata 10/12" --title "Ata 10/12/2026" --icon "✅" --favorite sim
python scripts/sn.py edit "Ata 10/12" --markdown @pendencias.md --append
```

## Apagar (vai para a lixeira)

`delete`, `delete-row` e `edit-column --delete` **recusam sem `--yes`** e dizem o que seria apagado. Mostre isso à pessoa, peça confirmação e só então repita com `--yes`. Apagar uma página apaga tudo o que está dentro e as linhas do banco. `delete` e `delete-row` mandam para a **Lixeira** do app (a pessoa restaura por lá em até 30 dias); `edit-column --delete` não tem volta, então faça `backup` antes.

## Personalização avançada

Para algo que os comandos não cobrem, leia o formato interno com `show <página> --raw` ou `rows`. Depois grave o objeto inteiro com `raw` (página ou linha completa, em JSON). O formato completo está no `CONTRATO.md` do repositório (github.com/Guii28/StruturaNotes). Regras:
- ids são strings únicas (use uuid4);
- a coluna de título tem id fixo `title`;
- valores de seleção guardam o **id** da opção, não o nome;
- relações de mão dupla precisam ser gravadas **dos dois lados**.

## Boas práticas
- Leia antes de escrever: `show` no banco mostra os nomes exatos das colunas e opções.
- Prefira um `add-row --json` com uma lista a centenas de chamadas.
- Ao terminar, diga à pessoa o que mudou e onde (pasta e página).
- Não grave senhas, documentos pessoais ou dados de cartão nas notas, a menos que a pessoa peça.
