import { useEffect, useId, useState } from 'react';
import type { ComplementoModo } from '@/lib/types';

/** A quem a ação em massa se aplica: uma direção inteira ou o que a tabela está filtrando (busca ou classificação). */
export type AlvoEmMassa = 'entrada' | 'saida' | 'busca';

/** O que aplicar de uma vez (campo vazio = não mexe). */
export type CamposEmMassa = { conta?: string; hist?: string; complemento?: string };

const MODO_LABEL: Record<ComplementoModo, string> = {
  ambos: 'Histórico do extrato + complemento',
  extrato: 'Somente o histórico do extrato',
  complemento: 'Somente o complemento',
  extrato_classificacao: 'Histórico do extrato + classificação',
  tudo: 'Histórico do extrato + complemento + classificação',
};

/** Modos em que o complemento digitado aparece no arquivo. */
const MODO_USA_COMPLEMENTO: Record<ComplementoModo, boolean> = {
  ambos: true,
  extrato: false,
  complemento: true,
  extrato_classificacao: false,
  tudo: true,
};

/**
 * Ações em massa da Revisão, de ponta a ponta da tela (pedido do user,
 * 2026-12-09): em cima, o que preencher e onde; embaixo, o complemento do
 * arquivo e o inativar. Com um filtro na tabela — busca pelo histórico
 * (começa com / contém / idêntico) ou a classificação do cliente — "os
 * filtrados na tabela" vira o alvo. Conta, cód. histórico e complemento vão
 * juntos num "Aplicar" só (2026-12-11: "filtro classificação, coloco a conta e
 * histórico e complemento e aplico em lote"); campo vazio não mexe.
 */
