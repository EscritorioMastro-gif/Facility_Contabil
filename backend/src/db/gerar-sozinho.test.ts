/**
 * Migration 0042 (arquivo do Domínio gerado sozinho) num Postgres de verdade.
 * Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111';
const OUTRO = '22222222-2222-2222-2222-222222222222';
const A = 'c0000000-0000-0000-0000-00000000000a';
const S_OUT = 'd0000000-0000-0000-0000-000000000001'; // A, 10/2026, gerado
const S_NOV = 'd0000000-0000-0000-0000-000000000002'; // A, 11/2026, classificação
const S_SET = 'd0000000-0000-0000-0000-000000000003'; // A, 09/2026, gerado (mais antigo)
const S_REV = 'd0000000-0000-0000-0000-000000000004'; // A, 08/2026, na Importação (não conta)
const S_IMP = 'd0000000-0000-0000-0000-000000000005'; // A, 10/2026, módulo Importação gerado (não conta: lá a conta vem da descrição)
const K_ALUGUEL = 'f0000000-0000-0000-0000-0000000000a1';
const K_FORN = 'f0000000-0000-0000-0000-0000000000a2';
const K_TRANSF = 'f0000000-0000-0000-0000-0000000000a3';
const T_NOV1 = 'a0000000-0000-0000-0000-000000000001';
const T_NOV2 = 'a0000000-0000-0000-0000-000000000002';
const T_PAR = 'a0000000-0000-0000-0000-000000000099';

const DADOS = `
  insert into auth.users (id, email) values ('${ESC}', 'esc@teste.test'), ('${OUTRO}', 'outro@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values ('${ESC}', '${ESC}', true), ('${OUTRO}', '${OUTRO}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'ALFA MODAS LTDA', '11222333000144', '105');
  insert into public.classificacoes (id, owner_id, client_id, direction, nome) values
    ('${K_ALUGUEL}', '${ESC}', '${A}', 'saida', 'ALUGUEL'),
    ('${K_FORN}', '${ESC}', '${A}', 'saida', 'FORNECEDORES'),
    ('${K_TRANSF}', '${ESC}', '${A}', 'entrada', 'TRANSFERÊNCIA');
  insert into public.statements (id, owner_id, client_id, arquivo_nome, formato, status, origem_modulo, period_start, period_end, banco_conta_contabil) values
    ('${S_SET}', '${ESC}', '${A}', 'set.ofx', 'ofx', 'gerado', 'classificacao', '2026-09-01', '2026-09-30', '10002'),
    ('${S_OUT}', '${ESC}', '${A}', 'out.ofx', 'ofx', 'gerado', 'classificacao', '2026-10-01', '2026-10-31', '10002'),
    ('${S_NOV}', '${ESC}', '${A}', 'nov.ofx', 'ofx', 'classificacao', 'classificacao', '2026-11-01', '2026-11-30', null),
    ('${S_REV}', '${ESC}', '${A}', 'ago.ofx', 'ofx', 'revisao', 'classificacao', '2026-08-01', '2026-08-31', '10002'),
    ('${S_IMP}', '${ESC}', '${A}', 'outro.ofx', 'ofx', 'gerado', 'importacao', '2026-10-01', '2026-10-31', '10003');
  insert into public.transactions (id, owner_id, statement_id, ordem, data, valor, direction, descricao_raw, classificacao_id, conta_contabil, hist_code, ignorado) values
    (gen_random_uuid(), '${ESC}', '${S_SET}', 0, '2026-09-05', 900, 'saida', 'ALUGUEL SALA', '${K_ALUGUEL}', '345', '186', false),
    (gen_random_uuid(), '${ESC}', '${S_OUT}', 0, '2026-10-05', 900, 'saida', 'ALUGUEL SALA', '${K_ALUGUEL}', '345', '186', false),
    (gen_random_uuid(), '${ESC}', '${S_OUT}', 1, '2026-10-06', 100, 'saida', 'PIX JOAO', '${K_FORN}', '10035', '186', false),
    (gen_random_uuid(), '${ESC}', '${S_OUT}', 2, '2026-10-07', 200, 'saida', 'PIX MARIA', '${K_FORN}', '10036', '186', false),
    (gen_random_uuid(), '${ESC}', '${S_OUT}', 3, '2026-10-08', 300, 'saida', 'PIX JOAO', '${K_FORN}', '10035', '186', false),
    (gen_random_uuid(), '${ESC}', '${S_OUT}', 4, '2026-10-09', 50, 'saida', 'IGNORADO', '${K_FORN}', '999', '186', true),
    (gen_random_uuid(), '${ESC}', '${S_REV}', 0, '2026-08-05', 900, 'saida', 'ALUGUEL SALA', '${K_ALUGUEL}', '777', '186', false),
    (gen_random_uuid(), '${ESC}', '${S_IMP}', 0, '2026-10-05', 900, 'saida', 'ALUGUEL SALA', '${K_ALUGUEL}', '888', '186', false),
    ('${T_NOV1}', '${ESC}', '${S_NOV}', 0, '2026-11-05', 900, 'saida', 'ALUGUEL SALA', '${K_ALUGUEL}', null, null, false),
    ('${T_NOV2}', '${ESC}', '${S_NOV}', 1, '2026-11-06', 100, 'saida', 'PIX JOAO', '${K_FORN}', null, '187', false);
  insert into public.export_files (owner_id, statement_id, storage_path, filename, linhas, total_debito, total_credito, conteudo_sha256, gerado_em, gerado_por) values
    ('${ESC}', '${S_SET}', 'esc/set.txt', '(105) Dominio 09-2026.txt', 2, 1, 1, 'a', '2026-10-02 10:00', '${ESC}'),
    ('${ESC}', '${S_OUT}', 'esc/out.txt', '(105) Dominio 10-2026.txt', 8, 1, 1, 'b', '2026-11-03 10:00', '${ESC}'),
    ('${ESC}', '${S_IMP}', 'esc/imp.txt', '(105) Dominio 10-2026 2.txt', 2, 1, 1, 'c', '2026-11-04 10:00', '${ESC}');
`;

type Linha = Record<string, unknown>;

describe('migration 0042 — arquivo do Domínio gerado sozinho', () => {
  let db: PGlite;
  const historico = (de = 0, ate = 999) =>
    como(db, 'service_role', async () =>
      (
        await db.query<Linha>(`select * from public.historico_contas_classificacao($1, $2, $3, $4)`, [ESC, A, de, ate])
      ).rows,
    );

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  });
  afterAll(async () => {
    await db.close();
  });

  it('histórico: classificação → conta por mês, só dos extratos gerados pelo Classificações (descrição não entra)', async () => {
    const h = await historico();
    expect(h.map((r) => [r.classificacao_id, r.conta_contabil, r.competencia, r.usos])).toEqual([
      [K_ALUGUEL, '345', '2026-09-30', 1],
      [K_ALUGUEL, '345', '2026-10-31', 1], // o 777 (Importação, não gerado) e o 888 (módulo Importação) não contam
      [K_FORN, '10035', '2026-10-31', 2], // PIX JOAO duas vezes: conta por classificação, não por descrição
      [K_FORN, '10036', '2026-10-31', 1], // o ignorado (999) não conta
    ]);
    expect(Object.keys(h[0]!).sort()).toEqual(['classificacao_id', 'competencia', 'conta_contabil', 'gerado_em', 'usos']);
    expect(new Date(h[1]!.gerado_em as string).toISOString()).toBe(new Date('2026-11-03T10:00:00').toISOString()); // ISO em UTC
  });

  it('histórico: página (p_de/p_ate) e outro escritório não vê', async () => {
    expect((await historico(2, 2)).map((r) => r.conta_contabil)).toEqual(['10035']);
    const doOutro = await como(db, 'service_role', async () =>
      (await db.query<Linha>(`select * from public.historico_contas_classificacao($1, $2)`, [OUTRO, A])).rows,
    );
    expect(doOutro).toEqual([]);
  });

  it('transferência entre contas com par não entra no histórico', async () => {
    await db.exec(`
      set session_replication_role = replica;
      insert into public.transactions (id, owner_id, statement_id, ordem, data, valor, direction, descricao_raw, classificacao_id, conta_contabil, hist_code, ignorado, regra_sistema, transferencia_par_id) values
        (gen_random_uuid(), '${ESC}', '${S_OUT}', 9, '2026-10-10', 500, 'entrada', 'TED MESMA TITULARIDADE', '${K_TRANSF}', '10009', '138', false, 'transferencia', '${T_PAR}');
      set session_replication_role = origin;
    `);
    expect((await historico()).some((r) => r.classificacao_id === K_TRANSF)).toBe(false);
  });

  it('aplicar_contas_automaticas: grava a conta, o histórico só onde faltava, e só no escritório dono', async () => {
    const contas = JSON.stringify([
      { id: T_NOV1, conta_contabil: '345', hist_code: '186' },
      { id: T_NOV2, conta_contabil: ' 10035 ', hist_code: '186' },
    ]);
    const n = await como(db, 'service_role', async () =>
      (await db.query<{ n: number }>(`select public.aplicar_contas_automaticas($1, $2, $3::jsonb) as n`, [ESC, S_NOV, contas])).rows[0]!.n,
    );
    expect(n).toBe(2);
    const linhas = (
      await db.query<Linha>(`select id, conta_contabil, hist_code, origem_preenchimento from public.transactions where statement_id = $1 order by ordem`, [S_NOV])
    ).rows;
    // 0043: sem origem no pedido = 'historico' (a conta que a classificação teve no último mês gerado)
    expect(linhas.map((l) => [l.conta_contabil, l.hist_code, l.origem_preenchimento])).toEqual([
      ['345', '186', 'historico'],
      ['10035', '187', 'historico'], // já tinha histórico: fica o dele
    ]);
    const deOutro = await como(db, 'service_role', async () =>
      (await db.query<{ n: number }>(`select public.aplicar_contas_automaticas($1, $2, $3::jsonb) as n`, [OUTRO, S_NOV, contas])).rows[0]!.n,
    );
    expect(deOutro).toBe(0);
  });

  it('as funções novas são só da API (service_role)', async () => {
    await expect(
      como(db, ESC, () => db.query(`select * from public.historico_contas_classificacao($1, $2)`, [ESC, A])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      como(db, ESC, () => db.query(`select public.aplicar_contas_automaticas($1, $2, '[]'::jsonb)`, [ESC, S_NOV])),
    ).rejects.toThrow(/permission denied/);
  });

  it('painel_extratos devolve o motivo de segurar e se o arquivo saiu sozinho', async () => {
    await db.exec(`
      update public.statements set auto_motivo = 'Classificação ainda sem conta: ALUGUEL (1 lançamento)' where id = '${S_NOV}';
      update public.export_files set automatico = true where statement_id = '${S_OUT}';
    `);
    const linhas = await como(db, ESC, async () =>
      (await db.query<Linha>(`select * from public.painel_extratos('2026-10-01', '2026-11-01')`)).rows,
    );
    const por = Object.fromEntries(linhas.map((l) => [l.statement_id as string, l]));
    expect(por[S_NOV]).toMatchObject({ auto_motivo: 'Classificação ainda sem conta: ALUGUEL (1 lançamento)', automatico: false });
    expect(por[S_OUT]).toMatchObject({ auto_motivo: null, automatico: true });
  });
});
