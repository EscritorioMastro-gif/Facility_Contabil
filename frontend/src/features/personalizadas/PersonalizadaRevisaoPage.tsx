import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Paginacao, usePaginacao } from '@/components/Paginacao';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { IconDownload, IconSalvar, IconSetaEsquerda, Spinner } from '@/components/icons';
import {
  BarraAcoes,
  BarraProgresso,
  Carregando,
  ErroCarregar,
  Etapas,
  Kbd,
  Metrica,
  PageHeader,
  Segmented,
  Vazio,
} from '@/components/ui';
import { ETAPAS_PERSONALIZADA } from '@/lib/etapas';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { useToast } from '@/lib/toast';
import { useAtalhoSalvar } from '@/lib/useAtalhoSalvar';
import {
  useAtualizarPersonalizada,
  useGerarDominioPersonalizada,
  usePersonalizada,
  useSalvarLancamentos,
} from './api';
import { ContasPorDescricao } from './ContasPorDescricao';
import { LinhaLancamento } from './LinhaLancamento';
import type { Lado } from './tipos';
import { usePersonalizadaDraft, type Rascunho } from './usePersonalizadaDraft';

/** As quatro abas pedidas: por conta de débito, por conta de crédito, tudo, e o que falta. */
type Aba = 'debito' | 'credito' | 'todos' | 'pendentes';

const pronto = (d: Rascunho) => !!d.conta_debito.trim() && !!d.conta_credito.trim() && !!d.hist_code.trim();

export function PersonalizadaRevisaoPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const { data, isLoading, error } = usePersonalizada(id);
  const salvar = useSalvarLancamentos(id);
  const cabecalho = useAtualizarPersonalizada(id);
  const gerar = useGerarDominioPersonalizada(id);
  const toast = useToast();
  const [aba, setAba] = useState<Aba>('debito');
  const [confirmSair, setConfirmSair] = useState(false);
  // avisos do leitor, só logo depois de importar
  const avisos = (location.state as { avisos?: string[] } | null)?.avisos ?? [];

  const lancamentos = useMemo(() => data?.lancamentos ?? [], [data]);
  const { get, mudarLinha, mudarVarias, descartar, mudancas, sujo } = usePersonalizadaDraft(lancamentos);

  // avisa antes de fechar a aba/atualizar com alterações não salvas
  useEffect(() => {
    if (!sujo) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [sujo]);

  const stats = useMemo(() => {
    let pend = 0;
    let prontos = 0;
    let inativos = 0;
    let conferir = 0;
    for (const l of lancamentos) {
      const d = get(l.id);
      if (d.ignorado) {
        inativos++;
        continue;
      }
      if (pronto(d)) prontos++;
      else pend++;
      const intacta = (origem: string, original: string | null, agora: string) =>
        origem === 'conferir' && agora.trim() === (original ?? '');
      if (
        intacta(l.origem_debito, l.conta_debito, d.conta_debito) ||
        intacta(l.origem_credito, l.conta_credito, d.conta_credito)
      ) {
        conferir++;
      }
    }
    return { pend, prontos, inativos, conferir, ativos: lancamentos.length - inativos };
  }, [lancamentos, get]);

  // Aba Pendentes: a lista é a dos que estavam pendentes quando a aba abriu (ou
  // no último salvar). Senão a linha sumia no meio da digitação da 2ª conta.
  const [fixados, setFixados] = useState<ReadonlySet<string>>(new Set());
  const pendentesAgora = useCallback(
    () => new Set(lancamentos.filter((l) => !get(l.id).ignorado && !pronto(get(l.id))).map((l) => l.id)),
    [lancamentos, get],
  );
  function trocarAba(a: Aba) {
    if (a === 'pendentes') setFixados(pendentesAgora());
    setAba(a);
  }

  const mostrados = useMemo(
    () => (aba === 'pendentes' ? lancamentos.filter((l) => fixados.has(l.id)) : lancamentos),
    [aba, lancamentos, fixados],
  );
  const pag = usePaginacao(mostrados, 'personalizada-revisao', aba);

  // Ctrl+S salva (o mesmo que o botão "Salvar")
  useAtalhoSalvar(() => onSalvar());

  if (isLoading) return <Carregando texto="Carregando a importação…" className="py-10" />;
  if (error || !data) return <ErroCarregar erro={error} padrao="Importação não encontrada" />;

  const imp = data.importacao;

  function onSalvar() {
    if (!sujo || salvar.isPending) return;
    const n = mudancas.length;
    salvar.mutate(mudancas, {
      onSuccess: () => {
        toast({ texto: 'Alterações salvas', detalhe: `${n} lançamento(s) atualizado(s) — a memória do cliente já aprendeu as contas.` });
        if (aba === 'pendentes') setFixados(pendentesAgora());
      },
    });
  }

  function gerarArquivo() {
    gerar.mutate(undefined, {
      onSuccess: (r) =>
        toast({
          texto: 'Arquivo do Domínio gerado',
          detalhe: `${r.filename} · ${r.linhas} linhas — importe em Utilitários → Importação → Lançamentos contábeis em lote.`,
          duracao: 10000,
        }),
    });
  }

  /** A conta digitada numa descrição vale pra todos os lançamentos dela. */
  const contaDaDescricao = (lado: Lado) => (ids: string[], conta: string) =>
    mudarVarias(ids, lado === 'debito' ? { conta_debito: conta } : { conta_credito: conta });

  const erroSalvar = salvar.error instanceof ApiError ? salvar.error.message : salvar.error ? String(salvar.error) : null;
  const erroGerar =
    gerar.error instanceof ApiError
      ? gerar.error.message +
        (gerar.error.details && typeof gerar.error.details === 'object' && 'ordens' in gerar.error.details
          ? ` (lançamentos ${(gerar.error.details as { ordens: number[] }).ordens.map((o) => o + 1).join(', ')})`
          : '')
      : gerar.error
        ? String(gerar.error)
        : null;

  const podeGerar = !sujo && stats.pend === 0 && stats.ativos > 0 && !gerar.isPending;
  const sair = () => (sujo ? setConfirmSair(true) : navigate('/personalizadas/historico'));

  return (
    <section className="space-y-5">
      <PageHeader
        titulo="Contas de débito e crédito"
        descricao={
          <>
            <span className="font-semibold text-slate-700">{imp.client?.razao_social ?? 'cliente'}</span> · {imp.arquivo_nome} ·{' '}
            {imp.period_start && imp.period_end
              ? `${formatDate(imp.period_start)} a ${formatDate(imp.period_end)}`
              : 'sem período'}
          </>
        }
        acoes={
          <button className="btn-ghost" onClick={sair}>
            <IconSetaEsquerda className="h-4 w-4" />
            Voltar
          </button>
        }
      >
        <Etapas etapas={ETAPAS_PERSONALIZADA} atual={imp.status === 'gerado' ? 4 : 2} />
      </PageHeader>

      {avisos.length > 0 && (
        <div className="alert alert-warn">
          <p className="font-semibold">Avisos da leitura da planilha:</p>
          <ul className="ml-4 list-disc">
            {avisos.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}
      {erroSalvar && <p className="alert alert-error">{erroSalvar}</p>}
      {stats.conferir > 0 && (
        <p className="alert alert-warn">
          {stats.conferir} lançamento(s) com conta preenchida pela memória, mas a descrição já teve contas diferentes —
          procure o selo "conferir".
        </p>
      )}

      <div className="card p-5">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <Metrica rotulo="Ativos" valor={stats.ativos} tom="brand" />
          <Metrica rotulo="Prontos" valor={stats.prontos} tom="green" />
          <Metrica rotulo="Pendentes" valor={stats.pend} tom={stats.pend ? 'amber' : undefined} />
          <Metrica rotulo="Inativados" valor={stats.inativos} />
        </div>
        <div className="mt-4 flex items-center gap-3">
          <BarraProgresso feito={stats.prontos} total={stats.ativos} rotulo="Lançamentos prontos" />
          <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-500">
            {stats.ativos ? Math.round((stats.prontos / stats.ativos) * 100) : 0}% pronto
          </span>
        </div>
      </div>

      <Cabecalho
          imp={{ lote_numero: imp.lote_numero, hist_code: imp.hist_code }}
          salvando={cabecalho.isPending}
          onSalvar={(f) => cabecalho.mutate(f, { onSuccess: () => toast({ texto: 'Cabeçalho salvo' }) })}
          onAplicarHist={(h) =>
            mudarVarias(
              lancamentos.filter((l) => !get(l.id).ignorado).map((l) => l.id),
              { hist_code: h },
            )
          }
        />

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <Segmented
          label="Como ver os lançamentos"
          value={aba}
          onChange={trocarAba}
          options={[
            { value: 'debito', label: 'Contas débito', title: 'Uma linha por descrição do lado do débito' },
            { value: 'credito', label: 'Contas crédito', title: 'Uma linha por descrição do lado do crédito' },
            { value: 'todos', label: 'Todos', count: lancamentos.length },
            { value: 'pendentes', label: 'Pendentes', count: stats.pend },
          ]}
        />
        <p className="hidden items-center gap-1.5 text-xs text-slate-500 lg:flex">
          <Kbd>Ctrl</Kbd>
          <Kbd>S</Kbd> salva as alterações
        </p>
      </div>

      {aba === 'debito' || aba === 'credito' ? (
        <ContasPorDescricao key={aba} lado={aba} lancamentos={lancamentos} get={get} onConta={contaDaDescricao(aba)} />
      ) : (
        <>
          <Paginacao
            pagina={pag.pagina}
            paginas={pag.paginas}
            porPagina={pag.porPagina}
            total={pag.total}
            onPagina={pag.setPagina}
            onPorPagina={pag.setPorPagina}
          />
          <TabelaRolavel>
            <table className="w-full text-sm">
              <thead className="text-left text-[10px] uppercase text-slate-500">
                <tr>
                  <th className="px-2 py-2" title="Inativar: o lançamento não vai para o arquivo">
                    Inativar
                  </th>
                  <th className="px-2 py-2">Data</th>
                  <th className="px-2 py-2">Histórico</th>
                  <th className="px-2 py-2 text-right">Valor</th>
                  <th className="px-2 py-2">Conta débito</th>
                  <th className="px-2 py-2">Conta crédito</th>
                  <th className="px-2 py-2">Cód. hist.</th>
                  <th className="px-2 py-2 text-center">Memória</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pag.daPagina.map((l) => (
                  <LinhaLancamento key={l.id} lanc={l} rascunho={get(l.id)} onMudar={(p) => mudarLinha(l.id, p)} />
                ))}
              </tbody>
            </table>
            {mostrados.length === 0 && (
              <Vazio
                titulo={aba === 'pendentes' ? 'Nada pendente' : 'Nenhum lançamento'}
                texto={aba === 'pendentes' ? 'Todos os lançamentos ativos já têm as duas contas e o código de histórico.' : undefined}
              />
            )}
          </TabelaRolavel>
          <Paginacao
            pagina={pag.pagina}
            paginas={pag.paginas}
            porPagina={pag.porPagina}
            total={pag.total}
            onPagina={pag.setPagina}
            onPorPagina={pag.setPorPagina}
          />
        </>
      )}

      {erroGerar && <p className="alert alert-error">{erroGerar}</p>}
      {gerar.isSuccess && gerar.data && (
        <p className="alert alert-success">
          Arquivo <span className="font-mono">{gerar.data.filename}</span> gerado ({gerar.data.linhas} linhas) e
          baixado. Importe no Domínio: Utilitários → Importação → Lançamentos contábeis em lote.
        </p>
      )}

      <BarraAcoes
        status={
          sujo ? (
            <span className="flex items-center gap-2 font-semibold text-amber-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
              {mudancas.length} alteração(ões) não salva(s) — salve antes de gerar o arquivo.
            </span>
          ) : stats.pend > 0 ? (
            `${stats.pend} lançamento(s) ainda sem conta de débito, conta de crédito ou código de histórico.`
          ) : (
            <span className="flex items-center gap-2 font-semibold text-green-700">
              <span className="h-2 w-2 rounded-full bg-green-500" />
              Pronto: {stats.ativos} lançamento(s) ativo(s).
            </span>
          )
        }
      >
        {sujo && (
          <button className="btn-quiet" onClick={descartar}>
            Descartar
          </button>
        )}
        <button className={sujo ? 'btn-primary' : 'btn-ghost'} onClick={onSalvar} disabled={!sujo || salvar.isPending} title="Salvar (Ctrl+S)">
          {salvar.isPending ? <Spinner /> : <IconSalvar className="h-4 w-4" />}
          {salvar.isPending ? 'Salvando…' : sujo ? `Salvar (${mudancas.length})` : 'Salvo'}
        </button>
        <button
          className={sujo ? 'btn-ghost' : 'btn-primary'}
          disabled={!podeGerar}
          title={
            sujo
              ? 'Salve as alterações primeiro'
              : stats.pend > 0
                ? 'Preencha as contas dos lançamentos pendentes'
                : 'Gera o .txt no Leiaute Domínio'
          }
          onClick={gerarArquivo}
        >
          {gerar.isPending ? <Spinner /> : <IconDownload className="h-4 w-4" />}
          {gerar.isPending ? 'Gerando…' : imp.status === 'gerado' ? 'Gerar de novo' : 'Gerar arquivo Domínio'}
        </button>
      </BarraAcoes>

      <ConfirmDialog
        open={confirmSair}
        title="Sair sem salvar?"
        message={`Você tem ${mudancas.length} alteração(ões) não salva(s). Se sair agora, elas se perdem.`}
        confirmLabel="Sair sem salvar"
        onConfirm={() => navigate('/personalizadas/historico')}
        onCancel={() => setConfirmSair(false)}
      />
    </section>
  );
}

function Cabecalho({
  imp,
  onSalvar,
  onAplicarHist,
  salvando,
}: {
  imp: { lote_numero: number; hist_code: string };
  onSalvar: (f: { lote_numero: number; hist_code: string }) => void;
  /** troca o código de histórico de todos os lançamentos ativos (no rascunho) */
  onAplicarHist: (hist: string) => void;
  salvando: boolean;
}) {
  const [lote, setLote] = useState(imp.lote_numero);
  const [hist, setHist] = useState(imp.hist_code);
  useEffect(() => {
    setLote(imp.lote_numero);
    setHist(imp.hist_code);
  }, [imp.lote_numero, imp.hist_code]);

  const histOk = /^\d{1,6}$/.test(hist.trim());
  const mudou = lote !== imp.lote_numero || hist.trim() !== imp.hist_code;

  return (
    <div className="card p-5 text-sm">
      <p className="card-title">Cabeçalho do Domínio</p>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        Módulo sem conta de banco: cada lançamento vai a <b>débito</b> e a <b>crédito</b> das contas que você digitar.
        Gerar o arquivo não mexe no saldo do cliente.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex flex-col">
          <span className="field-label">Lote Domínio</span>
          <input
            className="input input-mono h-9 w-24"
            type="number"
            min={0}
            value={lote}
            onChange={(e) => setLote(Number(e.target.value))}
          />
        </label>
        <label className="flex flex-col">
          <span className="field-label">Cód. histórico</span>
          <input
            className="input input-mono h-9 w-20"
            inputMode="numeric"
            value={hist}
            onChange={(e) => setHist(e.target.value)}
          />
        </label>
        <button
          className={mudou ? 'btn-primary h-9' : 'btn-ghost h-9'}
          disabled={!mudou || !histOk || salvando}
          onClick={() => onSalvar({ lote_numero: lote, hist_code: hist.trim() })}
        >
          {salvando ? 'Salvando…' : 'Salvar cabeçalho'}
        </button>
        <button
          className="btn-ghost btn-sm h-9"
          disabled={!histOk}
          onClick={() => onAplicarHist(hist.trim())}
          title="Põe este código de histórico em todos os lançamentos ativos (depois é só salvar)"
        >
          Aplicar o histórico em todos
        </button>
      </div>
    </div>
  );
}
