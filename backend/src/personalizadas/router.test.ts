import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../statements/parserClient.js', () => ({ callParserExcel: vi.fn(), lerPlanilha: vi.fn() }));
import { callParserExcel, lerPlanilha } from '../statements/parserClient.js';
import { personalizadasRouter } from './router.js';
import { errorHandler } from '../middleware/error.js';
import { soEscritorio } from '../routes/papel.js';
import { makeFakeSupabase, type FakeHandler, type FakeOp, type FakeRpcHandler } from '../test/fakeSupabase.js';
import { unprocessable } from '../lib/httpError.js';

const mockedParser = vi.mocked(callParserExcel);
const mockedLerPlanilha = vi.mocked(lerPlanilha);

const CLIENTE = '11111111-1111-1111-1111-111111111111';
const L1 = 'a1111111-1111-1111-1111-111111111111';
const L2 = 'a2222222-2222-2222-2222-222222222222';
// B = histórico, C = Conta Débito (e histórico), D = Conta Crédito, E = valor
const MAPA = { aba: 0, data: 0, valor: 4, historico: [1, 2], debito: 2, credito: 3, excluir: [] };

function appWith(handler: FakeHandler, rpc?: FakeRpcHandler, papel: 'escritorio' | 'cliente' = 'escritorio') {
  const { client, ops, rpcOps, storageOps } = makeFakeSupabase(handler, () => ({ error: null }), rpc);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = { userId: 'u1', email: 'a@b.com', token: 't', papel } as typeof req.auth;
    req.escritorioId = 'esc-1'; // escritório ≠ login: o dono gravado tem que ser o escritório
    req.supabase = client;
    next();
  });
  // como em routes/index.ts: o módulo é só do escritório
  app.use('/personalizadas', soEscritorio, personalizadasRouter);
  app.use(errorHandler);
  return { app, ops, rpcOps, storageOps };
}

function handlerFor(map: Record<string, (op: FakeOp) => unknown>): FakeHandler {
  return (op) => {
    const fn = map[`${op.table}.${op.verb}`] ?? map[op.table];
    return { data: fn ? fn(op) : null, error: null };
  };
}

const lidos = {
  format: 'xlsx' as const,
  bank_id: null,
  account_id: null,
  period_start: '2026-10-01',
  period_end: '2026-10-31',
  warnings: ['1 linha(s) sem data na coluna A ficaram de fora (cabeçalho, títulos...): 1'],
  transactions: [
    { date: '2026-10-02', description: 'NF 1234 - Energia Elétrica', amount_cents: 35000, direction: 'entrada' as const, raw: { linha: 2, aba: 'Out', debito: 'Energia Elétrica', credito: 'CEMIG' } },
    { date: '2026-10-05', description: 'Aluguel outubro - Aluguel', amount_cents: 200000, direction: 'saida' as const, raw: { linha: 3, aba: 'Out', debito: 'Aluguel', credito: 'Imobiliária Central' } },
    { date: '2026-10-10', description: 'Papelaria', amount_cents: 8990, direction: 'entrada' as const, raw: { linha: 4, aba: 'Out', debito: '', credito: '  ' } },
  ],
};

beforeEach(() => {
  mockedParser.mockReset();
  mockedLerPlanilha.mockReset();
});

describe('módulo só do escritório', () => {
  it('login de cliente leva 403 em qualquer rota, sem tocar no banco nem no leitor', async () => {
    const { app, ops } = appWith(handlerFor({}), undefined, 'cliente');
    for (const pedido of [
      request(app).get('/personalizadas'),
      request(app).get('/personalizadas/abc'),
      request(app).post('/personalizadas/planilha').attach('file', Buffer.from('PK'), 'p.xlsx'),
      request(app).patch('/personalizadas/abc/lancamentos').send({ updates: [] }),
      request(app).post('/personalizadas/abc/export'),
    ]) {
      expect((await pedido).status).toBe(403);
    }
    expect(ops).toHaveLength(0);
    expect(mockedLerPlanilha).not.toHaveBeenCalled();
  });
});

