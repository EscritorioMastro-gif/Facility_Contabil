import { useEffect, useId, useState } from 'react';
import type { ComplementoModo } from '@/lib/types';

/** A quem a ação em massa se aplica: uma direção inteira ou o que a busca pelo histórico achou. */
export type AlvoEmMassa = 'entrada' | 'saida' | 'busca';

const MODO_LABEL: Record<ComplementoModo, string> = {
  ambos: 'Histórico do extrato + complemento',
  extrato: 'Somente o histórico do extrato',
  complemento: 'Somente o complemento',
  extrato_classificacao: 'Histórico do extrato + classificação',
  tudo: 'Histórico do extrato + complemento + classificação',
};

/**
 * Ações em massa da Revisão, de ponta a ponta da tela (pedido do user,
 * 2026-12-09): em cima, o que preencher e onde; embaixo, o complemento do
 * arquivo e o inativar. Com uma busca na tabela, "os encontrados na busca"
 * vira o alvo — pesquisar "pix" e aplicar a conta só nos PIX.
 */
export function BulkBar({
  onApplyConta,
  onApplyHist,
  onIgnore,
  contagem,
  buscaAtiva,
  criterioBusca,
  inativados,
  complementoModo,
  onComplementoModo,
  savingModo,
}: {
  onApplyConta: (alvo: AlvoEmMassa, conta: string) => void;
  onApplyHist: (alvo: AlvoEmMassa, hist: string) => void;
  onIgnore: (alvo: AlvoEmMassa | 'reativar') => void;
  /** lançamentos ativos em cada alvo */
  contagem: Record<AlvoEmMassa, number>;
  buscaAtiva: boolean;
  /** "começando por “pix”" — o que a busca está filtrando */
  criterioBusca: string;
  inativados: number;
  complementoModo: ComplementoModo;
  onComplementoModo: (m: ComplementoModo) => void;
  savingModo: boolean;
}) {
  const [conta, setConta] = useState('');
  const [hist, setHist] = useState('');
  const [alvo, setAlvo] = useState<AlvoEmMassa>('saida');
  const id = useId();

  // buscou → a ação vale para o que a busca achou (o que está na tela);
  // limpou a busca → volta para "todas as saídas"
  useEffect(() => {
    setAlvo((a) => (buscaAtiva ? 'busca' : a === 'busca' ? 'saida' : a));
  }, [buscaAtiva]);

  const qtd = contagem[alvo];
  const semAlvo = qtd === 0;

  return (
    <div className="card p-5 text-sm">
      <p className="card-title">Ações em massa</p>

      <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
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
            {buscaAtiva && <option value="busca">os encontrados na busca ({contagem.busca})</option>}
            <option value="saida">todas as saídas ({contagem.saida})</option>
            <option value="entrada">todas as entradas ({contagem.entrada})</option>
          </select>
          {alvo === 'busca' && (
            <span className="hint mt-1">
              Os ativos que a tabela mostra agora: histórico {criterioBusca}, na aba aberta.
            </span>
          )}
        </div>

        <form
          className="flex min-w-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (conta.trim() && !semAlvo) onApplyConta(alvo, conta.trim());
          }}
        >
          <label className="field-label" htmlFor={`${id}-conta`}>
            Conta contábil
          </label>
          <div className="flex gap-2">
            <input
              id={`${id}-conta`}
              className="input input-mono h-10 min-w-0 flex-1"
              value={conta}
              onChange={(e) => setConta(e.target.value)}
              placeholder="ex: 10004"
            />
            <button
              type="submit"
              className="btn-ghost h-10 shrink-0"
              disabled={!conta.trim() || semAlvo}
              title={semAlvo ? 'Nenhum lançamento ativo neste alvo' : `Aplica a conta em ${qtd} lançamento(s)`}
            >
              Aplicar
            </button>
          </div>
        </form>

        <form
          className="flex min-w-0 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            if (hist.trim() && !semAlvo) onApplyHist(alvo, hist.trim());
          }}
        >
          <label className="field-label" htmlFor={`${id}-hist`}>
            Cód. histórico
          </label>
          <div className="flex gap-2">
            <input
              id={`${id}-hist`}
              className="input input-mono h-10 min-w-0 flex-1"
              value={hist}
              inputMode="numeric"
              onChange={(e) => setHist(e.target.value)}
              placeholder="ex: 138"
            />
            <button
              type="submit"
              className="btn-ghost h-10 shrink-0"
              disabled={!hist.trim() || semAlvo}
              title={semAlvo ? 'Nenhum lançamento ativo neste alvo' : `Aplica o código em ${qtd} lançamento(s)`}
            >
              Aplicar
            </button>
          </div>
        </form>
      </div>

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
            {buscaAtiva && (
              <button
                type="button"
                className="btn-danger-soft btn-sm h-10"
                disabled={!contagem.busca}
                onClick={() => onIgnore('busca')}
              >
                os encontrados na busca ({contagem.busca})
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
