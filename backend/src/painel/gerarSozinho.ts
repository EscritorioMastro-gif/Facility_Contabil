/**
 * Arquivo do Domínio gerado sozinho — pedido de 2026-12-11: "gere o arquivo
 * sozinho quando estiver em 100%"; "o cliente classifica a primeira vez, na
 * importação eu coloco a conta contábil; se no próximo mês ele classificou e
 * essas classificações já têm conta, gere o arquivo sozinho; se não tiver a
 * conta, segurar pra eu colocar".
 *
 * Quando: extrato do módulo Classificações, 100% classificado e aprovado pelo
 * cliente (aprovação inteira, sem alteração depois). Extrato do módulo
 * Importação nunca entra: lá a conta vem da descrição (memória). Aqui a conta
 * de cada lançamento vem SÓ da classificação que o cliente escolheu — nunca
 * da descrição do extrato (decisão do usuário, 2026-12-11) — pelo que o
 * escritório pôs nos arquivos JÁ GERADOS do mesmo cliente pelo Classificações
 * (migration 0042, historico_contas_classificacao):
 *   - a conta da classificação no mês gerado mais recente em que ela apareceu;
 *   - nesse mês ela foi para mais de uma conta → a usada mais vezes; empate →
 *     segura;
 *   - classificação que nunca foi gerada com conta → falta a conta dela.
 * Faltou conta = o sistema PUXA SOZINHO o extrato para a Importação (pedido de
 * 2026-12-11: "precisa puxar da classificação para a importação? faça
 * automático"), com o cabeçalho da última vez, as contas que ele sabe e o
 * código de histórico em todos os lançamentos; só os das classificações que
 * faltam ficam sem conta (auto_motivo = "Puxado sozinho: falta a conta de…",
 * que o Painel mostra). O escritório põe essas contas e gera — e no mês
 * seguinte a classificação já tem conta. Enquanto ele não gera, o puxado é
 * tentado de novo quando o cliente ganha conta nova (outro mês gerado ou
 * salvo): o que estiver em branco e já tiver conta é preenchido, e sem nada em
 * branco o arquivo sai sozinho. O que o escritório já digitou não é mexido.
 * Segura no Classificações (sem puxar) só o que precisa de escolha na mão: a
 * conta do banco (conta bancária nova, cliente de vários bancos, sem conta no
 * cadastro) ou a transferência com o outro banco sem conta — o motivo fica no
 * Painel, com as contas conhecidas já gravadas. Salvar lançamentos num extrato
 * já gerado do cliente faz esses serem tentados de novo (statements/router.ts).
 *
 * O resto do cabeçalho é o da última vez do mesmo cliente (de preferência da
 * mesma conta bancária): conta do banco, códigos de histórico, lote e o modo
 * do complemento. Sem saldo e sem ordem dos meses: o controle de saldo saiu do
 * sistema (pedido do usuário, 2026-12-11) e o arquivo do Domínio não usa saldo
 * — cada extrato pronto sai sozinho, mesmo com um mês anterior ainda aberto
 * ou um mês mais novo já gerado.
 *
 * Gera pelo mesmo caminho do botão (statements/gerarArquivo.ts), com
 * export_files.automatico = true. Quem dispara: a aprovação do cliente
 * (portal), a busca do PC da pasta (a cada 10 minutos — pega também o mês
 * seguinte de um arquivo que o escritório acabou de gerar) e o Painel do mês.
 * Não tenta de novo o que já tentou enquanto nada mudou (aprovação,
 * classificação, sistema ou um arquivo novo do cliente).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { HttpError } from '../lib/httpError.js';
import { lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { logger } from '../lib/logger.js';
import { contasDasTransferencias, gerarArquivoDominio } from '../statements/gerarArquivo.js';
import { FALHOU_SOZINHO, PUXADO_SOZINHO } from './situacao.js';

// --------------------------------------------------------------------------- #
// regra da conta (pura)
// --------------------------------------------------------------------------- #

/** Quantas vezes a classificação foi para a conta num mês já gerado (historico_contas_classificacao). */
export type HistoricoConta = {
  classificacao_id: string;
  conta_contabil: string;
  /** AAAA-MM-DD — fim do período do extrato (o mês) */
  competencia: string;
  /** ISO em UTC (…Z) — o arquivo mais novo desse mês */
  gerado_em: string;
  /** lançamentos nessa conta nesse mês */
  usos: number;
};

