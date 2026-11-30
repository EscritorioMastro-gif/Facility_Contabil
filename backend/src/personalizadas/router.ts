/**
 * Importações Personalizadas (migration 0038) — módulo só do escritório.
 *
 * Planilha Excel com as colunas escolhidas na mão; em cada lançamento o
 * operador digita a conta de DÉBITO e a de CRÉDITO (a conta bancária não
 * existe aqui). As colunas "Conta Débito" e "Conta Crédito" da planilha trazem
 * a descrição de cada lado, e é por ela que a memória lembra a conta.
 *
 * Tabelas próprias (personalizadas / personalizada_lancamentos /
 * personalizada_memorias): não passa por statements/transactions, pelo saldo
 * do cliente nem pela memória da Importação. O arquivo da planilha não é
 * guardado — só os lançamentos lidos.
 */
import { Router } from 'express';
import multer from 'multer';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LIMITE_LINHAS, emLotes, lerTodas, mapPgrstError } from '../lib/pgrst.js';
import { badRequest, notFound } from '../lib/httpError.js';
import { logger } from '../lib/logger.js';
import { escritorioDe } from '../lib/escritorio.js';
import { callParserExcel, lerPlanilha } from '../statements/parserClient.js';
import { buildDominioPartidas, ExportError } from '../dominio/exporter.js';
import { leitorDaMemoria, linhasPraAprender, type Memoria } from './memoria.js';
import {
  atualizarSchema,
  criarSchema,
  lerPlanilhaSchema,
  listarSchema,
  memoriasSchema,
  salvarSchema,
  type Mapeamento,
} from './schema.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 1 },
});

const IMP_COLS =
  'id, client_id, arquivo_nome, formato, mapeamento, period_start, period_end, lote_numero, hist_code, status, totais, gerado_em, created_at, updated_at';
const IMP_COM_CLIENTE = `${IMP_COLS}, client:clients(razao_social, cnpj, dominio_code)`;
const LANC_COLS =
  'id, ordem, linha, data, valor, historico, descricao_debito, descricao_credito, conta_debito, conta_credito, origem_debito, origem_credito, hist_code, ignorado';
const MEM_COLS = 'id, client_id, lado, descricao, rotulo, conta, conferir, hits, last_used_at';

/** Lançamentos por insert (o mesmo tamanho de página das leituras). */
const LOTE_GRAVACAO = 1000;

type Lancamento = {
  id: string;
  ordem: number;
  linha: number | null;
  data: string;
  valor: string | number;
  historico: string | null;
  descricao_debito: string | null;
  descricao_credito: string | null;
  conta_debito: string | null;
  conta_credito: string | null;
  origem_debito: string;
  origem_credito: string;
  hist_code: string | null;
  ignorado: boolean;
};

export const personalizadasRouter = Router();

function db(req: { supabase?: SupabaseClient }): SupabaseClient {
  if (!req.supabase) throw new Error('supabase client ausente');
  return req.supabase;
}

/** Só planilha (.xlsm é .xlsx com macro — lido igual). */
function formatoPlanilha(filename: string): 'xls' | 'xlsx' | null {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'xls') return 'xls';
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  return null;
}

function arquivo(file: Express.Multer.File) {
  return { buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype };
}

/** Texto de uma célula que o leitor pôs no `raw` (colunas Conta Débito / Conta Crédito). */
function textoDaCelula(v: unknown): string | null {
  const t = typeof v === 'string' ? v.trim().slice(0, 300) : '';
  return t || null;
}

const cents = (valor: string | number) => Math.round(Number(valor) * 100);

/**
 * Quantos lançamentos vão pro arquivo e quantos estão inativados. Só contagem:
 * o módulo não soma valores (pedido de 2026-11-30 — "não precisa calcular total de nada").
 */
function totaisDe(lancamentos: Array<{ ignorado?: boolean }>) {
  const ativos = lancamentos.filter((l) => !l.ignorado).length;
  return { qtd: ativos, ignorados: lancamentos.length - ativos };
}

async function lancamentosDa(supabase: SupabaseClient, importacaoId: string): Promise<Lancamento[]> {
  return lerTodas<Lancamento>(
    (de, ate) =>
      supabase
        .from('personalizada_lancamentos')
        .select(LANC_COLS)
        .eq('importacao_id', importacaoId)
        .order('ordem')
        .range(de, ate),
    'ler os lançamentos',
  );
}

/** Colunas da última importação do cliente neste módulo — a próxima planilha abre com elas. */
async function mapeamentoAnterior(supabase: SupabaseClient, clientId: string): Promise<Mapeamento | null> {
  const { data, error } = await supabase
    .from('personalizadas')
    .select('mapeamento')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  // só ajuda a pré-preencher: se a leitura falhar, a tela abre sem ela
  if (error) {
    logger.warn({ err: error }, 'falha ao ler a última importação personalizada do cliente (segue sem)');
    return null;
  }
  return (data?.mapeamento as Mapeamento | null | undefined) ?? null;
}

