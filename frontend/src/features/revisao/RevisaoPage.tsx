import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BuscaHistorico, ResultadoBusca } from '@/components/BuscaHistorico';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Paginacao, usePaginacao } from '@/components/Paginacao';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { IconDownload, IconSalvar, IconSetaEsquerda, Spinner } from '@/components/icons';
import { BarraAcoes, BarraProgresso, Carregando, ErroCarregar, Etapas, Kbd, Metrica, PageHeader, Segmented, Vazio } from '@/components/ui';
import { ETAPAS_IMPORTACAO } from '@/lib/etapas';
import { useToast } from '@/lib/toast';
import { useAtalhoSalvar } from '@/lib/useAtalhoSalvar';
import { ApiError } from '@/lib/api';
import { criterioEmTexto, normalizarBusca, useBuscaHistorico } from '@/lib/buscaHistorico';
import { formatDate, formatMoney } from '@/lib/format';
import type { Transaction } from '@/lib/types';
import {
  type SaldoDoCliente,
  useGenerateDominio,
  useSaveTransactions,
  useStatement,
  useUpdateStatementHeader,
} from '@/features/statements/api';
import { SaldoReconciliacao } from '@/features/statements/SaldoReconciliacao';
import { ReimportarExtrato } from '@/features/statements/ReimportarExtrato';
import { useClassificacoes } from '@/features/classificacao/api';
import { transferenciaDoPar } from '@/features/classificacao/regraSistema';
import { AvisoSistemaAlterou } from '@/features/classificacao/sistema';
import { type AlvoEmMassa, BulkBar, type CamposEmMassa } from './BulkBar';
import { TransactionRow } from './TransactionRow';
import { type RowDraft, useRevisaoDraft } from './useRevisaoDraft';

type Filter = 'todas' | 'entrada' | 'saida' | 'pendentes' | 'conferir' | 'inativadas';

/** O que gerar o arquivo fez com o saldo do cadastro do cliente, em uma frase. */
function textoSaldoDoCliente(s: SaldoDoCliente | null): string | null {
  if (!s) return null;
  const valor = s.valor === null ? '' : formatMoney(Math.round(s.valor * 100));
  if (s.situacao === 'atualizado') {
    return `Saldo do cliente agora é ${valor}: é o saldo inicial do próximo extrato.`;
  }
  if (s.situacao === 'mantido') {
    return `O saldo do cliente continua ${valor}: ele já vem de um extrato mais novo${s.ate ? ` (até ${formatDate(s.ate)})` : ''}.`;
  }
  return 'O saldo do cliente NÃO foi atualizado — confira o saldo no cadastro antes da próxima importação.';
}

