import { useEffect, useMemo, useState } from 'react';
import { useClients } from '@/features/clients/api';
import type { CabecalhoInput } from '@/features/statements/api';

/**
 * Cabeçalho de uma importação nova (cliente, conta do banco, históricos e
 * lote) — o mesmo na importação de extrato e na de planilha Excel. Sem saldo:
 * o controle de saldo saiu do sistema (2026-12-11).
 * Escolher o cliente preenche com o cadastro dele.
 */
export function useCabecalhoImportacao() {
  const { data: clients, isLoading: loadingClients } = useClients({ ativo: 'true' });

  const [clientId, setClientId] = useState('');
  const [contaBanco, setContaBanco] = useState('');
  const [histEntrada, setHistEntrada] = useState('138');
  const [histSaida, setHistSaida] = useState('186');
  const [lote, setLote] = useState(1);

  const selected = useMemo(
    () => clients?.find((c) => c.id === clientId),
    [clients, clientId],
  );

  useEffect(() => {
    if (selected) {
      setContaBanco(selected.banco_conta_contabil ?? '');
      setHistEntrada(selected.hist_code_entrada);
      setHistSaida(selected.hist_code_saida);
    }
  }, [selected]);

  const dados: CabecalhoInput = {
    client_id: clientId,
    banco_conta_contabil: contaBanco,
    hist_code_entrada: histEntrada,
    hist_code_saida: histSaida,
    lote_numero: lote,
  };

  return {
    clients,
    loadingClients,
    selected,
    clientId,
    setClientId,
    contaBanco,
    setContaBanco,
    histEntrada,
    setHistEntrada,
    histSaida,
    setHistSaida,
    lote,
    setLote,
    /** cliente e conta do banco escolhidos */
    completo: !!clientId && !!contaBanco.trim(),
    dados,
  };
}

export type CabecalhoImportacao = ReturnType<typeof useCabecalhoImportacao>;
