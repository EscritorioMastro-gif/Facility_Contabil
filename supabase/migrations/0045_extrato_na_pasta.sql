-- ==========================================================================
-- 0045_extrato_na_pasta.sql — pedido de 2026-12-17: o extrato original (o
-- PDF que entrou pela Classificação ou pela Importação) vai para a pasta
-- "Extratos do Facility" da Conferência Contábil, junto com o arquivo do
-- Domínio (0041).
--
-- O original já fica guardado no bucket "statements" (statements.storage_path)
-- desde a 0002. Aqui:
-- 1) statements ganha onde/quando o original foi gravado na pasta;
-- 2) pasta_extratos_pendentes: os extratos com o arquivo do Domínio gerado
--    cujo original ainda não foi para a pasta (o PC da Conferência pergunta
--    junto com os arquivos do Domínio — painel/pasta.ts);
-- 3) trocou o arquivo (Reimportar): a marca some e o original novo vai de novo.
-- ==========================================================================

alter table public.statements
  add column if not exists original_na_pasta_em   timestamptz,
  add column if not exists original_na_pasta_pc   text,
  add column if not exists original_na_pasta_nome text;

comment on column public.statements.original_na_pasta_em is
  'Quando um PC da Conferência Contábil gravou o extrato original (storage_path) na pasta "Extratos do Facility" (ou achou ele lá, igual).';

-- --------------------------------------------------------------------------
-- Reimportar troca o arquivo guardado (e os lançamentos): o original que está
-- na pasta ficou velho. Some a marca; a próxima busca leva o novo, e o PC
-- guarda o antigo como ".substituído" (nunca apaga).
-- --------------------------------------------------------------------------
create or replace function public.statements_original_trocado()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.storage_path is distinct from old.storage_path
     or new.arquivo_nome is distinct from old.arquivo_nome
     or new.impressao is distinct from old.impressao then
    new.original_na_pasta_em := null;
    new.original_na_pasta_pc := null;
    new.original_na_pasta_nome := null;
  end if;
  return new;
end;
$$;

revoke all on function public.statements_original_trocado() from public, anon, authenticated;

drop trigger if exists statements_original_trocado on public.statements;
create trigger statements_original_trocado
  before update on public.statements
  for each row execute function public.statements_original_trocado();

-- --------------------------------------------------------------------------
-- pasta_extratos_pendentes: o original de cada extrato com o arquivo do
-- Domínio gerado (status 'gerado') que ainda não foi para a pasta, da
-- competência p_desde em diante. Mesma competência e mesmas contagens da
-- pasta_pendentes (0041), para o nome casar com o do arquivo do Domínio; e o
-- nome com que o último arquivo do Domínio do extrato já foi parar na pasta
-- (dominio_na_pasta_nome): a contagem pode ter mudado desde então, e o
-- original vai com o nome dele (painel/situacao.ts).
-- Só a API chama (depois de conferir a chave do PC), com o escritório da chave.
-- --------------------------------------------------------------------------
create or replace function public.pasta_extratos_pendentes(p_owner uuid, p_desde date)
returns table (
  statement_id         uuid,
  client_id            uuid,
  razao_social         text,
  dominio_code         text,
  competencia          text,
  banco_conta_contabil text,
  period_start         date,
  period_end           date,
  arquivo_nome         text,
  formato              text,
  extratos_no_mes      integer,
  mesma_conta_no_mes   integer,
  dominio_na_pasta_nome text
)
language sql
stable
security invoker
set search_path = public
as $$
  with extratos as (
    select s.*, to_char(coalesce(s.period_end, s.period_start, s.created_at::date), 'YYYY-MM') as comp
      from public.statements s
     where s.owner_id = p_owner and s.status <> 'erro'
  )
  select s.id,
         s.client_id,
         c.razao_social,
         c.dominio_code,
         s.comp,
         s.banco_conta_contabil,
         s.period_start,
         s.period_end,
         s.arquivo_nome,
         s.formato,
         (select count(*)::int from extratos o where o.client_id = s.client_id and o.comp = s.comp),
         (select count(*)::int from extratos o
           where o.client_id = s.client_id and o.comp = s.comp
             and o.banco_conta_contabil is not distinct from s.banco_conta_contabil),
         (select f.na_pasta_nome from public.export_files f
           where f.statement_id = s.id
           order by f.gerado_em desc
           limit 1)
    from extratos s
    join public.clients c on c.id = s.client_id
   where s.status = 'gerado'
     and s.storage_path is not null
     and s.original_na_pasta_em is null
     and s.comp >= to_char(p_desde, 'YYYY-MM')
   order by s.comp, c.dominio_code, s.period_start, s.created_at
$$;

revoke all on function public.pasta_extratos_pendentes(uuid, date) from public, anon, authenticated;
grant execute on function public.pasta_extratos_pendentes(uuid, date) to service_role;
