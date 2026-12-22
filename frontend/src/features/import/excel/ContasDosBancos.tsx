import { formatMoney } from '@/lib/format';
import type { ResumoBanco } from './planilha';

/** A conta contábil de cada banco da planilha — já preenchida para os que o cliente usou antes. */
export function ContasDosBancos({
  coluna,
  bancos,
  contaDe,
  contaPadrao,
  daMemoria,
  faltam,
  onConta,
}: {
  /** letra da coluna Banco */
  coluna: string;
  bancos: ResumoBanco[];
  contaDe: (chave: string) => string;
  /** a conta do cabeçalho da importação (cadastro do cliente), quando a planilha tem um banco só */
  contaPadrao: string;
  daMemoria: Record<string, string>;
  /** quantos ainda estão sem conta */
  faltam: number;
  onConta: (chave: string, conta: string) => void;
}) {
  return (
    <div className="card space-y-3 p-5 text-sm">
      <div>
        <h2 className="font-display font-semibold text-slate-800">Conta contábil de cada banco (coluna {coluna})</h2>
        <p className="text-xs text-slate-500">
          Fica guardada para as próximas planilhas deste cliente. Os bancos entram juntos: uma revisão e um arquivo do Domínio.
        </p>
      </div>
      <ul className="divide-y divide-slate-100">
        {bancos.map((b) => {
          const conta = contaDe(b.chave);
          const id = `conta-banco-${b.chave || 'sem-banco'}`;
          return (
            <li key={b.chave} className="flex flex-wrap items-center gap-x-5 gap-y-2 py-2.5">
              <label htmlFor={id} className="min-w-[10rem] flex-1 font-semibold text-slate-700 [overflow-wrap:anywhere]">
                {b.nome || 'Linhas sem banco'}
              </label>
              <span className="text-xs tabular-nums text-green-700">
                {b.entradas.n} entrada{b.entradas.n === 1 ? '' : 's'} · {formatMoney(b.entradas.cents)}
              </span>
              <span className="text-xs tabular-nums text-red-700">
                {b.saidas.n} saída{b.saidas.n === 1 ? '' : 's'} · {formatMoney(b.saidas.cents)}
              </span>
              <span className="flex items-center gap-2">
                <input
                  id={id}
                  className="input input-mono w-32"
                  inputMode="numeric"
                  placeholder="ex: 10002"
                  value={conta}
                  onChange={(e) => onConta(b.chave, e.target.value.replace(/\D/g, ''))}
                />
                <span className="w-24">
                  {!conta ? (
                    <span className="chip chip-amber">falta a conta</span>
                  ) : daMemoria[b.chave] === conta ? (
                    <span className="chip chip-green">da memória</span>
                  ) : (
                    contaPadrao === conta && <span className="chip chip-green">conta padrão</span>
                  )}
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {faltam > 0 && (
        <p className="alert alert-warn">
          Informe a conta contábil {faltam === 1 ? 'do banco que falta' : `dos ${faltam} bancos que faltam`} para importar.
        </p>
      )}
    </div>
  );
}
