import type { ExcelMapeamento, Planilha } from '@/lib/types';

/** Função de cada coluna escolhida na tela (null = ainda não escolhida).
 *  Despesa e Fornecedor: planilha despesa × fornecedor (cadastro com várias contas). */
export type Colunas = {
  data: number | null;
  valor: number | null;
  historico: number[];
  despesa: number | null;
  fornecedor: number | null;
};
export type Funcao = 'data' | 'valor' | 'historico' | 'despesa' | 'fornecedor';

export type Situacao = 'entra' | 'sem_data' | 'sem_valor' | 'valor_zero';

/** Uma linha da planilha lida pelas colunas escolhidas. */
export type LinhaLida = {
  n: number;
  situacao: Situacao;
  /** histórico começa com "saldo"/"total": nasce fora da importação */
  pareceSaldo: boolean;
  data?: string;
  /** centavos com sinal: negativo = saída, positivo = entrada */
  valor?: number;
  historico: string;
  /** texto das colunas Despesa e Fornecedor (planilha despesa × fornecedor) */
  despesa?: string;
  fornecedor?: string;
};

export const SEM_COLUNAS: Colunas = { data: null, valor: null, historico: [], despesa: null, fornecedor: null };

/** Escolheu Despesa e Fornecedor: D despesa, C fornecedor, sem conta de banco. */
export const comDespesaFornecedor = (c: Colunas) => c.despesa != null && c.fornecedor != null;

