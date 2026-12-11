/**
 * Arquivo do Domínio direto na pasta "Extratos do Facility" (Sistema
 * Conferência Contábil, no G: do escritório) — pedido de 2026-12-11.
 *
 * O Facility roda na internet e não enxerga o G:. Quem leva o arquivo é o PC:
 * qualquer um que abrir a Conferência Contábil (facility_pasta.py) pergunta o
 * que falta, baixa, grava na pasta e avisa que gravou. Sem login de usuário: o
 * PC usa a chave do escritório (Painel → Pasta do Domínio), que só serve para
 * isso — listar, baixar e marcar os arquivos do Domínio já gerados.
 *
 *   GET  /pendentes?desde=AAAA-MM   o último arquivo de cada extrato que falta ir
 *   GET  /arquivos/:id              o arquivo (latin-1, como sai na Importação)
 *   POST /arquivos/:id/na-pasta     { nome } — gravado (ou já estava lá, igual)
 */
import express, { Router, type NextFunction, type Request, type Response } from 'express';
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
import { nomeNaPasta, type PendentePasta } from './situacao.js';

const EXPORT_BUCKET = 'exports';
const MES = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês no formato AAAA-MM');
const uuid = z.string().uuid('arquivo inválido');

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
// o corpo só é lido depois de a chave ser conferida
pastaRouter.use(limitePasta, exigirChave, express.json({ limit: '16kb' }));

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
