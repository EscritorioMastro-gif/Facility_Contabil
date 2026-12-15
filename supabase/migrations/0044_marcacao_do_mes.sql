-- ==========================================================================
-- 0044_marcacao_do_mes.sql — pedido de 2026-12-15:
--   "vou ter casos da empresa estar cadastrada e não ter movimento ou ter
--    feito em outro sistema antigo, quero ter uma opção de marcar uma
--    caixinha e colocar a observação e sair de pendentes".
--
-- Uma marcação por empresa e mês (Painel do mês): o motivo (sem movimento /
-- feito em outro sistema) e a observação do escritório. O mês marcado sem
-- extrato deixa de ser "Pendente de classificação" (painel/situacao.ts).
-- Só a equipe do escritório lê e grava (login de cliente nunca).
-- ==========================================================================

create table if not exists public.painel_marcacoes (
  client_id    uuid not null references public.clients (id) on delete cascade,
  competencia  date not null check (competencia = date_trunc('month', competencia)::date),
  owner_id     uuid not null references auth.users (id) on delete cascade,
  motivo       text not null check (motivo in ('sem_movimento', 'outro_sistema')),
  observacao   text check (observacao is null or length(observacao) <= 500),
  marcado_por  uuid references auth.users (id) on delete set null,
  marcado_em   timestamptz not null default now(),
  primary key (client_id, competencia)
);
create index if not exists painel_marcacoes_owner_idx on public.painel_marcacoes (owner_id, competencia);

comment on table public.painel_marcacoes is
  'Mês marcado no Painel: a empresa não teve movimento ou o mês foi feito em outro sistema (sai de "Pendente de classificação").';

alter table public.painel_marcacoes enable row level security;
revoke all on public.painel_marcacoes from anon;

drop policy if exists painel_marcacoes_sem_login_de_cliente on public.painel_marcacoes;
create policy painel_marcacoes_sem_login_de_cliente on public.painel_marcacoes
  as restrictive for all to authenticated
  using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'papel', '')) <> 'cliente')
  with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'papel', '')) <> 'cliente');

drop policy if exists painel_marcacoes_select on public.painel_marcacoes;
create policy painel_marcacoes_select on public.painel_marcacoes for select to authenticated
  using (owner_id = (select public.escritorio_atual()));

-- grava só para empresa do próprio escritório
drop policy if exists painel_marcacoes_insert on public.painel_marcacoes;
create policy painel_marcacoes_insert on public.painel_marcacoes for insert to authenticated
  with check (
    owner_id = (select public.escritorio_atual())
    and exists (select 1 from public.clients c where c.id = client_id and c.owner_id = painel_marcacoes.owner_id)
  );

drop policy if exists painel_marcacoes_update on public.painel_marcacoes;
create policy painel_marcacoes_update on public.painel_marcacoes for update to authenticated
  using (owner_id = (select public.escritorio_atual()))
  with check (
    owner_id = (select public.escritorio_atual())
    and exists (select 1 from public.clients c where c.id = client_id and c.owner_id = painel_marcacoes.owner_id)
  );

drop policy if exists painel_marcacoes_delete on public.painel_marcacoes;
create policy painel_marcacoes_delete on public.painel_marcacoes for delete to authenticated
  using (owner_id = (select public.escritorio_atual()));
