import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiDownload, saveBlob } from '@/lib/api';
import { anexarRespostas, type RespostasTravas } from './travas';
import type {
  ComplementoModo,
  ExcelMapeamento,
  OrigemModulo,
  Planilha,
  Statement,
  StatementStatus,
  Transaction,
} from '@/lib/types';

export type StatementDetail = { statement: Statement; transactions: Transaction[] };
export type ImportResult = StatementDetail & { warnings: string[] };

/** Cabeçalho de uma importação nova — o mesmo pro extrato e pra planilha Excel. */
export type CabecalhoInput = {
  client_id: string;
  banco_conta_contabil: string;
  hist_code_entrada?: string;
  hist_code_saida?: string;
  lote_numero?: number;
  saldo_inicial?: string;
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
  respostas?: RespostasTravas;
};

function formCabecalho(input: CabecalhoInput & { file: File }): FormData {
  const fd = new FormData();
  fd.append('file', input.file);
  fd.append('client_id', input.client_id);
  fd.append('banco_conta_contabil', input.banco_conta_contabil);
  if (input.hist_code_entrada) fd.append('hist_code_entrada', input.hist_code_entrada);
  if (input.hist_code_saida) fd.append('hist_code_saida', input.hist_code_saida);
  if (input.lote_numero != null) fd.append('lote_numero', String(input.lote_numero));
  if (input.saldo_inicial != null) fd.append('saldo_inicial', input.saldo_inicial);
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
      anexarRespostas(fd, input.respostas);
      return api<ImportResult>('/api/statements/excel', { method: 'POST', body: fd });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['statements'] }),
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
  /** planilha despesa × fornecedor: conta debitada (só vai quando a importação é desse tipo) */
  conta_despesa?: string | null;
  hist_code: string;
  hist_complemento: string;
  ignorado: boolean;
  origem_preenchimento: 'vazio' | 'manual' | 'regra' | 'memoria' | 'conferir';
};

export function useSaveTransactions(statementId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (updates: TransactionUpdate[]) =>
      api<StatementDetail>(`/api/statements/${statementId}/transactions`, {
        method: 'PATCH',
        body: { updates },
      }),
    onSuccess: (data) => {
      qc.setQueryData(['statements', 'one', statementId], data);
      qc.invalidateQueries({ queryKey: ['statements'] });
      // salvar ensina a memória das despesas do cliente (planilha despesa × fornecedor):
      // a prévia da próxima importação Excel lê de lá
      qc.invalidateQueries({ queryKey: ['clients'] });
    },
  });
}

/** O que gerar o arquivo fez com o saldo do cadastro do cliente (migration 0029). */
export type SaldoDoCliente = {
  /** atualizado = o saldo final deste extrato virou o saldo do cadastro;
   *  mantido = o cadastro já tem o saldo de um extrato mais novo; erro = não gravou */
  situacao: 'atualizado' | 'mantido' | 'erro';
  /** saldo do cadastro depois de gerar (reais) */
  valor: number | null;
  /** fim do período do extrato que define o saldo do cadastro */
  ate: string | null;
};

export type DominioExport = {
  filename: string;
  linhas: number;
  sha256: string;
  saldo: SaldoDoCliente | null;
};

function lerSaldoDoCliente(headers: Headers): SaldoDoCliente | null {
  const situacao = headers.get('x-saldo-cliente');
  if (situacao !== 'atualizado' && situacao !== 'mantido' && situacao !== 'erro') return null;
  const valor = headers.get('x-saldo-valor');
  return { situacao, valor: valor === null ? null : Number(valor), ate: headers.get('x-saldo-ate') };
}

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
        saldo: lerSaldoDoCliente(headers),
      };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['statements'] });
      // o saldo do cadastro pode ter andado: a próxima importação parte dele
      qc.invalidateQueries({ queryKey: ['clients'] });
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
      saldo_inicial?: string;
      complemento_modo?: ComplementoModo;
      status?: Extract<StatementStatus, 'classificacao' | 'revisao' | 'gerado'>;
    }) =>
      api<{ statement: Statement }>(`/api/statements/${statementId}`, {
        method: 'PATCH',
        body: fields,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['statements'] });
    },
  });
}
