/**
 * Regras dos lançamentos que o sistema classifica sozinho (migration 0040).
 * Os selos e avisos ficam em ./sistema.tsx.
 */
import type { Transaction } from '@/lib/types';

/**
 * Transferência com o outro lado no extrato de outra conta: no arquivo do
 * Domínio entra UMA vez, na entrada (contra o banco do extrato que pagou); a
 * saída não entra. Nas duas pontas a conta contábil é automática.
 */
export function transferenciaDoPar(t: Pick<Transaction, 'regra_sistema' | 'transferencia_par_id' | 'direction'>) {
  if (t.regra_sistema !== 'transferencia' || !t.transferencia_par_id) return null;
  return t.direction === 'entrada' ? ('entrada' as const) : ('saida' as const);
}

/** A classificação é a "TRANSFERÊNCIA ENTRE CONTAS" (o item da lista geral que o sistema usa). */
export function ehTransferencia(nome: string | null | undefined) {
  const n = (nome ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
  return n === 'TRANSFERENCIA ENTRE CONTAS';
}
