/**
 * Importações Personalizadas — a escolha das colunas da planilha.
 *
 * Diferente da importação Excel de extrato: além de Data, Valor e Histórico,
 * tem a coluna da "Conta Débito" e a da "Conta Crédito" (a descrição de cada
 * lado), e essas duas podem ser TAMBÉM histórico.
 */
import type { Planilha } from '@/lib/types';
import {
  incluida,
  lerLinhas,
  type LinhaLida,
} from '@/features/import/excel/planilha';
import type { MapeamentoPersonalizado } from './tipos';

export type ColunasP = {
  data: number | null;
  valor: number | null;
  historico: number[];
  debito: number | null;
  credito: number | null;
};

/** O que o seletor de cada coluna oferece. */
export type Papel = 'data' | 'valor' | 'historico' | 'debito' | 'credito' | 'debito_hist' | 'credito_hist';

export const PAPEIS: Array<{ value: Papel; label: string }> = [
  { value: 'data', label: 'Data' },
  { value: 'valor', label: 'Valor' },
  { value: 'historico', label: 'Histórico' },
  { value: 'debito', label: 'Conta Débito' },
  { value: 'credito', label: 'Conta Crédito' },
  { value: 'debito_hist', label: 'Conta Débito + Histórico' },
  { value: 'credito_hist', label: 'Conta Crédito + Histórico' },
];

export const SEM_COLUNAS_P: ColunasP = { data: null, valor: null, historico: [], debito: null, credito: null };

export function papelDa(c: ColunasP, col: number): Papel | null {
  if (c.data === col) return 'data';
  if (c.valor === col) return 'valor';
  const hist = c.historico.includes(col);
  if (c.debito === col) return hist ? 'debito_hist' : 'debito';
  if (c.credito === col) return hist ? 'credito_hist' : 'credito';
  return hist ? 'historico' : null;
}

/**
 * Dá um papel à coluna. Data, Valor, Conta Débito e Conta Crédito são de uma
 * coluna só (escolher em outra tira da anterior); Histórico pode ter várias —
 * os textos são juntados, na ordem da planilha.
 */
export function definirPapel(c: ColunasP, col: number, papel: Papel | null): ColunasP {
  const tira = (i: number | null) => (i === col ? null : i);
  const sem: ColunasP = {
    data: tira(c.data),
    valor: tira(c.valor),
    historico: c.historico.filter((h) => h !== col),
    debito: tira(c.debito),
    credito: tira(c.credito),
  };
  const comHist = () => [...sem.historico, col].sort((a, b) => a - b);
  switch (papel) {
    case 'data':
      return { ...sem, data: col };
    case 'valor':
      return { ...sem, valor: col };
    case 'historico':
      return { ...sem, historico: comHist() };
    case 'debito':
      return { ...sem, debito: col };
    case 'credito':
      return { ...sem, credito: col };
    case 'debito_hist':
      return { ...sem, debito: col, historico: comHist() };
    case 'credito_hist':
      return { ...sem, credito: col, historico: comHist() };
    default:
      return sem;
  }
}

/** Só as colunas que existem numa planilha com `n` colunas. */
export function colunasQueCabemP(c: ColunasP, n: number): ColunasP {
  const cabe = (i: number | null) => i != null && i < n;
  const se = (i: number | null) => (cabe(i) ? i : null);
  return {
    data: se(c.data),
    valor: se(c.valor),
    historico: c.historico.filter(cabe),
    debito: se(c.debito),
    credito: se(c.credito),
  };
}

/** Tem pelo menos uma coluna de descrição (histórico, débito ou crédito)? */
export const temDescricao = (c: ColunasP) => c.historico.length > 0 || c.debito != null || c.credito != null;

/** Data, Valor e uma descrição: dá pra ler lançamentos. */
export const colunasProntas = (c: ColunasP) => c.data != null && c.valor != null && temDescricao(c);

