/** Planilha Excel com a coluna Classificação: a conta vem da classificação. Dados fictícios. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

vi.mock('../statements/parserClient.js', () => ({ callParser: vi.fn(), callParserExcel: vi.fn(), lerPlanilha: vi.fn() }));
import { callParserExcel } from '../statements/parserClient.js';
import { statementsRouter } from '../statements/router.js';
import { errorHandler } from '../middleware/error.js';
import { makeFakeSupabase } from '../test/fakeSupabase.js';
import { PLANILHA } from '../test/xlsx.js';
import { bancoEmMemoria, type Linha } from '../test/bancoEmMemoria.js';
import { contasPorClassificacao } from './porClassificacao.js';
import { reaplicarMemoria } from './reaplicar.js';

const C = '11111111-1111-1111-1111-111111111111';
let seq = 0;
const ext = (id: string, mes: string, extra: Linha = {}): Linha => ({
  id, client_id: C, status: 'gerado', period_end: `2026-${mes}-28`, created_at: '2026-12-01', auto_motivo: null, excel_mapeamento: null, ...extra,
});
const lan = (statement_id: string, classificacao_id: string | null, conta_contabil: string | null, extra: Linha = {}): Linha => ({
  id: `t${++seq}`, statement_id, classificacao_id, conta_contabil, direction: 'saida', descricao_raw: 'X', hist_code: '186', hist_complemento: '',
  ignorado: false, origem_preenchimento: conta_contabil ? 'manual' : 'vazio', transferencia_par_id: null, ...extra,
});
const banco = (statements: Linha[], transactions: Linha[], mapping_rules: Linha[] = []) => {
  const tabelas = { statements, transactions, mapping_rules };
  return { tabelas, ...makeFakeSupabase(bancoEmMemoria(tabelas)) };
};
const contas = async (b: ReturnType<typeof banco>, exceto?: string) =>
  Object.fromEntries([...(await contasPorClassificacao(b.client, { clientId: C, exceto }))].map(([k, v]) => [k, v.conta]));

describe('contasPorClassificacao', () => {
  it('a conta do último mês; duas no mês → a mais usada (os bancos somam); empate → nenhuma', async () => {
    const b = banco(
      [ext('set', '09'), ext('out-nu', '10'), ext('out-caixa', '10')],
      [
        lan('set', 'camiseta', '500'), lan('out-nu', 'camiseta', '10017'),
        lan('out-nu', 'frete', '1'), lan('out-caixa', 'frete', '2'), lan('out-caixa', 'frete', '2'),
        lan('out-nu', 'luz', '3'), lan('out-caixa', 'luz', '4'),
      ],
    );
    expect(await contas(b)).toEqual({ camiseta: '10017', frete: '2' });
    expect((await contasPorClassificacao(b.client, { clientId: C })).get('camiseta')!.detalhe).toBe('Conta 10017 que essa classificação usou em 10/2026');
  });

  it('mês ainda não gerado: só a conta posta à mão ou da memória conta; o próprio extrato, transferência com par e inativado não', async () => {
    const b = banco(
      [ext('rev', '10', { status: 'revisao' }), ext('eu', '11', { status: 'revisao' })],
      [
        lan('rev', 'a', '1'), lan('rev', 'b', '2', { origem_preenchimento: 'historico' }), lan('rev', 'm', '6', { origem_preenchimento: 'memoria' }), lan('eu', 'c', '3'),
        lan('rev', 'd', '4', { transferencia_par_id: 'p' }), lan('rev', 'e', '5', { ignorado: true }),
      ],
    );
    expect(await contas(b, 'eu')).toEqual({ a: '1', m: '6' });
  });
});

describe('reaplicar nos meses abertos', () => {
  const rules = [{ id: 'r1', client_id: C, ativo: true, direction: 'saida', match_type: 'exact', pattern: 'WILLIAN', conta_contabil: '999', hist_code: '5', hist_complemento_template: null, prioridade: 50, hits: 1 }];
  const montar = (excel: unknown) =>
    banco(
      [ext('out', '10'), ext('nov', '11', { status: 'revisao', excel_mapeamento: excel })],
      [
        lan('out', 'camiseta', '10017'),
        lan('nov', 'camiseta', null, { id: 'isabela', descricao_raw: 'ISABELA' }),
        lan('nov', 'camiseta', null, { id: 'willian', descricao_raw: 'WILLIAN' }),
        lan('nov', 'nova', null, { id: 'semconta', descricao_raw: 'OUTRO' }),
      ],
      rules,
    );
  const doMes = (b: ReturnType<typeof banco>) =>
    Object.fromEntries(b.tabelas.transactions.filter((t) => t.statement_id === 'nov').map((t) => [t.id, [t.conta_contabil, t.origem_preenchimento, t.hist_code]]));

  it('planilha com classificação: a classificação vence a memória da descrição', async () => {
    const b = montar({ classificacao: 2 });
    await reaplicarMemoria(b.client, { clientId: C });
    expect(doMes(b)).toEqual({ isabela: ['10017', 'historico', '186'], willian: ['10017', 'historico', '186'], semconta: [null, 'vazio', '186'] });
  });

  it('extrato que não veio de planilha com classificação continua pela descrição', async () => {
    const b = montar(null);
    await reaplicarMemoria(b.client, { clientId: C });
    expect(doMes(b)).toMatchObject({ isabela: [null, 'vazio', '186'], willian: ['999', 'memoria', '5'] });
  });
});

describe('POST /statements/excel com a coluna Classificação', () => {
  beforeEach(() => void vi.mocked(callParserExcel).mockReset());

  it('fornecedor novo de Camiseta vem com a conta da Camiseta; classificação sem conta usa a descrição', async () => {
    const t = (description: string, classificacao: string) => ({ date: '2026-11-10', description, amount_cents: 100 + ++seq, direction: 'saida' as const, raw: {}, classificacao });
    vi.mocked(callParserExcel).mockResolvedValue({
      format: 'xlsx', bank_id: null, account_id: null, period_start: '2026-11-01', period_end: '2026-11-30', warnings: [],
      transactions: [t('ISABELA', 'Camiseta'), t('WILLIAN', 'Camiseta'), t('CORREIO', 'Correios'), t('NOVO', 'Correios')],
    });
    const regra = (pattern: string, conta: string) => ({ id: pattern, client_id: C, ativo: true, direction: 'saida', match_type: 'exact', pattern, conta_contabil: conta, hist_code: '5', hist_complemento_template: null, prioridade: 50, hits: 1 });
    const tabelas = {
      clients: [{ id: C, razao_social: 'FICTICIA', cnpj: '11222333000181' }],
      statements: [ext('out', '10')],
      transactions: [lan('out', 'k1', '10017')],
      classificacoes: [
        { id: 'k1', client_id: C, direction: 'saida', nome: 'Camiseta', ativo: true, geral_id: null },
        { id: 'k2', client_id: C, direction: 'saida', nome: 'Correios', ativo: true, geral_id: null },
      ],
      mapping_rules: [regra('WILLIAN', '999'), regra('CORREIO', '77')],
    };
    const fake = makeFakeSupabase(bancoEmMemoria(tabelas));
    const app = express();
    app.use((req, _r, next) => {
      Object.assign(req, { auth: { userId: 'u1', email: 'a@b.com', token: 't' }, escritorioId: 'esc-1', supabase: fake.client });
      next();
    });
    app.use('/statements', statementsRouter);
    app.use(errorHandler);
    const res = await request(app).post('/statements/excel').field('client_id', C).field('banco_conta_contabil', '8').field('confirmo_empresa', 'true')
      .field('mapeamento', JSON.stringify({ aba: 0, data: 0, valor: 1, historico: [2], classificacao: 3 }))
      .attach('file', PLANILHA, 'a.xlsx');
    expect(res.status).toBe(201);
    const novas = fake.ops.find((o) => o.table === 'transactions' && o.verb === 'insert')!.payload as Linha[];
    expect(novas.map((x) => [x.descricao_raw, x.conta_contabil, x.origem_preenchimento, x.hist_code])).toEqual([
      ['ISABELA', '10017', 'historico', '186'],
      ['WILLIAN', '10017', 'historico', '186'],
      ['CORREIO', '77', 'memoria', '5'],
      ['NOVO', null, 'vazio', '186'],
    ]);
  });
});

describe('transferências', () => {
  it('conta de outro banco da planilha não ensina; a descrição vem antes e cada uma pode ter a sua conta', async () => {
    const b = banco(
      [ext('out', '10', { bancos: [{ nome: 'NU', conta: '8' }, { nome: 'CX', conta: '10432' }] }), ext('nov', '11', { status: 'revisao', excel_mapeamento: { classificacao: 2 } })],
      [
        lan('out', 'tr', '10432'), lan('out', 'tr', '10432'), lan('out', 'tr', '10017'),
        lan('nov', 'tr', null, { id: 'a', descricao_raw: 'MARIA', classificacao: { nome: 'Transferência de Saída' } }),
        lan('nov', 'tr', null, { id: 'b', descricao_raw: 'OUTRA', classificacao: { nome: 'Transferência de Saída' } }),
      ],
      [{ id: 'r1', client_id: C, ativo: true, direction: 'saida', match_type: 'exact', pattern: 'MARIA', conta_contabil: '10496', hist_code: '5', hist_complemento_template: null, prioridade: 50, hits: 1 }],
    );
    await reaplicarMemoria(b.client, { clientId: C });
    expect(b.tabelas.transactions.slice(3).map((t) => t.conta_contabil)).toEqual(['10496', '10017']);
  });
});
