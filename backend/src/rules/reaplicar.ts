/**
 * Memória nos meses que já estão abertos (pedido de 2026-12-16): "da HBM, a
 * gente colocou as contas do mês 10. Quando foi fazer o mês 11, ele não levou
 * essas contas para o mês 11."
 *
 * A memória (descrição igual → mesma conta) entra no lançamento quando o
 * extrato é importado. O mês que entrou ANTES de o anterior ter as contas (os
 * dois enviados juntos pelo Classificações, ou importados em seguida) ficava
 * sem elas. Agora a memória é reaplicada:
 *   - ao salvar as contas de um mês: nos outros extratos da empresa que estão
 *     na Importação;
 *   - ao puxar um extrato do Classificações para a Importação: nele.
 *
 * Só preenche o lançamento que ninguém mexeu (origem 'vazio', sem conta): a
 * conta que o escritório pôs, ou que o sistema já pôs, nunca é trocada. Uma
 * classificação vai para uma conta só: se a memória daria contas diferentes
 * para lançamentos da mesma classificação, eles ficam em branco para o
 * escritório escolher.
 *
 * Planilha Excel com a coluna Classificação: a conta da classificação vem antes
 * da memória pela descrição (porClassificacao.ts, pedido de 2026-12-22).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { emLotes, lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { ehNomeDeTransferencia } from '../statements/entreBancos.js';
import { classify, type Origem, type Rule } from './match.js';
import { contasPorClassificacao, type ContaPelaClassificacao } from './porClassificacao.js';

const COLS_REGRA =
  'id, direction, match_type, pattern, conta_contabil, hist_code, hist_complemento_template, prioridade, hits, last_used_at';

/** As memórias (e regras) ativas do cliente. */
export function lerMemorias(supabase: SupabaseClient, clientId: string): Promise<Rule[]> {
  return lerTodas<Rule>(
    (de, ate) =>
      supabase.from('mapping_rules').select(COLS_REGRA).eq('client_id', clientId).eq('ativo', true).order('id').range(de, ate),
    'ler as memórias do cliente',
    { passouDoLimite: 'avisar' },
  );
}

export type LinhaParaMemoria = {
  id: string;
  direction: 'entrada' | 'saida';
  descricao_raw: string | null;
  conta_contabil: string | null;
  hist_code: string | null;
  hist_complemento: string | null;
  classificacao_id: string | null;
  ignorado: boolean;
  origem_preenchimento: string | null;
  transferencia_par_id?: string | null;
  classificacao?: { nome: string } | { nome: string }[] | null;
};

export type ContaDaMemoria = {
  id: string;
  conta_contabil: string;
  hist_code: string | null;
  hist_complemento: string;
  regra_id: string | null;
  origem_preenchimento: Origem | 'historico';
  origem_detalhe: string | null;
};

/** Transferência: cada uma pode ir para uma conta — não segue "uma classificação, uma conta" (2026-12-22). */
const deTransferencia = (l: LinhaParaMemoria) =>
  ehNomeDeTransferencia((Array.isArray(l.classificacao) ? l.classificacao[0] : l.classificacao)?.nome);

const txt = (v: unknown) => String(v ?? '').trim();

/**
 * O que a memória põe em cada lançamento em branco do extrato.
 * `aceitaConferir` = põe também a conta da descrição que já teve mais de uma
 * conta (a mais usada, marcada "conferir"), como na importação.
 */
export function contasDaMemoria(
  rules: Rule[],
  linhas: LinhaParaMemoria[],
  {
    aceitaConferir = true,
    porClassificacao,
  }: { aceitaConferir?: boolean; porClassificacao?: Map<string, ContaPelaClassificacao> } = {},
): ContaDaMemoria[] {
  const ativas = linhas.filter((l) => !l.ignorado);
  const achou = new Map<string, Omit<ContaDaMemoria, 'id'>>();
  for (const l of ativas) {
    // só o que ninguém mexeu; transferência entre contas é o sistema que resolve
    if (l.origem_preenchimento !== 'vazio' || txt(l.conta_contabil) || l.transferencia_par_id) continue;
    const m = classify(rules, { direction: l.direction, description: l.descricao_raw ?? '' });
    const pelaDescricao = deTransferencia(l) && !!txt(m?.rule.conta_contabil);
    const daClasse = l.classificacao_id && !pelaDescricao ? porClassificacao?.get(l.classificacao_id) : undefined;
    if (daClasse) {
      // o histórico e o complemento da memória só valem se forem dessa mesma conta
      const mesma = m && txt(m.rule.conta_contabil) === daClasse.conta ? m.rule : null;
      achou.set(l.id, {
        conta_contabil: daClasse.conta,
        hist_code: txt(mesma?.hist_code) || l.hist_code,
        hist_complemento: mesma?.hist_complemento_template ?? l.hist_complemento ?? '',
        regra_id: mesma?.id ?? null,
        origem_preenchimento: 'historico',
        origem_detalhe: daClasse.detalhe,
      });
      continue;
    }
    if (!m || !txt(m.rule.conta_contabil)) continue;
    if (m.origem === 'conferir' && !aceitaConferir) continue;
    achou.set(l.id, {
      conta_contabil: txt(m.rule.conta_contabil),
      hist_code: txt(m.rule.hist_code) || l.hist_code,
      hist_complemento: m.rule.hist_complemento_template ?? l.hist_complemento ?? '',
      regra_id: m.rule.id,
      origem_preenchimento: m.origem,
      origem_detalhe: null,
    });
  }

  // uma classificação, uma conta: as que já estão no extrato + as da memória
  const contasDaClassificacao = new Map<string, Set<string>>();
  for (const l of ativas) {
    if (!l.classificacao_id || deTransferencia(l)) continue;
    const conta = achou.has(l.id) ? achou.get(l.id)!.conta_contabil : txt(l.conta_contabil);
    if (!conta) continue;
    const s = contasDaClassificacao.get(l.classificacao_id) ?? new Set<string>();
    s.add(conta);
    contasDaClassificacao.set(l.classificacao_id, s);
  }

  return ativas.flatMap((l) => {
    const m = achou.get(l.id);
    if (!m) return [];
    if (l.classificacao_id && (contasDaClassificacao.get(l.classificacao_id)?.size ?? 0) > 1) return [];
    return [{ id: l.id, ...m }];
  });
}

