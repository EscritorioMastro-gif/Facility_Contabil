/** Coluna Banco da Nova importação Excel: um extrato só, com o banco em cada lançamento + memória das contas. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('./parserClient.js', () => ({ callParser: vi.fn(), callParserExcel: vi.fn(), lerPlanilha: vi.fn() }));
import { callParserExcel, lerPlanilha, type ParseResult } from './parserClient.js';
import { statementsRouter } from './router.js';
import { errorHandler } from '../middleware/error.js';
import { makeFakeSupabase, type FakeHandler, type FakeOp, type FakeRpcHandler } from '../test/fakeSupabase.js';
import { PLANILHA } from '../test/xlsx.js';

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
  return r.attach('file', PLANILHA, 'controle.xlsm');
}

beforeEach(() => {
  parser.mockReset();
  parser.mockResolvedValue(structuredClone(lidos));
});

describe('POST /statements/excel com a coluna Banco', () => {
  it('um extrato só, com o banco em cada lançamento e a conta de cada banco', async () => {
    const { app, de } = montar();
    const res = await importar(app);

    expect(res.status).toBe(201);
    expect(res.body.warnings).toEqual(['aviso do leitor']);
    expect(parser).toHaveBeenCalledOnce();
    expect(de('statements', 'insert').map((o) => o.payload)).toMatchObject([
      { banco_conta_contabil: null, bancos: CONTAS, arquivo_nome: 'controle.xlsm', excel_mapeamento: MAPA },
    ]);
    const lancs = de('transactions', 'insert').flatMap((o) => o.payload as Array<{ descricao_raw: string; banco: string }>);
    expect(lancs.map((x) => [x.descricao_raw, x.banco])).toEqual([
      ['VENDA', 'Nubank'], ['TARIFA', 'Itaú'], ['PIX', 'Nubank'], ['ALUGUEL', 'Itaú'],
    ]);
  });

  it('transferência entre os bancos: cada ponta com a conta do outro; com dúvida, não chuta', async () => {
    const tr = (dia: string, valor: number, dir: 'entrada' | 'saida', banco: string, classificacao: string) => ({ ...t(dia, 'PIX', valor, dir, banco), classificacao });
    parser.mockResolvedValue({
      ...lidos,
      transactions: [
        tr('10', 5000, 'saida', 'Nubank', 'Transferência de Saída'),
        tr('11', 5000, 'entrada', 'Itaú', 'Transferência de Entrada'),
        tr('11', 700, 'saida', 'Nubank', 'Transferência de Saída'),
        tr('11', 700, 'entrada', 'Itaú', 'Transferência de Entrada'),
        tr('12', 700, 'entrada', 'Itaú', 'Transferência de Entrada'),
        tr('10', 900, 'saida', 'Nubank', 'Compras'),
        tr('10', 900, 'entrada', 'Itaú', 'Vendas'),
      ],
    });
    const { app, de } = montar({ 'classificacoes.select': () => [] , 'classificacoes.insert': (op) => (op.payload as object[]).map((x, i) => ({ id: `k${i}`, ...x })), 'classificacoes.upsert': (op) => (op.payload as object[]).map((x, i) => ({ id: `k${i}`, ...x })) });
    const res = await importar(app);
    expect(res.status).toBe(201);
    const l = de('transactions', 'insert')[0]!.payload as Array<{ conta_contabil: string | null; origem_preenchimento: string }>;
    expect(l.map((x) => x.conta_contabil)).toEqual(['10003', '10002', null, null, null, null, null]);
    expect(l[0]!.origem_preenchimento).toBe('transferencia');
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

  it('bancos com a mesma conta: ela vale para o extrato inteiro', async () => {
    const { app, de } = montar();
    expect((await importar(app, [CONTAS[0], { nome: 'Itaú', conta: '10002' }])).status).toBe(201);
    expect(de('statements', 'insert')[0]!.payload).toMatchObject({ banco_conta_contabil: '10002' });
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

  it('travado (empresa não confirmada): 409, desfaz o extrato e não mexe na memória', async () => {
    const { app, de } = montar();
    expect((await importar(app, CONTAS, {})).status).toBe(409);
    expect(de('statements', 'delete')).toHaveLength(1);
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
      .attach('file', PLANILHA, 'a.xlsx');
    expect(res.status).toBe(400);
  });
});

describe('memória das contas dos bancos', () => {
  it('volta junto com a planilha do próximo mês', async () => {
    vi.mocked(lerPlanilha).mockResolvedValue({ formato: 'xlsx', abas: [], aba: 0, colunas: 0, linhas: [], total_linhas: 0, truncado: false });
    const memoria = [{ chave: 'nubank', nome: 'Nubank', conta_contabil: '10002' }];
    const { app } = montar({ 'cliente_bancos.select': () => memoria });
    const res = await request(app).post('/statements/excel/planilha').field('client_id', CLIENTE).attach('file', PLANILHA, 'a.xlsx');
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

  const comBancos = (linhas: unknown[]) =>
    montar({
      'statements.select': () => ({ banco_conta_contabil: null, bancos: CONTAS }),
      'statements.update': (op) => ({ id: 's1', client_id: CLIENTE, ...(op.payload as object) }),
      'transactions.select': () => linhas,
    });

  it('trocar a conta de um banco leva as transferências junto e só mexe na memória dele', async () => {
    const { app, de } = comBancos([{ id: 'a', conta_contabil: '10003' }, { id: 'b', conta_contabil: '10002' }, { id: 'c', conta_contabil: '77' }]);
    const res = await request(app).patch('/statements/s1').send({ contas_banco: [{ nome: 'ITAU', conta: '10055' }] });
    expect(res.status).toBe(200);
    expect(res.body.statement).toMatchObject({ banco_conta_contabil: null, bancos: [CONTAS[0], { nome: 'Itaú', conta: '10055' }] });
    expect(de('transactions', 'update').map((o) => [o.payload, o.filters.find(([c]) => c === 'id')?.[1]])).toMatchObject([[{ conta_contabil: '10055' }, ['a']]]);
    expect(de('cliente_bancos', 'upsert')[0]!.payload).toMatchObject([{ chave: 'itau', conta_contabil: '10055' }]);
  });

  it('dois bancos trocam de conta entre si: cada transferência vai para a certa', async () => {
    const { app, de } = comBancos([{ id: 'a', conta_contabil: '10003' }, { id: 'b', conta_contabil: '10002' }]);
    await request(app).patch('/statements/s1').send({ contas_banco: [{ nome: 'Nubank', conta: '10003' }, { nome: 'Itaú', conta: '10002' }] });
    const m = Object.fromEntries(de('transactions', 'update').map((o) => [(o.filters.find(([c]) => c === 'id')![1] as string[])[0], (o.payload as { conta_contabil: string }).conta_contabil]));
    expect(m).toEqual({ b: '10003', a: '10002' });
  });

  it('arquivo do Domínio: cada lançamento no banco dele e a transferência uma vez só', async () => {
    const l = (ordem: number, direction: string, valor: string, banco: string, conta: string) => ({ ordem, data: '2026-10-05', direction, valor, banco, conta_contabil: conta, hist_code: '1', descricao_raw: 'X', hist_complemento: '', ignorado: false });
    const { app } = montar({
      'statements.select': () => ({ id: 's1', client_id: CLIENTE, bancos: CONTAS, banco_conta_contabil: null, lote_numero: 1, period_start: '2026-10-01', period_end: '2026-10-31', client: { dominio_code: '105', cnpj: '11222333000181' } }),
      'transactions.select': () => [
        l(0, 'entrada', '100.00', 'Nubank', '500'), l(1, 'saida', '30.00', 'Itaú', '600'),
        l(2, 'saida', '50.00', 'Nubank', '10003'), l(3, 'entrada', '50.00', 'Itaú', '10002'),
        l(4, 'saida', '50.00', 'Nubank', '10003'), // sem o outro lado: entra
      ],
    });
    const res = await request(app).post('/statements/s1/export').buffer(true).parse((r, cb) => { let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => cb(null, s)); });
    expect(res.status).toBe(200);
    const partidas = String(res.body).split('\r\n').filter((x) => x.startsWith('03')).map((x) => [Number(x.slice(9, 16)), Number(x.slice(16, 23)), Number(x.slice(23, 38))]);
    expect(partidas).toEqual([[10002, 500, 10000], [600, 10003, 3000], [10003, 10002, 5000], [10003, 10002, 5000]]);
  });
});
