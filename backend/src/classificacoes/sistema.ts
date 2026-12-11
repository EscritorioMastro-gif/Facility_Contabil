/**
 * O que o sistema classifica sozinho (migration 0040): aplicação, resgate e
 * rendimento pelos termos fixos do banco, e transferência entre contas da
 * própria empresa quando existe o outro lado no extrato de outra conta. O
 * cliente não troca esses lançamentos; "TRANSFERÊNCIA ENTRE CONTAS" só vale
 * com a contrapartida.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { badRequest } from '../lib/httpError.js';
import { logger } from '../lib/logger.js';
import { emLotes, mapPgrstError } from '../lib/pgrst.js';

export type RegraSistema = 'aplicacao' | 'resgate' | 'rendimento' | 'transferencia';

type Escolha = { id: string; classificacao_id: string | null };
type Resposta = { ok: boolean; mensagem?: string; par?: string };

/**
 * Depois de gravar um extrato do módulo Classificação. Não segura a
 * importação: se falhar, os lançamentos ficam como vieram e o log avisa.
 */
export async function classificarPeloSistema(supabase: SupabaseClient, statementId: string) {
  const { data, error } = await supabase.rpc('classificar_pelo_sistema', { p_statement: statementId });
  if (error) {
    logger.warn({ err: error, statementId }, 'falha ao classificar pelo sistema (segue sem)');
    return null;
  }
  return data as { aplicacoes: number; transferencias: number };
}

/**
 * Antes de gravar o que o cliente escolheu: recusa troca em lançamento do
 * sistema e "transferência entre contas" sem contrapartida (nada é gravado).
 * Devolve as escolhas comuns e os lançamentos marcados como transferência.
 */
export async function separarEscolhasDoCliente(
  admin: SupabaseClient,
  statementId: string,
  updates: Escolha[],
  classifTransferencia: Set<string>,
) {
  const atuais = new Map<string, { regra_sistema: string | null; classificacao_id: string | null }>();
  for (const lote of emLotes(updates.map((u) => u.id))) {
    const { data, error } = await admin
      .from('transactions')
      .select('id, regra_sistema, classificacao_id')
      .eq('statement_id', statementId)
      .in('id', lote);
    if (error) throw mapPgrstError(error, 'conferir os lançamentos');
    for (const t of data ?? []) atuais.set(t.id as string, t as { regra_sistema: string | null; classificacao_id: string | null });
  }

  const doSistema = (u: Escolha) => !!atuais.get(u.id)?.regra_sistema;
  const travados = updates.filter((u) => doSistema(u) && atuais.get(u.id)!.classificacao_id !== u.classificacao_id);
  if (travados.length) {
    throw badRequest(
      travados.length === 1
        ? 'Esse lançamento foi classificado pelo sistema (aplicação, resgate, rendimento ou transferência entre contas) e não pode ser trocado.'
        : `${travados.length} lançamentos foram classificados pelo sistema (aplicação, resgate, rendimento ou transferência entre contas) e não podem ser trocados.`,
      { ids: travados.map((u) => u.id) },
    );
  }

  const livres = updates.filter((u) => !doSistema(u));
  const transferencias = livres.filter((u) => u.classificacao_id && classifTransferencia.has(u.classificacao_id));
  const comuns = livres.filter((u) => !transferencias.includes(u));

  const recusas: { id: string; mensagem: string }[] = [];
  for (const u of transferencias) {
    const r = await escolherTransferencia(admin, u.id, false);
    if (!r.ok) recusas.push({ id: u.id, mensagem: r.mensagem ?? 'Não é transferência entre contas.' });
  }
  if (recusas.length) {
    throw badRequest(
      recusas.length === 1
        ? recusas[0]!.mensagem
        : `${recusas.length} lançamentos marcados como transferência entre contas não têm o outro lado nas contas da empresa já enviadas. O primeiro: ${recusas[0]!.mensagem}`,
      { ids: recusas.map((r) => r.id), recusas },
    );
  }
  return { comuns, transferencias: transferencias.map((u) => u.id) };
}

/** Marca as transferências escolhidas (o lançamento e o outro lado). */
export async function gravarTransferencias(admin: SupabaseClient, ids: string[]) {
  for (const id of ids) {
    const r = await escolherTransferencia(admin, id, true);
    // o outro lado foi pego por outra escolha no meio do caminho
    if (!r.ok) throw badRequest(r.mensagem ?? 'Não é transferência entre contas.', { ids: [id] });
  }
}

async function escolherTransferencia(admin: SupabaseClient, id: string, gravar: boolean): Promise<Resposta> {
  const { data, error } = await admin.rpc('escolher_transferencia', { p_tx: id, p_gravar: gravar });
  if (error) throw mapPgrstError(error, 'conferir a transferência entre contas');
  return data as Resposta;
}
