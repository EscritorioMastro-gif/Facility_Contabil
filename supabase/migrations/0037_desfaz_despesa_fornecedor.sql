-- ==========================================================================
-- 0037_desfaz_despesa_fornecedor.sql — desfaz a 0036
--
-- A 0036 (2026-11-30, "várias contas — despesa × fornecedor" na importação
-- Excel) foi publicada e cancelada no mesmo dia: o lançamento de despesa a
-- débito e fornecedor a crédito vai virar um módulo próprio. O código voltou
-- ao que era e o arquivo da 0036 saiu do repositório; aqui sai do banco o que
-- ela criou. Tudo com "if exists": num banco montado do zero (que nunca viu a
-- 0036) esta migration não faz nada além de regravar a mesma função.
--
-- O que tinha de dado em produção na hora de desfazer: uma planilha importada
-- nesse formato, com o texto das colunas Despesa/Fornecedor em 127 lançamentos
-- e nenhuma conta digitada. O extrato fica (como importação Excel comum, sem
-- conta do banco); só o texto dessas colunas some.
-- ==========================================================================

-- 1. update_transactions_bulk volta a ser a da 0022 (sem a conta da despesa).
--    Antes de tirar a coluna: o corpo antigo da função ainda falava dela.
create or replace function public.update_transactions_bulk(
  p_statement uuid,
  p_updates jsonb
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  affected integer;
begin
  update public.transactions t
  set
    conta_contabil       = nullif(btrim(u.conta_contabil), ''),
    hist_code            = nullif(btrim(u.hist_code), ''),
    hist_complemento     = u.hist_complemento,
    cod_complemento_hist = coalesce(nullif(btrim(u.cod_complemento_hist), ''), '0'),
    ignorado             = coalesce(u.ignorado, false),
    origem_preenchimento = coalesce(nullif(btrim(u.origem_preenchimento), ''), t.origem_preenchimento),
    updated_at = now()
  from jsonb_to_recordset(p_updates) as u(
    id                   uuid,
    conta_contabil       text,
    hist_code            text,
    hist_complemento     text,
    cod_complemento_hist text,
    ignorado             boolean,
    origem_preenchimento text
  )
  where t.id = u.id
    and t.statement_id = p_statement
    and t.owner_id = (select public.escritorio_atual());

  get diagnostics affected = row_count;
  return affected;
end;
$$;

-- 2. as colunas dos lançamentos
alter table public.transactions
  drop column if exists conta_despesa,
  drop column if exists planilha_despesa,
  drop column if exists planilha_fornecedor;

-- 3. a lista/memória de despesas do cliente
alter table public.clients drop constraint if exists clients_contas_despesa_lista;
alter table public.clients drop column if exists contas_despesa;

-- 4. a marca das colunas Despesa/Fornecedor nas importações Excel: sem ela o
--    extrato é uma importação Excel comum, e a próxima planilha do cliente não
--    herda uma escolha de colunas que a tela não conhece mais.
update public.statements
   set excel_mapeamento = excel_mapeamento - 'despesa' - 'fornecedor'
 where excel_mapeamento ? 'despesa' or excel_mapeamento ? 'fornecedor';

-- 5. o registro da 0036 no controle do runner (o arquivo não existe mais)
delete from public._migrations where name = '0036_contas_despesa.sql';
