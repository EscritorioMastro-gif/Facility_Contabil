/**
 * Planilha despesa × fornecedor — migration 0036.
 *
 * Empresa cuja planilha de controle é de despesas a pagar: cada linha é DÉBITO
 * numa conta de despesa e CRÉDITO no fornecedor. As duas contas são digitadas
 * na Revisão, linha a linha (não há cadastro prévio). O que foi digitado vira
 * memória: `clients.contas_despesa` guarda `nome da despesa na planilha →
 * conta` e a próxima planilha já vem com a despesa preenchida. (A conta do
 * fornecedor usa a memória de sempre, `mapping_rules`, pelo nome dele.)
 *
 * A mesma regra roda na tela (frontend/src/features/clients/contasDespesa.ts),
 * pra prévia da planilha bater com o que é gravado.
 */

/** Conta reduzida no arquivo do Domínio: até 7 dígitos (dominio/exporter.ts). */
const CONTA_MAX = 7;
/** Teto da memória de despesas de uma empresa (nomes diferentes na planilha). */
const MEMORIA_MAX = 2000;

/** Uma despesa já classificada: o texto da coluna Despesa e a conta debitada. */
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

/**
 * Conta da despesa da linha: a que a memória guarda pra esse texto (o que o
 * operador digitou da última vez vale mais), senão o código escrito na célula.
 */
export function contaDaDespesa(memoria: readonly ContaDespesa[], texto: string | null | undefined): string | null {
  const nome = normalizarNome(texto ?? '');
  if (!nome) return null;
  return memoria.find((c) => normalizarNome(c.nome) === nome)?.conta ?? codigoNoTexto(texto);
}

/** Lista gravada no banco (jsonb) → só os itens bem formados. */
export function lerContasDespesa(v: unknown): ContaDespesa[] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((c) => {
    if (!c || typeof c !== 'object') return [];
    const { conta, nome } = c as { conta?: unknown; nome?: unknown };
    return typeof conta === 'string' && conta && typeof nome === 'string' && nome ? [{ conta, nome }] : [];
  });
}

/**
 * Junta na memória o que foi classificado na Revisão: cada texto da coluna
 * Despesa fica com a última conta digitada pra ele. Texto que já é o próprio
 * código da conta não precisa de memória. `mudou` = tem o que gravar.
 */
export function aprenderContasDespesa(
  memoria: readonly ContaDespesa[],
  linhas: ReadonlyArray<{ planilha_despesa?: string | null; conta_despesa?: string | null }>,
): { memoria: ContaDespesa[]; mudou: boolean } {
  const porNome = new Map(memoria.map((c) => [normalizarNome(c.nome), c] as const));
  let mudou = false;
  for (const l of linhas) {
    const texto = (l.planilha_despesa ?? '').trim();
    const conta = (l.conta_despesa ?? '').replace(/\D/g, '');
    const nome = normalizarNome(texto);
    if (!nome || !conta || conta.length > CONTA_MAX) continue;
    const atual = porNome.get(nome);
    if (atual ? atual.conta === conta : codigoNoTexto(texto) === conta) continue;
    // Map guarda a ordem de entrada: mexer num nome antigo mantém o lugar dele
    porNome.set(nome, { conta, nome: atual?.nome ?? texto.slice(0, 120) });
    mudou = true;
  }
  const lista = [...porNome.values()];
  // empresa com nomes demais: ficam os mais novos
  return { memoria: lista.slice(Math.max(0, lista.length - MEMORIA_MAX)), mudou };
}
