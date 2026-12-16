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
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { emLotes, lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { classify, type Origem, type Rule } from './match.js';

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
};

export type ContaDaMemoria = {
  id: string;
  conta_contabil: string;
  hist_code: string | null;
  hist_complemento: string;
  regra_id: string;
  origem_preenchimento: Origem;
};

const txt = (v: unknown) => String(v ?? '').trim();

/**
 * O que a memória põe em cada lançamento em branco do extrato.
 * `aceitaConferir` = põe também a conta da descrição que já teve mais de uma
 * conta (a mais usada, marcada "conferir"), como na importação.
 */
export function contasDaMemoria(
  rules: Rule[],
  linhas: LinhaParaMemoria[],
  { aceitaConferir = true }: { aceitaConferir?: boolean } = {},
): ContaDaMemoria[] {
  const ativas = linhas.filter((l) => !l.ignorado);
  const achou = new Map<string, { rule: Rule; origem: Origem }>();
  for (const l of ativas) {
    // só o que ninguém mexeu; transferência entre contas é o sistema que resolve
    if (l.origem_preenchimento !== 'vazio' || txt(l.conta_contabil) || l.transferencia_par_id) continue;
    const m = classify(rules, { direction: l.direction, description: l.descricao_raw ?? '' });
    if (!m || !txt(m.rule.conta_contabil)) continue;
    if (m.origem === 'conferir' && !aceitaConferir) continue;
    achou.set(l.id, m);
  }

  // uma classificação, uma conta: as que já estão no extrato + as da memória
  const contasDaClassificacao = new Map<string, Set<string>>();
  for (const l of ativas) {
    if (!l.classificacao_id) continue;
    const conta = achou.has(l.id) ? txt(achou.get(l.id)!.rule.conta_contabil) : txt(l.conta_contabil);
    if (!conta) continue;
    const s = contasDaClassificacao.get(l.classificacao_id) ?? new Set<string>();
    s.add(conta);
    contasDaClassificacao.set(l.classificacao_id, s);
  }

  return ativas.flatMap((l) => {
    const m = achou.get(l.id);
    if (!m) return [];
    if (l.classificacao_id && (contasDaClassificacao.get(l.classificacao_id)?.size ?? 0) > 1) return [];
    return [
      {
        id: l.id,
        conta_contabil: txt(m.rule.conta_contabil),
        hist_code: txt(m.rule.hist_code) || l.hist_code,
        hist_complemento: m.rule.hist_complemento_template ?? l.hist_complemento ?? '',
        regra_id: m.rule.id,
        origem_preenchimento: m.origem,
      },
    ];
  });
}

const COLS_LINHA =
  'id, direction, descricao_raw, conta_contabil, hist_code, hist_complemento, classificacao_id, ignorado, origem_preenchimento, transferencia_par_id';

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
  let alvos: Array<{ id: string; auto_motivo: string | null }>;
  {
    let q = supabase.from('statements').select('id, auto_motivo').eq('client_id', p.clientId).eq('status', 'revisao');
    if (p.extratos) q = q.in('id', p.extratos);
    const { data, error } = await q;
    if (error) throw mapPgrstError(error, 'ler os extratos abertos do cliente');
    alvos = ((data ?? []) as Array<{ id: string; auto_motivo: string | null }>).filter((s) => s.id !== p.exceto);
  }
  if (!alvos.length) return nada;

  const rules = await lerMemorias(supabase, p.clientId);
  if (!rules.length) return nada;

  const feito = { ...nada };
  for (const alvo of alvos) {
    const linhas = await lerTodas<LinhaParaMemoria>(
      (de, ate) => supabase.from('transactions').select(COLS_LINHA).eq('statement_id', alvo.id).order('ordem').range(de, ate),
      'ler os lançamentos',
    );
    // o puxado sozinho pode sair sozinho depois: lá só entra a conta certa da memória
    const contas = contasDaMemoria(rules, linhas, { aceitaConferir: !alvo.auto_motivo });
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
          .update({ ...payload, origem_detalhe: null, updated_at: agora })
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
