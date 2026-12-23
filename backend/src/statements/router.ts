import { Router } from 'express';
import multer from 'multer';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LIMITE_LINHAS, emLotes, lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { badRequest, forbidden, HttpError, notFound } from '../lib/httpError.js';
import { logger } from '../lib/logger.js';
import { travaDoArquivo } from '../lib/travaArquivo.js';
import { escritorioDe, souAdminDoEscritorio } from '../lib/escritorio.js';
import {
  bulkUpdateTransactionsSchema,
  classificarStatementSchema,
  createStatementExcelSchema,
  createStatementSchema,
  lerPlanilhaSchema,
  listStatementsQuerySchema,
  reimportStatementSchema,
  updateStatementSchema,
  type CreateStatement,
  type ExcelMapeamento,
} from './schema.js';
import { callParser, callParserExcel, lerPlanilha, type ParseResult } from './parserClient.js';
import { classify, memoryKey, type Rule } from '../rules/match.js';
import { lerMemorias, reaplicarMemoria, type MemoriaReaplicada } from '../rules/reaplicar.js';
import { contasPorClassificacao, type ContaPelaClassificacao } from '../rules/porClassificacao.js';
import { gerarArquivoDominio } from './gerarArquivo.js';
import { sugerirClassificacoes } from '../classificacoes/memoria.js';
import { chaveDoItem, classificacoesPeloNome, nomeDaLista } from '../classificacoes/grupo.js';
import { classificarPeloSistema } from '../classificacoes/sistema.js';
import { impressaoDoExtrato } from './impressao.js';
import { conferirTravas, type Conferencia, type PedidoTravas, type QuemEnvia } from './travas.js';
import {
  acharBanco,
  bancosDoExtrato,
  contaUnica,
  guardarBancos,
  lerBancos,
  type BancoDaMemoria,
  type ContaDoBanco,
} from './bancos.js';
import { ehNomeDeTransferencia, paresCertos } from './entreBancos.js';
import type { ComplementoModo } from '../dominio/complemento.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

const BUCKET = 'statements';
const STMT_COLS =
  'id, client_id, arquivo_nome, storage_path, formato, banco_id, conta_ofx, period_start, period_end, banco_conta_contabil, hist_code_entrada, hist_code_saida, lote_numero, saldo_inicial, saldo_final, complemento_modo, status, origem_modulo, excel_mapeamento, erro_msg, totais, created_at, updated_at, aprovado_em, aprovado_por_email, aprovado_qtd, aprovado_pendentes, classificacao_alterada_em, titular_doc, conta_chave, conferencia, sistema_alterou_em, bancos';
const TXN_COLS =
  'id, ordem, data, descricao_raw, valor, direction, conta_contabil, hist_code, hist_complemento, cod_complemento_hist, ignorado, regra_id, origem_preenchimento, origem_detalhe, classificacao_id, classificacao_origem, aprovado_classificacao_id, regra_sistema, transferencia_par_id, sistema_antes_id, sistema_alterou_em, banco';

/**
 * Só o cliente classifica (pedido de 2026-11-24, migration 0031): o login do
 * escritório — administrador incluso — consulta as classificações, mas não
 * grava, não troca o arquivo de um extrato que o cliente já aprovou (apagaria o
 * que ele classificou) e só o administrador exclui extrato aprovado (o
 * histórico de aprovações vai junto). O banco recusa o mesmo por conta própria.
 */
const SO_O_CLIENTE_CLASSIFICA =
  'A classificação é feita só pelo cliente, no acesso dele — o escritório só consulta. ' +
  'Se alguma estiver errada, peça ao cliente para corrigir e aprovar de novo.';
const REIMPORTAR_APROVADO =
  'O cliente já aprovou classificações deste extrato — trocar o arquivo apagaria o que ele classificou. ' +
  'Se o arquivo está errado, envie o certo como um extrato novo.';
const EXCLUIR_APROVADO =
  'Este extrato tem classificações aprovadas pelo cliente — só quem administra o escritório (Cadastros → Equipe) pode excluir.';

/** Soma líquida (em centavos) de TODOS os lançamentos — inativados inclusos. */
function movimentoCents(txns: Array<{ direction: string; valor: string | number }>): number {
  return txns.reduce((acc, t) => {
    const v = Math.round(Number(t.valor) * 100);
    return acc + (t.direction === 'entrada' ? v : -v);
  }, 0);
}

export const statementsRouter = Router();

function db(req: { supabase?: SupabaseClient }): SupabaseClient {
  if (!req.supabase) throw new Error('supabase client ausente');
  return req.supabase;
}

const EXT_TO_FORMAT: Record<string, string> = {
  pdf: 'pdf',
  ofx: 'ofx',
  qfx: 'ofx',
  csv: 'csv',
  txt: 'csv',
  xls: 'xls',
  xlsx: 'xlsx',
};

export function detectFormat(filename: string): string | null {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return EXT_TO_FORMAT[ext] ?? null;
}

/** Nova importação Excel: só planilha (.xlsm é .xlsx com macro — lido igual). */
function formatoPlanilha(filename: string): 'xls' | 'xlsx' | null {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'xls') return 'xls';
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  return null;
}

const TIPO_POR_EXTENSAO: Record<string, string> = {
  pdf: 'application/pdf',
  ofx: 'application/x-ofx',
  qfx: 'application/x-ofx',
  csv: 'text/csv',
  txt: 'text/plain',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
};

/** Tipo gravado no Storage pela extensão já aceita pelo sistema — nunca o que o
 *  navegador declarou (dá pra mandar "text/html" com nome de .pdf). */
export function tipoPorNome(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return TIPO_POR_EXTENSAO[ext] ?? 'application/octet-stream';
}

export function sanitizeName(name: string): string {
  const parts = name.split('.');
  const ext = parts.length > 1 ? `.${parts.pop()!.toLowerCase()}` : '';
  const base = parts
    .join('.')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80);
  return `${base || 'extrato'}${ext}`;
}

/** Por que o resultado do parser não pode ser gravado — null quando pode. */
export function motivoRecusa(parseErr: unknown, parsed: ParseResult | null): string | null {
  if (parseErr) return parseErr instanceof Error ? parseErr.message : 'falha ao ler o extrato';
  if (!parsed?.transactions.length) return parsed?.warnings[0] ?? 'Nenhum lançamento encontrado no extrato';
  if (parsed.transactions.length > LIMITE_LINHAS) {
    return (
      `O extrato tem ${parsed.transactions.length.toLocaleString('pt-BR')} lançamentos — o limite é ` +
      `${LIMITE_LINHAS.toLocaleString('pt-BR')}. Divida em períodos menores.`
    );
  }
  return null;
}

