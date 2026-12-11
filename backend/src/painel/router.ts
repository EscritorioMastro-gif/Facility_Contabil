/**
 * Painel do mês (módulo Painel, acima de Cadastros — pedido de 2026-12-11):
 * todas as empresas ativas × meses, com a situação de cada uma
 * (painel/situacao.ts) e a chave que os PCs da Conferência Contábil usam para
 * levar o arquivo do Domínio para a pasta (painel/pasta.ts).
 *
 * Só o escritório (o login de cliente não vê as outras empresas).
 */
import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { adminDe } from '../lib/admin.js';
import { escritorioDe, souAdminDoEscritorio } from '../lib/escritorio.js';
import { badRequest, forbidden } from '../lib/httpError.js';
import { mapPgrstError } from '../lib/pgrst.js';
import { mesesEntre, situacaoDoMes, type ExtratoPainel } from './situacao.js';
import { agendarGerarProntos } from './gerarSozinho.js';

function db(req: { supabase?: SupabaseClient }): SupabaseClient {
  if (!req.supabase) throw new Error('supabase client ausente (falta requireAuth?)');
  return req.supabase;
}

const MES = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês no formato AAAA-MM');
const MAX_MESES = 12;

/** A chave da pasta: "fpc_" + 32 bytes aleatórios. O banco guarda só o sha256. */
export const gerarChavePasta = () => `fpc_${randomBytes(32).toString('base64url')}`;
export const hashChavePasta = (chave: string) => createHash('sha256').update(chave.trim()).digest('hex');

export const painelRouter = Router();

// --------------------------------------------------------------------------- #
// GET /?de=AAAA-MM&ate=AAAA-MM
// --------------------------------------------------------------------------- #
painelRouter.get('/', async (req, res, next) => {
  try {
    const supabase = db(req);
    const { de, ate } = z.object({ de: MES, ate: MES }).parse(req.query);
    if (de > ate) throw badRequest('O mês inicial tem que vir antes do final.');
    const meses = mesesEntre(de, ate);
    if (meses.length > MAX_MESES) throw badRequest(`Escolha no máximo ${MAX_MESES} meses.`);

    // abriu o painel: gera sozinho o que ficou pronto (sem esperar; a tela atualiza a cada minuto)
    try {
      agendarGerarProntos(adminDe(req), escritorioDe(req));
    } catch {
      /* sem a chave de serviço não há geração sozinha */
    }

    const [empresas, extratos] = await Promise.all([
      supabase
        .from('clients')
        .select('id, razao_social, dominio_code')
        .eq('ativo', true)
        .order('razao_social'),
      supabase.rpc('painel_extratos', { p_de: `${de}-01`, p_ate: `${ate}-01` }),
    ]);
    if (empresas.error) throw mapPgrstError(empresas.error, 'listar as empresas');
    if (extratos.error) throw mapPgrstError(extratos.error, 'montar o painel');

    const porEmpresaMes = new Map<string, ExtratoPainel[]>();
    for (const e of (extratos.data ?? []) as ExtratoPainel[]) {
      const k = `${e.client_id}|${e.competencia}`;
      const lista = porEmpresaMes.get(k) ?? [];
      lista.push(e);
      porEmpresaMes.set(k, lista);
    }

    res.json({
      meses,
      empresas: ((empresas.data ?? []) as Array<{ id: string; razao_social: string; dominio_code: string }>).map(
        (c) => ({
          client_id: c.id,
          razao_social: c.razao_social,
          dominio_code: c.dominio_code,
          meses: Object.fromEntries(meses.map((m) => [m, situacaoDoMes(porEmpresaMes.get(`${c.id}|${m}`) ?? [])])),
        }),
      ),
    });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// Chave da pasta
// --------------------------------------------------------------------------- #
type ChaveInfo = { criada_em: string; ultimo_uso_em: string | null; ultimo_pc: string | null };

painelRouter.get('/chave', async (req, res, next) => {
  try {
    const { data, error } = await adminDe(req)
      .from('pasta_chaves')
      .select('criada_em, ultimo_uso_em, ultimo_pc')
      .eq('owner_id', escritorioDe(req))
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'ler a chave da pasta');
    res.json({ chave: (data as ChaveInfo | null) ?? null, admin: await souAdminDoEscritorio(db(req)) });
  } catch (err) {
    next(err);
  }
});

/** Gera uma chave nova (a antiga deixa de valer na hora). Só quem administra o escritório. */
painelRouter.post('/chave', async (req, res, next) => {
  try {
    if (!(await souAdminDoEscritorio(db(req)))) {
      throw forbidden('Só quem administra o escritório pode gerar a chave da pasta.');
    }
    const chave = gerarChavePasta();
    const { data, error } = await adminDe(req)
      .from('pasta_chaves')
      .upsert(
        {
          owner_id: escritorioDe(req),
          chave_hash: hashChavePasta(chave),
          criada_em: new Date().toISOString(),
          criada_por: req.auth!.userId,
          ultimo_uso_em: null,
          ultimo_pc: null,
        },
        { onConflict: 'owner_id' },
      )
      .select('criada_em, ultimo_uso_em, ultimo_pc')
      .single();
    if (error) throw mapPgrstError(error, 'gerar a chave da pasta');
    res.status(201).json({ chave: data as ChaveInfo, valor: chave });
  } catch (err) {
    next(err);
  }
});
