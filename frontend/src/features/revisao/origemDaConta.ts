/**
 * Quem pôs a conta da linha — pedido de 2026-12-12: "quando o Facility
 * preencher a conta automático pelo plano de contas, eu quero que ele me
 * demonstre quando fui eu que coloquei a conta ou quando foi preenchido pelo
 * sistema".
 *
 *   você                    o escritório digitou (ou trocou a conta que o sistema pôs)
 *   sistema · mês anterior  a conta que a classificação teve no último mês gerado
 *   sistema · padrão        a conta que as outras empresas usam (plano de contas)
 *   sistema · entre bancos  o outro lado da transferência, na mesma planilha (coluna Banco)
 *   memória / conferir      Importação: a conta que essa descrição já teve
 *
 * Olha o que está na tela: trocou a conta e ainda não salvou → já é "você".
 */
import type { Transaction } from '@/lib/types';
import type { RowDraft } from './useRevisaoDraft';

export type TipoOrigem = 'voce' | 'mes_anterior' | 'padrao' | 'transferencia' | 'memoria' | 'conferir';

export type EtiquetaConta = { tipo: TipoOrigem; rotulo: string; dica: string; chip: string };

const VOCE: EtiquetaConta = { tipo: 'voce', rotulo: 'você', dica: 'Você colocou essa conta', chip: 'chip-slate' };

export function etiquetaDaConta(
  txn: Pick<Transaction, 'conta_contabil' | 'origem_preenchimento' | 'origem_detalhe'>,
  draft: Pick<RowDraft, 'conta_contabil'>,
): EtiquetaConta | null {
  const conta = draft.conta_contabil.trim();
  if (!conta) return null;
  if (conta !== String(txn.conta_contabil ?? '').trim()) return { ...VOCE, dica: 'Você colocou essa conta (ainda não salva)' };
  switch (txn.origem_preenchimento) {
    case 'manual':
      return VOCE;
    case 'historico':
      return {
        tipo: 'mes_anterior',
        rotulo: 'sistema · mês anterior',
        dica: txn.origem_detalhe || 'O sistema pôs a conta que essa classificação teve no último mês gerado',
        chip: 'chip-sky',
      };
    case 'padrao':
      return {
        tipo: 'padrao',
        rotulo: 'sistema · padrão',
        dica: txn.origem_detalhe || 'O sistema pôs a conta que as outras empresas usam para essa classificação',
        chip: 'chip-brand',
      };
    case 'transferencia':
      return {
        tipo: 'transferencia',
        rotulo: 'sistema · entre bancos',
        dica: txn.origem_detalhe || 'O sistema achou o outro lado da transferência no outro banco e pôs a conta dele',
        chip: 'chip-sky',
      };
    case 'memoria':
      return {
        tipo: 'memoria',
        rotulo: 'memória',
        dica: 'Preenchido pela memória (você já classificou essa descrição antes)',
        chip: 'chip-green',
      };
    case 'conferir':
      return {
        tipo: 'conferir',
        rotulo: 'conferir',
        dica: 'Essa descrição já foi classificada com contas diferentes — confira',
        chip: 'chip-amber',
      };
    default:
      return null;
  }
}

/** Ao salvar: a conta que o sistema pôs só vira "você" se a CONTA mudou (mexer no histórico não muda quem pôs a conta). */
export function origemAoSalvar(
  origem: Transaction['origem_preenchimento'],
  mudouConta: boolean,
  mudouHistorico: boolean,
): Transaction['origem_preenchimento'] {
  if (origem === 'historico' || origem === 'padrao' || origem === 'transferencia') return mudouConta ? 'manual' : origem;
  return mudouConta || mudouHistorico ? 'manual' : origem;
}
