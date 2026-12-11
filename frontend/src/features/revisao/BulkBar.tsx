import { useId, useState } from 'react';
import type { ComplementoModo } from '@/lib/types';
import { Segmented } from '@/components/ui';

/** A quem o inativar se aplica: uma direção inteira ou o que a tabela está mostrando. */
export type AlvoEmMassa = 'entrada' | 'saida' | 'busca';

/**
 * Valor do "Aplicar em": 'saida' / 'entrada' (todas), 'busca' (o que a tabela
 * mostra por uma busca digitada ou por outra aba), 'c:<classificação>' ou
 * 'd:<sentido>:<histórico>' (histórico do extrato que se repete).
 */
export type GrupoAplicarEm = {
  tipo: 'classificacao' | 'extrato';
  dir: 'saida' | 'entrada';
  /** qtd = ativos; pendentes = ativos ainda sem conta ou sem código de histórico */
  opcoes: { valor: string; rotulo: string; qtd: number; pendentes: number }[];
};

/** O que a lista do "Aplicar em" traz (2026-12-11: "coloque um filtro extrato ou classificações pra trazer na lista, ou pendentes"). */
type Lista = 'classificacao' | 'extrato' | 'pendentes';

const nomeDir = (d: 'saida' | 'entrada') => (d === 'saida' ? 'Saídas' : 'Entradas');
const nomeTipo = (t: GrupoAplicarEm['tipo']) => (t === 'classificacao' ? 'classificação' : 'histórico do extrato (repetidos)');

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
 * arquivo e o inativar. Conta, cód. histórico e complemento vão juntos num
 * "Aplicar" só; campo vazio não mexe.
 *
 * "Aplicar em" é o filtro da tabela (2026-12-11: "muito confuso, deixe eu
 * selecionar as descrições aqui no aplicar em massa junto com os outros
 * filtros de entrada e saída"): todas as saídas / entradas, cada classificação
 * do cliente e cada histórico do extrato que se repete. Escolher uma opção
 * filtra a tabela, e o que a tabela mostra é o que muda.
 */
export function BulkBar({
  onApply,
  onIgnore,
  aplicarEm,
  onAplicarEm,
  onAplicarEmPendentes,
  grupos,
  pendentes,
  contagem,
  inativados,
  complementoModo,
  onComplementoModo,
  savingModo,
}: {
  /** aplica nos lançamentos ativos que a tabela mostra */
  onApply: (campos: CamposEmMassa) => void;
  onIgnore: (alvo: AlvoEmMassa | 'reativar') => void;
  /** opção escolhida — sempre a que a tabela está mostrando */
  aplicarEm: string;
  /** escolheu outra opção: a página filtra a tabela por ela */
  onAplicarEm: (valor: string) => void;
  /** escolheu na lista "Pendentes": a página abre a aba Pendentes */
  onAplicarEmPendentes: (valor: string) => void;
  /** classificações e históricos repetidos, por sentido */
  grupos: GrupoAplicarEm[];
  /** ativos ainda sem conta ou sem código de histórico, no extrato todo */
  pendentes: number;
  /** lançamentos ativos: todas as saídas, todas as entradas e os que a tabela mostra ('busca') */
  contagem: Record<AlvoEmMassa, number>;
  inativados: number;
  complementoModo: ComplementoModo;
  onComplementoModo: (m: ComplementoModo) => void;
  savingModo: boolean;
}) {
  const [conta, setConta] = useState('');
  const [hist, setHist] = useState('');
  const [complemento, setComplemento] = useState('');
  const id = useId();

  const qtd = contagem.busca;
  const porDirecao = aplicarEm === 'saida' || aplicarEm === 'entrada';

  // a lista: classificações (extrato do Classificações), históricos do extrato ou só o que está pendente
  const temClassificacao = grupos.some((g) => g.tipo === 'classificacao' && g.opcoes.length > 0);
  const [listaEscolhida, setListaEscolhida] = useState<Lista | null>(null);
  const lista: Lista = listaEscolhida ?? (aplicarEm === 'pendentes' ? 'pendentes' : temClassificacao ? 'classificacao' : 'extrato');
  const gruposDaLista = grupos
    .filter((g) => lista === 'pendentes' || g.tipo === lista)
    .map((g) => ({
      titulo: lista === 'pendentes' ? `${nomeDir(g.dir)} pendentes por ${nomeTipo(g.tipo)}` : `${nomeDir(g.dir)} por ${nomeTipo(g.tipo)}`,
      opcoes:
        lista === 'pendentes'
          ? g.opcoes.filter((o) => o.pendentes > 0).map((o) => ({ ...o, qtd: o.pendentes }))
          : g.opcoes,
    }))
    .filter((g) => g.opcoes.length > 0);
  const fixas = lista === 'pendentes' ? ['pendentes'] : ['saida', 'entrada'];
  const naLista = fixas.includes(aplicarEm) || gruposDaLista.some((g) => g.opcoes.some((o) => o.valor === aplicarEm));
  const valorNaTela = naLista ? aplicarEm : 'busca';
  const escolher = (v: string) => (lista === 'pendentes' ? onAplicarEmPendentes(v) : onAplicarEm(v));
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
          onApply({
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
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <label className="field-label" htmlFor={`${id}-alvo`}>
              Aplicar em
            </label>
            <Segmented
              label="O que a lista do Aplicar em traz"
              className="seg-sm mb-1.5"
              value={lista}
              onChange={(l) => {
                setListaEscolhida(l);
                if (l === 'pendentes') onAplicarEmPendentes('pendentes');
              }}
              options={[
                ...(temClassificacao
                  ? [{ value: 'classificacao' as Lista, label: 'Classificação', title: 'A lista traz as classificações do cliente' }]
                  : []),
                { value: 'extrato' as Lista, label: 'Extrato', title: 'A lista traz os históricos do extrato que se repetem' },
                { value: 'pendentes' as Lista, label: 'Pendentes', count: pendentes, title: 'A lista traz só o que ainda está sem conta' },
              ]}
            />
          </div>
          <select
            id={`${id}-alvo`}
            className="input h-10"
            value={valorNaTela}
            onChange={(e) => escolher(e.target.value)}
          >
            {valorNaTela === 'busca' && <option value="busca">os que a tabela mostra ({qtd})</option>}
            {lista === 'pendentes' ? (
              <option value="pendentes">todos os pendentes ({pendentes})</option>
            ) : (
              <>
                <option value="saida">todas as saídas ({contagem.saida})</option>
                <option value="entrada">todas as entradas ({contagem.entrada})</option>
              </>
            )}
            {gruposDaLista.map((g) => (
                <optgroup key={g.titulo} label={g.titulo}>
                  {g.opcoes.map((o) => (
                    <option key={o.valor} value={o.valor}>
                      {o.rotulo} ({o.qtd})
                    </option>
                  ))}
                </optgroup>
              ))}
          </select>
          <span className="hint mt-1">
            {qtd === 0
              ? 'Nenhum lançamento ativo na tabela.'
              : qtd === 1
                ? 'Muda o lançamento que a tabela mostra.'
                : `Muda os ${qtd} lançamentos que a tabela mostra.`}
          </span>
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
            {!porDirecao && (
              <button
                type="button"
                className="btn-danger-soft btn-sm h-10"
                disabled={!contagem.busca}
                onClick={() => onIgnore('busca')}
              >
                os que a tabela mostra ({contagem.busca})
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