function buildTotais(txns: ParseResult['transactions']) {
  const entradas = txns.filter((t) => t.direction === 'entrada');
  const saidas = txns.filter((t) => t.direction === 'saida');
  const sum = (arr: typeof txns) => arr.reduce((a, t) => a + t.amount_cents, 0);
  return {
    qtd: txns.length,
    entradas: { n: entradas.length, valor_cents: sum(entradas) },
    saidas: { n: saidas.length, valor_cents: sum(saidas) },
  };
}

/** Lançamentos por insert (o mesmo tamanho de página das leituras). */
const LOTE_GRAVACAO = 1000;

/** O login do pedido, como as travas registram quem enviou. */
export function quemEnvia(req: { auth?: { userId: string; email?: string | null } }, papel: QuemEnvia['papel']): QuemEnvia {
  return { papel, userId: req.auth!.userId, email: req.auth?.email ?? null };
}

/**
 * Travas de entrada (travas.ts): extrato repetido, de outra empresa, sem
 * identificação ou sobreposto → apaga o extrato que acabou de ser criado (e o
 * arquivo) e devolve o 409 com o que falta resolver. Passou → o que gravar.
 */
export async function descartarSeTravado(
  supabase: SupabaseClient,
  p: {
    ownerId: string;
    empresa: { id: string; razao_social: string; cnpj: string };
    statementId: string;
    parsed: ParseResult;
    storagePath: string | null;
    quem: QuemEnvia;
    pedido: PedidoTravas;
    origem?: 'extrato' | 'planilha';
    visiveis?: Set<string> | null;
  },
): Promise<Conferencia> {
  try {
    return await conferirTravas(supabase, {
      ownerId: p.ownerId,
      empresa: p.empresa,
      parsed: p.parsed,
      excetoId: p.statementId,
      quem: p.quem,
      pedido: p.pedido,
      origem: p.origem,
      visiveis: p.visiveis,
    });
  } catch (err) {
    if (err instanceof HttpError && err.status === 409) {
      if (p.storagePath) {
        const { error } = await supabase.storage.from(BUCKET).remove([p.storagePath]);
        if (error) logger.warn({ error }, 'falha ao apagar o arquivo do extrato recusado');
      }
      await supabase.from('statements').delete().eq('id', p.statementId);
    }
    throw err;
  }
}

/**
 * Classifica os lançamentos lidos (memória do cliente), grava na `transactions`
 * e finaliza o `statement` (período, totais, saldo_final, status final dado).
 * Usado pela importação nova, pela reimportação e pelo módulo Classificação.
 */
export async function gravarLancamentos(
  supabase: SupabaseClient,
  p: {
    ownerId: string;
    statementId: string;
    clientId: string;
    histEntrada: string;
    histSaida: string;
    saldoInicial: number;
    parsed: ParseResult;
    arquivoNome: string;
    formato: string;
    storagePath: string | null;
    statusFinal: 'revisao' | 'classificacao';
    /** como passou pelas travas de entrada (titular, conta, quem confirmou/liberou) */
    conferencia: Conferencia;
    /** planilha com a coluna Banco: a conta de cada um (bancos.ts) */
    bancos?: ContaDoBanco[];
  },
) {
  // memória só ajuda a pré-preencher: se a leitura falhar, grava sem ela
  let rules: Rule[] = [];
  try {
    rules = await lerMemorias(supabase, p.clientId);
  } catch (err) {
    logger.warn({ err }, 'falha ao ler memórias (segue sem pré-preencher)');
  }

  // módulo Classificação: descrição já classificada antes na empresa vem classificada
  const sugestao =
    p.statusFinal === 'classificacao'
      ? await sugerirClassificacoes(supabase, {
          clientId: p.clientId,
          lancamentos: p.parsed.transactions.map((t) => ({ direction: t.direction, descricao: t.description })),
          excetoExtrato: p.statementId,
        })
      : () => null;

  // Nova importação Excel com a coluna Classificação: o nome escrito na planilha
  // é a classificação do lançamento (o que não está na lista da empresa entra nela)
  const escritas = p.parsed.transactions.filter((t) => t.classificacao?.trim());
  let daPlanilha = new Map<string, string>();
  if (escritas.length) {
    try {
      daPlanilha = await classificacoesPeloNome(supabase, {
        ownerId: p.ownerId,
        clientId: p.clientId,
        itens: escritas.map((t) => ({ direction: t.direction, nome: t.classificacao! })),
      });
    } catch (err) {
      // o operador pediu a coluna: sem ela não grava pela metade — o extrato vira erro (Histórico)
      await supabase
        .from('statements')
        .update({ status: 'erro', erro_msg: 'falha ao gravar as classificações da planilha' })
        .eq('id', p.statementId);
      throw err;
    }
  }

  // planilha com a coluna Classificação: a conta é a da classificação; a memória
  // pela descrição só entra quando a classificação ainda não tem conta
  let contasDaClasse = new Map<string, ContaPelaClassificacao>();
  if (daPlanilha.size) {
    try {
      contasDaClasse = await contasPorClassificacao(supabase, { clientId: p.clientId, exceto: p.statementId });
    } catch (err) {
      logger.warn({ err }, 'falha ao ler as contas das classificações (segue só com a memória)');
    }
  }

  const bancoDe = acharBanco(p.bancos);
  const rows = p.parsed.transactions.map((t, i) => {
    const daMemoria = classify(rules, { direction: t.direction, description: t.description });
    const escrita = t.classificacao
      ? daPlanilha.get(chaveDoItem({ direction: t.direction, nome: nomeDaLista(t.classificacao) }))
      : undefined;
    const s = escrita
      ? { classificacao_id: escrita, origem: null }
      : sugestao({ direction: t.direction, descricao: t.description });
    // transferência pode ir cada uma para uma conta: a descrição, que é mais certeira, vem antes
    const pelaDescricao = ehNomeDeTransferencia(t.classificacao) && !!daMemoria?.rule.conta_contabil;
    const daClasse = escrita && !pelaDescricao ? contasDaClasse.get(escrita) : undefined;
    // o histórico e o complemento da memória são da conta dela: outra conta, não valem
    const m = daClasse && daMemoria?.rule.conta_contabil !== daClasse.conta ? null : daMemoria;
    const histPadrao = t.direction === 'entrada' ? p.histEntrada : p.histSaida;
    return {
      owner_id: p.ownerId,
      statement_id: p.statementId,
      ordem: i,
      data: t.date,
      descricao_raw: t.description,
      valor: (t.amount_cents / 100).toFixed(2),
      direction: t.direction,
      conta_contabil: daClasse?.conta ?? m?.rule.conta_contabil ?? null,
      hist_code: m?.rule.hist_code ?? histPadrao,
      hist_complemento: m?.rule.hist_complemento_template ?? '',
      cod_complemento_hist: '0',
      regra_id: m?.rule.id ?? null,
      origem_preenchimento: daClasse ? 'historico' : (m?.origem ?? 'vazio'),
      origem_detalhe: daClasse?.detalhe ?? null,
      classificacao_id: s?.classificacao_id ?? null,
      classificacao_origem: s?.origem ?? null,
      raw: t.raw ?? {},
      ...(p.bancos ? { banco: bancoDe(t.banco)?.nome || null } : {}),
    };
  });

  // transferência entre os bancos da planilha: cada ponta com a conta do outro
  // banco (no arquivo entra uma vez só — gerarArquivo.ts)
  if (p.bancos) {
    const linhas = p.parsed.transactions.flatMap((t, i) =>
      ehNomeDeTransferencia(t.classificacao)
        ? [{ id: String(i), data: t.date, cents: t.amount_cents, direction: t.direction, contaBanco: bancoDe(t.banco)?.conta ?? '', conta: '' }]
        : [],
    );
    for (const [saida, entrada] of paresCertos(linhas)) {
      for (const [i, outro] of [[Number(saida), Number(entrada)], [Number(entrada), Number(saida)]] as const) {
        const banco = bancoDe(p.parsed.transactions[outro]!.banco)!;
        Object.assign(rows[i]!, {
          conta_contabil: banco.conta,
          hist_code: rows[i]!.direction === 'entrada' ? p.histEntrada : p.histSaida,
          hist_complemento: '',
          regra_id: null,
          origem_preenchimento: 'transferencia',
          origem_detalhe: `Transferência com o banco ${banco.nome || 'sem nome'}: a conta é a dele`.slice(0, 300),
        });
      }
    }
  }
  // em lotes: extrato de 8.000 lançamentos num pedido só fica pesado pro banco
  for (const lote of emLotes(rows, LOTE_GRAVACAO)) {
    const { error: tErr } = await supabase.from('transactions').insert(lote);
    if (tErr) throw mapPgrstError(tErr, 'gravar lançamentos');
  }

  const totais = buildTotais(p.parsed.transactions);
  const saldoFinal =
    (Math.round(p.saldoInicial * 100) + totais.entradas.valor_cents - totais.saidas.valor_cents) /
    100;
  const { data: statement, error: uErr } = await supabase
    .from('statements')
    .update({
      status: p.statusFinal,
      erro_msg: null,
      arquivo_nome: p.arquivoNome,
      formato: p.formato,
      storage_path: p.storagePath,
      period_start: p.parsed.period_start,
      period_end: p.parsed.period_end,
      banco_id: p.parsed.bank_id,
      conta_ofx: p.parsed.account_id,
      totais,
      saldo_final: saldoFinal,
      impressao: impressaoDoExtrato(p.parsed.transactions),
      titular_doc: p.conferencia.titular_doc,
      conta_chave: p.conferencia.conta_chave,
      conferencia: p.conferencia.conferencia,
    })
    .eq('id', p.statementId)
    .select(STMT_COLS)
    .single();
  if (uErr) throw mapPgrstError(uErr, 'finalizar importação');

  // módulo Classificação: aplicação/resgate/rendimento pelos termos do banco e
  // transferência com as outras contas da empresa (precisa da conta já gravada)
  if (p.statusFinal === 'classificacao') await classificarPeloSistema(supabase, p.statementId);

  const transactions = await lerTodas(
    (de, ate) =>
      supabase.from('transactions').select(TXN_COLS).eq('statement_id', p.statementId).order('ordem').range(de, ate),
    'reler os lançamentos',
  );

  return { statement, transactions };
}

