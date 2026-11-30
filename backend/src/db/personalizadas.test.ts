/**
 * Migration 0038 (Importações Personalizadas) num Postgres de verdade: quem
 * enxerga as tabelas, o salvar da Revisão e a memória de contas. Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como, contar } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111';
const OUTRO_ESC = '22222222-2222-2222-2222-222222222222';
const CLIENTE_LOGIN = '33333333-3333-3333-3333-333333333333'; // login do portal (papel cliente)
const A = 'c0000000-0000-0000-0000-00000000000a';
const B = 'c0000000-0000-0000-0000-00000000000b'; // cliente do OUTRO escritório
const IMP = 'd0000000-0000-0000-0000-0000000000a1';
const L1 = 'e0000000-0000-0000-0000-0000000000a1';
const L2 = 'e0000000-0000-0000-0000-0000000000a2';

const DADOS = `
  insert into auth.users (id, email) values
    ('${ESC}', 'escritorio@teste.test'), ('${OUTRO_ESC}', 'outro@teste.test'), ('${CLIENTE_LOGIN}', 'cliente@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values
    ('${ESC}', '${ESC}', true), ('${OUTRO_ESC}', '${OUTRO_ESC}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'LOJA ALFA', '11111111000111', '1'),
    ('${B}', '${OUTRO_ESC}', 'LOJA BETA', '22222222000122', '2');
  insert into public.personalizadas (id, owner_id, client_id, arquivo_nome, formato, mapeamento, hist_code) values
    ('${IMP}', '${ESC}', '${A}', 'despesas.xlsx', 'xlsx', '{"aba":0,"data":0,"valor":4,"historico":[1],"debito":2,"credito":3,"excluir":[]}', '186');
  insert into public.personalizada_lancamentos (id, owner_id, importacao_id, ordem, linha, data, valor, historico,
                                                descricao_debito, descricao_credito, hist_code) values
    ('${L1}', '${ESC}', '${IMP}', 0, 2, '2026-10-02', 350.00, 'NF 10', 'Energia', 'CEMIG', '186'),
    ('${L2}', '${ESC}', '${IMP}', 1, 3, '2026-10-05', 20.00, 'NF 11', 'Aluguel', 'IMOB', '186');
`;

type Mem = { lado: string; descricao: string; rotulo: string; conta: string; conferir: boolean; hits: number };

describe('migration 0038 — Importações Personalizadas', () => {
  let db: PGlite;

  const salvar = (updates: unknown[], quem = ESC, papel?: string) =>
    como(
      db,
      quem,
      async () =>
        (
          await db.query<{ n: number }>('select public.personalizada_salvar($1::uuid, $2::jsonb) as n', [
            IMP,
            JSON.stringify(updates),
          ])
        ).rows[0]!.n,
      papel,
    );

  const aprender = (rows: unknown[], cliente = A, quem = ESC) =>
    como(
      db,
      quem,
      async () =>
        (
          await db.query<{ n: number }>('select public.personalizada_aprender($1::uuid, $2::jsonb) as n', [
            cliente,
            JSON.stringify(rows),
          ])
        ).rows[0]!.n,
    );

  const memoria = async () =>
    (
      await db.query<Mem>(
        `select lado, descricao, rotulo, conta, conferir, hits from public.personalizada_memorias
          where client_id = '${A}' order by lado, descricao`,
      )
    ).rows;

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  }, 120_000);
  afterAll(async () => db?.close());

  describe('quem enxerga', () => {
    const tabelas = ['personalizadas', 'personalizada_lancamentos', 'personalizada_memorias'];

    it('o escritório dono vê os dados dele', async () => {
      await como(db, ESC, async () => {
        expect(await contar(db, 'select count(*) as n from public.personalizadas')).toBe(1);
        expect(await contar(db, 'select count(*) as n from public.personalizada_lancamentos')).toBe(2);
      });
    });

    it('outro escritório não vê nada', async () => {
      await como(db, OUTRO_ESC, async () => {
        for (const t of tabelas) expect(await contar(db, `select count(*) as n from public.${t}`), t).toBe(0);
      });
    });

    it('login de cliente não vê nada e não grava — o módulo é só do escritório', async () => {
      await como(
        db,
        CLIENTE_LOGIN,
        async () => {
          for (const t of tabelas) expect(await contar(db, `select count(*) as n from public.${t}`), t).toBe(0);
          await expect(
            db.exec(
              `insert into public.personalizada_memorias (owner_id, client_id, lado, descricao, conta)
               values ('${ESC}', '${A}', 'debito', 'X', '1')`,
            ),
          ).rejects.toThrow(/row-level security/);
        },
        'cliente',
      );
      expect(await salvar([{ id: L1, conta_debito: '9', conta_credito: '9' }], CLIENTE_LOGIN, 'cliente')).toBe(0);
    });

    it('sem login não entra', async () => {
      await como(db, null, async () => {
        await expect(db.query('select count(*) from public.personalizadas')).rejects.toThrow(/permission denied/);
      });
    });
  });

  describe('salvar a Revisão', () => {
    it('grava as duas contas, o histórico, o inativar e a origem', async () => {
      const n = await salvar([
        { id: L1, conta_debito: '4105', conta_credito: ' 2101 ', hist_code: '138', ignorado: false, origem_debito: 'manual', origem_credito: 'manual' },
        { id: L2, conta_debito: '', conta_credito: null, hist_code: '186', ignorado: true },
      ]);
      expect(n).toBe(2);
      const { rows } = await db.query(
        `select conta_debito, conta_credito, hist_code, ignorado, origem_debito, origem_credito
           from public.personalizada_lancamentos where importacao_id = '${IMP}' order by ordem`,
      );
      expect(rows).toEqual([
        { conta_debito: '4105', conta_credito: '2101', hist_code: '138', ignorado: false, origem_debito: 'manual', origem_credito: 'manual' },
        { conta_debito: null, conta_credito: null, hist_code: '186', ignorado: true, origem_debito: 'vazio', origem_credito: 'vazio' },
      ]);
    });

    it('outro escritório não grava nos lançamentos', async () => {
      expect(await salvar([{ id: L1, conta_debito: '9', conta_credito: '9' }], OUTRO_ESC)).toBe(0);
      const { rows } = await db.query(`select conta_debito from public.personalizada_lancamentos where id = '${L1}'`);
      expect(rows[0]).toEqual({ conta_debito: '4105' });
    });
  });

  describe('memória: descrição → conta, por lado', () => {
    it('cada descrição fica com a conta usada; débito e crédito separados', async () => {
      await aprender([
        { lado: 'debito', descricao: 'ENERGIA', rotulo: 'Energia', conta: '4105' },
        { lado: 'debito', descricao: 'ENERGIA', rotulo: 'Energia', conta: '4105' },
        { lado: 'credito', descricao: 'CEMIG', rotulo: 'CEMIG', conta: '2101' },
        { lado: 'credito', descricao: 'ENERGIA', rotulo: 'Energia', conta: '2999' },
      ]);
      expect(await memoria()).toEqual([
        { lado: 'credito', descricao: 'CEMIG', rotulo: 'CEMIG', conta: '2101', conferir: false, hits: 1 },
        { lado: 'credito', descricao: 'ENERGIA', rotulo: 'Energia', conta: '2999', conferir: false, hits: 1 },
        { lado: 'debito', descricao: 'ENERGIA', rotulo: 'Energia', conta: '4105', conferir: false, hits: 1 },
      ]);
    });

    it('conta corrigida: vale a nova, sem deixar a antiga pra trás', async () => {
      await aprender([{ lado: 'debito', descricao: 'ENERGIA', rotulo: 'Energia', conta: '4106' }]);
      const m = (await memoria()).filter((x) => x.lado === 'debito');
      expect(m).toEqual([{ lado: 'debito', descricao: 'ENERGIA', rotulo: 'Energia', conta: '4106', conferir: false, hits: 2 }]);
    });

    it('mesma descrição com contas diferentes na mesma planilha: fica a mais usada, marcada pra conferir', async () => {
      await aprender([
        { lado: 'debito', descricao: 'DIVERSOS', rotulo: 'Diversos', conta: '4199' },
        { lado: 'debito', descricao: 'DIVERSOS', rotulo: 'Diversos', conta: '4150' },
        { lado: 'debito', descricao: 'DIVERSOS', rotulo: 'Diversos', conta: '4199' },
      ]);
      expect((await memoria()).find((x) => x.descricao === 'DIVERSOS')).toMatchObject({ conta: '4199', conferir: true });
      // na planilha seguinte saiu com uma conta só: deixa de pedir conferência
      await aprender([{ lado: 'debito', descricao: 'DIVERSOS', rotulo: 'Diversos', conta: '4150' }]);
      expect((await memoria()).find((x) => x.descricao === 'DIVERSOS')).toMatchObject({ conta: '4150', conferir: false });
    });

    it('linha sem descrição, sem conta, com conta que não é número ou lado estranho não entra', async () => {
      const antes = (await memoria()).length;
      await aprender([
        { lado: 'debito', descricao: '  ', rotulo: '', conta: '4105' },
        { lado: 'debito', descricao: 'INTERNET', rotulo: 'Internet', conta: '' },
        { lado: 'debito', descricao: 'INTERNET', rotulo: 'Internet', conta: '41a5' },
        { lado: 'banco', descricao: 'INTERNET', rotulo: 'Internet', conta: '4105' },
      ]);
      expect((await memoria()).length).toBe(antes);
    });

    it('cliente de outro escritório: não aprende nada', async () => {
      expect(await aprender([{ lado: 'debito', descricao: 'X', rotulo: 'X', conta: '1' }], B)).toBe(0);
      expect(await contar(db, `select count(*) as n from public.personalizada_memorias where client_id = '${B}'`)).toBe(0);
    });
  });

  it('excluir a importação leva os lançamentos junto; a memória do cliente fica', async () => {
    await como(db, ESC, async () => {
      await db.exec(`delete from public.personalizadas where id = '${IMP}'`);
    });
    expect(await contar(db, 'select count(*) as n from public.personalizada_lancamentos')).toBe(0);
    expect(await contar(db, `select count(*) as n from public.personalizada_memorias where client_id = '${A}'`)).toBeGreaterThan(0);
  });

  it('não encosta no extrato de banco: nenhuma coluna nova em statements, transactions, clients ou mapping_rules', async () => {
    const { rows } = await db.query<{ c: string }>(
      `select table_name || '.' || column_name as c from information_schema.columns
        where table_schema = 'public' and table_name in ('statements', 'transactions', 'clients', 'mapping_rules')
          and (column_name like '%debito%' or column_name like '%credito%' or column_name like '%despesa%' or column_name like '%personaliz%')`,
    );
    expect(rows.filter((r) => !/total_(debito|credito)/.test(r.c))).toEqual([]);
  });
});
