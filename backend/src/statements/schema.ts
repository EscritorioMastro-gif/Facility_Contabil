import { z } from 'zod';
import { money } from '../clients/schema.js';
import { LIMITE_LINHAS } from '../lib/pgrst.js';
import { pedidoTravasSchema } from './travas.js';

const conta = z
  .string()
  .trim()
  .transform((s) => s.replace(/\D/g, ''))
  .refine((s) => s.length > 0, 'conta contábil obrigatória');

/** A conta contábil de cada banco da planilha (coluna Banco). */
const contasBanco = z.array(z.object({ nome: z.string().max(1000), conta })).max(100);

const histCode = z
  .string()
  .trim()
  .regex(/^\d{1,6}$/, 'código de histórico deve ser numérico');

/** Campos do multipart no POST /api/statements (tudo chega como string).
 *  `confirmo_empresa` / `liberar`: respostas às travas de entrada (travas.ts). */
export const createStatementSchema = z
  .object({
    client_id: z.string().uuid(),
    banco_conta_contabil: conta,
    hist_code_entrada: histCode.default('138'),
    hist_code_saida: histCode.default('186'),
    lote_numero: z.coerce.number().int().min(0).max(99_999_999).default(1),
    saldo_inicial: money.optional(),
    pdf_password: z.string().max(200).optional(),
  })
  .merge(pedidoTravasSchema);

/** Até onde a tela mostra colunas da planilha (A…BH) — igual ao parser. */
const MAX_COLUNAS = 60;
const coluna = z.number().int().min(0).max(MAX_COLUNAS - 1);

/** Nova importação Excel: função de cada coluna (índice 0 = coluna A). */
export const excelMapeamentoSchema = z
  .object({
    aba: z.number().int().min(0).max(255),
    data: coluna,
    valor: coluna,
    historico: z.array(coluna).min(1, 'escolha a coluna do histórico').max(MAX_COLUNAS),
    /** linhas da planilha (1 = primeira) que o operador tirou da importação */
    excluir: z.array(z.number().int().min(1)).max(20_000).default([]),
    /** coluna com a classificação de cada lançamento (opcional) — vira a classificação na Revisão */
    classificacao: coluna.nullable().optional(),
    /** coluna com o banco de cada lançamento (opcional) — o lançamento guarda o banco dele (bancos.ts) */
    banco: coluna.nullable().optional(),
  })
  .refine((m) => {
    const cols = [m.data, m.valor, ...new Set(m.historico), m.classificacao, m.banco].filter((c) => c != null);
    return new Set(cols).size === cols.length;
  }, 'cada coluna só pode ter uma função (Data, Valor, Histórico, Classificação ou Banco)');

export type ExcelMapeamento = z.infer<typeof excelMapeamentoSchema>;

/** Campo JSON dentro do multipart. */
const json = z.string().transform((s, ctx) => {
  try {
    return JSON.parse(s) as unknown;
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'JSON inválido' });
    return z.NEVER;
  }
});

/** POST /api/statements/excel/planilha — lê a planilha pra escolher as colunas. */
export const lerPlanilhaSchema = z.object({
  client_id: z.string().uuid().optional(),
  aba: z.coerce.number().int().min(0).max(255).optional(),
});

/** POST /api/statements/excel — mesmo cabeçalho da importação + as colunas escolhidas.
 *  Com a coluna Banco, a conta vem por banco (`contas_banco`) e não no cabeçalho. */
export const createStatementExcelSchema = createStatementSchema
  .omit({ pdf_password: true })
  .extend({
    banco_conta_contabil: conta.optional(),
    mapeamento: json.pipe(excelMapeamentoSchema),
    contas_banco: json.pipe(contasBanco).optional(),
  })
  .refine((d) => d.mapeamento.banco != null || !!d.banco_conta_contabil, {
    message: 'conta contábil obrigatória',
    path: ['banco_conta_contabil'],
  });

/** POST /api/statements/classificar — só o essencial; conta do banco e hist
 *  ficam pra quando o extrato for "puxado" pro módulo Importação. */
export const classificarStatementSchema = z
  .object({
    client_id: z.string().uuid(),
    pdf_password: z.string().max(200).optional(),
  })
  .merge(pedidoTravasSchema);

/** POST /api/statements/:id/reimport — senha do PDF + respostas às travas. */
export const reimportStatementSchema = z
  .object({ pdf_password: z.string().max(200).optional() })
  .merge(pedidoTravasSchema);

export const listStatementsQuerySchema = z.object({
  client_id: z.string().uuid().optional(),
  status: z.enum(['parsing', 'classificacao', 'revisao', 'gerado', 'erro']).optional(),
  origem_modulo: z.enum(['importacao', 'classificacao']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  /** tira um status da lista (Histórico da Importação: sem os que ainda estão no Classificação) */
  exceto_status: z.enum(['parsing', 'classificacao', 'revisao', 'gerado', 'erro']).optional(),
  /** Histórico paginado (1 = primeira página); sem `pagina`, vale o `limit`. */
  pagina: z.coerce.number().int().min(1).optional(),
  por_pagina: z.coerce.number().int().min(1).max(200).default(50),
});

export const updateStatementSchema = z.object({
  banco_conta_contabil: conta.optional(),
  /** importação com a coluna Banco: a conta de cada um */
  contas_banco: contasBanco.optional(),
  hist_code_entrada: histCode.optional(),
  hist_code_saida: histCode.optional(),
  lote_numero: z.coerce.number().int().min(0).max(99_999_999).optional(),
  saldo_inicial: money.optional(),
  complemento_modo: z
    .enum(['extrato', 'complemento', 'ambos', 'extrato_classificacao', 'tudo'])
    .optional(),
  status: z.enum(['classificacao', 'revisao', 'gerado']).optional(),
});

const contaOpt = z
  .string()
  .trim()
  .transform((s) => s.replace(/[^0-9]/g, ''))
  .transform((s) => s || null)
  .nullable();

export const transactionUpdateSchema = z.object({
  id: z.string().uuid(),
  conta_contabil: contaOpt.optional().default(null),
  hist_code: z
    .string()
    .trim()
    .regex(/^\d{0,6}$/, 'código de histórico numérico')
    .optional()
    .default(''),
  hist_complemento: z.string().trim().max(511).optional().default(''),
  cod_complemento_hist: z
    .string()
    .trim()
    .regex(/^\d{0,7}$/)
    .optional()
    .default('0'),
  ignorado: z.boolean().optional().default(false),
  origem_preenchimento: z
    .enum(['vazio', 'manual', 'regra', 'memoria', 'conferir', 'historico', 'padrao', 'transferencia'])
    .optional()
    .default('manual'),
});

export const bulkUpdateTransactionsSchema = z.object({
  updates: z.array(transactionUpdateSchema).min(1).max(LIMITE_LINHAS),
});

const classificacaoUpdateItemSchema = z.object({
  id: z.string().uuid(),
  classificacao_id: z.string().uuid().nullable(),
});

export const bulkUpdateClassificacaoSchema = z.object({
  updates: z.array(classificacaoUpdateItemSchema).min(1).max(LIMITE_LINHAS),
});

export type CreateStatement = z.infer<typeof createStatementSchema>;