/**
 * Importação nova no módulo Importação (extrato lido automaticamente ou
 * planilha Excel com as colunas escolhidas): cria o extrato, guarda o arquivo,
 * lê com `ler` e grava os lançamentos. Se a leitura falha ou não serve, o
 * extrato fica com status 'erro' (aparece no Histórico) e o erro sobe.
 */
async function novaImportacao(
  supabase: SupabaseClient,
  p: {
    /** dono dos dados = o escritório (lib/escritorio.ts), não o login */
    escritorioId: string;
    file: Express.Multer.File;
    dto: Omit<CreateStatement, 'pdf_password' | 'banco_conta_contabil'> & { banco_conta_contabil: string | null };
    formato: string;
    ler: () => Promise<ParseResult>;
    /** colunas a mais no insert do extrato (ex.: excel_mapeamento) */
    extras?: Record<string, unknown>;
    quem: QuemEnvia;
    /** planilha do próprio cliente: não traz CNPJ nem conta (muda só o texto da trava) */
    origem?: 'extrato' | 'planilha';
    /** planilha com a coluna Banco: a conta de cada um */
    bancos?: ContaDoBanco[];
  },
) {
  const { escritorioId, file, dto, formato } = p;
  const arquivoNome = file.originalname;

  // cliente existe / é do usuário
  const { data: client, error: cErr } = await supabase
    .from('clients')
    .select('id, saldo_inicial, razao_social, cnpj')
    .eq('id', dto.client_id)
    .maybeSingle();
  if (cErr) throw mapPgrstError(cErr, 'validar cliente');
  if (!client) throw notFound('Cliente não encontrado');

  // Digitado na importação, senão o do cadastro. O cadastro anda sozinho quando
  // um arquivo do Domínio é gerado (avancar_saldo_cliente, migration 0029) — não
  // encadeia do saldo final do último extrato importado, que podia ser de outro
  // mês/conta ainda não fechado.
  const saldoInicial = dto.saldo_inicial ?? Number(client.saldo_inicial ?? 0);

  // cria o statement (parsing)
  const { data: stmt, error: sErr } = await supabase
    .from('statements')
    .insert({
      owner_id: escritorioId,
      client_id: dto.client_id,
      arquivo_nome: arquivoNome,
      formato,
      banco_conta_contabil: dto.banco_conta_contabil,
      hist_code_entrada: dto.hist_code_entrada,
      hist_code_saida: dto.hist_code_saida,
      lote_numero: dto.lote_numero,
      saldo_inicial: saldoInicial,
      status: 'parsing',
      ...(p.bancos ? { bancos: p.bancos } : {}),
      ...p.extras,
    })
    .select('id')
    .single();
  if (sErr) throw mapPgrstError(sErr, 'criar importação');
  const statementId = stmt.id as string;

  // upload no storage
  const path = `${escritorioId}/${statementId}/${sanitizeName(file.originalname)}`;
  const { error: upErr } = await supabase.storage
    .from(BUCKET)
    .upload(path, file.buffer, { contentType: tipoPorNome(file.originalname), upsert: true });
  if (upErr) {
    logger.warn({ upErr }, 'falha ao subir arquivo no storage (segue mesmo assim)');
  } else {
    await supabase.from('statements').update({ storage_path: path }).eq('id', statementId);
  }

  // parser
  let parsed: ParseResult | null = null;
  let parseErr: unknown = null;
  try {
    parsed = await p.ler();
  } catch (e) {
    parseErr = e;
  }

  const recusa = motivoRecusa(parseErr, parsed);
  if (recusa || !parsed) {
    const msg = recusa ?? 'falha ao ler o extrato';
    await supabase.from('statements').update({ status: 'erro', erro_msg: msg }).eq('id', statementId);
    throw parseErr ?? badRequest(msg, { warnings: parsed?.warnings ?? [] });
  }

  const conferencia = await descartarSeTravado(supabase, {
    ownerId: escritorioId,
    empresa: client as { id: string; razao_social: string; cnpj: string },
    statementId,
    parsed,
    storagePath: upErr ? null : path,
    quem: p.quem,
    pedido: dto,
    origem: p.origem,
  });

  const { statement, transactions } = await gravarLancamentos(supabase, {
    ownerId: escritorioId,
    statementId,
    clientId: dto.client_id,
    histEntrada: dto.hist_code_entrada,
    histSaida: dto.hist_code_saida,
    saldoInicial,
    parsed,
    arquivoNome,
    formato,
    storagePath: upErr ? null : path,
    statusFinal: 'revisao',
    conferencia,
    bancos: p.bancos,
  });

  return { statement, transactions, warnings: parsed.warnings };
}

