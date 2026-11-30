import { memo } from 'react';
import { formatDate, formatMoney } from '@/lib/format';
import type { ComplementoModo, ContaDespesa, Transaction } from '@/lib/types';
import { composeComplemento } from './complemento';
import type { RowDraft } from './useRevisaoDraft';

export const TransactionRow = memo(function TransactionRow({
  txn,
  draft,
  onPatch,
  complementoModo,
  classificacaoNome,
  contasDespesa,
  onDespesa,
}: {
  txn: Transaction;
  draft: RowDraft;
  onPatch: (patch: Partial<RowDraft>) => void;
  complementoModo: ComplementoModo;
  classificacaoNome?: string | null;
  /** planilha despesa × fornecedor: as contas de despesa do cadastro (coluna Despesa no lugar da Classificação) */
  contasDespesa?: ContaDespesa[] | null;
  /** escolheu a despesa desta linha (a tela repete nas outras com o mesmo texto da planilha) */
  onDespesa?: (conta: string) => void;
}) {
  const ign = draft.ignorado;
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
      <td className={`min-w-[12rem] px-2 py-1 text-xs ${ign ? 'line-through' : 'text-slate-700'}`}>
        {txn.descricao_raw}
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
      {contasDespesa ? (
        <td className="px-1 py-1">
          <select
            className={`input h-8 w-44 rounded-lg px-2 py-1 text-xs disabled:bg-slate-100 ${
              !ign && !draft.conta_despesa ? 'border-amber-300 bg-amber-50/40' : 'font-mono'
            }`}
            aria-label={`Despesa (débito) — ${txn.descricao_raw}`}
            value={draft.conta_despesa}
            disabled={ign}
            onChange={(e) => (onDespesa ? onDespesa(e.target.value) : onPatch({ conta_despesa: e.target.value }))}
          >
            <option value="">escolha a despesa…</option>
            {contasDespesa.map((c) => (
              <option key={c.conta} value={c.conta}>
                {c.conta} — {c.nome}
              </option>
            ))}
            {draft.conta_despesa && !contasDespesa.some((c) => c.conta === draft.conta_despesa) && (
              <option value={draft.conta_despesa}>{draft.conta_despesa} (fora do cadastro)</option>
            )}
          </select>
          {txn.planilha_despesa && (
            <span className="mt-0.5 block max-w-[11rem] truncate text-[10px] text-slate-400" title={txn.planilha_despesa}>
              planilha: {txn.planilha_despesa}
            </span>
          )}
        </td>
      ) : (
        <td className="max-w-[9rem] truncate px-2 py-1 text-[11px] text-slate-500" title={classificacaoNome ?? ''}>
          {classificacaoNome || <span className="text-slate-300">—</span>}
        </td>
      )}
      <td className="px-1 py-1">
        <input
          className={`input input-mono h-8 w-24 rounded-lg px-2 py-1 text-xs disabled:bg-slate-100 ${
            !ign && !draft.conta_contabil.trim() ? 'border-amber-300 bg-amber-50/40' : ''
          }`}
          aria-label={`Conta contábil — ${txn.descricao_raw}`}
          value={draft.conta_contabil}
          disabled={ign}
          onChange={(e) => onPatch({ conta_contabil: e.target.value })}
          placeholder="conta"
        />
        {contasDespesa && txn.planilha_fornecedor && (
          <span className="mt-0.5 block max-w-[6rem] truncate text-[10px] text-slate-400" title={txn.planilha_fornecedor}>
            {txn.planilha_fornecedor}
          </span>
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
          title={preview}
        >
          {preview || <span className="text-slate-300">— vazio —</span>}
        </span>
      </td>
      <td className="whitespace-nowrap px-2 py-1 text-center">
        {txn.origem_preenchimento === 'memoria' && (
          <span
            className="chip chip-green"
            title="Preenchido pela memória (você já classificou essa descrição antes)"
          >
            memória
          </span>
        )}
        {txn.origem_preenchimento === 'conferir' && (
          <span
            className="chip chip-amber"
            title="Essa descrição já foi classificada com contas diferentes — confira"
          >
            conferir
          </span>
        )}
      </td>
    </tr>
  );
});
