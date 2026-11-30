import { describe, expect, it } from 'vitest';
import {
  aprenderContasDespesa,
  codigoNoTexto,
  contaDaDespesa,
  lerContasDespesa,
  normalizarNome,
} from './contasDespesa.js';
import { clientCreateSchema, clientUpdateSchema } from './schema.js';

// memória da empresa: o que já foi digitado na Revisão pra cada texto da coluna Despesa
const MEMORIA = [
  { conta: '4105', nome: 'Energia Elétrica' },
  { conta: '4110', nome: 'Aluguel' },
];

describe('contaDaDespesa — coluna Despesa da planilha → conta', () => {
  it('pela memória, sem ligar pra acento, maiúscula ou espaço', () => {
    expect(contaDaDespesa(MEMORIA, 'Energia Elétrica')).toBe('4105');
    expect(contaDaDespesa(MEMORIA, '  ENERGIA   ELETRICA ')).toBe('4105');
    expect(contaDaDespesa(MEMORIA, 'aluguel')).toBe('4110');
  });

  it('sem memória, pelo código escrito na célula (sozinho ou na frente do nome)', () => {
    expect(contaDaDespesa([], '4110')).toBe('4110');
    expect(contaDaDespesa([], '4.110')).toBe('4110');
    expect(contaDaDespesa(MEMORIA, '4105 - Energia')).toBe('4105');
  });

  it('o que foi digitado na Revisão vale mais que o código da célula', () => {
    const memoria = [{ conta: '4999', nome: '4105 - Energia' }];
    expect(contaDaDespesa(memoria, '4105 - energia')).toBe('4999');
  });

  it('texto que a empresa nunca classificou, célula vazia ou número grande demais → fica pra Revisão', () => {
    expect(contaDaDespesa(MEMORIA, 'Energia')).toBeNull();
    expect(contaDaDespesa(MEMORIA, '')).toBeNull();
    expect(contaDaDespesa(MEMORIA, null)).toBeNull();
    expect(contaDaDespesa(MEMORIA, '12.345.678/0001-90')).toBeNull(); // CNPJ não é conta
  });

  it('codigoNoTexto só pega conta reduzida (até 7 dígitos)', () => {
    expect(codigoNoTexto('2101')).toBe('2101');
    expect(codigoNoTexto('2101: CEMIG')).toBe('2101');
    expect(codigoNoTexto('CEMIG')).toBeNull();
    expect(codigoNoTexto('01/08/2026')).toBeNull();
    expect(codigoNoTexto('NF 2101')).toBeNull();
  });

  it('normalizarNome', () => {
    expect(normalizarNome(' Água & Esgoto ')).toBe('AGUA ESGOTO');
  });

  it('lerContasDespesa ignora o que não é item bem formado', () => {
    expect(lerContasDespesa(null)).toEqual([]);
    expect(lerContasDespesa([{ conta: '1', nome: 'A' }, { nome: 'sem conta' }, { conta: '2' }, 'x'])).toEqual([
      { conta: '1', nome: 'A' },
    ]);
  });
});

describe('aprenderContasDespesa — a Revisão ensina a memória', () => {
  it('texto novo entra com a conta digitada', () => {
    const r = aprenderContasDespesa(MEMORIA, [{ planilha_despesa: 'Material de escritório', conta_despesa: '4120' }]);
    expect(r.mudou).toBe(true);
    expect(r.memoria).toEqual([...MEMORIA, { conta: '4120', nome: 'Material de escritório' }]);
  });

  it('mesma conta de novo: nada pra gravar', () => {
    const r = aprenderContasDespesa(MEMORIA, [{ planilha_despesa: 'ENERGIA ELETRICA', conta_despesa: '4105' }]);
    expect(r).toEqual({ memoria: MEMORIA, mudou: false });
  });

  it('conta trocada na Revisão: vale a última, no mesmo lugar e com o nome de antes', () => {
    const r = aprenderContasDespesa(MEMORIA, [
      { planilha_despesa: 'energia eletrica', conta_despesa: '4106' },
      { planilha_despesa: 'Energia Elétrica', conta_despesa: '4.107' },
    ]);
    expect(r.mudou).toBe(true);
    expect(r.memoria).toEqual([{ conta: '4107', nome: 'Energia Elétrica' }, MEMORIA[1]]);
  });

  it('duas despesas diferentes podem ir pra mesma conta', () => {
    const r = aprenderContasDespesa(MEMORIA, [{ planilha_despesa: 'Luz', conta_despesa: '4105' }]);
    expect(r.memoria).toContainEqual({ conta: '4105', nome: 'Luz' });
    expect(r.memoria).toContainEqual(MEMORIA[0]);
  });

  it('não guarda linha sem texto, sem conta, com conta longa demais, nem o código que a célula já diz', () => {
    const r = aprenderContasDespesa(
      [],
      [
        { planilha_despesa: '', conta_despesa: '4105' },
        { planilha_despesa: 'Energia', conta_despesa: null },
        { planilha_despesa: 'Energia', conta_despesa: '12345678' },
        { planilha_despesa: '4110 - Aluguel', conta_despesa: '4110' },
      ],
    );
    expect(r).toEqual({ memoria: [], mudou: false });
  });

  it('célula com código, mas outra conta digitada: guarda (e passa a valer mais que o código)', () => {
    const r = aprenderContasDespesa([], [{ planilha_despesa: '4110 - Aluguel', conta_despesa: '4999' }]);
    expect(r.memoria).toEqual([{ conta: '4999', nome: '4110 - Aluguel' }]);
    expect(contaDaDespesa(r.memoria, '4110 - Aluguel')).toBe('4999');
  });
});

describe('cadastro do cliente', () => {
  it('não grava a memória das despesas: quem preenche é a Revisão', () => {
    const base = { razao_social: 'EMPRESA', cnpj: '11222333000181', dominio_code: '1' };
    expect(clientCreateSchema.parse({ ...base, contas_despesa: MEMORIA })).not.toHaveProperty('contas_despesa');
    expect(clientUpdateSchema.parse({ ativo: false, contas_despesa: [] })).not.toHaveProperty('contas_despesa');
  });
});