/**
 * Planilha com a coluna Banco: um extrato só, com o banco em cada lançamento.
 * Lê e confere os bancos ANTES de criar: faltando a conta de um, não fica um
 * extrato com erro no Histórico.
 */
async function importarComBancos(
  supabase: SupabaseClient,
  p: {
    escritorioId: string;
    file: Express.Multer.File;
    dto: Omit<CreateStatement, 'pdf_password' | 'banco_conta_contabil'>;
    mapeamento: ExcelMapeamento;
    contas: ContaDoBanco[];
    formato: string;
    quem: QuemEnvia;
  },
) {
  const parsed = await callParserExcel(arquivo(p.file), p.mapeamento);
  const recusa = motivoRecusa(null, parsed);
  if (recusa) throw badRequest(recusa, { warnings: parsed.warnings });
  const bancos = bancosDoExtrato(parsed.transactions, p.contas);

  const out = await novaImportacao(supabase, {
    escritorioId: p.escritorioId,
    file: p.file,
    dto: { ...p.dto, banco_conta_contabil: contaUnica(bancos) },
    formato: p.formato,
    ler: async () => parsed,
    extras: { excel_mapeamento: p.mapeamento },
    quem: p.quem,
    origem: 'planilha',
    bancos,
  });

  const warnings = [...out.warnings];
  try {
    await guardarBancos(supabase, { ownerId: p.escritorioId, clientId: p.dto.client_id, bancos });
  } catch (err) {
    logger.warn({ err }, 'falha ao guardar as contas dos bancos (a importação foi feita)');
    warnings.push('Não consegui guardar as contas dos bancos na memória — na próxima planilha elas terão de ser informadas de novo.');
  }
  return { ...out, warnings };
}

/**
 * Trocou a conta de um banco na Revisão: os lançamentos que tinham a conta
 * antiga como contrapartida (transferência entre os bancos) vão para a nova —
 * senão as duas pontas deixam de se reconhecer e entram as duas no arquivo.
 */
async function levarContasDosBancos(supabase: SupabaseClient, statementId: string, antes: ContaDoBanco[], depois: ContaDoBanco[]) {
  const nova = new Map<string, string>();
  for (const [i, b] of antes.entries()) if (depois[i]!.conta !== b.conta) nova.set(b.conta, depois[i]!.conta);
  // outro banco continua com a conta antiga: não dá para saber de qual era
  for (const [i, b] of antes.entries()) if (depois[i]!.conta === b.conta) nova.delete(b.conta);
  if (!nova.size) return;
  const linhas = await lerTodas<{ id: string; conta_contabil: string | null }>(
    (de, ate) =>
      supabase.from('transactions').select('id, conta_contabil').eq('statement_id', statementId).order('ordem').range(de, ate),
    'buscar as transferências entre os bancos',
  );
  // separa tudo antes de gravar: dois bancos podem ter trocado de conta entre si
  const grupos = [...nova].map(([de, para]) => ({ para, ids: linhas.filter((l) => l.conta_contabil === de).map((l) => l.id) }));
  for (const g of grupos) {
    for (const lote of emLotes(g.ids)) {
      const { error } = await supabase
        .from('transactions')
        .update({ conta_contabil: g.para, updated_at: new Date().toISOString() })
        .eq('statement_id', statementId)
        .in('id', lote);
      if (error) throw mapPgrstError(error, 'trocar a conta do banco nas transferências');
    }
  }
}

/** O arquivo do upload no formato que o parserClient espera. */
function arquivo(file: Express.Multer.File) {
  return { buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype };
}

