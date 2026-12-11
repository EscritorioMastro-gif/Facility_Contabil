import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Filtro de cliente guardado no endereço (`?cliente=<id>`): o Painel abre os
 * históricos já no cliente (2026-12-11), e voltar/recarregar mantém o filtro.
 */
export function useClienteNaUrl(): [string, (id: string) => void] {
  const [params, setParams] = useSearchParams();
  const clientId = params.get('cliente') ?? '';
  const setClientId = useCallback(
    (id: string) =>
      setParams(
        (atual) => {
          const novo = new URLSearchParams(atual);
          if (id) novo.set('cliente', id);
          else novo.delete('cliente');
          return novo;
        },
        { replace: true },
      ),
    [setParams],
  );
  return [clientId, setClientId];
}
