/**
 * API de mentira para as capturas do manual: mesmos formatos de resposta do
 * portal do cliente (backend/src/portal), com dados fictícios. Nada sai da
 * máquina — o navegador é interceptado antes de ir pra rede.
 */

export const EMAIL = 'financeiro@empresaexemplo.com.br';
export const EMPRESA = {
  id: '7b1e0f6a-2c1d-4e55-9a10-000000000001',
  razao_social: 'EMPRESA EXEMPLO LTDA',
  cnpj: '12345678000190',
};
export const AGORA = '2026-11-24T10:15:00-03:00';

const uid = (prefixo, n) => `${prefixo}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const GERAIS_SAIDA = [
  'ÁGUA E ESGOTO',
  'ALUGUEL',
  'COMBUSTÍVEL',
  'DISTRIBUIÇÃO DE LUCROS',
  'ENERGIA ELÉTRICA',
  'FOLHA DE PAGAMENTO',
  'FORNECEDORES',
  'IMPOSTOS E TAXAS',
  'MANUTENÇÃO E REPAROS',
  'MATERIAL DE ESCRITÓRIO',
  'PRÓ-LABORE',
  'TARIFAS BANCÁRIAS',
  'TELEFONE E INTERNET',
];
export const GERAIS_ENTRADA = [
  'APORTE DE SÓCIOS',
  'EMPRÉSTIMOS',
  'OUTRAS RECEITAS',
  'RECEBIMENTO DE CLIENTES',
  'RENDIMENTO DE APLICAÇÃO',
  'VENDAS NO CARTÃO',
];

export const LISTA_SAIDAS = [
  'ÁGUA E ESGOTO',
  'ALUGUEL',
  'COMBUSTÍVEL',
  'ENERGIA ELÉTRICA',
  'FOLHA DE PAGAMENTO',
  'FORNECEDORES',
  'IMPOSTOS E TAXAS',
  'PRÓ-LABORE',
  'TARIFAS BANCÁRIAS',
  'TELEFONE E INTERNET',
];
export const LISTA_ENTRADAS = ['RECEBIMENTO DE CLIENTES', 'RENDIMENTO DE APLICAÇÃO', 'VENDAS NO CARTÃO'];

/** Extrato de outubro/2026: [dia, descrição, valor, tipo, classificação já posta, origem] */
const OUTUBRO = [
  ['01', 'PIX RECEBIDO - MERCADO BOA COMPRA LTDA', 3350.0, 'entrada', 'RECEBIMENTO DE CLIENTES', 'memoria'],
  ['01', 'TARIFA PACOTE DE SERVICOS', 89.9, 'saida', 'TARIFAS BANCÁRIAS', 'memoria'],
  ['02', 'PAGTO BOLETO - IMOBILIARIA CENTRAL', 3200.0, 'saida', 'ALUGUEL', 'memoria'],
  ['02', 'PIX RECEBIDO - CONSTRUTORA ALFA LTDA', 9800.0, 'entrada', 'RECEBIMENTO DE CLIENTES', 'memoria'],
  ['05', 'PIX ENVIADO - DISTRIBUIDORA BETA LTDA', 1870.45, 'saida', null, null],
  ['05', 'FOLHA DE PAGAMENTO - LOTE 0931', 12450.0, 'saida', 'FOLHA DE PAGAMENTO', 'memoria'],
  ['06', 'CREDITO VENDAS CARTAO - MAQUININHA', 1932.18, 'entrada', 'VENDAS NO CARTÃO', 'memoria'],
  ['07', 'DEB AUT CONTA DE ENERGIA ELETRICA', 742.36, 'saida', null, null],
  ['08', 'PIX ENVIADO - DISTRIBUIDORA BETA LTDA', 2140.0, 'saida', null, null],
  ['09', 'PIX RECEBIDO - MERCADO BOA COMPRA LTDA', 1990.0, 'entrada', 'RECEBIMENTO DE CLIENTES', 'memoria'],
  ['10', 'DEB AUT CONTA DE AGUA E ESGOTO', 186.52, 'saida', null, null],
  ['13', 'CREDITO VENDAS CARTAO - MAQUININHA', 2415.6, 'entrada', 'VENDAS NO CARTÃO', 'memoria'],
  ['13', 'TED ENVIADA - JOSE EXEMPLO DA SILVA', 6000.0, 'saida', 'PRÓ-LABORE', 'conferir'],
  ['14', 'DEB AUT TELEFONE E INTERNET', 299.9, 'saida', null, null],
  ['15', 'PAGTO DARF - SIMPLES NACIONAL', 3918.27, 'saida', 'IMPOSTOS E TAXAS', 'memoria'],
  ['16', 'PIX RECEBIDO - CONSTRUTORA ALFA LTDA', 9250.0, 'entrada', 'RECEBIMENTO DE CLIENTES', 'memoria'],
  ['19', 'PIX ENVIADO - DISTRIBUIDORA BETA LTDA', 1325.8, 'saida', null, null],
  ['20', 'CREDITO VENDAS CARTAO - MAQUININHA', 2088.4, 'entrada', 'VENDAS NO CARTÃO', 'memoria'],
  ['20', 'TARIFA PIX', 12.0, 'saida', 'TARIFAS BANCÁRIAS', 'memoria'],
  ['21', 'PIX ENVIADO - AUTO POSTO EXEMPLO', 380.0, 'saida', null, null],
  ['22', 'PIX RECEBIDO - PADARIA SOL NASCENTE', 860.0, 'entrada', null, null],
  ['23', 'PAGTO BOLETO - FORNECEDOR GAMA S/A', 4610.0, 'saida', null, null],
  ['26', 'PIX RECEBIDO - MERCADO BOA COMPRA LTDA', 2780.0, 'entrada', 'RECEBIMENTO DE CLIENTES', 'memoria'],
  ['27', 'CREDITO VENDAS CARTAO - MAQUININHA', 1764.95, 'entrada', 'VENDAS NO CARTÃO', 'memoria'],
  ['28', 'RENDIMENTO APLICACAO AUTOMATICA', 43.17, 'entrada', 'RENDIMENTO DE APLICAÇÃO', 'conferir'],
  ['29', 'PIX ENVIADO - DISTRIBUIDORA BETA LTDA', 1980.0, 'saida', null, null],
  ['30', 'TARIFA PIX', 12.0, 'saida', 'TARIFAS BANCÁRIAS', 'memoria'],
  ['30', 'PIX RECEBIDO - CONSTRUTORA ALFA LTDA', 7600.0, 'entrada', 'RECEBIMENTO DE CLIENTES', 'memoria'],
];

/** Extrato curto só para mostrar o aviso das retiradas acima de R$ 50 mil. */
const RETIRADAS = [
  ['05', 'TED ENVIADA - JOSE EXEMPLO DA SILVA', 18000.0, 'saida', 'PRÓ-LABORE', null],
  ['10', 'PIX ENVIADO - DISTRIBUIDORA BETA LTDA', 2140.0, 'saida', 'FORNECEDORES', null],
  ['15', 'TED ENVIADA - JOSE EXEMPLO DA SILVA', 36000.0, 'saida', 'DISTRIBUIÇÃO DE LUCROS', null],
  ['20', 'PIX RECEBIDO - CONSTRUTORA ALFA LTDA', 61500.0, 'entrada', 'RECEBIMENTO DE CLIENTES', null],
];

const centavos = (v) => Math.round(v * 100);

function totaisDe(txns) {
  const lado = (d) => {
    const l = txns.filter((t) => t.direction === d && !t.ignorado);
    return { n: l.length, valor_cents: l.reduce((a, t) => a + centavos(Number(t.valor)), 0) };
  };
  return { qtd: txns.filter((t) => !t.ignorado).length, entradas: lado('entrada'), saidas: lado('saida') };
}

export function criarBanco({ listaSaidas = LISTA_SAIDAS, listaEntradas = LISTA_ENTRADAS, historico = true } = {}) {
  const db = {
    gerais: [
      ...GERAIS_SAIDA.map((nome, i) => ({ id: uid('a', i + 1), direction: 'saida', nome, created_at: '2026-08-01T12:00:00Z' })),
      ...GERAIS_ENTRADA.map((nome, i) => ({ id: uid('b', i + 1), direction: 'entrada', nome, created_at: '2026-08-01T12:00:00Z' })),
    ],
    classificacoes: [],
    statements: new Map(),
    transactions: new Map(),
    aprovacoes: new Map(),
    /** resposta forçada do próximo POST /api/statements/classificar ({status, body}) */
    proximoEnvio: null,
    seq: 100,
  };

  const incluir = (direction, nome) => {
    const geral = db.gerais.find((g) => g.direction === direction && g.nome === nome);
    const c = {
      id: uid('c', ++db.seq),
      client_id: EMPRESA.id,
      direction,
      nome,
      ativo: true,
      geral_id: geral?.id ?? null,
      created_at: '2026-08-02T12:00:00Z',
      updated_at: '2026-08-02T12:00:00Z',
    };
    db.classificacoes.push(c);
    return c;
  };
  listaSaidas.forEach((n) => incluir('saida', n));
  listaEntradas.forEach((n) => incluir('entrada', n));
  db.incluir = incluir;

  const classifId = (direction, nome) => {
    if (!nome) return null;
    const c = db.classificacoes.find((x) => x.direction === direction && x.nome === nome) ?? incluir(direction, nome);
    return c.id;
  };

  /** Monta um extrato (formato do portal) a partir das linhas. */
  db.criarExtrato = ({ id, arquivo, formato = 'pdf', mes, ate = null, linhas, status = 'classificacao', criado, aprovacao = null }) => {
    const txns = linhas.map(([dia, descricao, valor, direction, classif, origem], i) => {
      const cid = classifId(direction, classif);
      return {
        id: `${id.slice(0, 24)}${String(i + 1).padStart(12, '0')}`,
        ordem: i + 1,
        data: `${mes}-${dia}`,
        descricao_raw: descricao,
        valor: valor.toFixed(2),
        direction,
        ignorado: false,
        classificacao_id: cid,
        classificacao_origem: cid ? origem : null,
        aprovado_classificacao_id: aprovacao && cid ? cid : null,
        conta_contabil: null,
        hist_code: null,
        hist_complemento: null,
        cod_complemento_hist: '0',
        regra_id: null,
        origem_preenchimento: 'vazio',
      };
    });
    const [a, m] = mes.split('-').map(Number);
    const ultimo = String(new Date(a, m, 0).getDate()).padStart(2, '0');
    const st = {
      id,
      client_id: EMPRESA.id,
      arquivo_nome: arquivo,
      formato,
      period_start: `${mes}-01`,
      period_end: ate ?? `${mes}-${ultimo}`,
      status,
      origem_modulo: 'classificacao',
      totais: totaisDe(txns),
      erro_msg: null,
      created_at: criado,
      updated_at: criado,
      aprovado_em: aprovacao?.em ?? null,
      aprovado_por_email: aprovacao ? EMAIL : null,
      aprovado_qtd: aprovacao?.qtd ?? null,
      aprovado_pendentes: aprovacao?.pendentes ?? null,
      classificacao_alterada_em: null,
      storage_path: null,
      banco_id: null,
      conta_ofx: null,
      banco_conta_contabil: null,
      hist_code_entrada: '',
      hist_code_saida: '',
      lote_numero: 0,
      saldo_inicial: null,
      saldo_final: null,
      complemento_modo: 'extrato',
      excel_mapeamento: null,
      client: { id: EMPRESA.id, razao_social: EMPRESA.razao_social, cnpj: EMPRESA.cnpj, dominio_code: '' },
    };
    db.statements.set(id, st);
    db.transactions.set(id, txns);
    db.aprovacoes.set(id, []);
    return st;
  };

  /** Extrato "só o cabeçalho" (meses anteriores do histórico): totais prontos, sem lançamentos. */
  db.criarResumo = ({ id, arquivo, formato = 'pdf', mes, ate = null, qtd, entradas, saidas, status, criado, aprovacao }) => {
    const st = db.criarExtrato({ id, arquivo, formato, mes, ate, linhas: [], status, criado, aprovacao });
    st.totais = {
      qtd,
      entradas: { n: Math.round(qtd * 0.42), valor_cents: centavos(entradas) },
      saidas: { n: qtd - Math.round(qtd * 0.42), valor_cents: centavos(saidas) },
    };
    return st;
  };

  if (historico) {
    db.criarResumo({
      id: uid('d', 8),
      arquivo: 'extrato-agosto-2026.ofx',
      formato: 'ofx',
      mes: '2026-08',
      qtd: 27,
      entradas: 38655.3,
      saidas: 33760.45,
      status: 'gerado',
      criado: '2026-09-02T14:10:00-03:00',
      aprovacao: { em: '2026-09-03T09:42:00-03:00', qtd: 27, pendentes: 0 },
    });
    db.criarResumo({
      id: uid('d', 9),
      arquivo: 'extrato-setembro-2026.pdf',
      mes: '2026-09',
      qtd: 31,
      entradas: 37940.25,
      saidas: 34512.35,
      status: 'revisao',
      criado: '2026-10-02T16:25:00-03:00',
      aprovacao: { em: '2026-10-05T11:08:00-03:00', qtd: 31, pendentes: 0 },
    });
  }

  db.extratoOutubro = (extra = {}) =>
    db.criarExtrato({
      id: uid('d', 10),
      arquivo: 'extrato-outubro-2026.pdf',
      mes: '2026-10',
      linhas: OUTUBRO,
      criado: '2026-11-24T10:02:00-03:00',
      ...extra,
    });

  db.extratoRetiradas = () =>
    db.criarExtrato({
      id: uid('d', 20),
      arquivo: 'extrato-outubro-2026.pdf',
      mes: '2026-10',
      linhas: RETIRADAS,
      criado: '2026-11-24T10:02:00-03:00',
    });

  db.dashboard = dashboardDeExemplo();
  return db;
}

function dashboardDeExemplo() {
  const item = (lista) => {
    const total = lista.reduce((a, [, v]) => a + centavos(v), 0);
    return {
      total,
      itens: lista.map(([nome, v, qtd]) => ({
        nome,
        total_cents: centavos(v),
        qtd,
        percentual: Math.round((centavos(v) / total) * 1000) / 10,
      })),
    };
  };
  const receitas = item([
    ['RECEBIMENTO DE CLIENTES', 173028.17, 61],
    ['VENDAS NO CARTÃO', 52940.35, 26],
    ['RENDIMENTO DE APLICAÇÃO', 312.48, 6],
  ]);
  const despesas = item([
    ['FOLHA DE PAGAMENTO', 74700.0, 6],
    ['FORNECEDORES', 46696.25, 23],
    ['PRÓ-LABORE', 36000.0, 6],
    ['IMPOSTOS E TAXAS', 22415.9, 6],
    ['ALUGUEL', 19200.0, 6],
    ['ENERGIA ELÉTRICA', 4512.3, 6],
    ['TELEFONE E INTERNET', 1799.4, 6],
    ['COMBUSTÍVEL', 1640.0, 5],
    ['ÁGUA E ESGOTO', 1122.7, 6],
    ['TARIFAS BANCÁRIAS', 689.4, 12],
  ]);
  const meses = [
    ['2026-05', 34210.4, 32980.15],
    ['2026-06', 36480.0, 33415.6],
    ['2026-07', 35120.75, 34890.2],
    ['2026-08', 38655.3, 33760.45],
    ['2026-09', 37940.25, 34512.35],
  ];
  const somaR = meses.reduce((a, m) => a + centavos(m[1]), 0);
  const somaD = meses.reduce((a, m) => a + centavos(m[2]), 0);
  const lista = [
    ...meses.map(([mes, r, d]) => ({ mes, receitas_cents: centavos(r), despesas_cents: centavos(d), receitas: [], despesas: [] })),
    { mes: '2026-10', receitas_cents: receitas.total - somaR, despesas_cents: despesas.total - somaD, receitas: [], despesas: [] },
  ];
  return {
    empresas: [{ id: EMPRESA.id, razao_social: EMPRESA.razao_social }],
    periodo: { de: null, ate: null },
    totais: { receitas_cents: receitas.total, despesas_cents: despesas.total, resultado_cents: receitas.total - despesas.total },
    receitas: receitas.itens,
    despesas: despesas.itens,
    meses: lista,
    pendentes: { qtd: 3, total_cents: centavos(5850) },
  };
}

const TIPO_RETIRADA = (nome) => {
  const n = nome
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  if (/^PRO ?LABORE\b/.test(n)) return 'pro_labore';
  if (/^DISTRIBUICAO DE LUCROS?\b/.test(n)) return 'distribuicao';
  return null;
};

const cliente = () => ({
  id: EMPRESA.id,
  razao_social: EMPRESA.razao_social,
  cnpj: EMPRESA.cnpj,
  dominio_code: '',
  banco_conta_contabil: null,
  hist_code_entrada: '',
  hist_code_saida: '',
  conta_width: 7,
  saldo_inicial: '0',
  ativo: true,
  observacoes: null,
  created_at: '2026-08-01T12:00:00Z',
  updated_at: '2026-08-01T12:00:00Z',
});

const ordenar = (l) => [...l].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

/** Atende uma chamada /api/*. Devolve { status, body }. */
export function atender(db, metodo, url, corpo) {
  const p = url.pathname;
  const q = url.searchParams;
  const ok = (body, status = 200) => ({ status, body });
  let m;

  if (p === '/api/health/deep') return ok({ ok: true, checks: { supabase: { ok: true }, parser: { ok: true } } });
  if (p === '/api/clients') return ok({ clients: [cliente()] });

  // ------------------------------------------------------------ classificações
  if (p === '/api/classificacoes/gerais') {
    const d = q.get('direction');
    return ok({ gerais: ordenar(db.gerais.filter((g) => !d || g.direction === d)), pode_editar: false });
  }
  if (p === '/api/classificacoes/dashboard') return ok(db.dashboard);
  if (p === '/api/classificacoes/da-lista-geral' && metodo === 'POST') {
    let incluidas = 0;
    for (const gid of corpo.geral_ids ?? []) {
      const g = db.gerais.find((x) => x.id === gid);
      if (!g) continue;
      if (db.classificacoes.some((c) => c.direction === g.direction && c.nome === g.nome)) continue;
      db.incluir(g.direction, g.nome);
      incluidas++;
    }
    return ok({ incluidas, reativadas: 0, classificacoes: ordenar(db.classificacoes) }, 201);
  }
  if (p === '/api/classificacoes' && metodo === 'GET') {
    const d = q.get('direction');
    return ok({ classificacoes: ordenar(db.classificacoes.filter((c) => !d || c.direction === d)) });
  }
  if ((m = /^\/api\/classificacoes\/([^/]+)$/.exec(p))) {
    const c = db.classificacoes.find((x) => x.id === m[1]);
    if (!c) return ok({ error: 'Classificação não encontrada' }, 404);
    if (metodo === 'DELETE') {
      db.classificacoes = db.classificacoes.filter((x) => x !== c);
      return ok({ excluidas: 1, desativadas: 0 });
    }
    if (metodo === 'PATCH') {
      if (typeof corpo.ativo === 'boolean') c.ativo = corpo.ativo;
      return ok({ classificacao: c });
    }
  }

  // ------------------------------------------------------------------ retiradas
  if ((m = /^\/api\/retiradas\/extrato\/([^/]+)$/.exec(p))) {
    const txns = db.transactions.get(m[1]) ?? [];
    const meses = [...new Set(txns.map((t) => t.data.slice(0, 7)))].sort();
    return ok({
      limite: 50000,
      classificacoes: db.classificacoes
        .map((c) => ({ id: c.id, tipo: TIPO_RETIRADA(c.nome) }))
        .filter((c) => c.tipo),
      meses: meses.map((mes) => ({ mes, outros: { pro_labore: 0, distribuicao: 0 } })),
    });
  }
  if (p === '/api/retiradas/historico') return ok({ limite: 50000, acima: {} });

  // ------------------------------------------------------------------- extratos
  if (p === '/api/statements' && metodo === 'GET') {
    const todos = [...db.statements.values()].sort((a, b) => b.created_at.localeCompare(a.created_at));
    return ok({ statements: todos, total: todos.length });
  }
  if (p === '/api/statements/classificar' && metodo === 'POST') {
    if (db.proximoEnvio) {
      const r = db.proximoEnvio;
      db.proximoEnvio = null;
      return r;
    }
    const st = db.extratoOutubro();
    return ok({ statement: st, transactions: db.transactions.get(st.id), warnings: [] }, 201);
  }
  if ((m = /^\/api\/statements\/([^/]+)$/.exec(p))) {
    const st = db.statements.get(m[1]);
    if (!st) return ok({ error: 'Extrato não encontrado' }, 404);
    if (metodo === 'DELETE') {
      db.statements.delete(m[1]);
      return { status: 204, body: null };
    }
    return ok({ statement: st, transactions: db.transactions.get(m[1]) });
  }
  if ((m = /^\/api\/statements\/([^/]+)\/classificacao\/sugestoes$/.exec(p))) return ok({ sugestoes: [] });
  if ((m = /^\/api\/statements\/([^/]+)\/classificacao$/.exec(p)) && metodo === 'PATCH') {
    const txns = db.transactions.get(m[1]) ?? [];
    let n = 0;
    for (const u of corpo.updates ?? []) {
      const t = txns.find((x) => x.id === u.id);
      if (!t) continue;
      t.classificacao_id = u.classificacao_id;
      t.classificacao_origem = null; // escolhida (ou aceita) por alguém
      n++;
    }
    return ok({ transactions: txns, updated: n });
  }
  if ((m = /^\/api\/statements\/([^/]+)\/aprovacoes$/.exec(p))) return ok({ aprovacoes: db.aprovacoes.get(m[1]) ?? [] });
  if ((m = /^\/api\/statements\/([^/]+)\/aprovacao$/.exec(p)) && metodo === 'POST') {
    const st = db.statements.get(m[1]);
    const txns = db.transactions.get(m[1]) ?? [];
    const ativos = txns.filter((t) => !t.ignorado);
    const classificados = ativos.filter((t) => t.classificacao_id);
    const novos = classificados.filter((t) => t.classificacao_id !== t.aprovado_classificacao_id).length;
    const soma = (d) => classificados.filter((t) => t.direction === d).reduce((a, t) => a + Number(t.valor), 0);
    for (const t of classificados) {
      t.aprovado_classificacao_id = t.classificacao_id;
      t.classificacao_origem = null;
    }
    st.aprovado_em = AGORA;
    st.aprovado_por_email = EMAIL;
    st.aprovado_qtd = classificados.length;
    st.aprovado_pendentes = ativos.length - classificados.length;
    db.aprovacoes.get(m[1]).unshift({
      id: uid('e', (db.aprovacoes.get(m[1]).length ?? 0) + 1),
      email: EMAIL,
      aprovado_em: AGORA,
      qtd: classificados.length,
      pendentes: ativos.length - classificados.length,
      novos,
      entradas: soma('entrada').toFixed(2),
      saidas: soma('saida').toFixed(2),
    });
    return ok({ statement: st });
  }

  return ok({ error: `rota não prevista no exemplo: ${metodo} ${p}` }, 404);
}
