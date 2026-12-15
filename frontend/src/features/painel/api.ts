import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

/**
 * Painel do mês (backend/src/painel): todas as empresas ativas × meses, com a
 * situação de cada uma, e a chave que os PCs da Conferência Contábil usam pra
 * levar o arquivo do Domínio para a pasta.
 */

/**
 * pendente      = nenhum extrato no mês (pendente de classificação)
 * marcado       = nenhum extrato e o mês foi marcado: sem movimento ou feito em outro sistema
 * classificando = faltam lançamentos a classificar
 * falta_gerar   = classificado 100% / na Importação, falta gerar o arquivo
 * refazer       = mudou depois de gerado
 * gerado        = arquivo gerado, falta um PC levar para a pasta
 * na_pasta      = preenchido 100% e o arquivo está na pasta
 */
export type Situacao = 'pendente' | 'marcado' | 'classificando' | 'falta_gerar' | 'refazer' | 'gerado' | 'na_pasta';

/** Caixinha do Painel (pedido de 2026-12-15): por que o mês não tem extrato no Facility. */
export type MotivoMarcacao = 'sem_movimento' | 'outro_sistema';
export type Marcacao = { motivo: MotivoMarcacao; observacao: string | null; marcado_em: string };

export type Etapa = { situacao: Situacao; texto: string; faltam: number };

export type ExtratoPainel = {
  statement_id: string;
  competencia: string;
  status: string;
  origem_modulo: string;
  banco_conta_contabil: string | null;
  arquivo_nome: string;
  period_start: string | null;
  period_end: string | null;
  ativos: number;
  sem_classificacao: number;
  sem_conta: number;
  gerado_em: string | null;
  arquivo: string | null;
  na_pasta_em: string | null;
  na_pasta_pc: string | null;
  na_pasta_nome: string | null;
  /** por que o sistema não gerou sozinho (o texto da etapa já traz) */
  auto_motivo?: string | null;
  /** o último arquivo saiu sozinho, sem clique */
  automatico?: boolean | null;
  etapa: Etapa;
};

export type MesEmpresa = Etapa & { extratos: ExtratoPainel[]; marcacao: Marcacao | null };

export type EmpresaPainel = {
  client_id: string;
  razao_social: string;
  dominio_code: string;
  meses: Record<string, MesEmpresa>;
};

export type Painel = { meses: string[]; empresas: EmpresaPainel[] };

export function usePainel(de: string, ate: string) {
  return useQuery({
    queryKey: ['painel', de, ate],
    queryFn: () => api<Painel>(`/api/painel?${new URLSearchParams({ de, ate })}`),
    // o PC pode levar o arquivo pra pasta a qualquer momento
    refetchInterval: 60_000,
  });
}

/** Marca o mês da empresa (ou troca o motivo / a observação). */
export function useMarcarMes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (m: { client_id: string; mes: string; motivo: MotivoMarcacao; observacao: string }) =>
      api<{ marcacao: Marcacao }>('/api/painel/marcacao', { method: 'PUT', body: m }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['painel'] }),
  });
}

/** Tira a marcação: o mês volta a ser pendente (se não tiver extrato). */
export function useDesmarcarMes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (m: { client_id: string; mes: string }) =>
      api<void>(`/api/painel/marcacao?${new URLSearchParams(m)}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['painel'] }),
  });
}

export type ChavePasta = { criada_em: string; ultimo_uso_em: string | null; ultimo_pc: string | null };

export function useChavePasta() {
  return useQuery({
    queryKey: ['painel', 'chave'],
    queryFn: () => api<{ chave: ChavePasta | null; admin: boolean }>('/api/painel/chave'),
    refetchInterval: 60_000,
  });
}

export function useGerarChavePasta() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ chave: ChavePasta; valor: string }>('/api/painel/chave', { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['painel', 'chave'] }),
  });
}
