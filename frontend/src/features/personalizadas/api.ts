import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiDownload, saveBlob } from '@/lib/api';
import type { Planilha } from '@/lib/types';
import type {
  LancamentoPersonalizado,
  LancamentoUpdate,
  MapeamentoPersonalizado,
  MemoriaPersonalizada,
  Personalizada,
} from './tipos';

const BASE = '/api/personalizadas';

export type DetalhePersonalizada = { importacao: Personalizada; lancamentos: LancamentoPersonalizado[] };
export type ResultadoImportacao = DetalhePersonalizada & { warnings: string[] };

/** Etapa 1: a aba da planilha como grade, pra escolher as colunas (não grava nada). */
export function useLerPlanilhaPersonalizada() {
  return useMutation({
    mutationFn: (input: { file: File; client_id?: string; aba?: number }) => {
      const fd = new FormData();
      fd.append('file', input.file);
      if (input.client_id) fd.append('client_id', input.client_id);
      if (input.aba != null) fd.append('aba', String(input.aba));
      return api<{ planilha: Planilha; mapeamento_anterior: MapeamentoPersonalizado | null }>(`${BASE}/planilha`, {
        method: 'POST',
        body: fd,
      });
    },
  });
}

/** Etapa 2: importa pelas colunas escolhidas. Sem conta de banco. */
export function useImportarPersonalizada() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      file: File;
      client_id: string;
      lote_numero: number;
      hist_code: string;
      mapeamento: MapeamentoPersonalizado;
    }) => {
      const fd = new FormData();
      fd.append('file', input.file);
      fd.append('client_id', input.client_id);
      fd.append('lote_numero', String(input.lote_numero));
      fd.append('hist_code', input.hist_code);
      fd.append('mapeamento', JSON.stringify(input.mapeamento));
      return api<ResultadoImportacao>(BASE, { method: 'POST', body: fd });
    },
    onSuccess: (r) => {
      qc.setQueryData(['personalizadas', 'uma', r.importacao.id], {
        importacao: r.importacao,
        lancamentos: r.lancamentos,
      });
      qc.invalidateQueries({ queryKey: ['personalizadas', 'lista'] });
    },
  });
}

export function usePersonalizada(id: string) {
  return useQuery({
    queryKey: ['personalizadas', 'uma', id],
    queryFn: () => api<DetalhePersonalizada>(`${BASE}/${id}`),
    enabled: !!id,
  });
}

export function usePersonalizadas(clientId: string | undefined, pagina: number, porPagina: number) {
  const params = new URLSearchParams({ pagina: String(pagina), por_pagina: String(porPagina) });
  if (clientId) params.set('client_id', clientId);
  return useQuery({
    queryKey: ['personalizadas', 'lista', clientId ?? '', pagina, porPagina],
    queryFn: () => api<{ importacoes: Personalizada[]; total: number }>(`${BASE}?${params}`),
    placeholderData: keepPreviousData,
  });
}

export function useSalvarLancamentos(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (updates: LancamentoUpdate[]) =>
      api<DetalhePersonalizada>(`${BASE}/${id}/lancamentos`, { method: 'PATCH', body: { updates } }),
    onSuccess: (data) => {
      qc.setQueryData(['personalizadas', 'uma', id], { importacao: data.importacao, lancamentos: data.lancamentos });
      qc.invalidateQueries({ queryKey: ['personalizadas', 'lista'] });
      // salvar ensina a memória do cliente
      qc.invalidateQueries({ queryKey: ['personalizadas', 'memorias'] });
    },
  });
}

export function useAtualizarPersonalizada(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (campos: { lote_numero?: number; hist_code?: string }) =>
      api<{ importacao: Personalizada }>(`${BASE}/${id}`, { method: 'PATCH', body: campos }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['personalizadas'] }),
  });
}

export type ArquivoDominio = { filename: string; linhas: number };

export function useGerarDominioPersonalizada(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (): Promise<ArquivoDominio> => {
      const { blob, filename, headers } = await apiDownload(`${BASE}/${id}/export`, { method: 'POST' });
      saveBlob(blob, filename);
      return { filename, linhas: Number(headers.get('x-export-linhas') ?? 0) };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['personalizadas'] }),
  });
}

export function useExcluirPersonalizada() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`${BASE}/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['personalizadas', 'lista'] }),
  });
}

export function useMemoriasPersonalizadas(clientId: string | undefined) {
  return useQuery({
    queryKey: ['personalizadas', 'memorias', clientId],
    queryFn: () => api<{ memorias: MemoriaPersonalizada[] }>(`${BASE}/memorias?client_id=${clientId}`),
    select: (d) => d.memorias,
    enabled: !!clientId,
  });
}

export function useExcluirMemoriaPersonalizada() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`${BASE}/memorias/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['personalizadas', 'memorias'] }),
  });
}
