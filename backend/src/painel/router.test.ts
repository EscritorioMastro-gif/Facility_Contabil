import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hashChavePasta, painelRouter } from './router.js';
import { limitePasta, pastaRouter } from './pasta.js';
import { errorHandler } from '../middleware/error.js';
import { makeFakeSupabase, type FakeOp } from '../test/fakeSupabase.js';

const ESC = 'aaaaaaaa-0000-0000-0000-000000000001';
const EU = 'aaaaaaaa-0000-0000-0000-000000000002';
const A = 'c0000000-0000-0000-0000-00000000000a';
const B = 'c0000000-0000-0000-0000-00000000000b';
const E1 = 'e0000000-0000-0000-0000-000000000001';
const E_OUTRO = 'e0000000-0000-0000-0000-000000000009';
const S1 = 'd0000000-0000-0000-0000-000000000001';
const S_OUTRO = 'd0000000-0000-0000-0000-000000000009';
const PDF = Buffer.from('%PDF-1.4 extrato do itau', 'latin1');
const CHAVE = 'fpc_chave-de-teste-com-tamanho-suficiente-123';

const filtro = (op: FakeOp, col: string) => op.filters.find(([c]) => c === col)?.[1];

const extrato = (p: Record<string, unknown>) => ({
  statement_id: 's1',
  client_id: A,
  competencia: '2026-11',
  status: 'gerado',
  origem_modulo: 'classificacao',
  banco_conta_contabil: '10002',
  arquivo_nome: 'itau.ofx',
  period_start: '2026-11-01',
  period_end: '2026-11-30',
  ativos: 10,
  sem_classificacao: 0,
  sem_conta: 0,
  classificacao_alterada_em: null,
  sistema_alterou_em: null,
  gerado_em: '2026-12-02T10:00:00+00:00',
  arquivo: '(105) Dominio 11-2026.txt',
  na_pasta_em: null,
  na_pasta_pc: null,
  na_pasta_nome: null,
  ...p,
});

