import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Modal } from '@/components/Modal';
import { IconChave, IconCopiar, IconPainel, IconSetaDireita } from '@/components/icons';
import { BarraProgresso, CarregandoLinhas, ErroCarregar, PageHeader, Segmented, Vazio } from '@/components/ui';
import { useToast } from '@/lib/toast';
import {
  useChavePasta,
  useDesmarcarMes,
  useGerarChavePasta,
  useMarcarMes,
  usePainel,
  type EmpresaPainel,
  type ExtratoPainel,
  type Marcacao,
  type MotivoMarcacao,
  type Situacao,
} from './api';
import {
  COMO_FOI_FEITO,
  MOTIVOS,
  ORDEM_SITUACOES,
  SITUACOES,
  foiFeito,
  type ComoFoiFeito,
  dataHora,
  destinoDoExtrato,
  mesDeFechamento,
  nomeMes,
  rotuloMes,
  semAcento,
  somarMeses,
} from './situacao';

/**
 * Painel do mês (módulo Painel, acima de Cadastros — pedido de 2026-12-11):
 * cada empresa ativa no mês escolhido — pendente de classificação (nenhum
 * extrato), faltam lançamentos a classificar, falta gerar, ou preenchido 100%
 * com o arquivo do Domínio já na pasta "Extratos do Facility" da Conferência
 * Contábil — e os 6 meses até ele, pra ver o atraso de cada uma. O extrato
 * que o sistema não conseguiu gerar sozinho mostra o motivo (gerarSozinho.ts
 * no backend). Mês sem extrato pode ser marcado como sem movimento ou feito em
 * outro sistema, com observação (sai de pendente), e o filtro "Como foi feito"
 * separa Classificações, Importação e os marcados (pedido de 2026-12-15).
 */

const JANELA = 6;
type Filtro = 'todas' | Situacao;

