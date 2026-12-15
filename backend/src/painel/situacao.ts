/**
 * Situação de cada empresa no mês (Painel do mês, pedido de 2026-12-11) e o
 * nome com que o arquivo do Domínio vai para a pasta da Conferência Contábil.
 * Funções puras — o banco só entrega os números de cada extrato
 * (painel_extratos / pasta_pendentes, migration 0041).
 */

/** Um extrato no painel (painel_extratos). */
export type ExtratoPainel = {
  statement_id: string;
  client_id: string;
  competencia: string; // AAAA-MM
  status: string;
  origem_modulo: string;
  banco_conta_contabil: string | null;
  arquivo_nome: string;
  period_start: string | null;
  period_end: string | null;
  ativos: number;
  sem_classificacao: number;
  sem_conta: number;
  classificacao_alterada_em: string | null;
  sistema_alterou_em: string | null;
  gerado_em: string | null;
  arquivo: string | null;
  na_pasta_em: string | null;
  na_pasta_pc: string | null;
  na_pasta_nome: string | null;
  /** por que o sistema não gerou sozinho (migration 0042) */
  auto_motivo?: string | null;
  /** o último arquivo foi gerado sozinho, sem clique (migration 0042) */
  automatico?: boolean | null;
};

/**
 * pendente      = nenhum extrato no mês ("Pendente de classificação")
 * marcado       = nenhum extrato e o escritório marcou o mês: sem movimento ou feito em outro sistema (0044)
 * classificando = faltam lançamentos a classificar (ou o extrato ainda está sendo lido)
 * falta_gerar   = classificado 100% / na Importação, falta gerar o arquivo
 * refazer       = mudou depois de gerado (cliente trocou classificação aprovada ou o sistema marcou)
 * gerado        = arquivo gerado, falta um PC levar para a pasta
 * na_pasta      = arquivo gerado e na pasta "Extratos do Facility"
 */
export type Situacao = 'pendente' | 'marcado' | 'classificando' | 'falta_gerar' | 'refazer' | 'gerado' | 'na_pasta';

/** Por que o mês não tem extrato no Facility (caixinha do Painel, migration 0044 — pedido de 2026-12-15). */
export type MotivoMarcacao = 'sem_movimento' | 'outro_sistema';
export const MOTIVOS_MARCACAO: Record<MotivoMarcacao, string> = {
  sem_movimento: 'Sem movimento',
  outro_sistema: 'Feito em outro sistema',
};
export type Marcacao = { motivo: MotivoMarcacao; observacao: string | null; marcado_em: string };

/** Do mais atrasado para o pronto: a empresa fica na situação do extrato mais atrasado. */
const ORDEM: Situacao[] = ['classificando', 'falta_gerar', 'refazer', 'gerado', 'na_pasta'];

export type Etapa = { situacao: Situacao; texto: string; faltam: number };

/** Começo do auto_motivo quando o sistema puxou mas o arquivo não saiu (gerarSozinho.ts). */
export const FALHOU_SOZINHO = 'Não gerou sozinho:';
/** Começo do auto_motivo quando o sistema puxou sozinho para a Importação porque falta a conta de alguma classificação. */
export const PUXADO_SOZINHO = 'Puxado sozinho:';

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const depois = (a: string | null, b: string | null) => !!a && !!b && Date.parse(a) > Date.parse(b);

export function etapaDoExtrato(e: ExtratoPainel): Etapa {
  if (e.status === 'parsing') return { situacao: 'classificando', texto: 'Lendo o extrato', faltam: 0 };
  if (e.status === 'classificacao') {
    return e.sem_classificacao > 0
      ? {
          situacao: 'classificando',
          texto: `Faltam ${plural(e.sem_classificacao, 'lançamento', 'lançamentos')} a classificar`,
          faltam: e.sem_classificacao,
        }
      : {
          situacao: 'falta_gerar',
          texto: e.auto_motivo
            ? `Classificado 100% — não gerou sozinho: ${e.auto_motivo}`
            : 'Classificado 100% — falta gerar o arquivo',
          faltam: 0,
        };
  }
  if (e.status === 'revisao') {
    // motivo da Classificação (ex.: classificação sem conta) já não vale aqui; só a falha ao gerar sozinho
    // e o "puxado sozinho" (diz de quais classificações falta a conta, enquanto faltar)
    const falhou = e.auto_motivo?.startsWith(FALHOU_SOZINHO) ? e.auto_motivo : null;
    const puxado = e.auto_motivo?.startsWith(PUXADO_SOZINHO) ? e.auto_motivo.slice(PUXADO_SOZINHO.length).trim() : null;
    return {
      situacao: 'falta_gerar',
      texto: falhou
        ? `Na Importação — ${falhou}`
        : e.sem_conta > 0
          ? puxado
            ? `Na Importação (o sistema puxou sozinho) — ${puxado}`
            : `Na Importação — ${plural(e.sem_conta, 'lançamento', 'lançamentos')} sem conta`
          : 'Na Importação — pronto para gerar',
      faltam: 0,
    };
  }
  // gerado
  if (e.sistema_alterou_em || depois(e.classificacao_alterada_em, e.gerado_em)) {
    return { situacao: 'refazer', texto: 'Mudou depois de gerado — gere o arquivo de novo', faltam: 0 };
  }
  const sozinho = e.automatico ? ' sozinho' : '';
  if (!e.na_pasta_em) return { situacao: 'gerado', texto: `Arquivo gerado${sozinho} — falta ir para a pasta`, faltam: 0 };
  return { situacao: 'na_pasta', texto: e.automatico ? 'Arquivo gerado sozinho e na pasta' : 'Arquivo na pasta', faltam: 0 };
}

