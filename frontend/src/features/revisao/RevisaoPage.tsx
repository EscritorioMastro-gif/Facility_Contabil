import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { BuscaHistorico, ResultadoBusca } from '@/components/BuscaHistorico';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Modal } from '@/components/Modal';
import { Paginacao, usePaginacao } from '@/components/Paginacao';
import { TabelaRolavel } from '@/components/TabelaRolavel';
import { IconAlerta, IconDownload, IconSalvar, IconSetaEsquerda, Spinner } from '@/components/icons';
import { BarraAcoes, BarraProgresso, Carregando, ErroCarregar, Etapas, Kbd, Metrica, PageHeader, Segmented, Vazio } from '@/components/ui';
import { ETAPAS_IMPORTACAO } from '@/lib/etapas';
import { useToast } from '@/lib/toast';
import { useAtalhoSalvar } from '@/lib/useAtalhoSalvar';
import { ApiError } from '@/lib/api';
import { criterioEmTexto, normalizarBusca, useBuscaHistorico } from '@/lib/buscaHistorico';
import { formatDate } from '@/lib/format';
import type { Transaction } from '@/lib/types';
import {
  textoMemoriaReaplicada,
  useGenerateDominio,
  useSaveTransactions,
  useStatement,
  useUpdateStatementHeader,
} from '@/features/statements/api';
import { ReimportarExtrato } from '@/features/statements/ReimportarExtrato';
import { useClassificacoes } from '@/features/classificacao/api';
import { transferenciaDoPar } from '@/features/classificacao/regraSistema';
import { AvisoSistemaAlterou } from '@/features/classificacao/sistema';
import { AvisoEntreBancos } from './AvisoEntreBancos';
import { type AlvoEmMassa, BulkBar, type CamposEmMassa, type GrupoAplicarEm } from './BulkBar';
import { ehNomeDeTransferencia, paresEntreBancos, possiveisPares, type LinhaDeBanco } from './entreBancos';
import { etiquetaDaConta, type TipoOrigem } from './origemDaConta';
import { TransactionRow } from './TransactionRow';
import { type RowDraft, useRevisaoDraft } from './useRevisaoDraft';

type Filter = 'todas' | 'entrada' | 'saida' | 'pendentes' | 'conferir' | 'inativadas' | 'sistema' | 'padrao';

/** "sistema" = o sistema pôs a conta (mês anterior, padrão das empresas ou o outro banco) — pedido de 2026-12-12 */
const PELO_SISTEMA: TipoOrigem[] = ['mes_anterior', 'padrao', 'transferencia'];

/**
 * Uma conta por classificação (2026-12-11: "não deixar gravar outra conta depois que defini a 362; se eu
 * quiser trocar, aparecer mensagem: classificação já tem conta 362, tem certeza? a partir de agora isso muda
 * todas — SIM ou NÃO"). TrocaDeConta = a pergunta antes de trocar; Dividida = classificação que já está com
 * mais de uma conta no extrato (escolher a que vale antes de salvar / gerar). As de transferência ficam de
 * fora (2026-12-22): cada uma pode ir para um banco ou pessoa diferente.
 */
type TrocaDeConta = {
  nova: string;
  itens: { nome: string; antigas: string[] }[];
  onSim: () => void;
  onNao: () => void;
};
type Dividida = { classifId: string; nome: string; contas: { conta: string; n: number }[] };

function textoDaTroca(t: TrocaDeConta): string {
  const depois = `neste extrato e, depois de gerado, nos próximos meses`;
  if (t.itens.length === 1) {
    const [i] = t.itens;
    return (
      `A classificação ${i!.nome} já tem ${i!.antigas.length > 1 ? 'as contas' : 'a conta'} ${i!.antigas.join(' e ')}. ` +
      `Tem certeza que deseja trocar para ${t.nova}? ` +
      `A partir de agora todos os lançamentos de ${i!.nome} vão para a conta ${t.nova} — ${depois}.`
    );
  }
  return (
    `As classificações ${t.itens.map((i) => `${i.nome} (${i.antigas.join(' e ')})`).join(', ')} já têm conta. ` +
    `Tem certeza que deseja trocar para ${t.nova}? A partir de agora todos os lançamentos delas vão para a conta ${t.nova} — ${depois}.`
  );
}

