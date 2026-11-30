import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { Planilha } from '@/lib/types';
import { FileDrop } from '@/components/FileDrop';
import { IconRaio, IconSetaDireita, IconSetaEsquerda, Spinner } from '@/components/icons';
import { Ajuda, Carregando, Etapas, PageHeader, PassoAjuda, Secao } from '@/components/ui';
import { ETAPAS_PERSONALIZADA } from '@/lib/etapas';
import { useClients } from '@/features/clients/api';
import { useImportarPersonalizada, useLerPlanilhaPersonalizada } from './api';
import {
  SEM_COLUNAS_P,
  colunasIniciaisP,
  colunasProntas,
  colunasQueCabemP,
  lerLinhasP,
  mapeamentoFinalP,
  resumirP,
  temDescricao,
  type ColunasP,
  type ResumoP,
} from './colunas';
import { chaveDescricao } from './descricao';
import { GradeColunas } from './GradeColunas';

function mensagem(err: unknown): string | null {
  if (!err) return null;
  if (!(err instanceof ApiError)) return String(err);
  const campos = (err.details as { fieldErrors?: Record<string, string[]>; formErrors?: string[] } | undefined) ?? {};
  const extra = [
    ...(campos.formErrors ?? []),
    ...Object.entries(campos.fieldErrors ?? {}).map(([k, v]) => `${k}: ${v.join(', ')}`),
  ].join('; ');
  return extra ? `${err.message} (${extra})` : err.message;
}

/**
 * Nova importação personalizada: planilha Excel com as colunas escolhidas na
 * mão. Aqui não existe conta de banco — na Revisão o operador digita a conta
 * de débito e a de crédito, pelas descrições da planilha.
 */
