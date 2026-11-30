import { z } from 'zod';
import { money } from '../clients/schema.js';
import { LIMITE_LINHAS } from '../lib/pgrst.js';
import { pedidoTravasSchema } from './travas.js';

const conta = z
  .string()
  .trim()
  .transform((s) => s.replace(/\D/g, ''))
  .refine((s) => s.length > 0, 'conta contábil obrigatória');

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
    /** planilha despesa × fornecedor (migration 0036): coluna da conta de despesa
     *  (débito) e do fornecedor (crédito) — as duas ou nenhuma */
    despesa: coluna.nullish().transform((v) => v ?? undefined),
    fornecedor: coluna.nullish().transform((v) => v ?? undefined),
    /** linhas da planilha (1 = primeira) que o operador tirou da importação */
    excluir: z.array(z.number().int().min(1)).max(20_000).default([]),
  })
  .refine((m) => {
    const usadas = [m.data, m.valor, ...m.historico, m.despesa, m.fornecedor].filter((c) => c !== undefined);
    return new Set(usadas).size === usadas.length;
  }, 'cada coluna só pode ter uma função (Data, Valor, Histórico, Despesa ou Fornecedor)')
  .refine(
    (m) => (m.despesa === undefined) === (m.fornecedor === undefined),
    'escolha a coluna da Despesa e a do Fornecedor (as duas)',
  );

export type ExcelMapeamento = z.infer<typeof excelMapeamentoSchema>;

/** Planilha despesa × fornecedor: D despesa, C fornecedor — sem conta de banco. */
export function ehDespesaFornecedor(m: Partial<Pick<ExcelMapeamento, 'despesa' | 'fornecedor'>> | null | undefined): boolean {
  return m?.despesa != null && m?.fornecedor != null;
}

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
 *  Planilha despesa × fornecedor não usa conta de banco: aí ela é opcional. */
export const createStatementExcelSchema = createStatementSchema
  .omit({ pdf_password: true })
  .extend({
    banco_conta_contabil: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), conta.optional()),
    mapeamento: json.pipe(excelMapeamentoSchema),
  })
  .superRefine((dto, ctx) => {
    if (!dto.banco_conta_contabil && !ehDespesaFornecedor(dto.mapeamento)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['banco_conta_contabil'],
        message: 'conta contábil obrigatória',
      });
    }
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
  /** planilha despesa × fornecedor: conta debitada. Sem o campo, o banco mantém a que está. */
  conta_despesa: contaOpt.optional(),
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
    .enum(['vazio', 'manual', 'regra', 'memoria', 'conferir'])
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
