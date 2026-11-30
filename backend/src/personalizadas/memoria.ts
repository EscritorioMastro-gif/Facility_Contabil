/**
 * Importações Personalizadas — memória de contas (migration 0038).
 *
 * A planilha traz a DESCRIÇÃO de cada lado do lançamento (coluna "Conta
 * Débito" e coluna "Conta Crédito"); quem digita a conta contábil é o
 * operador, na Revisão. Salvar guarda `descrição → conta`, por cliente e por
 * lado, e a próxima planilha do cliente já vem preenchida.
 *
 * Uma conta por descrição (vale a última usada). Se na mesma planilha a mesma
 * descrição saiu com contas diferentes, a memória guarda a mais usada e marca
 * `conferir` — o lançamento seguinte vem preenchido, mas sinalizado.
 */

export type Lado = 'debito' | 'credito';
export const LADOS: readonly Lado[] = ['debito', 'credito'];

export type Memoria = { lado: Lado; descricao: string; conta: string; conferir: boolean };
export type Origem = 'vazio' | 'manual' | 'memoria' | 'conferir';

/**
 * Chave da descrição: sem acento, maiúsculas, espaços simples. "Energia
 * Elétrica" e "ENERGIA  ELETRICA" são a mesma descrição. A tela usa a mesma
 * regra pra agrupar (frontend/src/features/personalizadas/descricao.ts).
 */
export function chaveDescricao(texto: string | null | undefined): string {
  return (texto ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Procura a conta de uma descrição na memória do cliente. */
export function leitorDaMemoria(memorias: readonly Memoria[]) {
  const indice = new Map(memorias.map((m) => [`${m.lado}|${m.descricao}`, m] as const));
  return (lado: Lado, texto: string | null | undefined): { conta: string; origem: Origem } | null => {
    const chave = chaveDescricao(texto);
    const m = chave ? indice.get(`${lado}|${chave}`) : undefined;
    return m ? { conta: m.conta, origem: m.conferir ? 'conferir' : 'memoria' } : null;
  };
}

type Classificado = {
  ignorado?: boolean | null;
  descricao_debito?: string | null;
  descricao_credito?: string | null;
  conta_debito?: string | null;
  conta_credito?: string | null;
};

/**
 * O que a Revisão ensina: uma linha por lançamento ativo e por lado que tenha
 * descrição e conta. Quem decide a conta de cada descrição (e o `conferir`) é
 * o banco (`personalizada_aprender`), pela contagem destas linhas.
 */
export function linhasPraAprender(lancamentos: readonly Classificado[]) {
  const linhas: Array<{ lado: Lado; descricao: string; rotulo: string; conta: string }> = [];
  for (const l of lancamentos) {
    if (l.ignorado) continue;
    for (const lado of LADOS) {
      const texto = (lado === 'debito' ? l.descricao_debito : l.descricao_credito) ?? '';
      const conta = ((lado === 'debito' ? l.conta_debito : l.conta_credito) ?? '').replace(/\D/g, '');
      const descricao = chaveDescricao(texto);
      if (descricao && conta) linhas.push({ lado, descricao, rotulo: texto.trim().slice(0, 200), conta });
    }
  }
  return linhas;
}