export function PersonalizadaImportPage() {
  const navigate = useNavigate();
  const { data: clients, isLoading: carregandoClientes } = useClients({ ativo: 'true' });
  const lerMut = useLerPlanilhaPersonalizada();
  const importarMut = useImportarPersonalizada();

  const [clientId, setClientId] = useState('');
  const [lote, setLote] = useState(1);
  const [hist, setHist] = useState('');
  const histTocado = useRef(false);
  const [file, setFile] = useState<File | null>(null);

  const [etapa, setEtapa] = useState<'dados' | 'colunas'>('dados');
  const [lida, setLida] = useState<{ file: File; planilha: Planilha } | null>(null);
  const [colunas, setColunas] = useState<ColunasP>(SEM_COLUNAS_P);
  const [origemColunas, setOrigemColunas] = useState<'anterior' | 'cabecalho' | null>(null);
  const [invertidas, setInvertidas] = useState<ReadonlySet<number>>(new Set());

  const cliente = useMemo(() => clients?.find((c) => c.id === clientId), [clients, clientId]);
  // código de histórico: o padrão das saídas do cadastro, até o operador digitar outro
  useEffect(() => {
    if (cliente && !histTocado.current) setHist(cliente.hist_code_saida);
  }, [cliente]);

  const planilha = lida?.planilha ?? null;
  const linhas = useMemo(() => (planilha ? lerLinhasP(planilha, colunas) : []), [planilha, colunas]);
  const resumo = useMemo(() => resumirP(linhas, invertidas, chaveDescricao), [linhas, invertidas]);
  const mapeamento = planilha ? mapeamentoFinalP(planilha.aba, colunas, linhas, invertidas) : null;

  const histOk = /^\d{1,6}$/.test(hist.trim());
  const dadosProntos = !!clientId && histOk && !!file;

  function escolherColunas(e: React.FormEvent) {
    e.preventDefault();
    if (!dadosProntos || !file) return;
    // voltou só pra mexer nos dados: a planilha já está lida, não perde as colunas
    if (lida?.file === file) {
      setEtapa('colunas');
      return;
    }
    lerMut.mutate(
      { file, client_id: clientId },
      {
        onSuccess: (r) => {
          const ini = colunasIniciaisP(r.planilha, r.mapeamento_anterior);
          setLida({ file, planilha: r.planilha });
          setColunas(ini.colunas);
          setOrigemColunas(ini.origem);
          setInvertidas(new Set());
          importarMut.reset();
          setEtapa('colunas');
        },
      },
    );
  }

  function trocarAba(aba: number) {
    if (!lida) return;
    lerMut.mutate(
      { file: lida.file, aba },
      {
        onSuccess: (r) => {
          setLida({ file: lida.file, planilha: r.planilha });
          // abas mensais costumam ter o mesmo layout: se a escolha atual ainda lê
          // lançamentos na aba nova, fica; senão vale o cabeçalho da aba nova
          const mantidas = colunasQueCabemP(colunas, r.planilha.colunas);
          const serve =
            colunasProntas(mantidas) && lerLinhasP(r.planilha, mantidas).some((l) => l.situacao === 'entra');
          if (serve) {
            setColunas(mantidas);
          } else {
            const ini = colunasIniciaisP(r.planilha, null);
            setColunas(ini.colunas);
            setOrigemColunas(ini.origem);
          }
          setInvertidas(new Set());
        },
      },
    );
  }

  function inverter(n: number) {
    setInvertidas((antes) => {
      const s = new Set(antes);
      if (s.has(n)) s.delete(n);
      else s.add(n);
      return s;
    });
  }

  function importar() {
    if (!lida || !mapeamento || !resumo.lancamentos) return;
    importarMut.mutate(
      { file: lida.file, client_id: clientId, lote_numero: lote, hist_code: hist.trim(), mapeamento },
      {
        onSuccess: (r) =>
          navigate(`/personalizadas/revisao/${r.importacao.id}`, { state: { avisos: r.warnings, recemImportada: true } }),
      },
    );
  }

  if (etapa === 'colunas' && lida && planilha) {
    const falta = [
      colunas.data == null && 'Data',
      colunas.valor == null && 'Valor',
      !temDescricao(colunas) && 'descrição (Histórico, Conta Débito ou Conta Crédito)',
    ].filter((x): x is string => !!x);
    const podeImportar = !!mapeamento && resumo.lancamentos > 0 && !importarMut.isPending && !lerMut.isPending;
    const erro = mensagem(importarMut.error) ?? mensagem(lerMut.error);

    return (
      <section className="space-y-5">
        <PageHeader
          titulo="Escolha as colunas"
          descricao={
            <>
              <span className="font-semibold text-slate-700">{cliente?.razao_social ?? 'cliente'}</span> · {lida.file.name}
            </>
          }
          acoes={
            <>
              <button className="btn-ghost" onClick={() => setEtapa('dados')} disabled={importarMut.isPending}>
                <IconSetaEsquerda className="h-4 w-4" />
                Voltar
              </button>
              <button className="btn-primary" onClick={importar} disabled={!podeImportar}>
                {importarMut.isPending ? <Spinner /> : <IconRaio className="h-4 w-4" />}
                {importarMut.isPending
                  ? 'Importando…'
                  : `Importar ${resumo.lancamentos} lançamento${resumo.lancamentos === 1 ? '' : 's'}`}
              </button>
            </>
          }
        >
          <Etapas etapas={ETAPAS_PERSONALIZADA} atual={1} />
        </PageHeader>

        <div className="card space-y-2 p-5 text-sm text-slate-600">
          {planilha.abas.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 pb-1">
              <label className="font-semibold text-slate-700" htmlFor="aba-planilha-p">
                Aba da planilha
              </label>
              <select
                id="aba-planilha-p"
                className="input w-auto"
                value={planilha.aba}
                disabled={lerMut.isPending}
                onChange={(e) => trocarAba(Number(e.target.value))}
              >
                {planilha.abas.map((a, i) => (
                  <option key={i} value={i}>
                    {a.nome}
                    {a.oculta ? ' (oculta)' : ''}
                  </option>
                ))}
              </select>
              {lerMut.isPending && <Carregando texto="Lendo a aba…" />}
            </div>
          )}
          <p>
            Em cada coluna, diga o que ela é: <b>Data</b>, <b>Valor</b>, <b>Histórico</b>, <b>Conta Débito</b> ou{' '}
            <b>Conta Crédito</b>. As colunas de <b>Conta Débito</b> e <b>Conta Crédito</b> são as que trazem a{' '}
            <b>descrição</b> de cada lado (ex.: a despesa e o fornecedor): é por elas que você digita as contas
            contábeis na próxima tela. A mesma coluna pode ser conta e histórico ao mesmo tempo.
          </p>
          <p>
            Linhas sem data ou sem valor (cabeçalho, títulos, totais) ficam de fora sozinhas. O valor entra sempre
            positivo: quem decide débito e crédito são as contas que você digitar.
          </p>
          {origemColunas === 'anterior' && (
            <p className="alert alert-success">
              Colunas da última importação deste cliente — confira se a planilha continua do mesmo jeito.
            </p>
          )}
          {origemColunas === 'cabecalho' && (
            <p className="alert alert-success">
              Data, Valor e Histórico sugeridos pelo cabeçalho da planilha — confira e marque as colunas de Conta
              Débito e Conta Crédito.
            </p>
          )}
        </div>

        <ResumoDaPlanilha resumo={resumo} falta={falta} colunas={colunas} />

        {planilha.truncado && (
          <p className="alert alert-warn">
            A aba tem {planilha.total_linhas.toLocaleString('pt-BR')} linhas preenchidas — a prévia mostra só as
            primeiras {planilha.linhas.length.toLocaleString('pt-BR')}. O limite é 10.000 lançamentos por importação.
          </p>
        )}
        {erro && <p className="alert alert-error">{erro}</p>}

        <GradeColunas
          planilha={planilha}
          colunas={colunas}
          onColunas={setColunas}
          linhas={linhas}
          invertidas={invertidas}
          onInverter={inverter}
        />
      </section>
    );
  }

  const erro = mensagem(lerMut.error);
  return (
    <section className="space-y-6">
      <PageHeader
        titulo="Nova importação personalizada"
        descricao="Planilha em que você decide a conta de débito e a de crédito de cada lançamento. Aqui não entra conta de banco."
      >
        <Etapas etapas={ETAPAS_PERSONALIZADA} atual={0} />
      </PageHeader>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <form onSubmit={escolherColunas} className="card animate-fade-up space-y-7 p-6 sm:p-7">
          <Secao numero={1} titulo="Cliente e parâmetros do Domínio">
            <div>
              <label className="label" htmlFor="p-cliente">
                Cliente
              </label>
              <select
                id="p-cliente"
                className="input"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                disabled={carregandoClientes}
                required
              >
                <option value="">{carregandoClientes ? 'Carregando…' : 'Selecione o cliente…'}</option>
                {clients?.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.razao_social} — Domínio {c.dominio_code}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:max-w-md">
              <div>
                <label className="label" htmlFor="p-lote">
                  Lote (Domínio)
                </label>
                <input
                  id="p-lote"
                  className="input input-mono"
                  type="number"
                  min={0}
                  value={lote}
                  onChange={(e) => setLote(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="label" htmlFor="p-hist" title="Código de histórico do Domínio usado nos lançamentos">
                  Cód. histórico
                </label>
                <input
                  id="p-hist"
                  className="input input-mono"
                  inputMode="numeric"
                  value={hist}
                  onChange={(e) => {
                    histTocado.current = true;
                    setHist(e.target.value);
                  }}
                  placeholder="ex: 186"
                  required
                />
              </div>
            </div>
            <p className="hint">
              O código de histórico vale pra todos os lançamentos da planilha; dá pra trocar linha a linha na revisão.
            </p>
          </Secao>

          <div className="divider" />

          <Secao numero={2} titulo="Planilha">
            <FileDrop
              file={file}
              onFile={setFile}
              accept=".xls,.xlsx,.xlsm"
              titulo="Arraste a planilha aqui ou clique para escolher"
              formatos="XLS ou XLSX"
            />
          </Secao>

          {erro && <p className="alert alert-error">{erro}</p>}

          <div className="flex justify-end">
            <button type="submit" className="btn-primary sm:min-w-[12rem]" disabled={!dadosProntos || lerMut.isPending}>
              {lerMut.isPending && <Spinner />}
              {lerMut.isPending ? 'Lendo a planilha…' : 'Escolher as colunas'}
              {!lerMut.isPending && <IconSetaDireita className="h-4 w-4" />}
            </button>
          </div>
        </form>

        <Ajuda>
          <PassoAjuda n={1}>Escolha o cliente e arraste a planilha (XLS ou XLSX). Só planilha entra aqui.</PassoAjuda>
          <PassoAjuda n={2}>
            Diga qual coluna é a <b>data</b>, o <b>valor</b>, o <b>histórico</b> e as descrições da <b>conta débito</b>{' '}
            e da <b>conta crédito</b>.
          </PassoAjuda>
          <PassoAjuda n={3}>
            Na revisão, digite a conta contábil de cada descrição — do lado do débito e do lado do crédito.
          </PassoAjuda>
          <PassoAjuda n={4}>
            O que você digitar fica na memória: a próxima planilha do cliente já vem com as contas preenchidas.
          </PassoAjuda>
          <p className="text-[13px]">A conta bancária não é usada neste módulo, e o saldo do cliente não muda.</p>
        </Ajuda>
      </div>
    </section>
  );
}

function ResumoDaPlanilha({ resumo, falta, colunas }: { resumo: ResumoP; falta: string[]; colunas: ColunasP }) {
  if (falta.length) {
    return (
      <p className="alert alert-warn">Falta escolher a coluna de {falta.join(', ').replace(/, ([^,]*)$/, ' e $1')}.</p>
    );
  }
  const f = resumo.fora;
  const motivos = [
    f.semData > 0 && `${f.semData} sem data (cabeçalho, títulos…)`,
    f.semValor > 0 && `${f.semValor} sem valor`,
    f.zero > 0 && `${f.zero} com valor zero`,
    f.saldo > 0 && `${f.saldo} de saldo/total`,
    f.tiradas > 0 && `${f.tiradas} tirada${f.tiradas > 1 ? 's' : ''} por você`,
  ].filter(Boolean);

  return (
    <div className="card grid grid-cols-2 gap-x-8 gap-y-3 p-5 text-sm sm:grid-cols-4">
      <Info label="Lançamentos" value={String(resumo.lancamentos)} />
      <Info
        label="Período"
        value={resumo.inicio && resumo.fim ? `${formatDate(resumo.inicio)} a ${formatDate(resumo.fim)}` : '—'}
      />
      <Info
        label="Descrições no débito"
        value={colunas.debito == null ? 'sem coluna' : String(resumo.descricoesDebito)}
      />
      <Info
        label="Descrições no crédito"
        value={colunas.credito == null ? 'sem coluna' : String(resumo.descricoesCredito)}
      />
      {(colunas.debito == null || colunas.credito == null) && (
        <p className="col-span-full text-xs text-slate-500">
          Sem coluna de {colunas.debito == null ? 'Conta Débito' : 'Conta Crédito'}
          {colunas.debito == null && colunas.credito == null ? ' nem de Conta Crédito' : ''}: você digita essa conta
          direto nos lançamentos, na revisão.
        </p>
      )}
      {motivos.length > 0 && (
        <p className="col-span-full text-xs text-slate-500">
          Ficam de fora {f.total} linha{f.total > 1 ? 's' : ''}: {motivos.join(' · ')}.
        </p>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-0.5 font-display font-semibold tabular-nums text-slate-800">{value}</p>
    </div>
  );
}