function montar(
  opts: { admin?: boolean; marcacoes?: Array<Record<string, unknown>>; semExtratos?: boolean; muitosExtratos?: boolean } = {},
) {
  const chaves: Array<Record<string, unknown>> = [];
  const marcados: Array<Record<string, unknown>> = [];
  const originais: Array<Record<string, unknown>> = [];
  const marcacoes: Array<Record<string, unknown>> = [...(opts.marcacoes ?? [])];
  const banco = makeFakeSupabase(
    (op) => {
      if (op.table === 'painel_marcacoes') {
        if (op.verb === 'upsert') {
          const p = op.payload as Record<string, unknown>;
          const i = marcacoes.findIndex((m) => m.client_id === p.client_id && m.competencia === p.competencia);
          if (i >= 0) marcacoes.splice(i, 1);
          marcacoes.push({ ...p });
          return { data: { motivo: p.motivo, observacao: p.observacao, marcado_em: p.marcado_em }, error: null };
        }
        if (op.verb === 'delete') {
          const apagar = marcacoes.filter((m) => m.client_id === filtro(op, 'client_id') && m.competencia === filtro(op, 'competencia'));
          for (const m of apagar) marcacoes.splice(marcacoes.indexOf(m), 1);
          return { data: apagar.map((m) => ({ client_id: m.client_id })), error: null };
        }
        return { data: marcacoes, error: null };
      }
      if (op.table === 'clients') {
        const todos = [
          { id: A, razao_social: 'ALFA MODAS LTDA', dominio_code: '105', cnpj: '11222333000144' },
          { id: B, razao_social: 'BETA COMERCIO LTDA', dominio_code: '20', cnpj: '55666777000188' },
        ].filter((c) => filtro(op, 'cnpj') === undefined || c.cnpj === filtro(op, 'cnpj'));
        return { data: op.single ? (todos[0] ?? null) : todos, error: null };
      }
      if (op.table === 'planos_contas_recebidos') {
        return { data: filtro(op, 'owner_id') === ESC ? [{ client_id: A, marca: 'marca-velha' }] : [], error: null };
      }
      if (op.table === 'pasta_chaves') {
        if (op.verb === 'upsert') {
          chaves.splice(0, chaves.length, { ...(op.payload as object) });
          return { data: { criada_em: '2026-12-11T10:00:00Z', ultimo_uso_em: null, ultimo_pc: null }, error: null };
        }
        if (op.verb === 'update') {
          Object.assign(chaves[0] ?? {}, op.payload);
          return { data: null, error: null };
        }
        const hash = filtro(op, 'chave_hash');
        if (hash !== undefined) {
          return { data: hash === hashChavePasta(CHAVE) ? { owner_id: ESC } : null, error: null };
        }
        return { data: chaves[0] ? { criada_em: chaves[0].criada_em, ultimo_uso_em: null, ultimo_pc: null } : null, error: null };
      }
      if (op.table === 'statements') {
        const dele = filtro(op, 'id') === S1 && filtro(op, 'owner_id') === ESC;
        if (op.verb === 'update') {
          if (dele) originais.push({ ...(op.payload as object) });
          return { data: dele ? [{ id: S1 }] : [], error: null };
        }
        const gerado = filtro(op, 'status') === undefined || filtro(op, 'status') === 'gerado';
        return { data: dele && gerado ? { id: S1, storage_path: 'esc/s1/Extrato_Itau.pdf' } : null, error: null };
      }
      if (op.table === 'export_files') {
        const dele = filtro(op, 'id') === E1 && filtro(op, 'owner_id') === ESC;
        if (op.verb === 'update') {
          if (dele) marcados.push({ ...(op.payload as object) });
          return { data: dele ? [{ id: E1 }] : [], error: null };
        }
        return { data: dele ? { id: E1, storage_path: 'esc/s1/a.txt', conteudo_sha256: 'abc123' } : null, error: null };
      }
      return { data: null, error: null };
    },
    (op) => {
      if (op.action === 'download' && op.bucket === 'exports' && op.path === 'esc/s1/a.txt') {
        return { data: new Blob([Buffer.from('01000010511222333000144\r\n', 'latin1')]), error: null };
      }
      if (op.action === 'download' && op.bucket === 'statements' && op.path === 'esc/s1/Extrato_Itau.pdf') {
        return { data: new Blob([PDF]), error: null };
      }
      return { data: null, error: { message: 'not found' } };
    },
    (op) => {
      if (op.fn === 'sou_admin_do_escritorio') return { data: opts.admin ?? true, error: null };
      if (op.fn === 'painel_extratos') {
        return {
          data: [
            extrato({}),
            extrato({ statement_id: 's2', status: 'classificacao', sem_classificacao: 3, gerado_em: null, arquivo: null }),
            extrato({ statement_id: 's3', client_id: B, competencia: '2026-10', na_pasta_em: '2026-12-02T11:00:00Z' }),
          ],
          error: null,
        };
      }
      if (op.fn === 'pasta_extratos_pendentes') {
        if (opts.semExtratos) return { data: null, error: { code: '42883', message: 'function does not exist' } };
        return {
          data: [
            {
              statement_id: S1,
              client_id: A,
              razao_social: 'ALFA MODAS LTDA',
              dominio_code: '105',
              competencia: '2026-11',
              banco_conta_contabil: '10002',
              period_start: '2026-11-01',
              period_end: '2026-11-30',
              arquivo_nome: 'Extrato Itau.pdf',
              formato: 'pdf',
              extratos_no_mes: 2,
              mesma_conta_no_mes: 1,
            },
            {
              statement_id: 's-estranho',
              client_id: A,
              razao_social: 'ALFA MODAS LTDA',
              dominio_code: '105',
              competencia: '2026-11',
              banco_conta_contabil: '10003',
              period_start: '2026-11-01',
              period_end: '2026-11-30',
              arquivo_nome: 'extrato.bin',
              formato: 'bin',
              extratos_no_mes: 2,
              mesma_conta_no_mes: 1,
            },
            ...(opts.muitosExtratos
              ? Array.from({ length: 130 }, (_, i) => ({
                  statement_id: `s-muitos-${i}`,
                  client_id: B,
                  razao_social: 'BETA COMERCIO LTDA',
                  dominio_code: '20',
                  competencia: '2026-10',
                  banco_conta_contabil: `1${i}`,
                  period_start: '2026-10-01',
                  period_end: '2026-10-31',
                  arquivo_nome: `extrato-${i}.pdf`,
                  formato: 'pdf',
                  extratos_no_mes: 130,
                  mesma_conta_no_mes: 1,
                  dominio_na_pasta_nome: null,
                }))
              : []),
          ],
          error: null,
        };
      }
      if (op.fn === 'pasta_pendentes') {
        return {
          data: [
            {
              export_id: E1,
              statement_id: 's1',
              client_id: A,
              razao_social: 'ALFA MODAS LTDA',
              dominio_code: '105',
              competencia: '2026-11',
              banco_conta_contabil: '10002',
              period_start: '2026-11-01',
              period_end: '2026-11-30',
              filename: '(105) Dominio 11-2026.txt',
              storage_path: 'esc/s1/a.txt',
              sha256: 'abc123',
              gerado_em: '2026-12-02T10:00:00Z',
              extratos_no_mes: 2,
              mesma_conta_no_mes: 1,
            },
          ],
          error: null,
        };
      }
      return { data: null, error: null };
    },
  );

  const app = express();
  app.use(express.json());
  app.use('/painel', (req, _res, next) => {
    req.auth = { userId: EU, email: 'eu@escritorio.com', token: 't' };
    req.escritorioId = ESC;
    req.supabase = banco.client;
    req.supabaseAdmin = banco.client as unknown as SupabaseClient;
    next();
  }, painelRouter);
  app.use('/pasta-pc', (req, _res, next) => {
    req.supabaseAdmin = banco.client as unknown as SupabaseClient;
    next();
  }, pastaRouter);
  app.use(errorHandler);
  return { app, banco, chaves, marcados, marcacoes, originais };
}

