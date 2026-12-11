import { useCallback, useDeferredValue, useMemo, useState } from 'react';

/**
 * Busca pelo histórico do extrato (pedido do user, 2026-12-09): na Revisão
 * (Importação) e na Classificação, digitar "p" traz tudo que começa com P,
 * "pix" tudo que começa com PIX, e assim por diante. "contém" acha o texto no
 * meio do histórico ("posto" em "COMPRA CARTAO POSTO SHELL").
 *
 * Maiúsculas, acentos e espaços repetidos não contam: "Tarifa" acha "TARIFA",
 * "deposito" acha "DEPÓSITO". "idêntico" (2026-12-11) acha só o histórico
 * igual, inteiro — o botão "N iguais" da Importação usa esse modo pra aplicar
 * conta/histórico/complemento em lote nas descrições idênticas; ele não fica
 * lembrado e sai junto com a busca. O campo e o destaque ficam em
 * `@/components/BuscaHistorico`.
 */
export type ModoBusca = 'comeca' | 'contem' | 'igual';

/** O que o campo de busca e os avisos precisam saber da busca de uma tela. */
export type BuscaHistoricoEstado = {
  /** o que a pessoa digitou, como digitou */
  texto: string;
  setTexto: (t: string) => void;
  modo: ModoBusca;
  setModo: (m: ModoBusca) => void;
  /** o texto normalizado que está valendo na lista ('' = sem busca) */
  termo: string;
  ativa: boolean;
  /** busca o histórico idêntico a `texto` (modo "idêntico") */
  buscarIguais: (texto: string) => void;
};

const CHAVE_MODO = 'busca-historico:modo';

/** Texto comparável: sem acento, minúsculo, espaços juntos e sem espaço nas pontas. */
export function normalizarBusca(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function lerModo(): ModoBusca {
  try {
    return window.localStorage.getItem(CHAVE_MODO) === 'contem' ? 'contem' : 'comeca';
  } catch {
    return 'comeca';
  }
}

/**
 * Estado da busca de uma tela. `combina(t)` diz se o lançamento entra no
 * resultado (sem busca, todos entram). O modo escolhido fica lembrado entre
 * visitas, como os itens por página.
 */
export function useBuscaHistorico<T extends { id: string; descricao_raw: string | null }>(
  itens: T[],
): BuscaHistoricoEstado & { combina: (t: T) => boolean } {
  const [texto, setTextoState] = useState('');
  const [modo, setModoState] = useState<ModoBusca>(lerModo);
  // a lista se refaz um instante depois da tecla: digitar não trava com 500 lançamentos
  const termo = normalizarBusca(useDeferredValue(texto));

  const setModo = useCallback((m: ModoBusca) => {
    setModoState(m);
    if (m === 'igual') return; // "idêntico" é de uma busca só: não vira o modo lembrado
    try {
      window.localStorage.setItem(CHAVE_MODO, m);
    } catch {
      /* navegador sem armazenamento: vale só nesta tela */
    }
  }, []);

  // limpou a busca feita por "idêntico" → volta ao modo de costume
  const setTexto = useCallback((t: string) => {
    setTextoState(t);
    if (!t) setModoState((m) => (m === 'igual' ? lerModo() : m));
  }, []);

  const buscarIguais = useCallback((t: string) => {
    setTextoState(t);
    setModoState('igual');
  }, []);

  const indice = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of itens) m.set(t.id, normalizarBusca(t.descricao_raw));
    return m;
  }, [itens]);

  const combina = useCallback(
    (t: T) => {
      if (!termo) return true;
      const desc = indice.get(t.id) ?? normalizarBusca(t.descricao_raw);
      if (modo === 'igual') return desc === termo;
      return modo === 'comeca' ? desc.startsWith(termo) : desc.includes(termo);
    },
    [termo, modo, indice],
  );

  return { texto, setTexto, modo, setModo, termo, ativa: termo !== '', combina, buscarIguais };
}

/** "começando por “pix”" / "com “pix”" / "idêntico a “…”" — o critério em palavras, pros avisos. */
export function criterioEmTexto(busca: Pick<BuscaHistoricoEstado, 'texto' | 'modo'>): string {
  const t = `“${busca.texto.trim()}”`;
  if (busca.modo === 'igual') return `idêntico a ${t}`;
  return busca.modo === 'comeca' ? `começando por ${t}` : `com ${t}`;
}

/**
 * Onde, no texto ORIGINAL, está o termo (que vem normalizado). Normaliza letra
 * por letra guardando a posição de origem, pra acento e espaço repetido não
 * deslocarem o destaque.
 */
export function acharTrecho(texto: string, termo: string, modo: ModoBusca): [number, number] | null {
  if (!termo) return null;
  let norm = '';
  const origem: number[] = [];
  for (let i = 0; i < texto.length; i++) {
    const ch = texto.charAt(i);
    if (/\s/.test(ch)) {
      if (norm === '' || norm.endsWith(' ')) continue;
      norm += ' ';
      origem.push(i);
      continue;
    }
    const n = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    for (let k = 0; k < n.length; k++) origem.push(i);
    norm += n;
  }
  const pos =
    modo === 'igual'
      ? norm.trimEnd() === termo
        ? 0
        : -1
      : modo === 'comeca'
        ? norm.startsWith(termo)
          ? 0
          : -1
        : norm.indexOf(termo);
  if (pos < 0) return null;
  const ini = origem[pos];
  const fim = origem[pos + termo.length - 1];
  if (ini === undefined || fim === undefined) return null;
  return [ini, fim + 1];
}
