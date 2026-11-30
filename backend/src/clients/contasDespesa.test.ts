import { describe, expect, it } from 'vitest';
import { codigoNoTexto, contaDaDespesa, contasDespesaSchema, lerContasDespesa, normalizarNome } from './contasDespesa.js';
import { clientCreateSchema, clientUpdateSchema } from './schema.js';

const CONTAS = [
  { conta: '4105', nome: 'Energia Elétrica' },
  { conta: '4110', nome: 'Aluguel' },
];

describe('contaDaDespesa — coluna Despesa da planilha → conta do cadastro', () => {
  it('pelo nome, sem ligar pra acento, maiúscula ou espaço', () => {
    expect(contaDaDespesa(CONTAS, 'Energia Elétrica')).toBe('4105');
    expect(contaDaDespesa(CONTAS, '  ENERGIA   ELETRICA ')).toBe('4105');
    expect(contaDaDespesa(CONTAS, 'aluguel')).toBe('4110');
  });

  it('pelo código escrito na célula (sozinho ou na frente do nome)', () => {
    expect(contaDaDespesa(CONTAS, '4110')).toBe('4110');
    expect(contaDaDespesa(CONTAS, '4.110')).toBe('4110');
    expect(contaDaDespesa(CONTAS, '4105 - Energia')).toBe('4105');
    // código que não está no cadastro: vale o que a planilha diz
    expect(contaDaDespesa(CONTAS, '5001')).toBe('5001');
  });

  it('nome que não está no cadastro, célula vazia ou número grande demais pra conta → pendente', () => {
    expect(contaDaDespesa(CONTAS, 'Energia')).toBeNull();
    expect(contaDaDespesa(CONTAS, '')).toBeNull();
    expect(contaDaDespesa(CONTAS, null)).toBeNull();
    expect(contaDaDespesa(CONTAS, '12.345.678/0001-90')).toBeNull(); // CNPJ não é conta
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
    expect(lerContasDespesa([{ conta: '1', nome: 'A' }, { nome: 'sem conta' }, 'x'])).toEqual([{ conta: '1', nome: 'A' }]);
  });
});

describe('contasDespesaSchema — lista do cadastro', () => {
  it('limpa a conta e aceita a lista', () => {
    expect(contasDespesaSchema.parse([{ conta: '4.105', nome: ' Energia ' }])).toEqual([{ conta: '4105', nome: 'Energia' }]);
  });

  it('recusa conta repetida, nome repetido (mesmo com acento diferente), sem nome e conta longa', () => {
    expect(contasDespesaSchema.safeParse([{ conta: '1', nome: 'A' }, { conta: '1', nome: 'B' }]).success).toBe(false);
    expect(contasDespesaSchema.safeParse([{ conta: '1', nome: 'Água' }, { conta: '2', nome: 'AGUA' }]).success).toBe(false);
    expect(contasDespesaSchema.safeParse([{ conta: '1', nome: '' }]).success).toBe(false);
    expect(contasDespesaSchema.safeParse([{ conta: '12345678', nome: 'X' }]).success).toBe(false);
    expect(contasDespesaSchema.safeParse([{ conta: 'abc', nome: 'X' }]).success).toBe(false);
  });

  it('cadastro novo sem a lista grava vazia; edição sem a lista não mexe nela', () => {
    const base = { razao_social: 'EMPRESA', cnpj: '11222333000181', dominio_code: '1' };
    expect(clientCreateSchema.parse(base).contas_despesa).toEqual([]);
    expect(clientUpdateSchema.parse({ ativo: false })).not.toHaveProperty('contas_despesa');
    expect(clientUpdateSchema.parse({ contas_despesa: CONTAS }).contas_despesa).toEqual(CONTAS);
  });
});
