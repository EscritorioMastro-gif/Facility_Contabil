import type { Client } from '@/lib/types';

/** Lado do lançamento: a conta que o operador digita pra cada um. */
export type Lado = 'debito' | 'credito';
export const LADOS: readonly Lado[] = ['debito', 'credito'];
export const NOME_LADO: Record<Lado, string> = { debito: 'débito', credito: 'crédito' };

/** De onde veio a conta: digitada, da memória, ou da memória mas pra conferir. */
export type Origem = 'vazio' | 'manual' | 'memoria' | 'conferir';

/**
 * Função de cada coluna da planilha (índice 0 = coluna A). `debito`/`credito`
 * são as colunas com a DESCRIÇÃO de cada lado — e podem ser também histórico.
 */
export type MapeamentoPersonalizado = {
  aba: number;
  data: number;
  valor: number;
  historico: number[];
  debito?: number;
  credito?: number;
  /** linhas da planilha (1 = primeira) tiradas da importação */
  excluir: number[];
};

/** Só contagem de lançamentos — o módulo não soma valores (pedido de 2026-11-30). */
export type TotaisPersonalizada = { qtd: number; ignorados: number };

export type Personalizada = {
  id: string;
  client_id: string;
  arquivo_nome: string;
  formato: 'xls' | 'xlsx';
  mapeamento: MapeamentoPersonalizado;
  period_start: string | null;
  period_end: string | null;
  lote_numero: number;
  hist_code: string;
  status: 'revisao' | 'gerado';
  totais: TotaisPersonalizada | Record<string, never>;
  gerado_em: string | null;
  created_at: string;
  updated_at: string;
  client?: Pick<Client, 'razao_social' | 'cnpj' | 'dominio_code'>;
};

export type LancamentoPersonalizado = {
  id: string;
  ordem: number;
  /** linha da planilha */
  linha: number | null;
  data: string;
  valor: string; // numeric vem como string do PostgREST
  historico: string;
  /** o texto das colunas "Conta Débito" e "Conta Crédito" da planilha */
  descricao_debito: string | null;
  descricao_credito: string | null;
  conta_debito: string | null;
  conta_credito: string | null;
  origem_debito: Origem;
  origem_credito: Origem;
  hist_code: string | null;
  ignorado: boolean;
};

export type MemoriaPersonalizada = {
  id: string;
  client_id: string;
  lado: Lado;
  descricao: string;
  /** como estava escrito na planilha */
  rotulo: string;
  conta: string;
  conferir: boolean;
  hits: number;
  last_used_at: string;
};

/** O estado de uma linha na Revisão, como a tela manda pra API. */
export type LancamentoUpdate = {
  id: string;
  conta_debito: string | null;
  conta_credito: string | null;
  hist_code: string;
  ignorado: boolean;
  origem_debito: Origem;
  origem_credito: Origem;
};