export type MesEmpresa = Etapa & { extratos: Array<ExtratoPainel & { etapa: Etapa }>; marcacao: Marcacao | null };

/**
 * A situação do mês: a do extrato mais atrasado. Sem extrato, o mês marcado
 * (sem movimento / outro sistema) sai de "Pendente de classificação"; com
 * extrato, a marcação fica só como anotação e valem os extratos.
 */
export function situacaoDoMes(extratos: ExtratoPainel[], marcacao: Marcacao | null = null): MesEmpresa {
  if (!extratos.length) {
    if (marcacao) {
      const obs = marcacao.observacao?.trim();
      return {
        situacao: 'marcado',
        texto: `${MOTIVOS_MARCACAO[marcacao.motivo]}${obs ? ` — ${obs}` : ''}`,
        faltam: 0,
        extratos: [],
        marcacao,
      };
    }
    return { situacao: 'pendente', texto: 'Pendente de classificação — nenhum extrato no mês', faltam: 0, extratos: [], marcacao: null };
  }
  const lista = extratos.map((e) => ({ ...e, etapa: etapaDoExtrato(e) }));
  const situacao = ORDEM.find((s) => lista.some((x) => x.etapa.situacao === s))!;
  const faltam = lista.reduce((n, x) => n + x.etapa.faltam, 0);
  const texto: Record<Situacao, string> = {
    pendente: '',
    marcado: '',
    classificando: faltam
      ? `Faltam ${plural(faltam, 'lançamento', 'lançamentos')} a classificar`
      : 'Lendo o extrato',
    falta_gerar: 'Classificado 100% — falta gerar o arquivo',
    refazer: 'Mudou depois de gerado — gere o arquivo de novo',
    gerado: 'Arquivo gerado — falta ir para a pasta',
    na_pasta: 'Preenchido 100% — arquivo na pasta',
  };
  return { situacao, texto: texto[situacao], faltam, extratos: lista, marcacao };
}

/** Meses AAAA-MM de `de` até `ate`, inclusive. */
export function mesesEntre(de: string, ate: string): string[] {
  const out: string[] = [];
  let [a, m] = de.split('-').map(Number) as [number, number];
  const [aFim, mFim] = ate.split('-').map(Number) as [number, number];
  while (a < aFim || (a === aFim && m <= mFim)) {
    out.push(`${a}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      a += 1;
    }
  }
  return out;
}

// --------------------------------------------------------------------------- #
// Nome na pasta "Extratos do Facility"
// --------------------------------------------------------------------------- #

/** Um arquivo que falta ir para a pasta (pasta_pendentes). */
export type PendentePasta = {
  export_id: string;
  statement_id: string;
  client_id: string;
  razao_social: string;
  dominio_code: string;
  competencia: string;
  banco_conta_contabil: string | null;
  period_start: string | null;
  period_end: string | null;
  filename: string;
  storage_path: string;
  sha256: string | null;
  gerado_em: string;
  extratos_no_mes: number;
  mesma_conta_no_mes: number;
};

/** Caractere que o Windows não aceita em nome de arquivo. */
const PROIBIDO = /[\\/:*?"<>|\u0000-\u001f]/g;
const limpar = (s: string) => s.replace(PROIBIDO, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
const dia = (d: string | null) => (d ? d.slice(8, 10) : '');

/**
 * Como o escritório já nomeava à mão: "(105) Dominio 11-2026 GG.txt" — código
 * no Domínio, mês do extrato e a 1ª palavra da razão social. Empresa com mais
 * de um extrato no mês ganha a conta do banco no nome; dois extratos da mesma
 * conta no mês ganham os dias do período.
 */
export function nomeNaPasta(p: PendentePasta): string {
  const [ano, mes] = p.competencia.split('-');
  const apelido = limpar(p.razao_social.split(/\s+/)[0] ?? '');
  let nome = `(${p.dominio_code}) Dominio ${mes}-${ano}${apelido ? ` ${apelido}` : ''}`;
  if (p.extratos_no_mes > 1) nome += ` - conta ${limpar(p.banco_conta_contabil ?? '') || 'sem conta'}`;
  if (p.mesma_conta_no_mes > 1 && p.period_start && p.period_end) {
    nome += ` - ${dia(p.period_start)} a ${dia(p.period_end)}`;
  }
  return `${nome}.txt`;
}