beforeEach(() => limitePasta.limpar());

describe('GET /painel', () => {
  it('todas as empresas ativas × meses, com a situação de cada uma', async () => {
    const { app, banco } = montar();
    const res = await request(app).get('/painel?de=2026-10&ate=2026-11');
    expect(res.status).toBe(200);
    expect(res.body.meses).toEqual(['2026-10', '2026-11']);
    expect(banco.rpcOps).toContainEqual({ fn: 'painel_extratos', args: { p_de: '2026-10-01', p_ate: '2026-11-01' } });
    const [alfa, beta] = res.body.empresas;
    expect(alfa.meses['2026-11']).toMatchObject({ situacao: 'classificando', texto: 'Faltam 3 lançamentos a classificar' });
    expect(alfa.meses['2026-11'].extratos).toHaveLength(2);
    expect(alfa.meses['2026-10']).toMatchObject({ situacao: 'pendente' });
    expect(beta.meses['2026-10']).toMatchObject({ situacao: 'na_pasta', texto: 'Preenchido 100% — arquivo na pasta' });
    expect(beta.meses['2026-11']).toMatchObject({ situacao: 'pendente' });
  });

  it('mês marcado sem extrato sai de pendente: sem movimento / outro sistema, com a observação', async () => {
    const { app } = montar({
      marcacoes: [
        { client_id: B, competencia: '2026-11-01', motivo: 'sem_movimento', observacao: 'empresa parada', marcado_em: '2026-12-15T10:00:00Z' },
        // com extrato no mês, a marcação fica só como anotação
        { client_id: A, competencia: '2026-11-01', motivo: 'outro_sistema', observacao: null, marcado_em: '2026-12-15T10:00:00Z' },
      ],
    });
    const res = await request(app).get('/painel?de=2026-10&ate=2026-11');
    const [alfa, beta] = res.body.empresas;
    expect(beta.meses['2026-11']).toMatchObject({
      situacao: 'marcado',
      texto: 'Sem movimento — empresa parada',
      marcacao: { motivo: 'sem_movimento', observacao: 'empresa parada' },
    });
    expect(alfa.meses['2026-11']).toMatchObject({ situacao: 'classificando', marcacao: { motivo: 'outro_sistema' } });
    expect(alfa.meses['2026-10']).toMatchObject({ situacao: 'pendente', marcacao: null });
  });

  it('recusa mês inválido, invertido ou período grande demais', async () => {
    const { app } = montar();
    expect((await request(app).get('/painel?de=2026-13&ate=2026-11')).status).toBe(400);
    expect((await request(app).get('/painel?de=2026-11&ate=2026-10')).status).toBe(400);
    expect((await request(app).get('/painel?de=2025-01&ate=2026-11')).status).toBe(400);
  });
});

