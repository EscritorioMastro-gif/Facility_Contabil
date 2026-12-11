import { beforeEach, describe, expect, it, vi } from 'vitest';
import express, { Router } from 'express';
import request from 'supertest';

vi.mock('../statements/parserClient.js', () => ({ callParser: vi.fn(), callParserExcel: vi.fn(), lerPlanilha: vi.fn() }));
import { callParser } from '../statements/parserClient.js';
import { errorHandler } from '../middleware/error.js';
import { makeFakeSupabase, type FakeOp, type FakeRpcHandler } from '../test/fakeSupabase.js';
import { porPapel } from '../routes/papel.js';
import { portalClientesRouter } from './clientes.js';
import { portalExtratosRouter } from './extratos.js';
import { portalClassificacoesRouter } from './classificacoes.js';
import { impressaoDoExtrato } from '../statements/impressao.js';

const mockedParser = vi.mocked(callParser);

const LOGIN = 'login-cliente';
const ESCRITORIO = 'escritorio-1';
const EMP_A = '11111111-1111-1111-1111-111111111111'; // liberada
const EMP_B = '22222222-2222-2222-2222-222222222222'; // liberada, mas inativa
const EMP_X = '33333333-3333-3333-3333-333333333333'; // de outro cliente
const ST_A = 'aaaaaaaa-0000-0000-0000-000000000001'; // EMP_A, ainda no módulo Classificação
const ST_PUXADO = 'aaaaaaaa-0000-0000-0000-000000000002'; // EMP_A, já puxado pra Importação
const ST_IMPORTACAO = 'aaaaaaaa-0000-0000-0000-000000000003'; // EMP_A, nasceu na Importação
const ST_X = 'aaaaaaaa-0000-0000-0000-000000000004'; // empresa de outro cliente

const empresa = (id: string, ativo = true) => ({
  id,
  owner_id: ESCRITORIO,
  razao_social: `EMPRESA ${id.slice(0, 1)}`,
  cnpj: '11222333000181',
  hist_code_entrada: '201',
  hist_code_saida: '202',
  saldo_inicial: '150.00',
  ativo,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  // campos que o portal NUNCA pode devolver
  banco_conta_contabil: '10002',
  dominio_code: '168',
});
const EMPRESAS: Record<string, ReturnType<typeof empresa>> = {
  [EMP_A]: empresa(EMP_A),
  [EMP_B]: empresa(EMP_B, false),
  [EMP_X]: empresa(EMP_X),
};
const ACESSOS = [
  { id: 'ac-1', user_id: LOGIN, client_id: EMP_A },
  { id: 'ac-2', user_id: LOGIN, client_id: EMP_B },
];

const extrato = (id: string, client_id: string, status: string, origem_modulo = 'classificacao') => ({
  id,
  client_id,
  arquivo_nome: 'extrato.ofx',
  formato: 'ofx',
  period_start: '2026-09-01',
  period_end: '2026-09-30',
  status,
  origem_modulo,
  totais: { qtd: 1 },
  erro_msg: null,
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  storage_path: `${ESCRITORIO}/${id}/extrato.ofx`,
  banco_conta_contabil: '10002',
  client: { razao_social: 'EMPRESA A', cnpj: '11222333000181' },
});
const EXTRATOS: Record<string, ReturnType<typeof extrato>> = {
  [ST_A]: extrato(ST_A, EMP_A, 'classificacao'),
  [ST_PUXADO]: extrato(ST_PUXADO, EMP_A, 'revisao'),
  [ST_IMPORTACAO]: extrato(ST_IMPORTACAO, EMP_A, 'revisao', 'importacao'),
  [ST_X]: extrato(ST_X, EMP_X, 'classificacao'),
};
const LANCAMENTO = {
  id: 'tx-1',
  ordem: 0,
  data: '2026-09-02',
  descricao_raw: 'PIX ENVIADO',
  valor: '10.00',
  direction: 'saida',
  ignorado: false,
  classificacao_id: null,
  // o banco tem, o portal não devolve
  conta_contabil: '467',
  hist_code: '186',
};
const CLASSIF_A = { id: '0c0c0c0c-0000-4000-8000-00000000000a', client_id: EMP_A, direction: 'saida', nome: 'AGUA', ativo: true };
const CLASSIF_X = { id: '0c0c0c0c-0000-4000-8000-00000000000b', client_id: EMP_X, direction: 'saida', nome: 'LUZ', ativo: true };
/** "TRANSFERÊNCIA ENTRE CONTAS" da lista geral (o sistema usa; só vale com o outro lado). */
const CLASSIF_TRANSF = {
  id: '0c0c0c0c-0000-4000-8000-00000000000c',
  client_id: EMP_A,
  direction: 'saida',
  nome: 'TRANSFERÊNCIA ENTRE CONTAS',
  ativo: true,
  geral: { regra_sistema: 'transferencia' },
};
/** Lançamento que o sistema classificou (resgate de aplicação) — o cliente não troca. */
const TX_SISTEMA = '0f0f0f0f-0000-4000-8000-00000000000a';
const LANC_SISTEMA = [{ id: TX_SISTEMA, regra_sistema: 'resgate', classificacao_id: '0c0c0c0c-0000-4000-8000-0000000000ff' }];

