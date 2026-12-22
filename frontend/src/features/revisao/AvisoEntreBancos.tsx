import { formatDate, formatMoney } from '@/lib/format';
import type { Transaction } from '@/lib/types';

/** Saída de um banco e entrada no outro com o mesmo valor, ainda sem a conta uma da outra. */
export function AvisoEntreBancos({
  pares,
  onUsar,
}: {
  pares: { saida: Transaction; entrada: Transaction }[];
  onUsar: (saida: Transaction, entrada: Transaction) => void;
}) {
  if (!pares.length) return null;
  return (
    <div className="alert alert-warn">
      <p className="font-semibold">
        {pares.length === 1 ? 'Este par parece ser uma transferência' : `Estes ${pares.length} pares parecem ser transferências`} entre os
        bancos do cliente. Do jeito que está, a saída e a entrada vão as duas para o arquivo.
      </p>
      <ul className="mt-2 space-y-2">
        {pares.slice(0, 10).map(({ saida, entrada }) => (
          <li key={saida.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
              {formatMoney(Math.round(Number(saida.valor) * 100))}: saiu de <b>{saida.banco ?? 'sem banco'}</b> em {formatDate(saida.data)} (
              {saida.descricao_raw}) e entrou em <b>{entrada.banco ?? 'sem banco'}</b> em {formatDate(entrada.data)} ({entrada.descricao_raw})
            </span>
            <button type="button" className="btn-ghost btn-sm" onClick={() => onUsar(saida, entrada)}>
              É transferência
            </button>
          </li>
        ))}
      </ul>
      {pares.length > 10 && <p className="mt-2 text-xs">E mais {pares.length - 10}, que aparecem conforme você resolve estes.</p>}
    </div>
  );
}