describe('marcar o mês (sem movimento / outro sistema)', () => {
  it('marca com o escritório, quem marcou e o dia 1 do mês; observação vazia vira nada', async () => {
    const { app, marcacoes } = montar();
    const res = await request(app)
      .put('/painel/marcacao')
      .send({ client_id: B, mes: '2026-11', motivo: 'outro_sistema', observacao: '   ' });
    expect(res.status).toBe(200);
    expect(marcacoes).toEqual([
      {
        owner_id: ESC,
        client_id: B,
        competencia: '2026-11-01',
        motivo: 'outro_sistema',
        observacao: null,
        marcado_por: EU,
        marcado_em: expect.any(String),
      },
    ]);
    // marcar de novo troca o motivo e a observação
    await request(app).put('/painel/marcacao').send({ client_id: B, mes: '2026-11', motivo: 'sem_movimento', observacao: 'sem conta no banco' });
    expect(marcacoes).toHaveLength(1);
    expect(marcacoes[0]).toMatchObject({ motivo: 'sem_movimento', observacao: 'sem conta no banco' });
  });

  it('recusa motivo, mês ou empresa inválidos e observação comprida', async () => {
    const { app, marcacoes } = montar();
    const base = { client_id: B, mes: '2026-11', motivo: 'sem_movimento' };
    expect((await request(app).put('/painel/marcacao').send({ ...base, motivo: 'ferias' })).status).toBe(400);
    expect((await request(app).put('/painel/marcacao').send({ ...base, mes: '2026-13' })).status).toBe(400);
    expect((await request(app).put('/painel/marcacao').send({ ...base, client_id: 'x' })).status).toBe(400);
    expect((await request(app).put('/painel/marcacao').send({ ...base, observacao: 'a'.repeat(501) })).status).toBe(400);
    expect(marcacoes).toHaveLength(0);
  });

  it('desmarca; mês que não estava marcado → 404', async () => {
    const { app, marcacoes } = montar({
      marcacoes: [{ client_id: B, competencia: '2026-11-01', motivo: 'sem_movimento', observacao: null, marcado_em: 'x' }],
    });
    expect((await request(app).delete(`/painel/marcacao?client_id=${B}&mes=2026-11`)).status).toBe(204);
    expect(marcacoes).toHaveLength(0);
    expect((await request(app).delete(`/painel/marcacao?client_id=${B}&mes=2026-11`)).status).toBe(404);
  });
});

describe('chave da pasta', () => {
  it('quem administra gera; o banco guarda só o hash; a chave aparece uma vez', async () => {
    const { app, chaves } = montar();
    const res = await request(app).post('/painel/chave');
    expect(res.status).toBe(201);
    expect(res.body.valor).toMatch(/^fpc_[A-Za-z0-9_-]{43}$/);
    expect(chaves[0]).toMatchObject({ owner_id: ESC, chave_hash: hashChavePasta(res.body.valor), criada_por: EU });
    expect(JSON.stringify(chaves)).not.toContain(res.body.valor);

    const info = await request(app).get('/painel/chave');
    expect(info.body).toEqual({ chave: { criada_em: expect.any(String), ultimo_uso_em: null, ultimo_pc: null }, admin: true });
  });

  it('quem não administra não gera', async () => {
    const { app, chaves } = montar({ admin: false });
    expect((await request(app).post('/painel/chave')).status).toBe(403);
    expect(chaves).toHaveLength(0);
  });
});

