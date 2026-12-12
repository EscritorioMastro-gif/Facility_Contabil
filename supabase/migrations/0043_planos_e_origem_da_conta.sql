-- ==========================================================================
-- 0043_planos_e_origem_da_conta.sql — pedido de 2026-12-12:
--   "pelo plano de contas, ele traz para o Facility a conta de acordo com as
--    outras empresas que já foram classificadas" e "quero que ele me
--    demonstre quando fui eu que coloquei a conta ou quando foi preenchido
--    pelo sistema".
--
--   1. planos_contas / planos_contas_recebidos: o plano de contas de cada
--      cliente, que o PC da Conferência Contábil lê do Domínio e manda pela
--      chave da pasta (gravar_plano_contas). Só a API (service_role) mexe.
--   2. transactions.origem_preenchimento ganha 'historico' (o sistema pôs a
--      conta que a classificação teve no último mês gerado da empresa) e
--      'padrao' (o sistema pôs pela conta que as outras empresas usam);
--      transactions.origem_detalhe = a explicação que a Revisão mostra.
--   3. aplicar_contas_automaticas grava a origem ('historico' se não vier) e
--      a explicação; update_transactions_bulk apaga a explicação quando a
--      origem muda (o escritório trocou a conta).
-- ==========================================================================

-- 1. planos de contas --------------------------------------------------------
create table if not exists public.planos_contas (
  id         bigint generated always as identity primary key,
  owner_id   uuid not null references auth.users (id) on delete cascade,
  client_id  uuid not null references public.clients (id) on delete cascade,
  cod        text not null check (length(cod) between 1 and 20),
  classif    text not null check (length(classif) between 1 and 60),
  nome       text not null check (length(nome) between 1 and 200),
  sintetica  boolean not null default false
);
create index if not exists planos_contas_client_idx on public.planos_contas (client_id);

comment on table public.planos_contas is
  'Plano de contas de cada cliente, como está no Domínio (o PC da Conferência Contábil manda). Base do padrão das empresas.';

create table if not exists public.planos_contas_recebidos (
  client_id    uuid primary key references public.clients (id) on delete cascade,
  owner_id     uuid not null references auth.users (id) on delete cascade,
  cnpj         text not null,
  arquivo      text not null check (length(arquivo) <= 300),
  marca        text not null check (length(marca) <= 100),
  contas       integer not null,
  recebido_em  timestamptz not null default now()
);

comment on table public.planos_contas_recebidos is
  'De que arquivo veio o plano de contas de cada cliente e quando (marca = tamanho e data do PDF: o PC só manda de novo se mudou).';

alter table public.planos_contas enable row level security;
alter table public.planos_contas_recebidos enable row level security;
revoke all on public.planos_contas from anon, authenticated;
revoke all on public.planos_contas_recebidos from anon, authenticated;

-- troca o plano inteiro do cliente de uma vez (apaga o antigo e grava o novo)
create or replace function public.gravar_plano_contas(
  p_owner   uuid,
  p_client  uuid,
  p_cnpj    text,
  p_arquivo text,
  p_marca   text,
  p_contas  jsonb
)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
begin
  if not exists (select 1 from public.clients c where c.id = p_client and c.owner_id = p_owner) then
    raise exception 'cliente de outro escritório';
  end if;
  delete from public.planos_contas where client_id = p_client;
  insert into public.planos_contas (owner_id, client_id, cod, classif, nome, sintetica)
  select p_owner, p_client, btrim(u.cod), btrim(u.classif), btrim(u.nome), coalesce(u.sintetica, false)
    from jsonb_to_recordset(p_contas) as u(cod text, classif text, nome text, sintetica boolean)
   where coalesce(btrim(u.cod), '') <> '' and coalesce(btrim(u.classif), '') <> '' and coalesce(btrim(u.nome), '') <> '';
  get diagnostics n = row_count;
  insert into public.planos_contas_recebidos (client_id, owner_id, cnpj, arquivo, marca, contas, recebido_em)
  values (p_client, p_owner, p_cnpj, p_arquivo, p_marca, n, now())
  on conflict (client_id) do update
    set cnpj = excluded.cnpj, arquivo = excluded.arquivo, marca = excluded.marca,
        contas = excluded.contas, recebido_em = excluded.recebido_em;
  return n;
end;
$$;

revoke all on function public.gravar_plano_contas(uuid, uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.gravar_plano_contas(uuid, uuid, text, text, text, jsonb) to service_role;

-- 2. origem da conta -----------------------------------------------------------
alter table public.transactions drop constraint if exists transactions_origem_preenchimento_check;
alter table public.transactions
  add constraint transactions_origem_preenchimento_check
  check (origem_preenchimento in ('vazio', 'manual', 'regra', 'memoria', 'conferir', 'historico', 'padrao'));

alter table public.transactions
  add column if not exists origem_detalhe text check (origem_detalhe is null or length(origem_detalhe) <= 300);

comment on column public.transactions.origem_detalhe is
  'Por que o sistema pôs essa conta (ex.: "Conta 362 do último mês gerado (10/2026)"). Some quando o escritório troca a conta.';

-- 3a. aplicar_contas_automaticas (0042) + origem e explicação por lançamento
create or replace function public.aplicar_contas_automaticas(p_owner uuid, p_statement uuid, p_contas jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  affected integer;
begin
  update public.transactions t
     set conta_contabil       = btrim(u.conta_contabil),
         hist_code            = coalesce(nullif(btrim(t.hist_code), ''), nullif(btrim(u.hist_code), '')),
         origem_preenchimento = case when u.origem in ('historico', 'padrao') then u.origem else 'historico' end,
         origem_detalhe       = left(nullif(btrim(u.detalhe), ''), 300),
         updated_at           = now()
    from jsonb_to_recordset(p_contas) as u(id uuid, conta_contabil text, hist_code text, origem text, detalhe text)
   where t.id = u.id
     and t.statement_id = p_statement
     and t.owner_id = p_owner
     and coalesce(btrim(u.conta_contabil), '') <> '';
  get diagnostics affected = row_count;
  return affected;
end;
$$;

revoke all on function public.aplicar_contas_automaticas(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.aplicar_contas_automaticas(uuid, uuid, jsonb) to service_role;

-- 3b. update_transactions_bulk (0037) + a explicação some quando a origem muda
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
    origem_detalhe       = case
      when coalesce(nullif(btrim(u.origem_preenchimento), ''), t.origem_preenchimento) is distinct from t.origem_preenchimento
      then null
      else t.origem_detalhe
    end,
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
