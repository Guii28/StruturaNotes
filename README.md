<div align="center">

<img src="ui/assets/logo.svg" width="96" alt="Logo do StruturaNotes">

# StruturaNotes

**Notas, planilhas, kanban e dashboards num app leve, bonito e 100% local.**
Sem conta, sem nuvem, sem IA: seus dados ficam no seu computador.

[![Baixar para Windows](https://img.shields.io/badge/Baixar-Windows%2010%2F11-F26A38?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Guii28/StruturaNotes/releases/latest)
&nbsp;
![Tamanho](https://img.shields.io/badge/instalador-~2%20MB-1D1D1F?style=for-the-badge)
&nbsp;
![Feito em Rust](https://img.shields.io/badge/feito%20em-Rust%20%2B%20Tauri-1D1D1F?style=for-the-badge&logo=rust)

<img src="docs/img/01-documento.png" alt="Página com texto rico, tarefas e um kanban embutido" width="100%">

</div>

---

## Por que o StruturaNotes

|   |   |
|---|---|
| ⚡ **Leve de verdade** | Instalador de ~2 MB, abre na hora e usa ~30 MB de memória. |
| 🔒 **Seus dados, no seu PC** | Um único arquivo SQLite. Sem login, sem servidor, funciona offline. |
| 🍎 **Visual limpo** | Estilo Apple: preto, branco e o laranja Strutura, animações suaves, tema claro e escuro. |
| 🔗 **Planilhas que conversam** | Ligue uma planilha na outra (Clientes ⇄ Obras) e escolha da lista. |
| 🔄 **Atualiza sozinho** | Quando sai versão nova, o app avisa e se atualiza com um clique, mantendo seus dados. |

---

## Tour

### 📁 Pastas para organizar tudo
Crie pastas como **Strutura** e **Pessoal** e guarde dentro delas páginas, planilhas, dashboards e outras pastas. Arraste na barra lateral para mover, ou use **⋯ → Mover para…**.

<img src="docs/img/06-pasta.png" alt="Pasta Strutura aberta com cartões de Clientes, Obras, Visão geral e Reunião semanal" width="100%">

### 📊 Planilhas (bancos de dados)
Colunas com tipo: texto, número (inclusive **R$** e **%**), seleção, seleção múltipla, status, data, caixa de seleção, URL, **relação**, **rollup** e **fórmula**. Rodapé com soma, média, mínimo e máximo; filtros, ordenação e busca.

<img src="docs/img/02-tabela.png" alt="Planilha de obras com status coloridos, serviços e valores em reais" width="100%">

### 🗂️ Tabela ⇄ Kanban ⇄ Lista ⇄ Galeria com um clique
A mesma planilha vista de jeitos diferentes. No kanban, arraste os cartões entre as colunas para mudar o status.

<img src="docs/img/03-kanban.png" alt="Kanban de obras por status no tema escuro" width="100%">

<img src="docs/img/07-galeria.png" alt="Galeria de obras no tema escuro" width="100%">

### 🔗 Ligar uma planilha na outra
Em **Obras**, crie **+ Propriedade → Relação → Clientes** e escolha o cliente da lista. Com *mão dupla*, a planilha **Clientes** mostra as obras de cada um, e um **rollup** soma o total em reais automaticamente.

<img src="docs/img/04-relacoes.png" alt="Planilha de clientes com as obras ligadas e o total somado" width="100%">

### 📈 Dashboards
Números (KPI), barras, rosca, progresso e listas, que se atualizam sozinhos quando os dados mudam.

<img src="docs/img/05-dashboard.png" alt="Dashboard com carteira total, obras ativas, gráfico de barras e rosca" width="100%">

### ✍️ Editor rico
**Negrito**, *itálico*, sublinhado, riscado, cores e realce, títulos, listas, tarefas, citações, destaques, código, toggles, emojis 😀 e planilhas embutidas no meio do texto.

### 🧩 Canvas
Um quadro infinito para juntar imagens, cartões de texto, páginas do app e setas. As imagens são otimizadas automaticamente ao entrar (a original não é guardada no app).

---

## Atalhos

| Atalho | O que faz |
|---|---|
| `Ctrl` `K` | Buscar páginas, linhas e comandos |
| `/` | Menu de blocos (título, lista, tarefa, planilha…) |
| `[[` | Linkar outra página |
| `Win` `.` | Teclado de emojis do Windows |
| `Ctrl` `B` / `I` / `U` | Negrito / itálico / sublinhado |

## Instalar

1. Baixe o `StruturaNotes_x.y.z_x64-setup.exe` em **[Releases](https://github.com/Guii28/StruturaNotes/releases/latest)**.
2. Rode o instalador. Ele não pede administrador.
3. Pronto. Nas próximas versões, o app avisa e atualiza sozinho.

> O Windows SmartScreen pode avisar que o app é de um editor desconhecido, porque o instalador não tem certificado pago. Clique em **Mais informações → Executar assim mesmo**.

## Seus dados

Tudo fica em um arquivo:

```
%APPDATA%\com.strutura.notes\struturanotes.db
```

Para fazer **backup**, copie esse arquivo. Para levar para outro PC, cole-o no mesmo lugar.

---

<details>
<summary><b>🛠️ Para desenvolvedores</b></summary>

### Como é feito
- **Núcleo:** Rust + [Tauri 2](https://tauri.app) + SQLite (`rusqlite`), em `src-tauri/`.
- **Interface:** HTML, CSS e JavaScript puros (ES modules), sem framework e sem dependências, em `ui/`.
- **Janela:** WebView2, que já vem no Windows 10/11.

```
ui/            interface (app.js, editor.js, ui.js, db/ = planilhas, kanban, fórmulas, dashboard)
src-tauri/     núcleo Rust (banco SQLite, atualizador)
scripts/       build, publicação de versão e capturas de tela
docs/img/      imagens deste README
```

### Pré-requisitos
Rust (`rustup`), Visual Studio Build Tools com C++, Node.js.

### Rodar em modo desenvolvimento
```powershell
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1
```
Dá também para abrir só a interface no navegador: sirva a pasta `ui/` (ex.: `npx http-server ui`). Fora do app, os dados ficam no `localStorage`.

### Gerar o instalador
```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-installer.ps1
```

### Publicar uma versão nova (atualização automática)
```powershell
powershell -ExecutionPolicy Bypass -File scripts\publicar-versao.ps1 -Versao 0.2.0 -NotasArquivo notas.md
```
O script troca a versão, compila, assina, cria a release no GitHub e envia o `latest.json`. Os apps instalados veem a versão nova sozinhos. A chave de assinatura fica só no PC de quem publica (`%USERPROFILE%\.tauri\struturanotes.key`) e **nunca** vai para o repositório.

### Atualizar as imagens do README
```powershell
powershell -ExecutionPolicy Bypass -File scripts\shots\make-shots.ps1
```

</details>

<div align="center">
<sub>Feito pela <b>Strutura</b> · O mundo é pequeno para quem pensa grande.</sub>
</div>
