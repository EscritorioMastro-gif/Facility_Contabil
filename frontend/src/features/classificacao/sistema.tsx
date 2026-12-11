/**
 * Lançamentos que o sistema classifica sozinho (migration 0040): aplicação,
 * resgate e rendimento pelos termos do banco, e transferência entre contas da
 * empresa quando o outro lado está no extrato de outra conta. O cliente não
 * troca; "TRANSFERÊNCIA ENTRE CONTAS" só vale com o outro lado.
 */
import { IconCadeado } from '@/components/icons';
import type { RegraSistema, Statement, Transaction } from '@/lib/types';

const NOME_REGRA: Record<RegraSistema, string> = {
  aplicacao: 'aplicação',
  resgate: 'resgate',
  rendimento: 'rendimento',
  transferencia: 'transferência',
};

const POR_QUE: Record<RegraSistema, string> = {
  aplicacao: 'Aplicação financeira: o banco descreve assim o dinheiro que foi para a aplicação.',
  resgate: 'Resgate de aplicação: é o seu dinheiro voltando da aplicação — não é receita.',
  rendimento: 'Rendimento líquido da aplicação, pela descrição do banco.',
  transferencia:
    'Transferência entre contas da própria empresa: o outro lado (mesmo valor, no mesmo dia ou até 2 dias úteis) está no extrato de outra conta da empresa.',
};

/** Selo da linha: classificado pelo sistema (e, se for o caso, o que era antes). */
export function SeloSistema({ txn, nomeAntes }: { txn: Transaction; nomeAntes?: string | null }) {
  const regra = txn.regra_sistema;
  if (!regra) return null;
  const antes = nomeAntes ? ` Antes estava como “${nomeAntes}”.` : '';
  if (txn.sistema_alterou_em) {
    return (
      <span
        className="chip chip-amber inline-flex items-center gap-1 whitespace-nowrap"
        title={`Alterado pelo sistema depois da sua aprovação. ${POR_QUE[regra]}${antes} Não pode ser trocado.`}
      >
        <IconCadeado className="h-3 w-3" />
        alterado pelo sistema
      </span>
    );
  }
  return (
    <span
      className="chip chip-sky inline-flex items-center gap-1 whitespace-nowrap"
      title={`Classificado pelo sistema. ${POR_QUE[regra]}${antes} Não pode ser trocado.`}
    >
      <IconCadeado className="h-3 w-3" />
      sistema · {NOME_REGRA[regra]}
    </span>
  );
}

/** Aviso pro escritório: o sistema marcou transferência depois de o extrato ser puxado/gerado. */
export function AvisoSistemaAlterou({ st, ehCliente }: { st: Statement; ehCliente: boolean }) {
  if (ehCliente || !st.sistema_alterou_em) return null;
  return (
    <p className="alert alert-warn" role="alert">
      <b>O sistema marcou transferência entre contas neste extrato depois que ele saiu da classificação</b> (chegou o
      extrato de outra conta da empresa com o outro lado).{' '}
      {st.status === 'gerado'
        ? 'O arquivo do Domínio já gerado não tem essa mudança: gere de novo e refaça o lote no Domínio.'
        : 'Confira antes de gerar o arquivo do Domínio.'}{' '}
      A transferência entra uma vez só, no extrato da conta que recebeu.
    </p>
  );
}
