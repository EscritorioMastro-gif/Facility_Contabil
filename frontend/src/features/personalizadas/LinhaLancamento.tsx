import { memo } from 'react';
import { formatDate, formatMoney } from '@/lib/format';
import type { LancamentoPersonalizado } from './tipos';
import type { Rascunho } from './usePersonalizadaDraft';

/** Uma linha das abas Todos / Pendentes: as duas contas do lançamento, lado a lado. */
export const LinhaLancamento = memo(function LinhaLancamento({
  lanc,
  rascunho,
  onMudar,
}: {
  lanc: LancamentoPersonalizado;
  rascunho: Rascunho;
  onMudar: (patch: Partial<Rascunho>) => void;
}) {
  const ign = rascunho.ignorado;
  // a conta veio da memória e ninguém mexeu nela
  const daMemoria = (origem: string, original: string | null, agora: string) =>
    (origem === 'memoria' || origem === 'conferir') && agora.trim() === (original ?? '') ? origem : null;
  const mem = [
    daMemoria(lanc.origem_debito, lanc.conta_debito, rascunho.conta_debito),
    daMemoria(lanc.origem_credito, lanc.conta_credito, rascunho.conta_credito),
  ];

  const conta = (lado: 'debito' | 'credito') => {
    const campo = lado === 'debito' ? 'conta_debito' : 'conta_credito';
    const descricao = lado === 'debito' ? lanc.descricao_debito : lanc.descricao_credito;
    const nome = lado === 'debito' ? 'débito' : 'crédito';
    return (
      <td className="px-1 py-1 align-top">
        <input
          className={`input input-mono h-8 w-24 rounded-lg px-2 py-1 text-xs disabled:bg-slate-100 ${
            !ign && !rascunho[campo].trim() ? 'border-amber-300 bg-amber-50/40' : ''
          }`}
          aria-label={`Conta de ${nome} — linha ${lanc.linha ?? lanc.ordem + 1}`}
          inputMode="numeric"
          value={rascunho[campo]}
          disabled={ign}
          onChange={(e) => onMudar({ [campo]: e.target.value })}
          placeholder={nome}
        />
        {descricao && (
          <span className="mt-0.5 block max-w-[9rem] truncate text-[10px] text-slate-500" title={descricao}>
            {descricao}
          </span>
        )}
      </td>
    );
  };

  return (
    <tr className={ign ? 'bg-slate-50/80 text-slate-400' : ''}>
      <td className="px-2 py-1 text-center align-top">
        <input
          type="checkbox"
          className="mt-2"
          title="Inativar este lançamento (não vai pro arquivo)"
          aria-label={`Inativar a linha ${lanc.linha ?? lanc.ordem + 1}`}
          checked={ign}
          onChange={(e) => onMudar({ ignorado: e.target.checked })}
        />
      </td>
      <td className="whitespace-nowrap px-2 py-2 align-top text-xs">{formatDate(lanc.data)}</td>
      <td className={`min-w-[12rem] px-2 py-2 align-top text-xs ${ign ? 'line-through' : 'text-slate-700'}`}>
        {lanc.historico || <span className="text-slate-300">— sem histórico —</span>}
      </td>
      <td className="whitespace-nowrap px-2 py-2 text-right align-top text-xs font-medium tabular-nums">
        {formatMoney(Math.round(Number(lanc.valor) * 100))}
      </td>
      {conta('debito')}
      {conta('credito')}
      <td className="px-1 py-1 align-top">
        <input
          className={`input input-mono h-8 w-16 rounded-lg px-2 py-1 text-xs disabled:bg-slate-100 ${
            !ign && !rascunho.hist_code.trim() ? 'border-amber-300 bg-amber-50/40' : ''
          }`}
          aria-label={`Código de histórico — linha ${lanc.linha ?? lanc.ordem + 1}`}
          inputMode="numeric"
          value={rascunho.hist_code}
          disabled={ign}
          onChange={(e) => onMudar({ hist_code: e.target.value })}
          placeholder="hist"
        />
      </td>
      <td className="whitespace-nowrap px-2 py-2 text-center align-top">
        {mem.includes('conferir') ? (
          <span className="chip chip-amber" title="A memória já viu esta descrição com contas diferentes — confira">
            conferir
          </span>
        ) : mem.includes('memoria') ? (
          <span className="chip chip-green" title="Conta preenchida pela memória">
            memória
          </span>
        ) : null}
      </td>
    </tr>
  );
});
