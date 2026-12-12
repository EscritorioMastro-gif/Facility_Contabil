/**
 * Migration 0043 (planos de contas dos clientes + origem da conta) num
 * Postgres de verdade. Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111';
const OUTRO = '22222222-2222-2222-2222-222222222222';
const A = 'c0000000-0000-0000-0000-00000000000a';
const B = 'c0000000-0000-0000-0000-00000000000b'; // de OUTRO
const S = 'd0000000-0000-0000-0000-000000000001';
const T1 = 'a0000000-0000-0000-0000-000000000001';
const T2 = 'a0000000-0000-0000-0000-000000000002';
const T3 = 'a0000000-0000-0000-0000-000000000003';

const DADOS = `
  insert into auth.users (id, email) values ('${ESC}', 'esc@teste.test'), ('${OUTRO}', 'outro@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values ('${ESC}', '${ESC}', true), ('${OUTRO}', '${OUTRO}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'ALFA MODAS LTDA', '11222333000144', '105'),
    ('${B}', '${OUTRO}', 'BETA LTDA', '55666777000188', '7');
  insert into public.statements (id, owner_id, client_id, arquivo_nome, formato, status, origem_modulo, period_start, period_end, banco_conta_contabil) values
    ('${S}', '${ESC}', '${A}', 'nov.ofx', 'ofx', 'revisao', 'classificacao', '2026-11-01', '2026-11-30', '10002');
  insert into public.transactions (id, owner_id, statement_id, ordem, data, valor, direction, descricao_raw, conta_contabil, hist_code, ignorado) values
    ('${T1}', '${ESC}', '${S}', 0, '2026-11-05', 900, 'saida', 'ENERGIA', null, null, false),
    ('${T2}', '${ESC}', '${S}', 1, '2026-11-06', 100, 'saida', 'ALUGUEL', null, null, false),
    ('${T3}', '${ESC}', '${S}', 2, '2026-11-07', 100, 'saida', 'OUTRA', null, null, false);
`;

type Linha = Record<string, unknown>;
const PLANO = JSON.stringify([
  { cod: '100', classif: '4.2.2.04', nome: 'DESPESAS GERAIS', sintetica: true },
  { cod: '101', classif: '4.2.2.04.000001', nome: ' ENERGIA ELÉTRICA ', sintetica: false },
  { cod: '', classif: '4.2.2.04.000002', nome: 'SEM CÓDIGO', sintetica: false },
]);

describe('migration 0043 — planos de contas e origem da conta', () => {
  let db: PGlite;
  const gravar = (owner: string, client: string, contas = PLANO, marca = '1000|2026-12-01') =>
    como(db, 'service_role', async () =>
      (
        await db.query<{ n: number }>(`select public.gravar_plano_contas($1, $2, $3, $4, $5, $6::jsonb) as n`, [
          owner,
          client,
          '11222333000144',
          'ALFA - Plano de Contas.pdf',
          marca,
          contas,
        ])
      ).rows[0]!.n,
    );
  const linhas = () =>
    db.query<Linha>(`select id, conta_contabil, origem_preenchimento, origem_detalhe from public.transactions where statement_id = $1 order by ordem`, [S]).then((r) => r.rows);

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  });
  afterAll(async () => {
    await db.close();
  });

  it('gravar_plano_contas: grava as contas (sem as incompletas) e anota de onde veio', async () => {
    expect(await gravar(ESC, A)).toBe(2);
    const contas = (await db.query<Linha>(`select cod, classif, nome, sintetica from public.planos_contas where client_id = $1 order by cod`, [A])).rows;
    expect(contas).toEqual([
      { cod: '100', classif: '4.2.2.04', nome: 'DESPESAS GERAIS', sintetica: true },
      { cod: '101', classif: '4.2.2.04.000001', nome: 'ENERGIA ELÉTRICA', sintetica: false },
    ]);
    expect((await db.query<Linha>(`select marca, contas, arquivo from public.planos_contas_recebidos where client_id = $1`, [A])).rows).toEqual([
      { marca: '1000|2026-12-01', contas: 2, arquivo: 'ALFA - Plano de Contas.pdf' },
    ]);
  });

  it('plano novo troca o antigo inteiro', async () => {
    const novo = JSON.stringify([{ cod: '7', classif: '1.1.1.01.000001', nome: 'CAIXA', sintetica: false }]);
    expect(await gravar(ESC, A, novo, '2000|2026-12-12')).toBe(1);
    expect((await db.query<Linha>(`select cod from public.planos_contas where client_id = $1`, [A])).rows).toEqual([{ cod: '7' }]);
    expect((await db.query<Linha>(`select marca, contas from public.planos_contas_recebidos where client_id = $1`, [A])).rows).toEqual([
      { marca: '2000|2026-12-12', contas: 1 },
    ]);
  });

  it('cliente de outro escritório não grava; login comum não lê nem grava', async () => {
    await expect(gravar(ESC, B)).rejects.toThrow(/outro escritório/);
    await expect(como(db, ESC, () => db.query(`select * from public.planos_contas`))).rejects.toThrow(/permission denied/);
    await expect(como(db, ESC, () => db.query(`select * from public.planos_contas_recebidos`))).rejects.toThrow(/permission denied/);
    await expect(
      como(db, ESC, () => db.query(`select public.gravar_plano_contas($1, $2, '', '', '', '[]'::jsonb)`, [ESC, A])),
    ).rejects.toThrow(/permission denied/);
  });

  it('aplicar_contas_automaticas: grava a origem (mês anterior ou padrão) e a explicação', async () => {
    const contas = JSON.stringify([
      { id: T1, conta_contabil: '101', hist_code: '186', origem: 'padrao', detalhe: 'Conta 101 ENERGIA ELÉTRICA (4.2.2.04.000001): 3 de 3 empresas usam essa conta' },
      { id: T2, conta_contabil: '345', hist_code: '186', detalhe: 'Conta 345 do último mês gerado (10/2026)' },
      { id: T3, conta_contabil: '999', hist_code: '186', origem: 'manual' }, // origem que não é do sistema → mês anterior
    ]);
    const n = await como(db, 'service_role', async () =>
      (await db.query<{ n: number }>(`select public.aplicar_contas_automaticas($1, $2, $3::jsonb) as n`, [ESC, S, contas])).rows[0]!.n,
    );
    expect(n).toBe(3);
    expect((await linhas()).map((l) => [l.conta_contabil, l.origem_preenchimento, l.origem_detalhe])).toEqual([
      ['101', 'padrao', 'Conta 101 ENERGIA ELÉTRICA (4.2.2.04.000001): 3 de 3 empresas usam essa conta'],
      ['345', 'historico', 'Conta 345 do último mês gerado (10/2026)'],
      ['999', 'historico', null],
    ]);
  });

  it('update_transactions_bulk: o escritório trocou a conta (origem muda) → a explicação some; só o histórico → fica', async () => {
    const updates = JSON.stringify([
      { id: T1, conta_contabil: '102', hist_code: '186', hist_complemento: '', ignorado: false, origem_preenchimento: 'manual' },
      { id: T2, conta_contabil: '345', hist_code: '190', hist_complemento: 'x', ignorado: false, origem_preenchimento: 'historico' },
    ]);
    const n = await como(db, ESC, async () =>
      (await db.query<{ n: number }>(`select public.update_transactions_bulk($1, $2::jsonb) as n`, [S, updates])).rows[0]!.n,
    );
    expect(n).toBe(2);
    const [t1, t2] = await linhas();
    expect([t1!.conta_contabil, t1!.origem_preenchimento, t1!.origem_detalhe]).toEqual(['102', 'manual', null]);
    expect([t2!.origem_preenchimento, t2!.origem_detalhe]).toEqual(['historico', 'Conta 345 do último mês gerado (10/2026)']);
  });

  it('origem fora da lista não entra', async () => {
    await expect(db.exec(`update public.transactions set origem_preenchimento = 'qualquer' where id = '${T3}'`)).rejects.toThrow(/origem_preenchimento_check/);
  });
});
