export type Client = {
  id: string;
  razao_social: string;
  cnpj: string;
  dominio_code: string;
  banco_conta_contabil: string | null;
  hist_code_entrada: string;
  hist_code_saida: string;
  conta_width: number;
  saldo_inicial: string;
  /** fim do período do extrato cujo arquivo do Domínio definiu o saldo (null = digitado no cadastro) */
  saldo_inicial_ate?: string | null;
  /** quando esse arquivo foi gerado */
  saldo_inicial_em?: string | null;
  ativo: boolean;
  observacoes: string | null;
  created_at: string;
  updated_at: string;
};

export type ClientInput = {
  razao_social: string;
  cnpj: string;
  dominio_code: string;
  banco_conta_contabil?: string | null;
  hist_code_entrada?: string;
  hist_code_saida?: string;
  conta_width?: number;
  saldo_inicial?: string | number;
  ativo?: boolean;
  observacoes?: string | null;
};

export type Direction = 'entrada' | 'saida';
export type StatementStatus = 'parsing' | 'classificacao' | 'revisao' | 'gerado' | 'erro';
export type ComplementoModo = 'extrato' | 'complemento' | 'ambos' | 'extrato_classificacao' | 'tudo';
export type OrigemModulo = 'importacao' | 'classificacao';

/** Nova importação Excel: função de cada coluna da planilha (índice 0 = coluna A). */
export type ExcelMapeamento = {
  aba: number;
  data: number;
  valor: number;
  historico: number[];
  /** linhas da planilha (1 = primeira) tiradas da importação */
  excluir: number[];
  /** coluna com a classificação de cada lançamento (opcional) — vira a classificação na Revisão */
  classificacao?: number | null;
  /** coluna com o banco de cada lançamento (opcional) — o lançamento guarda o banco dele.
   *  null = o operador não quis; ausente = importação de antes dessa coluna existir */
  banco?: number | null;
  /** no extrato gravado: os bancos da planilha que entraram nele */
  bancos?: string[];
};

/** Conta contábil de um banco da empresa, guardada na última importação com a coluna Banco. */
export type BancoDaMemoria = { chave: string; nome: string; conta_contabil: string };

/** Célula da planilha: o texto, e já lida como data (ISO) e como valor (centavos com sinal) quando der. */
export type PlanilhaCelula = { t: string; d?: string; v?: number };

/** Linha preenchida da planilha; `n` = número da linha no Excel, `c[i]` = coluna i (null = vazia). */
export type PlanilhaLinha = { n: number; c: Array<PlanilhaCelula | null> };

/** Uma aba da planilha como grade, pra escolher as colunas. */
export type Planilha = {
  formato: 'xls' | 'xlsx';
  abas: Array<{ nome: string; oculta?: boolean }>;
  aba: number;
  colunas: number;
  linhas: PlanilhaLinha[];
  total_linhas: number;
  truncado: boolean;
  /** colunas achadas pelo cabeçalho (Data/Valor/Histórico/Classificação/Banco) */
  sugestao?: { data?: number; valor?: number; historico?: number[]; classificacao?: number; banco?: number };
};

export type StatementTotais = {
  qtd: number;
  entradas: { n: number; valor_cents: number };
  saidas: { n: number; valor_cents: number };
};