const COLS_LINHA =
  'id, direction, descricao_raw, conta_contabil, hist_code, hist_complemento, classificacao_id, ignorado, origem_preenchimento, transferencia_par_id, classificacao:classificacoes(nome)';

export type MemoriaReaplicada = { extratos: number; lancamentos: number };

/**
 * Reaplica a memória do cliente nos extratos da Importação.
 * - `extratos`: só nesses (o puxado do Classificações);
 * - senão, em todos os da empresa com status 'revisao', menos `exceto` (o
 *   mês que acabou de ser salvo).
 * Grava só onde o lançamento continua em branco na hora de gravar.
 */
export async function reaplicarMemoria(
  supabase: SupabaseClient,
  p: { clientId: string; extratos?: string[]; exceto?: string },
): Promise<MemoriaReaplicada> {
  const nada = { extratos: 0, lancamentos: 0 };
  type Alvo = { id: string; auto_motivo: string | null; excel_mapeamento?: { classificacao?: number | null } | null };
  let alvos: Alvo[];
  {
    let q = supabase.from('statements').select('id, auto_motivo, excel_mapeamento').eq('client_id', p.clientId).eq('status', 'revisao');
    if (p.extratos) q = q.in('id', p.extratos);
    const { data, error } = await q;
    if (error) throw mapPgrstError(error, 'ler os extratos abertos do cliente');
    alvos = ((data ?? []) as Alvo[]).filter((s) => s.id !== p.exceto);
  }
  if (!alvos.length) return nada;

  const rules = await lerMemorias(supabase, p.clientId);
  const comClassificacao = (a: Alvo) => a.excel_mapeamento?.classificacao != null;
  if (!rules.length && !alvos.some(comClassificacao)) return nada;

  const feito = { ...nada };
  for (const alvo of alvos) {
    const linhas = await lerTodas<LinhaParaMemoria>(
      (de, ate) => supabase.from('transactions').select(COLS_LINHA).eq('statement_id', alvo.id).order('ordem').range(de, ate),
      'ler os lançamentos',
    );
    // o puxado sozinho pode sair sozinho depois: lá só entra a conta certa da memória
    const porClassificacao = comClassificacao(alvo)
      ? await contasPorClassificacao(supabase, { clientId: p.clientId, exceto: alvo.id })
      : undefined;
    const contas = contasDaMemoria(rules, linhas, { aceitaConferir: !alvo.auto_motivo, porClassificacao });
    if (!contas.length) continue;

    // os lançamentos com a mesma conta/histórico vão num pedido só
    const grupos = new Map<string, { payload: Omit<ContaDaMemoria, 'id'>; ids: string[] }>();
    for (const { id, ...payload } of contas) {
      const chave = JSON.stringify(payload);
      const g = grupos.get(chave) ?? { payload, ids: [] };
      g.ids.push(id);
      grupos.set(chave, g);
    }
    let n = 0;
    const agora = new Date().toISOString();
    for (const { payload, ids } of grupos.values()) {
      for (const lote of emLotes(ids, 150)) {
        const { data, error } = await supabase
          .from('transactions')
          .update({ ...payload, updated_at: agora })
          .eq('statement_id', alvo.id)
          .eq('origem_preenchimento', 'vazio') // alguém pôs a conta nesse meio-tempo → fica a dele
          .in('id', lote)
          .select('id');
        if (error) throw mapPgrstError(error, 'pôr a conta da memória nos lançamentos');
        n += (data ?? []).length;
      }
    }
    if (n) {
      feito.extratos += 1;
      feito.lancamentos += n;
    }
  }
  return feito;
}
