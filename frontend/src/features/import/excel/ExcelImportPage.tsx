import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '@/lib/api';
import { duplicado, ErroImportacao } from '@/features/statements/ErroImportacao';
import { travasDoErro, type RespostasTravas } from '@/features/statements/travas';
import { formatDate, formatMoney } from '@/lib/format';
import type { Planilha } from '@/lib/types';
import { FileDrop } from '@/components/FileDrop';
import { IconRaio, IconSetaDireita, IconSetaEsquerda, Spinner } from '@/components/icons';
import { Ajuda, Carregando, Etapas, PageHeader, PassoAjuda, Secao } from '@/components/ui';
import { ETAPAS_EXCEL } from '@/lib/etapas';
import { useCreateStatementExcel, useLerPlanilha, type ImportResult } from '@/features/statements/api';
import { useClassificacoes } from '@/features/classificacao/api';
import { useCabecalhoImportacao } from '../useCabecalhoImportacao';
import { CamposCabecalho, NotaContaBanco } from '../CamposCabecalho';
import { ResultadoImportacao } from '../ResultadoImportacao';
import { ContasDosBancos } from './ContasDosBancos';
import { ResultadoPorBanco } from './ResultadoPorBanco';
import { MapeamentoPlanilha } from './MapeamentoPlanilha';
import {
  MAX_BANCOS,
  SEM_COLUNAS,
  bancosDaImportacao,
  chaveDaClassificacao,
  classificacoesDaImportacao,
  colunasIniciais,
  colunasQueCabem,
  letraColuna,
  lerLinhas,
  mapeamentoFinal,
  resumir,
  type Colunas,
  type Resumo,
} from './planilha';

function mensagem(err: unknown): string | null {
  if (!err) return null;
  if (!(err instanceof ApiError)) return String(err);
  const campos = (err.details as { fieldErrors?: Record<string, string[]> } | undefined)?.fieldErrors;
  const extra = campos
    ? Object.entries(campos)
        .map(([k, v]) => `${k}: ${v.join(', ')}`)
        .join('; ')
    : '';
  return extra ? `${err.message} (${extra})` : err.message;
}

/**
 * Nova importação Excel — planilha de controle do próprio cliente. Separada da
 * importação de extrato (PDF/OFX/CSV): aqui nada é adivinhado, o operador diz
 * qual coluna é Data, Valor e Histórico — e, se a planilha tiver, a
 * Classificação de cada lançamento (vai pra coluna Classificação da Revisão;
 * nome que não está na lista própria do cliente entra nela). Com a coluna Banco,
 * o operador informa a conta contábil de cada banco (fica na memória do cliente)
 * e cada banco vira um extrato. Depois segue o fluxo normal (Revisão).
 */
