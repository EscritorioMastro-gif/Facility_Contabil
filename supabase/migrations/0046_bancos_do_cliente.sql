-- ==========================================================================
-- 0046_bancos_do_cliente.sql — pedido de 2026-12-22:
--   "depois eu classifico essa coluna banco com a conta de cada banco e você
--    salva na memória; quando eu importar o mês 11 o sistema já vai saber as
--    contas do banco que já informei".
--
-- Memória da coluna Banco da Nova importação Excel: para cada empresa, o nome
-- do banco como vem na planilha → a conta contábil dele. Fica numa tabela
-- própria (e não no extrato) para não se perder quando a importação é
-- excluída e refeita. `chave` = o nome sem acento, maiúsculas e espaços
-- sobrando (chaveDoBanco em backend/src/statements/bancos.ts).
-- Só a equipe do escritório lê e grava (login de cliente nunca).
-- ==========================================================================

create table if not exists public.cliente_bancos (
  client_id       uuid not null references public.clients (id) on delete cascade,
  chave           text not null check (length(chave) between 1 and 200),
  owner_id        uuid not null references auth.users (id) on delete cascade,
  nome            text not null check (length(nome) between 1 and 200),
  conta_contabil  text not null check (conta_contabil ~ '^[0-9]+$'),
  atualizado_em   timestamptz not null default now(),
  primary key (client_id, chave)
);
create index if not exists cliente_bancos_owner_idx on public.cliente_bancos (owner_id);

comment on table public.cliente_bancos is
  'Conta contábil de cada banco da empresa, pelo nome escrito na coluna Banco da planilha (Nova importação Excel).';

alter table public.cliente_bancos enable row level security;
revoke all on public.cliente_bancos from anon;

drop policy if exists cliente_bancos_sem_login_de_cliente on public.cliente_bancos;
create policy cliente_bancos_sem_login_de_cliente on public.cliente_bancos
  as restrictive for all to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'papel', '')) <> 'cliente')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'papel', '')) <> 'cliente');

drop policy if exists cliente_bancos_select on public.cliente_bancos;
create policy cliente_bancos_select on public.cliente_bancos for select to authenticated
  using (owner_id = (select public.escritorio_atual()));

-- grava só para empresa do próprio escritório
drop policy if exists cliente_bancos_insert on public.cliente_bancos;
create policy cliente_bancos_insert on public.cliente_bancos for insert to authenticated
  with check (
    owner_id = (select public.escritorio_atual())
    and exists (select 1 from public.clients c where c.id = client_id and c.owner_id = cliente_bancos.owner_id)
  );

drop policy if exists cliente_bancos_update on public.cliente_bancos;
create policy cliente_bancos_update on public.cliente_bancos for update to authenticated
  using (owner_id = (select public.escritorio_atual()))
  with check (
    owner_id = (select public.escritorio_atual())
    and exists (select 1 from public.clients c where c.id = client_id and c.owner_id = cliente_bancos.owner_id)
  );

drop policy if exists cliente_bancos_delete on public.cliente_bancos;
create policy cliente_bancos_delete on public.cliente_bancos for delete to authenticated
  using (owner_id = (select public.escritorio_atual()));
