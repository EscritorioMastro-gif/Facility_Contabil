-- ==========================================================================
-- 0041_painel_e_pasta.sql
-- Painel do mês + arquivo do Domínio direto na pasta da Conferência Contábil
-- (pedido do user em 2026-12-11).
--
-- 1) Painel: para cada empresa e mês, quais extratos existem, quantos
--    lançamentos faltam classificar (ou faltam conta, na Importação) e se o
--    arquivo do Domínio já foi gerado e já está na pasta. A situação de cada
--    empresa no mês é montada na API (statements/painel.ts).
--
-- 2) Pasta: o Facility roda na internet e não enxerga o G: do escritório.
--    Qualquer PC que abrir a Conferência Contábil busca os arquivos gerados com
--    uma chave do escritório (só baixa arquivo do Domínio) e grava na pasta
--    "Extratos do Facility"; a API anota em export_files quando e com que nome
--    o arquivo foi parar lá.
-- ==========================================================================

alter table public.export_files
  add column if not exists na_pasta_em   timestamptz,
  add column if not exists na_pasta_pc   text,
  add column if not exists na_pasta_nome text;

comment on column public.export_files.na_pasta_em is
  'Quando um PC da Conferência Contábil gravou o arquivo na pasta "Extratos do Facility" (ou achou ele lá, igual).';

-- --------------------------------------------------------------------------
-- Chave da pasta: uma por escritório. Guarda só o sha256; a chave em si
-- aparece uma vez na tela, quando é gerada. Sem policy: só a API (secret key)
-- lê e grava.
-- --------------------------------------------------------------------------
create table if not exists public.pasta_chaves (
  owner_id      uuid primary key references auth.users (id) on delete cascade,
  chave_hash    text not null unique,
  criada_em     timestamptz not null default now(),
  criada_por    uuid references auth.users (id) on delete set null,
  ultimo_uso_em timestamptz,
  ultimo_pc     text
);
alter table public.pasta_chaves enable row level security;
revoke all on public.pasta_chaves from anon, authenticated;

-- --------------------------------------------------------------------------
-- painel_extratos: um registro por extrato (sem os com erro) cuja competência
-- (mês do fim do período) cai entre p_de e p_ate.
-- security invoker: a RLS deixa o login do escritório ver só o escritório dele.
-- --------------------------------------------------------------------------
create or replace function public.painel_extratos(p_de date, p_ate date)
returns table (
  statement_id              uuid,
  client_id                 uuid,
  competencia               text,
  status                    text,
  origem_modulo             text,
  banco_conta_contabil      text,
  arquivo_nome              text,
  period_start              date,
  period_end                date,
  ativos                    integer,
  sem_classificacao         integer,
  sem_conta                 integer,
  classificacao_alterada_em timestamptz,
  sistema_alterou_em        timestamptz,
  gerado_em                 timestamptz,
  arquivo                   text,
  na_pasta_em               timestamptz,
  na_pasta_pc               text,
  na_pasta_nome             text
)
language sql
stable
security invoker
set search_path = public
as $$
  select s.id,
         s.client_id,
         to_char(coalesce(s.period_end, s.period_start, s.created_at::date), 'YYYY-MM'),
         s.status,
         s.origem_modulo,
         s.banco_conta_contabil,
         s.arquivo_nome,
         s.period_start,
         s.period_end,
         coalesce(t.ativos, 0),
         coalesce(t.sem_classificacao, 0),
         coalesce(t.sem_conta, 0),
         s.classificacao_alterada_em,
         s.sistema_alterou_em,
         e.gerado_em,
         e.filename,
         e.na_pasta_em,
         e.na_pasta_pc,
         e.na_pasta_nome
    from public.statements s
    left join lateral (
      select count(*) filter (where not x.ignorado)::int as ativos,
             count(*) filter (where not x.ignorado and x.classificacao_id is null)::int as sem_classificacao,
             -- transferência entre contas com par já tem conta (a do outro banco)
             count(*) filter (where not x.ignorado
                                and coalesce(btrim(x.conta_contabil), '') = ''
                                and not (x.regra_sistema = 'transferencia' and x.transferencia_par_id is not null)
                             )::int as sem_conta
        from public.transactions x
       where x.statement_id = s.id
    ) t on true
    left join lateral (
      select f.gerado_em, f.filename, f.na_pasta_em, f.na_pasta_pc, f.na_pasta_nome
        from public.export_files f
       where f.statement_id = s.id
       order by f.gerado_em desc
       limit 1
    ) e on true
   where s.status <> 'erro'
     and coalesce(s.period_end, s.period_start, s.created_at::date) >= date_trunc('month', p_de)::date
     and coalesce(s.period_end, s.period_start, s.created_at::date)
           < (date_trunc('month', p_ate) + interval '1 month')::date
$$;

revoke all on function public.painel_extratos(date, date) from public, anon;
grant execute on function public.painel_extratos(date, date) to authenticated, service_role;

-- --------------------------------------------------------------------------
-- pasta_pendentes: o último arquivo gerado de cada extrato que ainda não foi
-- para a pasta, da competência p_desde em diante. Versão antiga de um extrato
-- gerado de novo não vai (vale a mais nova). Só a API chama (depois de
-- conferir a chave do PC), com o escritório da chave.
-- --------------------------------------------------------------------------
create or replace function public.pasta_pendentes(p_owner uuid, p_desde date)
returns table (
  export_id            uuid,
  statement_id         uuid,
  client_id            uuid,
  razao_social         text,
  dominio_code         text,
  competencia          text,
  banco_conta_contabil text,
  period_start         date,
  period_end           date,
  filename             text,
  storage_path         text,
  sha256               text,
  gerado_em            timestamptz,
  extratos_no_mes      integer,
  mesma_conta_no_mes   integer
)
language sql
stable
security invoker
set search_path = public
as $$
  with ultimo as (
    select distinct on (f.statement_id)
           f.id, f.statement_id, f.filename, f.storage_path, f.conteudo_sha256, f.gerado_em, f.na_pasta_em
      from public.export_files f
     where f.owner_id = p_owner
     order by f.statement_id, f.gerado_em desc
  ),
  extratos as (
    select s.*, to_char(coalesce(s.period_end, s.period_start, s.created_at::date), 'YYYY-MM') as comp
      from public.statements s
     where s.owner_id = p_owner and s.status <> 'erro'
  )
  select u.id,
         s.id,
         s.client_id,
         c.razao_social,
         c.dominio_code,
         s.comp,
         s.banco_conta_contabil,
         s.period_start,
         s.period_end,
         u.filename,
         u.storage_path,
         u.conteudo_sha256,
         u.gerado_em,
         (select count(*)::int from extratos o where o.client_id = s.client_id and o.comp = s.comp),
         (select count(*)::int from extratos o
           where o.client_id = s.client_id and o.comp = s.comp
             and o.banco_conta_contabil is not distinct from s.banco_conta_contabil)
    from ultimo u
    join extratos s on s.id = u.statement_id
    join public.clients c on c.id = s.client_id
   where u.na_pasta_em is null
     and u.storage_path is not null
     and s.status = 'gerado'
     and s.comp >= to_char(p_desde, 'YYYY-MM')
   order by s.comp, c.dominio_code, s.period_start, u.gerado_em
$$;

revoke all on function public.pasta_pendentes(uuid, date) from public, anon, authenticated;
grant execute on function public.pasta_pendentes(uuid, date) to service_role;
