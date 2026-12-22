import { memo, useRef } from 'react';
import { TextoDestacado } from '@/components/BuscaHistorico';
import type { ModoBusca } from '@/lib/buscaHistorico';
import { formatDate, formatMoney } from '@/lib/format';
import type { ComplementoModo, Transaction } from '@/lib/types';
import { transferenciaDoPar } from '@/features/classificacao/regraSistema';
import { composeComplemento } from './complemento';
import { etiquetaDaConta } from './origemDaConta';
import type { RowDraft } from './useRevisaoDraft';

export const TransactionRow = memo(function TransactionRow({
  txn,
  draft,
  onPatch,
  complementoModo,
  classificacaoNome,
  buscaTermo = '',
  buscaModo = 'comeca',
  iguais = 0,
  onIguais,
  onContaSaiu,
  comBanco = false,
  ladoEntreBancos = null,
  outroBanco = '',
}: {
  txn: Transaction;
  draft: RowDraft;
  onPatch: (patch: Partial<RowDraft>) => void;
  complementoModo: ComplementoModo;
  classificacaoNome?: string | null;
  /** busca pelo histórico (já normalizada): destaca o trecho que bateu */
  buscaTermo?: string;
  buscaModo?: ModoBusca;
  /** quantos lançamentos do extrato têm este histórico idêntico (este incluído) */
  iguais?: number;
  /** filtra a tabela nos idênticos a este histórico (pra aplicar em lote) */
  onIguais?: (descricao: string) => void;
  /** saiu do campo da conta depois de trocar: `antes` = a conta de quando entrou no campo */
  onContaSaiu?: (antes: string) => void;
  /** planilha com mais de um banco: mostra a coluna Banco */
  comBanco?: boolean;
  /** transferência entre os bancos da planilha: a saída não entra no arquivo, sai pela entrada */
  ladoEntreBancos?: 'saida' | 'entrada' | null;
  outroBanco?: string;
}) {
  const contaAoEntrar = useRef('');
  const ign = draft.ignorado;
  const transf = transferenciaDoPar(txn);
  // quem pôs a conta: você / sistema · mês anterior / sistema · padrão / memória / conferir
  const etiqueta = ign ? null : etiquetaDaConta(txn, draft);
  const cents = Math.round(Number(txn.valor) * 100);
  const preview = composeComplemento(
    complementoModo,
    txn.descricao_raw,
    draft.hist_complemento,
    classificacaoNome ?? '',
  );

  return (
    <tr className={ign ? 'bg-slate-50/80 text-slate-400' : ''}>
      <td className="px-2 py-1 text-center">
        <input
          type="checkbox"
          title="Inativar este lançamento (não vai pro arquivo)"
          checked={ign}
          onChange={(e) => onPatch({ ignorado: e.target.checked })}
        />
      </td>
      <td className="whitespace-nowrap px-2 py-1 text-xs">{formatDate(txn.data)}</td>
      {comBanco && (
        <td className="max-w-[8rem] truncate px-2 py-1 text-xs text-slate-600" title={txn.banco ?? ''}>
          {txn.banco || <span className="text-slate-300">—</span>}
        </td>
      )}
      <td className={`min-w-[12rem] px-2 py-1 text-xs ${ign ? 'line-through' : 'text-slate-700'}`}>
        <TextoDestacado texto={txn.descricao_raw} busca={{ termo: buscaTermo, modo: buscaModo }} />
        {iguais > 1 && onIguais && (
          <button
            type="button"
            className="chip chip-slate ml-1.5 whitespace-nowrap align-middle no-underline transition-colors hover:bg-brand-100 hover:text-brand-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
            title="Mostrar só os lançamentos com este histórico idêntico — para pôr conta, histórico e complemento em lote"
            onClick={() => onIguais(txn.descricao_raw ?? '')}
          >
            {iguais} iguais
          </button>
        )}
      </td>
      <td className={`whitespace-nowrap px-2 py-1 text-right text-xs font-medium tabular-nums ${!ign && txn.direction === 'entrada' ? 'text-green-700' : ''}`}>
        {formatMoney(cents)}
      </td>
      <td className="px-2 py-1">
        <span
          className={`chip ${txn.direction === 'entrada' ? 'chip-green' : 'chip-red'} ${ign ? 'opacity-40' : ''}`}
        >
          {txn.direction === 'entrada' ? 'ent' : 'saí'}
        </span>
      </td>
      <td className="max-w-[9rem] truncate px-2 py-1 text-[11px] text-slate-500" title={classificacaoNome ?? ''}>
        {classificacaoNome || <span className="text-slate-300">—</span>}
      </td>
      <td className="px-1 py-1">
        {transf === 'entrada' ? (
          <span
            className="chip chip-sky whitespace-nowrap"
            title="Transferência entre contas da empresa: a contrapartida é a conta do banco do extrato que pagou (automático ao gerar)"
          >
            banco da outra conta
          </span>
        ) : transf === 'saida' ? (
          <span
            className="chip chip-slate whitespace-nowrap"
            title="Transferência entre contas da empresa: o lançamento entra no arquivo do extrato da conta que recebeu — aqui não entra"
          >
            não entra
          </span>
        ) : (
          <input
            className={`input input-mono h-8 w-24 rounded-lg px-2 py-1 text-xs disabled:bg-slate-100 ${
              !ign && !draft.conta_contabil.trim() ? 'border-amber-300 bg-amber-50/40' : ''
            }`}
            aria-label={`Conta contábil — ${txn.descricao_raw}`}
            value={draft.conta_contabil}
            disabled={ign}
            onChange={(e) => onPatch({ conta_contabil: e.target.value })}
            onFocus={() => {
              contaAoEntrar.current = draft.conta_contabil;
            }}
            onBlur={() => {
              if (draft.conta_contabil.trim() !== contaAoEntrar.current.trim()) onContaSaiu?.(contaAoEntrar.current);
            }}
            placeholder="conta"
          />
        )}
      </td>
      <td className="px-1 py-1">
        <input
          className={`input input-mono h-8 w-16 rounded-lg px-2 py-1 text-xs disabled:bg-slate-100 ${
            !ign && !draft.hist_code.trim() ? 'border-amber-300 bg-amber-50/40' : ''
          }`}
          aria-label={`Código de histórico — ${txn.descricao_raw}`}
          value={draft.hist_code}
          disabled={ign}
          inputMode="numeric"
          onChange={(e) => onPatch({ hist_code: e.target.value })}
          placeholder="hist"
        />
      </td>
      <td className="px-1 py-1">
        <input
          className="input h-8 w-full min-w-[13rem] rounded-lg px-2 py-1 text-xs disabled:bg-slate-100"
          aria-label={`Complemento — ${txn.descricao_raw}`}
          value={draft.hist_complemento}
          disabled={ign}
          onChange={(e) => onPatch({ hist_complemento: e.target.value })}
          placeholder={
            complementoModo === 'extrato'
              ? '(usando o histórico do extrato)'
              : 'complemento do histórico'
          }
        />
      </td>
      <td className="px-2 py-1">
        <span
          className="block max-w-[18rem] truncate text-[11px] text-slate-500"
          title={ladoEntreBancos === 'saida' && !ign ? undefined : preview}
        >
          {ladoEntreBancos === 'saida' && !ign ? (
            <span
              className="chip chip-slate"
              title={`Transferência entre os bancos: vai para o arquivo uma vez só, pela entrada no ${outroBanco}`}
            >
              não entra: sai pela entrada no {outroBanco}
            </span>
          ) : (
            preview || <span className="text-slate-300">— vazio —</span>
          )}
        </span>
      </td>
      <td className="whitespace-nowrap px-2 py-1 text-center">
        {etiqueta && (
          <span className={`chip ${etiqueta.chip}`} title={etiqueta.dica}>
            {etiqueta.rotulo}
          </span>
        )}
      </td>
    </tr>
  );
});