export function ExcelImportPage() {
  const cab = useCabecalhoImportacao();
  const lerMut = useLerPlanilha();
  const createMut = useCreateStatementExcel();

  const [etapa, setEtapa] = useState<'dados' | 'colunas'>('dados');
  const [file, setFile] = useState<File | null>(null);
  const [lida, setLida] = useState<{ file: File; planilha: Planilha } | null>(null);
  /** o cliente das colunas e contas em tela: trocou de cliente, lê de novo */
  const [clienteLido, setClienteLido] = useState('');
  const [colunas, setColunas] = useState<Colunas>(SEM_COLUNAS);
  const [origemColunas, setOrigemColunas] = useState<'anterior' | 'cabecalho' | null>(null);
  const [invertidas, setInvertidas] = useState<ReadonlySet<number>>(new Set());
  const [result, setResult] = useState<ImportResult | null>(null);
  /** conta contábil por banco (chave do banco → conta); começa pela memória do cliente */
  const [contas, setContas] = useState<Record<string, string>>({});
  const [daMemoria, setDaMemoria] = useState<Record<string, string>>({});

  const planilha = lida?.planilha ?? null;
  const linhas = useMemo(() => (planilha ? lerLinhas(planilha, colunas) : []), [planilha, colunas]);
  const resumo = useMemo(() => resumir(linhas, invertidas), [linhas, invertidas]);
  const mapeamento = planilha ? mapeamentoFinal(planilha.aba, colunas, linhas, invertidas) : null;

  // coluna Banco: cada um precisa da conta contábil dele
  const bancos = useMemo(
    () => (colunas.banco == null ? null : bancosDaImportacao(linhas, invertidas)),
    [colunas.banco, linhas, invertidas],
  );
  // um banco só e ainda sem conta na memória: vale a conta do cabeçalho, que vem do cadastro do cliente
  const contaPadrao = bancos?.length === 1 ? cab.contaBanco.replace(/\D/g, '') : '';
  const contaDe = (chave: string) => contas[chave] ?? contaPadrao;
  const semConta = (bancos ?? []).filter((b) => !contaDe(b.chave));

  // coluna Classificação: quais nomes ainda não estão na lista do cliente (entram nela ao importar)
  const { data: listaDoCliente } = useClassificacoes(cab.clientId || undefined);
  const classificacoes = useMemo(
    () => (colunas.classificacao == null ? [] : classificacoesDaImportacao(linhas, invertidas)),
    [colunas.classificacao, linhas, invertidas],
  );
  const novas = useMemo(() => {
    if (!listaDoCliente) return null;
    const existentes = new Set(listaDoCliente.map((c) => chaveDaClassificacao(c.direction, c.nome)));
    return classificacoes.filter((c) => !existentes.has(c.chave));
  }, [listaDoCliente, classificacoes]);

  const bancosDemais = !!bancos && bancos.length > MAX_BANCOS;
  const contasProntas = bancos ? !semConta.length && !bancosDemais : !!cab.contaBanco.trim();

  function escolherColunas(e: React.FormEvent) {
    e.preventDefault();
    if (!cab.clientId || !file) return;
    // voltou só pra mexer no cabeçalho: a planilha já está lida, não perde as colunas
    if (lida?.file === file && clienteLido === cab.clientId) {
      setEtapa('colunas');
      return;
    }
    lerMut.mutate(
      { file, client_id: cab.clientId },
      {
        onSuccess: (r) => {
          const ini = colunasIniciais(r.planilha, r.mapeamento_anterior);
          setLida({ file, planilha: r.planilha });
          setClienteLido(cab.clientId);
          setColunas(ini.colunas);
          setOrigemColunas(ini.origem);
          setInvertidas(new Set());
          const memoria = Object.fromEntries((r.bancos ?? []).map((b) => [b.chave, b.conta_contabil]));
          setDaMemoria(memoria);
          setContas(memoria);
          createMut.reset();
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
          // Abas mensais costumam ter o mesmo layout: se a escolha atual ainda
          // lê lançamentos na aba nova, fica; senão vale o cabeçalho da aba nova.
          const mantidas = colunasQueCabem(colunas, r.planilha.colunas);
          const serve =
            mantidas.data != null &&
            mantidas.valor != null &&
            mantidas.historico.length > 0 &&
            lerLinhas(r.planilha, mantidas).some((l) => l.situacao === 'entra');
          if (serve) {
            setColunas(mantidas);
          } else {
            const ini = colunasIniciais(r.planilha, null);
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

  function importar(respostas?: RespostasTravas) {
    if (!lida || !mapeamento || !resumo.lancamentos || !contasProntas) return;
    const contas_banco = bancos?.map((b) => ({ nome: b.nome, conta: contaDe(b.chave) }));
    createMut.mutate({ ...cab.dados, file: lida.file, mapeamento, contas_banco, respostas }, { onSuccess: (r) => setResult(r) });
  }

  function recomecar() {
    setResult(null);
    setLida(null);
    setFile(null);
    setColunas(SEM_COLUNAS);
    setOrigemColunas(null);
    setInvertidas(new Set());
    setContas({});
    setDaMemoria({});
    setEtapa('dados');
    lerMut.reset();
    createMut.reset();
  }

  if (result?.extratos && result.extratos.length > 1) {
    return <ResultadoPorBanco extratos={result.extratos} avisos={result.warnings} onNova={recomecar} />;
  }
  if (result) {
    return (
      <ResultadoImportacao
        titulo="Planilha importada"
        result={result}
        onNova={recomecar}
        etapas={ETAPAS_EXCEL}
      />
    );
  }

  if (etapa === 'colunas' && lida && planilha) {
    const falta = [
      colunas.data == null && 'Data',
      colunas.valor == null && 'Valor',
      !colunas.historico.length && 'Histórico',
    ].filter((x): x is string => !!x);
    const podeImportar = !!mapeamento && resumo.lancamentos > 0 && contasProntas && !createMut.isPending && !lerMut.isPending;
    const erro = mensagem(createMut.error) ?? mensagem(lerMut.error);

    return (
      <section className="space-y-5">
        <PageHeader
          titulo="Escolha as colunas"
          descricao={
            <>
              <span className="font-semibold text-slate-700">{cab.selected?.razao_social ?? 'cliente'}</span> · {lida.file.name}
            </>
          }
          acoes={
            <>
              <button className="btn-ghost" onClick={() => setEtapa('dados')} disabled={createMut.isPending}>
                <IconSetaEsquerda className="h-4 w-4" />
                Voltar
              </button>
              <button className="btn-primary" onClick={() => importar()} disabled={!podeImportar}>
                {createMut.isPending ? <Spinner /> : <IconRaio className="h-4 w-4" />}
                {createMut.isPending
                  ? 'Importando…'
                  : `Importar ${resumo.lancamentos} lançamento${resumo.lancamentos === 1 ? '' : 's'}`}
              </button>
            </>
          }
        >
          <Etapas etapas={ETAPAS_EXCEL} atual={1} />
        </PageHeader>

        <div className="card space-y-2 p-5 text-sm text-slate-600">
          {planilha.abas.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 pb-1">
              <label className="font-semibold text-slate-700" htmlFor="aba-planilha">
                Aba da planilha
              </label>
              <select
                id="aba-planilha"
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
            Em cada coluna, escolha <b>Data</b>, <b>Valor</b> ou <b>Histórico</b> — dá pra marcar mais
            de uma coluna como Histórico (os textos são juntados). <b>Valor negativo vira saída; positivo
            vira entrada.</b> Linhas sem data ou sem valor (cabeçalho, títulos, totais) ficam de fora
            sozinhas.
          </p>
          <p>
            Se a planilha tiver a categoria de cada lançamento, marque a coluna como{' '}
            <b>Classificação</b> (opcional): o texto dela aparece na coluna Classificação da Revisão, e
            o nome que ainda não está na lista do cliente entra nela.
          </p>
          <p>
            Se a planilha tiver mais de um banco, marque a coluna como <b>Banco</b> (opcional): você informa a conta
            contábil de cada um, ela fica guardada para as próximas planilhas do cliente, e cada banco vira uma revisão.
          </p>
          {origemColunas === 'anterior' && (
            <p className="alert alert-success">
              Colunas da última importação Excel deste cliente — confira se a planilha continua do
              mesmo jeito.
            </p>
          )}
          {origemColunas === 'cabecalho' && (
            <p className="alert alert-success">Colunas sugeridas pelo cabeçalho da planilha — confira.</p>
          )}
        </div>

        <ResumoPlanilha
          resumo={resumo}
          falta={falta}
          classificacao={
            colunas.classificacao == null
              ? null
              : {
                  coluna: letraColuna(colunas.classificacao),
                  nomes: classificacoes.length,
                  novas: novas?.map((c) => c.nome) ?? null,
                }
          }
        />

        {!falta.length && !bancos && !cab.contaBanco.trim() && (
          <p className="alert alert-warn">
            Falta a conta do banco: clique em <b>Voltar</b> para informar, ou marque a coluna <b>Banco</b> da planilha.
          </p>
        )}
        {!falta.length && bancos && bancosDemais && (
          <p className="alert alert-warn">
            A coluna {letraColuna(colunas.banco!)} tem {bancos.length} nomes diferentes (o limite é {MAX_BANCOS} bancos)
            — confira se ela é mesmo a do banco.
          </p>
        )}
        {!falta.length && bancos && bancos.length > 0 && !bancosDemais && (
          <ContasDosBancos
            coluna={letraColuna(colunas.banco!)}
            bancos={bancos}
            contaDe={contaDe}
            contaPadrao={contaPadrao}
            daMemoria={daMemoria}
            faltam={semConta.length}
            onConta={(chave, conta) => setContas((c) => ({ ...c, [chave]: conta }))}
          />
        )}

        {planilha.truncado && (
          <p className="alert alert-warn">
            A aba tem {planilha.total_linhas.toLocaleString('pt-BR')} linhas preenchidas — a prévia
            mostra só as primeiras {planilha.linhas.length.toLocaleString('pt-BR')}. O limite é
            10.000 lançamentos por importação.
          </p>
        )}
        {duplicado(createMut.error) || travasDoErro(createMut.error) ? (
          <ErroImportacao err={createMut.error} enviando={createMut.isPending} onReenviar={(r) => importar(r)} />
        ) : (
          erro && <p className="alert alert-error">{erro}</p>
        )}

        <MapeamentoPlanilha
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
        titulo="Nova importação Excel"
        descricao={
          <>
            Para a planilha de controle do próprio cliente. Na próxima tela você diz qual coluna é a data, o valor e o
            histórico (e, se tiver, a classificação). Extrato de banco (PDF, OFX, CSV) continua na{' '}
            <Link to="/importar" className="link">
              Nova importação
            </Link>
            .
          </>
        }
      >
        <Etapas etapas={ETAPAS_EXCEL} atual={0} />
      </PageHeader>

      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_19rem]">
        <form onSubmit={escolherColunas} className="card animate-fade-up space-y-7 p-6 sm:p-7">
          <Secao numero={1} titulo="Cliente e parâmetros do Domínio">
            <CamposCabecalho cab={cab} contaOpcional />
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
            <button
              type="submit"
              className="btn-primary sm:min-w-[12rem]"
              disabled={!cab.clientId || !file || lerMut.isPending}
            >
              {lerMut.isPending && <Spinner />}
              {lerMut.isPending ? 'Lendo a planilha…' : 'Escolher as colunas'}
              {!lerMut.isPending && <IconSetaDireita className="h-4 w-4" />}
            </button>
          </div>
        </form>

        <Ajuda>
          <PassoAjuda n={1}>Escolha o cliente e arraste a planilha de controle dele (XLS ou XLSX).</PassoAjuda>
          <PassoAjuda n={2}>
            Diga qual coluna é a <b>data</b>, o <b>valor</b> e o <b>histórico</b>. Valor negativo vira saída; positivo vira
            entrada. Se a planilha tiver a categoria de cada lançamento, marque também a <b>classificação</b>.
            Se tiver mais de um banco, marque o <b>banco</b> e informe a conta de cada um.
          </PassoAjuda>
          <PassoAjuda n={3}>A escolha de colunas e a conta de cada banco voltam prontas na próxima planilha do mesmo cliente.</PassoAjuda>
          <NotaContaBanco cab={cab} />
        </Ajuda>
      </div>
    </section>
  );
}

type ResumoClassificacao = {
  coluna: string;
  /** nomes diferentes (por direção) nos lançamentos que vão entrar */
  nomes: number;
  /** os que ainda não estão na lista do cliente (null = lista ainda carregando) */
  novas: string[] | null;
};

function ResumoPlanilha({
  resumo,
  falta,
  classificacao,
}: {
  resumo: Resumo;
  falta: string[];
  classificacao: ResumoClassificacao | null;
}) {
  if (falta.length) {
    return (
      <p className="alert alert-warn">
        Falta escolher a coluna de {falta.join(', ').replace(/, ([^,]*)$/, ' e $1')}.
      </p>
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
        label="Entradas"
        value={`${resumo.entradas.n} · ${formatMoney(resumo.entradas.cents)}`}
        tone="green"
      />
      <Info label="Saídas" value={`${resumo.saidas.n} · ${formatMoney(resumo.saidas.cents)}`} tone="red" />
      <Info
        label="Período"
        value={resumo.inicio && resumo.fim ? `${formatDate(resumo.inicio)} a ${formatDate(resumo.fim)}` : '—'}
      />
      {motivos.length > 0 && (
        <p className="col-span-full text-xs text-slate-500">
          Ficam de fora {f.total} linha{f.total > 1 ? 's' : ''}: {motivos.join(' · ')}.
        </p>
      )}
      {classificacao && <LinhaClassificacao c={classificacao} semClassificacao={resumo.semClassificacao} />}
    </div>
  );
}

function LinhaClassificacao({ c, semClassificacao }: { c: ResumoClassificacao; semClassificacao: number }) {
  const MOSTRAR = 8;
  const novas = c.novas ?? [];
  const partes = [
    `${c.nomes} classificaç${c.nomes === 1 ? 'ão' : 'ões'} diferente${c.nomes === 1 ? '' : 's'}`,
    semClassificacao > 0 &&
      `${semClassificacao} lançamento${semClassificacao === 1 ? '' : 's'} sem classificação`,
  ].filter(Boolean);
  return (
    <div className="col-span-full space-y-1 border-t border-slate-100 pt-3 text-xs text-slate-500">
      <p>
        <span className="font-semibold text-slate-700">Classificação (coluna {c.coluna}):</span>{' '}
        {partes.join(' · ')}.
      </p>
      {novas.length > 0 && (
        <p className="text-amber-800">
          {novas.length === 1 ? 'Ainda não está' : `${novas.length} ainda não estão`} na lista do cliente e{' '}
          {novas.length === 1 ? 'entra' : 'entram'} nela ao importar: {novas.slice(0, MOSTRAR).join(', ')}
          {novas.length > MOSTRAR ? ` e mais ${novas.length - MOSTRAR}` : ''}.
        </p>
      )}
    </div>
  );
}

function Info({ label, value, tone }: { label: string; value: string; tone?: 'green' | 'red' }) {
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p
        className={`mt-0.5 font-display font-semibold tabular-nums ${
          tone === 'green' ? 'text-green-700' : tone === 'red' ? 'text-red-700' : 'text-slate-800'
        }`}
      >
        {value}
      </p>
    </div>
  );
}
