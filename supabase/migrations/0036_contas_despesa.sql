-- ==========================================================================
-- 0036_contas_despesa.sql — várias contas (despesa × fornecedor)
--
-- Pedido de 2026-11-30: tem empresa em que a planilha de controle do cliente
-- não é de banco, e sim de despesas a pagar — cada linha é DÉBITO numa conta
-- de despesa e CRÉDITO no fornecedor. Uma conta de banco fixa não serve.
--
-- - Só na Nova importação Excel: o operador marca uma coluna como Despesa e
--   outra como Fornecedor (excel_mapeamento.despesa / .fornecedor). Cada linha
--   guarda o texto das duas colunas; as duas contas são digitadas na Revisão,
--   linha a linha: conta_despesa (débito) e conta_contabil (crédito, a
--   contrapartida de sempre — a memória aprende pelo nome do fornecedor).
-- - clients.contas_despesa: a MEMÓRIA das despesas da empresa ([{conta, nome}],
--   nome = texto da coluna Despesa). Quem preenche é o salvar da Revisão; não
--   tem tela de cadastro (a primeira versão tinha um botão no cadastro, tirado
--   no mesmo dia: o pedido era digitar as contas na hora, não cadastrar antes).
-- - No arquivo do Domínio: D conta_despesa, C conta_contabil — seja entrada
--   ou saída. Extrato de banco continua igual (conta_despesa fica null).
-- ==========================================================================

alter table public.clients
  add column if not exists contas_despesa jsonb not null default '[]'::jsonb;

alter table public.clients drop constraint if exists clients_contas_despesa_lista;
alter table public.clients
  add constraint clients_contas_despesa_lista check (jsonb_typeof(contas_despesa) = 'array');

comment on column public.clients.contas_despesa is
  'Contas de despesa da empresa pra importação Excel despesa × fornecedor: [{conta, nome}] (conta só dígitos).';

alter table public.transactions
  add column if not exists conta_despesa       text,
  add column if not exists planilha_despesa    text,
  add column if not exists planilha_fornecedor text;

comment on column public.transactions.conta_despesa is
  'Planilha despesa × fornecedor: conta debitada (despesa). Null = lançamento de banco (regra entrada/saída).';
comment on column public.transactions.planilha_despesa is
  'Texto da coluna Despesa da planilha (como veio do Excel).';
comment on column public.transactions.planilha_fornecedor is
  'Texto da coluna Fornecedor da planilha (como veio do Excel) — chave da memória da conta do fornecedor.';

-- --------------------------------------------------------------------------
-- update_transactions_bulk — também grava a conta da despesa. Só mexe nela
-- quando o pedido traz o campo: tela antiga aberta (sem o campo) não apaga
-- a despesa de quem já tinha escolhido.
-- --------------------------------------------------------------------------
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
    conta_despesa        = case when e.val ? 'conta_despesa'
                                then nullif(btrim(u.conta_despesa), '')
                                else t.conta_despesa end,
    updated_at = now()
  from jsonb_array_elements(p_updates) as e(val)
  cross join lateral jsonb_to_record(e.val) as u(
    id                   uuid,
    conta_contabil       text,
    hist_code            text,
    hist_complemento     text,
    cod_complemento_hist text,
    ignorado             boolean,
    origem_preenchimento text,
    conta_despesa        text
  )
  where t.id = u.id
    and t.statement_id = p_statement
    and t.owner_id = (select public.escritorio_atual());

  get diagnostics affected = row_count;
  return affected;
end;
$$;