export type LinhaAuto = {
  id: string;
  ordem: number;
  data: string;
  valor: string | number;
  direction: string;
  classificacao_id: string | null;
  conta_contabil: string | null;
  hist_code: string | null;
  ignorado: boolean | null;
  regra_sistema: string | null;
  transferencia_par_id: string | null;
};

export type Falta = {
  classificacao_id: string;
  nome: string;
  lancamentos: number;
  /** vazio = a classificação nunca teve conta; senão as contas empatadas no último mês */
  contas: string[];
};

/** Transferência entre contas com par: a conta é a do outro banco (gerarArquivo), não da classificação. */
const ehTransferenciaComPar = (l: Pick<LinhaAuto, 'regra_sistema' | 'transferencia_par_id'>) =>
  l.regra_sistema === 'transferencia' && !!l.transferencia_par_id;

/** A conta da classificação: a do último mês gerado; duas contas nesse mês → a mais usada; empate → nenhuma. */
export function contaDaClassificacao(hs: HistoricoConta[]): { conta: string; competencia: string } | { contas: string[] } {
  const validos = hs.filter((h) => String(h.conta_contabil ?? '').trim());
  if (!validos.length) return { contas: [] };
  const ultimo = validos.reduce((m, h) => (h.competencia > m ? h.competencia : m), '');
  const usos = new Map<string, number>();
  for (const h of validos) {
    if (h.competencia === ultimo) usos.set(h.conta_contabil.trim(), (usos.get(h.conta_contabil.trim()) ?? 0) + (h.usos || 1));
  }
  const [primeira, segunda] = [...usos].sort((a, b) => b[1] - a[1]);
  if (primeira && (!segunda || primeira[1] > segunda[1])) return { conta: primeira[0], competencia: ultimo };
  const max = primeira?.[1] ?? 0;
  return { contas: [...usos].filter(([, n]) => n === max).map(([c]) => c).sort() };
}

/** "10/2026" de "2026-10-31". */
const mesAno = (competencia: string) => `${competencia.slice(5, 7)}/${competencia.slice(0, 4)}`;

/** A explicação da conta posta pelo mês anterior (etiqueta "sistema · mês anterior" da Revisão, migration 0043). */
export const detalheDoHistorico = (conta: string, competencia: string) => `Conta ${conta} do último mês gerado (${mesAno(competencia)})`;

/**
 * A conta de cada lançamento ativo pela classificação dele (regra no topo do
 * arquivo; a descrição não entra). contas = id do lançamento → conta;
 * detalhes = id do lançamento → de que mês veio; faltam = o que segura.
 */