describe('/pasta-pc (o PC da Conferência Contábil)', () => {
  it('sem chave ou com chave errada: 401', async () => {
    const { app } = montar();
    expect((await request(app).get('/pasta-pc/pendentes?desde=2026-10')).status).toBe(401);
    const errada = await request(app)
      .get('/pasta-pc/pendentes?desde=2026-10')
      .set('X-Chave-Pasta', 'fpc_outra-chave-qualquer-com-tamanho-123');
    expect(errada.status).toBe(401);
    expect(errada.body.error).toMatch(/Configurar Facility/);
  });

  it('lista o que falta com o nome da pasta e anota o PC', async () => {
    const { app, banco, chaves } = montar();
    chaves.push({ owner_id: ESC });
    const res = await request(app)
      .get('/pasta-pc/pendentes?desde=2026-10')
      .set('X-Chave-Pasta', CHAVE)
      .set('X-PC', 'DESKTOP-KTUUCTC');
    expect(res.status).toBe(200);
    expect(banco.rpcOps).toContainEqual({ fn: 'pasta_pendentes', args: { p_owner: ESC, p_desde: '2026-10-01' } });
    expect(res.body.arquivos).toEqual([
      expect.objectContaining({ id: E1, nome: '(105) Dominio 11-2026 ALFA - conta 10002.txt', sha256: 'abc123' }),
    ]);
    expect(chaves[0]).toMatchObject({ ultimo_pc: 'DESKTOP-KTUUCTC', ultimo_uso_em: expect.any(String) });
    // o extrato original vai junto, com o nome do arquivo do Domínio ("Extrato" no lugar de "Dominio");
    // extensão desconhecida não vai
    expect(banco.rpcOps).toContainEqual({ fn: 'pasta_extratos_pendentes', args: { p_owner: ESC, p_desde: '2026-10-01' } });
    expect(res.body.extratos).toEqual([
      { id: S1, nome: '(105) Extrato 11-2026 ALFA - conta 10002.pdf', competencia: '2026-11', empresa: 'ALFA MODAS LTDA', codigo: '105' },
    ]);
  });

  it('originais: no máximo 100 por busca (o resto vem na próxima)', async () => {
    const { app } = montar({ muitosExtratos: true });
    const res = await request(app).get('/pasta-pc/pendentes?desde=2026-10').set('X-Chave-Pasta', CHAVE);
    expect(res.status).toBe(200);
    expect(res.body.extratos).toHaveLength(100);
    expect(res.body.extratos[0]).toMatchObject({ id: S1 });
  });

  it('sem a lista dos originais (migration não aplicada): os arquivos do Domínio vêm do mesmo jeito', async () => {
    const { app } = montar({ semExtratos: true });
    const res = await request(app).get('/pasta-pc/pendentes?desde=2026-10').set('X-Chave-Pasta', CHAVE);
    expect(res.status).toBe(200);
    expect(res.body.arquivos).toHaveLength(1);
    expect(res.body.extratos).toEqual([]);
  });

  it('baixa o extrato original (só com o arquivo do Domínio gerado) e marca como gravado', async () => {
    const { app, banco, originais } = montar();
    const arq = await request(app).get(`/pasta-pc/extratos/${S1}`).set('X-Chave-Pasta', CHAVE).buffer(true);
    expect(arq.status).toBe(200);
    expect(arq.headers['content-type']).toMatch(/^application\/pdf/);
    expect(arq.headers['x-extrato-sha256']).toBe(createHash('sha256').update(PDF).digest('hex'));
    expect(Buffer.from(arq.body as Buffer).equals(PDF)).toBe(true);
    const busca = banco.ops.find((o) => o.table === 'statements' && o.verb === 'select');
    expect(busca && filtro(busca, 'status')).toBe('gerado');
    expect(banco.storageOps).toContainEqual({ bucket: 'statements', action: 'download', path: 'esc/s1/Extrato_Itau.pdf' });

    const ok = await request(app)
      .post(`/pasta-pc/extratos/${S1}/na-pasta`)
      .set('X-Chave-Pasta', CHAVE)
      .set('X-PC', 'PC/ESC*1')
      .send({ nome: '11-2026\\(105) Extrato 11-2026 ALFA.pdf' });
    expect(ok.status).toBe(204);
    expect(originais).toEqual([
      {
        original_na_pasta_em: expect.any(String),
        original_na_pasta_pc: 'PCESC1',
        original_na_pasta_nome: '11-2026\\(105) Extrato 11-2026 ALFA.pdf',
      },
    ]);
  });

  it('extrato de outro escritório, sem chave ou id inválido: não acha', async () => {
    const { app } = montar();
    expect((await request(app).get(`/pasta-pc/extratos/${S1}`)).status).toBe(401);
    expect((await request(app).get(`/pasta-pc/extratos/${S_OUTRO}`).set('X-Chave-Pasta', CHAVE)).status).toBe(404);
    expect(
      (await request(app).post(`/pasta-pc/extratos/${S_OUTRO}/na-pasta`).set('X-Chave-Pasta', CHAVE).send({ nome: 'x.pdf' })).status,
    ).toBe(404);
    expect((await request(app).get('/pasta-pc/extratos/abc').set('X-Chave-Pasta', CHAVE)).status).toBe(400);
    expect((await request(app).post(`/pasta-pc/extratos/${S1}/na-pasta`).set('X-Chave-Pasta', CHAVE).send({})).status).toBe(400);
  });

  it('baixa o arquivo do escritório da chave e marca como gravado', async () => {
    const { app, marcados } = montar();
    const arq = await request(app).get(`/pasta-pc/arquivos/${E1}`).set('X-Chave-Pasta', CHAVE).buffer(true);
    expect(arq.status).toBe(200);
    expect(arq.headers['x-export-sha256']).toBe('abc123');
    expect(String(arq.text ?? arq.body)).toContain('01000010511222333000144');

    const ok = await request(app)
      .post(`/pasta-pc/arquivos/${E1}/na-pasta`)
      .set('X-Chave-Pasta', CHAVE)
      .set('X-PC', 'PC/ESC*1')
      .send({ nome: '(105) Dominio 11-2026 ALFA.txt' });
    expect(ok.status).toBe(204);
    expect(marcados).toEqual([
      { na_pasta_em: expect.any(String), na_pasta_pc: 'PCESC1', na_pasta_nome: '(105) Dominio 11-2026 ALFA.txt' },
    ]);
  });

  it('planos: lista os clientes com a marca do plano que o Facility já tem', async () => {
    const { app } = montar();
    const res = await request(app).get('/pasta-pc/planos').set('X-Chave-Pasta', CHAVE);
    expect(res.status).toBe(200);
    expect(res.body.clientes).toEqual([
      { cnpj: '11222333000144', marca: 'marca-velha' },
      { cnpj: '55666777000188', marca: null },
    ]);
    expect((await request(app).get('/pasta-pc/planos')).status).toBe(401);
  });

  it('planos: grava o plano do cliente pelo CNPJ; CNPJ que não é cliente → 404; plano inválido → 400', async () => {
    const { app, banco } = montar();
    const plano = {
      cnpj: '11222333000144',
      arquivo: 'ALFA MODAS LTDA - 11222333000144 - Plano de Contas.pdf',
      marca: 'abc',
      contas: [
        { cod: 151, classif: '4.2.2.04.000001', nome: 'ENERGIA ELÉTRICA', sintetica: false },
        { cod: '100', classif: '4.2.2.04', nome: 'DESPESAS GERAIS', sintetica: true },
      ],
    };
    const ok = await request(app).post('/pasta-pc/planos').set('X-Chave-Pasta', CHAVE).send(plano);
    expect(ok.status).toBe(200);
    expect(banco.rpcOps).toContainEqual({
      fn: 'gravar_plano_contas',
      args: {
        p_owner: ESC,
        p_client: A,
        p_cnpj: '11222333000144',
        p_arquivo: plano.arquivo,
        p_marca: 'abc',
        p_contas: [
          { cod: '151', classif: '4.2.2.04.000001', nome: 'ENERGIA ELÉTRICA', sintetica: false },
          { cod: '100', classif: '4.2.2.04', nome: 'DESPESAS GERAIS', sintetica: true },
        ],
      },
    });
    expect((await request(app).post('/pasta-pc/planos').set('X-Chave-Pasta', CHAVE).send({ ...plano, cnpj: '99888777000166' })).status).toBe(404);
    const ruim = await request(app)
      .post('/pasta-pc/planos')
      .set('X-Chave-Pasta', CHAVE)
      .send({ ...plano, contas: [{ cod: 'x1', classif: '4.2', nome: 'A' }] });
    expect(ruim.status).toBe(400);
  });

  it('arquivo de outro escritório ou id inválido: não acha', async () => {
    const { app } = montar();
    expect((await request(app).get(`/pasta-pc/arquivos/${E_OUTRO}`).set('X-Chave-Pasta', CHAVE)).status).toBe(404);
    expect(
      (await request(app).post(`/pasta-pc/arquivos/${E_OUTRO}/na-pasta`).set('X-Chave-Pasta', CHAVE).send({ nome: 'x.txt' })).status,
    ).toBe(404);
    expect((await request(app).get('/pasta-pc/arquivos/abc').set('X-Chave-Pasta', CHAVE)).status).toBe(400);
  });
});
