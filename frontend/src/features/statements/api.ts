import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiDownload, saveBlob } from '@/lib/api';
import { anexarRespostas, type RespostasTravas } from './travas';
import type {
  BancoDaMemoria,
  ComplementoModo,
  ExcelMapeamento,
  OrigemModulo,
  Planilha,
  Statement,
  StatementStatus,
  Transaction,
} from '@/lib/types';

export type StatementDetail = { statement: Statement; transactions: Transaction[] };

/** A memória levada aos meses abertos da empresa (ao salvar as contas / ao puxar do Classificações). */
export type MemoriaReaplicada = { extratos: number; lancamentos: number };

/** "68 lançamentos de 1 outro mês aberto receberam a conta pela memória" — vazio se nada. */
export function textoMemoriaReaplicada(m: MemoriaReaplicada | undefined, outrosMeses: boolean): string {
  if (!m?.lancamentos) return '';
  const lanc = `${m.lancamentos} ${m.lancamentos === 1 ? 'lançamento' : 'lançamentos'}`;
  if (!outrosMeses) return `${lanc} já ${m.lancamentos === 1 ? 'veio' : 'vieram'} com a conta pela memória da empresa.`;
  const meses = m.extratos === 1 ? '1 outro mês aberto' : `${m.extratos} outros meses abertos`;
  return `A memória também pôs a conta em ${lanc} de ${meses} desta empresa na Importação.`;
}
export type ImportResult = StatementDetail & {
  warnings: string[];
  /** planilha com a coluna Banco: um extrato por conta de banco (o 1º é o `statement`) */
  extratos?: StatementDetail[];
};

/** Cabeçalho de uma importação nova — o mesmo pro extrato e pra planilha Excel. */
export type CabecalhoInput = {
  client_id: string;
  banco_conta_contabil: string;
  hist_code_entrada?: string;
  hist_code_saida?: string;
  lote_numero?: number;
};

export type CreateStatementInput = CabecalhoInput & {
  pdf_password?: string;
  file: File;
  /** respostas às travas de entrada, no reenvio (travas.ts) */
  respostas?: RespostasTravas;
};

export type CreateStatementExcelInput = CabecalhoInput & {
  file: File;
  mapeamento: ExcelMapeamento;
  /** com a coluna Banco: a conta contábil de cada banco da planilha */
  contas_banco?: Array<{ nome: string; conta: string }>;
  respostas?: RespostasTravas;
};

function formCabecalho(input: CabecalhoInput & { file: File }): FormData {
  const fd = new FormData();
  fd.append('file', input.file);
  fd.append('client_id', input.client_id);
  if (input.banco_conta_contabil.trim()) fd.append('banco_conta_contabil', input.banco_conta_contabil);
  if (input.hist_code_entrada) fd.append('hist_code_entrada', input.hist_code_entrada);
  if (input.hist_code_saida) fd.append('hist_code_saida', input.hist_code_saida);
  if (input.lote_numero != null) fd.append('lote_numero', String(input.lote_numero));
  return fd;
}

export function useStatements(
  filter: { client_id?: string; status?: string; origem_modulo?: OrigemModulo } = {},
  opts: { enabled?: boolean } = {},
) {
  const params = new URLSearchParams();
  if (filter.client_id) params.set('client_id', filter.client_id);
  if (filter.status) params.set('status', filter.status);
  if (filter.origem_modulo) params.set('origem_modulo', filter.origem_modulo);
  const qs = params.toString();
  return useQuery({
    queryKey: ['statements', filter],
    queryFn: () => api<{ statements: Statement[] }>(`/api/statements${qs ? `?${qs}` : ''}`),
    select: (d) => d.statements,
    enabled: opts.enabled ?? true,
  });
}

export type FiltroHistorico = {
  client_id?: string;
  status?: string;
  /** tira esse status da lista (Histórico da Importação sem os que ainda estão no Classificação) */
  exceto_status?: string;
  origem_modulo?: OrigemModulo;
};