export function BulkBar({
  onApply,
  onIgnore,
  contagem,
  filtroAtivo,
  criterioFiltro,
  inativados,
  complementoModo,
  onComplementoModo,
  savingModo,
}: {
  onApply: (alvo: AlvoEmMassa, campos: CamposEmMassa) => void;
  onIgnore: (alvo: AlvoEmMassa | 'reativar') => void;
  /** lançamentos ativos em cada alvo */
  contagem: Record<AlvoEmMassa, number>;
  /** a tabela está filtrada (busca de texto ou classificação) */
  filtroAtivo: boolean;
  /** "histórico começando por “pix”" / "classificação ALUGUEL" — o que o filtro mostra */
  criterioFiltro: string;
  inativados: number;
  complementoModo: ComplementoModo;
  onComplementoModo: (m: ComplementoModo) => void;
  savingModo: boolean;
}) {
  const [conta, setConta] = useState('');
  const [hist, setHist] = useState('');
  const [complemento, setComplemento] = useState('');
  const [alvo, setAlvo] = useState<AlvoEmMassa>('saida');
  const id = useId();

  // filtrou → a ação vale para o que a tabela mostra;
  // tirou o filtro → volta para "todas as saídas"
  useEffect(() => {
    setAlvo((a) => (filtroAtivo ? 'busca' : a === 'busca' ? 'saida' : a));
  }, [filtroAtivo]);

  const qtd = contagem[alvo];
  const semAlvo = qtd === 0;
  const algumCampo = !!(conta.trim() || hist.trim() || complemento.trim());
  const complementoSomeNoArquivo = !!complemento.trim() && !MODO_USA_COMPLEMENTO[complementoModo];

  return (
    <div className="card p-5 text-sm">
      <p className="card-title">Ações em massa</p>

      <form
        className="mt-4 grid grid-cols-1 items-start gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,0.6fr)_minmax(0,1.3fr)_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          if (!algumCampo || semAlvo) return;
          onApply(alvo, {
            ...(conta.trim() ? { conta: conta.trim() } : {}),
            ...(hist.trim() ? { hist: hist.trim() } : {}),
            ...(complemento.trim() ? { complemento: complemento.trim() } : {}),
          });
          // limpa: trocar de classificação/busca com a conta anterior ainda no campo levaria a conta errada
          setConta('');
          setHist('');
          setComplemento('');
        }}
      >
        <div className="flex min-w-0 flex-col sm:col-span-2 lg:col-span-1">
          <label className="field-label" htmlFor={`${id}-alvo`}>
            Aplicar em
          </label>
          <select
            id={`${id}-alvo`}
            className="input h-10"
            value={alvo}
            onChange={(e) => setAlvo(e.target.value as AlvoEmMassa)}
          >
            {filtroAtivo && <option value="busca">os filtrados na tabela ({contagem.busca})</option>}
            <option value="saida">todas as saídas ({contagem.saida})</option>
            <option value="entrada">todas as entradas ({contagem.entrada})</option>
          </select>
          {alvo === 'busca' && (
            <span className="hint mt-1">Os ativos que a tabela mostra agora: {criterioFiltro}, na aba aberta.</span>
          )}
        </div>

        <div className="flex min-w-0 flex-col">
          <label className="field-label" htmlFor={`${id}-conta`}>
            Conta contábil
          </label>
          <input
            id={`${id}-conta`}
            className="input input-mono h-10 min-w-0"
            value={conta}
            onChange={(e) => setConta(e.target.value)}
            placeholder="ex: 10004"
          />
        </div>

        <div className="flex min-w-0 flex-col">
          <label className="field-label" htmlFor={`${id}-hist`}>
            Cód. histórico
          </label>
          <input
            id={`${id}-hist`}
            className="input input-mono h-10 min-w-0"
            value={hist}
            inputMode="numeric"
            onChange={(e) => setHist(e.target.value)}
            placeholder="ex: 138"
          />
        </div>

        <div className="flex min-w-0 flex-col">
          <label className="field-label" htmlFor={`${id}-compl`}>
            Complemento
          </label>
          <input
            id={`${id}-compl`}
            className="input h-10 min-w-0"
            value={complemento}
            onChange={(e) => setComplemento(e.target.value)}
            placeholder="complemento do histórico"
          />
          {complementoSomeNoArquivo && (
            <span className="hint mt-1 text-amber-700">
              O arquivo está em “{MODO_LABEL[complementoModo]}”: o complemento não aparece. Troque em “Complemento no
              arquivo”, abaixo.
            </span>
          )}
        </div>

        <div className="flex flex-col sm:col-span-2 lg:col-span-1">
          <span className="field-label hidden lg:block" aria-hidden="true">
            &nbsp;
          </span>
          <button
            type="submit"
            className="btn-primary h-10"
            disabled={!algumCampo || semAlvo}
            title={
              semAlvo
                ? 'Nenhum lançamento ativo neste alvo'
                : !algumCampo
                  ? 'Preencha a conta, o código de histórico ou o complemento'
                  : `Aplica o que estiver preenchido em ${qtd} lançamento(s); campo vazio não muda`
            }
          >
            Aplicar{!semAlvo && algumCampo ? ` em ${qtd}` : ''}
          </button>
        </div>
      </form>

      <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-4 border-t border-slate-100 pt-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col">
          <label className="field-label" htmlFor={`${id}-modo`}>
            Complemento no arquivo
          </label>
          <select
            id={`${id}-modo`}
            className="input h-10"
            value={complementoModo}
            disabled={savingModo}
            onChange={(e) => onComplementoModo(e.target.value as ComplementoModo)}
          >
            {(Object.keys(MODO_LABEL) as ComplementoModo[]).map((m) => (
              <option key={m} value={m}>
                {MODO_LABEL[m]}
              </option>
            ))}
          </select>
          {savingModo && <span className="hint mt-1">Salvando…</span>}
        </div>

        <div className="flex min-w-0 flex-col lg:border-l lg:border-slate-100 lg:pl-6">
          <span className="field-label" id={`${id}-inativar`}>
            Inativar <span className="normal-case tracking-normal text-slate-400">(não vão para o arquivo)</span>
          </span>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${id}-inativar`}>
            {filtroAtivo && (
              <button
                type="button"
                className="btn-danger-soft btn-sm h-10"
                disabled={!contagem.busca}
                onClick={() => onIgnore('busca')}
              >
                os filtrados na tabela ({contagem.busca})
              </button>
            )}
            <button
              type="button"
              className="btn-danger-soft btn-sm h-10"
              disabled={!contagem.saida}
              onClick={() => onIgnore('saida')}
            >
              todas as saídas
            </button>
            <button
              type="button"
              className="btn-danger-soft btn-sm h-10"
              disabled={!contagem.entrada}
              onClick={() => onIgnore('entrada')}
            >
              todas as entradas
            </button>
            <button
              type="button"
              className="btn-ghost btn-sm h-10"
              disabled={!inativados}
              onClick={() => onIgnore('reativar')}
            >
              reativar todos
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
