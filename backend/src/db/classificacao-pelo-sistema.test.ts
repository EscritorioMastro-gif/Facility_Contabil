/**
 * Migration 0040 (o sistema classifica aplicação, resgate, rendimento e
 * transferência entre contas) num Postgres de verdade. Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como, contar } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111'; // conta principal (administra)
const CLI = '33333333-3333-3333-3333-333333333333'; // login de cliente (portal)
const A = 'c0000000-0000-0000-0000-00000000000a';
const S1 = 'd0000000-0000-0000-0000-000000000001'; // conta 1111 (aprovado e gerado)
const S2 = 'd0000000-0000-0000-0000-000000000002'; // conta 2222 (chega depois)
const S3 = 'd0000000-0000-0000-0000-000000000003'; // mesma conta 1111, outro mês
const K_FORN = 'f0000000-0000-0000-0000-0000000000a1';
const K_SERV = 'f0000000-0000-0000-0000-0000000000a2';
const T_APL = 'e0000000-0000-0000-0000-000000000001';
const T_RES = 'e0000000-0000-0000-0000-000000000002';
const T_REND = 'e0000000-0000-0000-0000-000000000003';
const T_ENVIO = 'e0000000-0000-0000-0000-000000000004'; // saída para a conta 2222 (aprovada FORNECEDORES)
const T_SEM_PAR = 'e0000000-0000-0000-0000-000000000005';
const T_OUTRA = 'e0000000-0000-0000-0000-000000000006'; // saída de 700 sem CNPJ (o cliente escolhe transferência)
const T_CHEGADA = 'e0000000-0000-0000-0000-000000000011'; // entrada na 2222 (par de T_ENVIO)
const T_CPF = 'e0000000-0000-0000-0000-000000000012'; // mesmo valor, mas com CPF de outra pessoa
const T_700 = 'e0000000-0000-0000-0000-000000000013'; // entrada de 700 (par de T_OUTRA)
const T_MESMA_CONTA = 'e0000000-0000-0000-0000-000000000021';

const DADOS = `
  insert into auth.users (id, email) values ('${ESC}', 'escritorio@teste.test'), ('${CLI}', 'cliente@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values ('${ESC}', '${ESC}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'LOJA ALFA COMERCIO LTDA', '11222333000144', '1');
  insert into public.classificacoes (id, owner_id, client_id, direction, nome) values
    ('${K_FORN}', '${ESC}', '${A}', 'saida', 'FORNECEDORES'),
    ('${K_SERV}', '${ESC}', '${A}', 'entrada', 'SERVIÇOS PRESTADOS');
  insert into public.classificacoes_gerais (owner_id, direction, nome) values
    ('${ESC}', 'saida', 'APLICAÇÃO FINANCEIRA'), ('${ESC}', 'entrada', 'RESGATE FINANCEIRO');
  insert into public.statements (id, owner_id, client_id, arquivo_nome, formato, status, origem_modulo, conta_chave) values
    ('${S1}', '${ESC}', '${A}', 'itau-out.ofx', 'ofx', 'classificacao', 'classificacao', '1111'),
    ('${S2}', '${ESC}', '${A}', 'c6-out.ofx', 'ofx', 'classificacao', 'classificacao', '2222'),
    ('${S3}', '${ESC}', '${A}', 'itau-nov.ofx', 'ofx', 'classificacao', 'classificacao', '1111');
  insert into public.transactions (id, owner_id, statement_id, ordem, data, valor, direction, descricao_raw, classificacao_id) values
    ('${T_APL}', '${ESC}', '${S1}', 0, '2026-10-01', 1500.00, 'saida', 'APL APLIC AUT MAIS', null),
    ('${T_RES}', '${ESC}', '${S1}', 1, '2026-10-02', 800.00, 'entrada', 'RES APLIC AUT MAIS', '${K_SERV}'),
    ('${T_REND}', '${ESC}', '${S1}', 2, '2026-10-02', 0.37, 'entrada', 'REND PAGO APLIC AUT MAIS 001234', null),
    ('${T_ENVIO}', '${ESC}', '${S1}', 3, '2026-10-09', 500.00, 'saida', 'PIX ENVIADO 11.222.333/0001-44 LOJA ALFA', '${K_FORN}'),
    ('${T_SEM_PAR}', '${ESC}', '${S1}', 4, '2026-10-20', 1234.56, 'entrada', 'TED RECEBIDA', null),
    ('${T_OUTRA}', '${ESC}', '${S1}', 5, '2026-10-21', 700.00, 'saida', 'PIX ENVIADO', null);
`;

// o extrato da outra conta chega depois (e o da mesma conta, de outro mês)
const SEGUNDO = `
  insert into public.transactions (id, owner_id, statement_id, ordem, data, valor, direction, descricao_raw, classificacao_id) values
    ('${T_CPF}', '${ESC}', '${S2}', 0, '2026-10-09', 500.00, 'entrada', 'PIX RECEBIDO 123.456.789-09 FULANO', null),
    ('${T_CHEGADA}', '${ESC}', '${S2}', 1, '2026-10-13', 500.00, 'entrada', 'PIX RECEBIDO LOJA ALFA COMERCIO', null),
    ('${T_700}', '${ESC}', '${S2}', 2, '2026-10-22', 700.00, 'entrada', 'PIX RECEBIDO', null);
  insert into public.transactions (id, owner_id, statement_id, ordem, data, valor, direction, descricao_raw) values
    ('${T_MESMA_CONTA}', '${ESC}', '${S3}', 0, '2026-10-21', 700.00, 'entrada', 'PIX RECEBIDO');
`;

type Lanc = {
  classificacao_id: string | null;
  regra_sistema: string | null;
  transferencia_par_id: string | null;
  sistema_antes_id: string | null;
  sistema_alterou_em: string | null;
  nome: string | null;
};

describe('migration 0040 — o sistema classifica aplicação, resgate, rendimento e transferência', () => {
  let db: PGlite;
  const lanc = async (id: string) =>
    (
      await db.query<Lanc>(
        `select t.classificacao_id, t.regra_sistema, t.transferencia_par_id, t.sistema_antes_id,
                t.sistema_alterou_em, c.nome
           from public.transactions t left join public.classificacoes c on c.id = t.classificacao_id
          where t.id = $1`,
        [id],
      )
    ).rows[0]!;
  const sistema = (stmt: string, sub: string = ESC) =>
    como(db, sub, async () =>
      (await db.query<{ r: { aplicacoes: number; transferencias: number } }>(
        `select public.classificar_pelo_sistema($1) as r`,
        [stmt],
      )).rows[0]!.r,
    );
  const peloPortal = (stmt: string, id: string, k: string | null) =>
    como(db, 'service_role', () =>
      db.query(`select public.update_transactions_classificacao_portal($1, $2::jsonb)`, [
        stmt,
        JSON.stringify([{ id, classificacao_id: k }]),
      ]),
    );
  const escolher = (id: string, gravar = true) =>
    como(db, 'service_role', async () =>
      (await db.query<{ r: { ok: boolean; mensagem?: string; par?: string } }>(
        `select public.escolher_transferencia($1, $2) as r`,
        [id, gravar],
      )).rows[0]!.r,
    );

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
    // o cliente aprova o 1º extrato (T_ENVIO como FORNECEDORES) e o escritório já gerou o arquivo
    await como(db, 'service_role', () =>
      db.query(`select public.aprovar_classificacao($1, $2, 'cliente@teste.test', '200.150.10.20')`, [S1, CLI]),
    );
    await db.exec(`update public.statements set status = 'gerado' where id = '${S1}'`);
  }, 120_000);
  afterAll(async () => db?.close());

  describe('regras puras', () => {
    it.each([
      ['APL APLIC AUT MAIS', 'saida', 'aplicacao'],
      ['RES APLIC AUT MAIS', 'entrada', 'resgate'],
      ['BB Rende Fácil', 'saida', 'aplicacao'],
      ['BB Rende Fácil Rende Facil', 'entrada', 'resgate'],
      ['APLIC.INVEST FACIL', 'saida', 'aplicacao'],
      ['RESGATE INVEST FACIL', 'entrada', 'resgate'],
      ['Aplicação RDB - Transferência de saída', 'saida', 'aplicacao'],
      ['RESGATE RDC', 'entrada', 'resgate'],
      ['REND PAGO APLIC AUT MAIS 000123', 'entrada', 'rendimento'],
      ['RENTAB.INVEST FACILCRED*', 'entrada', 'rendimento'],
      ['Rendimento líquido de ContaMax', 'entrada', 'rendimento'],
      ['RENDIMENTOS DE APLICAÇÕES AUTOMÁTICAS', 'entrada', 'rendimento'],
    ])('%s (%s) → %s', async (desc, dir, esperado) => {
      const r = await db.query<{ r: string | null }>(`select public.regra_aplicacao($1, $2) as r`, [desc, dir]);
      expect(r.rows[0]!.r).toBe(esperado);
    });

    it.each([
      ['APL APLIC AUT MAIS', 'entrada'],
      ['RES APLIC AUT MAIS', 'saida'],
      ['PIX RESGATE CONSORCIO', 'entrada'],
      ['APLICACAO EM CDB', 'saida'],
      ['RENDIMENTO', 'entrada'],
      ['PIX ENVIADO JOAO APLIC AUT MAIS', 'saida'],
    ])('não marca %s (%s)', async (desc, dir) => {
      const r = await db.query<{ r: string | null }>(`select public.regra_aplicacao($1, $2) as r`, [desc, dir]);
      expect(r.rows[0]!.r).toBeNull();
    });

    it('dias úteis pulam fim de semana e feriado nacional fixo', async () => {
      const r = await db.query<{ a: string; b: string; c: string; d: string }>(`
        select public.dia_util_mais('2026-10-09', 2)::text as a,   -- sex + 2 (seg 12/10 feriado) → qua 14
               public.dia_util_mais('2026-11-19', 2)::text as b,   -- qui + 2 (sex 20/11 feriado) → ter 24
               public.dia_util_mais('2026-10-13', -2)::text as c,  -- ter − 2 (seg feriado) → qui 08
               public.dia_util_mais('2026-10-07', 0)::text as d`);
      expect(r.rows[0]).toEqual({ a: '2026-10-14', b: '2026-11-24', c: '2026-10-08', d: '2026-10-07' });
    });

    it.each([
      ['PIX ENVIADO 11.222.333/0001-44', true],
      ['TED 11 222 333 LOJA', true],
      ['TRANSF 11222333000144', true],
      ['PIX RECEBIDO LOJA ALFA COMERCIO', true],
      ['PIX RECEBIDO LOJA ALFA COMERCIO 123.456.789-09', false],
      ['PIX RECEBIDO LOJA ALFA COMERCIO 99.888.777/0001-66', false],
      ['PIX RECEBIDO LOJA', false],
      ['PIX RECEBIDO 99.888.777/0001-66', false],
    ])('%s é da própria empresa? %s', async (desc, esperado) => {
      const r = await db.query<{ r: boolean }>(
        `select public.descricao_da_propria_empresa($1, '11222333000144', 'LOJA ALFA COMERCIO LTDA') as r`,
        [desc],
      );
      expect(r.rows[0]!.r).toBe(esperado);
    });
  });

  describe('1º extrato: aplicação, resgate e rendimento', () => {
    it('classifica pelos termos do banco, mesmo o que o cliente já tinha classificado', async () => {
      const r = await sistema(S1);
      expect(r).toEqual({ aplicacoes: 3, transferencias: 0 });
      expect(await lanc(T_APL)).toMatchObject({ regra_sistema: 'aplicacao', nome: 'APLICAÇÃO FINANCEIRA' });
      expect(await lanc(T_RES)).toMatchObject({
        regra_sistema: 'resgate',
        nome: 'RESGATE FINANCEIRO',
        sistema_antes_id: K_SERV,
      });
      expect(await lanc(T_REND)).toMatchObject({ regra_sistema: 'rendimento', nome: 'RENDIMENTO LÍQUIDO' });
      // sem outra conta, nada de transferência
      expect((await lanc(T_ENVIO)).regra_sistema).toBeNull();
    });

    it('a classificação da empresa aponta pro item da lista geral (que ganhou a marca do sistema)', async () => {
      expect(
        await contar(
          db,
          `select count(*) as n from public.classificacoes c join public.classificacoes_gerais g on g.id = c.geral_id
            where c.client_id = '${A}' and g.regra_sistema in ('aplicacao','resgate','rendimento')`,
        ),
      ).toBe(3);
      // não duplica a lista geral que já existia
      expect(await contar(db, `select count(*) as n from public.classificacoes_gerais where nome = 'APLICAÇÃO FINANCEIRA'`)).toBe(1);
    });

    it('rodar de novo não muda nada', async () => {
      expect(await sistema(S1)).toEqual({ aplicacoes: 0, transferencias: 0 });
    });
  });

  describe('2º extrato (outra conta): transferência entre contas', () => {
    beforeAll(async () => {
      await db.exec(SEGUNDO);
    });

    it('casa a saída aprovada com a entrada até 2 dias úteis depois, e não a de CPF de outra pessoa', async () => {
      const r = await sistema(S2);
      expect(r).toEqual({ aplicacoes: 0, transferencias: 1 });
      const envio = await lanc(T_ENVIO);
      const chegada = await lanc(T_CHEGADA);
      expect(envio).toMatchObject({
        regra_sistema: 'transferencia',
        transferencia_par_id: T_CHEGADA,
        nome: 'TRANSFERÊNCIA ENTRE CONTAS',
        sistema_antes_id: K_FORN, // o que o cliente tinha aprovado fica guardado
      });
      expect(envio.sistema_alterou_em).not.toBeNull();
      expect(chegada).toMatchObject({ regra_sistema: 'transferencia', transferencia_par_id: T_ENVIO, sistema_antes_id: null });
      expect(chegada.sistema_alterou_em).toBeNull();
      expect((await lanc(T_CPF)).regra_sistema).toBeNull();
      // 700 sem CNPJ/nome da empresa: o sistema sozinho não casa
      expect((await lanc(T_700)).regra_sistema).toBeNull();
    });

    it('o extrato antigo (já gerado) fica com aviso pro escritório e como alterado após aprovação', async () => {
      const s = await db.query<{ sistema_alterou_em: string | null; classificacao_alterada_em: string | null }>(
        `select sistema_alterou_em, classificacao_alterada_em from public.statements where id = '${S1}'`,
      );
      expect(s.rows[0]!.sistema_alterou_em).not.toBeNull();
      expect(s.rows[0]!.classificacao_alterada_em).not.toBeNull();
      const s2 = await db.query<{ sistema_alterou_em: string | null }>(
        `select sistema_alterou_em from public.statements where id = '${S2}'`,
      );
      expect(s2.rows[0]!.sistema_alterou_em).toBeNull();
    });

    it('o cliente não troca o que o sistema marcou', async () => {
      await expect(peloPortal(S1, T_RES, K_SERV)).rejects.toThrow(/classificado pelo sistema/);
      await expect(peloPortal(S2, T_CHEGADA, null)).rejects.toThrow(/classificado pelo sistema/);
      expect((await lanc(T_CHEGADA)).regra_sistema).toBe('transferencia');
    });

    it('ninguém de fora marca nem desmarca (escritório e portal)', async () => {
      await expect(
        como(db, ESC, () => db.query(`update public.transactions set regra_sistema = null where id = $1`, [T_APL])),
      ).rejects.toThrow(/Só o sistema/);
      await expect(
        como(db, 'service_role', () =>
          db.query(`update public.transactions set transferencia_par_id = null where id = $1`, [T_ENVIO]),
        ),
      ).rejects.toThrow(/Só o sistema/);
      await expect(
        como(db, ESC, () => db.query(`select public.escolher_transferencia($1)`, [T_OUTRA])),
      ).rejects.toThrow(/permission denied/);
    });

    it('o portal não põe "transferência entre contas" direto num lançamento', async () => {
      const k = (await lanc(T_ENVIO)).classificacao_id!;
      await expect(peloPortal(S1, T_OUTRA, k)).rejects.toThrow(/contrapartida/);
    });

    it('a memória não sugere o que o sistema marcou', async () => {
      const r = await como(db, ESC, () =>
        db.query<{ m: unknown[] }>(`select public.memoria_classificacao($1, $2) as m`, [
          A,
          ['PIX RECEBIDO LOJA ALFA COMERCIO', 'APL APLIC AUT MAIS', 'PIX ENVIADO 11.222.333/0001-44 LOJA ALFA'],
        ]),
      );
      expect(r.rows[0]!.m).toEqual([]);
    });
  });

  describe('o cliente escolhe transferência entre contas', () => {
    it('sem contrapartida: mensagem com valor, período e as contas onde procurou', async () => {
      const r = await escolher(T_SEM_PAR);
      expect(r.ok).toBe(false);
      expect(r.mensagem).toContain('uma saída de R$ 1.234,56 entre 16/10 e 20/10');
      expect(r.mensagem).toContain('conta 2222');
      expect(r.mensagem).not.toContain('conta 1111');
      expect((await lanc(T_SEM_PAR)).regra_sistema).toBeNull();
    });

    it('lançamento marcado pelo sistema não troca', async () => {
      expect((await escolher(T_APL)).ok).toBe(false);
    });

    it('com contrapartida (mesmo sem CNPJ na descrição): só confere sem gravar, depois marca os dois', async () => {
      const so = await escolher(T_OUTRA, false);
      expect(so).toEqual({ ok: true, par: T_700 });
      expect((await lanc(T_OUTRA)).regra_sistema).toBeNull();
      const r = await escolher(T_OUTRA);
      expect(r).toEqual({ ok: true, par: T_700 });
      expect(await lanc(T_OUTRA)).toMatchObject({ regra_sistema: 'transferencia', transferencia_par_id: T_700 });
      expect(await lanc(T_700)).toMatchObject({ regra_sistema: 'transferencia', transferencia_par_id: T_OUTRA });
      // extrato da mesma conta (1111, outro mês) nunca é o outro lado
      expect((await lanc(T_MESMA_CONTA)).regra_sistema).toBeNull();
    });
  });

  describe('o outro lado some', () => {
    it('apagar o extrato da outra conta devolve a classificação de antes', async () => {
      await como(db, ESC, () => db.query(`delete from public.statements where id = $1`, [S2]));
      expect(await lanc(T_ENVIO)).toMatchObject({
        classificacao_id: K_FORN,
        regra_sistema: null,
        transferencia_par_id: null,
        sistema_antes_id: null,
      });
      expect(await lanc(T_OUTRA)).toMatchObject({ classificacao_id: null, regra_sistema: null });
      // aplicação continua do sistema
      expect((await lanc(T_APL)).regra_sistema).toBe('aplicacao');
    });
  });

  it('login do escritório não roda o sistema em extrato de outro escritório', async () => {
    const OUTRO = '44444444-4444-4444-4444-444444444444';
    await db.exec(`insert into auth.users (id, email) values ('${OUTRO}', 'outro@teste.test');
      insert into public.escritorio_membros (user_id, escritorio_id, admin) values ('${OUTRO}', '${OUTRO}', true);`);
    await expect(sistema(S1, OUTRO)).rejects.toThrow(/não encontrado/);
  });
});
