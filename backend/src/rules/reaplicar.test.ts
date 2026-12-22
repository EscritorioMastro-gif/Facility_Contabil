import { describe, expect, it } from 'vitest';
import { contasDaMemoria, reaplicarMemoria, type LinhaParaMemoria } from './reaplicar.js';
import type { Rule } from './match.js';
import { makeFakeSupabase, type FakeOp } from '../test/fakeSupabase.js';

const regra = (id: string, pattern: string, conta: string, extra: Partial<Rule> = {}): Rule => ({
  id,
  direction: 'saida',
  match_type: 'exact',
  pattern,
  conta_contabil: conta,
  hist_code: '5',
  hist_complemento_template: null,
  prioridade: 50,
  hits: 1,
  ...extra,
});

const linha = (id: string, descricao: string, extra: Partial<LinhaParaMemoria> = {}): LinhaParaMemoria => ({
  id,
  direction: 'saida',
  descricao_raw: descricao,
  conta_contabil: null,
  hist_code: '138',
  hist_complemento: '',
  classificacao_id: null,
  ignorado: false,
  origem_preenchimento: 'vazio',
  transferencia_par_id: null,
  ...extra,
});

describe('contasDaMemoria — o que a memória põe no mês que já estava aberto', () => {
  it('descrição igual (espaços e maiúsculas à parte) ganha a conta e o histórico da memória', () => {
    const r = contasDaMemoria([regra('r1', 'PIX ENVIADO FORNECEDOR FICTICIO', '362')], [linha('t1', ' pix  enviado fornecedor ficticio ')]);
    expect(r).toEqual([
      { id: 't1', conta_contabil: '362', hist_code: '5', hist_complemento: '', regra_id: 'r1', origem_preenchimento: 'memoria', origem_detalhe: null },
    ]);
  });

  it('nunca troca o que já tem conta, o que alguém mexeu, o inativado nem a transferência entre contas', () => {
    const rules = [regra('r1', 'TARIFA', '400')];
    const r = contasDaMemoria(rules, [
      linha('ja-tem', 'TARIFA', { conta_contabil: '999', origem_preenchimento: 'manual' }),
      linha('limpou', 'TARIFA', { origem_preenchimento: 'manual' }),
      linha('sistema', 'TARIFA', { conta_contabil: '10', origem_preenchimento: 'historico' }),
      linha('inativo', 'TARIFA', { ignorado: true }),
      linha('transf', 'TARIFA', { transferencia_par_id: 'p1' }),
      linha('sem-memoria', 'OUTRA COISA'),
      linha('entrada', 'TARIFA', { direction: 'entrada' }),
    ]);
    expect(r).toEqual([]);
  });

  it('sem histórico na memória fica o do extrato; complemento da memória entra', () => {
    const [r] = contasDaMemoria([regra('r1', 'ALUGUEL', '500', { hist_code: null, hist_complemento_template: 'ALUGUEL SALA' })], [linha('t1', 'ALUGUEL')]);
    expect(r).toMatchObject({ hist_code: '138', hist_complemento: 'ALUGUEL SALA' });
  });

  it('descrição que já teve duas contas: põe a mais usada marcada "conferir" — menos no puxado sozinho', () => {
    const rules = [regra('r1', 'PIX JOAO', '100', { hits: 5 }), regra('r2', 'PIX JOAO', '200', { hits: 1 })];
    expect(contasDaMemoria(rules, [linha('t1', 'PIX JOAO')])).toMatchObject([{ conta_contabil: '100', origem_preenchimento: 'conferir' }]);
    expect(contasDaMemoria(rules, [linha('t1', 'PIX JOAO')], { aceitaConferir: false })).toEqual([]);
  });

  it('uma classificação, uma conta: se a memória daria contas diferentes na mesma classificação, ficam em branco', () => {
    const rules = [regra('r1', 'PIX A', '100'), regra('r2', 'PIX B', '200'), regra('r3', 'PIX C', '100')];
    const r = contasDaMemoria(rules, [
      linha('a', 'PIX A', { classificacao_id: 'forn' }),
      linha('b', 'PIX B', { classificacao_id: 'forn' }),
      linha('c', 'PIX C', { classificacao_id: 'outra' }),
      // a classificação 'outra' já tem a conta 100 no extrato: a memória bate, entra
      linha('d', 'XYZ', { classificacao_id: 'outra', conta_contabil: '100', origem_preenchimento: 'manual' }),
    ]);
    expect(r.map((x) => x.id)).toEqual(['c']);
  });

  it('a memória não bate com a conta que a classificação já tem no extrato → fica em branco', () => {
    const r = contasDaMemoria(
      [regra('r1', 'PIX A', '100')],
      [linha('a', 'PIX A', { classificacao_id: 'forn' }), linha('x', 'XYZ', { classificacao_id: 'forn', conta_contabil: '362', origem_preenchimento: 'historico' })],
    );
    expect(r).toEqual([]);
  });
});

