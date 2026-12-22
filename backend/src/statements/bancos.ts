/**
 * Coluna Banco da Nova importação Excel (pedido de 2026-12-22): a planilha traz
 * vários bancos e cada um vira um extrato, com a conta contábil dele. A conta
 * informada fica na memória da empresa (`cliente_bancos`, migration 0046) e
 * volta preenchida na próxima planilha.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { badRequest } from '../lib/httpError.js';
import { mapPgrstError } from '../lib/pgrst.js';
import type { ParsedTransaction } from './parserClient.js';

/** Acima disso a coluna escolhida não é a do banco (ex.: a do histórico). */
export const MAX_BANCOS = 20;

export const nomeDoBanco = (nome: string | null | undefined) => (nome ?? '').trim().replace(/\s+/g, ' ').slice(0, 200).trim();

/** Mesmo banco = mesmo nome sem diferença de acento, maiúsculas ou espaços ("Itaú" = "ITAU").
 *  Igual a `chaveDoBanco` da tela (features/import/excel/planilha.ts). '' = linha sem banco. */
export const chaveDoBanco = (nome: string | null | undefined) =>
  nomeDoBanco(nome)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .slice(0, 200)
    .trim();

export type ContaDoBanco = { nome: string; conta: string };
export type BancoDaMemoria = { chave: string; nome: string; conta_contabil: string };
/** Um extrato a criar: os bancos que usam a mesma conta contábil entram juntos. */
export type GrupoDoBanco = { conta: string; nomes: string[]; transactions: ParsedTransaction[] };

/** Separa os lançamentos pela conta do banco de cada um, na ordem em que aparecem na planilha. */
export function separarPorBanco(transactions: ParsedTransaction[], contas: ContaDoBanco[]): GrupoDoBanco[] {
  const contaDe = new Map(contas.map((c) => [chaveDoBanco(c.nome), c.conta]));
  const vistos = new Map<string, string>(); // chave → nome como está na planilha
  for (const t of transactions) {
    const k = chaveDoBanco(t.banco);
    if (!vistos.has(k)) vistos.set(k, nomeDoBanco(t.banco));
  }
  if (vistos.size > MAX_BANCOS) {
    throw badRequest(
      `A coluna marcada como Banco tem ${vistos.size} nomes diferentes (o limite é ${MAX_BANCOS}) — confira se é a coluna certa.`,
    );
  }
  const faltam = [...vistos].filter(([k]) => !contaDe.get(k)).map(([, nome]) => nome || 'linhas sem banco');
  if (faltam.length) throw badRequest(`Informe a conta contábil de: ${faltam.join(', ')}.`);

  const grupos = new Map<string, GrupoDoBanco>();
  for (const t of transactions) {
    const k = chaveDoBanco(t.banco);
    const conta = contaDe.get(k)!;
    const g = grupos.get(conta) ?? { conta, nomes: [], transactions: [] };
    const nome = vistos.get(k)!;
    if (nome && !g.nomes.includes(nome)) g.nomes.push(nome);
    g.transactions.push(t);
    grupos.set(conta, g);
  }
  return [...grupos.values()];
}

/** Como o banco aparece no Histórico e nas mensagens. */
export const rotuloDoGrupo = (g: GrupoDoBanco) => (g.nomes.join(', ') || 'Sem banco').slice(0, 80).trim();

/** As contas de banco já informadas para a empresa. */
export async function lerBancos(supabase: SupabaseClient, clientId: string): Promise<BancoDaMemoria[]> {
  const { data, error } = await supabase
    .from('cliente_bancos')
    .select('chave, nome, conta_contabil')
    .eq('client_id', clientId)
    .order('nome');
  if (error) throw mapPgrstError(error, 'ler as contas dos bancos da empresa');
  return (data ?? []) as BancoDaMemoria[];
}

/** Guarda (ou troca) a conta de cada banco da empresa. Linha sem banco não vira memória. */
export async function guardarBancos(
  supabase: SupabaseClient,
  p: { ownerId: string; clientId: string; bancos: ContaDoBanco[] },
): Promise<void> {
  const linhas = new Map<string, Record<string, unknown>>();
  for (const b of p.bancos) {
    const chave = chaveDoBanco(b.nome);
    if (!chave) continue;
    linhas.set(chave, {
      client_id: p.clientId,
      chave,
      owner_id: p.ownerId,
      nome: nomeDoBanco(b.nome),
      conta_contabil: b.conta,
      atualizado_em: new Date().toISOString(),
    });
  }
  if (!linhas.size) return;
  const { error } = await supabase
    .from('cliente_bancos')
    .upsert([...linhas.values()], { onConflict: 'client_id,chave' });
  if (error) throw mapPgrstError(error, 'guardar as contas dos bancos da empresa');
}