const GERAL_ENERGIA = '0e0e0e0e-0000-4000-8000-000000000001';
const GERAIS = [
  { id: GERAL_ENERGIA, owner_id: ESCRITORIO, direction: 'saida', nome: 'ENERGIA ELÉTRICA' },
  { id: '0e0e0e0e-0000-4000-8000-000000000002', owner_id: 'outro-escritorio', direction: 'saida', nome: 'DE OUTRO' },
];
/** Impressão dos lançamentos lidos que já existe em outro extrato da empresa (ver statements/impressao.ts). */
let IMPRESSAO_REPETIDA = '';

const filtro = (op: FakeOp, col: string) => op.filters.find(([c]) => c === col)?.[1];

/** Uma parte aprovada pelo cliente (o banco guarda o IP; o portal não devolve). */
const APROVACAO_PARCIAL = {
  id: 'ap-1',
  email: 'cliente@empresa.com',
  aprovado_em: '2026-11-18T14:00:00Z',
  qtd: 40,
  pendentes: 51,
  novos: 40,
  entradas: '1000.00',
  saidas: '500.00',
  ip: '200.150.10.20',
};

/** Banco falso com a regra que importa: acessos, empresas ativas, extratos e classificações. */
function banco(op: FakeOp) {
  const ativo = filtro(op, 'ativo');
  switch (op.table) {
    case 'cliente_acessos': {
      const userId = filtro(op, 'user_id');
      const clientId = filtro(op, 'client_id');
      const linhas = ACESSOS.filter((a) => a.user_id === userId && (!clientId || a.client_id === clientId));
      return { data: op.single ? (linhas[0] ?? null) : linhas, error: null };
    }
    case 'clients': {
      const ids = (filtro(op, 'id') as string | string[] | undefined) ?? [];
      const lista = (Array.isArray(ids) ? ids : [ids])
        .map((id) => EMPRESAS[id])
        .filter((e) => e && (ativo === undefined || e.ativo === ativo));
      return { data: op.single ? (lista[0] ?? null) : lista, error: null };
    }
    case 'statements': {
      if (op.verb === 'insert') return { data: { id: 'st-novo' }, error: null };
      if (op.verb === 'update') {
        return { data: { ...extrato('st-novo', EMP_A, 'classificacao'), ...(op.payload as object) }, error: null };
      }
      if (op.verb === 'delete') return { data: null, error: null };
      // trava de duplicado: extrato com os mesmos lançamentos
      const impressao = filtro(op, 'impressao');
      if (impressao) return { data: impressao === IMPRESSAO_REPETIDA ? [EXTRATOS[ST_A]] : [], error: null };
      const id = filtro(op, 'id') as string | undefined;
      if (id) return { data: EXTRATOS[id] ?? null, error: null };
      const ids = filtro(op, 'client_id') as string[];
      return { data: Object.values(EXTRATOS).filter((s) => ids.includes(s.client_id)), error: null };
    }
    case 'transactions': {
      if (op.verb === 'insert') return { data: null, error: null };
      const ids = filtro(op, 'id');
      if (op.verb === 'select' && Array.isArray(ids)) {
        return { data: LANC_SISTEMA.filter((t) => ids.includes(t.id)), error: null };
      }
      if (op.verb === 'select' && op.single === undefined && !op.range) return { data: null, error: null, count: 0 };
      return { data: [LANCAMENTO], error: null };
    }
    case 'classificacoes_gerais': {
      const ids = filtro(op, 'id') as string[] | undefined;
      const dono = filtro(op, 'owner_id');
      const donos = Array.isArray(dono) ? dono : [dono];
      return {
        data: GERAIS.filter((g) => donos.includes(g.owner_id) && (!ids || ids.includes(g.id))),
        error: null,
      };
    }
    case 'classificacoes': {
      const todas = [CLASSIF_A, CLASSIF_X];
      if (op.verb === 'insert' || op.verb === 'upsert') return { data: null, error: null };
      if (op.verb === 'delete') return { data: null, error: null };
      const id = filtro(op, 'id');
      if (Array.isArray(id)) return { data: [...todas, CLASSIF_TRANSF].filter((c) => id.includes(c.id)), error: null };
      if (id) return { data: todas.find((c) => c.id === id) ?? null, error: null };
      return { data: todas.filter((c) => c.client_id === filtro(op, 'client_id')), error: null };
    }
    case 'classificacao_aprovacoes':
      return {
        data: filtro(op, 'statement_id') === ST_A ? [APROVACAO_PARCIAL] : [],
        error: null,
      };
    case 'mapping_rules':
      return { data: [], error: null };
    default:
      return { data: null, error: null };
  }
}

