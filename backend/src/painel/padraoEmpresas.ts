/**
 * Padrão das empresas — pedido de 2026-12-12: "pelo plano de contas, ele traz
 * para o Facility a conta de acordo com as outras empresas que já foram
 * classificadas"; "prefiro que o Facility não coloque a conta se não for um
 * padrão forte, para eu colocar manual".
 *
 * Os planos de contas do escritório têm a mesma estrutura (o Domínio importa um
 * plano do outro): os grupos são os mesmos em todas as empresas e as contas de
 * sempre têm até a mesma classificação (ENERGIA ELÉTRICA = 4.2.2.04.000001 nos
 * 132 planos lidos em 12/12/2026) — o código reduzido é que muda. Conta criada
 * à parte numa empresa ganha o número seguinte do grupo (LANCHES E REFEIÇÕES é
 * 4.2.2.04.000017 numa, .000018 noutra, e .000017 é FARMÁCIA em outras). Por
 * isso a conta é reconhecida pelo GRUPO (a classificação sem o último pedaço,
 * 4.2.2.04) + o NOME: o padrão de cada classificação do Facility (nome +
 * sentido) é o grupo + nome que as outras empresas usaram, e na empresa nova o
 * código é o da conta com esse grupo e esse nome no plano DELA. Só o nome não
 * basta: FGTS, INSS, salários… existem em custos, em despesas administrativas e
 * em despesas de vendas.
 *
 * Forte = pelo menos MIN_EMPRESAS empresas com a conta achada no plano delas e
 * MIN_CONCORDANCIA delas na mesma conta. Fraco ou a empresa sem essa conta no
 * plano (ou com duas) → nenhuma conta: fica em branco para o escritório.
 */

export type ContaDoPlano = { cod: string; classif: string; nome: string; sintetica: boolean };

/** A conta de uma classificação numa empresa (o que o escritório pôs no último mês gerado). */
export type ContaDaEmpresa = { clientId: string; direction: string; classificacao: string; cod: string };

export type Padrao = {
  /** grupo da conta no plano: a classificação sem o último pedaço (4.2.2.04) */
  grupo: string;
  /** uma classificação da conta numa das empresas (4.2.2.04.000001), para mostrar */
  classif: string;
  /** nome da conta no plano, como numa das empresas */
  nome: string;
  /** empresas que usaram essa conta */
  empresas: number;
  /** empresas com a conta achada no plano delas (a base do padrão) */
  total: number;
  forte: boolean;
};

export const MIN_EMPRESAS = 3;
export const MIN_CONCORDANCIA = 0.8;

/** Maiúsculas, sem acento, espaços simples — para comparar nomes. */
export function normalizar(s: string): string {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** A chave da classificação do Facility entre empresas: o sentido e o nome (cada empresa tem a sua, com o mesmo nome). */
export const chaveDaClassificacao = (direction: string, nome: string) => `${direction}|${normalizar(nome)}`;

/** O grupo da conta: a classificação sem o último pedaço (4.2.2.04.000001 → 4.2.2.04). */
export const grupoDaConta = (classif: string) => {
  const p = String(classif ?? '').trim().split('.');
  return p.length > 1 ? p.slice(0, -1).join('.') : p.join('.');
};

const chaveDaConta = (c: Pick<ContaDoPlano, 'classif' | 'nome'>) => `${grupoDaConta(c.classif)}|${normalizar(c.nome)}`;

/**
 * O padrão de cada classificação (chaveDaClassificacao), pelas contas que as
 * empresas usaram e pelos planos delas (clientId → contas do plano). Conta que
 * não está no plano da empresa (ou é sintética) não vota. `exceto` = deixa uma
 * empresa de fora (para medir o acerto nela).
 */
export function montarPadrao(
  contas: ContaDaEmpresa[],
  planos: Map<string, ContaDoPlano[]>,
  exceto?: string,
): Map<string, Padrao> {
  const porCodigo = new Map<string, Map<string, ContaDoPlano>>();
  for (const [cid, plano] of planos) {
    porCodigo.set(cid, new Map(plano.filter((c) => !c.sintetica).map((c) => [String(c.cod).trim(), c])));
  }
  // chave da classificação → empresa → conta do plano (uma por empresa)
  const votos = new Map<string, Map<string, ContaDoPlano>>();
  for (const c of contas) {
    if (c.clientId === exceto) continue;
    const doPlano = porCodigo.get(c.clientId)?.get(String(c.cod).trim());
    if (!doPlano) continue;
    const k = chaveDaClassificacao(c.direction, c.classificacao);
    const m = votos.get(k) ?? new Map<string, ContaDoPlano>();
    m.set(c.clientId, doPlano);
    votos.set(k, m);
  }
  const out = new Map<string, Padrao>();
  for (const [k, porEmpresa] of votos) {
    const conta = new Map<string, { c: ContaDoPlano; n: number }>();
    for (const c of porEmpresa.values()) {
      const kc = chaveDaConta(c);
      const v = conta.get(kc) ?? { c, n: 0 };
      v.n += 1;
      conta.set(kc, v);
    }
    const [primeira] = [...conta.values()].sort((a, b) => b.n - a.n || a.c.classif.localeCompare(b.c.classif));
    const total = porEmpresa.size;
    out.set(k, {
      grupo: grupoDaConta(primeira!.c.classif),
      classif: primeira!.c.classif.trim(),
      nome: primeira!.c.nome.trim(),
      empresas: primeira!.n,
      total,
      forte: total >= MIN_EMPRESAS && primeira!.n / total >= MIN_CONCORDANCIA,
    });
  }
  return out;
}

/** O texto que explica a conta posta pelo padrão (etiqueta da Revisão). */
export const detalheDoPadrao = (p: Padrao, c: Pick<ContaDoPlano, 'cod' | 'classif' | 'nome'>) =>
  `Conta ${String(c.cod).trim()} ${c.nome.trim()} (${c.classif.trim()}): ${p.empresas} de ${p.total} empresas usam essa conta`;

/**
 * A conta da empresa pelo padrão: só com padrão forte e uma única conta
 * analítica com o mesmo grupo e o mesmo nome no plano dela.
 */
export function contaPeloPadrao(
  p: Padrao | undefined,
  plano: ContaDoPlano[] | undefined,
): { cod: string; detalhe: string } | { motivo: string } {
  if (!p) return { motivo: 'nenhuma outra empresa tem conta para essa classificação' };
  if (!p.forte) {
    return {
      motivo:
        p.total < MIN_EMPRESAS
          ? `só ${p.total} ${p.total === 1 ? 'empresa tem' : 'empresas têm'} conta para essa classificação`
          : `as empresas não concordam (${p.empresas} de ${p.total} na mesma conta)`,
    };
  }
  if (!plano?.length) return { motivo: 'o plano de contas da empresa ainda não chegou ao Facility' };
  const iguais = plano.filter((c) => !c.sintetica && grupoDaConta(c.classif) === p.grupo && normalizar(c.nome) === normalizar(p.nome));
  if (iguais.length === 1) return { cod: String(iguais[0]!.cod).trim(), detalhe: detalheDoPadrao(p, iguais[0]!) };
  if (!iguais.length) return { motivo: `a empresa não tem a conta ${p.nome} (grupo ${p.grupo}) no plano de contas` };
  return { motivo: `o plano da empresa tem ${iguais.length} contas ${p.nome} no grupo ${p.grupo}` };
}