export type Statement = {
  id: string;
  client_id: string;
  arquivo_nome: string;
  storage_path: string | null;
  formato: 'pdf' | 'ofx' | 'csv' | 'xls' | 'xlsx';
  banco_id: string | null;
  conta_ofx: string | null;
  period_start: string | null;
  period_end: string | null;
  banco_conta_contabil: string | null;
  hist_code_entrada: string;
  hist_code_saida: string;
  lote_numero: number;
  saldo_inicial: string | null;
  saldo_final: string | null;
  complemento_modo: ComplementoModo;
  status: StatementStatus;
  origem_modulo: OrigemModulo;
  /** planilha com a coluna Banco: a conta contábil de cada um (nome '' = linhas sem banco) — migration 0047 */
  bancos?: { nome: string; conta: string }[] | null;
  /** preenchido só nas importações de planilha Excel com colunas escolhidas na mão */
  excel_mapeamento: ExcelMapeamento | null;
  erro_msg: string | null;
  totais: StatementTotais | Record<string, never>;
  created_at: string;
  updated_at: string;
  /** última aprovação das classificações pelo cliente (portal) — migration 0026 */
  aprovado_em?: string | null;
  aprovado_por_email?: string | null;
  aprovado_qtd?: number | null;
  /** lançamentos ainda sem classificação na última aprovação (> 0 = parcial) — migration 0028 */
  aprovado_pendentes?: number | null;
  /** última mudança num lançamento já aprovado; depois da aprovação = aprovação não vale mais */
  classificacao_alterada_em?: string | null;
  /** o sistema marcou transferência entre contas depois de o extrato ser puxado/gerado (migration 0040) */
  sistema_alterou_em?: string | null;
  client?: Pick<Client, 'id' | 'razao_social' | 'cnpj' | 'dominio_code'> & { conta_width?: number };
};

export type Transaction = {
  id: string;
  ordem: number;
  data: string;
  descricao_raw: string;
  valor: string; // numeric vem como string do PostgREST
  direction: Direction;
  conta_contabil: string | null;
  hist_code: string | null;
  hist_complemento: string | null;
  cod_complemento_hist: string;
  ignorado: boolean;
  regra_id: string | null;
  /** quem pôs a conta: 'manual' = o escritório; 'historico' / 'padrao' = o sistema (mês anterior / outras empresas) */
  origem_preenchimento: 'vazio' | 'manual' | 'regra' | 'memoria' | 'conferir' | 'historico' | 'padrao' | 'transferencia';
  /** por que o sistema pôs essa conta (ex.: "Conta 362 do último mês gerado (10/2026)") — migration 0043 */
  origem_detalhe?: string | null;
  /** banco do lançamento, na planilha com a coluna Banco */
  banco?: string | null;
  classificacao_id: string | null;
  /** classificação posta pela memória: 'memoria' = sempre foi essa; 'conferir' = sugestão (já teve outras) */
  classificacao_origem?: 'memoria' | 'conferir' | null;
  /** classificação que o cliente aprovou (null = ainda não aprovado) — migration 0028 */
  aprovado_classificacao_id?: string | null;
  /** classificado pelo sistema (o cliente não troca) — migration 0040 */
  regra_sistema?: RegraSistema | null;
  /** transferência entre contas: o lançamento do outro lado (extrato de outra conta da empresa) */
  transferencia_par_id?: string | null;
  /** classificação que o lançamento tinha antes de o sistema marcar */
  sistema_antes_id?: string | null;
  /** o sistema trocou uma classificação que o cliente já tinha aprovado */
  sistema_alterou_em?: string | null;
};

export type RegraSistema = 'aplicacao' | 'resgate' | 'rendimento' | 'transferencia';

export type Classificacao = {
  id: string;
  client_id: string;
  direction: Direction;
  nome: string;
  ativo: boolean;
  /** item da lista geral de onde veio (null = avulsa, criada pelo escritório) */
  geral_id?: string | null;
  created_at: string;
  updated_at: string;
};

/** Item da lista geral de classificações do escritório. */
export type ClassificacaoGeral = {
  id: string;
  direction: Direction;
  nome: string;
  created_at: string;
};

export type MatchType = 'contains' | 'starts_with' | 'regex' | 'exact';

export type MappingRule = {
  id: string;
  client_id: string;
  direction: Direction;
  match_type: MatchType;
  pattern: string;
  conta_contabil: string | null;
  hist_code: string | null;
  hist_complemento_template: string | null;
  prioridade: number;
  hits: number;
  last_used_at: string | null;
  ativo: boolean;
  auto: boolean;
  created_at: string;
  updated_at: string;
};

