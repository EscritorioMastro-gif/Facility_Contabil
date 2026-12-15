/**
 * Migration 0044 (marcação do mês no Painel: sem movimento / outro sistema)
 * num Postgres de verdade. Dados fictícios.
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

type Linha = Record<string, unknown>;

describe('migration 0044 — marcação do mês (sem movimento / outro sistema)', () => {
  let db: PGlite;
  const marcar = (quem: string, owner: string, client: string, comp = '2026-11-01', motivo = 'sem_movimento', papel?: string) =>
    como(
      db,
      quem,
      () =>
        db.query(
          `insert into public.painel_marcacoes (owner_id, client_id, competencia, motivo, observacao, marcado_por)
           values ($1, $2, $3, $4, 'empresa parada', $5)`,
          [owner, client, comp, motivo, quem],
        ),
      papel,
    );
  const ver = (quem: string | null, papel?: string) =>
    como(db, quem, async () => (await db.query<Linha>(`select client_id, motivo from public.painel_marcacoes`)).rows, papel);

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  });
  afterAll(async () => {
    await db.close();
  });

  it('a equipe marca empresa do escritório e vê a marcação', async () => {
    await marcar(ESC, ESC, A);
    expect(await ver(ESC)).toEqual([{ client_id: A, motivo: 'sem_movimento' }]);
  });

  it('um mês, uma marcação: marcar de novo troca (upsert pela chave)', async () => {
    await expect(marcar(ESC, ESC, A)).rejects.toThrow(/duplicate key|painel_marcacoes_pkey/);
    await como(db, ESC, () =>
      db.query(
        `insert into public.painel_marcacoes (owner_id, client_id, competencia, motivo) values ($1, $2, '2026-11-01', 'outro_sistema')
         on conflict (client_id, competencia) do update set motivo = excluded.motivo`,
        [ESC, A],
      ),
    );
    expect(await ver(ESC)).toEqual([{ client_id: A, motivo: 'outro_sistema' }]);
  });

  it('empresa de outro escritório, outro escritório, login de cliente e anônimo: não', async () => {
    await expect(marcar(ESC, ESC, X)).rejects.toThrow(/row-level security/);
    await expect(marcar(ESC, OUTRO, X)).rejects.toThrow(/row-level security/);
    expect(await ver(OUTRO)).toEqual([]);
    expect(await ver(CLIENTE, 'cliente')).toEqual([]);
    await expect(marcar(CLIENTE, ESC, A, '2026-10-01', 'sem_movimento', 'cliente')).rejects.toThrow(/row-level security/);
    await expect(ver(null)).rejects.toThrow(/permission denied/);
  });

  it('o mês é sempre o dia 1 e o motivo só os dois', async () => {
    await expect(marcar(ESC, ESC, A, '2026-10-15')).rejects.toThrow(/check/);
    await expect(marcar(ESC, ESC, A, '2026-10-01', 'qualquer')).rejects.toThrow(/check/);
  });

  it('desmarcar apaga; outro escritório não apaga', async () => {
    const apagadoPeloOutro = await como(db, OUTRO, () => db.query(`delete from public.painel_marcacoes where client_id = $1`, [A]));
    expect(apagadoPeloOutro.affectedRows).toBe(0);
    const apagado = await como(db, ESC, () => db.query(`delete from public.painel_marcacoes where client_id = $1`, [A]));
    expect(apagado.affectedRows).toBe(1);
    expect(await ver(ESC)).toEqual([]);
  });
});