describe('POST /personalizadas/planilha', () => {
  it('devolve a grade e as colunas da última importação do cliente NESTE módulo, sem gravar nada', async () => {
    mockedLerPlanilha.mockResolvedValue({ formato: 'xlsx', abas: [{ nome: 'Out' }], aba: 0, colunas: 5, linhas: [], total_linhas: 0, truncado: false });
    const { app, ops } = appWith(handlerFor({ 'personalizadas.select': () => ({ mapeamento: MAPA }) }));
    const res = await request(app).post('/personalizadas/planilha').field('client_id', CLIENTE).attach('file', Buffer.from('PK'), 'despesas.xlsx');
    expect(res.status).toBe(200);
    expect(res.body.mapeamento_anterior).toEqual(MAPA);
    expect(mockedLerPlanilha).toHaveBeenCalledWith(expect.objectContaining({ originalname: 'despesas.xlsx' }), 0);
    expect(ops.every((o) => o.verb === 'select' && o.table === 'personalizadas')).toBe(true);
  });

  it('400 quando não é planilha Excel', async () => {
    const { app } = appWith(handlerFor({}));
    const res = await request(app).post('/personalizadas/planilha').attach('file', Buffer.from('x'), 'extrato.pdf');
    expect(res.status).toBe(400);
    expect(mockedLerPlanilha).not.toHaveBeenCalled();
  });
});

