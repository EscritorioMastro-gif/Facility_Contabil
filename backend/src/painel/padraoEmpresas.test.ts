/** Padrão das empresas pelo plano de contas (pedido de 2026-12-12). Dados fictícios. */
import { describe, expect, it } from 'vitest';
import { contaPeloPadrao, montarPadrao, normalizar, type ContaDaEmpresa, type ContaDoPlano } from './padraoEmpresas.js';

// o mesmo plano em toda empresa, com códigos reduzidos diferentes (a empresa ganhou contas que a outra não tem)
const plano = (desloca: number, extra: ContaDoPlano[] = []): ContaDoPlano[] => [
  { cod: String(100 + desloca), classif: '4.2.2.04', nome: 'DESPESAS GERAIS', sintetica: true },
  { cod: String(101 + desloca), classif: '4.2.2.04.000001', nome: 'ENERGIA ELÉTRICA', sintetica: false },
  { cod: String(102 + desloca), classif: '4.1.1.02.000007', nome: 'FGTS', sintetica: false },
  { cod: String(103 + desloca), classif: '4.2.1.01.000007', nome: 'FGTS', sintetica: false },
  { cod: String(104 + desloca), classif: '3.1.1.02.000001', nome: 'SERVIÇOS PRESTADOS', sintetica: false },
  { cod: String(105 + desloca), classif: '4.2.1.06.000005', nome: 'SERVIÇOS PRESTADOS POR TERCEIROS', sintetica: false },
  ...extra,
];
const PLANOS = new Map<string, ContaDoPlano[]>([
  ['a', plano(0)],
  ['b', plano(10)],
  ['c', plano(20)],
  ['d', plano(30)],
  ['nova', plano(40)],
]);
const conta = (clientId: string, classificacao: string, cod: string, direction = 'saida'): ContaDaEmpresa => ({ clientId, direction, classificacao, cod });

describe('montarPadrao — pela classificação e nome da conta no plano de cada empresa', () => {
  it('códigos diferentes, mesma conta do plano → um padrão só, forte', () => {
    const p = montarPadrao([conta('a', 'ENERGIA ELÉTRICA', '101'), conta('b', 'Energia Eletrica', '111'), conta('c', 'ENERGIA ELÉTRICA', '121')], PLANOS);
    expect(p.get('saida|ENERGIA ELETRICA')).toEqual({ grupo: '4.2.2.04', classif: '4.2.2.04.000001', nome: 'ENERGIA ELÉTRICA', empresas: 3, total: 3, forte: true });
  });

  it('conta criada à parte: número diferente no mesmo grupo é a mesma conta; o mesmo número com outro nome, não', () => {
    const planos = new Map<string, ContaDoPlano[]>([
      ['a', plano(0, [{ cod: '201', classif: '4.2.2.04.000017', nome: 'LANCHES E REFEIÇÕES', sintetica: false }])],
      ['b', plano(10, [{ cod: '211', classif: '4.2.2.04.000018', nome: 'Lanches e Refeicoes', sintetica: false }])],
      ['c', plano(20, [{ cod: '221', classif: '4.2.2.04.000019', nome: 'LANCHES E REFEIÇÕES', sintetica: false }])],
      ['nova', plano(40, [
        { cod: '240', classif: '4.2.2.04.000017', nome: 'FARMÁCIA', sintetica: false },
        { cod: '241', classif: '4.2.2.04.000020', nome: 'LANCHES E REFEIÇÕES', sintetica: false },
      ])],
    ]);
    const p = montarPadrao([conta('a', 'LANCHES', '201'), conta('b', 'LANCHES', '211'), conta('c', 'LANCHES', '221')], planos).get('saida|LANCHES');
    expect(p).toMatchObject({ grupo: '4.2.2.04', empresas: 3, total: 3, forte: true });
    expect(contaPeloPadrao(p, planos.get('nova'))).toMatchObject({ cod: '241' });
  });

  it('FGTS em custos numa e em despesas noutra: o nome sozinho não decide, a classificação sim', () => {
    const p = montarPadrao(
      [conta('a', 'FGTS', '103'), conta('b', 'FGTS', '113'), conta('c', 'FGTS', '123'), conta('d', 'FGTS', '132')],
      PLANOS,
    );
    // 3 empresas em despesas administrativas, 1 em custos: contas diferentes (75% → fraco)
    expect(p.get('saida|FGTS')).toEqual({ grupo: '4.2.1.01', classif: '4.2.1.01.000007', nome: 'FGTS', empresas: 3, total: 4, forte: false });
  });

  it('sentido separa receita de despesa', () => {
    const p = montarPadrao(
      [
        conta('a', 'PRESTAÇÃO DE SERVIÇO', '104', 'entrada'),
        conta('b', 'PRESTAÇÃO DE SERVIÇO', '114', 'entrada'),
        conta('c', 'PRESTAÇÃO DE SERVIÇO', '124', 'entrada'),
        conta('a', 'PRESTAÇÃO DE SERVIÇO', '105'),
        conta('b', 'PRESTAÇÃO DE SERVIÇO', '115'),
        conta('c', 'PRESTAÇÃO DE SERVIÇO', '125'),
      ],
      PLANOS,
    );
    expect(p.get('entrada|PRESTACAO DE SERVICO')).toMatchObject({ classif: '3.1.1.02.000001', forte: true });
    expect(p.get('saida|PRESTACAO DE SERVICO')).toMatchObject({ classif: '4.2.1.06.000005', forte: true });
  });

  it('fraco: menos de 3 empresas, ou menos de 80% na mesma conta', () => {
    expect(montarPadrao([conta('a', 'ENERGIA ELÉTRICA', '101'), conta('b', 'ENERGIA ELÉTRICA', '111')], PLANOS).get('saida|ENERGIA ELETRICA')).toMatchObject({
      total: 2,
      forte: false,
    });
    const dividido = montarPadrao(
      [conta('a', 'X', '101'), conta('b', 'X', '111'), conta('c', 'X', '121'), conta('d', 'X', '135')],
      PLANOS,
    ).get('saida|X');
    expect(dividido).toMatchObject({ empresas: 3, total: 4, forte: false }); // 75%
  });

  it('conta fora do plano, sintética ou empresa sem plano não vota; "exceto" deixa a empresa de fora', () => {
    const p = montarPadrao(
      [conta('a', 'ENERGIA ELÉTRICA', '101'), conta('b', 'ENERGIA ELÉTRICA', '999'), conta('c', 'ENERGIA ELÉTRICA', '120'), conta('sem-plano', 'ENERGIA ELÉTRICA', '1')],
      PLANOS,
    );
    expect(p.get('saida|ENERGIA ELETRICA')).toMatchObject({ empresas: 1, total: 1 });
    const semA = montarPadrao([conta('a', 'ENERGIA ELÉTRICA', '101'), conta('b', 'ENERGIA ELÉTRICA', '111')], PLANOS, 'a');
    expect(semA.get('saida|ENERGIA ELETRICA')).toMatchObject({ empresas: 1, total: 1 });
  });
});

