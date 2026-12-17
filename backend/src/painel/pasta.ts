/**
 * Arquivo do Domínio direto na pasta "Extratos do Facility" (Sistema
 * Conferência Contábil, no G: do escritório) — pedido de 2026-12-11.
 *
 * O Facility roda na internet e não enxerga o G:. Quem leva o arquivo é o PC:
 * qualquer um que abrir a Conferência Contábil (facility_pasta.py) pergunta o
 * que falta, baixa, grava na pasta e avisa que gravou. Sem login de usuário: o
 * PC usa a chave do escritório (Painel → Pasta do Domínio), que só serve para
 * isso — listar, baixar e marcar os arquivos do Domínio já gerados e os
 * extratos originais deles.
 *
 *   GET  /pendentes?desde=AAAA-MM   o último arquivo de cada extrato que falta ir
 *                                   (e, em `extratos`, os originais que faltam)
 *   GET  /arquivos/:id              o arquivo (latin-1, como sai na Importação)
 *   POST /arquivos/:id/na-pasta     { nome } — gravado (ou já estava lá, igual)
 *
 * O extrato original (o PDF/OFX/planilha que entrou pela Classificação ou pela
 * Importação) vai junto, ao lado do arquivo do Domínio: "(105) Extrato 11-2026
 * GG.pdf" (pedido de 2026-12-17; migration 0045). Vai quando o arquivo do
 * Domínio do extrato foi gerado; o id é o do extrato (statements).
 *   GET  /extratos/:id              o original, como foi enviado
 *   POST /extratos/:id/na-pasta     { nome } — gravado (ou já estava lá, igual)
 *
 * No caminho de volta, o mesmo PC traz o plano de contas de cada cliente (lido
 * do PDF do Domínio na pasta "Planos de Contas"; pedido de 2026-12-12: a conta
 * pelo padrão das outras empresas — painel/padraoEmpresas.ts):
 *   GET  /planos   os clientes (CNPJ) e a marca do plano que o Facility já tem
 *   POST /planos   { cnpj, arquivo, marca, contas[] } — troca o plano do cliente
 */
import { createHash } from 'node:crypto';
import express, { Router, type NextFunction, type Request, type Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDe } from '../lib/admin.js';
import { escritorioDe } from '../lib/escritorio.js';
import { HttpError, notFound } from '../lib/httpError.js';
import { ipDoCliente } from '../lib/ip.js';
import { logger } from '../lib/logger.js';
import { mapPgrstError } from '../lib/pgrst.js';
import { limitador } from '../middleware/limite.js';
import { hashChavePasta } from './router.js';
import { gerarProntos } from './gerarSozinho.js';
import { nomeDoExtratoNaPasta, nomeNaPasta, type ExtratoPendente, type PendentePasta } from './situacao.js';
import { tipoPorNome } from '../statements/router.js';

const EXPORT_BUCKET = 'exports';
const STATEMENTS_BUCKET = 'statements';
/** Originais por busca (2 pedidos cada: baixar e marcar) — o resto vem na próxima, dentro do limite da pasta. */
const EXTRATOS_POR_BUSCA = 100;
const MES = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês no formato AAAA-MM');
const uuid = z.string().uuid('arquivo inválido');

/** Uma conta do plano, como o PC lê do PDF do Domínio. */
const CONTA_DO_PLANO = z.object({
  cod: z.coerce.string().trim().regex(/^\d{1,9}$/, 'código da conta inválido'),
  classif: z.string().trim().regex(/^\d{1,6}(\.\d{1,9}){0,8}$/, 'classificação da conta inválida'),
  nome: z.string().trim().min(1).max(200),
  sintetica: z.boolean().default(false),
});
/** O plano de um cliente (sem as contas de clientes/fornecedores por pessoa: o PC já tira). */
export const PLANO_DO_CLIENTE = z.object({
  cnpj: z.string().regex(/^(\d{11}|\d{14})$/, 'CNPJ/CPF só com dígitos'),
  arquivo: z.string().trim().min(1).max(300),
  marca: z.string().trim().min(1).max(100),
  contas: z.array(CONTA_DO_PLANO).min(1, 'plano sem contas').max(20000, 'plano grande demais'),
});

export const CHAVE_INVALIDA =
  'Chave da pasta inválida ou trocada — gere uma nova no Facility (Painel do mês → Pasta do Domínio) e cole no "Configurar Facility.bat".';

/** Nome do PC que chamou (só pra mostrar no painel). */
const nomeDoPc = (req: Request) =>
  String(req.header('x-pc') ?? '')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .trim()
    .slice(0, 60) || 'PC sem nome';