describe('POST /personalizadas — importar a planilha', () => {
  function importar(app: express.Express, over: { mapeamento?: unknown; nome?: string; hist?: string } = {}) {
    return request(app)
      .post('/personalizadas')
      .field('client_id', CLIENTE)
      .field('lote_numero', '7')
      .field('hist_code', over.hist ?? '186')
      .field('mapeamento', JSON.stringify(over.mapeamento ?? MAPA))
      .attach('file', Buffer.from('PK'), over.nome ?? 'despesas-outubro.xlsx');
  }

  function appImportacao(over: Record<string, (op: FakeOp) => unknown> = {}) {
    return appWith(
      handlerFor({
        'clients.select': () => ({ id: CLIENTE, razao_social: 'EMPRESA C1' }),
        personalizada_memorias: () => [
          { lado: 'debito', descricao: 'ENERGIA ELETRICA', conta: '4105', conferir: false },
          { lado: 'credito', descricao: 'CEMIG', conta: '2101', conferir: false },
          { lado: 'debito', descricao: 'ALUGUEL', conta: '4110', conferir: true },
          // do outro lado: não vale pro débito "Aluguel"
          { lado: 'credito', descricao: 'ALUGUEL', conta: '9999', conferir: false },
        ],
        'personalizadas.select': (op) => (op.single ? { id: 'imp-1', status: 'revisao', client: { razao_social: 'EMPRESA C1' } } : []),
        'personalizadas.insert': () => ({ id: 'imp-1' }),
        'personalizada_lancamentos.insert': () => null,
        'personalizada_lancamentos.select': () => [{ id: L1, ordem: 0 }],
        ...over,
      }),
    );
  }

  it('sem conta de banco: grava as descrições de cada lado e preenche as contas que a memória conhece', async () => {
    mockedParser.mockResolvedValue(lidos);
    const { app, ops, storageOps } = appImportacao();
    const res = await importar(app);

    expect(res.status).toBe(201);
    expect(res.body.importacao.id).toBe('imp-1');
    expect(res.body.warnings).toEqual(lidos.warnings);
    expect(mockedParser).toHaveBeenCalledWith(expect.objectContaining({ originalname: 'despesas-outubro.xlsx' }), MAPA);

    const imp = ops.find((o) => o.table === 'personalizadas' && o.verb === 'insert')?.payload as Record<string, unknown>;
    expect(imp).toMatchObject({
      owner_id: 'esc-1',
      client_id: CLIENTE,
      arquivo_nome: 'despesas-outubro.xlsx',
      formato: 'xlsx',
      mapeamento: MAPA,
      period_start: '2026-10-01',
      period_end: '2026-10-31',
      lote_numero: 7,
      hist_code: '186',
      status: 'revisao',
      // só contagem: o módulo não soma valores
      totais: { qtd: 3, ignorados: 0 },
    });
    // nada de banco, saldo ou extrato
    expect(imp).not.toHaveProperty('banco_conta_contabil');
    expect(ops.some((o) => ['statements', 'transactions', 'mapping_rules'].includes(o.table))).toBe(false);
    // o arquivo da planilha não é guardado
    expect(storageOps).toHaveLength(0);

    const linhas = ops.find((o) => o.table === 'personalizada_lancamentos' && o.verb === 'insert')?.payload as Array<Record<string, unknown>>;
    expect(linhas.map((l) => [l.linha, l.valor, l.descricao_debito, l.conta_debito, l.origem_debito, l.descricao_credito, l.conta_credito, l.origem_credito])).toEqual([
      [2, '350.00', 'Energia Elétrica', '4105', 'memoria', 'CEMIG', '2101', 'memoria'],
      // o valor entra sempre positivo (o sinal da planilha não decide nada aqui)
      [3, '2000.00', 'Aluguel', '4110', 'conferir', 'Imobiliária Central', null, 'vazio'],
      [4, '89.90', null, null, 'vazio', null, null, 'vazio'],
    ]);
    expect(linhas.every((l) => l.owner_id === 'esc-1' && l.importacao_id === 'imp-1' && l.hist_code === '186')).toBe(true);
    expect(linhas[0]!.historico).toBe('NF 1234 - Energia Elétrica');
  });

  it('mesmo nome de arquivo já importado pro cliente: importa, mas avisa', async () => {
    mockedParser.mockResolvedValue(lidos);
    const { app } = appImportacao({
      'personalizadas.select': (op) => (op.single ? { id: 'imp-1' } : [{ id: 'antiga', created_at: '2026-10-01' }]),
    });
    const res = await importar(app);
    expect(res.status).toBe(201);
    expect(res.body.warnings[0]).toMatch(/mesmo nome de arquivo/);
  });

  it('falha ao gravar os lançamentos: a importação criada é apagada (nada pela metade no Histórico)', async () => {
    mockedParser.mockResolvedValue(lidos);
    const { client, ops } = makeFakeSupabase((op) => {
      if (op.table === 'clients') return { data: { id: CLIENTE }, error: null };
      if (op.table === 'personalizadas' && op.verb === 'insert') return { data: { id: 'imp-1' }, error: null };
      if (op.table === 'personalizada_lancamentos' && op.verb === 'insert') return { data: null, error: { message: 'boom', code: 'XX000' } };
      return { data: [], error: null };
    });
    const app = express();
    app.use((req, _res, next) => {
      req.auth = { userId: 'u1', email: 'a@b.com', token: 't' };
      req.escritorioId = 'esc-1';
      req.supabase = client;
      next();
    });
    app.use('/personalizadas', personalizadasRouter);
    app.use(errorHandler);
    const res = await importar(app);
    expect(res.status).toBeGreaterThanOrEqual(400);
    const apagou = ops.find((o) => o.table === 'personalizadas' && o.verb === 'delete');
    expect(apagou?.filters).toEqual([['id', 'imp-1']]);
  });

  it('400 antes de ler: colunas que não servem, sem código de histórico, arquivo que não é planilha', async () => {
    const { app, ops } = appImportacao();
    expect((await importar(app, { mapeamento: { aba: 0, data: 0, valor: 4 } })).status).toBe(400);
    expect((await importar(app, { mapeamento: { ...MAPA, debito: 3 } })).status).toBe(400); // débito = crédito
    expect((await importar(app, { mapeamento: { ...MAPA, credito: 4 } })).status).toBe(400); // crédito na coluna do valor
    expect((await importar(app, { hist: '' })).status).toBe(400);
    expect((await importar(app, { nome: 'extrato.pdf' })).status).toBe(400);
    expect(mockedParser).not.toHaveBeenCalled();
    expect(ops.some((o) => o.verb === 'insert')).toBe(false);
  });

  it('404 quando o cliente não é do escritório; erro do leitor sobe como veio; planilha sem lançamento = 400 com o motivo', async () => {
    const semCliente = appImportacao({ 'clients.select': () => null });
    expect((await importar(semCliente.app)).status).toBe(404);

    mockedParser.mockRejectedValueOnce(unprocessable('A planilha tem senha', { code: 'encrypted' }));
    const comSenha = appImportacao();
    const r1 = await importar(comSenha.app);
    expect(r1.status).toBe(422);
    expect(comSenha.ops.some((o) => o.verb === 'insert')).toBe(false);

    mockedParser.mockResolvedValueOnce({ ...lidos, transactions: [], warnings: ['40 linha(s) sem data na coluna B ficaram de fora'] });
    const vazia = appImportacao();
    const r2 = await importar(vazia.app);
    expect(r2.status).toBe(400);
    expect(r2.body.error).toMatch(/sem data na coluna B/);
    expect(vazia.ops.some((o) => o.verb === 'insert')).toBe(false);
  });
});

describe('GET /personalizadas e GET /personalizadas/:id', () => {
  it('lista página a página, filtrando pelo cliente', async () => {
    const { app, ops } = appWith(handlerFor({ 'personalizadas.select': () => [{ id: 'imp-1' }] }));
    const res = await request(app).get(`/personalizadas?client_id=${CLIENTE}&pagina=2&por_pagina=10`);
    expect(res.status).toBe(200);
    expect(res.body.importacoes).toEqual([{ id: 'imp-1' }]);
    const op = ops[0]!;
    expect(op.filters).toEqual([['client_id', CLIENTE]]);
    expect(op.range).toEqual([10, 19]);
  });

  it('404 se não existe', async () => {
    const { app } = appWith(handlerFor({ 'personalizadas.select': () => null }));
    expect((await request(app).get('/personalizadas/nope')).status).toBe(404);
  });
});