export function contasPelaClassificacao(
  linhas: LinhaAuto[],
  historico: HistoricoConta[],
  nomes: Map<string, string>,
): { contas: Map<string, string>; detalhes: Map<string, string>; faltam: Falta[] } {
  const porClasse = new Map<string, HistoricoConta[]>();
  for (const h of historico) {
    const l = porClasse.get(h.classificacao_id) ?? [];
    l.push(h);
    porClasse.set(h.classificacao_id, l);
  }
  const decididas = new Map<string, ReturnType<typeof contaDaClassificacao>>();

  const contas = new Map<string, string>();
  const detalhes = new Map<string, string>();
  const faltam = new Map<string, Falta>();
  for (const l of linhas) {
    if (l.ignorado || ehTransferenciaComPar(l) || !l.classificacao_id) continue;
    const id = l.classificacao_id;
    if (!decididas.has(id)) decididas.set(id, contaDaClassificacao(porClasse.get(id) ?? []));
    const d = decididas.get(id)!;
    if ('conta' in d) {
      contas.set(l.id, d.conta);
      detalhes.set(l.id, detalheDoHistorico(d.conta, d.competencia));
      continue;
    }
    const f = faltam.get(id) ?? { classificacao_id: id, nome: nomes.get(id) ?? 'sem nome', lancamentos: 0, contas: d.contas };
    f.lancamentos += 1;
    faltam.set(id, f);
  }
  return { contas, detalhes, faltam: [...faltam.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) };
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** O texto que o Painel do mês mostra no extrato que o sistema puxou sozinho por falta de conta. */
export function motivoDoPuxado(faltam: Falta[]): string {
  const itens = faltam.map((f) =>
    f.contas.length
      ? `${f.nome} (${plural(f.lancamentos, 'lançamento', 'lançamentos')}; no último mês gerado dividida por igual entre as contas ${f.contas.join(' e ')})`
      : `${f.nome} (${plural(f.lancamentos, 'lançamento', 'lançamentos')})`,
  );
  const oQue = itens.length ? `falta a conta de ${itens.join(', ')}` : 'há lançamentos sem conta';
  return `${PUXADO_SOZINHO} ${oQue}. ${FECHO_PUXADO}`.slice(0, 1000);
}

const FECHO_PUXADO = 'As outras classificações já vieram com a conta: ponha a destas e gere — nos próximos meses vai sozinho.';

/**
 * Fins do motivo de quando faltar conta SEGURAVA o extrato no Classificações
 * (antes de 2026-12-11 sem conta nenhuma; depois com as conhecidas): tenta de
 * novo uma vez, e agora ele é puxado sozinho.
 */
const FECHOS_DO_SEGURADO = [
  'Puxe para a Importação e ponha a conta: nos próximos meses vai sozinho.',
  'Puxe para a Importação: as outras classificações já vêm com a conta — ponha só a destas, e nos próximos meses vai sozinho.',
];

// --------------------------------------------------------------------------- #
// cabeçalho (conta do banco etc.) pela última vez do cliente (pura)
// --------------------------------------------------------------------------- #

export type ExtratoAuto = {
  id: string;
  client_id: string;
  period_start: string | null;
  period_end: string | null;
  created_at: string;
  status: string;
  conta_chave: string | null;
  banco_conta_contabil: string | null;
  hist_code_entrada: string | null;
  hist_code_saida: string | null;
  lote_numero: number | null;
  complemento_modo: string | null;
  aprovado_em?: string | null;
  aprovado_pendentes?: number | null;
  classificacao_alterada_em?: string | null;
  sistema_alterou_em?: string | null;
  auto_tentado_em?: string | null;
  auto_motivo?: string | null;
};

export type ClienteAuto = {
  id: string;
  banco_conta_contabil: string | null;
  hist_code_entrada: string | null;
  hist_code_saida: string | null;
};

export type Cabecalho = {
  banco_conta_contabil: string;
  hist_code_entrada: string;
  hist_code_saida: string;
  lote_numero: number;
  complemento_modo: string;
};

const txt = (v: unknown) => String(v ?? '').trim();

/** Dia que ordena os extratos (o mesmo "mês do extrato" do Painel). */
export const diaDoExtrato = (e: Pick<ExtratoAuto, 'period_start' | 'period_end' | 'created_at'>) =>
  e.period_start ?? e.period_end ?? e.created_at.slice(0, 10);

/**
 * gerados = extratos já gerados do cliente, do mais novo para o mais velho.
 * Conta bancária nova (outra conta_chave que nunca foi gerada) ou extrato sem
 * conta reconhecida num cliente de mais de um banco → segura: a conta do banco
 * se escolhe à mão na primeira vez.
 */
export function cabecalhoDoExtrato(
  x: ExtratoAuto,
  gerados: ExtratoAuto[],
  cliente: ClienteAuto,
): { cabecalho: Cabecalho } | { motivo: string } {
  const mesmaConta = x.conta_chave ? gerados.find((g) => g.conta_chave === x.conta_chave) : undefined;
  if (!mesmaConta) {
    if (x.conta_chave && gerados.some((g) => g.conta_chave && g.conta_chave !== x.conta_chave)) {
      return {
        motivo:
          'Conta bancária nova deste cliente: puxe para a Importação à mão na primeira vez, para escolher a conta contábil do banco.',
      };
    }
    const bancos = new Set(gerados.map((g) => txt(g.banco_conta_contabil)).filter(Boolean));
    if (bancos.size > 1) {
      return {
        motivo:
          'O cliente tem mais de uma conta de banco e não deu para saber de qual é este extrato: puxe para a Importação à mão.',
      };
    }
  }
  const base = mesmaConta ?? gerados[0];
  const banco = txt(mesmaConta?.banco_conta_contabil) || txt(x.banco_conta_contabil) || txt(base?.banco_conta_contabil) || txt(cliente.banco_conta_contabil);
  if (!banco) return { motivo: 'Falta a conta contábil do banco (Cadastros → Clientes).' };
  const histE = txt(base?.hist_code_entrada) || txt(x.hist_code_entrada) || txt(cliente.hist_code_entrada);
  const histS = txt(base?.hist_code_saida) || txt(x.hist_code_saida) || txt(cliente.hist_code_saida);
  if (!histE || !histS) return { motivo: 'Faltam os códigos de histórico de entrada e saída (Cadastros → Clientes).' };
  return {
    cabecalho: {
      banco_conta_contabil: banco,
      hist_code_entrada: histE,
      hist_code_saida: histS,
      lote_numero: base?.lote_numero ?? 1,
      complemento_modo: txt(base?.complemento_modo) || 'extrato_classificacao',
    },
  };
}

/** Começo do motivo das regras de saldo/ordem dos meses, retiradas em 2026-12-11. */
const REGRAS_QUE_SAIRAM = ['Este mês ficou para trás:', 'Esperando o extrato de '];

/** Aprovação inteira (sem pendentes) e nada mudado depois dela. */
export const aprovadoInteiro = (x: ExtratoAuto) =>
  !!x.aprovado_em &&
  (x.aprovado_pendentes ?? 0) === 0 &&
  (!x.classificacao_alterada_em || x.classificacao_alterada_em <= x.aprovado_em);

/** Já tentou depois da última mudança que poderia destravar? Então não tenta de novo. */
export function jaTentouSemMudanca(x: ExtratoAuto, ultimoArquivoDoEscritorio: string | null): boolean {
  if (!x.auto_tentado_em) return false;
  // segurado por uma regra que saiu (ordem dos meses / saldo): tenta de novo
  if (REGRAS_QUE_SAIRAM.some((r) => (x.auto_motivo ?? '').startsWith(r))) return false;
  // segurado por falta de conta (antes de puxar sozinho): tenta de novo, para puxar
  if (FECHOS_DO_SEGURADO.some((f) => (x.auto_motivo ?? '').includes(f))) return false;
  const mudancas = [x.aprovado_em, x.classificacao_alterada_em, x.sistema_alterou_em, ultimoArquivoDoEscritorio].filter(
    (v): v is string => !!v,
  );
  return mudancas.every((m) => new Date(m).getTime() <= new Date(x.auto_tentado_em!).getTime());
}

// --------------------------------------------------------------------------- #
// a varredura
// --------------------------------------------------------------------------- #

const COLS_EXTRATO =
  'id, client_id, period_start, period_end, created_at, status, conta_chave, banco_conta_contabil, hist_code_entrada, hist_code_saida, lote_numero, complemento_modo, aprovado_em, aprovado_pendentes, classificacao_alterada_em, sistema_alterou_em, auto_tentado_em, auto_motivo';
const COLS_LINHA =
  'id, ordem, data, valor, direction, classificacao_id, conta_contabil, hist_code, ignorado, regra_sistema, transferencia_par_id';

/** Ids por pedido no `.in()` (a lista vai na URL). */
const IDS_POR_PEDIDO = 100;

export type ResultadoVarredura = { gerados: string[]; puxados: string[]; segurados: string[] };

type Resultado = 'gerado' | 'puxado' | 'segurado' | 'nao_pronto';

async function segurar(
  admin: SupabaseClient,
  escritorioId: string,
  id: string,
  motivo: string,
  { tentativa = true }: { tentativa?: boolean } = {},
) {
  const { error } = await admin
    .from('statements')
    .update({
      auto_motivo: motivo.slice(0, 1000),
      ...(tentativa ? { auto_tentado_em: new Date().toISOString() } : {}),
    })
    .eq('id', id)
    .eq('owner_id', escritorioId);
  if (error) throw mapPgrstError(error, 'anotar por que o extrato não foi gerado sozinho');
}

async function marcarTentativa(admin: SupabaseClient, escritorioId: string, id: string) {
  const { error } = await admin
    .from('statements')
    .update({ auto_tentado_em: new Date().toISOString() })
    .eq('id', id)
    .eq('owner_id', escritorioId);
  if (error) throw mapPgrstError(error, 'anotar a tentativa de gerar sozinho');
}

async function lerHistorico(admin: SupabaseClient, escritorioId: string, clientId: string) {
  return lerTodas<HistoricoConta>(
    (de, ate) =>
      admin.rpc('historico_contas_classificacao', { p_owner: escritorioId, p_client: clientId, p_de: de, p_ate: ate }) as unknown as PromiseLike<{
        data: HistoricoConta[] | null;
        error: never;
      }>,
    'ler as contas das classificações',
  );
}

/**
 * Extrato puxado ou segurado por falta de conta: grava já as contas que o
 * sistema sabe (pela classificação), tira a conta dos lançamentos das
 * classificações que faltam e põe o código de histórico em todos — na
 * Importação só falta a conta desses. Não para nada por erro aqui: o motivo
 * continua valendo e a tela abre como antes.
 */
export async function preencherConhecidas(
  admin: SupabaseClient,
  escritorioId: string,
  statementId: string,
  ativos: LinhaAuto[],
  contas: Map<string, string>,
  hist: { entrada: string; saida: string },
  detalhes: Map<string, string> = new Map(),
): Promise<void> {
  try {
    const gravar = ativos.filter((l) => contas.has(l.id) && (txt(l.conta_contabil) !== contas.get(l.id) || !txt(l.hist_code)));
    if (gravar.length) {
      const { error } = await admin.rpc('aplicar_contas_automaticas', {
        p_owner: escritorioId,
        p_statement: statementId,
        p_contas: gravar.map((l) => ({
          id: l.id,
          conta_contabil: contas.get(l.id),
          hist_code: l.direction === 'entrada' ? hist.entrada : hist.saida,
          origem: 'historico',
          detalhe: detalhes.get(l.id) ?? null,
        })),
      });
      if (error) throw mapPgrstError(error, 'gravar as contas conhecidas');
    }
    // conta que não veio da classificação (memória da descrição, ou de uma classificação que o cliente trocou)
    const limpar = ativos
      .filter((l) => !contas.has(l.id) && !ehTransferenciaComPar(l) && txt(l.conta_contabil))
      .map((l) => l.id);
    for (let i = 0; i < limpar.length; i += IDS_POR_PEDIDO) {
      const { error } = await admin
        .from('transactions')
        .update({ conta_contabil: null, origem_preenchimento: 'vazio' })
        .in('id', limpar.slice(i, i + IDS_POR_PEDIDO))
        .eq('statement_id', statementId)
        .eq('owner_id', escritorioId);
      if (error) throw mapPgrstError(error, 'tirar a conta das classificações que faltam');
    }
    // o código de histórico do cabeçalho também nos que ficam sem conta: na Importação falta só a conta
    for (const [sentido, codigo] of [['entrada', hist.entrada], ['saida', hist.saida]] as const) {
      const semHist = ativos
        .filter((l) => !contas.has(l.id) && !ehTransferenciaComPar(l) && !txt(l.hist_code) && (sentido === 'entrada') === (l.direction === 'entrada'))
        .map((l) => l.id);
      for (let i = 0; i < semHist.length; i += IDS_POR_PEDIDO) {
        const { error } = await admin
          .from('transactions')
          .update({ hist_code: codigo })
          .in('id', semHist.slice(i, i + IDS_POR_PEDIDO))
          .eq('statement_id', statementId)
          .eq('owner_id', escritorioId);
        if (error) throw mapPgrstError(error, 'pôr o código de histórico nos que faltam');
      }
    }
  } catch (e) {
    logger.warn({ err: e, statementId }, 'geração sozinha: não deu para preencher as contas conhecidas do segurado');
  }
}

async function tentarExtrato(
  admin: SupabaseClient,
  escritorioId: string,
  x: ExtratoAuto,
  ctx: Contexto,
): Promise<Resultado> {
  const linhas = await lerTodas<LinhaAuto>(
    (de, ate) =>
      admin.from('transactions').select(COLS_LINHA).eq('statement_id', x.id).eq('owner_id', escritorioId).order('ordem').range(de, ate),
    'ler os lançamentos',
  );
  const ativos = linhas.filter((l) => !l.ignorado);
  if (!ativos.length || ativos.some((l) => !l.classificacao_id)) return 'nao_pronto';

  const ids = [...new Set(ativos.map((l) => l.classificacao_id!))];
  const { data: classes, error: cErr } = await admin.from('classificacoes').select('id, nome').in('id', ids);
  if (cErr) throw mapPgrstError(cErr, 'ler as classificações');
  const nomes = new Map((classes ?? []).map((c) => [String(c.id), String(c.nome)]));

  const { contas, detalhes, faltam } = contasPelaClassificacao(ativos, ctx.historico, nomes);
  const cab = cabecalhoDoExtrato(x, ctx.gerados, ctx.cliente);
  // segurou (falta escolher na mão): as contas conhecidas já ficam nos lançamentos (códigos de histórico da última vez do cliente)
  const segurarPreenchido = async (motivo: string): Promise<Resultado> => {
    const hist =
      'cabecalho' in cab
        ? { entrada: cab.cabecalho.hist_code_entrada, saida: cab.cabecalho.hist_code_saida }
        : { entrada: txt(ctx.cliente.hist_code_entrada) || '138', saida: txt(ctx.cliente.hist_code_saida) || '186' };
    await preencherConhecidas(admin, escritorioId, x.id, ativos, contas, hist, detalhes);
    await segurar(admin, escritorioId, x.id, motivo);
    return 'segurado';
  };
  if ('motivo' in cab) return segurarPreenchido(cab.motivo);
  try {
    await contasDasTransferencias(admin, ativos, cab.cabecalho.banco_conta_contabil);
  } catch (e) {
    if (e instanceof HttpError) return segurarPreenchido(e.message);
    throw e;
  }

  // daqui em diante o extrato é da Importação: só um pedido leva (status ainda 'classificacao')
  const agora = new Date().toISOString();
  const { data: pego, error: uErr } = await admin
    .from('statements')
    .update({
      ...cab.cabecalho,
      status: 'revisao',
      auto_motivo: faltam.length ? motivoDoPuxado(faltam) : null,
      auto_tentado_em: agora,
    })
    .eq('id', x.id)
    .eq('owner_id', escritorioId)
    .eq('status', 'classificacao')
    .select('id')
    .maybeSingle();
  if (uErr) throw mapPgrstError(uErr, 'puxar o extrato para a Importação');
  if (!pego) return 'nao_pronto';

  if (faltam.length) {
    // puxado sozinho: na Importação, só as classificações que faltam ficam sem conta
    const hist = { entrada: cab.cabecalho.hist_code_entrada, saida: cab.cabecalho.hist_code_saida };
    await preencherConhecidas(admin, escritorioId, x.id, ativos, contas, hist, detalhes);
    logger.info({ statementId: x.id, faltam: faltam.length }, 'extrato puxado sozinho para a Importação (falta conta)');
    return 'puxado';
  }

  const histDe = (l: LinhaAuto) => (l.direction === 'entrada' ? cab.cabecalho.hist_code_entrada : cab.cabecalho.hist_code_saida);
  const { error: aErr } = await admin.rpc('aplicar_contas_automaticas', {
    p_owner: escritorioId,
    p_statement: x.id,
    p_contas: ativos
      .filter((l) => contas.has(l.id) || !txt(l.hist_code))
      .map((l) => ({
        id: l.id,
        conta_contabil: contas.get(l.id) ?? txt(l.conta_contabil),
        hist_code: histDe(l),
        origem: 'historico',
        detalhe: detalhes.get(l.id) ?? null,
      })),
  });
  try {
    if (aErr) throw mapPgrstError(aErr, 'gravar as contas nos lançamentos');
    await gerarArquivoDominio(admin, { statementId: x.id, escritorioId, geradoPor: escritorioId, automatico: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.warn({ err: e, statementId: x.id }, 'geração sozinha: o arquivo não saiu (o extrato ficou na Importação)');
    await segurar(admin, escritorioId, x.id, `${FALHOU_SOZINHO} ${msg} O extrato ficou na Importação.`);
    return 'segurado';
  }
  logger.info({ statementId: x.id }, 'arquivo do Domínio gerado sozinho');
  return 'gerado';
}

/**
 * Puxado sozinho que continua na Importação: o cliente ganhou conta nova →
 * preenche o que está em branco e já tem conta (o que o escritório digitou
 * fica); sem nada em branco, o arquivo sai sozinho.
 */
async function tentarPuxado(admin: SupabaseClient, escritorioId: string, x: ExtratoAuto, ctx: Contexto): Promise<Resultado> {
  const linhas = await lerTodas<LinhaAuto>(
    (de, ate) =>
      admin.from('transactions').select(COLS_LINHA).eq('statement_id', x.id).eq('owner_id', escritorioId).order('ordem').range(de, ate),
    'ler os lançamentos',
  );
  const emBranco = linhas.filter((l) => !l.ignorado && !ehTransferenciaComPar(l) && !txt(l.conta_contabil));
  const ids = [...new Set(emBranco.map((l) => l.classificacao_id).filter((v): v is string => !!v))];
  let nomes = new Map<string, string>();
  if (ids.length) {
    const { data: classes, error: cErr } = await admin.from('classificacoes').select('id, nome').in('id', ids);
    if (cErr) throw mapPgrstError(cErr, 'ler as classificações');
    nomes = new Map((classes ?? []).map((c) => [String(c.id), String(c.nome)]));
  }
  const { contas, detalhes, faltam } = contasPelaClassificacao(emBranco, ctx.historico, nomes);
  const histDe = (l: LinhaAuto) => (l.direction === 'entrada' ? txt(x.hist_code_entrada) : txt(x.hist_code_saida));
  if (contas.size) {
    const { error } = await admin.rpc('aplicar_contas_automaticas', {
      p_owner: escritorioId,
      p_statement: x.id,
      p_contas: emBranco
        .filter((l) => contas.has(l.id))
        .map((l) => ({ id: l.id, conta_contabil: contas.get(l.id), hist_code: histDe(l), origem: 'historico', detalhe: detalhes.get(l.id) ?? null })),
    });
    if (error) throw mapPgrstError(error, 'gravar as contas nos lançamentos');
  }
  const aindaEmBranco = emBranco.filter((l) => !contas.has(l.id)).length;
  if (aindaEmBranco) {
    await segurar(admin, escritorioId, x.id, motivoDoPuxado(faltam));
    return 'puxado';
  }
  // tudo com conta: gera (só se ainda está na Importação)
  const { data: pego, error: uErr } = await admin
    .from('statements')
    .update({ auto_motivo: null, auto_tentado_em: new Date().toISOString() })
    .eq('id', x.id)
    .eq('owner_id', escritorioId)
    .eq('status', 'revisao')
    .select('id')
    .maybeSingle();
  if (uErr) throw mapPgrstError(uErr, 'anotar a tentativa de gerar sozinho');
  if (!pego) return 'nao_pronto';
  try {
    await gerarArquivoDominio(admin, { statementId: x.id, escritorioId, geradoPor: escritorioId, automatico: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.warn({ err: e, statementId: x.id }, 'geração sozinha: o arquivo do puxado não saiu (ficou na Importação)');
    await segurar(admin, escritorioId, x.id, `${FALHOU_SOZINHO} ${msg} O extrato ficou na Importação.`);
    return 'segurado';
  }
  logger.info({ statementId: x.id }, 'arquivo do Domínio gerado sozinho (puxado antes por falta de conta)');
  return 'gerado';
}

type Contexto = { cliente: ClienteAuto; gerados: ExtratoAuto[]; historico: HistoricoConta[]; ultimoArquivo: string | null };

async function carregarCliente(admin: SupabaseClient, escritorioId: string, cid: string): Promise<Contexto | null> {
  const { data: cliente, error: clErr } = await admin
    .from('clients')
    .select('id, banco_conta_contabil, hist_code_entrada, hist_code_saida')
    .eq('id', cid)
    .eq('owner_id', escritorioId)
    .maybeSingle();
  if (clErr) throw mapPgrstError(clErr, 'ler o cliente');
  if (!cliente) return null;
  const gerados = (
    await lerTodas<ExtratoAuto>(
      (de, ate) =>
        admin
          .from('statements')
          .select(COLS_EXTRATO)
          .eq('owner_id', escritorioId)
          .eq('client_id', cid)
          .eq('status', 'gerado')
          .order('id')
          .range(de, ate),
      'ler os extratos já gerados',
    )
  ).sort((a, b) => diaDoExtrato(b).localeCompare(diaDoExtrato(a)));
  const historico = await lerHistorico(admin, escritorioId, cid);
  // o arquivo mais novo do cliente que ensinou conta (ISO em UTC: compara como texto)
  const ultimoArquivo = historico.reduce<string | null>((m, h) => (!m || h.gerado_em > m ? h.gerado_em : m), null);
  return { cliente: cliente as ClienteAuto, gerados, historico, ultimoArquivo };
}

async function varrer(admin: SupabaseClient, escritorioId: string, clientId?: string): Promise<ResultadoVarredura> {
  const out: ResultadoVarredura = { gerados: [], puxados: [], segurados: [] };
  const classificados = (
    await lerTodas<ExtratoAuto>((de, ate) => {
      let q = admin
        .from('statements')
        .select(COLS_EXTRATO)
        .eq('owner_id', escritorioId)
        .eq('origem_modulo', 'classificacao')
        .eq('status', 'classificacao')
        .not('aprovado_em', 'is', null);
      if (clientId) q = q.eq('client_id', clientId);
      return q.order('id').range(de, ate);
    }, 'procurar extratos prontos para gerar')
  ).filter(aprovadoInteiro);
  // puxados sozinho por falta de conta que ainda estão na Importação
  const puxados = (
    await lerTodas<ExtratoAuto>((de, ate) => {
      let q = admin
        .from('statements')
        .select(COLS_EXTRATO)
        .eq('owner_id', escritorioId)
        .eq('origem_modulo', 'classificacao')
        .eq('status', 'revisao')
        .not('auto_motivo', 'is', null);
      if (clientId) q = q.eq('client_id', clientId);
      return q.order('id').range(de, ate);
    }, 'procurar extratos puxados sozinho')
  ).filter((x) => (x.auto_motivo ?? '').startsWith(PUXADO_SOZINHO));
  const candidatos = [...classificados, ...puxados];
  if (!candidatos.length) return out;

  // filtro barato: nada mudou no extrato e nenhum arquivo novo no escritório desde a última tentativa
  const { data: ult, error: eErr } = await admin
    .from('export_files')
    .select('gerado_em')
    .eq('owner_id', escritorioId)
    .order('gerado_em', { ascending: false })
    .limit(1);
  if (eErr) throw mapPgrstError(eErr, 'ler o último arquivo gerado');
  const ultimoDoEscritorio = (ult?.[0]?.gerado_em as string | undefined) ?? null;
  const aTentar = candidatos.filter((x) => !jaTentouSemMudanca(x, ultimoDoEscritorio));
  if (!aTentar.length) return out;

  const clientes = [...new Set(aTentar.map((x) => x.client_id))].sort();
  for (const cid of clientes) {
    try {
      let ctx: Contexto | null | undefined;
      const doCliente = aTentar.filter((x) => x.client_id === cid).sort((a, b) => diaDoExtrato(a).localeCompare(diaDoExtrato(b)));
      for (const x of doCliente) {
        if (ctx === undefined) ctx = await carregarCliente(admin, escritorioId, cid);
        if (!ctx) break;
        if (jaTentouSemMudanca(x, ctx.ultimoArquivo)) {
          // o arquivo novo do escritório foi de outro cliente: só anota que olhou
          await marcarTentativa(admin, escritorioId, x.id);
          continue;
        }
        const r = x.status === 'revisao' ? await tentarPuxado(admin, escritorioId, x, ctx) : await tentarExtrato(admin, escritorioId, x, ctx);
        if (r === 'gerado') {
          out.gerados.push(x.id);
          ctx.gerados.unshift({ ...x, status: 'gerado' });
        } else if (r === 'puxado') out.puxados.push(x.id);
        else if (r === 'segurado') out.segurados.push(x.id);
      }
    } catch (e) {
      logger.warn({ err: e, clientId: cid }, 'geração sozinha: falhou neste cliente (segue com os outros)');
    }
  }
  return out;
}

// uma varredura por escritório de cada vez; pedido no meio = roda de novo no fim
const rodando = new Map<string, Promise<ResultadoVarredura>>();
const deNovo = new Set<string>();

/**
 * Gera sozinho o que estiver pronto no escritório (ou só no cliente). Nunca
 * deixa erro escapar pra quem chamou: o motivo fica no extrato / no log.
 */
export function gerarProntos(
  admin: SupabaseClient,
  escritorioId: string,
  opts: { clientId?: string } = {},
): Promise<ResultadoVarredura> {
  const atual = rodando.get(escritorioId);
  if (atual) {
    deNovo.add(escritorioId);
    return atual;
  }
  const p = (async () => {
    const total: ResultadoVarredura = { gerados: [], puxados: [], segurados: [] };
    let clientId = opts.clientId;
    do {
      deNovo.delete(escritorioId);
      try {
        const r = await varrer(admin, escritorioId, clientId);
        total.gerados.push(...r.gerados);
        total.puxados.push(...r.puxados);
        total.segurados.push(...r.segurados);
      } catch (e) {
        logger.warn({ err: e }, 'geração sozinha: a varredura falhou');
      }
      clientId = undefined; // pedido que chegou no meio: olha o escritório inteiro
    } while (deNovo.has(escritorioId));
    return total;
  })().finally(() => rodando.delete(escritorioId));
  rodando.set(escritorioId, p);
  return p;
}

/** Dispara sem esperar (depois de responder a quem pediu). */
export function agendarGerarProntos(admin: SupabaseClient, escritorioId: string, opts: { clientId?: string } = {}): void {
  setImmediate(() => {
    void gerarProntos(admin, escritorioId, opts);
  });
}

/** Do extrato (aprovação do cliente): acha o escritório e o cliente e dispara. */
export function agendarDoExtrato(admin: SupabaseClient, statementId: string): void {
  setImmediate(() => {
    void (async () => {
      try {
        const { data } = await admin.from('statements').select('owner_id, client_id').eq('id', statementId).maybeSingle();
        if (data?.owner_id) await gerarProntos(admin, String(data.owner_id), { clientId: String(data.client_id) });
      } catch (e) {
        logger.warn({ err: e, statementId }, 'geração sozinha: não deu para disparar pela aprovação');
      }
    })();
  });
}