export function PainelPage() {
  const [mes, setMes] = useState(mesDeFechamento());
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [busca, setBusca] = useState('');
  const [soQuemUsa, setSoQuemUsa] = useState(false);
  const [como, setComo] = useState<ComoFoiFeito>('todos');
  const [marcando, setMarcando] = useState<EmpresaPainel | null>(null);
  const [desmarcando, setDesmarcando] = useState<EmpresaPainel | null>(null);
  const desmarcar = useDesmarcarMes();
  const toast = useToast();

  const mesOk = /^\d{4}-\d{2}$/.test(mes);
  const de = mesOk ? somarMeses(mes, -(JANELA - 1)) : '';
  const { data, isLoading, error } = usePainel(de, mes);

  const visiveis = useMemo(() => {
    const termo = semAcento(busca.trim());
    return (data?.empresas ?? []).filter((e) => {
      if (termo && !semAcento(`${e.dominio_code} ${e.razao_social}`).includes(termo)) return false;
      if (soQuemUsa && !Object.values(e.meses).some((m) => m.extratos.length)) return false;
      return true;
    });
  }, [data, busca, soQuemUsa]);

  const contagem = useMemo(() => {
    const c = Object.fromEntries(ORDEM_SITUACOES.map((s) => [s, 0])) as Record<Situacao, number>;
    for (const e of visiveis) {
      const s = e.meses[mes]?.situacao;
      if (s) c[s] += 1;
    }
    return c;
  }, [visiveis, mes]);

  const contagemComo = useMemo(
    () => Object.fromEntries(COMO_FOI_FEITO.map((o) => [o.value, visiveis.filter((e) => foiFeito(e.meses[mes], o.value)).length])),
    [visiveis, mes],
  ) as Record<ComoFoiFeito, number>;

  const linhas = visiveis.filter(
    (e) => (filtro === 'todas' || e.meses[mes]?.situacao === filtro) && foiFeito(e.meses[mes], como),
  );
  // resolvido = arquivo na pasta, ou marcado sem movimento / feito em outro sistema
  const prontas = contagem.na_pasta + contagem.marcado;

  const desmarcarAgora = () => {
    if (!desmarcando) return;
    desmarcar.mutate(
      { client_id: desmarcando.client_id, mes },
      {
        onSuccess: () => {
          toast({ texto: 'Mês desmarcado', detalhe: `${desmarcando.razao_social} — ${nomeMes(mes)}` });
          setDesmarcando(null);
        },
        onError: (e) => toast({ tipo: 'erro', texto: 'Não consegui desmarcar', detalhe: (e as Error).message }),
      },
    );
  };

  return (
    <section className="space-y-6">
      <PageHeader
        titulo="Painel do mês"
        descricao="Quem já classificou, quem ainda tem lançamentos a classificar, quem não mandou o extrato (ou não teve movimento) e se o arquivo do Domínio já está na pasta da Conferência Contábil."
      />

      <div className="card space-y-4 p-5 text-sm">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col">
            <span className="field-label">Mês</span>
            <input type="month" className="input h-9 w-48 pr-2.5" value={mes} onChange={(e) => setMes(e.target.value)} />
          </label>
          <label className="flex flex-col">
            <span className="field-label">Empresa</span>
            <input
              type="search"
              className="input h-9 min-w-[16rem]"
              placeholder="Nome ou código no Domínio"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </label>
          <label
            className="flex h-9 cursor-pointer items-center gap-2 rounded-xl px-2 text-slate-600 transition-colors hover:bg-brand-50"
            title="Esconde as empresas que não mandaram nenhum extrato nos 6 meses da tabela"
          >
            <input type="checkbox" checked={soQuemUsa} onChange={(e) => setSoQuemUsa(e.target.checked)} />
            Só empresas com extrato nos últimos 6 meses
          </label>
        </div>

        {data && (
          <div className="space-y-2">
            <p className="text-slate-600">
              <span className="font-semibold text-slate-800">{prontas}</span> de {visiveis.length} empresas com{' '}
              {nomeMes(mes)} resolvido: {contagem.na_pasta} preenchido 100% e na pasta
              {contagem.marcado > 0 && `, ${contagem.marcado} sem movimento ou feito em outro sistema`}.
            </p>
            <BarraProgresso feito={prontas} total={visiveis.length} rotulo="Empresas com o mês resolvido" />
          </div>
        )}

        <Segmented<Filtro>
          label="Filtrar empresas pela situação no mês"
          value={filtro}
          onChange={setFiltro}
          className="flex-wrap"
          options={[
            { value: 'todas', label: 'Todas', count: visiveis.length },
            ...ORDEM_SITUACOES.map((s) => ({ value: s, label: SITUACOES[s].rotulo, count: contagem[s] })),
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <span className="field-label mb-0">Como o mês foi feito</span>
          <Segmented<ComoFoiFeito>
            label="Filtrar empresas por como o mês foi feito"
            value={como}
            onChange={setComo}
            className="flex-wrap"
            options={COMO_FOI_FEITO.map((o) => ({ value: o.value, label: o.label, count: contagemComo[o.value] }))}
          />
        </div>
      </div>

      <div className="card overflow-x-auto">
        {!mesOk ? (
          <Vazio icone={<IconPainel className="h-6 w-6" />} titulo="Escolha o mês" texto="A situação de cada empresa aparece aqui." />
        ) : isLoading ? (
          <CarregandoLinhas linhas={8} className="p-5" />
        ) : error ? (
          <ErroCarregar erro={error} className="m-5" />
        ) : !linhas.length ? (
          <Vazio
            icone={<IconPainel className="h-6 w-6" />}
            titulo="Nenhuma empresa nesse filtro"
            texto="Troque a situação, o mês ou a busca."
          />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/80 text-left text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Empresa</th>
                <th className="px-4 py-2">{rotuloMes(mes)}</th>
                <th className="px-4 py-2">Extratos do mês</th>
                <th className="px-4 py-2">Últimos {JANELA} meses</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {linhas.map((e) => (
                <LinhaEmpresa
                  key={e.client_id}
                  empresa={e}
                  mes={mes}
                  meses={data?.meses ?? []}
                  onMes={setMes}
                  onMarcar={() => setMarcando(e)}
                  onDesmarcar={() => setDesmarcando(e)}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      <ChavePastaCard />

      {marcando && (
        <MarcarMes
          key={`${marcando.client_id}|${mes}`}
          empresa={marcando}
          mes={mes}
          atual={marcando.meses[mes]?.marcacao ?? null}
          onFechar={() => setMarcando(null)}
        />
      )}
      <ConfirmDialog
        open={!!desmarcando}
        title="Desmarcar o mês?"
        message={
          desmarcando
            ? `${desmarcando.razao_social} — ${nomeMes(mes)}: a marcação e a observação saem e, sem extrato, o mês volta a ficar pendente de classificação.`
            : ''
        }
        confirmLabel="Desmarcar"
        busyLabel="Desmarcando…"
        busy={desmarcar.isPending}
        onConfirm={desmarcarAgora}
        onCancel={() => setDesmarcando(null)}
      />
    </section>
  );
}

function LinhaEmpresa({
  empresa,
  mes,
  meses,
  onMes,
  onMarcar,
  onDesmarcar,
}: {
  empresa: EmpresaPainel;
  mes: string;
  meses: string[];
  onMes: (m: string) => void;
  onMarcar: () => void;
  onDesmarcar: () => void;
}) {
  const doMes = empresa.meses[mes];
  if (!doMes) return null;
  const cfg = SITUACOES[doMes.situacao];
  return (
    <tr className="align-top">
      <td className="px-4 py-3">
        <p className="font-medium text-slate-800">{empresa.razao_social}</p>
        <p className="font-mono text-[11px] text-slate-500">Domínio {empresa.dominio_code}</p>
        {/* atalhos pros históricos já filtrados no cliente (2026-12-11) */}
        <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
          <Link
            to={`/historico?cliente=${empresa.client_id}`}
            className="link"
            title="Histórico de importações deste cliente: abrir a revisão dos lançamentos, baixar de novo"
          >
            Histórico Importação
          </Link>
          <Link
            to={`/classificacao/historico?cliente=${empresa.client_id}`}
            className="link"
            title="Extratos que este cliente classificou"
          >
            Histórico Classificações
          </Link>
        </p>
      </td>
      <td className="px-4 py-3">
        <span className={`chip chip-dot ${cfg.chip}`}>{doMes.texto}</span>
      </td>
      <td className="px-4 py-3">
        {doMes.extratos.length ? (
          <>
            <ul className="space-y-2">
              {doMes.extratos.map((x) => (
                <ExtratoDoMes key={x.statement_id} x={x} />
              ))}
            </ul>
            {doMes.marcacao && (
              <p className="mt-2 text-[11px] text-slate-500">
                Marcado como {MOTIVOS[doMes.marcacao.motivo].rotulo.toLowerCase()}, mas tem extrato no mês — vale o extrato.{' '}
                <button type="button" className="link" onClick={onDesmarcar}>
                  Desmarcar
                </button>
              </p>
            )}
          </>
        ) : doMes.marcacao ? (
          <MarcacaoDoMes m={doMes.marcacao} onEditar={onMarcar} onDesmarcar={onDesmarcar} />
        ) : (
          <div className="space-y-1.5">
            <p className="text-xs text-slate-400">Nenhum extrato importado nem enviado para classificar.</p>
            <label
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs text-slate-600 transition-colors hover:bg-brand-50"
              title="Marque quando a empresa não teve movimento ou o mês foi feito em outro sistema: sai de pendente"
            >
              <input type="checkbox" checked={false} onChange={onMarcar} />
              Sem movimento / feito em outro sistema
            </label>
          </div>
        )}
      </td>
      <td className="px-4 py-3">
        <div className="flex gap-1" role="list" aria-label={`Situação de ${empresa.razao_social} nos últimos meses`}>
          {meses.map((m) => {
            const s = empresa.meses[m];
            if (!s) return null;
            return (
              <button
                key={m}
                type="button"
                role="listitem"
                onClick={() => onMes(m)}
                title={`${rotuloMes(m)}: ${s.texto}`}
                aria-label={`${rotuloMes(m)}: ${s.texto}`}
                className={`h-5 w-5 rounded-[4px] ring-offset-1 transition-transform hover:scale-110 ${SITUACOES[s.situacao].ponto} ${
                  m === mes ? 'ring-2 ring-slate-700' : ''
                }`}
              />
            );
          })}
        </div>
        <p className="mt-1 text-[10px] text-slate-400">
          {meses.length ? `${rotuloMes(meses[0]!)} → ${rotuloMes(meses[meses.length - 1]!)}` : ''}
        </p>
      </td>
    </tr>
  );
}

/** O mês marcado: o motivo, a observação e quando foi marcado. Desmarcar a caixinha pede confirmação. */
function MarcacaoDoMes({ m, onEditar, onDesmarcar }: { m: Marcacao; onEditar: () => void; onDesmarcar: () => void }) {
  return (
    <div className="min-w-[16rem] space-y-1">
      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700" title="Desmarcar: o mês volta a ficar pendente">
        <input type="checkbox" checked onChange={onDesmarcar} />
        {MOTIVOS[m.motivo].rotulo}
      </label>
      {m.observacao && <p className="whitespace-pre-line text-xs text-slate-600">{m.observacao}</p>}
      <p className="text-[11px] text-slate-400">
        Marcado em {dataHora(m.marcado_em)} ·{' '}
        <button type="button" className="link" onClick={onEditar}>
          Editar
        </button>
      </p>
    </div>
  );
}

/** Marcar o mês sem extrato: o motivo e a observação (pedido de 2026-12-15). */
function MarcarMes({
  empresa,
  mes,
  atual,
  onFechar,
}: {
  empresa: EmpresaPainel;
  mes: string;
  atual: Marcacao | null;
  onFechar: () => void;
}) {
  const toast = useToast();
  const marcar = useMarcarMes();
  const [motivo, setMotivo] = useState<MotivoMarcacao>(atual?.motivo ?? 'sem_movimento');
  const [observacao, setObservacao] = useState(atual?.observacao ?? '');

  const salvar = () =>
    marcar.mutate(
      { client_id: empresa.client_id, mes, motivo, observacao: observacao.trim() },
      {
        onSuccess: () => {
          toast({ texto: `${nomeMes(mes)} marcado: ${MOTIVOS[motivo].rotulo.toLowerCase()}`, detalhe: empresa.razao_social });
          onFechar();
        },
        onError: (e) => toast({ tipo: 'erro', texto: 'Não consegui marcar o mês', detalhe: (e as Error).message }),
      },
    );

  return (
    <Modal open onClose={onFechar} title={`${empresa.razao_social} — ${nomeMes(mes)}`} subtitulo="O mês sai de “Pendente de classificação”.">
      <form
        className="space-y-4 text-sm"
        onSubmit={(ev) => {
          ev.preventDefault();
          salvar();
        }}
      >
        <fieldset className="space-y-2">
          <legend className="field-label">Por que não tem extrato no Facility</legend>
          {(Object.keys(MOTIVOS) as MotivoMarcacao[]).map((k) => (
            <label key={k} className="flex cursor-pointer items-start gap-2 rounded-xl p-2 ring-1 ring-slate-200 hover:bg-brand-50">
              <input type="radio" name="motivo" className="mt-0.5" checked={motivo === k} onChange={() => setMotivo(k)} />
              <span>
                <span className="font-medium text-slate-800">{MOTIVOS[k].rotulo}</span>
                <span className="block text-xs text-slate-500">{MOTIVOS[k].dica}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <label className="block">
          <span className="field-label">Observação</span>
          <textarea
            className="input"
            rows={3}
            maxLength={500}
            placeholder="Ex.: empresa parada desde 08/2026; feito no sistema antigo até a migração"
            value={observacao}
            onChange={(ev) => setObservacao(ev.target.value)}
          />
          <span className="mt-0.5 block text-right text-[11px] text-slate-400">{observacao.length}/500</span>
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onFechar}>
            Cancelar
          </button>
          <button type="submit" className="btn-primary" disabled={marcar.isPending}>
            {marcar.isPending ? 'Salvando…' : atual ? 'Salvar' : 'Marcar o mês'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ExtratoDoMes({ x }: { x: ExtratoPainel }) {
  const classificando = x.status === 'classificacao' && x.ativos > 0;
  return (
    <li className="min-w-[16rem]">
      <div className="flex items-baseline justify-between gap-3">
        <Link to={destinoDoExtrato(x)} className="truncate font-medium text-brand-700 hover:underline" title={x.arquivo_nome}>
          {x.arquivo_nome}
        </Link>
        {x.banco_conta_contabil && <span className="shrink-0 font-mono text-[11px] text-slate-500">conta {x.banco_conta_contabil}</span>}
      </div>
      <p className="text-xs text-slate-600">
        <span className={`mr-1 inline-block h-2 w-2 rounded-full ${SITUACOES[x.etapa.situacao].ponto}`} />
        {x.etapa.texto}
      </p>
      {classificando && (
        <BarraProgresso
          className="mt-1"
          feito={x.ativos - x.sem_classificacao}
          total={x.ativos}
          rotulo={`${x.ativos - x.sem_classificacao} de ${x.ativos} lançamentos classificados`}
        />
      )}
      {x.na_pasta_em && (
        <p className="mt-0.5 text-[11px] text-slate-500" title={x.na_pasta_nome ?? undefined}>
          Na pasta: {x.na_pasta_nome} · {x.na_pasta_pc} · {dataHora(x.na_pasta_em)}
        </p>
      )}
      <div className="mt-1.5 flex flex-wrap gap-2">
        {/* classificado 100% e o sistema não conseguiu puxar sozinho (falta escolher a conta do banco) */}
        {classificando && x.sem_classificacao === 0 && (
          <Link
            to={`/importar?puxar=${x.statement_id}`}
            className="btn-primary btn-sm"
            title="Abre a Importação com este extrato: escolha a conta do banco e siga para as contas"
          >
            Puxar para a Importação
            <IconSetaDireita className="h-3.5 w-3.5" />
          </Link>
        )}
        {/* na Importação com lançamento sem conta (o sistema puxou sozinho): direto para os pendentes */}
        {x.status === 'revisao' && x.sem_conta > 0 ? (
          <Link
            to={`/revisao/${x.statement_id}?aba=pendentes`}
            className="btn-primary btn-sm"
            title="Abre a Revisão das contas na aba Pendentes: ponha a conta do que falta e gere o arquivo"
          >
            Colocar as contas
            <IconSetaDireita className="h-3.5 w-3.5" />
          </Link>
        ) : (
          <Link
            to={destinoDoExtrato(x)}
            className="btn-ghost btn-sm"
            title={
              x.status === 'classificacao'
                ? 'Ainda com o cliente: abre a classificação'
                : 'Abre a Revisão das contas deste extrato na Importação'
            }
          >
            {x.status === 'classificacao' ? 'Ver classificação' : 'Revisar lançamentos'}
            <IconSetaDireita className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
    </li>
  );
}

/** A chave que os PCs da Conferência Contábil usam pra levar o arquivo para a pasta. */
function ChavePastaCard() {
  const toast = useToast();
  const { data } = useChavePasta();
  const gerar = useGerarChavePasta();
  const [confirmar, setConfirmar] = useState(false);
  const [nova, setNova] = useState<string | null>(null);
  const chave = data?.chave ?? null;

  const gerarAgora = () =>
    gerar.mutate(undefined, {
      onSuccess: (r) => {
        setNova(r.valor);
        setConfirmar(false);
      },
      onError: (e) => toast({ tipo: 'erro', texto: 'Não consegui gerar a chave', detalhe: (e as Error).message }),
    });

  const copiar = async () => {
    if (!nova) return;
    try {
      await navigator.clipboard.writeText(nova);
      toast({ texto: 'Chave copiada', detalhe: 'Cole no "Configurar Facility.bat" da Conferência Contábil.' });
    } catch {
      toast({ tipo: 'erro', texto: 'Não consegui copiar', detalhe: 'Selecione a chave e copie com Ctrl+C.' });
    }
  };

  return (
    <div className="card space-y-3 p-5 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="flex items-center gap-2 font-semibold text-slate-800">
            <IconChave className="h-4 w-4 text-brand-600" /> Pasta do Domínio (Conferência Contábil)
          </h2>
          <p className="mt-1 text-slate-500">
            Qualquer PC que abrir a Conferência Contábil traz sozinho os arquivos gerados para a pasta{' '}
            <span className="font-medium text-slate-700">Extratos do Facility</span>, com o extrato original (o PDF que
            entrou na Classificação ou na Importação) ao lado de cada um. Ele usa esta chave, que só serve para baixar os
            arquivos do Domínio e esses extratos.
          </p>
          <p className="mt-1 text-slate-500">
            O arquivo também é <span className="font-medium text-slate-700">gerado sozinho</span> quando o cliente aprova o
            extrato 100% classificado e cada classificação já tem conta de um mês gerado antes. Se faltar a conta de
            alguma classificação, o sistema leva o extrato sozinho para a Importação, já com as contas que sabe: clique em
            “Colocar as contas”, ponha a das que faltam e gere — no mês seguinte ele vai sozinho.
          </p>
          <p className="mt-2 text-slate-600">
            {!chave
              ? 'Nenhuma chave gerada ainda.'
              : chave.ultimo_uso_em
                ? `Última busca: ${chave.ultimo_pc ?? 'PC'} em ${dataHora(chave.ultimo_uso_em)}.`
                : `Chave gerada em ${dataHora(chave.criada_em)} — nenhum PC buscou ainda.`}
          </p>
        </div>
        {data?.admin && (
          <button
            type="button"
            className={chave ? 'btn btn-ghost btn-sm' : 'btn btn-primary btn-sm'}
            onClick={() => (chave ? setConfirmar(true) : gerarAgora())}
            disabled={gerar.isPending}
          >
            {chave ? 'Gerar chave nova' : 'Gerar chave'}
          </button>
        )}
      </div>

      {nova && (
        <div className="alert alert-warn space-y-2">
          <p>
            Copie agora — a chave não aparece de novo. Na pasta <b>Sistema Conferência Contábil</b>, abra{' '}
            <b>Configurar Facility.bat</b> e cole. Vale para todos os PCs.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input readOnly className="input h-9 min-w-[22rem] flex-1 font-mono text-xs" value={nova} onFocus={(e) => e.target.select()} />
            <button type="button" className="btn btn-primary btn-sm" onClick={copiar}>
              <IconCopiar className="h-4 w-4" /> Copiar
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmar}
        title="Gerar chave nova?"
        message="A chave atual deixa de valer na hora: os PCs só voltam a buscar os arquivos depois que a nova for colada no Configurar Facility.bat."
        confirmLabel="Gerar chave nova"
        busyLabel="Gerando…"
        busy={gerar.isPending}
        onConfirm={gerarAgora}
        onCancel={() => setConfirmar(false)}
      />
    </div>
  );
}
