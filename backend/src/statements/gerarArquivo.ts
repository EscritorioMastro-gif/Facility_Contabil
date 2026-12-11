/**
 * Gera o arquivo do Domínio de um extrato: confere os lançamentos (todo ativo
 * com conta e código de histórico), monta o arquivo, guarda no bucket, registra
 * em export_files, marca o extrato como gerado e avança o saldo do cadastro do
 * cliente. Saiu do POST /statements/:id/export (2026-12-11) para a geração
 * sozinha (painel/gerarSozinho.ts) usar exatamente o mesmo caminho.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { emLotes, lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { badRequest, notFound } from '../lib/httpError.js';
import { logger } from '../lib/logger.js';
import { buildDominioFile, ExportError, type ExportLancamento } from '../dominio/exporter.js';
import type { ComplementoModo } from '../dominio/complemento.js';

export const EXPORT_BUCKET = 'exports';

const STMT_COLS =
  'id, client_id, arquivo_nome, storage_path, formato, banco_id, conta_ofx, period_start, period_end, banco_conta_contabil, hist_code_entrada, hist_code_saida, lote_numero, saldo_inicial, saldo_final, complemento_modo, status, origem_modulo, excel_mapeamento, erro_msg, totais, created_at, updated_at, aprovado_em, aprovado_por_email, aprovado_qtd, aprovado_pendentes, classificacao_alterada_em, titular_doc, conta_chave, conferencia, sistema_alterou_em';

export type SaldoCliente = {
  /** atualizado = o cadastro passou a ter o saldo final deste extrato;
   *  mantido = o cadastro já tem saldo de um período mais novo; erro = não deu pra gravar */
  situacao: 'atualizado' | 'mantido' | 'erro';
  /** saldo do cadastro depois da operação */
  saldo: number | null;
  /** fim do período do extrato que define o saldo do cadastro (AAAA-MM-DD) */
  ate: string | null;
};

async function avancarSaldoCliente(supabase: SupabaseClient, statementId: string): Promise<SaldoCliente> {
  const { data, error } = await supabase.rpc('avancar_saldo_cliente', { p_statement: statementId });
  if (error || !data || typeof data !== 'object') {
    logger.warn({ err: error, statementId }, 'arquivo gerado, mas o saldo do cliente não foi atualizado');
    return { situacao: 'erro', saldo: null, ate: null };
  }
  const r = data as { atualizado: boolean; saldo: number | string | null; ate: string | null };
  return {
    situacao: r.atualizado ? 'atualizado' : 'mantido',
    saldo: r.saldo === null || r.saldo === undefined ? null : Number(r.saldo),
    ate: r.ate ?? null,
  };
}

type LinhaTransf = {
  ordem: number;
  data: string;
  valor: number | string;
  direction: string;
  ignorado?: boolean | null;
  regra_sistema?: string | null;
  transferencia_par_id?: string | null;
};

/**
 * Lançamentos de transferência entre contas (migration 0040) no arquivo do
 * Domínio: `fora` = não entram (a saída — o lançamento sai no extrato que
 * recebeu — e as duas pontas quando as duas contas usam a mesma conta
 * contábil); `conta` = contrapartida da entrada (a conta do banco que pagou).
 */
export async function contasDasTransferencias(supabase: SupabaseClient, txns: LinhaTransf[], contaBanco: string) {
  const fora = new Set<number>();
  const conta = new Map<number, string>();
  const doPar = txns.filter((t) => !t.ignorado && t.regra_sistema === 'transferencia' && t.transferencia_par_id);
  const entradas = doPar.filter((t) => t.direction === 'entrada');
  for (const t of doPar) if (t.direction !== 'entrada') fora.add(t.ordem);
  if (!entradas.length) return { fora, conta };

  const bancoDoPar = new Map<string, { conta: string; arquivo: string }>();
  for (const lote of emLotes(entradas.map((t) => t.transferencia_par_id!))) {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, statement:statements(banco_conta_contabil, arquivo_nome)')
      .in('id', lote);
    if (error) throw mapPgrstError(error, 'buscar a outra conta das transferências');
    for (const p of data ?? []) {
      const s = (Array.isArray(p.statement) ? p.statement[0] : p.statement) as
        | { banco_conta_contabil?: string | null; arquivo_nome?: string | null }
        | null;
      bancoDoPar.set(p.id as string, {
        conta: String(s?.banco_conta_contabil ?? '').trim(),
        arquivo: String(s?.arquivo_nome ?? ''),
      });
    }
  }

  const semConta: LinhaTransf[] = [];
  const arquivos = new Set<string>();
  for (const t of entradas) {
    const par = bancoDoPar.get(t.transferencia_par_id!);
    if (!par?.conta) {
      semConta.push(t);
      if (par?.arquivo) arquivos.add(par.arquivo);
    } else if (par.conta.replace(/\D/g, '') === contaBanco.replace(/\D/g, '')) {
      fora.add(t.ordem); // mesma conta contábil nas duas pontas: não há o que lançar
    } else {
      conta.set(t.ordem, par.conta);
    }
  }
  if (semConta.length) {
    throw badRequest(
      `${semConta.length} transferência(s) entre contas vieram de outra conta da empresa cujo extrato ainda não tem a conta contábil do banco` +
        (arquivos.size ? ` (${[...arquivos].join(', ')})` : '') +
        ' — puxe esse extrato para a Importação com a conta do banco antes de gerar este.',
      { ordens: semConta.map((t) => t.ordem) },
    );
  }
  return { fora, conta };
}

