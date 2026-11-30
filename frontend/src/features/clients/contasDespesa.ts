/**
 * Planilha despesa × fornecedor — migration 0036. Mesma regra da API
 * (backend/src/clients/contasDespesa.ts), pra prévia da planilha bater com o
 * que é gravado. As contas (despesa a débito, fornecedor a crédito) são
 * digitadas na Revisão; `clients.contas_despesa` é a memória das despesas
 * (texto da coluna Despesa → conta), preenchida sozinha ao salvar.
 */
import type { ContaDespesa, ExcelMapeamento, Statement } from '@/lib/types';

const CONTA_MAX = 7;

/** Nome pra comparar: sem acento, maiúsculo, só letras/números, espaços simples. */
export function normalizarNome(s: string): string {
  return (s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Código de conta escrito na célula ("4105", "4.105", "4105 - Energia"); senão null. */
export function codigoNoTexto(texto: string | null | undefined): string | null {
  const t = (texto ?? '').trim();
  const m = /^[\d.\-/ ]+$/.test(t) ? [t, t] : /^(\d[\d.]*)\s*[-–—:]\s*\S/.exec(t);
  const digitos = m ? m[1]!.replace(/\D/g, '') : '';
  return digitos.length >= 1 && digitos.length <= CONTA_MAX ? digitos : null;
}

/** Conta da despesa: a que a memória guarda pra esse texto, senão o código escrito na célula. */
export function contaDaDespesa(memoria: readonly ContaDespesa[], texto: string | null | undefined): string | null {
  const nome = normalizarNome(texto ?? '');
  if (!nome) return null;
  return memoria.find((c) => normalizarNome(c.nome) === nome)?.conta ?? codigoNoTexto(texto);
}

/** Importação Excel com as colunas Despesa e Fornecedor: D despesa, C fornecedor, sem banco. */
export function ehDespesaFornecedor(
  m: Pick<ExcelMapeamento, 'despesa' | 'fornecedor'> | Statement['excel_mapeamento'] | null | undefined,
): boolean {
  return m?.despesa != null && m?.fornecedor != null;
}