// --------------------------------------------------------------------------- #
// POST /  — upload + parse
// --------------------------------------------------------------------------- #
statementsRouter.post('/', upload.single('file'), travaDoArquivo, async (req, res, next) => {
  try {
    if (!req.file) throw badRequest('Arquivo do extrato é obrigatório (campo "file")');
    const dto = createStatementSchema.parse(req.body);

    const formato = detectFormat(req.file.originalname);
    if (!formato) {
      throw badRequest('Formato não reconhecido — use PDF, OFX, CSV, XLS ou XLSX');
    }

    const file = req.file;
    const out = await novaImportacao(db(req), {
      escritorioId: escritorioDe(req),
      file,
      dto,
      formato,
      ler: () => callParser(arquivo(file), { pdfPassword: dto.pdf_password }),
      quem: quemEnvia(req, 'escritorio'),
    });
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// Nova importação Excel — planilha própria do cliente (controle interno), com o
// operador dizendo qual coluna é Data, Valor e Histórico. Separada da leitura
// automática: nada de adivinhar layout. Valor negativo = saída, positivo = entrada.
// --------------------------------------------------------------------------- #

/** Colunas da última importação Excel do cliente — a próxima planilha abre com elas. */
async function mapeamentoAnterior(supabase: SupabaseClient, clientId: string): Promise<ExcelMapeamento | null> {
  const { data, error } = await supabase
    .from('statements')
    .select('excel_mapeamento')
    .eq('client_id', clientId)
    .not('excel_mapeamento', 'is', null)
    .neq('status', 'erro')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  // só ajuda a pré-preencher: se a leitura falhar, a tela abre sem ela
  if (error) {
    logger.warn({ err: error }, 'falha ao ler a última importação Excel do cliente (segue sem)');
    return null;
  }
  return (data?.excel_mapeamento as ExcelMapeamento | null | undefined) ?? null;
}

// POST /excel/planilha — a aba como grade, pra escolher as colunas (não grava nada)
statementsRouter.post('/excel/planilha', upload.single('file'), travaDoArquivo, async (req, res, next) => {
  try {
    if (!req.file) throw badRequest('Arquivo da planilha é obrigatório (campo "file")');
    const dto = lerPlanilhaSchema.parse(req.body);
    if (!formatoPlanilha(req.file.originalname)) {
      throw badRequest('Envie uma planilha Excel (.xls ou .xlsx)');
    }

    const anterior = dto.client_id ? await mapeamentoAnterior(db(req), dto.client_id) : null;
    // contas dos bancos já informadas: só pré-preenchem, a tela abre mesmo sem elas
    let bancos: BancoDaMemoria[] = [];
    if (dto.client_id) {
      try {
        bancos = await lerBancos(db(req), dto.client_id);
      } catch (err) {
        logger.warn({ err }, 'falha ao ler as contas dos bancos do cliente (segue sem)');
      }
    }
    // sem aba escolhida: a da última importação do cliente (o parser volta pra
    // aba ativa se essa não existir na planilha nova)
    const planilha = await lerPlanilha(arquivo(req.file), dto.aba ?? anterior?.aba);
    res.json({ planilha, mapeamento_anterior: anterior, bancos });
  } catch (err) {
    next(err);
  }
});

// POST /excel — importa pelas colunas escolhidas e segue o fluxo normal (Revisão)
statementsRouter.post('/excel', upload.single('file'), travaDoArquivo, async (req, res, next) => {
  try {
    if (!req.file) throw badRequest('Arquivo da planilha é obrigatório (campo "file")');
    const dto = createStatementExcelSchema.parse(req.body);
    const formato = formatoPlanilha(req.file.originalname);
    if (!formato) throw badRequest('Envie uma planilha Excel (.xls ou .xlsx)');

    const file = req.file;
    const { contas_banco, mapeamento, ...cabecalho } = dto;
    if (mapeamento.banco != null) {
      const comBancos = await importarComBancos(db(req), {
        escritorioId: escritorioDe(req),
        file,
        dto: cabecalho,
        mapeamento,
        contas: contas_banco ?? [],
        formato,
        quem: quemEnvia(req, 'escritorio'),
      });
      res.status(201).json(comBancos);
      return;
    }
    const out = await novaImportacao(db(req), {
      escritorioId: escritorioDe(req),
      file,
      dto: { ...cabecalho, banco_conta_contabil: dto.banco_conta_contabil! },
      formato,
      ler: () => callParserExcel(arquivo(file), dto.mapeamento),
      extras: { excel_mapeamento: dto.mapeamento },
      quem: quemEnvia(req, 'escritorio'),
      origem: 'planilha',
    });
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// POST /classificar  — upload + parse, direto pro módulo Classificação
// (sem conta do banco / histórico — isso só é definido quando "puxado" pra
// Importação). Mesma tabela `statements`, origem_modulo='classificacao'.
// --------------------------------------------------------------------------- #
statementsRouter.post('/classificar', upload.single('file'), travaDoArquivo, async (req, res, next) => {
  const supabase = db(req);
  let statementId: string | null = null;

  try {
    const escritorioId = escritorioDe(req);
    if (!req.file) throw badRequest('Arquivo do extrato é obrigatório (campo "file")');
    const dto = classificarStatementSchema.parse(req.body);

    const formato = detectFormat(req.file.originalname);
    if (!formato) {
      throw badRequest('Formato não reconhecido — use PDF, OFX, CSV, XLS ou XLSX');
    }

    const { data: client, error: cErr } = await supabase
      .from('clients')
      .select('id, saldo_inicial, razao_social, cnpj')
      .eq('id', dto.client_id)
      .maybeSingle();
    if (cErr) throw mapPgrstError(cErr, 'validar cliente');
    if (!client) throw notFound('Cliente não encontrado');

    const saldoInicial = Number(client.saldo_inicial ?? 0);

    const { data: stmt, error: sErr } = await supabase
      .from('statements')
      .insert({
        owner_id: escritorioId,
        client_id: dto.client_id,
        arquivo_nome: req.file.originalname,
        formato,
        saldo_inicial: saldoInicial,
        status: 'parsing',
        origem_modulo: 'classificacao',
      })
      .select('id')
      .single();
    if (sErr) throw mapPgrstError(sErr, 'criar importação');
    statementId = stmt.id as string;

    const path = `${escritorioId}/${statementId}/${sanitizeName(req.file.originalname)}`;
    const { error: upErr } = await supabase.storage
      .from(BUCKET)
      .upload(path, req.file.buffer, { contentType: tipoPorNome(req.file.originalname), upsert: true });
    if (upErr) {
      logger.warn({ upErr }, 'falha ao subir arquivo no storage (segue mesmo assim)');
    } else {
      await supabase.from('statements').update({ storage_path: path }).eq('id', statementId);
    }

    let parsed: ParseResult | null = null;
    let parseErr: unknown = null;
    try {
      parsed = await callParser(
        { buffer: req.file.buffer, originalname: req.file.originalname, mimetype: req.file.mimetype },
        { pdfPassword: dto.pdf_password },
      );
    } catch (e) {
      parseErr = e;
    }

    const recusa = motivoRecusa(parseErr, parsed);
    if (recusa || !parsed) {
      const msg = recusa ?? 'falha ao ler o extrato';
      await supabase.from('statements').update({ status: 'erro', erro_msg: msg }).eq('id', statementId);
      next(parseErr ?? badRequest(msg, { warnings: parsed?.warnings ?? [] }));
      return;
    }

    const conferencia = await descartarSeTravado(supabase, {
      ownerId: escritorioId,
      empresa: client as { id: string; razao_social: string; cnpj: string },
      statementId,
      parsed,
      storagePath: upErr ? null : path,
      quem: quemEnvia(req, 'escritorio'),
      pedido: dto,
    });

    const { statement, transactions } = await gravarLancamentos(supabase, {
      ownerId: escritorioId,
      statementId,
      clientId: dto.client_id,
      histEntrada: '138',
      histSaida: '186',
      saldoInicial,
      parsed,
      arquivoNome: req.file.originalname,
      formato,
      storagePath: upErr ? null : path,
      statusFinal: 'classificacao',
      conferencia,
    });

    res.status(201).json({ statement, transactions, warnings: parsed.warnings });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// POST /:id/reimport  — troca o arquivo de uma importação, mantém o resto
// --------------------------------------------------------------------------- #
statementsRouter.post('/:id/reimport', upload.single('file'), travaDoArquivo, async (req, res, next) => {
  const supabase = db(req);
  const statementId = req.params.id as string;

  try {
    const escritorioId = escritorioDe(req);
    if (!req.file) throw badRequest('Arquivo do extrato é obrigatório (campo "file")');
    const dto = reimportStatementSchema.parse(req.body ?? {});

    const formato = detectFormat(req.file.originalname);
    if (!formato) {
      throw badRequest('Formato não reconhecido — use PDF, OFX, CSV, XLS ou XLSX');
    }

    const { data: stmt, error: sErr } = await supabase
      .from('statements')
      .select(
        'id, client_id, storage_path, hist_code_entrada, hist_code_saida, saldo_inicial, status, excel_mapeamento, aprovado_em, client:clients(id, razao_social, cnpj)',
      )
      .eq('id', statementId)
      .maybeSingle();
    if (sErr) throw mapPgrstError(sErr, 'buscar importação');
    if (!stmt) throw notFound('Importação não encontrada');
    // reimportar apaga os lançamentos e recria: levaria junto o que o cliente classificou e aprovou
    if (stmt.aprovado_em) throw forbidden(REIMPORTAR_APROVADO);
    // A leitura automática não sabe as colunas escolhidas na mão — numa planilha
    // de controle do cliente ela adivinharia errado sem avisar.
    if (stmt.excel_mapeamento) {
      throw badRequest(
        'Essa importação veio de uma planilha Excel com as colunas escolhidas na mão — ' +
          'para trocar a planilha, faça uma nova importação Excel.',
      );
    }
    // Reimportar não "adianta" o fluxo: se ainda está no módulo Classificação,
    // continua lá; só quem já foi puxado pra Importação (revisao) permanece assim.
    const statusFinal = stmt.status === 'classificacao' ? 'classificacao' : 'revisao';

    let parsed: ParseResult | null = null;
    let parseErr: unknown = null;
    try {
      parsed = await callParser(
        { buffer: req.file.buffer, originalname: req.file.originalname, mimetype: req.file.mimetype },
        { pdfPassword: dto.pdf_password },
      );
    } catch (e) {
      parseErr = e;
    }

    const recusa = motivoRecusa(parseErr, parsed);
    if (recusa || !parsed) {
      const msg = recusa ?? 'falha ao ler o extrato';
      await supabase.from('statements').update({ status: 'erro', erro_msg: msg }).eq('id', statementId);
      next(parseErr ?? badRequest(msg, { warnings: parsed?.warnings ?? [] }));
      return;
    }

    // travas de entrada (igual a OUTRO extrato, de outra empresa, sobreposto...)
    // recusam sem mexer neste nem no arquivo guardado. Igual a ele mesmo pode:
    // é trocar pelo mesmo.
    const empresa = (stmt as unknown as { client: { id: string; razao_social: string; cnpj: string } | null }).client;
    if (!empresa) throw notFound('Cliente não encontrado');
    const conferencia = await conferirTravas(supabase, {
      ownerId: escritorioId,
      empresa,
      parsed,
      excetoId: statementId,
      quem: quemEnvia(req, 'escritorio'),
      pedido: dto,
    });

    // Caminho novo a cada reimportação: o arquivo antigo fica intacto até os
    // lançamentos serem trocados (o original do extrato vai para a pasta da
    // Conferência Contábil, 0045 — o guardado tem que ser sempre o destes
    // lançamentos) e o storage_path muda, o que faz o original novo ir de novo.
    const path = `${escritorioId}/${statementId}/r${Date.now()}_${sanitizeName(req.file.originalname)}`;
    const { error: upErr } = await supabase.storage
      .from(BUCKET)
      .upload(path, req.file.buffer, { contentType: tipoPorNome(req.file.originalname), upsert: true });
    // Sem guardar o arquivo novo, não troca nada (lá ficaria o antigo, como se
    // fosse o deste extrato). Ainda não apagou nada — é só reimportar de novo.
    if (upErr) {
      logger.warn({ upErr }, 'reimportar: falha ao guardar o arquivo no storage — nada foi trocado');
      throw new HttpError(503, 'Não deu para guardar o arquivo do extrato agora — nada foi trocado. Reimporte de novo.');
    }

    // fora com os lançamentos antigos
    const { error: dErr } = await supabase
      .from('transactions')
      .delete()
      .eq('statement_id', statementId);
    if (dErr) throw mapPgrstError(dErr, 'limpar lançamentos antigos');

    const { statement, transactions } = await gravarLancamentos(supabase, {
      ownerId: escritorioId,
      statementId,
      clientId: stmt.client_id,
      histEntrada: stmt.hist_code_entrada,
      histSaida: stmt.hist_code_saida,
      saldoInicial: Number(stmt.saldo_inicial ?? 0),
      parsed,
      arquivoNome: req.file.originalname,
      formato,
      storagePath: path,
      statusFinal,
      conferencia,
    });

    // trocou: o arquivo antigo não serve mais (falhar aqui só deixa um arquivo a mais no storage)
    const antigo = (stmt as { storage_path?: string | null }).storage_path;
    if (antigo && antigo !== path) {
      const { error: rmErr } = await supabase.storage.from(BUCKET).remove([antigo]);
      if (rmErr) logger.warn({ rmErr }, 'reimportar: não apagou o arquivo antigo do storage');
    }

    res.json({ statement, transactions, warnings: parsed.warnings });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET /  — lista
// --------------------------------------------------------------------------- #
statementsRouter.get('/', async (req, res, next) => {
  try {
    const { client_id, status, exceto_status, origem_modulo, limit, pagina, por_pagina } =
      listStatementsQuerySchema.parse(req.query);
    let q = db(req)
      .from('statements')
      .select(`${STMT_COLS}, client:clients(razao_social, cnpj, dominio_code)`, { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    if (client_id) q = q.eq('client_id', client_id);
    if (status) q = q.eq('status', status);
    if (exceto_status) q = q.neq('status', exceto_status);
    if (origem_modulo) q = q.eq('origem_modulo', origem_modulo);
    // Histórico: página a página, sem teto de quantos extratos aparecem
    const de = pagina ? (pagina - 1) * por_pagina : 0;
    const { data, error, count } = await (pagina ? q.range(de, de + por_pagina - 1) : q.limit(limit));
    if (error) throw mapPgrstError(error, 'listar importações');
    res.json({ statements: data ?? [], total: count ?? (data ?? []).length });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET /:id  — statement + transações
// --------------------------------------------------------------------------- #
statementsRouter.get('/:id', async (req, res, next) => {
  try {
    const supabase = db(req);
    const { data: stmt, error } = await supabase
      .from('statements')
      .select(`${STMT_COLS}, client:clients(id, razao_social, cnpj, dominio_code, conta_width)`)
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'buscar importação');
    if (!stmt) throw notFound('Importação não encontrada');

    const txns = await lerTodas(
      (de, ate) =>
        supabase.from('transactions').select(TXN_COLS).eq('statement_id', req.params.id).order('ordem').range(de, ate),
      'buscar lançamentos',
    );

    res.json({ statement: stmt, transactions: txns });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET /:id/aprovacoes  — histórico de aprovações do cliente (migration 0026/0028):
// cada parte que o cliente aprovou, com quem, quando, IP, quantos lançamentos,
// quantos novos e quantos ainda faltavam. Mais recente primeiro.
// --------------------------------------------------------------------------- #
export const APROVACAO_COLS = 'id, email, aprovado_em, qtd, pendentes, novos, entradas, saidas';

statementsRouter.get('/:id/aprovacoes', async (req, res, next) => {
  try {
    const { data, error } = await db(req)
      .from('classificacao_aprovacoes')
      .select(`${APROVACAO_COLS}, ip`)
      .eq('statement_id', req.params.id)
      .order('aprovado_em', { ascending: false })
      .limit(200);
    if (error) throw mapPgrstError(error, 'buscar as aprovações');
    res.json({ aprovacoes: data ?? [] });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// POST /:id/export  — gera o arquivo Domínio e devolve pra download
// --------------------------------------------------------------------------- #
statementsRouter.post('/:id/export', async (req, res, next) => {
  try {
    const supabase = db(req);
    const userId = req.auth!.userId; // quem gerou
    const escritorioId = escritorioDe(req); // dono do arquivo
    const statementId = req.params.id;

    const { out } = await gerarArquivoDominio(supabase, {
      statementId,
      escritorioId,
      geradoPor: userId,
    });

    res.setHeader('Content-Type', 'text/plain; charset=iso-8859-1');
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.setHeader('X-Export-Sha256', out.sha256);
    res.setHeader('X-Export-Linhas', String(out.linhas));
    res.send(out.content);
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// PATCH /:id/transactions  — edição em lote da tela de Revisão
// --------------------------------------------------------------------------- #
statementsRouter.patch('/:id/transactions', async (req, res, next) => {
  try {
    const supabase = db(req);
    const statementId = req.params.id;
    const { updates } = bulkUpdateTransactionsSchema.parse(req.body);

    const { data: affected, error } = await supabase.rpc('update_transactions_bulk', {
      p_statement: statementId,
      p_updates: updates,
    });
    if (error) throw mapPgrstError(error, 'salvar lançamentos');
    if (!affected) throw notFound('Nenhum lançamento atualizado (importação não encontrada?)');

    // recalcula os totais (só os não-ignorados) e devolve tudo fresco
    const txns = await lerTodas(
      (de, ate) =>
        supabase.from('transactions').select(TXN_COLS).eq('statement_id', statementId).order('ordem').range(de, ate),
      'recarregar lançamentos',
    );

    const { data: cur } = await supabase
      .from('statements')
      .select('client_id, saldo_inicial, status, origem_modulo')
      .eq('id', statementId)
      .maybeSingle();

    // mês já gerado pelo Classificações ensina a conta de cada classificação (gerar sozinho):
    // mexeu nele → os meses segurados (e os puxados sozinho por falta de conta) do cliente são
    // tentados de novo na próxima varredura
    if (cur?.client_id && cur.status === 'gerado' && cur.origem_modulo === 'classificacao') {
      const { error: rErr } = await supabase
        .from('statements')
        .update({ auto_tentado_em: null })
        .eq('client_id', cur.client_id)
        .in('status', ['classificacao', 'revisao'])
        .not('auto_motivo', 'is', null);
      if (rErr) logger.warn({ err: rErr }, 'falha ao reabrir os meses segurados do cliente (segue mesmo assim)');
    }

    // aprende: cada lançamento classificado vira memória do cliente
    if (cur?.client_id) {
      const memorias = txns
        // a transferência que o sistema achou não ensina: a mesma descrição pode não ser entre bancos no outro mês
        .filter((t) => !t.ignorado && t.origem_preenchimento !== 'transferencia' && String(t.conta_contabil ?? '').trim())
        .map((t) => ({
          direction: t.direction,
          pattern: memoryKey(t.descricao_raw ?? ''),
          conta_contabil: String(t.conta_contabil).trim(),
          hist_code: String(t.hist_code ?? '').trim(),
          hist_complemento: String(t.hist_complemento ?? '').trim(),
        }));
      if (memorias.length) {
        const { error: lErr } = await supabase.rpc('learn_classifications', {
          p_client: cur.client_id,
          p_rows: memorias,
        });
        if (lErr) logger.warn({ err: lErr }, 'falha ao aprender memórias (segue mesmo assim)');
      }
    }

    // o que aprendeu vai também para os outros meses da empresa abertos na Importação
    // (o mês que entrou antes de este ter as contas) — pedido de 2026-12-16
    let memoria: MemoriaReaplicada = { extratos: 0, lancamentos: 0 };
    if (cur?.client_id) {
      try {
        memoria = await reaplicarMemoria(supabase, { clientId: cur.client_id, exceto: statementId });
      } catch (err) {
        logger.warn({ err }, 'falha ao levar a memória aos outros meses abertos (segue mesmo assim)');
      }
    }

    const ativos = txns.filter((t) => !t.ignorado);
    const ent = ativos.filter((t) => t.direction === 'entrada');
    const sai = ativos.filter((t) => t.direction === 'saida');
    const cents = (arr: typeof ativos) =>
      arr.reduce((a, t) => a + Math.round(Number(t.valor) * 100), 0);
    const totais = {
      qtd: ativos.length,
      ignorados: txns.length - ativos.length,
      entradas: { n: ent.length, valor_cents: cents(ent) },
      saidas: { n: sai.length, valor_cents: cents(sai) },
    };

    // saldo_final acompanha TODOS os lançamentos (inativados inclusos)
    const saldoFinal =
      (Math.round(Number(cur?.saldo_inicial ?? 0) * 100) + movimentoCents(txns)) / 100;

    const { data: stmt, error: sErr } = await supabase
      .from('statements')
      .update({ totais, saldo_final: saldoFinal })
      .eq('id', statementId)
      .select(STMT_COLS)
      .maybeSingle();
    if (sErr) throw mapPgrstError(sErr, 'atualizar totais');

    res.json({ statement: stmt, transactions: txns, updated: affected, memoria });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET /:id/classificacao/sugestoes  — o que a memória sugere pros lançamentos
// ainda sem classificação (extrato importado antes de o mês anterior ser
// classificado). Não grava: a tela põe no rascunho e o operador salva.
// --------------------------------------------------------------------------- #
type Pendente = { id: string; direction: string; descricao_raw: string | null; classificacao_id: string | null; ignorado: boolean };

export async function sugestoesDoExtrato(supabase: SupabaseClient, statementId: string, clientId: string) {
  const txns = await lerTodas<Pendente>(
    (de, ate) =>
      supabase
        .from('transactions')
        .select('id, direction, descricao_raw, classificacao_id, ignorado')
        .eq('statement_id', statementId)
        .order('ordem')
        .range(de, ate),
    'buscar lançamentos',
  );
  const pendentes = txns.filter((t) => !t.classificacao_id && !t.ignorado);
  const sugestao = await sugerirClassificacoes(supabase, {
    clientId,
    lancamentos: pendentes.map((t) => ({ direction: t.direction, descricao: t.descricao_raw ?? '' })),
    excetoExtrato: statementId,
  });
  return pendentes.flatMap((t) => {
    const s = sugestao({ direction: t.direction, descricao: t.descricao_raw ?? '' });
    return s ? [{ id: t.id, classificacao_id: s.classificacao_id, origem: s.origem }] : [];
  });
}

statementsRouter.get('/:id/classificacao/sugestoes', async (req, res, next) => {
  try {
    const supabase = db(req);
    const { data: stmt, error } = await supabase.from('statements').select('id, client_id').eq('id', req.params.id).maybeSingle();
    if (error) throw mapPgrstError(error, 'buscar importação');
    if (!stmt) throw notFound('Importação não encontrada');
    res.json({ sugestoes: await sugestoesDoExtrato(supabase, stmt.id as string, stmt.client_id as string) });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// PATCH /:id/classificacao  — o escritório NÃO grava classificação: só o
// cliente, pelo portal (portal/extratos.ts). Ver SO_O_CLIENTE_CLASSIFICA.
// --------------------------------------------------------------------------- #
statementsRouter.patch('/:id/classificacao', (_req, _res, next) => next(forbidden(SO_O_CLIENTE_CLASSIFICA)));

// --------------------------------------------------------------------------- #
// PATCH /:id  — cabeçalho
// --------------------------------------------------------------------------- #
statementsRouter.patch('/:id', async (req, res, next) => {
  try {
    const supabase = db(req);
    const dto = updateStatementSchema.parse(req.body);
    if (Object.keys(dto).length === 0) {
      res.status(400).json({ error: 'Nada para atualizar' });
      return;
    }
    const { contas_banco, ...campos } = dto;
    const patch: Record<string, unknown> = { ...campos };

    // conta do banco de antes: se a correção for num extrato da coluna Banco, a memória acompanha
    let contaAntes: string | null | undefined;
    let bancosTrocados: ContaDoBanco[] = [];
    if (dto.banco_conta_contabil !== undefined || contas_banco) {
      const { data: antes } = await supabase
        .from('statements')
        .select('banco_conta_contabil, bancos')
        .eq('id', req.params.id)
        .maybeSingle();
      contaAntes = (antes as { banco_conta_contabil?: string | null } | null)?.banco_conta_contabil;
      const bancosAntes = (antes as { bancos?: ContaDoBanco[] | null } | null)?.bancos;
      if (contas_banco && !bancosAntes?.length) throw badRequest('Esta importação não tem a coluna Banco.');
      if (bancosAntes?.length) {
        // com a coluna Banco, a conta é a de cada banco: a do cabeçalho não vale
        const contaNova = acharBanco(contas_banco);
        const depois = bancosAntes.map((b) => ({ nome: b.nome, conta: contaNova(b.nome)?.conta ?? b.conta }));
        bancosTrocados = depois.filter((b, i) => b.conta !== bancosAntes[i]!.conta);
        await levarContasDosBancos(supabase, req.params.id, bancosAntes, depois);
        patch.bancos = depois;
        patch.banco_conta_contabil = contaUnica(depois);
      }
    }

    // Mexeu no saldo inicial → recalcula o saldo final (base do próximo extrato).
    if (dto.saldo_inicial !== undefined) {
      const txns = await lerTodas(
        (de, ate) =>
          supabase
            .from('transactions')
            .select('direction, valor')
            .eq('statement_id', req.params.id)
            .order('ordem')
            .range(de, ate),
        'somar os lançamentos',
      );
      patch.saldo_final = (Math.round(dto.saldo_inicial * 100) + movimentoCents(txns)) / 100;
    }

    const { data, error } = await supabase
      .from('statements')
      .update(patch)
      .eq('id', req.params.id)
      .select(STMT_COLS)
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'atualizar importação');
    if (!data) throw notFound('Importação não encontrada');

    const nomes = (data.excel_mapeamento as { bancos?: string[] } | null | undefined)?.bancos;
    const naMemoria = bancosTrocados.length
      ? bancosTrocados
      : dto.banco_conta_contabil && !data.bancos && dto.banco_conta_contabil !== contaAntes
        ? (nomes ?? []).map((nome) => ({ nome, conta: dto.banco_conta_contabil! })) // um extrato por banco (0046)
        : [];
    if (naMemoria.length) {
      try {
        await guardarBancos(supabase, {
          ownerId: escritorioDe(req),
          clientId: data.client_id,
          bancos: naMemoria,
        });
      } catch (err) {
        logger.warn({ err }, 'falha ao atualizar a conta do banco na memória (segue mesmo assim)');
      }
    }

    // puxado do Classificações para a Importação: a memória que nasceu depois
    // de o extrato entrar vem agora (pedido de 2026-12-16)
    let memoria: MemoriaReaplicada = { extratos: 0, lancamentos: 0 };
    if (dto.status === 'revisao' && data.client_id) {
      try {
        memoria = await reaplicarMemoria(supabase, { clientId: data.client_id, extratos: [data.id] });
      } catch (err) {
        logger.warn({ err }, 'falha ao pôr a memória no extrato puxado (segue mesmo assim)');
      }
    }
    res.json({ statement: data, memoria });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// DELETE /:id
// --------------------------------------------------------------------------- #
statementsRouter.delete('/:id', async (req, res, next) => {
  try {
    const supabase = db(req);
    const { data: stmt } = await supabase
      .from('statements')
      .select('id, storage_path, aprovado_em')
      .eq('id', req.params.id)
      .maybeSingle();
    if (!stmt) throw notFound('Importação não encontrada');
    // antes de apagar o arquivo: extrato aprovado pelo cliente só o administrador exclui
    if (stmt.aprovado_em && !(await souAdminDoEscritorio(supabase))) throw forbidden(EXCLUIR_APROVADO);

    if (stmt.storage_path) {
      await supabase.storage.from(BUCKET).remove([stmt.storage_path as string]);
    }
    const { error } = await supabase.from('statements').delete().eq('id', req.params.id);
    if (error) throw mapPgrstError(error, 'excluir importação');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});
