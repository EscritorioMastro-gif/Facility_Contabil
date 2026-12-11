-- ==========================================================================
-- 0042_gerar_sozinho.sql
-- O arquivo do Domínio gerado sozinho (pedido de 2026-12-11: "gere o arquivo
-- sozinho quando estiver em 100%"; "o cliente classifica a primeira vez, na
-- importação eu coloco a conta contábil; se no próximo mês ele classificou e
-- essas classificações já têm conta, gere o arquivo sozinho; se não tiver a
-- conta, segurar pra eu colocar").
--
-- A conta de cada classificação vem do que o escritório já pôs na Importação
-- nos arquivos gerados do mesmo cliente (historico_contas_classificacao). A
-- regra fica na API (painel/gerarSozinho.ts); aqui:
--   1. statements.auto_motivo / auto_tentado_em: por que o sistema segurou o
--      extrato (o Painel do mês mostra) e quando tentou pela última vez;
--   2. export_files.automatico: arquivo gerado pelo sistema, sem clique;
--   3. historico_contas_classificacao: classificação → conta nos arquivos já
--      gerados do cliente (com a descrição, para a classificação que já teve
--      mais de uma conta);
--   4. aplicar_contas_automaticas: grava as contas nos lançamentos;
--   5. painel_extratos devolve também auto_motivo e automatico.
-- As funções novas são só da service_role: quem chama é a API, que confere o
-- escritório antes.
-- ==========================================================================

alter table public.statements
  add column if not exists auto_motivo text check (auto_motivo is null or length(auto_motivo) <= 1000),
  add column if not exists auto_tentado_em timestamptz;

comment on column public.statements.auto_motivo is
  'Por que o sistema não gerou sozinho o arquivo do Domínio deste extrato (classificação ainda sem conta, extrato anterior não gerado...). Nulo = não segurou.';
comment on column public.statements.auto_tentado_em is
  'Última vez que o sistema tentou gerar sozinho este extrato (não tenta de novo enquanto nada mudar).';

alter table public.export_files
  add column if not exists automatico boolean not null default false;

comment on column public.export_files.automatico is
  'Gerado pelo sistema (cliente classificou 100% e todas as classificações já tinham conta), sem ninguém clicar em Gerar.';

-- --------------------------------------------------------------------------
-- historico_contas_classificacao: nos extratos já gerados do cliente PELO
-- MÓDULO CLASSIFICAÇÕES, quantos lançamentos de cada classificação foram para
-- cada conta, mês a mês. No Classificações só a classificação decide a conta —
-- a descrição do extrato não entra; na Importação é o contrário (a conta vem
-- da descrição, pela memória) e ela fica de fora daqui (decisão do usuário,
-- 2026-12-11). p_de/p_ate = página (linhas de p_de a p_ate, como o
-- .range() da API: o Supabase devolve no máximo 1000 por vez).
-- --------------------------------------------------------------------------
create or replace function public.historico_contas_classificacao(p_owner uuid, p_client uuid, p_de integer default 0, p_ate integer default 9999)
returns table (
  classificacao_id uuid,
  conta_contabil   text,
  competencia      text,   -- AAAA-MM-DD, fim do período do extrato (texto: compara como texto na API)
  gerado_em        text,   -- AAAA-MM-DDTHH:MI:SS.MSZ (UTC), o arquivo mais novo desse mês
  usos             integer -- lançamentos nessa conta nesse mês
)
language sql
stable
security invoker
set search_path = public
as $$
  select t.classificacao_id,
         btrim(t.conta_contabil),
         to_char(coalesce(s.period_end, s.period_start, s.created_at::date), 'YYYY-MM-DD'),
         to_char(max(e.gerado_em) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
         count(*)::int
    from public.statements s
    join lateral (
      select max(f.gerado_em) as gerado_em
        from public.export_files f
       where f.statement_id = s.id
    ) e on e.gerado_em is not null
    join public.transactions t on t.statement_id = s.id
   where s.owner_id = p_owner
     and s.client_id = p_client
     and s.status = 'gerado'
     and s.origem_modulo = 'classificacao'
     and not coalesce(t.ignorado, false)
     and t.classificacao_id is not null
     and coalesce(btrim(t.conta_contabil), '') <> ''
     and not (coalesce(t.regra_sistema, '') = 'transferencia' and t.transferencia_par_id is not null)
   group by 1, 2, 3
   order by 1, 2, 3
  offset greatest(p_de, 0)
   limit greatest(p_ate - p_de + 1, 0)
$$;

revoke all on function public.historico_contas_classificacao(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.historico_contas_classificacao(uuid, uuid, integer, integer) to service_role;

-- --------------------------------------------------------------------------
-- aplicar_contas_automaticas: grava a conta de cada lançamento (p_contas =
-- [{id, conta_contabil, hist_code}]) do extrato do escritório p_owner; o
-- código de histórico só entra onde estava vazio. Não mexe na classificação
-- (a aprovação do cliente continua valendo).
-- --------------------------------------------------------------------------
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
         origem_preenchimento = 'memoria',
         updated_at           = now()
    from jsonb_to_recordset(p_contas) as u(id uuid, conta_contabil text, hist_code text)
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

-- --------------------------------------------------------------------------
-- painel_extratos (0041) + auto_motivo e automatico. Mudou o retorno: a
-- função velha sai antes.
-- --------------------------------------------------------------------------
drop function if exists public.painel_extratos(date, date);

create function public.painel_extratos(p_de date, p_ate date)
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
  na_pasta_nome             text,
  auto_motivo               text,
  automatico                boolean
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
         e.na_pasta_nome,
         s.auto_motivo,
         coalesce(e.automatico, false)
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
      select f.gerado_em, f.filename, f.na_pasta_em, f.na_pasta_pc, f.na_pasta_nome, f.automatico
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
