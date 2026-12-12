/**
 * Arquivo do Domínio gerado sozinho (pedido de 2026-12-11). Dados fictícios.
 * O arquivo em si (gerarArquivoDominio) é o mesmo do botão e tem os próprios
 * testes; aqui ele é trocado por um dublê que só marca o extrato como gerado.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeSupabase } from '../test/fakeSupabase.js';
import { bancoEmMemoria, type Linha, type Tabelas } from '../test/bancoEmMemoria.js';
import { badRequest } from '../lib/httpError.js';
import { gerarArquivoDominio } from '../statements/gerarArquivo.js';
import {
  aprovadoInteiro,
  cabecalhoDoExtrato,
  contasPelaClassificacao,
  gerarProntos,
  jaTentouSemMudanca,
  motivoDoPuxado,
  type ExtratoAuto,
  type HistoricoConta,
  type LinhaAuto,
} from './gerarSozinho.js';
import { etapaDoExtrato, FALHOU_SOZINHO, PUXADO_SOZINHO, type ExtratoPainel } from './situacao.js';

vi.mock('../statements/gerarArquivo.js', async (original) => ({
  ...(await original<typeof import('../statements/gerarArquivo.js')>()),
  gerarArquivoDominio: vi.fn(),
}));

const K_ALUGUEL = 'k-aluguel';
const K_FORN = 'k-forn';
const K_COMISSAO = 'k-comissao';
const K_TRANSF = 'k-transf';

const hist = (classificacao_id: string, conta: string, competencia: string, extra: Partial<HistoricoConta> = {}): HistoricoConta => ({
  classificacao_id,
  conta_contabil: conta,
  competencia,
  gerado_em: `${competencia}T12:00:00.000Z`,
  usos: 1,
  ...extra,
});

let seq = 0;
// a descrição só existe aqui pra provar que NÃO entra na regra
const linha = (classificacao_id: string | null, descricao_raw: string, extra: Partial<LinhaAuto> = {}): LinhaAuto & { descricao_raw: string } => ({
  id: `t-${++seq}`,
  ordem: seq,
  data: '2026-11-05',
  valor: '10.00',
  direction: 'saida',
  descricao_raw,
  classificacao_id,
  conta_contabil: null,
  hist_code: null,
  ignorado: false,
  regra_sistema: null,
  transferencia_par_id: null,
  ...extra,
});

const NOMES = new Map([
  [K_ALUGUEL, 'ALUGUEL'],
  [K_FORN, 'FORNECEDORES'],
  [K_COMISSAO, 'COMISSÃO'],
  [K_TRANSF, 'TRANSFERÊNCIA'],
]);

describe('contasPelaClassificacao — a conta vem só da classificação, nunca da descrição', () => {
  const HIST = [
    hist(K_ALUGUEL, '777', '2026-08-31'),
    hist(K_ALUGUEL, '345', '2026-10-31'),
    hist(K_FORN, '362', '2026-10-31', { usos: 58 }),
    hist(K_FORN, '10017', '2026-10-31', { usos: 2 }),
    hist(K_FORN, '10017', '2026-09-30', { usos: 90 }), // setembro não conta: vale o último mês
  ];

  it('a conta do último mês gerado (mesmo que antes tenha sido outra), qualquer que seja a descrição', () => {
    const a = linha(K_ALUGUEL, 'ALUGUEL SALA');
    const b = linha(K_ALUGUEL, 'QUALQUER OUTRA COISA', { direction: 'entrada' });
    const { contas, faltam } = contasPelaClassificacao([a, b], HIST, NOMES);
    expect(contas.get(a.id)).toBe('345');
    expect(contas.get(b.id)).toBe('345');
    expect(faltam).toEqual([]);
  });

  it('duas contas no último mês → a usada mais vezes, para todo lançamento da classificação', () => {
    const conhecido = linha(K_FORN, 'PIX LOCADORA');
    const novo = linha(K_FORN, 'PIX RECEBEDOR NOVO');
    const { contas, faltam } = contasPelaClassificacao([conhecido, novo], HIST, NOMES);
    expect(contas.get(conhecido.id)).toBe('362');
    expect(contas.get(novo.id)).toBe('362');
    expect(faltam).toEqual([]);
  });

  it('empate no último mês → segura, com as contas empatadas', () => {
    const h = [hist(K_FORN, '362', '2026-10-31', { usos: 3 }), hist(K_FORN, '10017', '2026-10-31', { usos: 3 }), hist(K_FORN, '999', '2026-10-31')];
    const x = linha(K_FORN, 'PIX');
    const y = linha(K_FORN, 'PIX');
    const { contas, faltam } = contasPelaClassificacao([x, y], h, NOMES);
    expect(contas.size).toBe(0);
    expect(faltam).toEqual([{ classificacao_id: K_FORN, nome: 'FORNECEDORES', lancamentos: 2, contas: ['10017', '362'] }]);
  });

  it('classificação que nunca teve conta segura; ignorado e transferência com par ficam de fora', () => {
    const nova = linha(K_COMISSAO, 'COMISSAO VENDEDOR');
    const ignorado = linha(K_COMISSAO, 'ESTORNO', { ignorado: true });
    const transf = linha(K_TRANSF, 'TED MESMA TITULARIDADE', { regra_sistema: 'transferencia', transferencia_par_id: 't-par' });
    const { contas, faltam } = contasPelaClassificacao([nova, ignorado, transf], HIST, NOMES);
    expect(contas.size).toBe(0);
    expect(faltam).toEqual([{ classificacao_id: K_COMISSAO, nome: 'COMISSÃO', lancamentos: 1, contas: [] }]);
  });

  it('o motivo do puxado sozinho diz de quais classificações falta a conta e o que fazer', () => {
    const m = motivoDoPuxado([
      { classificacao_id: K_COMISSAO, nome: 'COMISSÃO', lancamentos: 2, contas: [] },
      { classificacao_id: K_FORN, nome: 'FORNECEDORES', lancamentos: 1, contas: ['10035', '10036'] },
    ]);
    expect(m).toBe(
      `${PUXADO_SOZINHO} falta a conta de COMISSÃO (2 lançamentos), ` +
        'FORNECEDORES (1 lançamento; no último mês gerado dividida por igual entre as contas 10035 e 10036). ' +
        'As outras classificações já vieram com a conta: ponha a destas e gere — nos próximos meses vai sozinho.',
    );
  });
});

const extrato = (extra: Partial<ExtratoAuto>): ExtratoAuto => ({
  id: 's',
  client_id: 'c',
  period_start: '2026-11-01',
  period_end: '2026-11-30',
  created_at: '2026-12-01T10:00:00Z',
  status: 'classificacao',
  conta_chave: null,
  banco_conta_contabil: null,
  hist_code_entrada: null,
  hist_code_saida: null,
  lote_numero: null,
  complemento_modo: null,
  ...extra,
});
const CLIENTE = { id: 'c', banco_conta_contabil: '10002', hist_code_entrada: '1', hist_code_saida: '2' };

describe('cabecalhoDoExtrato — conta do banco e históricos da última vez do cliente', () => {
  const itau = extrato({ id: 'g1', status: 'gerado', conta_chave: '111', banco_conta_contabil: '10005', hist_code_entrada: '50', hist_code_saida: '60', lote_numero: 3, complemento_modo: 'classificacao' });
  const c6 = extrato({ id: 'g2', status: 'gerado', conta_chave: '222', banco_conta_contabil: '10009', hist_code_entrada: '70', hist_code_saida: '80' });

  it('mesma conta bancária → o cabeçalho dela', () => {
    expect(cabecalhoDoExtrato(extrato({ conta_chave: '111' }), [c6, itau], CLIENTE)).toEqual({
      cabecalho: { banco_conta_contabil: '10005', hist_code_entrada: '50', hist_code_saida: '60', lote_numero: 3, complemento_modo: 'classificacao' },
    });
  });

  it('conta bancária nova num cliente que já tem outra → segura', () => {
    expect(cabecalhoDoExtrato(extrato({ conta_chave: '333' }), [itau], CLIENTE)).toMatchObject({ motivo: expect.stringMatching(/Conta bancária nova/) });
  });

  it('sem conta reconhecida num cliente com dois bancos → segura; com um banco só → o dele', () => {
    expect(cabecalhoDoExtrato(extrato({}), [c6, itau], CLIENTE)).toMatchObject({ motivo: expect.stringMatching(/mais de uma conta de banco/) });
    expect(cabecalhoDoExtrato(extrato({}), [itau], CLIENTE)).toMatchObject({ cabecalho: { banco_conta_contabil: '10005' } });
  });

  it('primeira vez → o cadastro do cliente; sem conta do banco no cadastro → segura', () => {
    expect(cabecalhoDoExtrato(extrato({ conta_chave: '111' }), [], CLIENTE)).toEqual({
      cabecalho: { banco_conta_contabil: '10002', hist_code_entrada: '1', hist_code_saida: '2', lote_numero: 1, complemento_modo: 'extrato_classificacao' },
    });
    expect(cabecalhoDoExtrato(extrato({}), [], { ...CLIENTE, banco_conta_contabil: ' ' })).toMatchObject({
      motivo: expect.stringMatching(/conta contábil do banco/),
    });
  });
});

describe('quando tentar', () => {
  it('só aprovação inteira e sem mudança depois', () => {
    expect(aprovadoInteiro(extrato({ aprovado_em: '2026-12-05T10:00:00Z', aprovado_pendentes: 0 }))).toBe(true);
    expect(aprovadoInteiro(extrato({ aprovado_em: '2026-12-05T10:00:00Z', aprovado_pendentes: 2 }))).toBe(false);
    expect(aprovadoInteiro(extrato({ aprovado_em: '2026-12-05T10:00:00Z', classificacao_alterada_em: '2026-12-06T10:00:00Z' }))).toBe(false);
    expect(aprovadoInteiro(extrato({ aprovado_em: null }))).toBe(false);
  });

  it('não tenta de novo se nada mudou desde a última tentativa', () => {
    const x = extrato({ aprovado_em: '2026-12-05T10:00:00Z', auto_tentado_em: '2026-12-06T10:00:00Z' });
    expect(jaTentouSemMudanca(x, '2026-12-01T00:00:00Z')).toBe(true);
    expect(jaTentouSemMudanca(x, '2026-12-07T00:00:00Z')).toBe(false); // arquivo novo depois
    expect(jaTentouSemMudanca({ ...x, sistema_alterou_em: '2026-12-08T00:00:00Z' }, null)).toBe(false);
    expect(jaTentouSemMudanca({ ...x, auto_tentado_em: null }, null)).toBe(false);
  });

  it('segurado por regra que saiu (saldo / ordem dos meses) → tenta de novo', () => {
    const x = extrato({ aprovado_em: '2026-12-05T10:00:00Z', auto_tentado_em: '2026-12-06T10:00:00Z' });
    expect(jaTentouSemMudanca({ ...x, auto_motivo: 'Este mês ficou para trás: o extrato de 10/2026 deste cliente já foi gerado' }, null)).toBe(false);
    expect(jaTentouSemMudanca({ ...x, auto_motivo: 'Esperando o extrato de 10/2026 deste cliente ser gerado' }, null)).toBe(false);
    expect(jaTentouSemMudanca({ ...x, auto_motivo: 'Classificação ainda sem conta: X (1 lançamento)' }, null)).toBe(true);
  });

  it('segurado por falta de conta (antes de puxar sozinho) → tenta de novo uma vez, para puxar', () => {
    const x = extrato({ aprovado_em: '2026-12-05T10:00:00Z', auto_tentado_em: '2026-12-06T10:00:00Z' });
    const antigo = 'Classificação ainda sem conta: FGTS (2 lançamentos). Puxe para a Importação e ponha a conta: nos próximos meses vai sozinho.';
    const comContas =
      'Classificação ainda sem conta: FGTS (2 lançamentos). Puxe para a Importação: as outras classificações já vêm com a conta — ponha só a destas, e nos próximos meses vai sozinho.';
    expect(jaTentouSemMudanca({ ...x, auto_motivo: antigo }, null)).toBe(false);
    expect(jaTentouSemMudanca({ ...x, auto_motivo: comContas }, null)).toBe(false);
    // o puxado sozinho só tenta de novo quando o cliente ganhar conta nova
    const puxado = { ...x, status: 'revisao', auto_motivo: motivoDoPuxado([{ classificacao_id: 'k', nome: 'FGTS', lancamentos: 2, contas: [] }]) };
    expect(jaTentouSemMudanca(puxado, null)).toBe(true);
    expect(jaTentouSemMudanca(puxado, '2026-12-07T00:00:00Z')).toBe(false);
  });
});

// --------------------------------------------------------------------------- #
// a varredura inteira, num banco em memória
// --------------------------------------------------------------------------- #

const ESC = 'esc-1';
const A = 'cli-a'; // tem outubro gerado: novembro sai sozinho
const B = 'cli-b'; // classificação nova em novembro: puxado sozinho, sem a conta dela
const C = 'cli-c'; // outubro ainda na Importação: novembro sai mesmo assim (sem ordem dos meses)
const D = 'cli-d'; // aprovação com pendentes: não mexe
const E = 'cli-e'; // agosto aprovado com setembro já gerado e segurado pela regra antiga: sai
const APROVADO = { aprovado_em: '2026-12-05T10:00:00.000Z', aprovado_pendentes: 0 };

function montar() {
  seq = 0;
  const tabelas: Tabelas = {
    clients: [
      { id: A, owner_id: ESC, banco_conta_contabil: '10002', hist_code_entrada: '1', hist_code_saida: '2' },
      { id: B, owner_id: ESC, banco_conta_contabil: '10003', hist_code_entrada: '1', hist_code_saida: '2' },
      { id: C, owner_id: ESC, banco_conta_contabil: '10004', hist_code_entrada: '1', hist_code_saida: '2' },
      { id: D, owner_id: ESC, banco_conta_contabil: '10006', hist_code_entrada: '1', hist_code_saida: '2' },
      { id: E, owner_id: ESC, banco_conta_contabil: '10007', hist_code_entrada: '1', hist_code_saida: '2' },
    ],
    classificacoes: [
      { id: K_ALUGUEL, nome: 'ALUGUEL' },
      { id: K_FORN, nome: 'FORNECEDORES' },
      { id: K_COMISSAO, nome: 'COMISSÃO' },
    ],
    statements: [
      { ...extrato({ id: 'a-out', client_id: A, status: 'gerado', period_start: '2026-10-01', period_end: '2026-10-31', conta_chave: '123', banco_conta_contabil: '10009', hist_code_entrada: '50', hist_code_saida: '60', lote_numero: 3, complemento_modo: 'classificacao' }), owner_id: ESC },
      { ...extrato({ id: 'a-nov', client_id: A, conta_chave: '123', ...APROVADO }), owner_id: ESC },
      { ...extrato({ id: 'b-nov', client_id: B, ...APROVADO }), owner_id: ESC },
      { ...extrato({ id: 'c-out', client_id: C, status: 'revisao', period_start: '2026-10-01', period_end: '2026-10-31' }), owner_id: ESC },
      { ...extrato({ id: 'c-nov', client_id: C, ...APROVADO }), owner_id: ESC },
      { ...extrato({ id: 'd-nov', client_id: D, aprovado_em: '2026-12-05T10:00:00.000Z', aprovado_pendentes: 2 }), owner_id: ESC },
      { ...extrato({ id: 'e-set', client_id: E, status: 'gerado', period_start: '2026-09-01', period_end: '2026-09-30', banco_conta_contabil: '10007' }), owner_id: ESC },
      { ...extrato({ id: 'e-ago', client_id: E, period_start: '2026-08-01', period_end: '2026-08-31', ...APROVADO, auto_tentado_em: '2026-12-10T10:00:00.000Z', auto_motivo: 'Este mês ficou para trás: o extrato de 09/2026 deste cliente já foi gerado, e o saldo do cadastro já está depois dele.' }), owner_id: ESC },
    ],
    transactions: [
      { ...linha(K_ALUGUEL, 'ALUGUEL SALA'), statement_id: 'a-nov', owner_id: ESC },
      { ...linha(K_FORN, 'PIX JOAO', { hist_code: '99' }), statement_id: 'a-nov', owner_id: ESC },
      { ...linha(null, 'ESTORNO', { ignorado: true }), statement_id: 'a-nov', owner_id: ESC },
      { ...linha(K_ALUGUEL, 'ALUGUEL SALA'), statement_id: 'b-nov', owner_id: ESC },
      { ...linha(K_COMISSAO, 'COMISSAO VENDEDOR'), statement_id: 'b-nov', owner_id: ESC },
      { ...linha(K_COMISSAO, 'COMISSAO GERENTE', { conta_contabil: '999' }), origem_preenchimento: 'memoria', statement_id: 'b-nov', owner_id: ESC },
      { ...linha(K_ALUGUEL, 'ALUGUEL SALA'), statement_id: 'c-nov', owner_id: ESC },
      { ...linha(K_ALUGUEL, 'ALUGUEL SALA'), statement_id: 'd-nov', owner_id: ESC },
      { ...linha(K_ALUGUEL, 'ALUGUEL SALA'), statement_id: 'e-ago', owner_id: ESC },
    ],
    export_files: [{ id: 'e-a-out', owner_id: ESC, statement_id: 'a-out', gerado_em: '2026-11-03T12:00:00.000Z' }],
  };
  for (const s of tabelas.statements!) s.origem_modulo ??= 'classificacao';
  const historico: Record<string, HistoricoConta[]> = {
    [A]: [hist(K_ALUGUEL, '345', '2026-10-31'), hist(K_FORN, '10035', '2026-10-31', { usos: 3 }), hist(K_FORN, '10036', '2026-10-31')],
    [B]: [hist(K_ALUGUEL, '345', '2026-10-31')],
    [C]: [hist(K_ALUGUEL, '345', '2026-09-30')],
    [D]: [hist(K_ALUGUEL, '345', '2026-10-31')],
    [E]: [hist(K_ALUGUEL, '345', '2026-09-30')],
  };
  const fake = makeFakeSupabase(bancoEmMemoria(tabelas), undefined, (op) => {
    if (op.fn === 'historico_contas_classificacao') {
      const rows = historico[op.args.p_client as string] ?? [];
      return { data: rows.slice(op.args.p_de as number, (op.args.p_ate as number) + 1), error: null };
    }
    if (op.fn === 'aplicar_contas_automaticas') {
      const contas = op.args.p_contas as Array<{ id: string; conta_contabil: string; hist_code: string; origem?: string; detalhe?: string | null }>;
      for (const c of contas) {
        const t = tabelas.transactions!.find((l) => l.id === c.id && l.statement_id === op.args.p_statement);
        if (t && c.conta_contabil) {
          Object.assign(t, {
            conta_contabil: c.conta_contabil,
            hist_code: t.hist_code || c.hist_code,
            origem_preenchimento: c.origem === 'padrao' ? 'padrao' : 'historico',
            origem_detalhe: c.detalhe ?? null,
          });
        }
      }
      return { data: contas.length, error: null };
    }
    return { data: null, error: { message: `rpc inesperada ${op.fn}` } };
  });
  const st = (id: string) => tabelas.statements!.find((s) => s.id === id) as Linha;
  return { tabelas, historico, fake, st };
}

describe('gerarProntos — a varredura', () => {
  const gerar = vi.mocked(gerarArquivoDominio);
  let banco: ReturnType<typeof montar>;

  beforeEach(() => {
    banco = montar();
    gerar.mockReset();
    gerar.mockImplementation(async (_admin, p) => {
      const s = banco.st(p.statementId);
      s.status = 'gerado';
      banco.tabelas.export_files!.push({ owner_id: ESC, statement_id: p.statementId, gerado_em: '2026-12-06T00:00:00.000Z', automatico: !!p.automatico });
      return { out: {} as never, clientId: String(s.client_id) };
    });
  });

  it('gera o que tem conta e puxa sozinho o que falta conta — sem saldo e sem ordem dos meses', async () => {
    const r = await gerarProntos(banco.fake.client, ESC);
    expect(r.gerados.sort()).toEqual(['a-nov', 'c-nov', 'e-ago']);
    expect(r.puxados).toEqual(['b-nov']);
    expect(r.segurados).toEqual([]);

    // A: cabeçalho de outubro, conta pela classificação, arquivo marcado como automático, saldo intocado
    expect(banco.st('a-nov')).toMatchObject({
      status: 'gerado',
      banco_conta_contabil: '10009',
      hist_code_entrada: '50',
      hist_code_saida: '60',
      lote_numero: 3,
      complemento_modo: 'classificacao',
      auto_motivo: null,
    });
    expect(banco.st('a-nov')).not.toHaveProperty('saldo_inicial');
    expect(banco.fake.ops.some((o) => o.table === 'clients' && o.verb !== 'select')).toBe(false);
    expect(gerar).toHaveBeenCalledWith(banco.fake.client, { statementId: 'a-nov', escritorioId: ESC, geradoPor: ESC, automatico: true });
    const doA = banco.tabelas.transactions!.filter((t) => t.statement_id === 'a-nov');
    expect(doA.map((t) => [t.descricao_raw, t.conta_contabil ?? null, t.hist_code ?? null])).toEqual([
      ['ALUGUEL SALA', '345', '60'],
      ['PIX JOAO', '10035', '99'], // o histórico que já tinha fica
      ['ESTORNO', null, null], // ignorado: não mexe
    ]);
    // a Revisão mostra "sistema · mês anterior" e de que mês veio
    expect(doA.slice(0, 2).map((t) => [t.origem_preenchimento, t.origem_detalhe])).toEqual([
      ['historico', 'Conta 345 do último mês gerado (10/2026)'],
      ['historico', 'Conta 10035 do último mês gerado (10/2026)'],
    ]);

    // B: classificação nova → puxado sozinho para a Importação, com o cabeçalho e o motivo
    expect(banco.st('b-nov')).toMatchObject({
      status: 'revisao',
      banco_conta_contabil: '10003',
      hist_code_entrada: '1',
      hist_code_saida: '2',
      lote_numero: 1,
      complemento_modo: 'extrato_classificacao',
      auto_motivo: `${PUXADO_SOZINHO} falta a conta de COMISSÃO (2 lançamentos). As outras classificações já vieram com a conta: ponha a destas e gere — nos próximos meses vai sozinho.`,
    });
    expect(banco.st('b-nov').auto_tentado_em).toBeTruthy();
    // a conta que o sistema sabe já vem; a classificação que falta fica sem conta (mesmo a que a
    // memória da descrição tinha posto), mas com o código de histórico — falta só a conta
    const doB = banco.tabelas.transactions!.filter((t) => t.statement_id === 'b-nov');
    expect(doB.map((t) => [t.descricao_raw, t.conta_contabil ?? null, t.hist_code ?? null])).toEqual([
      ['ALUGUEL SALA', '345', '2'],
      ['COMISSAO VENDEDOR', null, '2'],
      ['COMISSAO GERENTE', null, '2'],
    ]);
    expect(doB[2]!.origem_preenchimento).toBe('vazio');
    expect([doB[0]!.origem_preenchimento, doB[0]!.origem_detalhe]).toEqual(['historico', 'Conta 345 do último mês gerado (10/2026)']);

    // C: sai mesmo com outubro ainda na Importação; E: agosto segurado pela regra antiga sai;
    // D: aprovação com pendentes, intocado
    expect(banco.st('c-nov')).toMatchObject({ status: 'gerado', banco_conta_contabil: '10004', auto_motivo: null });
    expect(banco.st('e-ago')).toMatchObject({ status: 'gerado', banco_conta_contabil: '10007', auto_motivo: null });
    expect(banco.st('d-nov').auto_motivo).toBeUndefined();
    expect(gerar).toHaveBeenCalledTimes(3);

    // o Painel mostra o que falta enquanto faltar; com tudo preenchido, "pronto para gerar"
    const motivoB = banco.st('b-nov').auto_motivo as string;
    expect(etapaDoExtrato({ status: 'revisao', sem_conta: 2, auto_motivo: motivoB } as ExtratoPainel).texto).toBe(
      `Na Importação (o sistema puxou sozinho) — ${motivoB.slice(PUXADO_SOZINHO.length).trim()}`,
    );
    expect(etapaDoExtrato({ status: 'revisao', sem_conta: 0, auto_motivo: motivoB } as ExtratoPainel).texto).toBe('Na Importação — pronto para gerar');
  });

  it('cabeçalho que precisa de escolha na mão (conta bancária nova) → segura no Classificações, com as contas conhecidas', async () => {
    banco.tabelas.statements!.push({ ...extrato({ id: 'b-out', client_id: B, status: 'gerado', period_start: '2026-10-01', period_end: '2026-10-31', conta_chave: '111', banco_conta_contabil: '10003' }), owner_id: ESC, origem_modulo: 'classificacao' });
    banco.st('b-nov').conta_chave = '222';
    const r = await gerarProntos(banco.fake.client, ESC, { clientId: B });
    expect(r).toEqual({ gerados: [], puxados: [], segurados: ['b-nov'] });
    expect(banco.st('b-nov')).toMatchObject({ status: 'classificacao', auto_motivo: expect.stringMatching(/^Conta bancária nova/) });
    expect(banco.tabelas.transactions!.filter((t) => t.statement_id === 'b-nov').map((t) => t.conta_contabil ?? null)).toEqual(['345', null, null]);
  });

  it('não repete à toa; arquivo novo do cliente (conta aprendida) destrava', async () => {
    await gerarProntos(banco.fake.client, ESC);
    const leuLinhas = (id: string) =>
      banco.fake.ops.filter((o) => o.table === 'transactions' && o.verb === 'select' && o.filters.some(([c, v]) => c === 'statement_id' && v === id)).length;
    const escreveu = (id: string) =>
      banco.fake.ops.filter((o) => o.table === 'statements' && o.verb === 'update' && o.filters.some(([c, v]) => c === 'id' && v === id)).length;

    const [linhasB, escritasB] = [leuLinhas('b-nov'), escreveu('b-nov')];
    expect(await gerarProntos(banco.fake.client, ESC)).toEqual({ gerados: [], puxados: [], segurados: [] });
    expect(leuLinhas('b-nov')).toBe(linhasB); // B: nada mudou, nem relê
    expect(escreveu('b-nov')).toBe(escritasB); // nem regrava o motivo

    // o escritório põe a conta de COMISSÃO num arquivo de B
    const depois = new Date(Date.now() + 60_000).toISOString();
    banco.tabelas.export_files!.push({ owner_id: ESC, statement_id: 'b-out', gerado_em: depois });
    banco.historico[B]!.push(hist(K_COMISSAO, '20001', '2026-10-31', { gerado_em: depois }));

    const r = await gerarProntos(banco.fake.client, ESC);
    expect(r.gerados).toEqual(['b-nov']);
    expect(banco.st('b-nov')).toMatchObject({ status: 'gerado', banco_conta_contabil: '10003', auto_motivo: null });
    expect(banco.tabelas.transactions!.filter((t) => t.statement_id === 'b-nov').map((t) => t.conta_contabil)).toEqual(['345', '20001', '20001']);
    expect(gerar).toHaveBeenCalledWith(banco.fake.client, { statementId: 'b-nov', escritorioId: ESC, geradoPor: ESC, automatico: true });
  });

  it('no puxado, o que o escritório já digitou fica; só o que está em branco é preenchido', async () => {
    await gerarProntos(banco.fake.client, ESC, { clientId: B });
    const doB = banco.tabelas.transactions!.filter((t) => t.statement_id === 'b-nov');
    Object.assign(doB[1]!, { conta_contabil: '777', origem_preenchimento: 'manual' }); // o escritório pôs uma conta numa linha

    // ainda sem conta aprendida: nada muda e não gera
    const semNovidade = await gerarProntos(banco.fake.client, ESC, { clientId: B });
    expect(semNovidade).toEqual({ gerados: [], puxados: [], segurados: [] });

    const depois = new Date(Date.now() + 60_000).toISOString();
    banco.tabelas.export_files!.push({ owner_id: ESC, statement_id: 'b-out', gerado_em: depois });
    banco.historico[B]!.push(hist(K_COMISSAO, '20001', '2026-10-31', { gerado_em: depois }));
    const r = await gerarProntos(banco.fake.client, ESC, { clientId: B });
    expect(r.gerados).toEqual(['b-nov']);
    expect(doB.map((t) => t.conta_contabil)).toEqual(['345', '777', '20001']);
    expect(doB[1]!.origem_preenchimento).toBe('manual');
  });

  it('puxado com conta aprendida só para parte → preenche essa e continua na Importação, com o motivo novo', async () => {
    banco.tabelas.classificacoes!.push({ id: K_TRANSF, nome: 'OUTRA' });
    banco.tabelas.transactions!.push({ ...linha(K_TRANSF, 'OUTRA COISA'), statement_id: 'b-nov', owner_id: ESC });
    await gerarProntos(banco.fake.client, ESC, { clientId: B });
    expect(String(banco.st('b-nov').auto_motivo)).toMatch(/COMISSÃO \(2 lançamentos\), OUTRA \(1 lançamento\)/);

    const depois = new Date(Date.now() + 60_000).toISOString();
    banco.tabelas.export_files!.push({ owner_id: ESC, statement_id: 'b-out', gerado_em: depois });
    banco.historico[B]!.push(hist(K_COMISSAO, '20001', '2026-10-31', { gerado_em: depois }));
    const r = await gerarProntos(banco.fake.client, ESC, { clientId: B });
    expect(r).toEqual({ gerados: [], puxados: ['b-nov'], segurados: [] });
    expect(banco.st('b-nov')).toMatchObject({ status: 'revisao', auto_motivo: expect.stringMatching(/falta a conta de OUTRA \(1 lançamento\)\./) });
    expect(banco.tabelas.transactions!.filter((t) => t.statement_id === 'b-nov').map((t) => t.conta_contabil ?? null)).toEqual(['345', '20001', '20001', null]);
    expect(gerar).not.toHaveBeenCalledWith(banco.fake.client, expect.objectContaining({ statementId: 'b-nov' }));
  });

  it('segurado do jeito antigo (por falta de conta) é tentado de novo e puxado sozinho, preenchido', async () => {
    Object.assign(banco.st('b-nov'), {
      auto_tentado_em: '2026-12-10T10:00:00.000Z',
      auto_motivo: 'Classificação ainda sem conta: COMISSÃO (2 lançamentos). Puxe para a Importação e ponha a conta: nos próximos meses vai sozinho.',
    });
    const r = await gerarProntos(banco.fake.client, ESC, { clientId: B });
    expect(r).toEqual({ gerados: [], puxados: ['b-nov'], segurados: [] });
    expect(banco.st('b-nov').status).toBe('revisao');
    expect(banco.tabelas.transactions!.filter((t) => t.statement_id === 'b-nov').map((t) => t.conta_contabil ?? null)).toEqual(['345', null, null]);
    expect(String(banco.st('b-nov').auto_motivo)).toMatch(new RegExp(`^${PUXADO_SOZINHO}`));
  });

  it('o arquivo não saiu → fica na Importação com o motivo (e o Painel mostra)', async () => {
    gerar.mockRejectedValueOnce(badRequest('Há 1 lançamento(s) sem conta contábil.'));
    const r = await gerarProntos(banco.fake.client, ESC, { clientId: A });
    expect(r).toEqual({ gerados: [], puxados: [], segurados: ['a-nov'] });
    const s = banco.st('a-nov');
    expect(s.status).toBe('revisao');
    expect(String(s.auto_motivo)).toBe(`${FALHOU_SOZINHO} Há 1 lançamento(s) sem conta contábil. O extrato ficou na Importação.`);
    const etapa = etapaDoExtrato({ status: 'revisao', sem_conta: 0, auto_motivo: s.auto_motivo } as ExtratoPainel);
    expect(etapa.texto).toBe(`Na Importação — ${s.auto_motivo}`);
    // motivo antigo da Classificação não aparece na Importação
    expect(etapaDoExtrato({ status: 'revisao', sem_conta: 2, auto_motivo: 'Classificação ainda sem conta: X' } as ExtratoPainel).texto).toBe(
      'Na Importação — 2 lançamentos sem conta',
    );
  });

  it('dois pedidos ao mesmo tempo não geram o mesmo extrato duas vezes', async () => {
    const [r1, r2] = await Promise.all([gerarProntos(banco.fake.client, ESC), gerarProntos(banco.fake.client, ESC)]);
    const ids = gerar.mock.calls.map(([, p]) => p.statementId).sort();
    expect(ids).toEqual(['a-nov', 'c-nov', 'e-ago']); // cada um uma vez só
    expect(r1).toBe(r2);
  });

  it('só o cliente pedido', async () => {
    const r = await gerarProntos(banco.fake.client, ESC, { clientId: B });
    expect(r).toEqual({ gerados: [], puxados: ['b-nov'], segurados: [] });
    expect(banco.st('a-nov').status).toBe('classificacao');
  });
});
