import { useId, useRef } from 'react';
import { type BuscaHistoricoEstado, type ModoBusca, acharTrecho, criterioEmTexto } from '@/lib/buscaHistorico';
import { IconBusca, IconX } from './icons';

/**
 * Campo de busca pelo histórico do extrato (Revisão e Classificação): lupa,
 * texto, limpar (× ou Esc) e "começa com / contém". O estado vem do
 * `useBuscaHistorico` (`@/lib/buscaHistorico`).
 */
export function BuscaHistorico({ busca, className = '' }: { busca: BuscaHistoricoEstado; className?: string }) {
  const id = useId();
  const campo = useRef<HTMLInputElement>(null);
  const { texto, setTexto, modo, setModo } = busca;

  return (
    <div
      role="search"
      aria-label="Buscar no histórico do extrato"
      className={`flex h-10 items-stretch rounded-xl border border-brand-200 bg-white shadow-[inset_0_1px_2px_rgb(8_53_58/0.05)] transition-[border-color,box-shadow] duration-150 focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-300/30 hover:border-slate-300 ${className}`}
    >
      <label htmlFor={id} className="flex shrink-0 cursor-text items-center pl-3.5 text-slate-400">
        <IconBusca className="h-4 w-4" />
        <span className="sr-only">Buscar no histórico do extrato</span>
      </label>
      <input
        ref={campo}
        id={id}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent px-2.5 text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none [&::-webkit-search-cancel-button]:appearance-none"
        placeholder="Buscar no histórico do extrato…"
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && texto) {
            e.preventDefault();
            setTexto('');
          }
        }}
      />
      {texto && (
        <button
          type="button"
          className="my-1 grid w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition-colors hover:bg-brand-50 hover:text-slate-700 focus:outline-none focus-visible:bg-brand-50 focus-visible:text-brand-800"
          aria-label="Limpar a busca"
          title="Limpar a busca (Esc)"
          onClick={() => {
            setTexto('');
            campo.current?.focus();
          }}
        >
          <IconX className="h-4 w-4" />
        </button>
      )}
      <span className="my-2 ml-1 w-px shrink-0 bg-brand-200" aria-hidden="true" />
      <select
        className="input h-full w-auto shrink-0 rounded-l-none rounded-r-[11px] border-0 bg-transparent py-0 pl-3 text-xs font-semibold text-slate-600 shadow-none focus:ring-0 focus-visible:bg-brand-50"
        aria-label="Como comparar com o histórico"
        title="começa com: o histórico começa com o que você digitou · contém: o texto aparece em qualquer parte do histórico · idêntico: o histórico inteiro é igual ao que você digitou"
        value={modo}
        onChange={(e) => setModo(e.target.value as ModoBusca)}
      >
        <option value="comeca">começa com</option>
        <option value="contem">contém</option>
        <option value="igual">idêntico</option>
      </select>
    </div>
  );
}

/**
 * Situação da busca, logo acima da tabela: quantos achou nesta aba e, se a aba
 * esconde parte do resultado, um atalho pra ver todos. Lido pelos leitores de
 * tela a cada mudança.
 */
export function ResultadoBusca({
  busca,
  nestaAba,
  emTodas,
  onVerTodas,
  filtro,
}: {
  busca: BuscaHistoricoEstado;
  /** outro filtro no lugar da busca de texto (ex.: a classificação na Importação) */
  filtro?: { ativo: boolean; descricao: string; onLimpar: () => void; textoLimpar: string };
  /** encontrados na aba que está aberta */
  nestaAba: number;
  /** encontrados na aba "Todas" */
  emTodas: number;
  /** abre a aba "Todas"; não passar quando ela já está aberta */
  onVerTodas?: () => void;
}) {
  const fora = onVerTodas ? emTodas - nestaAba : 0;
  const ativo = filtro ? filtro.ativo : busca.ativa;
  const descricao = filtro ? filtro.descricao : `histórico ${criterioEmTexto(busca)}`;
  // a região "status" fica sempre na tela (vazia sem busca): leitor de tela só anuncia mudança em região que já existia
  return (
    <div role="status" className={ativo ? '' : 'sr-only'}>
      {ativo && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-brand-200/80 bg-brand-50/70 px-3.5 py-2 text-[13px] text-slate-700">
          <span>
            <b className="font-semibold tabular-nums text-slate-800">{nestaAba.toLocaleString('pt-BR')}</b>{' '}
            {nestaAba === 1 ? 'lançamento' : 'lançamentos'} com {descricao}
            {onVerTodas ? ' nesta aba' : ''}
            {fora > 0 && (
              <>
                {' '}
                · mais <b className="font-semibold tabular-nums">{fora.toLocaleString('pt-BR')}</b> em outras abas
              </>
            )}
          </span>
          <span className="ml-auto flex items-center gap-3">
            {fora > 0 && onVerTodas && (
              <button type="button" className="link text-xs" onClick={onVerTodas}>
                ver todos ({emTodas.toLocaleString('pt-BR')})
              </button>
            )}
            <button type="button" className="link text-xs" onClick={filtro ? filtro.onLimpar : () => busca.setTexto('')}>
              {filtro ? filtro.textoLimpar : 'limpar busca'}
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

/** Histórico com o trecho que bateu na busca destacado. */
export function TextoDestacado({
  texto,
  busca,
}: {
  texto: string | null | undefined;
  busca: Pick<BuscaHistoricoEstado, 'termo' | 'modo'>;
}) {
  const original = texto ?? '';
  const trecho = acharTrecho(original, busca.termo, busca.modo);
  if (!trecho) return <>{original}</>;
  const [ini, fim] = trecho;
  return (
    <>
      {original.slice(0, ini)}
      <mark className="rounded-[3px] bg-brand-300/45 px-px text-inherit">{original.slice(ini, fim)}</mark>
      {original.slice(fim)}
    </>
  );
}
