import { describe, expect, it } from 'vitest';
import { chaveDescricao, leitorDaMemoria, linhasPraAprender, type Memoria } from './memoria.js';
import { mapeamentoSchema, salvarSchema } from './schema.js';

describe('chaveDescricao', () => {
  it('sem acento, maiúsculas e espaços simples: a mesma descrição escrita de jeitos diferentes', () => {
    expect(chaveDescricao('  Energia   Elétrica ')).toBe('ENERGIA ELETRICA');
    expect(chaveDescricao('ENERGIA ELETRICA')).toBe('ENERGIA ELETRICA');
    expect(chaveDescricao('Água/Esgoto - matriz')).toBe('AGUA/ESGOTO - MATRIZ');
    expect(chaveDescricao(null)).toBe('');
  });
});

describe('leitorDaMemoria', () => {
  const memorias: Memoria[] = [
    { lado: 'debito', descricao: 'ENERGIA ELETRICA', conta: '4105', conferir: false },
    { lado: 'credito', descricao: 'CEMIG', conta: '2101', conferir: false },
    { lado: 'debito', descricao: 'DIVERSOS', conta: '4199', conferir: true },
  ];
  const ler = leitorDaMemoria(memorias);

  it('acha a conta pela descrição, do lado certo', () => {
    expect(ler('debito', 'Energia Elétrica')).toEqual({ conta: '4105', origem: 'memoria' });
    expect(ler('credito', ' cemig ')).toEqual({ conta: '2101', origem: 'memoria' });
  });

  it('débito e crédito não se misturam', () => {
    expect(ler('credito', 'Energia Elétrica')).toBeNull();
    expect(ler('debito', 'CEMIG')).toBeNull();
  });

  it('descrição que já saiu com contas diferentes vem marcada pra conferir', () => {
    expect(ler('debito', 'Diversos')).toEqual({ conta: '4199', origem: 'conferir' });
  });

  it('descrição nova ou vazia: nada', () => {
    expect(ler('debito', 'Internet')).toBeNull();
    expect(ler('debito', '')).toBeNull();
    expect(ler('debito', null)).toBeNull();
  });
});

describe('linhasPraAprender', () => {
  it('uma linha por lançamento ativo e por lado com descrição e conta', () => {
    expect(
      linhasPraAprender([
        { descricao_debito: 'Energia Elétrica', conta_debito: '4.105', descricao_credito: 'CEMIG', conta_credito: '2101' },
        // inativado não ensina
        { ignorado: true, descricao_debito: 'Aluguel', conta_debito: '4110', descricao_credito: 'IMOB', conta_credito: '2105' },
        // lado sem conta ou sem descrição não ensina
        { descricao_debito: 'Internet', conta_debito: null, descricao_credito: null, conta_credito: '2110' },
      ]),
    ).toEqual([
      { lado: 'debito', descricao: 'ENERGIA ELETRICA', rotulo: 'Energia Elétrica', conta: '4105' },
      { lado: 'credito', descricao: 'CEMIG', rotulo: 'CEMIG', conta: '2101' },
    ]);
  });
});

describe('mapeamentoSchema — colunas da planilha', () => {
  const base = { aba: 0, data: 0, valor: 4 };

  it('Conta Débito e Conta Crédito podem ser também histórico', () => {
    const m = mapeamentoSchema.parse({ ...base, historico: [1, 2], debito: 2, credito: 3 });
    expect(m).toEqual({ aba: 0, data: 0, valor: 4, historico: [1, 2], debito: 2, credito: 3, excluir: [] });
  });

  it('basta uma coluna de descrição (histórico, débito ou crédito)', () => {
    expect(mapeamentoSchema.safeParse({ ...base, credito: 3 }).success).toBe(true);
    expect(mapeamentoSchema.safeParse({ ...base, historico: [1] }).success).toBe(true);
    expect(mapeamentoSchema.safeParse({ ...base, debito: null, credito: null }).success).toBe(false);
    expect(mapeamentoSchema.safeParse(base).success).toBe(false);
  });

  it('Data e Valor não dividem coluna; débito e crédito são colunas diferentes', () => {
    for (const ruim of [
      { ...base, valor: 0, historico: [1] },
      { ...base, historico: [0] },
      { ...base, debito: 4 },
      { ...base, credito: 0 },
      { ...base, debito: 2, credito: 2 },
      { ...base, historico: [1], debito: 60 },
    ]) {
      expect(mapeamentoSchema.safeParse(ruim).success, JSON.stringify(ruim)).toBe(false);
    }
  });
});

describe('salvarSchema — o que a Revisão manda', () => {
  const ID = '11111111-1111-1111-1111-111111111111';

  it('limpa as contas (só dígitos; vazio vira null)', () => {
    const { updates } = salvarSchema.parse({
      updates: [{ id: ID, conta_debito: '4.105', conta_credito: '', hist_code: '186', origem_debito: 'manual' }],
    });
    expect(updates[0]).toEqual({
      id: ID,
      conta_debito: '4105',
      conta_credito: null,
      hist_code: '186',
      ignorado: false,
      origem_debito: 'manual',
    });
  });

  it('recusa conta com mais de 7 dígitos e lista vazia', () => {
    expect(salvarSchema.safeParse({ updates: [{ id: ID, conta_debito: '12345678' }] }).success).toBe(false);
    expect(salvarSchema.safeParse({ updates: [] }).success).toBe(false);
  });
});