export function RevisaoPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error } = useStatement(id);
  const save = useSaveTransactions(id);
  const header = useUpdateStatementHeader(id);
  const gerar = useGenerateDominio(id);
  const [filter, setFilter] = useState<Filter>('saida');
  const [confirmSair, setConfirmSair] = useState(false);
  const toast = useToast();

  const transactions = useMemo(() => data?.transactions ?? [], [data]);
  const { get, patchRow, patchMany, reset, changes, isDirty } = useRevisaoDraft(transactions);

  // extratos que vieram do módulo Classificação trazem a categoria de cada
  // lançamento — mostra o nome como contexto pra escolher a conta contábil.
  const clientId = data?.statement.client_id;
  const { data: entradasClassif } = useClassificacoes(clientId, 'entrada');
  const { data: saidasClassif } = useClassificacoes(clientId, 'saida');
  const classificacaoPorId = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of [...(entradasClassif ?? []), ...(saidasClassif ?? [])]) m.set(c.id, c.nome);
    return m;
  }, [entradasClassif, saidasClassif]);

  // avisa antes de fechar a aba/atualizar com alterações não salvas
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const stats = useMemo(() => {
    let pend = 0;
    let prontos = 0;
    let inut = 0;
    let conferir = 0;
    let entradas = 0;
    let saidas = 0;
    for (const t of transactions) {
      const d = get(t.id);
      if (d.ignorado) inut++;
      else {
        if (t.direction === 'entrada') entradas++;
        else saidas++;
        // transferência entre contas: a conta é automática (ou nem entra no arquivo)
        if (transferenciaDoPar(t) || (d.conta_contabil.trim() && d.hist_code.trim())) {
          prontos++;
          if (t.origem_preenchimento === 'conferir') conferir++;
        } else pend++;
      }
    }
    return { pend, prontos, inut, conferir, entradas, saidas, ativos: transactions.length - inut };
  }, [transactions, get]);

  // busca pelo histórico do extrato: vale junto com a aba (Saídas + "pix" = as saídas de PIX)
  const busca = useBuscaHistorico(transactions);
  const { buscarIguais } = busca;

  // extrato do Classificações: filtrar pela classificação do cliente no lugar do histórico
  // (2026-12-11: "filtro classificação, coloco a conta e histórico e complemento e aplico em lote")
  const [buscarEm, setBuscarEm] = useState<'extrato' | 'classificacao'>('extrato');
  const [classifFiltro, setClassifFiltro] = useState('');
  const classifsDoExtrato = useMemo(() => {
    const m = new Map<string, { id: string; nome: string; direction: string; qtd: number }>();
    for (const t of transactions) {
      if (!t.classificacao_id) continue;
      const c = m.get(t.classificacao_id) ?? {
        id: t.classificacao_id,
        nome: classificacaoPorId.get(t.classificacao_id) ?? 'classificação sem nome',
        direction: t.direction,
        qtd: 0,
      };
      c.qtd += 1;
      m.set(t.classificacao_id, c);
    }
    return [...m.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [transactions, classificacaoPorId]);
  const porClassificacao = classifsDoExtrato.length > 0 && buscarEm === 'classificacao';
  const classifEscolhida = porClassificacao ? classifsDoExtrato.find((c) => c.id === classifFiltro) : undefined;
  const filtroAtivo = porClassificacao ? !!classifEscolhida : busca.ativa;
  const criterioFiltro = classifEscolhida
    ? `classificação ${classifEscolhida.nome}`
    : !porClassificacao && busca.ativa
      ? `histórico ${criterioEmTexto(busca)}`
      : '';

  const naBusca = useMemo(() => {
    if (porClassificacao) return classifFiltro ? transactions.filter((t) => t.classificacao_id === classifFiltro) : transactions;
    return transactions.filter(busca.combina);
  }, [transactions, busca.combina, porClassificacao, classifFiltro]);

  // histórico idêntico em mais de um lançamento → botão "N iguais" na linha, que filtra os idênticos
  const iguaisPorHistorico = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of transactions) {
      const k = normalizarBusca(t.descricao_raw);
      if (k) m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [transactions]);
  const filtrarIguais = useCallback(
    (descricao: string) => {
      setBuscarEm('extrato');
      buscarIguais(descricao);
    },
    [buscarIguais],
  );

  const shown = useMemo(() => {
    return naBusca.filter((t) => {
      const d = get(t.id);
      if (filter === 'todas') return true;
      if (filter === 'inativadas') return d.ignorado;
      if (filter === 'pendentes')
        return !d.ignorado && !transferenciaDoPar(t) && !(d.conta_contabil.trim() && d.hist_code.trim());
      if (filter === 'conferir') return !d.ignorado && t.origem_preenchimento === 'conferir';
      return !d.ignorado && t.direction === filter;
    });
  }, [naBusca, get, filter]);

  const encontradosAtivos = useMemo(
    () => (filtroAtivo ? shown.filter((t) => !get(t.id).ignorado).length : 0),
    [filtroAtivo, shown, get],
  );

  const pag = usePaginacao(
    shown,
    'revisao',
    `${filter}|${porClassificacao ? `c:${classifFiltro}` : `${busca.modo}|${busca.termo}`}`,
  );

  // Ctrl+S salva (o mesmo que o botão "Salvar")
  useAtalhoSalvar(() => onSave());

  if (isLoading) return <Carregando texto="Carregando a importação…" className="py-10" />;
  if (error || !data) return <ErroCarregar erro={error} padrao="Importação não encontrada" />;

  const st = data.statement;
  const complementoModo = st.complemento_modo ?? 'extrato';
  const saldoInicial = Number(st.saldo_inicial ?? 0) || 0;

  /** Lançamentos ativos que uma ação em massa alcança: uma direção inteira ou o que o filtro mostra na tela. */
  function linhasDoAlvo(alvo: AlvoEmMassa): Transaction[] {
    const base = alvo === 'busca' ? shown : transactions.filter((t) => t.direction === alvo);
    return base.filter((t) => !get(t.id).ignorado);
  }

  /**
   * Ação em massa com aviso e "desfazer": só mexe na tela (o rascunho), como
   * digitar linha a linha — grava ao salvar. O desfazer volta só os campos que
   * a ação mudou, nas linhas que ela mudou.
   */
  function emMassa(linhas: Transaction[], patch: Partial<RowDraft>, texto: string) {
    if (!linhas.length) return;
    const campos = Object.keys(patch) as (keyof RowDraft)[];
    const antes = new Map(linhas.map((t) => [t.id, get(t.id)]));
    patchMany((t) => antes.has(t.id), patch);
    toast({
      texto,
      detalhe: 'Confira na tabela e salve para gravar.',
      duracao: 8000, // tempo de ler e, se for o caso, desfazer
      acao: {
        label: 'Desfazer',
        onClick: () => {
          for (const [idLinha, d] of antes) {
            patchRow(idLinha, Object.fromEntries(campos.map((c) => [c, d[c]])) as Partial<RowDraft>);
          }
        },
      },
    });
  }

  const qtdLancamentos = (n: number) => `${n} ${n === 1 ? 'lançamento' : 'lançamentos'}`;

  /** Conta, cód. histórico e complemento de uma vez; o que veio vazio não muda. */
  function applyCampos(alvo: AlvoEmMassa, c: CamposEmMassa) {
    const linhas = linhasDoAlvo(alvo);
    const patch: Partial<RowDraft> = {
      ...(c.conta ? { conta_contabil: c.conta } : {}),
      ...(c.hist ? { hist_code: c.hist } : {}),
      ...(c.complemento ? { hist_complemento: c.complemento } : {}),
    };
    const oQue = [
      c.conta && `conta ${c.conta}`,
      c.hist && `cód. histórico ${c.hist}`,
      c.complemento && `complemento “${c.complemento}”`,
    ].filter(Boolean);
    emMassa(linhas, patch, `Aplicado em ${qtdLancamentos(linhas.length)}: ${oQue.join(' · ')}`);
  }

  /** Escolheu uma classificação no filtro: se a aba é do outro sentido, vai pra aba dela. */
  function escolherClassificacao(idClassif: string) {
    setClassifFiltro(idClassif);
    const c = classifsDoExtrato.find((x) => x.id === idClassif);
    if (c && (filter === 'entrada' || filter === 'saida') && c.direction !== filter) setFilter(c.direction as Filter);
  }
  function bulkIgnore(alvo: AlvoEmMassa | 'reativar') {
    if (alvo === 'reativar') {
      const linhas = transactions.filter((t) => get(t.id).ignorado);
      emMassa(linhas, { ignorado: false }, `${qtdLancamentos(linhas.length)} reativado(s)`);
      return;
    }
    const linhas = linhasDoAlvo(alvo);
    emMassa(linhas, { ignorado: true }, `${qtdLancamentos(linhas.length)} inativado(s)`);
  }

  function onSave() {
    if (!isDirty || save.isPending) return;
    const n = changes.length;
    save.mutate(changes, {
      onSuccess: () =>
        toast({ texto: 'Alterações salvas', detalhe: `${n} lançamento(s) atualizado(s) — a memória do cliente já aprendeu.` }),
    });
  }

  function gerarArquivo() {
    gerar.mutate(undefined, {
      onSuccess: (r) =>
        toast({
          texto: 'Arquivo do Domínio gerado',
          detalhe: [
            `${r.filename} · ${r.linhas} linhas — importe em Utilitários → Importação → Lançamentos contábeis em lote.`,
            textoSaldoDoCliente(r.saldo),
          ]
            .filter(Boolean)
            .join(' '),
          duracao: 10000,
        }),
    });
  }

  const saveErr =
    save.error instanceof ApiError ? save.error.message : save.error ? String(save.error) : null;

  const gerarErr =
    gerar.error instanceof ApiError
      ? gerar.error.message +
        (gerar.error.details && typeof gerar.error.details === 'object' && 'ordens' in gerar.error.details
          ? ` (linhas ${(gerar.error.details as { ordens: number[] }).ordens.map((o) => o + 1).join(', ')})`
          : '')
      : gerar.error
        ? String(gerar.error)
        : null;

  const podeGerar = !isDirty && stats.pend === 0 && stats.ativos > 0 && !gerar.isPending;

  const sair = () => (isDirty ? setConfirmSair(true) : navigate('/historico'));

  return (
    <section className="space-y-5">
      <PageHeader
        titulo="Revisão das contas"
        descricao={
          <>
            <span className="font-semibold text-slate-700">{st.client?.razao_social ?? 'cliente'}</span> · {st.arquivo_nome} ·{' '}
            {st.period_start && st.period_end
              ? `${formatDate(st.period_start)} a ${formatDate(st.period_end)}`
              : 'sem período'}
          </>
        }
        acoes={
          <>
            <button className="btn-ghost" onClick={sair}>
              <IconSetaEsquerda className="h-4 w-4" />
              Voltar
            </button>
            <ReimportarExtrato
              statementId={id}
              qtd={transactions.length}
              as="button"
              excel={!!st.excel_mapeamento}
              aprovado={!!st.aprovado_em}
            />
          </>
        }
      >
        <Etapas etapas={ETAPAS_IMPORTACAO} atual={st.status === 'gerado' ? 4 : 2} />
      </PageHeader>

      {st.erro_msg && <p className="alert alert-error">{st.erro_msg}</p>}
      <AvisoSistemaAlterou st={st} ehCliente={false} />
      {saveErr && <p className="alert alert-error">{saveErr}</p>}
      {stats.conferir > 0 && (
        <p className="alert alert-warn">
          {stats.conferir} lançamento(s) preenchido(s) pela memória, mas a descrição já teve outras
          contas — confira o filtro "Conferir".
        </p>
      )}

      {/* progresso */}
      <div className="card p-5">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-5">
          <Metrica rotulo="Ativos" valor={stats.ativos} tom="brand" />
          <Metrica rotulo="Prontos" valor={stats.prontos} tom="green" />
          <Metrica rotulo="Pendentes" valor={stats.pend} tom={stats.pend ? 'amber' : undefined} />
          <Metrica rotulo="Conferir" valor={stats.conferir} tom={stats.conferir ? 'amber' : undefined} />
          <Metrica rotulo="Inativados" valor={stats.inut} />
        </div>
        <div className="mt-4 flex items-center gap-3">
          <BarraProgresso feito={stats.prontos} total={stats.ativos} rotulo="Lançamentos prontos" />
          <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-500">
            {stats.ativos ? Math.round((stats.prontos / stats.ativos) * 100) : 0}% pronto
          </span>
        </div>
      </div>

      {/* cabeçalho e conferência lado a lado, da mesma altura; ações em massa embaixo, de ponta a ponta */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <HeaderForm
          st={{
            banco_conta_contabil: st.banco_conta_contabil ?? '',
            hist_code_entrada: st.hist_code_entrada,
            hist_code_saida: st.hist_code_saida,
            lote_numero: st.lote_numero,
          }}
          onSave={(f) => header.mutate(f, { onSuccess: () => toast({ texto: 'Cabeçalho salvo' }) })}
          saving={header.isPending}
        />
        <SaldoReconciliacao
          transactions={transactions}
          saldoInicial={saldoInicial}
          onSaldoInicial={(v) => header.mutate({ saldo_inicial: v.toFixed(2) })}
        />
      </div>

      <BulkBar
        onApply={applyCampos}
        onIgnore={bulkIgnore}
        contagem={{ saida: stats.saidas, entrada: stats.entradas, busca: encontradosAtivos }}
        filtroAtivo={filtroAtivo}
        criterioFiltro={criterioFiltro}
        inativados={stats.inut}
        complementoModo={complementoModo}
        onComplementoModo={(m) => header.mutate({ complemento_modo: m })}
        savingModo={header.isPending}
      />

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <Segmented
          label="Filtrar lançamentos"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'saida', label: 'Saídas' },
            { value: 'entrada', label: 'Entradas' },
            { value: 'pendentes', label: 'Pendentes', count: stats.pend },
            ...(stats.conferir ? [{ value: 'conferir' as Filter, label: 'Conferir', count: stats.conferir }] : []),
            { value: 'inativadas', label: 'Inativadas', count: stats.inut },
            { value: 'todas', label: 'Todas', count: transactions.length },
          ]}
        />
        {classifsDoExtrato.length > 0 && (
          <Segmented
            label="Buscar em"
            value={buscarEm}
            onChange={setBuscarEm}
            options={[
              { value: 'extrato', label: 'Extrato', title: 'Buscar no histórico do extrato' },
              { value: 'classificacao', label: 'Classificação', title: 'Filtrar pela classificação que o cliente escolheu' },
            ]}
          />
        )}
        {porClassificacao ? (
          <select
            className="input h-10 w-full md:w-auto md:min-w-[18rem] md:max-w-md md:flex-1"
            aria-label="Filtrar pela classificação do cliente"
            value={classifFiltro}
            onChange={(e) => escolherClassificacao(e.target.value)}
          >
            <option value="">todas as classificações</option>
            {classifsDoExtrato.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} · {c.direction === 'entrada' ? 'entrada' : 'saída'} ({c.qtd})
              </option>
            ))}
          </select>
        ) : (
          <BuscaHistorico busca={busca} className="w-full md:w-auto md:min-w-[18rem] md:max-w-md md:flex-1" />
        )}
        <p className="ml-auto hidden items-center gap-1.5 text-xs text-slate-500 lg:flex">
          <Kbd>Ctrl</Kbd>
          <Kbd>S</Kbd> salva as alterações
        </p>
      </div>

      <ResultadoBusca
        busca={busca}
        nestaAba={shown.length}
        emTodas={naBusca.length}
        onVerTodas={filter === 'todas' ? undefined : () => setFilter('todas')}
        filtro={
          porClassificacao
            ? {
                ativo: filtroAtivo,
                descricao: criterioFiltro,
                onLimpar: () => setClassifFiltro(''),
                textoLimpar: 'todas as classificações',
              }
            : undefined
        }
      />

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
              <th className="px-2 py-2">Histórico do extrato</th>
              <th className="px-2 py-2 text-right">Valor</th>
              <th className="px-2 py-2">Tipo</th>
              <th className="px-2 py-2">Classificação</th>
              <th className="px-2 py-2">Conta contábil</th>
              <th className="px-2 py-2">Cód. hist.</th>
              <th className="px-2 py-2">Complemento</th>
              <th className="px-2 py-2">No arquivo →</th>
              <th className="px-2 py-2 text-center">Memória</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {pag.daPagina.map((txn: Transaction) => (
              <TransactionRow
                key={txn.id}
                txn={txn}
                draft={get(txn.id)}
                onPatch={(p) => patchRow(txn.id, p)}
                complementoModo={complementoModo}
                classificacaoNome={txn.classificacao_id ? classificacaoPorId.get(txn.classificacao_id) : null}
                buscaTermo={porClassificacao ? '' : busca.termo}
                buscaModo={busca.modo}
                iguais={iguaisPorHistorico.get(normalizarBusca(txn.descricao_raw)) ?? 0}
                onIguais={filtrarIguais}
              />
            ))}
          </tbody>
        </table>
        {shown.length === 0 &&
          (filtroAtivo ? (
            <Vazio
              titulo="Nenhum lançamento encontrado"
              texto={`Nenhum lançamento com ${criterioFiltro}${filter === 'todas' ? '' : ' nesta aba'}.`}
              acao={
                <div className="flex flex-wrap justify-center gap-2">
                  {filter !== 'todas' && naBusca.length > 0 && (
                    <button type="button" className="btn-primary btn-sm" onClick={() => setFilter('todas')}>
                      Ver em Todas ({naBusca.length})
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => (porClassificacao ? setClassifFiltro('') : busca.setTexto(''))}
                  >
                    {porClassificacao ? 'Todas as classificações' : 'Limpar busca'}
                  </button>
                </div>
              }
            />
          ) : (
            <Vazio titulo="Nenhum lançamento neste filtro" texto="Troque o filtro acima para ver os outros lançamentos." />
          ))}
      </TabelaRolavel>

      <Paginacao
        pagina={pag.pagina}
        paginas={pag.paginas}
        porPagina={pag.porPagina}
        total={pag.total}
        onPagina={pag.setPagina}
        onPorPagina={pag.setPorPagina}
      />

      {gerarErr && <p className="alert alert-error">{gerarErr}</p>}
      {gerar.isSuccess && gerar.data && (
        <p className="alert alert-success">
          Arquivo <span className="font-mono">{gerar.data.filename}</span> gerado ({gerar.data.linhas}{' '}
          linhas) e baixado. Importe no Domínio: Utilitários → Importação → Lançamentos contábeis em
          lote.
          {gerar.data.saldo && gerar.data.saldo.situacao !== 'erro' && (
            <> {textoSaldoDoCliente(gerar.data.saldo)}</>
          )}
        </p>
      )}
      {gerar.isSuccess && gerar.data?.saldo?.situacao === 'erro' && (
        <p className="alert alert-warn">{textoSaldoDoCliente(gerar.data.saldo)}</p>
      )}

      <BarraAcoes
        status={
          isDirty ? (
            <span className="flex items-center gap-2 font-semibold text-amber-700">
              <span className="h-2 w-2 animate-pulse rounded-full bg-amber-500" />
              {changes.length} alteração(ões) não salva(s) — salve antes de gerar o arquivo.
            </span>
          ) : stats.pend > 0 ? (
            `${stats.pend} lançamento(s) ainda sem conta contábil ou código de histórico.`
          ) : (
            <span className="flex items-center gap-2 font-semibold text-green-700">
              <span className="h-2 w-2 rounded-full bg-green-500" />
              Pronto: {stats.ativos} lançamento(s) ativo(s).
            </span>
          )
        }
      >
        {isDirty && (
          <button className="btn-quiet" onClick={reset}>
            Descartar
          </button>
        )}
        <button className={isDirty ? 'btn-primary' : 'btn-ghost'} onClick={onSave} disabled={!isDirty || save.isPending} title="Salvar (Ctrl+S)">
          {save.isPending ? <Spinner /> : <IconSalvar className="h-4 w-4" />}
          {save.isPending ? 'Salvando…' : isDirty ? `Salvar (${changes.length})` : 'Salvo'}
        </button>
        <button
          className={isDirty ? 'btn-ghost' : 'btn-primary'}
          disabled={!podeGerar}
          title={
            isDirty
              ? 'Salve as alterações primeiro'
              : stats.pend > 0
                ? 'Classifique os lançamentos pendentes'
                : 'Gera o .txt no Leiaute Domínio'
          }
          onClick={gerarArquivo}
        >
          {gerar.isPending ? <Spinner /> : <IconDownload className="h-4 w-4" />}
          {gerar.isPending
            ? 'Gerando…'
            : st.status === 'gerado'
              ? 'Gerar de novo'
              : 'Gerar arquivo Domínio'}
        </button>
      </BarraAcoes>

      <ConfirmDialog
        open={confirmSair}
        title="Sair sem salvar?"
        message={`Você tem ${changes.length} alteração(ões) não salva(s). Se sair agora, elas se perdem.`}
        confirmLabel="Sair sem salvar"
        onConfirm={() => navigate('/historico')}
        onCancel={() => setConfirmSair(false)}
      />
    </section>
  );
}

