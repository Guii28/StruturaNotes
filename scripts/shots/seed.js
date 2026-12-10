// Dados de demonstração para as capturas de tela do README.
// Roda no navegador (modo localStorage do api.js). Uso: scripts/shots/make-shots.ps1
import { api } from './api.js';

const id = () => api.uid();
const opt = (name, color) => ({ id: id(), name, color });
const B = (type, html, extra = {}) => ({ id: id(), type, html, ...extra });

export async function seed() {
  localStorage.removeItem('sn-db');
  const set = (k, v) => api.setSetting(k, v);

  const fStr = await api.savePage(api.newPage({ kind: 'folder', title: 'Strutura', icon: '🏗️', sort: 1 }));
  const fPes = await api.savePage(api.newPage({ kind: 'folder', title: 'Pessoal', icon: '🏡', sort: 2 }));

  // ---------- Clientes ----------
  const cliId = id(), obrId = id();
  const cRelObras = id(), oRelCli = id();
  const cCidade = id(), cTel = id(), cTotal = id(), cTipo = id();
  const tipoPF = opt('Pessoa física', 'blue'), tipoPJ = opt('Empresa', 'purple');
  const cli = api.newPage({ id: cliId, kind: 'database', title: 'Clientes', icon: '👥', parent_id: fStr.id, sort: 1,
    schema: { columns: [
      { id: 'title', name: 'Nome', type: 'title', width: 200 },
      { id: cTipo, name: 'Tipo', type: 'select', width: 140, options: [tipoPF, tipoPJ] },
      { id: cCidade, name: 'Cidade', type: 'text', width: 130 },
      { id: cTel, name: 'Telefone', type: 'text', width: 150 },
      { id: cRelObras, name: 'Obras', width: 300, type: 'relation', targetDb: obrId, twoWay: true, pairedCol: oRelCli },
      { id: cTotal, name: 'Total em obras', type: 'rollup', relationCol: cRelObras, targetCol: null, fn: 'sum', format: 'real' },
    ], views: [{ id: id(), name: 'Tabela', type: 'table' }] } });

  // ---------- Obras ----------
  const sA = opt('Orçamento', 'gray'), sB = opt('Em andamento', 'orange'), sC = opt('Vistoria', 'blue'), sD = opt('Concluída', 'green');
  const tRes = opt('Residencial', 'blue'), tCom = opt('Comercial', 'purple'), tReg = opt('Regularização', 'yellow'), tLaudo = opt('Laudo', 'pink');
  const oStatus = id(), oValor = id(), oArea = id(), oM2 = id(), oPrazo = id(), oTags = id(), oPago = id(), oDias = id();
  const vTab = id(), vKan = id(), vGal = id();
  cli.schema.columns.find(c => c.id === cTotal).targetCol = oValor;
  const obr = api.newPage({ id: obrId, kind: 'database', title: 'Obras', icon: '🏗️', parent_id: fStr.id, sort: 2,
    schema: { columns: [
      { id: 'title', name: 'Obra', type: 'title', width: 220 },
      { id: oStatus, name: 'Status', type: 'status', options: [sA, sB, sC, sD] },
      { id: oRelCli, name: 'Cliente', type: 'relation', targetDb: cliId, twoWay: true, pairedCol: cRelObras },
      { id: oTags, name: 'Serviços', type: 'multi_select', options: [tRes, tCom, tReg, tLaudo] },
      { id: oValor, name: 'Valor', type: 'number', format: 'real' },
      { id: oArea, name: 'Área (m²)', type: 'number', format: 'number' },
      { id: oM2, name: 'R$ por m²', type: 'formula', expr: 'round(prop("Valor") / prop("Área (m²)"), 2)', format: 'real' },
      { id: oPrazo, name: 'Prazo', type: 'date' },
      { id: oDias, name: 'Dias restantes', type: 'formula', expr: 'if(prop("Status") == "Concluída", "Entregue", format(dateBetween(prop("Prazo"), today(), "days")) + " dias")' },
      { id: oPago, name: 'Pago', type: 'checkbox' },
    ], views: [
      { id: vTab, name: 'Tabela', type: 'table', calc: { [oValor]: 'sum', [oArea]: 'sum' } },
      { id: vKan, name: 'Kanban', type: 'kanban', groupBy: oStatus, hideEmptyGroups: true, hidden: [oArea, oM2, oPrazo, oPago, oDias] },
      { id: vGal, name: 'Galeria', type: 'gallery', hidden: [oArea, oM2, oPago, oDias] },
    ], activeView: vTab } });

  await api.savePage(cli); await api.savePage(obr);

  const clients = [
    ['Construtora Beto', tipoPJ, 'Irati', '(42) 99911-2233'],
    ['Silvana Martins', tipoPF, 'Guarapuava', '(42) 99822-4455'],
    ['Metamesh Ltda', tipoPJ, 'Ponta Grossa', '(42) 99733-6677'],
    ['Gustavo Schuck', tipoPF, 'Irati', '(42) 99644-8899'],
  ].map(([n, t, c, f]) => ({ id: id(), n, t, c, f, obras: [] }));

  const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
  const obras = [
    ['Residencial Coronel', sB, 0, [tRes], 480000, 320, d(45), false],
    ['Salas comerciais Centro', sB, 3, [tCom], 620000, 410, d(30), true],
    ['Loteamento Vila Nova', sA, 1, [tReg], 95000, 12000, d(90), false],
    ['Laudo estrutural galpão', sC, 2, [tLaudo, tCom], 18000, 900, d(7), true],
    ['Casa Jardim América', sD, 1, [tRes], 310000, 180, d(-10), true],
    ['Regularização Fazenda', sA, 2, [tReg], 42000, 85000, d(60), false],
    ['Reforma escritório', sD, 3, [tCom], 76000, 140, d(-25), true],
    ['Sobrado Bonsucesso', sC, 0, [tRes], 395000, 240, d(12), false],
  ];
  let sort = 1;
  for (const [n, st, ci, tags, val, area, prazo, pago] of obras) {
    const r = api.newRow(obrId, { title: n, [oStatus]: st.id, [oRelCli]: [clients[ci].id], [oTags]: tags.map(t => t.id), [oValor]: val, [oArea]: area, [oPrazo]: prazo, [oPago]: pago });
    r.sort = sort++;
    r.content = [B('p', 'Responsável técnico: <b>Eng. Guilherme</b>.'), B('todo', 'Conferir ART', { checked: true }), B('todo', 'Enviar cronograma ao cliente', { checked: false })];
    clients[ci].obras.push(r.id);
    await api.saveRow(r);
  }
  sort = 1;
  for (const c of clients) {
    const r = api.newRow(cliId, { title: c.n, [cTipo]: c.t.id, [cCidade]: c.c, [cTel]: c.f, [cRelObras]: c.obras });
    r.id = c.id; r.sort = sort++; await api.saveRow(r);
  }

  // ---------- Dashboard ----------
  const dash = await api.savePage(api.newPage({ kind: 'dashboard', title: 'Visão geral', icon: '📊', parent_id: fStr.id, sort: 3, content: { widgets: [
    { id: id(), type: 'kpi', w: 1, title: 'Carteira total', cfg: { dbId: obrId, fn: 'sum', col: oValor } },
    { id: id(), type: 'kpi', w: 1, title: 'Obras ativas', cfg: { dbId: obrId, fn: 'count', filter: [{ col: oStatus, op: 'is', value: sB.id }] } },
    { id: id(), type: 'progress', w: 1, title: 'Obras pagas', cfg: { dbId: obrId, mode: 'checkbox', col: oPago } },
    { id: id(), type: 'kpi', w: 1, title: 'Clientes', cfg: { dbId: cliId, fn: 'count' } },
    { id: id(), type: 'bar', w: 2, title: 'Valor por status', cfg: { dbId: obrId, groupBy: oStatus, measure: 'sum', valueCol: oValor } },
    { id: id(), type: 'donut', w: 2, title: 'Obras por serviço', cfg: { dbId: obrId, groupBy: oTags, measure: 'count' } },
    { id: id(), type: 'list', w: 4, title: 'Próximas entregas', cfg: { dbId: obrId, viewId: vTab, n: 5 } },
  ] } }));

  // ---------- Documento ----------
  const ata = await api.savePage(api.newPage({ kind: 'doc', title: 'Reunião semanal', icon: '📝', parent_id: fStr.id, sort: 4, content: [
    B('callout', 'Pauta da semana: prazos das obras em andamento e novos orçamentos.', { icon: '💡' }),
    B('h2', 'Decisões'),
    B('bullet', 'Antecipar a vistoria do <b>Sobrado Bonsucesso</b> para sexta.'),
    B('bullet', 'Orçamento do <span data-c="orange">Loteamento Vila Nova</span> sai até dia 20.'),
    B('bullet', 'Padronizar os laudos com o novo modelo <i>(ver anexo)</i>.'),
    B('h2', 'Tarefas'),
    B('todo', 'Enviar proposta para a Metamesh', { checked: true }),
    B('todo', 'Atualizar cronograma das Salas comerciais', { checked: false }),
    B('todo', 'Agendar visita técnica no galpão', { checked: false }),
    B('h2', 'Obras em andamento'),
    B('database_view', '', { dbId: obrId, viewId: vKan }),
    B('quote', 'O mundo é pequeno para quem pensa grande.'),
  ] }));

  await api.savePage(api.newPage({ kind: 'doc', title: 'Ideias', icon: '✨', parent_id: fPes.id, sort: 1, content: [B('p', 'Anotações pessoais.')] }));
  await api.savePage(api.newPage({ kind: 'doc', title: 'Leituras', icon: '📚', parent_id: fPes.id, sort: 2, content: [] }));

  await set('welcomed', '1');
  await set('expanded', JSON.stringify([fStr.id, fPes.id]));
  return { folder: fStr.id, dash: dash.id, cli: cliId, obr: obrId, ata: ata.id, vKan, vTab, vGal };
}
