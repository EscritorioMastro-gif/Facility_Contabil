/**
 * Migration 0036 (várias contas — despesa × fornecedor) num Postgres de
 * verdade: a lista no cadastro e a conta da despesa no salvar da Revisão.
 * Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111';
const OUTRO_ESC = '22222222-2222-2222-2222-222222222222';
const A = 'c0000000-0000-0000-0000-00000000000a';
const S = 'd0000000-0000-0000-0000-0000000000a1';
const T1 = 'e0000000-0000-0000-0000-0000000000a1';
const T2 = 'e0000000-0000-0000-0000-0000000000a2';

const DADOS = `
  insert into auth.users (id, email) values ('${ESC}', 'escritorio@teste.test'), ('${OUTRO_ESC}', 'outro@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values
    ('${ESC}', '${ESC}', true), ('${OUTRO_ESC}', '${OUTRO_ESC}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'LOJA ALFA', '11111111000111', '1');
  insert into public.statements (id, owner_id, client_id, arquivo_nome, formato, status, excel_mapeamento) values
    ('${S}', '${ESC}', '${A}', 'despesas.xlsx', 'xlsx', 'revisao',
     '{"aba":0,"data":0,"valor":4,"historico":[1],"despesa":2,"fornecedor":3,"excluir":[]}');
  insert into public.transactions (id, owner_id, statement_id, ordem, data, valor, direction, descricao_raw,
                                   conta_despesa, planilha_despesa, planilha_fornecedor) values
    ('${T1}', '${ESC}', '${S}', 0, '2026-08-05', 350.00, 'saida', 'NF 10', '4105', 'Energia', 'CEMIG'),
    ('${T2}', '${ESC}', '${S}', 1, '2026-08-06', 20.00, 'saida', 'NF 11', '4110', 'Aluguel', 'IMOBILIARIA');
`;

describe('migration 0036 — várias contas (despesa × fornecedor)', () => {
  let db: PGlite;

  const salvar = (updates: unknown[], quem = ESC) =>
    como(
      db,
      quem,
      async () =>
        (
          await db.query<{ n: number }>('select public.update_transactions_bulk($1::uuid, $2::jsonb) as n', [
            S,
            JSON.stringify(updates),
          ])
        ).rows[0]!.n,
    );

  const linha = async (id: string) =>
    (
      await db.query<{ conta_contabil: string | null; conta_despesa: string | null; hist_code: string | null }>(
        `select conta_contabil, conta_despesa, hist_code from public.transactions where id = '${id}'`,
      )
    ).rows[0]!;

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  }, 120_000);
  afterAll(async () => db?.close());

  it('cliente nasce com a lista vazia; a lista tem que ser uma lista', async () => {
    const { rows } = await db.query<{ contas_despesa: unknown }>(
      `select contas_despesa from public.clients where id = '${A}'`,
    );
    expect(rows[0]!.contas_despesa).toEqual([]);
    await expect(
      db.exec(`update public.clients set contas_despesa = '{"conta":"1"}' where id = '${A}'`),
    ).rejects.toThrow(/clients_contas_despesa_lista/);
    await db.exec(
      `update public.clients set contas_despesa = '[{"conta":"4105","nome":"Energia"}]' where id = '${A}'`,
    );
  });

  it('salvar a Revisão grava a conta da despesa junto com a do fornecedor', async () => {
    const n = await salvar([{ id: T1, conta_contabil: '2101', conta_despesa: '4120', hist_code: '186', hist_complemento: '' }]);
    expect(n).toBe(1);
    expect(await linha(T1)).toEqual({ conta_contabil: '2101', conta_despesa: '4120', hist_code: '186' });
  });

  it('sem o campo no pedido (tela antiga aberta), a conta da despesa fica como está', async () => {
    await salvar([{ id: T2, conta_contabil: '2105', hist_code: '186', hist_complemento: '' }]);
    expect(await linha(T2)).toEqual({ conta_contabil: '2105', conta_despesa: '4110', hist_code: '186' });
  });

  it('campo vazio limpa a despesa (fica pendente na Revisão)', async () => {
    await salvar([{ id: T2, conta_contabil: '2105', conta_despesa: '', hist_code: '186', hist_complemento: '' }]);
    expect((await linha(T2)).conta_despesa).toBeNull();
  });

  it('outro escritório não grava nos lançamentos', async () => {
    expect(await salvar([{ id: T1, conta_contabil: '9', conta_despesa: '9' }], OUTRO_ESC)).toBe(0);
    expect(await linha(T1)).toMatchObject({ conta_contabil: '2101', conta_despesa: '4120' });
  });
});
