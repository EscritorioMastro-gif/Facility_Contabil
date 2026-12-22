/** Coluna Banco da Nova importação Excel: um extrato por conta de banco + memória das contas. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('./parserClient.js', () => ({ callParser: vi.fn(), callParserExcel: vi.fn(), lerPlanilha: vi.fn() }));
import { callParserExcel, lerPlanilha, type ParseResult } from './parserClient.js';
import { statementsRouter } from './router.js';
import { impressaoDoExtrato } from './impressao.js';
import { errorHandler } from '../middleware/error.js';
import { makeFakeSupabase, type FakeHandler, type FakeOp, type FakeRpcHandler } from '../test/fakeSupabase.js';

const parser = vi.mocked(callParserExcel);
const CLIENTE = '11111111-1111-1111-1111-111111111111';
const MAPA = { aba: 0, data: 0, valor: 3, historico: [1], excluir: [], banco: 2 };

const t = (dia: string, description: string, amount_cents: number, direction: 'entrada' | 'saida', banco: string | null) => ({
  date: `2026-10-${dia}`,
  description,
  amount_cents,
  direction,
  raw: {},
  banco,
});
const lidos: ParseResult = {
  format: 'xlsx',
  bank_id: null,
  account_id: null,
  titular_doc: null,
  period_start: '2026-10-01',
  period_end: '2026-10-31',
  warnings: ['aviso do leitor'],
  transactions: [
    t('01', 'VENDA', 10000, 'entrada', 'Nubank'),
    t('02', 'TARIFA', 500, 'saida', 'Itaú'),
    t('03', 'PIX', 2000, 'saida', ' NUBANK '),
    t('04', 'ALUGUEL', 90000, 'saida', 'ITAU'),
  ],
};
const CONTAS = [
  { nome: 'Nubank', conta: '10002' },
  { nome: 'Itaú', conta: '10003' },
];

function montar(extra: Record<string, (op: FakeOp) => unknown> = {}, erroEm?: (op: FakeOp) => boolean, rpc?: FakeRpcHandler) {
  let n = 0;
  const base: Record<string, (op: FakeOp) => unknown> = {
    'clients.select': () => ({ id: CLIENTE, razao_social: 'EMPRESA C1', cnpj: '11222333000181' }),
    'statements.insert': () => ({ id: `s${++n}` }),
    'statements.update': (op) => ({ id: op.filters.find(([c]) => c === 'id')?.[1], ...(op.payload as object) }),
    'transactions.select': () => [],
    ...extra,
  };
  const handler: FakeHandler = (op) =>
    erroEm?.(op)
      ? { data: null, error: { message: 'boom', code: 'XX000' } }
      : { data: base[`${op.table}.${op.verb}`]?.(op) ?? null, error: null };
  const fake = makeFakeSupabase(handler, undefined, rpc);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = { userId: 'u1', email: 'a@b.com', token: 't' };
    req.escritorioId = 'esc-1';
    req.supabase = fake.client;
    next();
  });
  app.use('/statements', statementsRouter);
  app.use(errorHandler);
  const de = (table: string, verb: string) => fake.ops.filter((o) => o.table === table && o.verb === verb);
  return { app, ...fake, de };
}

function importar(app: express.Express, contas: unknown = CONTAS, campos: Record<string, string> = { confirmo_empresa: 'true' }) {
  let r = request(app).post('/statements/excel').field('client_id', CLIENTE).field('mapeamento', JSON.stringify(MAPA));
  if (contas) r = r.field('contas_banco', JSON.stringify(contas));
  for (const [k, v] of Object.entries(campos)) r = r.field(k, v);
  return r.attach('file', Buffer.from('PK'), 'controle.xlsm');
}

beforeEach(() => {
  parser.mockReset();
  parser.mockResolvedValue(structuredClone(lidos));
});

describe('POST /statements/excel com a coluna Banco', () => {
  it('um extrato por banco, cada um com a sua conta; grafias do mesmo banco ficam juntas', async () => {
    const { app, de } = montar();
    const res = await importar(app);

    expect(res.status).toBe(201);
    expect(res.body.extratos).toHaveLength(2);
    expect(res.body.warnings).toEqual(['aviso do leitor']);
    expect(parser).toHaveBeenCalledOnce();
    expect(de('statements', 'insert').map((o) => o.payload)).toMatchObject([
      { banco_conta_contabil: '10002', arquivo_nome: 'Nubank — controle.xlsm', excel_mapeamento: { ...MAPA, bancos: ['Nubank'] } },
      { banco_conta_contabil: '10003', arquivo_nome: 'Itaú — controle.xlsm', excel_mapeamento: { ...MAPA, bancos: ['Itaú'] } },
    ]);
    const lancs = de('transactions', 'insert').map((o) =>
      (o.payload as Array<{ statement_id: string; descricao_raw: string }>).map((x) => [x.statement_id, x.descricao_raw]),
    );
    expect(lancs).toEqual([
      [['s1', 'VENDA'], ['s1', 'PIX']],
      [['s2', 'TARIFA'], ['s2', 'ALUGUEL']],
    ]);
  });

  it('guarda a conta de cada banco na memória da empresa', async () => {
    const { app, de } = montar();
    await importar(app);
    const [up] = de('cliente_bancos', 'upsert');
    expect(up!.onConflict).toBe('client_id,chave');
    expect(up!.payload).toMatchObject([
      { client_id: CLIENTE, owner_id: 'esc-1', chave: 'nubank', nome: 'Nubank', conta_contabil: '10002' },
      { client_id: CLIENTE, owner_id: 'esc-1', chave: 'itau', nome: 'Itaú', conta_contabil: '10003' },
    ]);
  });

  it('bancos com a mesma conta entram num extrato só', async () => {
    const { app, de } = montar();
    const res = await importar(app, [CONTAS[0], { nome: 'Itaú', conta: '10002' }]);
    expect(res.status).toBe(201);
    expect(de('statements', 'insert').map((o) => (o.payload as { arquivo_nome: string }).arquivo_nome)).toEqual([
      'Nubank, Itaú — controle.xlsm',
    ]);
  });

  it('falta a conta de um banco (ou das linhas sem banco): 400 sem gravar nada', async () => {
    parser.mockResolvedValue({ ...lidos, transactions: [...lidos.transactions, t('05', 'X', 1, 'saida', null)] });
    const { app, de } = montar();
    const res = await importar(app, [CONTAS[0]]);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Informe a conta contábil de: Itaú, linhas sem banco.');
    expect(de('statements', 'insert')).toHaveLength(0);
  });

  it('linhas sem banco entram com a conta informada, mas não viram memória', async () => {
    parser.mockResolvedValue({ ...lidos, transactions: [t('05', 'X', 1, 'saida', null)] });
    const { app, de } = montar();
    expect((await importar(app, [{ nome: '', conta: '10009' }])).status).toBe(201);
    expect(de('cliente_bancos', 'upsert')).toHaveLength(0);
  });

  it('nomes demais = coluna errada: 400', async () => {
    parser.mockResolvedValue({ ...lidos, transactions: Array.from({ length: 21 }, (_, i) => t('01', 'X', 1, 'saida', `B${i}`)) });
    expect((await importar(montar().app)).body.error).toMatch(/21 nomes diferentes/);
  });

  it('trava em qualquer banco para tudo antes de criar o primeiro; a empresa se confirma uma vez só', async () => {
    const { app, de } = montar();
    const res = await importar(app, CONTAS, {});
    expect(res.status).toBe(409);
    expect(res.body.details.travas.map((x: { tipo: string }) => x.tipo)).toEqual(['confirmar_empresa']);
    expect(de('statements', 'insert')).toHaveLength(0);
  });

  it('sobreposição nos dois bancos vira uma trava só, com os números somados', async () => {
    const extrato = { id: 'x1', arquivo_nome: 'out.xlsx', period_start: null, period_end: null, origem_modulo: 'importacao', status: 'revisao', iguais: 2 };
    const { app, de } = montar({}, undefined, () => ({ data: { total: 2, iguais: 2, extratos: [extrato] }, error: null }));
    const res = await importar(app);
    expect(res.status).toBe(409);
    expect(res.body.details.travas).toHaveLength(1);
    expect(res.body.details.travas[0]).toMatchObject({ tipo: 'sobreposto', iguais: 4, total: 4, extratos: [{ id: 'x1' }] });
    expect(de('statements', 'insert')).toHaveLength(0);
    expect((await importar(app, CONTAS, { confirmo_empresa: 'true', liberar: 'sobreposto' })).status).toBe(201);
  });

  it('um dos bancos já importado: diz qual e não grava o outro', async () => {
    const doItau = impressaoDoExtrato(lidos.transactions.filter((x) => /ita/i.test(x.banco!)));
    const { app, de } = montar({
      'statements.select': (op) =>
        op.filters.some(([c, v]) => c === 'impressao' && v === doItau)
          ? [{ id: 'velho', client_id: CLIENTE, arquivo_nome: 'a.xlsx', origem_modulo: 'importacao', status: 'revisao', created_at: '2026-11-01' }]
          : null,
    });
    const res = await importar(app);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/^Itaú: Esse extrato já foi importado/);
    expect(de('statements', 'insert')).toHaveLength(0);
  });

  it('falha no 2º banco desfaz o 1º (tudo ou nada) e não mexe na memória', async () => {
    let n = 0;
    const { app, de, storageOps } = montar(
      { 'statements.select': (op) => (op.filters.some(([c]) => c === 'id') ? [{ storage_path: 'esc-1/s1/a.xlsm' }] : null) },
      (op) => op.table === 'transactions' && op.verb === 'insert' && ++n === 2,
    );
    const res = await importar(app);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(de('statements', 'delete').map((o) => o.filters)).toEqual([[['id', ['s1', 's2']]]]);
    expect(storageOps.at(-1)).toMatchObject({ action: 'remove', paths: ['esc-1/s1/a.xlsm'] });
    expect(de('cliente_bancos', 'upsert')).toHaveLength(0);
  });

  it('não conseguiu guardar a memória: a importação vale e avisa', async () => {
    const { app } = montar({}, (op) => op.table === 'cliente_bancos');
    const res = await importar(app);
    expect(res.status).toBe(201);
    expect(res.body.warnings.at(-1)).toMatch(/Não consegui guardar as contas/);
  });

  it('sem a coluna Banco, a conta do cabeçalho continua obrigatória', async () => {
    const res = await request(montar().app)
      .post('/statements/excel')
      .field('client_id', CLIENTE)
      .field('mapeamento', JSON.stringify({ ...MAPA, banco: null }))
      .attach('file', Buffer.from('PK'), 'a.xlsx');
    expect(res.status).toBe(400);
  });
});

describe('memória das contas dos bancos', () => {
  it('volta junto com a planilha do próximo mês', async () => {
    vi.mocked(lerPlanilha).mockResolvedValue({ formato: 'xlsx', abas: [], aba: 0, colunas: 0, linhas: [], total_linhas: 0, truncado: false });
    const memoria = [{ chave: 'nubank', nome: 'Nubank', conta_contabil: '10002' }];
    const { app } = montar({ 'cliente_bancos.select': () => memoria });
    const res = await request(app).post('/statements/excel/planilha').field('client_id', CLIENTE).attach('file', Buffer.from('PK'), 'a.xlsx');
    expect(res.body.bancos).toEqual(memoria);
  });

  const comConta = (antes: string) =>
    montar({
      'statements.select': () => ({ banco_conta_contabil: antes }),
      'statements.update': () => ({ id: 's1', client_id: CLIENTE, excel_mapeamento: { ...MAPA, bancos: ['Itaú'] } }),
    });

  it('corrigir a conta do banco na Revisão corrige a memória', async () => {
    const { app, de } = comConta('10003');
    expect((await request(app).patch('/statements/s1').send({ banco_conta_contabil: '10055' })).status).toBe(200);
    expect(de('cliente_bancos', 'upsert')[0]!.payload).toMatchObject([{ chave: 'itau', conta_contabil: '10055' }]);
  });

  it('salvar o cabeçalho sem trocar a conta não mexe na memória', async () => {
    const { app, de } = comConta('10003');
    await request(app).patch('/statements/s1').send({ banco_conta_contabil: '10003', lote_numero: 2 });
    expect(de('cliente_bancos', 'upsert')).toHaveLength(0);
  });
});
