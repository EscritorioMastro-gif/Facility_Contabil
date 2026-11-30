import { useMemo, useState } from 'react';
import { Paginacao, usePaginacao } from '@/components/Paginacao';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { Segmented, Vazio } from '@/components/ui';
import { formatDate, formatMoney } from '@/lib/format';
import type { Planilha } from '@/lib/types';
import { incluida, letraColuna } from '@/features/import/excel/planilha';
import { PAPEIS, definirPapel, papelDa, type ColunasP, type LinhaP, type Papel } from './colunas';

type Filtro = 'todas' | 'entram' | 'fora';

/**
 * A planilha como está no Excel, com o papel de cada coluna em cima (Data,
 * Valor, Histórico, Conta Débito, Conta Crédito) e, em cada linha, como ela
 * vai entrar — ou por que fica de fora.
 */
export function GradeColunas({
  planilha,
  colunas,
  onColunas,
  linhas,
  invertidas,
  onInverter,
}: {
  planilha: Planilha;
  colunas: ColunasP;
  onColunas: (c: ColunasP) => void;
  /** `lerLinhasP(planilha, colunas)` — na mesma ordem de `planilha.linhas` */
  linhas: LinhaP[];
  invertidas: ReadonlySet<number>;
  onInverter: (n: number) => void;
}) {
  const [filtro, setFiltro] = useState<Filtro>('todas');

  const cols = useMemo(() => Array.from({ length: planilha.colunas }, (_, i) => i), [planilha.colunas]);
  const celulas = useMemo(() => new Map(planilha.linhas.map((l) => [l.n, l.c])), [planilha.linhas]);
  const dentro = useMemo(
    () => new Set(linhas.filter((l) => incluida(l, invertidas)).map((l) => l.n)),
    [linhas, invertidas],
  );
  const lendo = colunas.data != null && colunas.valor != null;
  const filtradas = useMemo(
    () => (filtro === 'todas' || !lendo ? linhas : linhas.filter((l) => (filtro === 'entram') === dentro.has(l.n))),
    [linhas, filtro, dentro, lendo],
  );
  const pag = usePaginacao(filtradas, 'personalizada-planilha', filtro);

  if (!planilha.linhas.length) {
    return (
      <div className="card">
        <Vazio titulo="Essa aba está vazia" texto="Escolha outra aba da planilha acima." />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {lendo && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Segmented
            label="Filtrar linhas da planilha"
            value={filtro}
            onChange={setFiltro}
            options={[
              { value: 'todas', label: 'Todas as linhas', count: linhas.length },
              { value: 'entram', label: 'Entram', count: dentro.size },
              { value: 'fora', label: 'Ficam de fora', count: linhas.length - dentro.size },
            ]}
          />
          <span className="text-xs text-slate-500">Desmarque a caixinha pra tirar uma linha da importação.</span>
        </div>
      )}

      <Paginacao
        pagina={pag.pagina}
        paginas={pag.paginas}
        porPagina={pag.porPagina}
        total={pag.total}
        onPagina={pag.setPagina}
        onPorPagina={pag.setPorPagina}
        rotulo="linhas"
      />

      <TabelaRolavel>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-slate-500">
            <tr>
              <th className="w-8 px-3 py-2" />
              <th className="px-2 py-2 text-right font-medium">Linha</th>
              <th className="whitespace-nowrap px-3 py-2 font-medium">Vai entrar como</th>
              {cols.map((i) => {
                const p = papelDa(colunas, i);
                return (
                  <th key={i} className={`px-2 py-2 align-bottom ${p ? '!bg-brand-100' : ''}`}>
                    <div className="mb-1 font-mono font-semibold text-slate-600">Coluna {letraColuna(i)}</div>
                    <select
                      aria-label={`Função da coluna ${letraColuna(i)}`}
                      className={`input h-8 w-full min-w-[11rem] rounded-lg px-2 py-1 text-xs normal-case tracking-normal ${
                        p ? '!border-brand-500 font-semibold text-slate-800 shadow-glow' : 'text-slate-500'
                      }`}
                      value={p ?? ''}
                      onChange={(e) => onColunas(definirPapel(colunas, i, (e.target.value || null) as Papel | null))}
                    >
                      <option value="">não usar</option>
                      {PAPEIS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pag.daPagina.map((l) => {
              const vai = dentro.has(l.n);
              const c = celulas.get(l.n) ?? [];
              return (
                <tr key={l.n} className={vai || !lendo ? 'text-slate-700' : 'text-slate-400'}>
                  <td className="px-3 py-1.5">
                    <input
                      type="checkbox"
                      aria-label={`Importar a linha ${l.n}`}
                      checked={vai}
                      disabled={l.situacao !== 'entra'}
                      onChange={() => onInverter(l.n)}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right text-xs tabular-nums text-slate-400">{l.n}</td>
                  <td className="whitespace-nowrap px-3 py-1.5">
                    {lendo ? <Resultado l={l} vai={vai} colunas={colunas} /> : <span className="text-slate-300">—</span>}
                  </td>
                  {cols.map((i) => (
                    <td
                      key={i}
                      title={c[i]?.t}
                      className={`max-w-[16rem] truncate px-3 py-1.5 ${papelDa(colunas, i) ? 'bg-brand-50' : ''}`}
                    >
                      {c[i]?.t ?? ''}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TabelaRolavel>

      <Paginacao
        pagina={pag.pagina}
        paginas={pag.paginas}
        porPagina={pag.porPagina}
        total={pag.total}
        onPagina={pag.setPagina}
        onPorPagina={pag.setPorPagina}
        rotulo="linhas"
      />
    </div>
  );
}

const curto = (s: string) => (s.length > 20 ? `${s.slice(0, 19)}…` : s);

function Resultado({ l, vai, colunas }: { l: LinhaP; vai: boolean; colunas: ColunasP }) {
  if (l.situacao === 'sem_data') return <span className="text-xs">fora · sem data</span>;
  if (l.situacao === 'sem_valor') return <span className="text-xs">fora · sem valor</span>;
  if (l.situacao === 'valor_zero') return <span className="text-xs">fora · valor zero</span>;
  if (!vai) {
    return l.pareceSaldo ? (
      <span
        className="chip chip-amber"
        title="O histórico começa com saldo/total — se for um lançamento de verdade, marque a caixinha"
      >
        fora · saldo/total?
      </span>
    ) : (
      <span className="text-xs">fora · tirada por você</span>
    );
  }
  return (
    <>
      <span className="tabular-nums text-slate-500">{formatDate(l.data!)}</span>{' '}
      <span className="chip chip-brand tabular-nums">{formatMoney(Math.abs(l.valor!))}</span>
      {colunas.debito != null && (
        <span className="ml-1.5 text-xs text-slate-600" title={l.descDebito || 'sem descrição nesta linha'}>
          D {l.descDebito ? curto(l.descDebito) : '—'}
        </span>
      )}
      {colunas.credito != null && (
        <span className="ml-1.5 text-xs text-slate-500" title={l.descCredito || 'sem descrição nesta linha'}>
          · C {l.descCredito ? curto(l.descCredito) : '—'}
        </span>
      )}
    </>
  );
}