describe('PATCH /personalizadas/:id/lancamentos — salvar a Revisão', () => {
  const lancs = [
    { id: L1, ordem: 0, valor: '350.00', ignorado: false, descricao_debito: 'Energia Elétrica', conta_debito: '4105', descricao_credito: 'CEMIG', conta_credito: '2101', hist_code: '186' },
    { id: L2, ordem: 1, valor: '89.90', ignorado: true, descricao_debito: 'Aluguel', conta_debito: '4110', descricao_credito: 'IMOB', conta_credito: '2105', hist_code: '186' },
    { id: 'l3', ordem: 2, valor: '10.10', ignorado: false, descricao_debito: 'ENERGIA ELETRICA', conta_debito: '4105', descricao_credito: null, conta_credito: '2110', hist_code: '186' },
  ];

  function appSalvar(affected: unknown = 1) {
    return appWith(
      handlerFor({
        personalizada_lancamentos: () => lancs,
        'personalizadas.select': () => ({ client_id: CLIENTE }),
        'personalizadas.update': (op) => ({ id: 'imp-1', ...(op.payload as object) }),
      }),
      () => ({ data: affected, error: null }),
    );
  }

  it('grava em lote, ensina a memória pelos lançamentos ativos e reconta os lançamentos', async () => {
    const { app, rpcOps } = appSalvar(2);
    const res = await request(app)
      .patch('/personalizadas/imp-1/lancamentos')
      .send({ updates: [{ id: L1, conta_debito: '4.105', conta_credito: '2101', hist_code: '186', origem_debito: 'manual' }] });
    expect(res.status).toBe(200);

    expect(rpcOps[0]).toEqual({
      fn: 'personalizada_salvar',
      args: {
        p_importacao: 'imp-1',
        p_updates: [{ id: L1, conta_debito: '4105', conta_credito: '2101', hist_code: '186', ignorado: false, origem_debito: 'manual' }],
      },
    });
    expect(rpcOps[1]).toEqual({
      fn: 'personalizada_aprender',
      args: {
        p_client: CLIENTE,
        p_rows: [
          { lado: 'debito', descricao: 'ENERGIA ELETRICA', rotulo: 'Energia Elétrica', conta: '4105' },
          { lado: 'credito', descricao: 'CEMIG', rotulo: 'CEMIG', conta: '2101' },
          { lado: 'debito', descricao: 'ENERGIA ELETRICA', rotulo: 'ENERGIA ELETRICA', conta: '4105' },
        ],
      },
    });
    expect(res.body.importacao.totais).toEqual({ qtd: 2, ignorados: 1 });
    expect(res.body.lancamentos).toHaveLength(3);
  });

  it('404 quando nada foi atualizado; 400 com lista vazia', async () => {
    expect((await request(appSalvar(0).app).patch('/personalizadas/x/lancamentos').send({ updates: [{ id: L1 }] })).status).toBe(404);
    expect((await request(appSalvar().app).patch('/personalizadas/x/lancamentos').send({ updates: [] })).status).toBe(400);
  });
});

