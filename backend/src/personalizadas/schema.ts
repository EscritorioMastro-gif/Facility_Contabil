import { z } from 'zod';
import { LIMITE_LINHAS } from '../lib/pgrst.js';

/** Até onde a tela mostra colunas da planilha (A…BH) — igual ao leitor. */
const MAX_COLUNAS = 60;
/** Conta reduzida no arquivo do Domínio: até 7 dígitos (dominio/exporter.ts). */
const CONTA_MAX = 7;

const coluna = z.number().int().min(0).max(MAX_COLUNAS - 1);
const colunaOpcional = coluna.nullish().transform((v) => v ?? undefined);

/**
 * Função de cada coluna da planilha (índice 0 = coluna A). Conta Débito e
 * Conta Crédito são as colunas com a DESCRIÇÃO de cada lado — e podem ser
 * também histórico. Data e Valor não dividem coluna com nada.
 */
export const mapeamentoSchema = z
  .object({
    aba: z.number().int().min(0).max(255),
    data: coluna,
    valor: coluna,
    historico: z.array(coluna).max(MAX_COLUNAS).default([]),
    debito: colunaOpcional,
    credito: colunaOpcional,
    /** linhas da planilha (1 = primeira) que o operador tirou da importação */
    excluir: z.array(z.number().int().min(1)).max(20_000).default([]),
  })
  .superRefine((m, ctx) => {
    const erro = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    const contas = [m.debito, m.credito].filter((c): c is number => c !== undefined);
    if (m.data === m.valor) erro('a Data e o Valor têm que ser colunas diferentes');
    if ([m.data, m.valor].some((c) => m.historico.includes(c) || contas.includes(c))) {
      erro('a coluna da Data e a do Valor não podem ter outra função');
    }
    if (m.debito !== undefined && m.debito === m.credito) {
      erro('a Conta Débito e a Conta Crédito têm que ser colunas diferentes');
    }
    if (!m.historico.length && !contas.length) {
      erro('escolha pelo menos uma coluna de descrição: Histórico, Conta Débito ou Conta Crédito');
    }
  });

export type Mapeamento = z.infer<typeof mapeamentoSchema>;

/** Campo JSON dentro do multipart. */
const json = z.string().transform((s, ctx) => {
  try {
    return JSON.parse(s) as unknown;
  } catch {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'JSON inválido' });
    return z.NEVER;
  }
});

const histCode = z
  .string()
  .trim()
  .regex(/^\d{1,6}$/, 'código de histórico deve ser numérico (até 6 dígitos)');

/** POST /api/personalizadas/planilha — lê a planilha pra escolher as colunas. */
export const lerPlanilhaSchema = z.object({
  client_id: z.string().uuid().optional(),
  aba: z.coerce.number().int().min(0).max(255).optional(),
});

/** POST /api/personalizadas — campos do multipart (tudo chega como string). Sem conta de banco. */
export const criarSchema = z.object({
  client_id: z.string().uuid(),
  lote_numero: z.coerce.number().int().min(0).max(99_999_999).default(1),
  hist_code: histCode,
  mapeamento: json.pipe(mapeamentoSchema),
});

/** PATCH /api/personalizadas/:id — cabeçalho. */
export const atualizarSchema = z.object({
  lote_numero: z.coerce.number().int().min(0).max(99_999_999).optional(),
  hist_code: histCode.optional(),
});

const conta = z
  .string()
  .trim()
  .transform((s) => s.replace(/\D/g, ''))
  .refine((s) => s.length <= CONTA_MAX, `conta contábil com mais de ${CONTA_MAX} dígitos`)
  .transform((s) => s || null)
  .nullable();

const origem = z.enum(['vazio', 'manual', 'memoria', 'conferir']);

/** Um lançamento da Revisão, como a tela manda (o estado inteiro da linha). */
export const lancamentoUpdateSchema = z.object({
  id: z.string().uuid(),
  conta_debito: conta.optional().default(null),
  conta_credito: conta.optional().default(null),
  hist_code: z
    .string()
    .trim()
    .regex(/^\d{0,6}$/, 'código de histórico numérico (até 6 dígitos)')
    .optional()
    .default(''),
  ignorado: z.boolean().optional().default(false),
  origem_debito: origem.optional(),
  origem_credito: origem.optional(),
});

export const salvarSchema = z.object({
  updates: z.array(lancamentoUpdateSchema).min(1).max(LIMITE_LINHAS),
});

export const listarSchema = z.object({
  client_id: z.string().uuid().optional(),
  pagina: z.coerce.number().int().min(1).default(1),
  por_pagina: z.coerce.number().int().min(1).max(200).default(50),
});

export const memoriasSchema = z.object({ client_id: z.string().uuid() });