/** Colunas pra abrir a tela: as da última importação do cliente neste módulo, senão as do cabeçalho. */
export function colunasIniciaisP(
  planilha: Planilha,
  anterior: MapeamentoPersonalizado | null,
): { colunas: ColunasP; origem: 'anterior' | 'cabecalho' | null } {
  if (anterior) {
    const c = colunasQueCabemP(
      {
        data: anterior.data,
        valor: anterior.valor,
        historico: anterior.historico ?? [],
        debito: anterior.debito ?? null,
        credito: anterior.credito ?? null,
      },
      planilha.colunas,
    );
    if (colunasProntas(c)) return { colunas: c, origem: 'anterior' };
  }
  const s = planilha.sugestao;
  if (s) {
    const c = colunasQueCabemP(
      { data: s.data ?? null, valor: s.valor ?? null, historico: s.historico ?? [], debito: null, credito: null },
      planilha.colunas,
    );
    if (c.data != null || c.valor != null || c.historico.length) return { colunas: c, origem: 'cabecalho' };
  }
  return { colunas: SEM_COLUNAS_P, origem: null };
}

/** Uma linha da planilha lida pelas colunas escolhidas, com a descrição de cada lado. */
export type LinhaP = LinhaLida & { descDebito: string; descCredito: string };

/** Mesma leitura da importação Excel (sem data / sem valor / zero ficam de fora), mais as duas descrições. */
export function lerLinhasP(planilha: Planilha, c: ColunasP): LinhaP[] {
  const base = lerLinhas(planilha, { data: c.data, valor: c.valor, historico: c.historico });
  return base.map((l, i) => {
    const cel = planilha.linhas[i]!.c;
    const texto = (col: number | null) => (col == null ? '' : (cel[col]?.t ?? '').trim());
    return { ...l, descDebito: texto(c.debito), descCredito: texto(c.credito) };
  });
}

export type ResumoP = {
  lancamentos: number;
  inicio: string | null;
  fim: string | null;
  /** descrições diferentes em cada lado (quantas contas haverá pra digitar) */
  descricoesDebito: number;
  descricoesCredito: number;
  fora: { total: number; semData: number; semValor: number; zero: number; saldo: number; tiradas: number };
};

export function resumirP(linhas: LinhaP[], invertidas: ReadonlySet<number>, chave: (s: string) => string): ResumoP {
  const r: ResumoP = {
    lancamentos: 0,
    inicio: null,
    fim: null,
    descricoesDebito: 0,
    descricoesCredito: 0,
    fora: { total: 0, semData: 0, semValor: 0, zero: 0, saldo: 0, tiradas: 0 },
  };
  const deb = new Set<string>();
  const cred = new Set<string>();
  for (const l of linhas) {
    if (incluida(l, invertidas)) {
      r.lancamentos++;
      if (!r.inicio || l.data! < r.inicio) r.inicio = l.data!;
      if (!r.fim || l.data! > r.fim) r.fim = l.data!;
      if (l.descDebito) deb.add(chave(l.descDebito));
      if (l.descCredito) cred.add(chave(l.descCredito));
      continue;
    }
    r.fora.total++;
    if (l.situacao === 'sem_data') r.fora.semData++;
    else if (l.situacao === 'sem_valor') r.fora.semValor++;
    else if (l.situacao === 'valor_zero') r.fora.zero++;
    else if (l.pareceSaldo) r.fora.saldo++;
    else r.fora.tiradas++;
  }
  r.descricoesDebito = deb.size;
  r.descricoesCredito = cred.size;
  return r;
}

/** A escolha que vai pra API — null enquanto falta Data, Valor ou uma coluna de descrição. */
export function mapeamentoFinalP(
  aba: number,
  c: ColunasP,
  linhas: LinhaP[],
  invertidas: ReadonlySet<number>,
): MapeamentoPersonalizado | null {
  if (c.data == null || c.valor == null || !temDescricao(c)) return null;
  return {
    aba,
    data: c.data,
    valor: c.valor,
    historico: [...c.historico].sort((a, b) => a - b),
    ...(c.debito != null && { debito: c.debito }),
    ...(c.credito != null && { credito: c.credito }),
    excluir: linhas.filter((l) => l.situacao === 'entra' && !incluida(l, invertidas)).map((l) => l.n),
  };
}
