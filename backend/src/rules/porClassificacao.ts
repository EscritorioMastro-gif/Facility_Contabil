/**
 * Nova importação Excel com a coluna Classificação: a conta vem da
 * CLASSIFICAÇÃO, não do histórico do extrato (pedido de 2026-12-22 — "Camiseta"
 * já tinha conta no mês 10 e um fornecedor novo de camiseta vinha sem ela).
 *
 * Vale a conta que a classificação teve no último mês da empresa; duas contas
 * nesse mês → a mais usada; empate ou classificação nunca usada → nenhuma, e aí
 * vale a memória pela descrição, como antes. A regra é a mesma do arquivo gerado
 * sozinho (painel/gerarSozinho.ts); aqui o mês conta também os extratos da
 * Importação. De extrato ainda não gerado, só a conta que o escritório pôs à
 * mão ou que veio da memória dele (mês excluído e importado de novo) — senão o
 * sistema aprenderia com o que ele mesmo deduziu.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { contaDaClassificacao, type HistoricoConta } from '../painel/gerarSozinho.js';

export type ContaPelaClassificacao = { conta: string; detalhe: string };

/** Extratos olhados para trás: um ano de empresa com dois bancos, sem estourar o limite de linhas da leitura. */
const EXTRATOS = 24;

type Extrato = { id: string; status: string; period_end: string | null; created_at: string | null; bancos?: Array<{ conta: string }> | null };
type Linha = {
  statement_id: string;
  classificacao_id: string;
  conta_contabil: string;
  origem_preenchimento: string | null;
  transferencia_par_id: string | null;
};

/** classificacao_id → a conta dela (só as que dá para saber). `exceto` = o extrato que está sendo preenchido. */
export async function contasPorClassificacao(
  supabase: SupabaseClient,
  p: { clientId: string; exceto?: string },
): Promise<Map<string, ContaPelaClassificacao>> {
  const { data, error } = await supabase
    .from('statements')
    .select('id, status, period_end, created_at, bancos')
    .eq('client_id', p.clientId)
    .in('status', ['gerado', 'revisao'])
    .order('period_end', { ascending: false })
    .limit(EXTRATOS);
  if (error) throw mapPgrstError(error, 'ler os meses anteriores do cliente');
  const extratos = new Map(((data ?? []) as Extrato[]).filter((s) => s.id !== p.exceto).map((s) => [s.id, s]));
  if (!extratos.size) return new Map();

  const linhas = await lerTodas<Linha>(
    (de, ate) =>
      supabase
        .from('transactions')
        .select('statement_id, classificacao_id, conta_contabil, origem_preenchimento, transferencia_par_id')
        .in('statement_id', [...extratos.keys()])
        .eq('ignorado', false)
        .not('classificacao_id', 'is', null)
        .not('conta_contabil', 'is', null)
        .order('id')
        .range(de, ate),
    'ler as contas das classificações do cliente',
    { passouDoLimite: 'avisar' },
  );

  const porClasse = new Map<string, HistoricoConta[]>();
  for (const l of linhas) {
    const s = extratos.get(l.statement_id);
    // transferência com o outro banco achado: a conta é a do banco, não da classificação
    if (!s || l.transferencia_par_id) continue;
    // entre os bancos da planilha: idem
    if (s.bancos?.some((b) => b.conta === l.conta_contabil)) continue;
    if (s.status !== 'gerado' && !['manual', 'memoria'].includes(l.origem_preenchimento ?? '')) continue;
    const hs = porClasse.get(l.classificacao_id) ?? [];
    // só o mês: os bancos da mesma empresa somam no mesmo mês
    const competencia = String(s.period_end ?? s.created_at ?? '').slice(0, 7);
    hs.push({ classificacao_id: l.classificacao_id, conta_contabil: l.conta_contabil, competencia, gerado_em: '', usos: 1 });
    porClasse.set(l.classificacao_id, hs);
  }

  const contas = new Map<string, ContaPelaClassificacao>();
  for (const [id, hs] of porClasse) {
    const d = contaDaClassificacao(hs);
    if (!('conta' in d)) continue;
    const [ano, mes] = d.competencia.split('-');
    contas.set(id, { conta: d.conta, detalhe: `Conta ${d.conta} que essa classificação usou em ${mes}/${ano}` });
  }
  return contas;
}
