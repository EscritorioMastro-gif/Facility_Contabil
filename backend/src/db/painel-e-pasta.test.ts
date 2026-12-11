/**
 * Migration 0041 (Painel do mês + arquivo do Domínio na pasta da Conferência
 * Contábil) num Postgres de verdade. Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111';
const OUTRO = '22222222-2222-2222-2222-222222222222'; // outro escritório
const A = 'c0000000-0000-0000-0000-00000000000a';
const B = 'c0000000-0000-0000-0000-00000000000b';
const X = 'c0000000-0000-0000-0000-00000000000f'; // empresa do outro escritório
const S_GERADO = 'd0000000-0000-0000-0000-000000000001'; // A, itaú, 11/2026, gerado 2x
const S_CLASSIF = 'd0000000-0000-0000-0000-000000000002'; // A, c6, 11/2026, classificando
const S_REVISAO = 'd0000000-0000-0000-0000-000000000003'; // B, 11/2026, na Importação
const S_ANTIGO = 'd0000000-0000-0000-0000-000000000004'; // B, 09/2026, gerado
const S_ERRO = 'd0000000-0000-0000-0000-000000000005'; // A, 11/2026, erro (fora)
const S_OUTRO = 'd0000000-0000-0000-0000-000000000009';
const E_VELHO = 'e0000000-0000-0000-0000-000000000001';
const E_NOVO = 'e0000000-0000-0000-0000-000000000002';
const E_ANTIGO = 'e0000000-0000-0000-0000-000000000003';
const E_OUTRO = 'e0000000-0000-0000-0000-000000000009';
const K = 'f0000000-0000-0000-0000-0000000000a1';

const DADOS = `
  insert into auth.users (id, email) values ('${ESC}', 'esc@teste.test'), ('${OUTRO}', 'outro@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values ('${ESC}', '${ESC}', true), ('${OUTRO}', '${OUTRO}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'ALFA MODAS LTDA', '11222333000144', '105'),
    ('${B}', '${ESC}', 'BETA COMERCIO LTDA', '22333444000155', '20'),
    ('${X}', '${OUTRO}', 'XIS LTDA', '33444555000166', '7');
  insert into public.classificacoes (id, owner_id, client_id, direction, nome) values
    ('${K}', '${ESC}', '${A}', 'saida', 'FORNECEDORES');
  insert into public.statements (id, owner_id, client_id, arquivo_nome, formato, status, origem_modulo, period_start, period_end, banco_conta_contabil) values
    ('${S_GERADO}', '${ESC}', '${A}', 'itau.ofx', 'ofx', 'gerado', 'classificacao', '2026-11-01', '2026-11-30', '10002'),
    ('${S_CLASSIF}', '${ESC}', '${A}', 'c6.ofx', 'ofx', 'classificacao', 'classificacao', '2026-11-01', '2026-11-30', '10009'),
    ('${S_REVISAO}', '${ESC}', '${B}', 'bb.pdf', 'pdf', 'revisao', 'importacao', '2026-11-01', '2026-11-30', '10003'),
    ('${S_ANTIGO}', '${ESC}', '${B}', 'bb-set.pdf', 'pdf', 'gerado', 'importacao', '2026-09-01', '2026-09-30', '10003'),
    ('${S_ERRO}', '${ESC}', '${A}', 'ruim.pdf', 'pdf', 'erro', 'importacao', '2026-11-01', '2026-11-30', null),
    ('${S_OUTRO}', '${OUTRO}', '${X}', 'x.ofx', 'ofx', 'gerado', 'importacao', '2026-11-01', '2026-11-30', '1');
  insert into public.transactions (owner_id, statement_id, ordem, data, valor, direction, descricao_raw, classificacao_id, conta_contabil, ignorado) values
    ('${ESC}', '${S_CLASSIF}', 0, '2026-11-03', 10, 'saida', 'PIX', '${K}', null, false),
    ('${ESC}', '${S_CLASSIF}', 1, '2026-11-04', 20, 'saida', 'PIX', null, null, false),
    ('${ESC}', '${S_CLASSIF}', 2, '2026-11-05', 30, 'saida', 'PIX', null, null, false),
    ('${ESC}', '${S_CLASSIF}', 3, '2026-11-06', 40, 'saida', 'PIX', null, null, true),
    ('${ESC}', '${S_REVISAO}', 0, '2026-11-03', 10, 'entrada', 'TED', null, '10500', false),
    ('${ESC}', '${S_REVISAO}', 1, '2026-11-04', 20, 'entrada', 'TED', null, ' ', false);
  insert into public.export_files (id, owner_id, statement_id, storage_path, filename, linhas, total_debito, total_credito, conteudo_sha256, gerado_em, gerado_por) values
    ('${E_VELHO}', '${ESC}', '${S_GERADO}', 'esc/s1/a.txt', '(105) Dominio 11-2026.txt', 4, 1, 1, 'aaa', '2026-12-01 10:00', '${ESC}'),
    ('${E_NOVO}', '${ESC}', '${S_GERADO}', 'esc/s1/a.txt', '(105) Dominio 11-2026.txt', 4, 1, 1, 'bbb', '2026-12-02 10:00', '${ESC}'),
    ('${E_ANTIGO}', '${ESC}', '${S_ANTIGO}', 'esc/s4/b.txt', '(20) Dominio 09-2026.txt', 4, 1, 1, 'ccc', '2026-10-20 10:00', '${ESC}'),
    ('${E_OUTRO}', '${OUTRO}', '${S_OUTRO}', 'out/s9/x.txt', '(7) Dominio 11-2026.txt', 4, 1, 1, 'xxx', '2026-12-02 10:00', '${OUTRO}');
`;

type Linha = Record<string, unknown>;

describe('migration 0041 — painel do mês e arquivo na pasta', () => {
  let db: PGlite;
  const painel = (sub: string, de = '2026-09-01', ate = '2026-11-01') =>
    como(db, sub, async () => (await db.query<Linha>(`select * from public.painel_extratos($1, $2)`, [de, ate])).rows);
  const pendentes = (owner: string, desde: string) =>
    como(db, 'service_role', async () =>
      (await db.query<Linha>(`select * from public.pasta_pendentes($1, $2)`, [owner, desde])).rows,
    );

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  });
  afterAll(async () => {
    await db.close();
  });

  it('painel: um registro por extrato (sem os com erro), com o que falta e o último arquivo', async () => {
    const linhas = await painel(ESC);
    const por = Object.fromEntries(linhas.map((l) => [l.statement_id as string, l]));
    expect(Object.keys(por).sort()).toEqual([S_GERADO, S_CLASSIF, S_REVISAO, S_ANTIGO].sort());
    expect(por[S_CLASSIF]).toMatchObject({ competencia: '2026-11', ativos: 3, sem_classificacao: 2, sem_conta: 3 });
    expect(por[S_REVISAO]).toMatchObject({ ativos: 2, sem_conta: 1 });
    expect(por[S_GERADO]).toMatchObject({ arquivo: '(105) Dominio 11-2026.txt', na_pasta_em: null });
    expect(new Date(por[S_GERADO]!.gerado_em as string).toISOString()).toBe(new Date('2026-12-02T10:00:00').toISOString());
    expect(por[S_ANTIGO]).toMatchObject({ competencia: '2026-09' });
  });

  it('painel: só os meses pedidos e só o escritório do login', async () => {
    expect((await painel(ESC, '2026-11-15', '2026-11-20')).map((l) => l.statement_id).sort()).toEqual(
      [S_GERADO, S_CLASSIF, S_REVISAO].sort(),
    );
    expect((await painel(OUTRO)).map((l) => l.statement_id)).toEqual([S_OUTRO]);
    await expect(como(db, null, () => db.query(`select * from public.painel_extratos('2026-01-01', '2026-12-01')`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it('pasta: só o último arquivo de cada extrato gerado, da competência pedida em diante', async () => {
    const todos = await pendentes(ESC, '2026-09-01');
    expect(todos.map((p) => p.export_id)).toEqual([E_ANTIGO, E_NOVO]);
    expect(todos[1]).toMatchObject({
      razao_social: 'ALFA MODAS LTDA',
      dominio_code: '105',
      competencia: '2026-11',
      sha256: 'bbb',
      extratos_no_mes: 2, // itaú + c6 (o com erro não conta)
      mesma_conta_no_mes: 1,
    });
    expect((await pendentes(ESC, '2026-10-01')).map((p) => p.export_id)).toEqual([E_NOVO]);
    expect((await pendentes(OUTRO, '2026-01-01')).map((p) => p.export_id)).toEqual([E_OUTRO]);
  });

  it('pasta: o que já foi para a pasta sai da lista; gerou de novo, volta', async () => {
    await db.exec(`update public.export_files set na_pasta_em = now(), na_pasta_pc = 'PC1', na_pasta_nome = 'x.txt' where id = '${E_NOVO}'`);
    expect((await pendentes(ESC, '2026-10-01')).map((p) => p.export_id)).toEqual([]);
    const linha = (await painel(ESC)).find((l) => l.statement_id === S_GERADO)!;
    expect(linha).toMatchObject({ na_pasta_pc: 'PC1', na_pasta_nome: 'x.txt' });

    await db.exec(`insert into public.export_files (owner_id, statement_id, storage_path, filename, linhas, total_debito, total_credito, conteudo_sha256, gerado_em, gerado_por)
      values ('${ESC}', '${S_GERADO}', 'esc/s1/a.txt', '(105) Dominio 11-2026.txt', 4, 1, 1, 'ddd', '2026-12-03 10:00', '${ESC}')`);
    expect((await pendentes(ESC, '2026-10-01')).map((p) => p.sha256)).toEqual(['ddd']);
  });

  it('pasta: login do escritório não chama a lista da pasta nem lê as chaves (só a API)', async () => {
    await expect(como(db, ESC, () => db.query(`select * from public.pasta_pendentes('${ESC}', '2026-01-01')`))).rejects.toThrow(
      /permission denied/,
    );
    await como(db, 'service_role', () =>
      db.query(`insert into public.pasta_chaves (owner_id, chave_hash) values ('${ESC}', 'hash-de-teste')`),
    );
    await expect(como(db, ESC, () => db.query(`select * from public.pasta_chaves`))).rejects.toThrow(/permission denied/);
    expect((await como(db, 'service_role', () => db.query(`select owner_id from public.pasta_chaves`))).rows).toHaveLength(1);
  });
});