/** 0 → A, 25 → Z, 26 → AA. */
export function letraColuna(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function funcaoDa(colunas: Colunas, col: number): Funcao | null {
  if (colunas.data === col) return 'data';
  if (colunas.valor === col) return 'valor';
  if (colunas.despesa === col) return 'despesa';
  if (colunas.fornecedor === col) return 'fornecedor';
  return colunas.historico.includes(col) ? 'historico' : null;
}

/** Dá uma função à coluna. Data, Valor, Despesa e Fornecedor são de uma coluna
 *  só (escolher em outra tira da anterior); Histórico pode ter várias — os
 *  textos são juntados. */
export function definirFuncao(colunas: Colunas, col: number, funcao: Funcao | null): Colunas {
  const tira = (i: number | null) => (i === col ? null : i);
  const sem: Colunas = {
    data: tira(colunas.data),
    valor: tira(colunas.valor),
    historico: colunas.historico.filter((h) => h !== col),
    despesa: tira(colunas.despesa),
    fornecedor: tira(colunas.fornecedor),
  };
  if (funcao === 'historico') return { ...sem, historico: [...sem.historico, col].sort((a, b) => a - b) };
  if (funcao) return { ...sem, [funcao]: col };
  return sem;
}

/** Só as colunas que existem numa planilha com `n` colunas. */
export function colunasQueCabem(colunas: Colunas, n: number): Colunas {
  const cabe = (i: number | null) => i != null && i < n;
  const se = (i: number | null) => (cabe(i) ? i : null);
  return {
    data: se(colunas.data),
    valor: se(colunas.valor),
    historico: colunas.historico.filter(cabe),
    despesa: se(colunas.despesa),
    fornecedor: se(colunas.fornecedor),
  };
}

/** Colunas pra abrir a tela: as da última importação Excel do cliente, senão as
 *  achadas pelo cabeçalho da planilha. Despesa/Fornecedor só voltam se o
 *  cliente ainda tem as várias contas no cadastro (`comDespesa`). */
export function colunasIniciais(
  planilha: Planilha,
  anterior: ExcelMapeamento | null,
  comDespesa = false,
): { colunas: Colunas; origem: 'anterior' | 'cabecalho' | null } {
  if (anterior) {
    const c = colunasQueCabem(
      {
        data: anterior.data,
        valor: anterior.valor,
        historico: anterior.historico,
        despesa: comDespesa ? (anterior.despesa ?? null) : null,
        fornecedor: comDespesa ? (anterior.fornecedor ?? null) : null,
      },
      planilha.colunas,
    );
    if (c.data != null && c.valor != null && c.historico.length) {
      // só uma das duas coube na planilha nova: nenhuma
      const par = comDespesaFornecedor(c) ? c : { ...c, despesa: null, fornecedor: null };
      return { colunas: par, origem: 'anterior' };
    }
  }
  const s = planilha.sugestao;
  if (s) {
    const c = colunasQueCabem(
      { data: s.data ?? null, valor: s.valor ?? null, historico: s.historico ?? [], despesa: null, fornecedor: null },
      planilha.colunas,
    );
    if (c.data != null || c.valor != null || c.historico.length) return { colunas: c, origem: 'cabecalho' };
  }
  return { colunas: SEM_COLUNAS, origem: null };
}

// "saldo", "saldo anterior", "saldo do dia", "total", "subtotal"... — mas não
// "saldo de salário". Mesma regra do teste da bateria (parser/tests/test_sefip_bancos.py).
const PARECE_SALDO = /^(s\s*a\s*l\s*d\s*o\b(?!\s+de\b)|(sub\s*)?tota(l|is)\b)/;

function normalizar(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Lê cada linha pelas colunas escolhidas. Mesma ordem de checagem do parser
 * (`parse_planilha` em parser/app/parsers/planilha.py) — a prévia bate com o
 * que é gravado: sem data → fora; sem valor → fora; valor zero → fora.
 */
export function lerLinhas(planilha: Planilha, colunas: Colunas): LinhaLida[] {
  const historico = [...colunas.historico].sort((a, b) => a - b);
  return planilha.linhas.map((l) => {
    const cel = (i: number | null) => (i == null ? null : (l.c[i] ?? null));
    const texto = historico
      .map((i) => cel(i)?.t ?? '')
      .filter(Boolean)
      .join(' - ');
    const data = cel(colunas.data)?.d;
    const valor = cel(colunas.valor)?.v;
    const par = comDespesaFornecedor(colunas);
    const situacao: Situacao = !data
      ? 'sem_data'
      : valor == null
        ? 'sem_valor'
        : valor === 0
          ? 'valor_zero'
          : 'entra';
    return {
      n: l.n,
      situacao,
      pareceSaldo: situacao === 'entra' && PARECE_SALDO.test(normalizar(texto)),
      data: data ?? undefined,
      valor: valor ?? undefined,
      historico: texto,
      ...(par && { despesa: cel(colunas.despesa)?.t ?? '', fornecedor: cel(colunas.fornecedor)?.t ?? '' }),
    };
  });
}

/** Vai pra importação? As que "entram", menos as de saldo/total — o operador
 *  inverte qualquer uma delas (`invertidas`). */
export function incluida(l: LinhaLida, invertidas: ReadonlySet<number>): boolean {
  if (l.situacao !== 'entra') return false;
  return l.pareceSaldo ? invertidas.has(l.n) : !invertidas.has(l.n);
}

export type Resumo = {
  lancamentos: number;
  entradas: { n: number; cents: number };
  saidas: { n: number; cents: number };
  inicio: string | null;
  fim: string | null;
  fora: { total: number; semData: number; semValor: number; zero: number; saldo: number; tiradas: number };
};

export function resumir(linhas: LinhaLida[], invertidas: ReadonlySet<number>): Resumo {
  const r: Resumo = {
    lancamentos: 0,
    entradas: { n: 0, cents: 0 },
    saidas: { n: 0, cents: 0 },
    inicio: null,
    fim: null,
    fora: { total: 0, semData: 0, semValor: 0, zero: 0, saldo: 0, tiradas: 0 },
  };
  for (const l of linhas) {
    if (incluida(l, invertidas)) {
      r.lancamentos++;
      const lado = l.valor! < 0 ? r.saidas : r.entradas;
      lado.n++;
      lado.cents += Math.abs(l.valor!);
      if (!r.inicio || l.data! < r.inicio) r.inicio = l.data!;
      if (!r.fim || l.data! > r.fim) r.fim = l.data!;
      continue;
    }
    r.fora.total++;
    if (l.situacao === 'sem_data') r.fora.semData++;
    else if (l.situacao === 'sem_valor') r.fora.semValor++;
    else if (l.situacao === 'valor_zero') r.fora.zero++;
    else if (l.pareceSaldo) r.fora.saldo++;
    else r.fora.tiradas++;
  }
  return r;
}

/** A escolha que vai pro backend — null enquanto falta Data, Valor ou
 *  Histórico, ou quando só uma de Despesa/Fornecedor foi escolhida. */
export function mapeamentoFinal(
  aba: number,
  colunas: Colunas,
  linhas: LinhaLida[],
  invertidas: ReadonlySet<number>,
): ExcelMapeamento | null {
  if (colunas.data == null || colunas.valor == null || !colunas.historico.length) return null;
  if ((colunas.despesa == null) !== (colunas.fornecedor == null)) return null;
  return {
    aba,
    data: colunas.data,
    valor: colunas.valor,
    historico: [...colunas.historico].sort((a, b) => a - b),
    ...(colunas.despesa != null && colunas.fornecedor != null && { despesa: colunas.despesa, fornecedor: colunas.fornecedor }),
    excluir: linhas.filter((l) => l.situacao === 'entra' && !incluida(l, invertidas)).map((l) => l.n),
  };
}