// --------------------------------------------------------------------------- #
// POST /planilha — a aba como grade, pra escolher as colunas (não grava nada)
// --------------------------------------------------------------------------- #
personalizadasRouter.post('/planilha', upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw badRequest('Arquivo da planilha é obrigatório (campo "file")');
    const dto = lerPlanilhaSchema.parse(req.body);
    if (!formatoPlanilha(req.file.originalname)) throw badRequest('Envie uma planilha Excel (.xls ou .xlsx)');

    const anterior = dto.client_id ? await mapeamentoAnterior(db(req), dto.client_id) : null;
    const planilha = await lerPlanilha(arquivo(req.file), dto.aba ?? anterior?.aba);
    res.json({ planilha, mapeamento_anterior: anterior });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// POST / — importa a planilha pelas colunas escolhidas; as contas que a memória
// do cliente conhece já vêm preenchidas. Segue pra Revisão.
// --------------------------------------------------------------------------- #
personalizadasRouter.post('/', upload.single('file'), async (req, res, next) => {
  try {
    const supabase = db(req);
    if (!req.file) throw badRequest('Arquivo da planilha é obrigatório (campo "file")');
    const dto = criarSchema.parse(req.body);
    const formato = formatoPlanilha(req.file.originalname);
    if (!formato) throw badRequest('Envie uma planilha Excel (.xls ou .xlsx)');

    // cliente existe / é do escritório
    const { data: client, error: cErr } = await supabase
      .from('clients')
      .select('id, razao_social')
      .eq('id', dto.client_id)
      .maybeSingle();
    if (cErr) throw mapPgrstError(cErr, 'validar cliente');
    if (!client) throw notFound('Cliente não encontrado');

    const parsed = await callParserExcel(arquivo(req.file), dto.mapeamento);
    if (!parsed.transactions.length) {
      throw badRequest(parsed.warnings[0] ?? 'Nenhum lançamento encontrado na planilha', { warnings: parsed.warnings });
    }
    if (parsed.transactions.length > LIMITE_LINHAS) {
      throw badRequest(
        `A planilha tem ${parsed.transactions.length.toLocaleString('pt-BR')} lançamentos — o limite é ` +
          `${LIMITE_LINHAS.toLocaleString('pt-BR')}. Divida em planilhas menores.`,
      );
    }

    // memória só ajuda a pré-preencher: se a leitura falhar, grava sem ela
    let memorias: Memoria[] = [];
    try {
      memorias = await lerTodas<Memoria>(
        (de, ate) =>
          supabase
            .from('personalizada_memorias')
            .select('lado, descricao, conta, conferir')
            .eq('client_id', dto.client_id)
            .order('id')
            .range(de, ate),
        'ler a memória do cliente',
        { passouDoLimite: 'avisar' },
      );
    } catch (err) {
      logger.warn({ err }, 'falha ao ler a memória das importações personalizadas (segue sem pré-preencher)');
    }
    const daMemoria = leitorDaMemoria(memorias);

    const warnings = [...parsed.warnings];
    // mesmo arquivo de novo? Não barra (pode ser correção), mas avisa — gerar os dois duplica os lançamentos
    const { data: repetidas } = await supabase
      .from('personalizadas')
      .select('id, created_at')
      .eq('client_id', dto.client_id)
      .eq('arquivo_nome', req.file.originalname)
      .order('created_at', { ascending: false })
      .limit(1);
    if (repetidas?.length) {
      warnings.unshift(
        'Já existe uma importação deste cliente com o mesmo nome de arquivo (veja no Histórico). ' +
          'Se for a mesma planilha, gere o arquivo do Domínio de uma só.',
      );
    }

    const linhas = parsed.transactions.map((t, i) => {
      const descDebito = textoDaCelula(t.raw?.debito);
      const descCredito = textoDaCelula(t.raw?.credito);
      const d = daMemoria('debito', descDebito);
      const c = daMemoria('credito', descCredito);
      return {
        ordem: i,
        linha: typeof t.raw?.linha === 'number' ? t.raw.linha : null,
        data: t.date,
        valor: (t.amount_cents / 100).toFixed(2),
        historico: t.description ?? '',
        descricao_debito: descDebito,
        descricao_credito: descCredito,
        conta_debito: d?.conta ?? null,
        conta_credito: c?.conta ?? null,
        origem_debito: d?.origem ?? 'vazio',
        origem_credito: c?.origem ?? 'vazio',
        hist_code: dto.hist_code,
      };
    });

    const escritorioId = escritorioDe(req);
    const { data: imp, error: iErr } = await supabase
      .from('personalizadas')
      .insert({
        owner_id: escritorioId,
        client_id: dto.client_id,
        arquivo_nome: req.file.originalname,
        formato,
        mapeamento: dto.mapeamento,
        period_start: parsed.period_start,
        period_end: parsed.period_end,
        lote_numero: dto.lote_numero,
        hist_code: dto.hist_code,
        status: 'revisao',
        // nasce tudo ativo
        totais: { qtd: linhas.length, ignorados: 0 },
      })
      .select('id')
      .single();
    if (iErr) throw mapPgrstError(iErr, 'criar importação');
    const importacaoId = imp.id as string;

    try {
      // em lotes: planilha de milhares de linhas num pedido só fica pesado pro banco
      for (const lote of emLotes(linhas, LOTE_GRAVACAO)) {
        const { error } = await supabase
          .from('personalizada_lancamentos')
          .insert(lote.map((l) => ({ ...l, owner_id: escritorioId, importacao_id: importacaoId })));
        if (error) throw mapPgrstError(error, 'gravar lançamentos');
      }
    } catch (err) {
      // não deixa importação pela metade no Histórico
      await supabase.from('personalizadas').delete().eq('id', importacaoId);
      throw err;
    }

    const { data: importacao, error: rErr } = await supabase
      .from('personalizadas')
      .select(IMP_COM_CLIENTE)
      .eq('id', importacaoId)
      .single();
    if (rErr) throw mapPgrstError(rErr, 'reler a importação');
    res.status(201).json({ importacao, lancamentos: await lancamentosDa(supabase, importacaoId), warnings });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET / — Histórico do módulo (página a página)
// --------------------------------------------------------------------------- #
personalizadasRouter.get('/', async (req, res, next) => {
  try {
    const { client_id, pagina, por_pagina } = listarSchema.parse(req.query);
    let q = db(req)
      .from('personalizadas')
      .select(IMP_COM_CLIENTE, { count: 'exact' })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    if (client_id) q = q.eq('client_id', client_id);
    const de = (pagina - 1) * por_pagina;
    const { data, error, count } = await q.range(de, de + por_pagina - 1);
    if (error) throw mapPgrstError(error, 'listar importações personalizadas');
    res.json({ importacoes: data ?? [], total: count ?? (data ?? []).length });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// Memória do módulo: descrição → conta, por cliente e por lado
// (antes do /:id — senão "memorias" vira id)
// --------------------------------------------------------------------------- #
personalizadasRouter.get('/memorias', async (req, res, next) => {
  try {
    const { client_id } = memoriasSchema.parse(req.query);
    const memorias = await lerTodas(
      (de, ate) =>
        db(req)
          .from('personalizada_memorias')
          .select(MEM_COLS)
          .eq('client_id', client_id)
          .order('lado')
          .order('descricao')
          .order('id')
          .range(de, ate),
      'listar a memória',
      { passouDoLimite: 'avisar' },
    );
    res.json({ memorias });
  } catch (err) {
    next(err);
  }
});

personalizadasRouter.delete('/memorias/:id', async (req, res, next) => {
  try {
    const { error, count } = await db(req)
      .from('personalizada_memorias')
      .delete({ count: 'exact' })
      .eq('id', req.params.id);
    if (error) throw mapPgrstError(error, 'excluir a memória');
    if (!count) throw notFound('Memória não encontrada');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// GET /:id — a importação e os lançamentos
// --------------------------------------------------------------------------- #
personalizadasRouter.get('/:id', async (req, res, next) => {
  try {
    const supabase = db(req);
    const { data: importacao, error } = await supabase
      .from('personalizadas')
      .select(IMP_COM_CLIENTE)
      .eq('id', req.params.id)
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'buscar importação');
    if (!importacao) throw notFound('Importação não encontrada');
    res.json({ importacao, lancamentos: await lancamentosDa(supabase, req.params.id) });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// PATCH /:id — cabeçalho (lote e código de histórico padrão)
// --------------------------------------------------------------------------- #
personalizadasRouter.patch('/:id', async (req, res, next) => {
  try {
    const dto = atualizarSchema.parse(req.body);
    if (Object.keys(dto).length === 0) throw badRequest('Nada para atualizar');
    const { data, error } = await db(req)
      .from('personalizadas')
      .update(dto)
      .eq('id', req.params.id)
      .select(IMP_COM_CLIENTE)
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'atualizar importação');
    if (!data) throw notFound('Importação não encontrada');
    res.json({ importacao: data });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// PATCH /:id/lancamentos — salvar a Revisão. Cada conta salva vira memória.
// --------------------------------------------------------------------------- #
personalizadasRouter.patch('/:id/lancamentos', async (req, res, next) => {
  try {
    const supabase = db(req);
    const importacaoId = req.params.id;
    const { updates } = salvarSchema.parse(req.body);

    const { data: affected, error } = await supabase.rpc('personalizada_salvar', {
      p_importacao: importacaoId,
      p_updates: updates,
    });
    if (error) throw mapPgrstError(error, 'salvar lançamentos');
    if (!affected) throw notFound('Nenhum lançamento atualizado (importação não encontrada?)');

    const lancamentos = await lancamentosDa(supabase, importacaoId);

    const { data: cur } = await supabase
      .from('personalizadas')
      .select('client_id')
      .eq('id', importacaoId)
      .maybeSingle();

    // aprende: a descrição de cada lado lembra a conta digitada (só ajuda a
    // pré-preencher a próxima planilha — falhar não segura o salvar)
    if (cur?.client_id) {
      const linhas = linhasPraAprender(lancamentos);
      if (linhas.length) {
        const { error: lErr } = await supabase.rpc('personalizada_aprender', {
          p_client: cur.client_id,
          p_rows: linhas,
        });
        if (lErr) logger.warn({ err: lErr }, 'falha ao guardar a memória das importações personalizadas (segue mesmo assim)');
      }
    }

    const { data: importacao, error: uErr } = await supabase
      .from('personalizadas')
      .update({ totais: totaisDe(lancamentos) })
      .eq('id', importacaoId)
      .select(IMP_COM_CLIENTE)
      .maybeSingle();
    if (uErr) throw mapPgrstError(uErr, 'atualizar totais');

    res.json({ importacao, lancamentos, updated: affected });
  } catch (err) {
    next(err);
  }
});

// --------------------------------------------------------------------------- #
// POST /:id/export — gera o arquivo do Domínio: D conta_debito / C conta_credito
// em cada lançamento ativo. Não mexe em saldo de cliente nenhum.
// --------------------------------------------------------------------------- #
personalizadasRouter.post('/:id/export', async (req, res, next) => {
  try {
    const supabase = db(req);
    const importacaoId = req.params.id;

    const { data: imp, error } = await supabase
      .from('personalizadas')
      .select(IMP_COM_CLIENTE)
      .eq('id', importacaoId)
      .maybeSingle();
    if (error) throw mapPgrstError(error, 'buscar importação');
    if (!imp) throw notFound('Importação não encontrada');
    const clientRaw = Array.isArray(imp.client) ? imp.client[0] : imp.client;
    const client = clientRaw as { dominio_code: string; cnpj: string } | null | undefined;
    if (!client) throw badRequest('Cliente da importação não encontrado.');

    const ativos = (await lancamentosDa(supabase, importacaoId)).filter((l) => !l.ignorado);
    if (!ativos.length) throw badRequest('Nenhum lançamento ativo para exportar.');

    const pendentes = ativos.filter(
      (l) => !(l.conta_debito ?? '').trim() || !(l.conta_credito ?? '').trim() || !(l.hist_code ?? '').trim(),
    );
    if (pendentes.length) {
      throw badRequest(
        `${pendentes.length} lançamento(s) ainda sem conta de débito, conta de crédito ou código de histórico.`,
        { ordens: pendentes.map((l) => l.ordem) },
      );
    }

    const datas = ativos.map((l) => l.data).sort();
    let out;
    try {
      out = buildDominioPartidas(
        {
          empresa_dominio: client.dominio_code,
          cnpj: client.cnpj,
          periodo_inicio: (imp.period_start as string | null) ?? datas[0]!,
          periodo_fim: (imp.period_end as string | null) ?? datas[datas.length - 1]!,
          lote_numero: (imp.lote_numero as number | null) ?? 1,
          rotulo: 'Personalizada',
        },
        ativos.map((l) => ({
          data: l.data,
          ordem: l.ordem,
          debito: l.conta_debito ?? '',
          credito: l.conta_credito ?? '',
          valor_cents: cents(l.valor),
          hist_code: l.hist_code ?? '',
          complemento: l.historico ?? '',
        })),
      );
    } catch (e) {
      if (e instanceof ExportError) throw badRequest(e.message, e.detalhes);
      throw e;
    }

    const { error: uErr } = await supabase
      .from('personalizadas')
      .update({ status: 'gerado', gerado_em: new Date().toISOString() })
      .eq('id', importacaoId);
    if (uErr) logger.warn({ err: uErr }, 'arquivo gerado, mas a importação não foi marcada como gerada');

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
// DELETE /:id — a importação e os lançamentos dela (a memória fica)
// --------------------------------------------------------------------------- #
personalizadasRouter.delete('/:id', async (req, res, next) => {
  try {
    const { error, count } = await db(req)
      .from('personalizadas')
      .delete({ count: 'exact' })
      .eq('id', req.params.id);
    if (error) throw mapPgrstError(error, 'excluir importação');
    if (!count) throw notFound('Importação não encontrada');
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});
