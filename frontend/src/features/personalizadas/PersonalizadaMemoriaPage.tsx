import { useMemo, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { IconLixeira, IconMemoria } from '@/components/icons';
import { CarregandoLinhas, ErroCarregar, PageHeader, Segmented, Vazio } from '@/components/ui';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useClients } from '@/features/clients/api';
import { useExcluirMemoriaPersonalizada, useMemoriasPersonalizadas } from './api';
import { NOME_LADO, type Lado, type MemoriaPersonalizada } from './tipos';

type Filtro = 'todas' | Lado;

/** O que o módulo lembra de cada cliente: descrição da planilha → conta, por lado. */
export function PersonalizadaMemoriaPage() {
  const { data: clients, isLoading: carregandoClientes } = useClients({ ativo: 'all' });
  const [clientId, setClientId] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const { data: memorias, isLoading, error } = useMemoriasPersonalizadas(clientId || undefined);
  const excluir = useExcluirMemoriaPersonalizada();
  const [excluindo, setExcluindo] = useState<MemoriaPersonalizada | null>(null);

  const lista = useMemo(
    () => (memorias ?? []).filter((m) => filtro === 'todas' || m.lado === filtro),
    [memorias, filtro],
  );
  const conta = (lado: Lado) => (memorias ?? []).filter((m) => m.lado === lado).length;

  return (
    <section className="space-y-5">
      <PageHeader
        titulo="Memória"
        descricao="A conta contábil que cada descrição da planilha usou da última vez, separada por débito e crédito. É ela que preenche a próxima planilha do cliente."
      />

      <div className="flex flex-wrap items-center gap-3">
        <select
          className="input w-auto min-w-[16rem]"
          aria-label="Cliente"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          disabled={carregandoClientes}
        >
          <option value="">{carregandoClientes ? 'Carregando…' : 'Selecione o cliente…'}</option>
          {clients?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.razao_social}
            </option>
          ))}
        </select>
        {clientId && !!memorias?.length && (
          <Segmented
            label="Filtrar por lado"
            value={filtro}
            onChange={setFiltro}
            options={[
              { value: 'todas', label: 'Todas', count: memorias.length },
              { value: 'debito', label: 'Contas débito', count: conta('debito') },
              { value: 'credito', label: 'Contas crédito', count: conta('credito') },
            ]}
          />
        )}
      </div>

      {!clientId ? (
        <div className="card">
          <Vazio icone={<IconMemoria className="h-6 w-6" />} titulo="Escolha um cliente" texto="A memória é separada por cliente." />
        </div>
      ) : error ? (
        <ErroCarregar erro={error} padrao="Falha ao ler a memória" />
      ) : isLoading ? (
        <div className="card p-5">
          <CarregandoLinhas />
        </div>
      ) : !memorias?.length ? (
        <div className="card">
          <Vazio
            icone={<IconMemoria className="h-6 w-6" />}
            titulo="Este cliente ainda não tem memória"
            texto="Ela se forma sozinha: ao salvar as contas de uma importação, cada descrição guarda a conta digitada."
          />
        </div>
      ) : (
        <TabelaRolavel>
          <table className="w-full text-sm">
            <thead className="text-left text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Lado</th>
                <th className="px-4 py-2">Descrição na planilha</th>
                <th className="px-4 py-2">Conta</th>
                <th className="px-4 py-2 text-right">Usos</th>
                <th className="px-4 py-2">Último uso</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lista.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2">
                    <span className={`chip ${m.lado === 'debito' ? 'chip-brand' : 'chip-sky'}`}>{NOME_LADO[m.lado]}</span>
                  </td>
                  <td className="max-w-[28rem] px-4 py-2 text-slate-700">
                    <span className="block truncate" title={m.rotulo || m.descricao}>
                      {m.rotulo || m.descricao}
                    </span>
                  </td>
                  <td className="px-4 py-2 font-mono text-xs font-semibold text-slate-800">
                    {m.conta}
                    {m.conferir && (
                      <span
                        className="chip chip-amber ml-2 font-sans font-normal"
                        title="Da última vez esta descrição saiu com contas diferentes na mesma planilha"
                      >
                        conferir
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right text-xs tabular-nums text-slate-500">{m.hits}</td>
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-500">{formatDate(m.last_used_at)}</td>
                  <td className="px-4 py-2 text-right">
                    <button
                      className="link-danger align-middle"
                      onClick={() => {
                        excluir.reset();
                        setExcluindo(m);
                      }}
                      title="Esquecer esta conta"
                      aria-label={`Esquecer a conta de ${m.rotulo || m.descricao}`}
                    >
                      <IconLixeira className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TabelaRolavel>
      )}

      <ConfirmDialog
        open={!!excluindo}
        title="Esquecer esta conta?"
        message={
          excluindo
            ? `"${excluindo.rotulo || excluindo.descricao}" deixa de vir com a conta ${excluindo.conta} no ${NOME_LADO[excluindo.lado]}. As importações já feitas não mudam.`
            : ''
        }
        confirmLabel="Esquecer"
        busyLabel="Esquecendo…"
        busy={excluir.isPending}
        error={excluir.error instanceof ApiError ? excluir.error.message : excluir.error ? String(excluir.error) : undefined}
        onConfirm={() => excluindo && excluir.mutate(excluindo.id, { onSuccess: () => setExcluindo(null) })}
        onCancel={() => setExcluindo(null)}
      />
    </section>
  );
}