/** Histórico página a página — todos os extratos ficam acessíveis, sem teto. */
export function useStatementsPaginados(filter: FiltroHistorico, pagina: number, porPagina: number) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v);
  params.set('pagina', String(pagina));
  params.set('por_pagina', String(porPagina));
  return useQuery({
    queryKey: ['statements', 'pagina', filter, pagina, porPagina],
    queryFn: () => api<{ statements: Statement[]; total: number }>(`/api/statements?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useStatement(id: string | undefined) {
  return useQuery({
    queryKey: ['statements', 'one', id],
    queryFn: () => api<StatementDetail>(`/api/statements/${id}`),
    enabled: !!id,
  });
}

export function useCreateStatement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateStatementInput) => {
      const fd = formCabecalho(input);
      if (input.pdf_password) fd.append('pdf_password', input.pdf_password);
      anexarRespostas(fd, input.respostas);
      return api<ImportResult>('/api/statements', { method: 'POST', body: fd });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['statements'] }),
  });
}

export type LerPlanilhaResult = {
  planilha: Planilha;
  /** colunas da última importação Excel do cliente (null se nunca teve) */
  mapeamento_anterior: ExcelMapeamento | null;
  /** contas dos bancos já informadas para o cliente */
  bancos?: BancoDaMemoria[];
};

/** Nova importação Excel, etapa 1: lê a aba pra escolher as colunas (não grava nada). */
export function useLerPlanilha() {
  return useMutation({
    mutationFn: (input: { file: File; client_id?: string; aba?: number }) => {
      const fd = new FormData();
      fd.append('file', input.file);
      if (input.client_id) fd.append('client_id', input.client_id);
      if (input.aba != null) fd.append('aba', String(input.aba));
      return api<LerPlanilhaResult>('/api/statements/excel/planilha', { method: 'POST', body: fd });
    },
  });
}

/** Nova importação Excel, etapa 2: importa pelas colunas escolhidas (segue pra Revisão). */
export function useCreateStatementExcel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateStatementExcelInput) => {
      const fd = formCabecalho(input);
      fd.append('mapeamento', JSON.stringify(input.mapeamento));
      if (input.contas_banco) fd.append('contas_banco', JSON.stringify(input.contas_banco));
      anexarRespostas(fd, input.respostas);
      return api<ImportResult>('/api/statements/excel', { method: 'POST', body: fd });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['statements'] });
      // coluna Classificação: nomes novos entram na lista do cliente
      qc.invalidateQueries({ queryKey: ['classificacoes'] });
    },
  });
}

export function useDeleteStatement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api/statements/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['statements'] }),
  });
}

export function useDeleteStatements() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await api(`/api/statements/${id}`, { method: 'DELETE' });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['statements'] }),
  });
}

export function useReimportStatement(statementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { file: File; pdf_password?: string; respostas?: RespostasTravas }) => {
      const fd = new FormData();
      fd.append('file', input.file);
      if (input.pdf_password) fd.append('pdf_password', input.pdf_password);
      anexarRespostas(fd, input.respostas);
      return api<ImportResult>(`/api/statements/${statementId}/reimport`, {
        method: 'POST',
        body: fd,
      });
    },
    onSuccess: (data) => {
      qc.setQueryData(['statements', 'one', statementId], {
        statement: data.statement,
        transactions: data.transactions,
      });
      qc.invalidateQueries({ queryKey: ['statements'] });
    },
  });
}

export type TransactionUpdate = {
  id: string;
  conta_contabil: string | null;
  hist_code: string;
  hist_complemento: string;
  ignorado: boolean;
  origem_preenchimento: Transaction['origem_preenchimento'];
};

export function useSaveTransactions(statementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (updates: TransactionUpdate[]) =>
      api<StatementDetail & { memoria?: MemoriaReaplicada }>(`/api/statements/${statementId}/transactions`, {
        method: 'PATCH',
        body: { updates },
      }),
    onSuccess: (data) => {
      qc.setQueryData(['statements', 'one', statementId], data);
      qc.invalidateQueries({ queryKey: ['statements'] });
    },
  });
}

export type DominioExport = {
  filename: string;
  linhas: number;
  sha256: string;
};

export function useGenerateDominio(statementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<DominioExport> => {
      const { blob, filename, headers } = await apiDownload(
        `/api/statements/${statementId}/export`,
        { method: 'POST' },
      );
      saveBlob(blob, filename);
      return {
        filename,
        linhas: Number(headers.get('x-export-linhas') ?? 0),
        sha256: headers.get('x-export-sha256') ?? '',
      };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['statements'] });
    },
  });
}

export function useUpdateStatementHeader(statementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fields: {
      banco_conta_contabil?: string;
      hist_code_entrada?: string;
      hist_code_saida?: string;
      lote_numero?: number;
      complemento_modo?: ComplementoModo;
      status?: Extract<StatementStatus, 'classificacao' | 'revisao' | 'gerado'>;
    }) =>
      api<{ statement: Statement; memoria?: MemoriaReaplicada }>(`/api/statements/${statementId}`, {
        method: 'PATCH',
        body: fields,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['statements'] });
    },
  });
}