describe('reaplicarMemoria — grava nos extratos da Importação', () => {
  function banco(o: { extratos: Array<{ id: string; auto_motivo?: string | null }>; regras: Rule[]; linhas: Record<string, LinhaParaMemoria[]> }) {
    const { client, ops } = makeFakeSupabase((op: FakeOp) => {
      if (op.table === 'statements') return { data: o.extratos.map((e) => ({ auto_motivo: null, ...e })), error: null };
      if (op.table === 'mapping_rules') return { data: o.regras, error: null };
      if (op.table === 'transactions' && op.verb === 'select' && !op.payload) {
        const sid = op.filters.find(([c]) => c === 'statement_id')?.[1] as string;
        return { data: o.linhas[sid] ?? [], error: null };
      }
      if (op.table === 'transactions' && op.verb === 'update') {
        const ids = op.filters.find(([c]) => c === 'id')?.[1] as string[];
        return { data: ids.map((id) => ({ id })), error: null };
      }
      return { data: null, error: null };
    });
    return { client, ops };
  }

  it('o mês 11 que entrou antes do mês 10 ter as contas recebe as contas (o mês salvo fica de fora)', async () => {
    const { client, ops } = banco({
      extratos: [{ id: 'mes10' }, { id: 'mes11' }],
      regras: [regra('r1', 'PIX FORNECEDOR', '362'), regra('r2', 'TARIFA', '400')],
      linhas: { mes11: [linha('a', 'PIX FORNECEDOR'), linha('b', 'PIX FORNECEDOR'), linha('c', 'TARIFA'), linha('d', 'NOVO')] },
    });
    const r = await reaplicarMemoria(client, { clientId: 'c1', exceto: 'mes10' });
    expect(r).toEqual({ extratos: 1, lancamentos: 3 });

    const ler = ops.find((o) => o.table === 'statements')!;
    expect(ler.filters).toEqual(expect.arrayContaining([['client_id', 'c1'], ['status', 'revisao']]));
    expect(ops.some((o) => o.table === 'transactions' && o.filters.some(([c, v]) => c === 'statement_id' && v === 'mes10'))).toBe(false);

    const gravou = ops.filter((o) => o.table === 'transactions' && o.verb === 'update');
    expect(gravou).toHaveLength(2); // um pedido por conta
    for (const g of gravou) {
      expect(g.filters).toEqual(expect.arrayContaining([['statement_id', 'mes11'], ['origem_preenchimento', 'vazio']]));
    }
    expect(gravou.map((g) => [(g.payload as { conta_contabil: string }).conta_contabil, g.filters.find(([c]) => c === 'id')![1]])).toEqual([
      ['362', ['a', 'b']],
      ['400', ['c']],
    ]);
    expect(gravou[0]!.payload).toMatchObject({ origem_preenchimento: 'memoria', regra_id: 'r1', origem_detalhe: null });
  });

  it('puxado do Classificações: só aquele extrato', async () => {
    const { client, ops } = banco({ extratos: [{ id: 'mes11' }], regras: [regra('r1', 'TARIFA', '400')], linhas: { mes11: [linha('a', 'TARIFA')] } });
    const r = await reaplicarMemoria(client, { clientId: 'c1', extratos: ['mes11'] });
    expect(r).toEqual({ extratos: 1, lancamentos: 1 });
    expect(ops.find((o) => o.table === 'statements')!.filters).toEqual(expect.arrayContaining([['id', ['mes11']]]));
  });

  it('sem memória ou sem extrato aberto, não grava nada', async () => {
    const semRegra = banco({ extratos: [{ id: 'mes11' }], regras: [], linhas: { mes11: [linha('a', 'TARIFA')] } });
    expect(await reaplicarMemoria(semRegra.client, { clientId: 'c1' })).toEqual({ extratos: 0, lancamentos: 0 });
    const semExtrato = banco({ extratos: [], regras: [regra('r1', 'TARIFA', '400')], linhas: {} });
    expect(await reaplicarMemoria(semExtrato.client, { clientId: 'c1' })).toEqual({ extratos: 0, lancamentos: 0 });
    for (const b of [semRegra, semExtrato]) expect(b.ops.some((o) => o.verb === 'update')).toBe(false);
  });

  it('o puxado sozinho (pode sair sozinho depois) não recebe a conta "conferir"', async () => {
    const { client, ops } = banco({
      extratos: [{ id: 'mes11', auto_motivo: 'Falta a conta de FGTS' }],
      regras: [regra('r1', 'PIX JOAO', '100', { hits: 3 }), regra('r2', 'PIX JOAO', '200'), regra('r3', 'TARIFA', '400')],
      linhas: { mes11: [linha('a', 'PIX JOAO'), linha('b', 'TARIFA')] },
    });
    expect(await reaplicarMemoria(client, { clientId: 'c1' })).toEqual({ extratos: 1, lancamentos: 1 });
    const gravou = ops.filter((o) => o.verb === 'update');
    expect(gravou.map((g) => g.filters.find(([c]) => c === 'id')![1])).toEqual([['b']]);
  });
});
