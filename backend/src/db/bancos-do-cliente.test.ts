/**
 * Migration 0046 (conta contábil de cada banco da empresa, coluna Banco da
 * Nova importação Excel) num Postgres de verdade. Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111';
const OUTRO = '22222222-2222-2222-2222-222222222222'; // outro escritório
const CLIENTE = '33333333-3333-3333-3333-333333333333'; // login do portal do cliente
const A = 'c0000000-0000-0000-0000-00000000000a';
const X = 'c0000000-0000-0000-0000-00000000000f'; // empresa do outro escritório

const DADOS = `
  insert into auth.users (id, email) values ('${ESC}', 'esc@teste.test'), ('${OUTRO}', 'outro@teste.test'), ('${CLIENTE}', 'cli@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values ('${ESC}', '${ESC}', true), ('${OUTRO}', '${OUTRO}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'ALFA MODAS LTDA', '11222333000144', '105'),
    ('${X}', '${OUTRO}', 'XIS LTDA', '33444555000166', '7');
`;

describe('migration 0046 — bancos do cliente', () => {
  let db: PGlite;
  const guardar = (quem: string, owner: string, client: string, conta: string, papel?: string) =>
    como(
      db,
      quem,
      () =>
        db.query(
          `insert into public.cliente_bancos (client_id, chave, owner_id, nome, conta_contabil) values ($1, 'nubank', $2, 'Nubank', $3)
           on conflict (client_id, chave) do update set conta_contabil = excluded.conta_contabil`,
          [client, owner, conta],
        ),
      papel,
    );
  const ver = (quem: string | null, papel?: string) =>
    como(db, quem, async () => (await db.query(`select chave, conta_contabil from public.cliente_bancos`)).rows, papel);

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  }, 120_000);
  afterAll(async () => db?.close());

  it('a equipe guarda a conta e informar de novo troca', async () => {
    await guardar(ESC, ESC, A, '10002');
    await guardar(ESC, ESC, A, '10003');
    expect(await ver(ESC)).toEqual([{ chave: 'nubank', conta_contabil: '10003' }]);
  });

  it('empresa de outro escritório, outro escritório, login de cliente e anônimo: não', async () => {
    await expect(guardar(ESC, ESC, X, '1')).rejects.toThrow(/row-level security/);
    await expect(guardar(ESC, OUTRO, X, '1')).rejects.toThrow(/row-level security/);
    await expect(guardar(CLIENTE, ESC, A, '1', 'cliente')).rejects.toThrow(/row-level security/);
    expect(await ver(OUTRO)).toEqual([]);
    expect(await ver(CLIENTE, 'cliente')).toEqual([]);
    await expect(ver(null)).rejects.toThrow(/permission denied/);
  });

  it('a conta é só número', async () => {
    await expect(guardar(ESC, ESC, A, '10.002')).rejects.toThrow(/check/);
  });

  it('0047: banco no lançamento, contas no extrato e a origem "transferencia"', async () => {
    const st = 'd0000000-0000-0000-0000-000000000001';
    await db.exec(`insert into public.statements (id, owner_id, client_id, arquivo_nome, formato, status, bancos) values ('${st}', '${ESC}', '${A}', 'a.xlsx', 'xlsx', 'revisao', '[{"nome":"Nubank","conta":"8"}]')`);
    const por = (origem: string) =>
      como(db, ESC, () =>
        db.query(`insert into public.transactions (owner_id, statement_id, ordem, data, descricao_raw, valor, direction, banco, origem_preenchimento) values ('${ESC}', '${st}', 0, '2026-11-01', 'X', 1, 'saida', 'Nubank', '${origem}')`),
      );
    await por('transferencia');
    await expect(por('outra')).rejects.toThrow(/origem_preenchimento/);
    await expect(db.exec(`update public.statements set bancos = '{}' where id = '${st}'`)).rejects.toThrow();
  });
});
