import type { ExtratoPainel, MesEmpresa, MotivoMarcacao, Situacao } from './api';

/** Rótulo curto, cor do selo e do quadradinho de cada situação (sempre com texto: nunca só a cor). */
export const SITUACOES: Record<Situacao, { rotulo: string; chip: string; ponto: string }> = {
  pendente: { rotulo: 'Pendente de classificação', chip: 'chip-red', ponto: 'bg-red-400' },
  marcado: { rotulo: 'Sem movimento / outro sistema', chip: 'chip-slate', ponto: 'bg-slate-400' },
  classificando: { rotulo: 'Faltam lançamentos a classificar', chip: 'chip-amber', ponto: 'bg-amber-400' },
  falta_gerar: { rotulo: 'Classificado 100% — falta gerar', chip: 'chip-sky', ponto: 'bg-sky-400' },
  refazer: { rotulo: 'Gerar o arquivo de novo', chip: 'chip-amber', ponto: 'bg-orange-500' },
  gerado: { rotulo: 'Gerado — falta ir para a pasta', chip: 'chip-brand', ponto: 'bg-brand-400' },
  na_pasta: { rotulo: 'Preenchido 100% — na pasta', chip: 'chip-green', ponto: 'bg-green-500' },
};

/** Ordem dos filtros: do que pede ação ao que está pronto (o mês marcado não pede nada). */
export const ORDEM_SITUACOES: Situacao[] = ['pendente', 'classificando', 'falta_gerar', 'refazer', 'gerado', 'na_pasta', 'marcado'];

/** Caixinha do Painel: por que o mês não tem extrato no Facility. */
export const MOTIVOS: Record<MotivoMarcacao, { rotulo: string; dica: string }> = {
  sem_movimento: { rotulo: 'Sem movimento', dica: 'A empresa não teve movimento no banco neste mês' },
  outro_sistema: { rotulo: 'Feito em outro sistema', dica: 'O mês foi feito fora do Facility (sistema antigo)' },
};

/**
 * Como o mês foi feito (filtro do Painel, pedido de 2026-12-15): pelo cliente
 * no Classificações, pelo escritório na Importação, com algum extrato, ou
 * marcado como sem movimento / feito em outro sistema.
 */
export type ComoFoiFeito = 'todos' | 'classificacao' | 'importacao' | 'com_extrato' | 'sem_movimento' | 'outro_sistema';

export const COMO_FOI_FEITO: Array<{ value: ComoFoiFeito; label: string }> = [
  { value: 'todos', label: 'Todos' },
  { value: 'classificacao', label: 'Classificações' },
  { value: 'importacao', label: 'Importação' },
  { value: 'com_extrato', label: 'Com extrato' },
  { value: 'sem_movimento', label: 'Sem movimento' },
  { value: 'outro_sistema', label: 'Outro sistema' },
];

export function foiFeito(m: MesEmpresa | undefined, como: ComoFoiFeito): boolean {
  if (como === 'todos') return true;
  if (!m) return false;
  if (como === 'com_extrato') return m.extratos.length > 0;
  if (como === 'classificacao' || como === 'importacao') return m.extratos.some((x) => x.origem_modulo === como);
  // marcado só vale sem extrato (com extrato, valem os extratos)
  return m.situacao === 'marcado' && m.marcacao?.motivo === como;
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

/** "nov/26" */
export const rotuloMes = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]}/${m.slice(2, 4)}`;
/** "Novembro/2026" */
export const nomeMes = (m: string) => `${MESES_LONGOS[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;

/** AAAA-MM deslocado `n` meses. */
export function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split('-').map(Number) as [number, number];
  const d = new Date(a, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** O mês anterior ao de hoje (o que o escritório fecha agora). */
export function mesDeFechamento(hoje = new Date()): string {
  return somarMeses(`${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`, -1);
}

/** Onde abrir o extrato: ainda com o cliente → Classificação; puxado → Importação. */
export const destinoDoExtrato = (e: Pick<ExtratoPainel, 'statement_id' | 'status'>) =>
  e.status === 'classificacao' ? `/classificacao/revisao/${e.statement_id}` : `/revisao/${e.statement_id}`;

/** "05/12 14:30" */
export const dataHora = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Sem acento e em minúsculas — pra busca. */
export const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