function appCliente(rpc: FakeRpcHandler = () => ({ data: 1, error: null })) {
  const fake = makeFakeSupabase(banco, () => ({ error: null }), rpc);
  const escritorio = Router().use((_req, res) => {
    res.json({ atendido_por: 'escritorio' });
  });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = { userId: LOGIN, email: 'cliente@empresa.com', token: 't', papel: 'cliente' };
    req.supabaseAdmin = fake.client;
    next();
  });
  app.use('/clients', porPapel({ escritorio, cliente: portalClientesRouter }));
  app.use('/statements', porPapel({ escritorio, cliente: portalExtratosRouter }));
  app.use('/classificacoes', porPapel({ escritorio, cliente: portalClassificacoesRouter }));
  app.use(errorHandler);
  return { app, ...fake };
}

beforeEach(() => mockedParser.mockReset());

describe('portal do cliente — empresas', () => {
  it('lista só as empresas liberadas e ativas, sem dados contábeis', async () => {
    const { app } = appCliente();
    const res = await request(app).get('/clients?ativo=true');
    expect(res.status).toBe(200);
    expect(res.body.clients.map((c: { id: string }) => c.id)).toEqual([EMP_A]);
    expect(res.body.clients[0]).toMatchObject({ banco_conta_contabil: null, dominio_code: '', saldo_inicial: '0' });
  });

  it('não cadastra nem edita cliente (403)', async () => {
    const { app } = appCliente();
    expect((await request(app).post('/clients').send({})).status).toBe(403);
    expect((await request(app).patch(`/clients/${EMP_A}`).send({})).status).toBe(403);
  });
});