describe('contaPeloPadrao — o código no plano da empresa nova', () => {
  const forte = montarPadrao([conta('a', 'ENERGIA ELÉTRICA', '101'), conta('b', 'ENERGIA ELÉTRICA', '111'), conta('c', 'ENERGIA ELÉTRICA', '121')], PLANOS).get(
    'saida|ENERGIA ELETRICA',
  );

  it('padrão forte → o código da conta com a mesma classificação e nome no plano dela, com a explicação', () => {
    expect(contaPeloPadrao(forte, PLANOS.get('nova'))).toEqual({
      cod: '141',
      detalhe: 'Conta 141 ENERGIA ELÉTRICA (4.2.2.04.000001): 3 de 3 empresas usam essa conta',
    });
  });

  it('em branco: sem padrão, padrão fraco, sem plano, sem a conta ou com duas iguais', () => {
    expect(contaPeloPadrao(undefined, PLANOS.get('nova'))).toHaveProperty('motivo');
    expect(contaPeloPadrao({ ...forte!, forte: false, total: 2 }, PLANOS.get('nova'))).toEqual({
      motivo: 'só 2 empresas têm conta para essa classificação',
    });
    expect(contaPeloPadrao({ ...forte!, forte: false, empresas: 3, total: 4 }, PLANOS.get('nova'))).toEqual({
      motivo: 'as empresas não concordam (3 de 4 na mesma conta)',
    });
    expect(contaPeloPadrao(forte, undefined)).toEqual({ motivo: 'o plano de contas da empresa ainda não chegou ao Facility' });
    const semEnergia = plano(50).filter((c) => !c.nome.startsWith('ENERGIA'));
    expect(contaPeloPadrao(forte, semEnergia)).toEqual({ motivo: 'a empresa não tem a conta ENERGIA ELÉTRICA (grupo 4.2.2.04) no plano de contas' });
    const duas = plano(50, [{ cod: '999', classif: '4.2.2.04.000009', nome: 'Energia Elétrica', sintetica: false }]);
    expect(contaPeloPadrao(forte, duas)).toEqual({ motivo: 'o plano da empresa tem 2 contas ENERGIA ELÉTRICA no grupo 4.2.2.04' });
    // mesmo nome noutro grupo não conta
    const outroGrupo = plano(50, [{ cod: '998', classif: '4.1.1.02.000020', nome: 'ENERGIA ELÉTRICA', sintetica: false }]);
    expect(contaPeloPadrao(forte, outroGrupo)).toMatchObject({ cod: '151' });
  });

  it('normalizar: sem acento, maiúsculas, espaços simples', () => {
    expect(normalizar('  Matéria-prima   e  Insumos ')).toBe('MATERIA-PRIMA E INSUMOS');
  });
});
