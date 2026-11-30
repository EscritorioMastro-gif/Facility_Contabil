import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { IconHistorico, IconLixeira, IconMais, IconSetaDireita } from '@/components/icons';
import { CarregandoLinhas, ErroCarregar, PageHeader, Vazio } from '@/components/ui';
import { Paginacao, useItensPorPagina } from '@/components/Paginacao';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useClients } from '@/features/clients/api';
import { useExcluirPersonalizada, usePersonalizadas } from './api';
import type { Personalizada } from './tipos';

const SITUACAO: Record<Personalizada['status'], { texto: string; cls: string }> = {
  revisao: { texto: 'em revisão', cls: 'chip-amber' },
  gerado: { texto: 'arquivo gerado', cls: 'chip-green' },
};

/** As planilhas já importadas neste módulo, da mais nova pra mais antiga. */
export function PersonalizadaHistoricoPage() {
  const { data: clients } = useClients({ ativo: 'all' });
  const [clientId, setClientId] = useState('');
  const [porPagina, setPorPagina] = useItensPorPagina('personalizada-historico');
  const [pagina, setPagina] = useState(1);
  useEffect(() => setPagina(1), [clientId, porPagina]);
  const { data, isLoading, error } = usePersonalizadas(clientId || undefined, pagina, porPagina);
  const importacoes = data?.importacoes ?? [];
  const total = data?.total ?? 0;
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  // excluiu a última da última página: volta uma
  useEffect(() => {
    if (data && pagina > paginas) setPagina(paginas);
  }, [data, pagina, paginas]);

  const excluir = useExcluirPersonalizada();
  const [excluindo, setExcluindo] = useState<Personalizada | null>(null);

  return (
    <section className="space-y-5">
      <PageHeader
        titulo="Histórico"
        descricao="As planilhas importadas neste módulo. Abra uma pra continuar as contas ou gerar o arquivo do Domínio de novo."
        acoes={
          <Link to="/personalizadas" className="btn-primary">
            <IconMais className="h-4 w-4" />
            Nova importação
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <select
          className="input w-auto min-w-[16rem]"
          aria-label="Filtrar por cliente"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
        >
          <option value="">Todos os clientes</option>
          {clients?.map((c) => (
            <option key={c.id} value={c.id}>
              {c.razao_social}
            </option>
          ))}
        </select>
      </div>

      {error ? (
        <ErroCarregar erro={error} padrao="Falha ao listar as importações" />
      ) : isLoading ? (
        <div className="card p-5">
          <CarregandoLinhas />
        </div>
      ) : importacoes.length === 0 ? (
        <div className="card">
          <Vazio
            icone={<IconHistorico className="h-6 w-6" />}
            titulo="Nenhuma importação personalizada ainda"
            texto="Importe uma planilha e digite as contas de débito e crédito de cada lançamento."
            acao={
              <Link to="/personalizadas" className="btn-primary">
                Nova importação
              </Link>
            }
          />
        </div>
      ) : (
        <>
          <TabelaRolavel>
            <table className="w-full text-sm">
              <thead className="text-left text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-2">Cliente</th>
                  <th className="px-4 py-2">Planilha</th>
                  <th className="px-4 py-2">Período</th>
                  <th className="px-4 py-2 text-right">Lançamentos</th>
                  <th className="px-4 py-2">Situação</th>
                  <th className="px-4 py-2">Importada em</th>
                  <th className="px-4 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {importacoes.map((p) => {
                  const t = 'qtd' in p.totais ? p.totais : null;
                  return (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 font-semibold text-slate-800">{p.client?.razao_social ?? '—'}</td>
                      <td className="max-w-[18rem] px-4 py-2.5 text-slate-600">
                        <span className="block truncate" title={p.arquivo_nome}>
                          {p.arquivo_nome}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-600">
                        {p.period_start && p.period_end ? `${formatDate(p.period_start)} a ${formatDate(p.period_end)}` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-600">
                        {t ? t.qtd : '—'}
                        {t && t.ignorados > 0 && <span className="text-xs text-slate-400"> (+{t.ignorados} inat.)</span>}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`chip ${SITUACAO[p.status].cls}`}>{SITUACAO[p.status].texto}</span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-xs text-slate-500">{formatDate(p.created_at)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right">
                        <Link to={`/personalizadas/revisao/${p.id}`} className="btn-ghost btn-sm">
                          Abrir
                          <IconSetaDireita className="h-3.5 w-3.5" />
                        </Link>
                        <button
                          className="link-danger ml-3 align-middle"
                          onClick={() => {
                            excluir.reset();
                            setExcluindo(p);
                          }}
                          title="Excluir a importação"
                          aria-label={`Excluir ${p.arquivo_nome}`}
                        >
                          <IconLixeira className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TabelaRolavel>
          <Paginacao
            pagina={pagina}
            paginas={paginas}
            porPagina={porPagina}
            total={total}
            onPagina={setPagina}
            onPorPagina={setPorPagina}
            rotulo="importações"
          />
        </>
      )}

      <ConfirmDialog
        open={!!excluindo}
        title="Excluir a importação?"
        message={
          excluindo
            ? `"${excluindo.arquivo_nome}" (${excluindo.client?.razao_social ?? 'cliente'}) e todos os lançamentos dela serão apagados. As contas que a memória já aprendeu continuam guardadas. Não dá pra desfazer.`
            : ''
        }
        busy={excluir.isPending}
        error={excluir.error instanceof ApiError ? excluir.error.message : excluir.error ? String(excluir.error) : undefined}
        onConfirm={() => excluindo && excluir.mutate(excluindo.id, { onSuccess: () => setExcluindo(null) })}
        onCancel={() => setExcluindo(null)}
      />
    </section>
  );
}