describe('portal do cliente — extratos', () => {
  it('lista só extratos do módulo Classificação das empresas dele, sem campos contábeis', async () => {
    const { app, ops } = appCliente();
    const res = await request(app).get('/statements?origem_modulo=classificacao');
    expect(res.status).toBe(200);
    const op = ops.find((o) => o.table === 'statements')!;
    expect(op.filters).toContainEqual(['client_id', [EMP_A]]);
    expect(op.filters).toContainEqual(['origem_modulo', 'classificacao']);
    for (const s of res.body.statements) expect(s.banco_conta_contabil).toBeNull();
  });

  it('extrato de empresa de outro cliente: 404', async () => {
    const { app } = appCliente();
    expect((await request(app).get(`/statements/${ST_X}`)).status).toBe(404);
  });

  it('extrato que nasceu na Importação: 404', async () => {
    const { app } = appCliente();
    expect((await request(app).get(`/statements/${ST_IMPORTACAO}`)).status).toBe(404);
  });

  it('abre o extrato da empresa dele sem conta contábil nem histórico', async () => {
    const { app } = appCliente();
    const res = await request(app).get(`/statements/${ST_A}`);
    expect(res.status).toBe(200);
    expect(res.body.statement).toMatchObject({ id: ST_A, banco_conta_contabil: null, storage_path: null });
    expect(res.body.transactions[0]).toMatchObject({ id: 'tx-1', conta_contabil: null, hist_code: null });
  });

  it('classifica: grava pela função do portal e devolve os lançamentos', async () => {
    const { app, rpcOps } = appCliente();
    const updates = [
      { id: '0f0f0f0f-0000-4000-8000-000000000001', classificacao_id: CLASSIF_A.id },
      { id: '0f0f0f0f-0000-4000-8000-000000000002', classificacao_id: null },
    ];
    const res = await request(app).patch(`/statements/${ST_A}/classificacao`).send({ updates });
    expect(res.status).toBe(200);
    expect(rpcOps[0]).toEqual({
      fn: 'update_transactions_classificacao_portal',
      args: { p_statement: ST_A, p_updates: updates },
    });
  });

  it('lançamento classificado pelo sistema não troca (nada é gravado)', async () => {
    const { app, rpcOps } = appCliente();
    const res = await request(app)
      .patch(`/statements/${ST_A}/classificacao`)
      .send({
        updates: [
          { id: '0f0f0f0f-0000-4000-8000-000000000001', classificacao_id: CLASSIF_A.id },
          { id: TX_SISTEMA, classificacao_id: CLASSIF_A.id },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/classificado pelo sistema/);
    expect(res.body.details).toEqual({ ids: [TX_SISTEMA] });
    expect(rpcOps).toHaveLength(0);
  });

  it('transferência entre contas sem o outro lado: devolve a mensagem e não grava nada', async () => {
    const msg =
      'Não é transferência entre contas: não há uma entrada de R$ 10,00 entre 02/09 e 04/09 nas outras contas da empresa já enviadas (conta 2222).';
    const { app, rpcOps } = appCliente(({ fn }) =>
      fn === 'escolher_transferencia' ? { data: { ok: false, mensagem: msg }, error: null } : { data: 1, error: null },
    );
    const tx = '0f0f0f0f-0000-4000-8000-000000000001';
    const res = await request(app)
      .patch(`/statements/${ST_A}/classificacao`)
      .send({
        updates: [
          { id: '0f0f0f0f-0000-4000-8000-000000000002', classificacao_id: CLASSIF_A.id },
          { id: tx, classificacao_id: CLASSIF_TRANSF.id },
        ],
      });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(msg);
    expect(res.body.details.ids).toEqual([tx]);
    expect(rpcOps).toEqual([{ fn: 'escolher_transferencia', args: { p_tx: tx, p_gravar: false } }]);
  });

  it('transferência entre contas com o outro lado: grava as outras e marca o par pelo sistema', async () => {
    const { app, rpcOps } = appCliente(({ fn }) =>
      fn === 'escolher_transferencia' ? { data: { ok: true, par: 'tx-par' }, error: null } : { data: 1, error: null },
    );
    const tx = '0f0f0f0f-0000-4000-8000-000000000001';
    const outra = { id: '0f0f0f0f-0000-4000-8000-000000000002', classificacao_id: CLASSIF_A.id };
    const res = await request(app)
      .patch(`/statements/${ST_A}/classificacao`)
      .send({ updates: [outra, { id: tx, classificacao_id: CLASSIF_TRANSF.id }] });
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(2);
    expect(rpcOps).toEqual([
      { fn: 'escolher_transferencia', args: { p_tx: tx, p_gravar: false } },
      { fn: 'update_transactions_classificacao_portal', args: { p_statement: ST_A, p_updates: [outra] } },
      { fn: 'escolher_transferencia', args: { p_tx: tx, p_gravar: true } },
    ]);
  });

  it('não classifica extrato já puxado pra Importação', async () => {
    const { app, rpcOps } = appCliente();
    const res = await request(app)
      .patch(`/statements/${ST_PUXADO}/classificacao`)
      .send({ updates: [{ id: '0f0f0f0f-0000-4000-8000-000000000001', classificacao_id: null }] });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/já foi enviado/);
    expect(rpcOps).toHaveLength(0);
  });

  it('não aceita classificação de outra empresa', async () => {
    const { app, rpcOps } = appCliente();
    const res = await request(app)
      .patch(`/statements/${ST_A}/classificacao`)
      .send({ updates: [{ id: '0f0f0f0f-0000-4000-8000-000000000001', classificacao_id: CLASSIF_X.id }] });
    expect(res.status).toBe(400);
    expect(rpcOps).toHaveLength(0);
  });

  it('exclui só enquanto está no módulo Classificação (e apaga o arquivo)', async () => {
    const { app, ops, storageOps } = appCliente();
    expect((await request(app).delete(`/statements/${ST_PUXADO}`)).status).toBe(400);
    expect(ops.some((o) => o.table === 'statements' && o.verb === 'delete')).toBe(false);

    expect((await request(app).delete(`/statements/${ST_A}`)).status).toBe(204);
    expect(storageOps).toContainEqual({ bucket: 'statements', action: 'remove', paths: [`${ESCRITORIO}/${ST_A}/extrato.ofx`] });
    expect(ops.some((o) => o.table === 'statements' && o.verb === 'delete')).toBe(true);
  });

  it('envia extrato: fica do escritório, marcado como enviado pelo cliente, com os históricos do cadastro', async () => {
    mockedParser.mockResolvedValue({
      format: 'ofx',
      bank_id: null,
      account_id: null,
      titular_doc: '11222333000181',
      period_start: '2026-09-01',
      period_end: '2026-09-30',
      warnings: [],
      transactions: [{ date: '2026-09-02', description: 'PIX', amount_cents: 1000, direction: 'saida', raw: {} }],
    });
    const { app, ops, storageOps, rpcOps } = appCliente();
    const res = await request(app)
      .post('/statements/classificar')
      .field('client_id', EMP_A)
      .attach('file', Buffer.from('<OFX></OFX>'), 'set.ofx');
    expect(res.status).toBe(201);
    // aplicação/resgate/rendimento e transferência entre contas: o sistema classifica logo depois de gravar
    expect(rpcOps).toContainEqual({ fn: 'classificar_pelo_sistema', args: { p_statement: 'st-novo' } });

    const insert = ops.find((o) => o.table === 'statements' && o.verb === 'insert')!.payload as Record<string, unknown>;
    expect(insert).toMatchObject({
      owner_id: ESCRITORIO,
      client_id: EMP_A,
      enviado_por: LOGIN,
      origem_modulo: 'classificacao',
      hist_code_entrada: '201',
      hist_code_saida: '202',
    });
    expect(storageOps[0]?.path).toBe(`${ESCRITORIO}/st-novo/set.ofx`);
    const txns = ops.find((o) => o.table === 'transactions' && o.verb === 'insert')!.payload as Array<
      Record<string, unknown>
    >;
    expect(txns[0]).toMatchObject({ owner_id: ESCRITORIO, hist_code: '202' });
    expect(res.body.statement).toMatchObject({ status: 'classificacao', banco_conta_contabil: null });
  });

  it('o mesmo extrato enviado de novo é recusado e o que acabou de ser criado é apagado', async () => {
    const lidos = [{ date: '2026-09-02', description: 'PIX', amount_cents: 1000, direction: 'saida' as const, raw: {} }];
    mockedParser.mockResolvedValue({
      format: 'ofx',
      bank_id: null,
      account_id: null,
      titular_doc: '11222333000181',
      period_start: '2026-09-01',
      period_end: '2026-09-30',
      warnings: [],
      transactions: lidos,
    });
    IMPRESSAO_REPETIDA = impressaoDoExtrato(lidos);
    try {
      const { app, ops, storageOps } = appCliente();
      const res = await request(app)
        .post('/statements/classificar')
        .field('client_id', EMP_A)
        .attach('file', Buffer.from('<OFX></OFX>'), 'set-de-novo.ofx');
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/já foi importado: "extrato\.ofx", de 01\/09\/2026 a 30\/09\/2026/);
      expect(ops.some((o) => o.table === 'transactions' && o.verb === 'insert')).toBe(false);
      expect(ops.find((o) => o.table === 'statements' && o.verb === 'delete')?.filters).toContainEqual(['id', 'st-novo']);
      expect(storageOps.some((s) => s.action === 'remove')).toBe(true);
    } finally {
      IMPRESSAO_REPETIDA = '';
    }
  });

  it('não envia extrato pra empresa que não é dele (nem cria nada)', async () => {
    const { app, ops } = appCliente();
    const res = await request(app)
      .post('/statements/classificar')
      .field('client_id', EMP_X)
      .attach('file', Buffer.from('<OFX></OFX>'), 'set.ofx');
    expect(res.status).toBe(404);
    expect(ops.some((o) => o.verb === 'insert')).toBe(false);
    expect(mockedParser).not.toHaveBeenCalled();
  });

  it('importação, revisão e arquivo do Domínio são do escritório (403)', async () => {
    const { app } = appCliente();
    expect((await request(app).post('/statements').send({})).status).toBe(403);
    expect((await request(app).post(`/statements/${ST_A}/export`)).status).toBe(403);
    expect((await request(app).patch(`/statements/${ST_A}/transactions`).send({ updates: [] })).status).toBe(403);
    expect((await request(app).patch(`/statements/${ST_A}`).send({ status: 'revisao' })).status).toBe(403);
  });
});

