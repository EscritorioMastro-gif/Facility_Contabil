/**
 * Migration 0045 (o extrato original vai para a pasta da Conferência Contábil
 * junto com o arquivo do Domínio) num Postgres de verdade. Dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { bancoComMigrations, como } from '../test/pglite.js';

const ESC = '11111111-1111-1111-1111-111111111111';
const OUTRO = '22222222-2222-2222-2222-222222222222'; // outro escritório
const A = 'c0000000-0000-0000-0000-00000000000a';
const B = 'c0000000-0000-0000-0000-00000000000b';
const X = 'c0000000-0000-0000-0000-00000000000f'; // empresa do outro escritório
const S_ITAU = 'd0000000-0000-0000-0000-000000000001'; // A, itaú, 11/2026, gerado (PDF)
const S_C6 = 'd0000000-0000-0000-0000-000000000002'; // A, c6, 11/2026, classificando
const S_BB = 'd0000000-0000-0000-0000-000000000003'; // B, 11/2026, gerado, sem arquivo guardado
const S_SET = 'd0000000-0000-0000-0000-000000000004'; // B, 09/2026, gerado
const S_ERRO = 'd0000000-0000-0000-0000-000000000005'; // A, 11/2026, erro (fora, nem conta no nome)
const S_OUTRO = 'd0000000-0000-0000-0000-000000000009';

const DADOS = `
  insert into auth.users (id, email) values ('${ESC}', 'esc@teste.test'), ('${OUTRO}', 'outro@teste.test');
  insert into public.escritorio_membros (user_id, escritorio_id, admin) values ('${ESC}', '${ESC}', true), ('${OUTRO}', '${OUTRO}', true);
  insert into public.clients (id, owner_id, razao_social, cnpj, dominio_code) values
    ('${A}', '${ESC}', 'ALFA MODAS LTDA', '11222333000144', '105'),
    ('${B}', '${ESC}', 'BETA COMERCIO LTDA', '22333444000155', '20'),
    ('${X}', '${OUTRO}', 'XIS LTDA', '33444555000166', '7');
  insert into public.statements (id, owner_id, client_id, arquivo_nome, storage_path, formato, status, origem_modulo, period_start, period_end, banco_conta_contabil, impressao) values
    ('${S_ITAU}', '${ESC}', '${A}', 'Extrato Itau.pdf', 'esc/s1/Extrato_Itau.pdf', 'pdf', 'gerado', 'classificacao', '2026-11-01', '2026-11-30', '10002', 'imp-itau'),
    ('${S_C6}', '${ESC}', '${A}', 'c6.ofx', 'esc/s2/c6.ofx', 'ofx', 'classificacao', 'classificacao', '2026-11-01', '2026-11-30', '10009', 'imp-c6'),
    ('${S_BB}', '${ESC}', '${B}', 'bb.pdf', null, 'pdf', 'gerado', 'importacao', '2026-11-01', '2026-11-30', '10003', 'imp-bb'),
    ('${S_SET}', '${ESC}', '${B}', 'bb-set.csv', 'esc/s4/bb-set.csv', 'csv', 'gerado', 'importacao', '2026-09-01', '2026-09-30', '10003', 'imp-set'),
    ('${S_ERRO}', '${ESC}', '${A}', 'ruim.pdf', 'esc/s5/ruim.pdf', 'pdf', 'erro', 'importacao', '2026-11-01', '2026-11-30', null, null),
    ('${S_OUTRO}', '${OUTRO}', '${X}', 'x.pdf', 'out/s9/x.pdf', 'pdf', 'gerado', 'importacao', '2026-11-01', '2026-11-30', '1', 'imp-x');
`;

type Linha = Record<string, unknown>;

describe('migration 0045 — o extrato original na pasta', () => {
  let db: PGlite;
  const pendentes = (owner: string, desde: string) =>
    como(db, 'service_role', async () =>
      (await db.query<Linha>(`select * from public.pasta_extratos_pendentes($1, $2)`, [owner, desde])).rows,
    );
  const marca = async (id: string) =>
    (
      await db.query<Linha>(
        `select original_na_pasta_em, original_na_pasta_pc, original_na_pasta_nome from public.statements where id = $1`,
        [id],
      )
    ).rows[0]!;
  const marcar = (id: string) =>
    como(db, 'service_role', () =>
      db.query(
        `update public.statements set original_na_pasta_em = now(), original_na_pasta_pc = 'PC1', original_na_pasta_nome = 'x.pdf' where id = $1`,
        [id],
      ),
    );

  beforeAll(async () => {
    db = await bancoComMigrations();
    await db.exec(DADOS);
  });
  afterAll(async () => {
    await db.close();
  });

  it('só o extrato com arquivo do Domínio gerado e original guardado, da competência pedida em diante', async () => {
    const todos = await pendentes(ESC, '2026-09-01');
    expect(todos.map((p) => p.statement_id)).toEqual([S_SET, S_ITAU]);
    expect(todos[1]).toMatchObject({
      razao_social: 'ALFA MODAS LTDA',
      dominio_code: '105',
      competencia: '2026-11',
      arquivo_nome: 'Extrato Itau.pdf',
      formato: 'pdf',
      banco_conta_contabil: '10002',
      extratos_no_mes: 2, // itaú + c6 (o com erro não conta) — igual ao nome do arquivo do Domínio
      mesma_conta_no_mes: 1,
    });
    expect((await pendentes(ESC, '2026-10-01')).map((p) => p.statement_id)).toEqual([S_ITAU]);
    expect((await pendentes(OUTRO, '2026-01-01')).map((p) => p.statement_id)).toEqual([S_OUTRO]);
    expect(todos[1]!.dominio_na_pasta_nome).toBeNull(); // arquivo do Domínio ainda não foi para a pasta
  });

  it('com o nome com que o último arquivo do Domínio do extrato está na pasta', async () => {
    await db.exec(`insert into public.export_files (owner_id, statement_id, storage_path, filename, linhas, total_debito, total_credito, conteudo_sha256, gerado_em, gerado_por, na_pasta_em, na_pasta_nome) values
      ('${ESC}', '${S_ITAU}', 'esc/s1/a.txt', '(105) Dominio 11-2026.txt', 4, 1, 1, 'aaa', '2026-12-01 10:00', '${ESC}', '2026-12-01 10:05', '11-2026\\(105) Dominio 11-2026 ALFA.txt'),
      ('${ESC}', '${S_ITAU}', 'esc/s1/a.txt', '(105) Dominio 11-2026.txt', 4, 1, 1, 'bbb', '2026-12-02 10:00', '${ESC}', '2026-12-02 10:05', '11-2026\\(105) Dominio 11-2026 ALFA - conta 10002.txt')`);
    const [itau] = (await pendentes(ESC, '2026-10-01')).filter((p) => p.statement_id === S_ITAU);
    expect(itau!.dominio_na_pasta_nome).toBe('11-2026\\(105) Dominio 11-2026 ALFA - conta 10002.txt');
  });

  it('o que já foi para a pasta sai da lista; mexer no extrato sem trocar o arquivo não traz de volta', async () => {
    await marcar(S_ITAU);
    expect((await pendentes(ESC, '2026-10-01')).map((p) => p.statement_id)).toEqual([]);
    expect(await marca(S_ITAU)).toMatchObject({ original_na_pasta_pc: 'PC1', original_na_pasta_nome: 'x.pdf' });

    await db.exec(`update public.statements set saldo_final = 10, banco_conta_contabil = '10002', status = 'gerado' where id = '${S_ITAU}'`);
    expect(await marca(S_ITAU)).toMatchObject({ original_na_pasta_pc: 'PC1' });
  });

  it('trocou o arquivo (Reimportar): a marca some e o original novo volta para a lista', async () => {
    // mesmo nome de arquivo, lançamentos diferentes (outra impressão)
    await db.exec(`update public.statements set impressao = 'imp-itau-2', status = 'revisao' where id = '${S_ITAU}'`);
    expect(await marca(S_ITAU)).toEqual({ original_na_pasta_em: null, original_na_pasta_pc: null, original_na_pasta_nome: null });
    // ainda não gerou o arquivo do Domínio do extrato novo: não vai
    expect((await pendentes(ESC, '2026-10-01')).map((p) => p.statement_id)).toEqual([]);
    await db.exec(`update public.statements set status = 'gerado' where id = '${S_ITAU}'`);
    expect((await pendentes(ESC, '2026-10-01')).map((p) => p.statement_id)).toEqual([S_ITAU]);

    // outro arquivo (outro caminho guardado)
    await marcar(S_SET);
    await db.exec(`update public.statements set storage_path = 'esc/s4/bb-set-novo.csv', arquivo_nome = 'bb-set-novo.csv' where id = '${S_SET}'`);
    expect((await marca(S_SET)).original_na_pasta_em).toBeNull();
  });

  it('login do escritório não chama a lista dos originais (só a API)', async () => {
    await expect(
      como(db, ESC, () => db.query(`select * from public.pasta_extratos_pendentes('${ESC}', '2026-01-01')`)),
    ).rejects.toThrow(/permission denied/);
    await expect(como(db, null, () => db.query(`select * from public.pasta_extratos_pendentes('${ESC}', '2026-01-01')`))).rejects.toThrow(
      /permission denied/,
    );
  });
});