function HeaderForm({
  st,
  onSave,
  saving,
}: {
  st: {
    banco_conta_contabil: string;
    hist_code_entrada: string;
    hist_code_saida: string;
    lote_numero: number;
  };
  onSave: (f: {
    banco_conta_contabil?: string;
    hist_code_entrada?: string;
    hist_code_saida?: string;
    lote_numero?: number;
  }) => void;
  saving: boolean;
}) {
  const [banco, setBanco] = useState(st.banco_conta_contabil);
  const [he, setHe] = useState(st.hist_code_entrada);
  const [hs, setHs] = useState(st.hist_code_saida);
  const [lote, setLote] = useState(st.lote_numero);

  // useState só pega o valor inicial no primeiro mount — se o cabeçalho ainda
  // não tinha conta/histórico quando a página abriu (ex: acabou de ser puxado
  // do módulo Classificação, com o fetch antigo em cache) e o refetch chega
  // um instante depois, resincroniza os campos com o valor que veio do servidor.
  useEffect(() => {
    setBanco(st.banco_conta_contabil);
    setHe(st.hist_code_entrada);
    setHs(st.hist_code_saida);
    setLote(st.lote_numero);
  }, [st.banco_conta_contabil, st.hist_code_entrada, st.hist_code_saida, st.lote_numero]);

  const dirty =
    banco !== st.banco_conta_contabil ||
    he !== st.hist_code_entrada ||
    hs !== st.hist_code_saida ||
    lote !== st.lote_numero;

  // Enter em qualquer campo salva, como o botão
  return (
    <form
      className="card flex flex-col p-5 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (!dirty || saving) return;
        onSave({
          banco_conta_contabil: banco,
          hist_code_entrada: he,
          hist_code_saida: hs,
          lote_numero: lote,
        });
      }}
    >
      <p className="card-title">Cabeçalho do Domínio</p>
      {/* 4 campos numa linha quando o card ocupa a largura toda; 2 × 2 ao lado da conferência */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-2">
        <Field label="Conta do banco">
          <input className="input input-mono h-10" value={banco} onChange={(e) => setBanco(e.target.value)} />
        </Field>
        <Field label="Lote Domínio">
          <input
            className="input input-mono h-10"
            type="number"
            value={lote}
            onChange={(e) => setLote(Number(e.target.value))}
          />
        </Field>
        <Field label="Hist. entrada">
          <input
            className="input input-mono h-10"
            inputMode="numeric"
            value={he}
            onChange={(e) => setHe(e.target.value)}
          />
        </Field>
        <Field label="Hist. saída">
          <input
            className="input input-mono h-10"
            inputMode="numeric"
            value={hs}
            onChange={(e) => setHs(e.target.value)}
          />
        </Field>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2 pt-4">
        {dirty && !saving && (
          <span className="flex items-center gap-2 text-xs font-semibold text-amber-700">
            <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
            Alterado — falta salvar
          </span>
        )}
        <button type="submit" className={dirty ? 'btn-primary' : 'btn-ghost'} disabled={!dirty || saving}>
          {saving ? 'Salvando…' : 'Salvar cabeçalho'}
        </button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col">
      <span className="field-label">{label}</span>
      {children}
    </label>
  );
}