/** Os PCs do escritório saem pelo mesmo IP; o uso normal é algumas dezenas por mês. */
export const limitePasta = limitador({
  janelaMs: 10 * 60_000,
  maximo: 600,
  chave: (req) => `pasta:${ipDoCliente(req)}`,
  mensagem: 'Muitas buscas seguidas da pasta — espere alguns minutos.',
});

/** Confere a chave (cabeçalho X-Chave-Pasta) e descobre o escritório dela. */
async function exigirChave(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const chave = String(req.header('x-chave-pasta') ?? '').trim();
    if (!/^fpc_[A-Za-z0-9_-]{20,100}$/.test(chave)) throw new HttpError(401, CHAVE_INVALIDA);
    const { data, error } = await adminDe(req)
      .from('pasta_chaves')
      .select('owner_id')
      .eq('chave_hash', hashChavePasta(chave))
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'conferir a chave da pasta');
    if (!data) throw new HttpError(401, CHAVE_INVALIDA);
    req.escritorioId = (data as { owner_id: string }).owner_id;
    next();
  } catch (err) {
    next(err);
  }
}

export const pastaRouter = Router();
const jsonPequeno = express.json({ limit: '16kb' });
// o plano de contas de um cliente: ~560 contas (~55 kB) — o PC tira as de clientes/fornecedores por pessoa
const jsonPlano = express.json({ limit: '2mb' });
// o corpo só é lido depois de a chave ser conferida
pastaRouter.use(limitePasta, exigirChave, (req: Request, res: Response, next: NextFunction) =>
  (req.method === 'POST' && req.path === '/planos' ? jsonPlano : jsonPequeno)(req, res, next),
);

pastaRouter.get('/pendentes', async (req, res, next) => {
  try {
    const { desde } = z.object({ desde: MES }).parse(req.query);
    const admin = adminDe(req);
    const owner = escritorioDe(req);
    // antes de listar: gera sozinho o que ficou pronto (cliente aprovou 100% e as classificações já têm conta)
    await gerarProntos(admin, owner);
    const { data, error } = await admin.rpc('pasta_pendentes', { p_owner: owner, p_desde: `${desde}-01` });
    if (error) throw mapPgrstError(error, 'listar os arquivos que faltam ir para a pasta');

    // o painel mostra qual PC buscou por último (falhar aqui não segura a busca)
    const uso = await admin
      .from('pasta_chaves')
      .update({ ultimo_uso_em: new Date().toISOString(), ultimo_pc: nomeDoPc(req) })
      .eq('owner_id', owner);
    if (uso.error) logger.warn({ err: uso.error }, 'pasta: não anotou o último uso da chave');

    res.json({
      arquivos: ((data ?? []) as PendentePasta[]).map((p) => ({
        id: p.export_id,
        nome: nomeNaPasta(p),
        sha256: p.sha256,
        competencia: p.competencia,
        empresa: p.razao_social,
        codigo: p.dominio_code,
        gerado_em: p.gerado_em,
      })),
      extratos: await extratosPendentes(admin, owner, desde),
    });
  } catch (err) {
    next(err);
  }
});

pastaRouter.get('/arquivos/:id', async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const admin = adminDe(req);
    const { data, error } = await admin
      .from('export_files')
      .select('id, storage_path, conteudo_sha256')
      .eq('id', id)
      .eq('owner_id', escritorioDe(req))
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'achar o arquivo');
    const arq = data as { storage_path: string | null; conteudo_sha256: string | null } | null;
    if (!arq?.storage_path) throw notFound('Arquivo não encontrado.');

    const baixado = await admin.storage.from(EXPORT_BUCKET).download(arq.storage_path);
    if (baixado.error || !baixado.data) throw notFound('O arquivo não está mais guardado no Facility — gere de novo.');
    const conteudo = Buffer.from(await baixado.data.arrayBuffer());

    res.setHeader('Content-Type', 'text/plain; charset=iso-8859-1');
    if (arq.conteudo_sha256) res.setHeader('X-Export-Sha256', arq.conteudo_sha256);
    res.send(conteudo);
  } catch (err) {
    next(err);
  }
});