describe('portal do cliente — aprovação das classificações', () => {
  it('aprova: registra pela função do portal com o login, o e-mail e o IP dele', async () => {
    const { app, rpcOps } = appCliente();
    const res = await request(app).post(`/statements/${ST_A}/aprovacao`).set('CF-Connecting-IP', '200.150.10.20');
    expect(res.status).toBe(200);
    expect(rpcOps).toEqual([
      {
        fn: 'aprovar_classificacao',
        args: { p_statement: ST_A, p_user: LOGIN, p_email: 'cliente@empresa.com', p_ip: '200.150.10.20' },
      },
    ]);
    expect(res.body.statement).toMatchObject({ id: ST_A, aprovado_em: null, banco_conta_contabil: null });
  });

  it('aprova também depois que o escritório puxou pra Importação', async () => {
    const { app, rpcOps } = appCliente();
    expect((await request(app).post(`/statements/${ST_PUXADO}/aprovacao`)).status).toBe(200);
    expect(rpcOps[0]?.fn).toBe('aprovar_classificacao');
  });

  it('sem IP da Cloudflare (dev), vai o IP da conexão', async () => {
    const { app, rpcOps } = appCliente();
    await request(app).post(`/statements/${ST_A}/aprovacao`);
    expect((rpcOps[0]?.args as { p_ip: string | null }).p_ip).toMatch(/127\.0\.0\.1|::1/);
  });

  it('regra da aprovação (nada classificado, nada novo): 400 com a mensagem do banco', async () => {
    const { app } = appCliente(() => ({
      data: null,
      error: { code: '22023', message: 'Classifique pelo menos um lançamento antes de aprovar.' },
    }));
    const res = await request(app).post(`/statements/${ST_A}/aprovacao`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/pelo menos um lançamento/);
  });

  it('histórico das aprovações do extrato dele, sem o IP', async () => {
    const { app } = appCliente();
    const res = await request(app).get(`/statements/${ST_A}/aprovacoes`);
    expect(res.status).toBe(200);
    expect(res.body.aprovacoes).toEqual([
      {
        id: 'ap-1',
        email: 'cliente@empresa.com',
        aprovado_em: '2026-11-18T14:00:00Z',
        qtd: 40,
        pendentes: 51,
        novos: 40,
        entradas: '1000.00',
        saidas: '500.00',
      },
    ]);
  });

  it('histórico de extrato de outra empresa: 404', async () => {
    const { app } = appCliente();
    expect((await request(app).get(`/statements/${ST_X}/aprovacoes`)).status).toBe(404);
  });

  it('extrato de outra empresa ou que nasceu na Importação: 404, sem aprovar nada', async () => {
    const { app, rpcOps } = appCliente();
    expect((await request(app).post(`/statements/${ST_X}/aprovacao`)).status).toBe(404);
    expect((await request(app).post(`/statements/${ST_IMPORTACAO}/aprovacao`)).status).toBe(404);
    expect(rpcOps).toHaveLength(0);
  });
});

