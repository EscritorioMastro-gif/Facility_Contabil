/**
 * Chave da descrição: sem acento, maiúsculas, espaços simples. "Energia
 * Elétrica" e "ENERGIA  ELETRICA" são a mesma descrição — a tela agrupa por
 * ela e a memória da API guarda por ela (backend/src/personalizadas/memoria.ts).
 */
export function chaveDescricao(texto: string | null | undefined): string {
  return (texto ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}