export type ArquivoGerado = { out: ReturnType<typeof buildDominioFile>; saldo: SaldoCliente; clientId: string };

/**
 * supabase: o do login (RLS) no botão "Gerar"; o da service_role na geração
 * sozinha (quem chama já conferiu que o extrato é do escritório).
 * automatico = gerado pelo sistema, sem ninguém clicar (fica em export_files).
 */
export async function gerarArquivoDominio(
  supabase: SupabaseClient,
  p: { statementId: string; escritorioId: string; geradoPor: string; automatico?: boolean },
): Promise<ArquivoGerado> {
    const { data: stmt, error } = await supabase
      .from('statements')
      .select(`${STMT_COLS}, client:clients(dominio_code, cnpj)`)
      .eq('id', p.statementId)
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'buscar importação');
    if (!stmt) throw notFound('Importação não encontrada');
    const clientRaw = Array.isArray(stmt.client) ? stmt.client[0] : stmt.client;
    const client = clientRaw as { dominio_code: string; cnpj: string } | null | undefined;
    if (!client) throw badRequest('Cliente da importação não encontrado.');

    const txns = await lerTodas(
      (de, ate) =>
        supabase
          .from('transactions')
          .select(
            'ordem, data, direction, valor, conta_contabil, hist_code, descricao_raw, hist_complemento, ignorado, regra_sistema, transferencia_par_id, classificacao:classificacoes(nome)',
          )
          .eq('statement_id', p.statementId)
          .order('ordem')
          .range(de, ate),
      'buscar lançamentos',
    );

    // Transferência entre contas da empresa = UM lançamento, no extrato que
    // recebeu: débito no banco dele, crédito no banco do extrato que pagou.
    // A saída do outro lado não entra no arquivo.
    const transf = await contasDasTransferencias(supabase, txns, stmt.banco_conta_contabil ?? '');
    const ativos = txns
      .filter((t) => !t.ignorado && !transf.fora.has(t.ordem))
      .map((t) => (transf.conta.has(t.ordem) ? { ...t, conta_contabil: transf.conta.get(t.ordem)! } : t));
    if (!ativos.length) throw badRequest('Nenhum lançamento ativo para exportar.');

    const pendentes = ativos.filter(
      (t) => !String(t.conta_contabil ?? '').trim() || !String(t.hist_code ?? '').trim(),
    );
    if (pendentes.length) {
      throw badRequest(
        `${pendentes.length} lançamento(s) ainda sem conta contábil ou código de histórico.`,
        { ordens: pendentes.map((t) => t.ordem) },
      );
    }

    const datas = ativos.map((t) => t.data).sort();
    const lancamentos: ExportLancamento[] = ativos.map((t) => {
      const classifRaw = Array.isArray(t.classificacao) ? t.classificacao[0] : t.classificacao;
      const classif = classifRaw as { nome: string } | null | undefined;
      return {
        data: t.data,
        ordem: t.ordem,
        direction: t.direction as 'entrada' | 'saida',
        valor_cents: Math.round(Number(t.valor) * 100),
        conta_contabil: String(t.conta_contabil ?? ''),
        hist_code: String(t.hist_code ?? ''),
        descricao_raw: t.descricao_raw ?? '',
        hist_complemento: t.hist_complemento ?? '',
        classificacao_nome: classif?.nome ?? '',
      };
    });

    let out;
    try {
      out = buildDominioFile({
        empresa_dominio: client.dominio_code,
        cnpj: client.cnpj,
        periodo_inicio: stmt.period_start ?? datas[0],
        periodo_fim: stmt.period_end ?? datas[datas.length - 1],
        lote_numero: stmt.lote_numero ?? 1,
        conta_banco: stmt.banco_conta_contabil ?? '',
        complemento_modo: (stmt.complemento_modo ?? 'extrato') as ComplementoModo,
        lancamentos,
      });
    } catch (e) {
      if (e instanceof ExportError) throw badRequest(e.message, e.detalhes);
      throw e;
    }

    // guarda no bucket + registra (best-effort no storage)
    const path = `${p.escritorioId}/${p.statementId}/${out.filename}`;
    const up = await supabase.storage
      .from(EXPORT_BUCKET)
      .upload(path, out.content, { contentType: 'text/plain; charset=iso-8859-1', upsert: true });
    if (up.error) logger.warn({ err: up.error }, 'falha ao subir arquivo de export (segue mesmo assim)');

    await supabase.from('export_files').insert({
      owner_id: p.escritorioId,
      statement_id: p.statementId,
      storage_path: up.error ? null : path,
      filename: out.filename,
      linhas: out.linhas,
      total_debito: out.total_debito_cents / 100,
      total_credito: out.total_credito_cents / 100,
      lote_numero: stmt.lote_numero ?? 1,
      conteudo_sha256: out.sha256,
      gerado_por: p.geradoPor,
      ...(p.automatico ? { automatico: true } : {}),
    });
    // gerou de novo: o aviso de "o sistema marcou transferência depois" já foi atendido
    await supabase.from('statements').update({ status: 'gerado', sistema_alterou_em: null }).eq('id', p.statementId);

    // Arquivo gerado = extrato fechado: o saldo final dele vira o saldo do
    // cadastro do cliente (ponto de partida do próximo extrato). Período mais
    // antigo que o que já moveu o saldo não volta pra trás (migration 0029).
    // Falhar aqui não segura o arquivo — a tela avisa que o saldo não mudou.
    const saldo = await avancarSaldoCliente(supabase, p.statementId);
  return { out, saldo, clientId: String(stmt.client_id) };
}