export function RevisaoPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data, isLoading, error } = useStatement(id);
  const save = useSaveTransactions(id);
  const header = useUpdateStatementHeader(id);
  const gerar = useGenerateDominio(id);
  // ?aba=pendentes: o Painel abre direto no que falta conta ("Colocar as contas")
  const [params] = useSearchParams();
  const [filter, setFilter] = useState<Filter>(params.get('aba') === 'pendentes' ? 'pendentes' : 'saida');
  const [confirmSair, setConfirmSair] = useState(false);
  const [troca, setTroca] = useState<TrocaDeConta | null>(null);
  const [dividida, setDividida] = useState<Dividida | null>(null);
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
    const quem: Record<TipoOrigem, number> = { voce: 0, mes_anterior: 0, padrao: 0, transferencia: 0, memoria: 0, conferir: 0 };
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
          const e = etiquetaDaConta(t, d);
          if (e) quem[e.tipo]++;
        } else pend++;
      }
    }
    const sistema = quem.mes_anterior + quem.padrao + quem.transferencia;
    return { pend, prontos, inut, conferir, entradas, saidas, ativos: transactions.length - inut, quem, sistema };
  }, [transactions, get]);

  // busca pelo histórico do extrato: vale junto com a aba (Saídas + "pix" = as saídas de PIX)
  const buscaHistorico = useBuscaHistorico(transactions);
  const { buscarIguais } = buscaHistorico;

  // extrato do Classificações: filtrar pela classificação do cliente no lugar do histórico
  // (2026-12-11: "filtro classificação, coloco a conta e histórico e complemento e aplico em lote").
  // Um filtro de cada vez: digitar na busca tira a classificação, e escolher uma classificação limpa a busca.
  const [classifFiltro, setClassifFiltro] = useState('');
  const busca = {
    ...buscaHistorico,
    setTexto: (t: string) => {
      if (t) setClassifFiltro('');
      buscaHistorico.setTexto(t);
    },
  };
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
  const classifEscolhida = classifsDoExtrato.find((c) => c.id === classifFiltro);
  const porClassificacao = !!classifEscolhida;
  const filtroAtivo = porClassificacao || busca.ativa;
  const criterioFiltro = classifEscolhida
    ? `classificação ${classifEscolhida.nome}`
    : busca.ativa
      ? `histórico ${criterioEmTexto(busca)}`
      : '';

  const naBusca = useMemo(() => {
    if (classifEscolhida) return transactions.filter((t) => t.classificacao_id === classifEscolhida.id);
    return transactions.filter(busca.combina);
  }, [transactions, busca.combina, classifEscolhida]);

  // planilha com mais de um banco: coluna, filtro e transferências entre eles
  const bancos = useMemo(() => data?.statement.bancos ?? [], [data]);
  const comBanco = bancos.length > 1;
  const [bancoFiltro, setBancoFiltro] = useState<string | null>(null);
  const entreBancos = useMemo(() => {
    const lados = new Map<string, { lado: 'saida' | 'entrada'; outro: string }>();
    const possiveis: { saida: Transaction; entrada: Transaction }[] = [];
    if (!comBanco) return { lados, possiveis };
    const contaDe = new Map(bancos.map((b) => [b.nome, b.conta]));
    const porId = new Map(transactions.map((t) => [t.id, t]));
    const linhas: LinhaDeBanco[] = transactions
      .filter((t) => !get(t.id).ignorado)
      .map((t) => ({
        id: t.id,
        data: t.data,
        cents: Math.round(Number(t.valor) * 100),
        direction: t.direction,
        contaBanco: contaDe.get(t.banco ?? '') ?? '',
        conta: get(t.id).conta_contabil.trim(),
        transferencia: t.classificacao_id
          ? ehNomeDeTransferencia(classificacaoPorId.get(t.classificacao_id))
          : ehNomeDeTransferencia(t.descricao_raw),
        semClassificacao: !t.classificacao_id,
      }));
    const pares = paresEntreBancos(linhas);
    for (const [s, e] of pares) {
      lados.set(s, { lado: 'saida', outro: porId.get(e)!.banco || 'outro banco' });
      lados.set(e, { lado: 'entrada', outro: porId.get(s)!.banco || 'outro banco' });
    }
    for (const [s, e] of possiveisPares(linhas, pares)) possiveis.push({ saida: porId.get(s)!, entrada: porId.get(e)! });
    return { lados, possiveis };
  }, [bancos, comBanco, transactions, get, classificacaoPorId]);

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
      setClassifFiltro('');
      buscarIguais(descricao);
    },
    [buscarIguais],
  );

  // "Aplicar em" = o filtro da tabela (2026-12-11: "deixe eu selecionar as descrições aqui no aplicar em
  // massa junto com os outros filtros de entrada e saída"): cada classificação e cada histórico do extrato
  // que se repete, separados por saída / entrada. A contagem é dos ativos.
  const opcoesAplicarEm = useMemo(() => {
    const porClassif = new Map<string, { qtd: number; pendentes: number }>();
    const historicos = new Map<string, { texto: string; dir: 'entrada' | 'saida'; total: number; qtd: number; pendentes: number }>();
    for (const t of transactions) {
      const d = get(t.id);
      const ativo = !d.ignorado;
      const pendente = ativo && !transferenciaDoPar(t) && !(d.conta_contabil.trim() && d.hist_code.trim());
      if (t.classificacao_id && ativo) {
        const c = porClassif.get(t.classificacao_id) ?? { qtd: 0, pendentes: 0 };
        c.qtd += 1;
        if (pendente) c.pendentes += 1;
        porClassif.set(t.classificacao_id, c);
      }
      const k = normalizarBusca(t.descricao_raw);
      if (!k) continue;
      const dir = t.direction === 'entrada' ? 'entrada' : 'saida';
      const h = historicos.get(`d:${dir}:${k}`) ?? { texto: t.descricao_raw ?? '', dir, total: 0, qtd: 0, pendentes: 0 };
      h.total += 1;
      if (ativo) h.qtd += 1;
      if (pendente) h.pendentes += 1;
      historicos.set(`d:${dir}:${k}`, h);
    }
    const repetidos = new Map([...historicos].filter(([, h]) => h.total >= 2));
    const curto = (s: string) => (s.length > 70 ? `${s.slice(0, 69)}…` : s);
    const grupos: GrupoAplicarEm[] = [];
    for (const dir of ['saida', 'entrada'] as const) {
      grupos.push({
        tipo: 'classificacao',
        dir,
        opcoes: classifsDoExtrato
          .filter((c) => (c.direction === 'entrada' ? 'entrada' : 'saida') === dir)
          .map((c) => ({
            valor: `c:${c.id}`,
            rotulo: curto(c.nome),
            qtd: porClassif.get(c.id)?.qtd ?? 0,
            pendentes: porClassif.get(c.id)?.pendentes ?? 0,
          })),
      });
      grupos.push({
        tipo: 'extrato',
        dir,
        opcoes: [...repetidos]
          .filter(([, h]) => h.dir === dir)
          .sort(([, a], [, b]) => a.texto.localeCompare(b.texto, 'pt-BR'))
          .map(([valor, h]) => ({ valor, rotulo: curto(h.texto), qtd: h.qtd, pendentes: h.pendentes })),
      });
    }
    return { grupos, repetidos };
  }, [transactions, get, classifsDoExtrato]);

  const shown = useMemo(() => {
    return naBusca.filter((t) => {
      if (bancoFiltro != null && (t.banco ?? '') !== bancoFiltro) return false;
      const d = get(t.id);
      if (filter === 'todas') return true;
      if (filter === 'inativadas') return d.ignorado;
      if (filter === 'pendentes')
        return !d.ignorado && !transferenciaDoPar(t) && !(d.conta_contabil.trim() && d.hist_code.trim());
      if (filter === 'conferir') return !d.ignorado && t.origem_preenchimento === 'conferir';
      if (filter === 'sistema' || filter === 'padrao') {
        const e = d.ignorado ? null : etiquetaDaConta(t, d);
        return !!e && (filter === 'padrao' ? e.tipo === 'padrao' : PELO_SISTEMA.includes(e.tipo));
      }
      return !d.ignorado && t.direction === filter;
    });
  }, [naBusca, get, filter, bancoFiltro]);

  const encontradosAtivos = useMemo(() => shown.filter((t) => !get(t.id).ignorado).length, [shown, get]);

  // o "Aplicar em" mostra sempre o que a tabela está mostrando
  const direcaoDaAba = filter === 'entrada' || filter === 'saida' ? filter : null;
  const historicoEscolhido =
    busca.ativa && busca.modo === 'igual'
      ? (direcaoDaAba ? [direcaoDaAba] : (['saida', 'entrada'] as const))
          .map((d) => `d:${d}:${busca.termo}`)
          .find((v) => opcoesAplicarEm.repetidos.has(v))
      : undefined;
  // com um banco escolhido, o alvo é só o que a tabela mostra
  const aplicarEm = bancoFiltro != null
    ? 'busca'
    : classifEscolhida
    ? `c:${classifEscolhida.id}`
    : historicoEscolhido
      ? historicoEscolhido
      : !busca.ativa && direcaoDaAba
        ? direcaoDaAba
        : !busca.ativa && filter === 'pendentes'
          ? 'pendentes'
          : 'busca';

  const pag = usePaginacao(
    shown,
    'revisao',
    `${filter}|${bancoFiltro ?? '*'}|${porClassificacao ? `c:${classifFiltro}` : `${busca.modo}|${busca.termo}`}`,
  );

  // Ctrl+S salva (o mesmo que o botão "Salvar")
  useAtalhoSalvar(() => onSave());

  if (isLoading) return <Carregando texto="Carregando a importação…" className="py-10" />;
  if (error || !data) return <ErroCarregar erro={error} padrao="Importação não encontrada" />;

  const st = data.statement;
  const complementoModo = st.complemento_modo ?? 'extrato';

  /** Lançamentos ativos que uma ação em massa alcança: uma direção inteira ou o que o filtro mostra na tela. */
  function linhasDoAlvo(alvo: AlvoEmMassa): Transaction[] {
    const base = alvo === 'busca'
        ? shown
        : transactions.filter((t) => t.direction === alvo && (bancoFiltro == null || (t.banco ?? '') === bancoFiltro));
    return base.filter((t) => !get(t.id).ignorado);
  }

  /**
   * Ação em massa com aviso e "desfazer": só mexe na tela (o rascunho), como
   * digitar linha a linha — grava ao salvar. O desfazer volta só os campos que
   * a ação mudou, nas linhas que ela mudou.
   */
  function emMassa(linhas: Transaction[], patch: Partial<RowDraft>, texto: string) {
    emPassos([{ linhas, patch }], texto);
  }

  /**
   * Vários passos de uma vez (ex.: o lote + o resto da classificação que trocou de conta), com um "desfazer"
   * só. `antesFixo`: o valor de antes de uma linha que a tela já mudou (a conta digitada na linha).
   * `aoSairDoCampo`: o aviso espera o clique que tirou o foco terminar — ele abre em cima do botão Salvar.
   */
  function emPassos(
    passos: { linhas: Transaction[]; patch: Partial<RowDraft> }[],
    texto: string,
    antesFixo: Map<string, Partial<RowDraft>> = new Map(),
    aoSairDoCampo = false,
  ) {
    const comLinhas = passos.filter((p) => p.linhas.length);
    if (!comLinhas.length) return;
    const antes = new Map<string, Partial<Record<keyof RowDraft, unknown>>>();
    for (const p of comLinhas) {
      for (const t of p.linhas) {
        const d = { ...get(t.id), ...antesFixo.get(t.id) };
        const a = antes.get(t.id) ?? {};
        for (const c of Object.keys(p.patch) as (keyof RowDraft)[]) if (!(c in a)) a[c] = d[c];
        antes.set(t.id, a);
      }
    }
    for (const p of comLinhas) {
      const ids = new Set(p.linhas.map((t) => t.id));
      patchMany((t) => ids.has(t.id), p.patch);
    }
    const avisar = () =>
      toast({
        texto,
        detalhe: 'Confira na tabela e salve para gravar.',
        duracao: 8000, // tempo de ler e, se for o caso, desfazer
        acao: {
          label: 'Desfazer',
          onClick: () => {
            for (const [idLinha, a] of antes) patchRow(idLinha, a as Partial<RowDraft>);
          },
        },
      });
    if (aoSairDoCampo) setTimeout(avisar, 300);
    else avisar();
  }

  const nomeDaClassificacao = (id: string) => classificacaoPorId.get(id) ?? 'classificação sem nome';

  /** Lançamentos ativos de uma classificação que levam conta (transferência com par fica de fora). */
  const linhasDaClassificacao = (id: string) =>
    transactions.filter((t) => t.classificacao_id === id && !transferenciaDoPar(t) && !get(t.id).ignorado);

  /** Transferência: cada lançamento pode ter a sua conta. */
  const contaLivre = (id: string) => ehNomeDeTransferencia(classificacaoPorId.get(id));

  /** É a mesma transferência: cada ponta com a conta do outro banco (no arquivo sai uma vez só). */
  function marcarEntreBancos(saida: Transaction, entrada: Transaction) {
    const contaDe = (t: Transaction) => bancos.find((b) => b.nome === (t.banco ?? ''))?.conta ?? '';
    emPassos(
      [
        { linhas: [saida], patch: { conta_contabil: contaDe(entrada) } },
        { linhas: [entrada], patch: { conta_contabil: contaDe(saida) } },
      ],
      'Transferência entre os bancos: vai para o arquivo uma vez só',
    );
  }

  /** Contas (e quantos lançamentos em cada) de uma classificação, como está na tela. */
  function contasDaClassificacao(id: string, exceto?: string): Map<string, number> {
    const m = new Map<string, number>();
    for (const t of linhasDaClassificacao(id)) {
      if (t.id === exceto) continue;
      const c = get(t.id).conta_contabil.trim();
      if (c) m.set(c, (m.get(c) ?? 0) + 1);
    }
    return m;
  }

  /** A primeira classificação (pelo nome) que está com mais de uma conta no extrato. */
  function classificacaoDividida(): Dividida | null {
    const ids = [...new Set(transactions.map((t) => t.classificacao_id).filter((c): c is string => !!c))];
    const divididas = ids
      .filter((id) => !contaLivre(id))
      .map((id) => ({ classifId: id, nome: nomeDaClassificacao(id), contas: contasDaClassificacao(id) }))
      .filter((d) => d.contas.size > 1)
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const d = divididas[0];
    if (!d) return null;
    return { ...d, contas: [...d.contas].map(([conta, n]) => ({ conta, n })).sort((a, b) => b.n - a.n) };
  }

  /**
   * Saiu do campo da conta de uma linha: a classificação já tinha outra conta → pergunta (Sim troca todas,
   * Não volta). Não tinha → os outros lançamentos dela ainda sem conta recebem a mesma (pedido de 2026-12-22).
   */
  function conferirContaDaLinha(txn: Transaction, antes: string) {
    const nova = get(txn.id).conta_contabil.trim();
    const id = txn.classificacao_id;
    if (!id || !nova || contaLivre(id) || transferenciaDoPar(txn) || get(txn.id).ignorado) return;
    const antigas = contasDaClassificacao(id, txn.id);
    if (antes.trim()) antigas.set(antes.trim(), (antigas.get(antes.trim()) ?? 0) + 1);
    antigas.delete(nova);
    const nome = nomeDaClassificacao(id);
    if (!antigas.size) {
      const semConta = linhasDaClassificacao(id).filter((t) => t.id !== txn.id && !get(t.id).conta_contabil.trim());
      emPassos(
        [{ linhas: semConta, patch: { conta_contabil: nova } }],
        `${nome}: conta ${nova} também em mais ${qtdLancamentos(semConta.length)} sem conta`,
        undefined,
        true,
      );
      return;
    }
    setTroca({
      nova,
      itens: [{ nome, antigas: [...antigas.keys()] }],
      onSim: () => {
        const linhas = linhasDaClassificacao(id);
        emPassos([{ linhas, patch: { conta_contabil: nova } }], `${nome}: ${qtdLancamentos(linhas.length)} na conta ${nova}`, new Map([[txn.id, { conta_contabil: antes }]]));
      },
      onNao: () => patchRow(txn.id, { conta_contabil: antes }),
    });
  }

  /** A classificação dividida: a conta escolhida vale para todos os lançamentos dela. */
  function usarContaNaClassificacao(d: Dividida, conta: string) {
    const linhas = linhasDaClassificacao(d.classifId);
    emPassos([{ linhas, patch: { conta_contabil: conta } }], `${d.nome}: ${qtdLancamentos(linhas.length)} na conta ${conta}`);
    setDividida(null);
  }

  const qtdLancamentos = (n: number) => `${n} ${n === 1 ? 'lançamento' : 'lançamentos'}`;

  /**
   * Conta, cód. histórico e complemento de uma vez, no que a tabela mostra; o que veio vazio não muda.
   * Conta nova numa classificação que já tem outra conta → pergunta; Sim leva a classificação inteira.
   */
  function applyCampos(c: CamposEmMassa) {
    const linhas = linhasDoAlvo('busca');
    const conta = c.conta?.trim();
    const classifs = [...new Set(linhas.filter((t) => t.classificacao_id && !contaLivre(t.classificacao_id) && !transferenciaDoPar(t)).map((t) => t.classificacao_id!))];
    const comOutraConta = conta
      ? classifs.flatMap((id) => {
          const m = contasDaClassificacao(id);
          m.delete(conta);
          return m.size ? [{ id, nome: nomeDaClassificacao(id), antigas: [...m.keys()] }] : [];
        })
      : [];
    if (conta && comOutraConta.length) {
      setTroca({
        nova: conta,
        itens: comOutraConta,
        onSim: () => aplicarCampos(linhas, c, comOutraConta.map((x) => x.id)),
        onNao: () => {},
      });
      return;
    }
    aplicarCampos(linhas, c, []);
  }

  function aplicarCampos(linhas: Transaction[], c: CamposEmMassa, classifsInteiras: string[]) {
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
    const inteiras = classifsInteiras.flatMap((id) => linhasDaClassificacao(id));
    emPassos(
      [
        { linhas, patch },
        { linhas: inteiras, patch: { conta_contabil: c.conta } },
      ],
      `Aplicado em ${qtdLancamentos(linhas.length)}: ${oQue.join(' · ')}` +
        (classifsInteiras.length
          ? ` — e ${classifsInteiras.length === 1 ? 'a classificação inteira' : 'as classificações inteiras'} na conta ${c.conta}`
          : ''),
    );
  }

  /** Escolheu no "Aplicar em": filtra a tabela por aquilo e abre a aba do sentido dele (ou a de Pendentes). */
  function escolherAplicarEm(valor: string, pendentes = false) {
    if (valor === 'pendentes') {
      setClassifFiltro('');
      busca.setTexto('');
      setFilter('pendentes');
    } else if (valor === 'saida' || valor === 'entrada') {
      setClassifFiltro('');
      busca.setTexto('');
      setFilter(valor);
    } else if (valor.startsWith('c:')) {
      const c = classifsDoExtrato.find((x) => x.id === valor.slice(2));
      if (!c) return;
      busca.setTexto('');
      setClassifFiltro(c.id);
      setFilter(pendentes ? 'pendentes' : c.direction === 'entrada' ? 'entrada' : 'saida');
    } else if (valor.startsWith('d:')) {
      const h = opcoesAplicarEm.repetidos.get(valor);
      if (!h) return;
      setClassifFiltro('');
      buscarIguais(h.texto);
      setFilter(pendentes ? 'pendentes' : h.dir);
    }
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
    if (!isDirty || save.isPending || troca) return;
    const div = classificacaoDividida();
    if (div) return setDividida(div);
    const n = changes.length;
    save.mutate(changes, {
      onSuccess: (r) => {
        const outros = textoMemoriaReaplicada(r.memoria, true);
        toast({
          texto: 'Alterações salvas',
          detalhe: `${n} lançamento(s) atualizado(s) — a memória do cliente já aprendeu.${outros ? ` ${outros}` : ''}`,
          ...(outros ? { duracao: 9000 } : {}),
        });
      },
    });
  }

  function gerarArquivo() {
    if (troca) return;
    const div = classificacaoDividida();
    if (div) return setDividida(div);
    gerar.mutate(undefined, {
      onSuccess: (r) =>
        toast({
          texto: 'Arquivo do Domínio gerado',
          detalhe: `${r.filename} · ${r.linhas} linhas — importe em Utilitários → Importação → Lançamentos contábeis em lote.`,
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

      <AvisoEntreBancos pares={entreBancos.possiveis} onUsar={marcarEntreBancos} />

      {/* progresso */}
      <div className="card p-5">
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-5">
          <Metrica rotulo="Ativos" valor={stats.ativos} tom="brand" />
          <Metrica rotulo="Prontos" valor={stats.prontos} tom="green" />
          <Metrica rotulo="Pendentes" valor={stats.pend} tom={stats.pend ? 'amber' : undefined} />
          <Metrica rotulo="Conferir" valor={stats.conferir} tom={stats.conferir ? 'amber' : undefined} />
          <Metrica rotulo="Inativados" valor={stats.inut} />
        </div>
        <QuemPosAConta quem={stats.quem} sistema={stats.sistema} onFiltrar={setFilter} />
        <div className="mt-4 flex items-center gap-3">
          <BarraProgresso feito={stats.prontos} total={stats.ativos} rotulo="Lançamentos prontos" />
          <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-500">
            {stats.ativos ? Math.round((stats.prontos / stats.ativos) * 100) : 0}% pronto
          </span>
        </div>
      </div>

      {/* cabeçalho de ponta a ponta (o controle de saldo saiu do sistema, 2026-12-11); ações em massa embaixo */}
      <HeaderForm
        st={{
          banco_conta_contabil: st.banco_conta_contabil ?? '',
          bancos: st.bancos ?? null,
          hist_code_entrada: st.hist_code_entrada,
          hist_code_saida: st.hist_code_saida,
          lote_numero: st.lote_numero,
        }}
        onSave={(f) => header.mutate(f, { onSuccess: () => toast({ texto: 'Cabeçalho salvo' }) })}
        saving={header.isPending}
        lancamentosNaoSalvos={isDirty}
      />

      <BulkBar
        onApply={applyCampos}
        onIgnore={bulkIgnore}
        aplicarEm={aplicarEm}
        onAplicarEm={(v) => escolherAplicarEm(v)}
        onAplicarEmPendentes={(v) => escolherAplicarEm(v, true)}
        grupos={opcoesAplicarEm.grupos}
        pendentes={stats.pend}
        contagem={{ saida: stats.saidas, entrada: stats.entradas, busca: encontradosAtivos }}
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
            ...(stats.sistema ? [{ value: 'sistema' as Filter, label: 'Pelo sistema', count: stats.sistema }] : []),
            ...(stats.quem.padrao ? [{ value: 'padrao' as Filter, label: 'Pelo padrão', count: stats.quem.padrao }] : []),
            { value: 'inativadas', label: 'Inativadas', count: stats.inut },
            { value: 'todas', label: 'Todas', count: transactions.length },
          ]}
        />
        {comBanco && (
          <select
            className="input h-10 w-auto"
            aria-label="Filtrar pelo banco"
            value={bancoFiltro == null ? '' : `b:${bancoFiltro}`}
            onChange={(e) => setBancoFiltro(e.target.value ? e.target.value.slice(2) : null)}
          >
            <option value="">Todos os bancos</option>
            {bancos.map((b) => (
              <option key={b.nome} value={`b:${b.nome}`}>
                {b.nome || 'Sem banco'} ({transactions.filter((t) => (t.banco ?? '') === b.nome).length})
              </option>
            ))}
          </select>
        )}
        <BuscaHistorico busca={busca} className="w-full md:w-auto md:min-w-[18rem] md:max-w-md md:flex-1" />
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
                ativo: true,
                descricao: criterioFiltro,
                onLimpar: () => setClassifFiltro(''),
                textoLimpar: 'tirar o filtro',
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
              {comBanco && <th className="px-2 py-2">Banco</th>}
              <th className="px-2 py-2">Histórico do extrato</th>
              <th className="px-2 py-2 text-right">Valor</th>
              <th className="px-2 py-2">Tipo</th>
              <th className="px-2 py-2">Classificação</th>
              <th className="px-2 py-2">Conta contábil</th>
              <th className="px-2 py-2">Cód. hist.</th>
              <th className="px-2 py-2">Complemento</th>
              <th className="px-2 py-2">No arquivo →</th>
              <th className="px-2 py-2 text-center" title="Quem pôs a conta: você ou o sistema (passe o mouse na etiqueta para ver de onde veio)">
                Quem pôs
              </th>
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
                onContaSaiu={(antes) => conferirContaDaLinha(txn, antes)}
                comBanco={comBanco}
                ladoEntreBancos={entreBancos.lados.get(txn.id)?.lado}
                outroBanco={entreBancos.lados.get(txn.id)?.outro}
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
                    {porClassificacao ? 'Tirar o filtro' : 'Limpar busca'}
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
        </p>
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
        open={!!troca}
        title="Trocar a conta da classificação?"
        message={troca ? textoDaTroca(troca) : ''}
        confirmLabel="Sim"
        cancelLabel="Não"
        danger={false}
        onConfirm={() => {
          troca?.onSim();
          setTroca(null);
        }}
        onCancel={() => {
          troca?.onNao();
          setTroca(null);
        }}
      />

      <Modal
        open={!!dividida}
        onClose={() => setDividida(null)}
        title="Uma classificação, uma conta"
        icone={
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-amber-50 text-amber-600 ring-1 ring-amber-200">
            <IconAlerta className="h-5 w-5" />
          </span>
        }
      >
        {dividida && (
          <>
            <p className="text-sm leading-relaxed text-slate-600">
              A classificação <b className="font-semibold text-slate-800">{dividida.nome}</b> está com{' '}
              {dividida.contas.length} contas neste extrato:{' '}
              {dividida.contas.map((c) => `${c.conta} (${qtdLancamentos(c.n)})`).join(', ')}. Cada classificação vai para
              uma conta só — escolha a que vale para todos os lançamentos dela, neste extrato e, depois de gerado, nos
              próximos meses.
            </p>
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <button className="btn-ghost" onClick={() => setDividida(null)}>
                Cancelar
              </button>
              {dividida.contas.map((c) => (
                <button key={c.conta} className="btn-primary" onClick={() => usarContaNaClassificacao(dividida, c.conta)}>
                  Usar {c.conta} em todos
                </button>
              ))}
            </div>
          </>
        )}
      </Modal>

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
  lancamentosNaoSalvos,
}: {
  st: {
    banco_conta_contabil: string;
    /** planilha com a coluna Banco: uma conta por banco no lugar da "Conta do banco" */
    bancos: { nome: string; conta: string }[] | null;
    hist_code_entrada: string;
    hist_code_saida: string;
    lote_numero: number;
  };
  onSave: (f: {
    banco_conta_contabil?: string;
    contas_banco?: { nome: string; conta: string }[];
    hist_code_entrada?: string;
    hist_code_saida?: string;
    lote_numero?: number;
  }) => void;
  saving: boolean;
  /** trocar a conta de um banco muda as transferências no servidor: o que não foi salvo se perderia */
  lancamentosNaoSalvos: boolean;
}) {
  const [banco, setBanco] = useState(st.banco_conta_contabil);
  const [contas, setContas] = useState(st.bancos ?? []);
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

  useEffect(() => setContas(st.bancos ?? []), [st.bancos]);

  const mudouConta = contas.some((c, i) => c.conta !== st.bancos?.[i]?.conta);
  const salvarAntes = mudouConta && lancamentosNaoSalvos;
  const faltaConta = contas.some((c) => !c.conta) || salvarAntes;
  const dirty =
    mudouConta ||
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
        if (!dirty || saving || faltaConta) return;
        onSave({
          ...(st.bancos?.length ? (mudouConta ? { contas_banco: contas } : {}) : { banco_conta_contabil: banco }),
          hist_code_entrada: he,
          hist_code_saida: hs,
          lote_numero: lote,
        });
      }}
    >
      <p className="card-title">Cabeçalho do Domínio</p>
      {/* 4 campos numa linha; 2 × 2 em tela estreita */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {contas.length ? (
          contas.map((c, i) => (
            <Field key={c.nome} label={`Conta: ${c.nome || 'sem banco'}`}>
              <input
                className="input input-mono h-10"
                inputMode="numeric"
                value={c.conta}
                onChange={(e) =>
                  setContas((cs) => cs.map((x, j) => (j === i ? { ...x, conta: e.target.value.replace(/\D/g, '') } : x)))
                }
              />
            </Field>
          ))
        ) : (
          <Field label="Conta do banco">
            <input className="input input-mono h-10" value={banco} onChange={(e) => setBanco(e.target.value)} />
          </Field>
        )}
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
            {salvarAntes ? 'Salve os lançamentos antes de trocar a conta do banco' : 'Alterado — falta salvar'}
          </span>
        )}
        <button type="submit" className={dirty ? 'btn-primary' : 'btn-ghost'} disabled={!dirty || saving || faltaConta}>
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

