/**
 * Transferência entre dois bancos da mesma planilha (coluna Banco): aparece como
 * saída de um e entrada no outro, e no arquivo do Domínio sai uma vez só, pela
 * entrada. As regras do par são cópia de backend/src/statements/entreBancos.ts
 * (mudar aqui exige mudar lá).
 */
export type LinhaDeBanco = {
  id: string;
  data: string;
  cents: number;
  direction: string;
  contaBanco: string;
  conta: string;
  /** classificação ou histórico de transferência */
  transferencia: boolean;
  semClassificacao: boolean;
};

const DIAS = 3;
const dias = (a: string, b: string) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000;

export const ehNomeDeTransferencia = (nome: string | null | undefined) =>
  /^transf/i.test((nome ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim());

const opostas = (s: LinhaDeBanco, e: LinhaDeBanco) =>
  !!s.contaBanco && !!e.contaBanco && s.contaBanco !== e.contaBanco && s.cents === e.cents && dias(s.data, e.data) <= DIAS;

function casar(linhas: LinhaDeBanco[], serve: (s: LinhaDeBanco, e: LinhaDeBanco) => boolean): Map<string, string> {
  const pares = new Map<string, string>();
  const usadas = new Set<string>();
  const entradas = linhas.filter((l) => l.direction === 'entrada');
  for (const s of linhas) {
    if (s.direction !== 'saida') continue;
    const e = entradas
      .filter((x) => !usadas.has(x.id) && opostas(s, x) && serve(s, x))
      .sort((a, b) => dias(s.data, a.data) - dias(s.data, b.data))[0];
    if (!e) continue;
    usadas.add(e.id);
    pares.set(s.id, e.id);
  }
  return pares;
}

/** As que já estão com a conta uma da outra: a saída não entra no arquivo (saída → entrada). */
export const paresEntreBancos = (linhas: LinhaDeBanco[]) =>
  casar(linhas, (s, e) => s.conta === e.contaBanco && e.conta === s.contaBanco);

/** Parecem ser a mesma transferência, mas as contas não dizem isso: entrariam as duas no arquivo. */
export function possiveisPares(linhas: LinhaDeBanco[], jaPares: Map<string, string>) {
  const fora = new Set([...jaPares.keys(), ...jaPares.values()]);
  return casar(
    linhas.filter((l) => !fora.has(l.id)),
    (s, e) => (s.transferencia || e.transferencia) && (s.transferencia || s.semClassificacao) && (e.transferencia || e.semClassificacao),
  );
}