describe('POST /personalizadas/:id/export — arquivo do Domínio', () => {
  const imp = {
    id: 'imp-1',
    lote_numero: 117,
    period_start: '2026-10-01',
    period_end: '2026-10-31',
    client: { dominio_code: '168', cnpj: '11222333000181' },
  };
  const lanc = (over: Record<string, unknown>) => ({
    id: L1, ordem: 0, data: '2026-10-02', valor: '350.00', historico: 'NF 1234 conta de luz',
    conta_debito: '4105', conta_credito: '2101', hist_code: '186', ignorado: false, ...over,
  });

  function appExport(lancamentos: unknown[]) {
    return appWith(
      handlerFor({
        'personalizadas.select': () => imp,
        'personalizadas.update': () => null,
        personalizada_lancamentos: () => lancamentos,
      }),
    );
  }

  it('débito e crédito de cada lançamento como foram digitados; inativado fica de fora; marca como gerado', async () => {
    const { app, ops, rpcOps } = appExport([
      lanc({}),
      lanc({ id: L2, ordem: 1, data: '2026-10-05', valor: '2000.00', conta_debito: '4110', conta_credito: '2105', historico: 'Aluguel outubro' }),
      lanc({ id: 'l3', ordem: 2, ignorado: true, conta_debito: null }),
    ]);
    const res = await request(app).post('/personalizadas/imp-1/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('(168) Dominio 10-2026 Personalizada.txt');
    expect(res.headers['x-export-linhas']).toBe(String(1 + 2 * 2 + 1));

    const body = res.body instanceof Buffer ? res.body : Buffer.from(res.text, 'latin1');
    const linhas = body.toString('latin1').split('\r\n');
    expect(linhas[0]).toMatch(/^0100001681122233300018101\/10\/202631\/10\/2026N05000001171/);
    const r03 = linhas.filter((l) => l.startsWith('03'));
    // 03 + seq(7) + débito(7) + crédito(7) + valor(15) + histórico(7) + complemento
    expect(r03.map((l) => [l.slice(9, 16), l.slice(16, 23), l.slice(23, 38), l.slice(38, 45), l.slice(45, 75).trimEnd()])).toEqual([
      ['0004105', '0002101', '000000000035000', '0000186', 'NF 1234 CONTA DE LUZ'],
      ['0004110', '0002105', '000000000200000', '0000186', 'ALUGUEL OUTUBRO'],
    ]);

    const marcou = ops.find((o) => o.table === 'personalizadas' && o.verb === 'update')?.payload as Record<string, unknown>;
    expect(marcou.status).toBe('gerado');
    expect(marcou.gerado_em).toEqual(expect.any(String));
    // módulo sem banco: não mexe no saldo de cliente nenhum
    expect(rpcOps).toHaveLength(0);
    expect(res.headers['x-saldo-cliente']).toBeUndefined();
  });

  it('400 com as linhas que ainda estão sem débito, crédito ou histórico', async () => {
    const { app, ops } = appExport([lanc({}), lanc({ ordem: 1, conta_credito: null }), lanc({ ordem: 2, hist_code: '' })]);
    const res = await request(app).post('/personalizadas/imp-1/export');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/2 lançamento\(s\) ainda sem conta de débito, conta de crédito ou código de histórico/);
    expect(res.body.details.ordens).toEqual([1, 2]);
    expect(ops.some((o) => o.verb === 'update')).toBe(false);
  });

  it('400 quando não há lançamento ativo; 404 quando a importação não existe', async () => {
    expect((await request(appExport([lanc({ ignorado: true })]).app).post('/personalizadas/imp-1/export')).status).toBe(400);
    const { app } = appWith(handlerFor({ 'personalizadas.select': () => null }));
    expect((await request(app).post('/personalizadas/nope/export')).status).toBe(404);
  });
});

describe('cabeçalho, memória e exclusão', () => {
  it('PATCH /:id muda lote e código de histórico; nada pra mudar = 400', async () => {
    const { app, ops } = appWith(handlerFor({ 'personalizadas.update': (op) => ({ id: 'imp-1', ...(op.payload as object) }) }));
    const res = await request(app).patch('/personalizadas/imp-1').send({ lote_numero: 9, hist_code: '138', status: 'gerado' });
    expect(res.status).toBe(200);
    // só o que o cabeçalho pode mudar
    expect(ops[0]!.payload).toEqual({ lote_numero: 9, hist_code: '138' });
    expect((await request(app).patch('/personalizadas/imp-1').send({})).status).toBe(400);
  });

  it('GET /memorias lista a memória do cliente (e não cai na rota /:id)', async () => {
    const { app, ops } = appWith(handlerFor({ personalizada_memorias: () => [{ id: 'm1', lado: 'debito', descricao: 'ALUGUEL', conta: '4110' }] }));
    const res = await request(app).get(`/personalizadas/memorias?client_id=${CLIENTE}`);
    expect(res.status).toBe(200);
    expect(res.body.memorias).toHaveLength(1);
    expect(ops[0]).toMatchObject({ table: 'personalizada_memorias', filters: [['client_id', CLIENTE]] });
  });

  it('DELETE /memorias/:id e DELETE /:id: 204, ou 404 se não achou', async () => {
    const achou = appWith(() => ({ data: null, error: null, count: 1 }));
    expect((await request(achou.app).delete('/personalizadas/memorias/m1')).status).toBe(204);
    expect((await request(achou.app).delete('/personalizadas/imp-1')).status).toBe(204);
    expect(achou.ops.map((o) => [o.table, o.verb])).toEqual([
      ['personalizada_memorias', 'delete'],
      ['personalizadas', 'delete'],
    ]);
    const nada = appWith(() => ({ data: null, error: null, count: 0 }));
    expect((await request(nada.app).delete('/personalizadas/imp-1')).status).toBe(404);
  });
});