/**
 * Quem pôs a conta dos lançamentos prontos — "você 3 · sistema 251 (mês anterior 233, padrão 18)".
 * Clicar em "sistema" ou "padrão" filtra a tabela.
 */
function QuemPosAConta({
  quem,
  sistema,
  onFiltrar,
}: {
  quem: Record<TipoOrigem, number>;
  sistema: number;
  onFiltrar: (f: Filter) => void;
}) {
  const memoria = quem.memoria + quem.conferir;
  if (!quem.voce && !sistema && !memoria) return null;
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500">
      <span className="font-semibold text-slate-600">Quem pôs a conta:</span>
      <span>você {quem.voce}</span>
      {sistema > 0 && (
        <>
          <span aria-hidden>·</span>
          <span>
            <button type="button" className="link" onClick={() => onFiltrar('sistema')} title="Ver só as contas que o sistema pôs">
              sistema {sistema}
            </button>{' '}
            (
            {quem.mes_anterior > 0 && `mês anterior ${quem.mes_anterior}`}
            {quem.mes_anterior > 0 && quem.transferencia > 0 && ', '}
            {quem.transferencia > 0 && `entre bancos ${quem.transferencia}`}
            {quem.mes_anterior + quem.transferencia > 0 && quem.padrao > 0 && ', '}
            {quem.padrao > 0 && (
              <button type="button" className="link" onClick={() => onFiltrar('padrao')} title="Ver só as contas pelo padrão das empresas">
                padrão {quem.padrao}
              </button>
            )}
            )
          </span>
        </>
      )}
      {memoria > 0 && (
        <>
          <span aria-hidden>·</span>
          <span>memória {memoria}</span>
        </>
      )}
    </p>
  );
}
