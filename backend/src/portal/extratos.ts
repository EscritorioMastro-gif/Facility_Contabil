/**
 * /api/statements pro login de cliente — só o que o módulo Classificação usa:
 * listar, abrir, enviar extrato, classificar e excluir. Tudo restrito às
 * empresas liberadas pro login e a extratos do módulo Classificação. Depois que
 * o escritório puxa o extrato pra Importação (status sai de 'classificacao'),
 * o cliente só consegue ver.
 */
import { Router } from 'express';
import multer from 'multer';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDe } from '../lib/admin.js';
import { badRequest, forbidden, notFound } from '../lib/httpError.js';
import { emLotes, lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { logger } from '../lib/logger.js';
import { travaDoArquivo } from '../lib/travaArquivo.js';
import { ipDoCliente } from '../lib/ip.js';
import {
  bulkUpdateClassificacaoSchema,
  classificarStatementSchema,
  listStatementsQuerySchema,
} from '../statements/schema.js';
import { callParser, type ParseResult } from '../statements/parserClient.js';
import {
  APROVACAO_COLS,
  descartarSeTravado,
  detectFormat,
  gravarLancamentos,
  motivoRecusa,
  quemEnvia,
  sanitizeName,
  sugestoesDoExtrato,
  tipoPorNome,
} from '../statements/router.js';
import { gravarTransferencias, separarEscolhasDoCliente } from '../classificacoes/sistema.js';
import { empresasDoLogin, exigirEmpresa } from './acesso.js';
import { agendarDoExtrato } from '../painel/gerarSozinho.js';
import { paraAprovacao, paraExtrato, paraLancamento, STMT_COLS_PORTAL, TXN_COLS_PORTAL } from './formato.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

const BUCKET = 'statements';
const uuid = z.string().uuid();

const JA_ENVIADO =
  'Esse extrato já foi enviado para a contabilidade — as classificações não podem mais ser alteradas.';

export const portalExtratosRouter = Router();

/** O extrato, se for do módulo Classificação e de uma empresa liberada pro login — senão 404. */
async function extratoDoLogin(admin: SupabaseClient, userId: string, id: string) {
  if (!uuid.safeParse(id).success) throw notFound('Extrato não encontrado');
  const { data, error } = await admin
    .from('statements')
    .select(`${STMT_COLS_PORTAL}, client:clients(razao_social, cnpj)`)
    .eq('id', id)
    .maybeSingle();
  if (error) throw mapPgrstError(error, 'buscar o extrato');
  if (!data || data.origem_modulo !== 'classificacao') throw notFound('Extrato não encontrado');
  await exigirEmpresa(admin, userId, data.client_id as string);
  return data as Record<string, unknown>;
}

function lerLancamentos(admin: SupabaseClient, statementId: string, contexto: string) {
  return lerTodas(
    (de, ate) =>
      admin.from('transactions').select(TXN_COLS_PORTAL).eq('statement_id', statementId).order('ordem').range(de, ate),
    contexto,
  );
}

// --------------------------------------------------------------------------- #
// GET /  — extratos do módulo Classificação das empresas do login
// --------------------------------------------------------------------------- #
portalExtratosRouter.get('/', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const { client_id, status, limit, pagina, por_pagina } = listStatementsQuerySchema.parse(req.query);
    let ids = (await empresasDoLogin(admin, req.auth!.userId)).map((e) => e.id);
    if (client_id) ids = ids.filter((id) => id === client_id);
    if (!ids.length) {
      res.json({ statements: [], total: 0 });
      return;
    }

    let q = admin
      .from('statements')
      .select(`${STMT_COLS_PORTAL}, client:clients(razao_social, cnpj)`, { count: 'exact' })
      .in('client_id', ids)
      .eq('origem_modulo', 'classificacao')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    if (status) q = q.eq('status', status);
    const de = pagina ? (pagina - 1) * por_pagina : 0;
    const { data, error, count } = await (pagina ? q.range(de, de + por_pagina - 1) : q.limit(limit));
    if (error) throw mapPgrstError(error, 'listar os extratos');
    res.json({ statements: (data ?? []).map((s) => paraExtrato(s)), total: count ?? (data ?? []).length });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// POST /classificar  — o cliente envia o extrato de uma empresa dele
// --------------------------------------------------------------------------- #
portalExtratosRouter.post('/classificar', upload.single('file'), travaDoArquivo, async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const userId = req.auth!.userId;
    if (!req.file) throw badRequest('Arquivo do extrato é obrigatório (campo "file")');
    const dto = classificarStatementSchema.parse(req.body);

    const formato = detectFormat(req.file.originalname);
    if (!formato) throw badRequest('Formato não reconhecido — use PDF, OFX, CSV, XLS ou XLSX');

    const empresa = await exigirEmpresa(admin, userId, dto.client_id);
    const saldoInicial = Number(empresa.saldo_inicial ?? 0);

    // o extrato é do escritório (owner_id) — é ele que puxa pra Importação depois
    const { data: stmt, error: sErr } = await admin
      .from('statements')
      .insert({
        owner_id: empresa.owner_id,
        client_id: empresa.id,
        arquivo_nome: req.file.originalname,
        formato,
        hist_code_entrada: empresa.hist_code_entrada,
        hist_code_saida: empresa.hist_code_saida,
        saldo_inicial: saldoInicial,
        status: 'parsing',
        origem_modulo: 'classificacao',
        enviado_por: userId,
      })
      .select('id')
      .single();
    if (sErr) throw mapPgrstError(sErr, 'criar o extrato');
    const statementId = stmt.id as string;

    const path = `${empresa.owner_id}/${statementId}/${sanitizeName(req.file.originalname)}`;
    const { error: upErr } = await admin.storage
      .from(BUCKET)
      .upload(path, req.file.buffer, { contentType: tipoPorNome(req.file.originalname), upsert: true });
    if (upErr) {
      logger.warn({ upErr }, 'falha ao subir arquivo no storage (segue mesmo assim)');
    } else {
      await admin.from('statements').update({ storage_path: path }).eq('id', statementId);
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
      await admin.from('statements').update({ status: 'erro', erro_msg: msg }).eq('id', statementId);
      throw parseErr ?? badRequest(msg, { warnings: parsed?.warnings ?? [] });
    }

    // travas de entrada: o mesmo extrato (aqui ou em qualquer empresa), extrato
    // de outra empresa (Junior subido na Valter), sem identificação ou
    // sobreposto. O cliente só confirma a empresa — liberar é com o escritório.
    const visiveis = new Set((await empresasDoLogin(admin, userId)).map((e) => e.id));
    const conferencia = await descartarSeTravado(admin, {
      ownerId: empresa.owner_id,
      empresa,
      statementId,
      parsed,
      storagePath: upErr ? null : path,
      quem: quemEnvia(req, 'cliente'),
      pedido: { confirmo_empresa: dto.confirmo_empresa, liberar: [] },
      visiveis,
    });

    const { statement, transactions } = await gravarLancamentos(admin, {
      ownerId: empresa.owner_id,
      statementId,
      clientId: empresa.id,
      histEntrada: empresa.hist_code_entrada,
      histSaida: empresa.hist_code_saida,
      saldoInicial,
      parsed,
      arquivoNome: req.file.originalname,
      formato,
      storagePath: upErr ? null : path,
      statusFinal: 'classificacao',
      conferencia,
    });

    res.status(201).json({
      statement: paraExtrato(statement as Record<string, unknown>, empresa),
      transactions: (transactions as Record<string, unknown>[]).map(paraLancamento),
      warnings: parsed.warnings,
    });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET /:id  — extrato + lançamentos (sem nada do fluxo contábil)
// --------------------------------------------------------------------------- #
portalExtratosRouter.get('/:id', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const extrato = await extratoDoLogin(admin, req.auth!.userId, req.params.id);
    const txns = await lerLancamentos(admin, req.params.id, 'buscar os lançamentos');
    res.json({ statement: paraExtrato(extrato), transactions: txns.map(paraLancamento) });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET /:id/classificacao/sugestoes  — memória pros lançamentos sem classificação
// --------------------------------------------------------------------------- #
portalExtratosRouter.get('/:id/classificacao/sugestoes', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const extrato = await extratoDoLogin(admin, req.auth!.userId, req.params.id);
    res.json({ sugestoes: await sugestoesDoExtrato(admin, req.params.id, extrato.client_id as string) });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// PATCH /:id/classificacao  — grava a classificação (só enquanto está no módulo)
// --------------------------------------------------------------------------- #
portalExtratosRouter.patch('/:id/classificacao', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const statementId = req.params.id;
    const { updates } = bulkUpdateClassificacaoSchema.parse(req.body);
    const extrato = await extratoDoLogin(admin, req.auth!.userId, statementId);
    if (extrato.status !== 'classificacao') throw badRequest(JA_ENVIADO);

    // só classificação da própria empresa do extrato
    const idsClassif = [...new Set(updates.map((u) => u.classificacao_id).filter((v): v is string => !!v))];
    const validas = new Set<string>();
    const deTransferencia = new Set<string>();
    for (const lote of emLotes(idsClassif)) {
      const { data, error } = await admin
        .from('classificacoes')
        .select('id, client_id, geral:classificacoes_gerais(regra_sistema)')
        .in('id', lote);
      if (error) throw mapPgrstError(error, 'conferir as classificações');
      for (const c of data ?? []) {
        if (c.client_id !== extrato.client_id) continue;
        validas.add(c.id as string);
        const geral = (Array.isArray(c.geral) ? c.geral[0] : c.geral) as { regra_sistema?: string | null } | null;
        if (geral?.regra_sistema === 'transferencia') deTransferencia.add(c.id as string);
      }
    }
    if (idsClassif.some((id) => !validas.has(id))) throw badRequest('Classificação inválida para essa empresa.');

    // o que o sistema classificou não troca; transferência só com o outro lado
    const { comuns, transferencias } = await separarEscolhasDoCliente(admin, statementId, updates, deTransferencia);

    let affected = 0;
    if (comuns.length) {
      const { data, error } = await admin.rpc('update_transactions_classificacao_portal', {
        p_statement: statementId,
        p_updates: comuns,
      });
      if (error) throw mapPgrstError(error, 'salvar as classificações');
      affected = Number(data ?? 0);
    }
    await gravarTransferencias(admin, transferencias);
    affected += transferencias.length;
    if (!affected && comuns.length + transferencias.length) throw notFound('Nenhum lançamento atualizado');

    const txns = await lerLancamentos(admin, statementId, 'recarregar os lançamentos');
    res.json({ transactions: txns.map(paraLancamento), updated: affected });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// POST /:id/aprovacao  — "Salvar e aprovar": o cliente declara que conferiu as
// classificações JÁ FEITAS e aprova (migrations 0026/0028) — pode ser só uma
// parte do mês; os pendentes ficam pra próxima aprovação. Fica registrado o
// login, o e-mail, a data, a hora e o IP; se alguém mexer num lançamento que
// ele já aprovou, a aprovação deixa de valer até ele aprovar de novo. Vale
// também depois que o escritório puxou o extrato pra Importação (aprovar não
// muda nenhuma classificação).
// --------------------------------------------------------------------------- #
portalExtratosRouter.post('/:id/aprovacao', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const userId = req.auth!.userId;
    const extrato = await extratoDoLogin(admin, userId, req.params.id);
    if (!['classificacao', 'revisao', 'gerado'].includes(extrato.status as string)) {
      throw badRequest('Esse extrato ainda não pode ser aprovado.');
    }

    let email = req.auth!.email;
    if (!email) {
      const { data } = await admin.from('cliente_acessos').select('email').eq('user_id', userId).limit(1);
      email = (data?.[0]?.email as string | undefined) ?? null;
    }

    const { error } = await admin.rpc('aprovar_classificacao', {
      p_statement: req.params.id,
      p_user: userId,
      p_email: email ?? '',
      p_ip: ipDoPedido(req),
    });
    if (error) {
      // 22023 = regra da aprovação (lançamento sem classificação etc.): a mensagem já é pro cliente
      if (error.code === '22023') throw badRequest(error.message);
      throw mapPgrstError(error, 'aprovar as classificações');
    }

    const atualizado = await extratoDoLogin(admin, userId, req.params.id);
    res.json({ statement: paraExtrato(atualizado) });
    // aprovou 100% e as classificações já têm conta: o arquivo do Domínio sai sozinho
    agendarDoExtrato(admin, req.params.id);
  } catch (err) {
    next(err);
  }
});

/** IP de quem aprovou (CF-Connecting-IP no Render); sem IP conhecido, fica em branco. */
function ipDoPedido(req: Parameters<typeof ipDoCliente>[0]): string | null {
  const ip = ipDoCliente(req);
  return ip === 'desconhecido' ? null : ip;
}

// --------------------------------------------------------------------------- #
// GET /:id/aprovacoes  — as aprovações que o próprio cliente fez neste extrato
// (o IP fica só pro escritório)
// --------------------------------------------------------------------------- #
portalExtratosRouter.get('/:id/aprovacoes', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    await extratoDoLogin(admin, req.auth!.userId, req.params.id);
    const { data, error } = await admin
      .from('classificacao_aprovacoes')
      .select(APROVACAO_COLS)
      .eq('statement_id', req.params.id)
      .order('aprovado_em', { ascending: false })
      .limit(200);
    if (error) throw mapPgrstError(error, 'buscar as aprovações');
    res.json({ aprovacoes: (data ?? []).map((a) => paraAprovacao(a as Record<string, unknown>)) });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// DELETE /:id  — só enquanto o extrato ainda está no módulo Classificação
// --------------------------------------------------------------------------- #
portalExtratosRouter.delete('/:id', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const extrato = await extratoDoLogin(admin, req.auth!.userId, req.params.id);
    if (!['classificacao', 'erro'].includes(extrato.status as string)) {
      throw badRequest('Esse extrato já foi enviado para a contabilidade — só o escritório pode excluí-lo.');
    }

    const { data: arquivo } = await admin.from('statements').select('storage_path').eq('id', req.params.id).maybeSingle();
    if (arquivo?.storage_path) await admin.storage.from(BUCKET).remove([arquivo.storage_path as string]);
    const { error } = await admin.from('statements').delete().eq('id', req.params.id);
    if (error) throw mapPgrstError(error, 'excluir o extrato');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// importar/revisar/gerar arquivo do Domínio é do escritório
portalExtratosRouter.use((_req, _res, next) => next(forbidden('Acesso restrito ao escritório.')));
