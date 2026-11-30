/**
 * Várias contas (despesa × fornecedor) — migration 0036.
 *
 * Empresa cuja planilha de controle é de despesas a pagar: cada linha é DÉBITO
 * numa conta de despesa e CRÉDITO no fornecedor. As contas de despesa ficam no
 * cadastro (`clients.contas_despesa`, conta + nome); na Nova importação Excel a
 * coluna Despesa diz qual delas debitar — pelo código ou pelo nome.
 *
 * A mesma regra roda na tela (frontend/src/features/clients/contasDespesa.ts),
 * pra prévia da planilha bater com o que é gravado.
 */
import { z } from 'zod';

/** Conta reduzida no arquivo do Domínio: até 7 dígitos (dominio/exporter.ts). */
const CONTA_MAX = 7;

export type ContaDespesa = { conta: string; nome: string };

/** Nome pra comparar: sem acento, maiúsculo, só letras/números, espaços simples. */
export function normalizarNome(s: string): string {
  return (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/**
 * Código de conta escrito na célula: "4105", "4.105" ou "4105 - Energia".
 * Texto sem código na frente (ex.: "Energia", "CEMIG") → null. Número com mais
 * de 7 dígitos (CNPJ, data, nota fiscal) não é conta reduzida → null.
 */
export function codigoNoTexto(texto: string | null | undefined): string | null {
  const t = (texto ?? '').trim();
  const m = /^[\d.\-/ ]+$/.test(t) ? [t, t] : /^(\d[\d.]*)\s*[-–—:]\s*\S/.exec(t);
  const digitos = m ? m[1]!.replace(/\D/g, '') : '';
  return digitos.length >= 1 && digitos.length <= CONTA_MAX ? digitos : null;
}

/** Conta da despesa da linha: o código escrito na célula, senão o nome igual a um do cadastro. */
export function contaDaDespesa(contas: readonly ContaDespesa[], texto: string | null | undefined): string | null {
  const codigo = codigoNoTexto(texto);
  if (codigo) return codigo;
  const nome = normalizarNome(texto ?? '');
  if (!nome) return null;
  return contas.find((c) => normalizarNome(c.nome) === nome)?.conta ?? null;
}

/** Lista gravada no banco (jsonb) → só os itens bem formados. */
export function lerContasDespesa(v: unknown): ContaDespesa[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) => {
    if (!c || typeof c !== 'object') return [];
    const { conta, nome } = c as { conta?: unknown; nome?: unknown };
    return typeof conta === 'string' && conta ? [{ conta, nome: typeof nome === 'string' ? nome : '' }] : [];
  });
}

/** A lista do cadastro: conta de até 7 dígitos, nome obrigatório, sem repetir conta nem nome. */
export const contasDespesaSchema = z
  .array(
    z.object({
      conta: z
        .string()
        .trim()
        .regex(/^[0-9.\-/]{1,20}$/, 'conta contábil deve ter só dígitos e . - /')
        .transform((s) => s.replace(/\D/g, ''))
        .refine((s) => s.length > 0, 'conta contábil vazia')
        .refine((s) => s.length <= CONTA_MAX, `conta contábil com mais de ${CONTA_MAX} dígitos`),
      nome: z.string().trim().min(1, 'dê um nome à conta').max(120),
    }),
  )
  .max(500)
  .superRefine((lista, ctx) => {
    const contas = new Set<string>();
    const nomes = new Set<string>();
    lista.forEach((c, i) => {
      if (contas.has(c.conta)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i, 'conta'], message: `conta ${c.conta} repetida` });
      }
      const n = normalizarNome(c.nome);
      if (nomes.has(n)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [i, 'nome'], message: `nome "${c.nome}" repetido` });
      }
      contas.add(c.conta);
      nomes.add(n);
    });
  });
