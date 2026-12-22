/**
 * Transferência entre dois bancos da MESMA planilha (coluna Banco, migration
 * 0047): aparece duas vezes, como saída de um e entrada no outro. No arquivo do
 * Domínio é um lançamento só — débito no banco que recebeu, crédito no que
 * pagou — e sai pela entrada, como nas transferências entre extratos (0040).
 *
 * O que decide é a conta: a saída aponta para a conta do outro banco e a entrada
 * aponta de volta, com o mesmo valor e datas próximas. Cópia na tela:
 * frontend/src/features/revisao/entreBancos.ts (mudar aqui exige mudar lá).
 */
export type LinhaDeBanco = {
  id: string;
  data: string; // AAAA-MM-DD
  cents: number;
  direction: string;
  /** conta contábil do banco do lançamento */
  contaBanco: string;
  /** contrapartida */
  conta: string;
};

/** Sexta → segunda: quantos dias as duas pontas podem estar separadas. */
const DIAS = 3;

const dias = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000;

/** "Transferência de Saída", "TRANSF. ENTRE CONTAS"… — cada uma pode ir para uma conta diferente. */
export const ehNomeDeTransferencia = (nome: string | null | undefined) =>
  /^transf/i.test((nome ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim());

const opostas = (s: LinhaDeBanco, e: LinhaDeBanco) =>
  s.direction === 'saida' &&
  e.direction === 'entrada' &&
  !!s.contaBanco &&
  !!e.contaBanco &&
  s.contaBanco !== e.contaBanco &&
  s.cents === e.cents &&
  dias(s.data, e.data) <= DIAS;

/** As transferências já com as contas trocadas: id da saída → id da entrada (cada lançamento entra num par só). */
export function paresEntreBancos(linhas: LinhaDeBanco[]): Map<string, string> {
  const pares = new Map<string, string>();
  const usadas = new Set<string>();
  const entradas = linhas.filter((l) => l.direction === 'entrada');
  for (const s of linhas) {
    const e = entradas
      .filter((x) => !usadas.has(x.id) && opostas(s, x) && s.conta === x.contaBanco && x.conta === s.contaBanco)
      .sort((a, b) => dias(s.data, a.data) - dias(s.data, b.data))[0];
    if (!e) continue;
    usadas.add(e.id);
    pares.set(s.id, e.id);
  }
  return pares;
}

/** As duas pontas que só podem ser uma da outra, sem olhar a conta. Havendo dúvida (dois possíveis), nenhuma. */
export function paresCertos(linhas: LinhaDeBanco[]): Map<string, string> {
  const pares = new Map<string, string>();
  for (const s of linhas) {
    const es = linhas.filter((e) => opostas(s, e));
    if (es.length !== 1) continue;
    if (linhas.filter((x) => opostas(x, es[0]!)).length === 1) pares.set(s.id, es[0]!.id);
  }
  return pares;
}
