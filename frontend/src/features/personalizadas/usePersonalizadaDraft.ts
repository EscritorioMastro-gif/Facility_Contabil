import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LancamentoPersonalizado, LancamentoUpdate, Origem } from './tipos';

/** O que dá pra mexer em cada lançamento na Revisão. */
export type Rascunho = {
  conta_debito: string;
  conta_credito: string;
  hist_code: string;
  ignorado: boolean;
};

const VAZIO: Rascunho = { conta_debito: '', conta_credito: '', hist_code: '', ignorado: false };

function doLancamento(l: LancamentoPersonalizado): Rascunho {
  return {
    conta_debito: l.conta_debito ?? '',
    conta_credito: l.conta_credito ?? '',
    hist_code: l.hist_code ?? '',
    ignorado: l.ignorado,
  };
}

const igual = (a: Rascunho, b: Rascunho) =>
  a.conta_debito === b.conta_debito &&
  a.conta_credito === b.conta_credito &&
  a.hist_code === b.hist_code &&
  a.ignorado === b.ignorado;

/** Conta mexida vira 'manual' (ou 'vazio', se apagou); a que não mudou mantém de onde veio. */
function origemDepois(antes: string, agora: string, origem: Origem): Origem {
  if (agora.trim() === antes.trim()) return origem;
  return agora.trim() ? 'manual' : 'vazio';
}

type Mapa = Map<string, Rascunho>;

/** Rascunho da Revisão: tudo que foi mexido e ainda não foi salvo. */
export function usePersonalizadaDraft(lancamentos: LancamentoPersonalizado[]) {
  const inicial = useMemo<Mapa>(() => {
    const m = new Map<string, Rascunho>();
    for (const l of lancamentos) m.set(l.id, doLancamento(l));
    return m;
  }, [lancamentos]);

  const [rascunho, setRascunho] = useState<Mapa>(() => new Map(inicial));
  useEffect(() => setRascunho(new Map(inicial)), [inicial]);

  const get = useCallback((id: string): Rascunho => rascunho.get(id) ?? VAZIO, [rascunho]);

  const mudarLinha = useCallback((id: string, patch: Partial<Rascunho>) => {
    setRascunho((d) => {
      const cur = d.get(id);
      if (!cur) return d;
      const next = new Map(d);
      next.set(id, { ...cur, ...patch });
      return next;
    });
  }, []);

  /** Mesma mudança em vários lançamentos (todos os de uma descrição, todos os ativos…). */
  const mudarVarias = useCallback((ids: Iterable<string>, patch: Partial<Rascunho>) => {
    setRascunho((d) => {
      const next = new Map(d);
      for (const id of ids) {
        const cur = next.get(id);
        if (cur) next.set(id, { ...cur, ...patch });
      }
      return next;
    });
  }, []);

  const descartar = useCallback(() => setRascunho(new Map(inicial)), [inicial]);

  const mudancas = useMemo<LancamentoUpdate[]>(() => {
    const out: LancamentoUpdate[] = [];
    for (const l of lancamentos) {
      const d = rascunho.get(l.id);
      const base = inicial.get(l.id);
      if (!d || !base || igual(d, base)) continue;
      out.push({
        id: l.id,
        conta_debito: d.conta_debito.trim() || null,
        conta_credito: d.conta_credito.trim() || null,
        hist_code: d.hist_code.trim(),
        ignorado: d.ignorado,
        origem_debito: origemDepois(base.conta_debito, d.conta_debito, l.origem_debito),
        origem_credito: origemDepois(base.conta_credito, d.conta_credito, l.origem_credito),
      });
    }
    return out;
  }, [lancamentos, rascunho, inicial]);

  return { get, mudarLinha, mudarVarias, descartar, mudancas, sujo: mudancas.length > 0 };
}