describe('portal do cliente — classificações', () => {
  it('lista as da empresa dele; de outra empresa, 404', async () => {
    const { app } = appCliente();
    const ok = await request(app).get(`/classificacoes?client_id=${EMP_A}&direction=saida`);
    expect(ok.status).toBe(200);
    expect(ok.body.classificacoes.map((c: { id: string }) => c.id)).toEqual([CLASSIF_A.id]);
    expect((await request(app).get(`/classificacoes?client_id=${EMP_X}`)).status).toBe(404);
  });

  it('não cria classificação avulsa: só escolhe da lista geral', async () => {
    const { app, ops } = appCliente();
    const res = await request(app).post('/classificacoes').send({ client_id: EMP_A, direction: 'saida', nome: 'Energia' });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/lista geral/i);
    expect(ops.some((o) => o.verb === 'insert' || o.verb === 'upsert')).toBe(false);
  });

  it('vê a lista geral do escritório dele (não a de outro), sem poder editar', async () => {
    const { app } = appCliente();
    const res = await request(app).get('/classificacoes/gerais?direction=saida');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ gerais: [GERAIS[0]], pode_editar: false });
  });

  it('escolhe da lista geral: entra na empresa dele, em nome do escritório, ligada ao item', async () => {
    const { app, ops } = appCliente();
    const res = await request(app).post('/classificacoes/da-lista-geral').send({ client_id: EMP_A, geral_ids: [GERAL_ENERGIA] });
    expect(res.status).toBe(201);
    const payload = ops.find((o) => o.table === 'classificacoes' && o.verb === 'upsert')!.payload;
    expect(payload).toEqual([
      { owner_id: ESCRITORIO, client_id: EMP_A, direction: 'saida', nome: 'ENERGIA ELÉTRICA', geral_id: GERAL_ENERGIA },
    ]);
  });

  it('não escolhe pra empresa que não é dele, nem item da lista de outro escritório', async () => {
    const { app, ops } = appCliente();
    const outraEmpresa = await request(app).post('/classificacoes/da-lista-geral').send({ client_id: EMP_X, geral_ids: [GERAL_ENERGIA] });
    expect(outraEmpresa.status).toBe(404);
    const outroEscritorio = await request(app)
      .post('/classificacoes/da-lista-geral')
      .send({ client_id: EMP_A, geral_ids: [GERAIS[1]!.id] });
    expect(outroEscritorio.status).toBe(400);
    expect(ops.some((o) => o.verb === 'insert' || o.verb === 'upsert')).toBe(false);
  });

  it('não renomeia (o nome vem da lista geral)', async () => {
    const { app } = appCliente();
    const res = await request(app).patch(`/classificacoes/${CLASSIF_A.id}`).send({ nome: 'OUTRO NOME' });
    expect(res.status).toBe(403);
  });
});

describe('login do escritório', () => {
  it('segue nos routers de sempre', async () => {
    const fake = makeFakeSupabase(banco);
    const escritorio = Router().use((_req, res) => {
      res.json({ atendido_por: 'escritorio' });
    });
    const app = express();
    app.use((req, _res, next) => {
      req.auth = { userId: ESCRITORIO, email: 'x@escritorio.com', token: 't' };
      req.supabaseAdmin = fake.client;
      next();
    });
    app.use('/statements', porPapel({ escritorio, cliente: portalExtratosRouter }));
    const res = await request(app).get('/statements');
    expect(res.body).toEqual({ atendido_por: 'escritorio' });
    expect(fake.ops).toHaveLength(0);
  });
});