pastaRouter.post('/arquivos/:id/na-pasta', async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const { nome } = z.object({ nome: z.string().trim().min(1).max(250) }).parse(req.body ?? {});
    const { data, error } = await adminDe(req)
      .from('export_files')
      .update({ na_pasta_em: new Date().toISOString(), na_pasta_pc: nomeDoPc(req), na_pasta_nome: nome })
      .eq('id', id)
      .eq('owner_id', escritorioDe(req))
      .select('id');
    if (error) throw mapPgrstError(error, 'marcar o arquivo como gravado na pasta');
    if (!data?.length) throw notFound('Arquivo não encontrado.');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

/**
 * Os extratos originais que faltam ir para a pasta. Falhar aqui nunca segura
 * os arquivos do Domínio: sem a lista, vai sem os originais (vêm na próxima).
 */
async function extratosPendentes(admin: SupabaseClient, owner: string, desde: string) {
  const { data, error } = await admin.rpc('pasta_extratos_pendentes', { p_owner: owner, p_desde: `${desde}-01` });
  if (error) {
    logger.warn({ err: error }, 'pasta: não listou os extratos originais que faltam');
    return [];
  }
  return ((data ?? []) as ExtratoPendente[])
    .flatMap((p) => {
      const nome = nomeDoExtratoNaPasta(p);
      if (!nome) return [];
      return [{ id: p.statement_id, nome, competencia: p.competencia, empresa: p.razao_social, codigo: p.dominio_code }];
    })
    .slice(0, EXTRATOS_POR_BUSCA);
}

pastaRouter.get('/extratos/:id', async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const admin = adminDe(req);
    const { data, error } = await admin
      .from('statements')
      .select('id, storage_path')
      .eq('id', id)
      .eq('owner_id', escritorioDe(req))
      .eq('status', 'gerado') // só o de arquivo do Domínio gerado: é o que vai para a pasta
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'achar o extrato');
    const st = data as { storage_path: string | null } | null;
    if (!st?.storage_path) throw notFound('Extrato não encontrado.');

    const baixado = await admin.storage.from(STATEMENTS_BUCKET).download(st.storage_path);
    if (baixado.error || !baixado.data) throw notFound('O extrato original não está guardado no Facility.');
    const conteudo = Buffer.from(await baixado.data.arrayBuffer());

    res.setHeader('Content-Type', tipoPorNome(st.storage_path));
    res.setHeader('X-Extrato-Sha256', createHash('sha256').update(conteudo).digest('hex'));
    res.send(conteudo);
  } catch (err) {
    next(err);
  }
});

pastaRouter.post('/extratos/:id/na-pasta', async (req, res, next) => {
  try {
    const id = uuid.parse(req.params.id);
    const { nome } = z.object({ nome: z.string().trim().min(1).max(250) }).parse(req.body ?? {});
    const { data, error } = await adminDe(req)
      .from('statements')
      .update({ original_na_pasta_em: new Date().toISOString(), original_na_pasta_pc: nomeDoPc(req), original_na_pasta_nome: nome })
      .eq('id', id)
      .eq('owner_id', escritorioDe(req))
      .select('id');
    if (error) throw mapPgrstError(error, 'marcar o extrato como gravado na pasta');
    if (!data?.length) throw notFound('Extrato não encontrado.');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

pastaRouter.get('/planos', async (req, res, next) => {
  try {
    const admin = adminDe(req);
    const owner = escritorioDe(req);
    const [cli, rec] = await Promise.all([
      admin.from('clients').select('id, cnpj').eq('owner_id', owner),
      admin.from('planos_contas_recebidos').select('client_id, marca').eq('owner_id', owner),
    ]);
    if (cli.error) throw mapPgrstError(cli.error, 'listar os clientes');
    if (rec.error) throw mapPgrstError(rec.error, 'listar os planos de contas recebidos');
    const marcas = new Map(((rec.data ?? []) as Array<{ client_id: string; marca: string }>).map((r) => [r.client_id, r.marca]));
    res.json({
      clientes: ((cli.data ?? []) as Array<{ id: string; cnpj: string }>).map((c) => ({ cnpj: c.cnpj, marca: marcas.get(c.id) ?? null })),
    });
  } catch (err) {
    next(err);
  }
});

pastaRouter.post('/planos', async (req, res, next) => {
  try {
    const plano = PLANO_DO_CLIENTE.parse(req.body ?? {});
    const admin = adminDe(req);
    const owner = escritorioDe(req);
    const { data, error } = await admin.from('clients').select('id').eq('owner_id', owner).eq('cnpj', plano.cnpj).maybeSingle();
    if (error) throw mapPgrstError(error, 'achar o cliente do plano de contas');
    const cliente = data as { id: string } | null;
    if (!cliente) throw notFound('Nenhum cliente com esse CNPJ no Facility.');
    const gravou = await admin.rpc('gravar_plano_contas', {
      p_owner: owner,
      p_client: cliente.id,
      p_cnpj: plano.cnpj,
      p_arquivo: plano.arquivo,
      p_marca: plano.marca,
      p_contas: plano.contas,
    });
    if (gravou.error) throw mapPgrstError(gravou.error, 'gravar o plano de contas');
    logger.info({ cliente: cliente.id, contas: gravou.data }, 'pasta: plano de contas recebido');
    res.json({ contas: Number(gravou.data ?? 0) });
  } catch (err) {
    next(err);
  }
});
