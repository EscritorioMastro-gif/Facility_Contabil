-- ==========================================================================
-- 0038_importacoes_personalizadas.sql — módulo "Importações Personalizadas"
--
-- Pedido de 2026-11-30. Módulo próprio, só do escritório (o login de cliente
-- nunca vê), entre a Importação e a Classificação:
--
--   * só planilha (Excel), com as colunas escolhidas na mão;
--   * a conta bancária NÃO existe aqui: quem digita a conta de DÉBITO e a de
--     CRÉDITO de cada lançamento é o operador;
--   * na planilha ele marca a coluna da "Conta Débito" e a da "Conta Crédito"
--     — as descrições (ex.: "Energia elétrica", "CEMIG") — e, pelas
--     descrições, digita as contas contábeis. A mesma coluna pode ser também
--     histórico;
--   * memória: a descrição lembra a conta digitada, separada por lado (débito
--     / crédito). A próxima planilha do cliente já vem preenchida;
--   * arquivo do Domínio: D conta_debito / C conta_credito em cada linha.
--
-- Tudo em tabelas próprias: não mexe em statements/transactions (extrato de
-- banco), no saldo do cliente nem na memória da Importação (mapping_rules).
-- A tentativa anterior (0036, desfeita na 0037) tinha encaixado isso dentro
-- da importação de extrato.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- Uma planilha importada
-- --------------------------------------------------------------------------
create table if not exists public.personalizadas (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default public.escritorio_atual() references auth.users (id) on delete restrict,
  criado_por    uuid default auth.uid() references auth.users (id) on delete set null,
  client_id     uuid not null references public.clients (id) on delete restrict,
  arquivo_nome  text not null,
  formato       text not null check (formato in ('xls', 'xlsx')),
  -- colunas escolhidas: {aba, data, valor, historico[], debito?, credito?, excluir[]}
  -- (índice 0 = coluna A); é por ela que a próxima planilha do cliente já abre pronta
  mapeamento    jsonb not null check (jsonb_typeof(mapeamento) = 'object'),
  period_start  date,
  period_end    date,
  lote_numero   integer not null default 1 check (lote_numero between 0 and 99999999),
  -- código de histórico do Domínio que os lançamentos nascem usando
  hist_code     text not null check (hist_code ~ '^[0-9]{1,6}$'),
  status        text not null default 'revisao' check (status in ('revisao', 'gerado')),
  -- { qtd, ignorados }: quantos lançamentos vão pro arquivo e quantos estão
  -- inativados. Só contagem — o módulo não soma valores.
  totais        jsonb not null default '{}'::jsonb,
  gerado_em     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists personalizadas_cliente_idx on public.personalizadas (client_id, created_at desc);
create index if not exists personalizadas_dono_idx on public.personalizadas (owner_id, created_at desc);
drop trigger if exists personalizadas_set_updated_at on public.personalizadas;
create trigger personalizadas_set_updated_at before update on public.personalizadas
  for each row execute function public.set_updated_at();

comment on table public.personalizadas is
  'Importações Personalizadas: uma planilha importada com débito e crédito digitados pelo operador (sem conta de banco). Só o escritório.';

-- --------------------------------------------------------------------------
-- Os lançamentos da planilha
-- --------------------------------------------------------------------------
create table if not exists public.personalizada_lancamentos (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null default public.escritorio_atual() references auth.users (id) on delete restrict,
  importacao_id      uuid not null references public.personalizadas (id) on delete cascade,
  ordem              integer not null,
  -- linha da planilha (1 = primeira), pra achar o lançamento no Excel
  linha              integer,
  data               date not null,
  valor              numeric(14, 2) not null check (valor > 0),
  historico          text not null default '',
  -- o texto das colunas "Conta Débito" e "Conta Crédito" da planilha
  descricao_debito   text,
  descricao_credito  text,
  conta_debito       text,
  conta_credito      text,
  -- de onde veio cada conta: vazio | manual | memoria | conferir (a memória já viu contas diferentes)
  origem_debito      text not null default 'vazio' check (origem_debito in ('vazio', 'manual', 'memoria', 'conferir')),
  origem_credito     text not null default 'vazio' check (origem_credito in ('vazio', 'manual', 'memoria', 'conferir')),
  hist_code          text,
  -- inativado: fica na tela, não vai pro arquivo
  ignorado           boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists personalizada_lancamentos_importacao_idx
  on public.personalizada_lancamentos (importacao_id, ordem);
drop trigger if exists personalizada_lancamentos_set_updated_at on public.personalizada_lancamentos;
create trigger personalizada_lancamentos_set_updated_at before update on public.personalizada_lancamentos
  for each row execute function public.set_updated_at();

-- --------------------------------------------------------------------------
-- Memória: descrição → conta, por cliente e por lado. UMA conta por descrição
-- (vale a última usada); `conferir` = na última vez a mesma descrição saiu com
-- contas diferentes na mesma planilha — a próxima vem preenchida, mas marcada.
-- --------------------------------------------------------------------------
create table if not exists public.personalizada_memorias (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null default public.escritorio_atual() references auth.users (id) on delete restrict,
  client_id     uuid not null references public.clients (id) on delete cascade,
  lado          text not null check (lado in ('debito', 'credito')),
  -- chave da descrição: maiúsculas, sem acento, espaços simples
  descricao     text not null check (btrim(descricao) <> ''),
  -- como estava escrito na planilha (pra mostrar na tela)
  rotulo        text not null default '',
  conta         text not null check (conta ~ '^[0-9]{1,7}$'),
  conferir      boolean not null default false,
  hits          integer not null default 1,
  last_used_at  timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  unique (client_id, lado, descricao)
);

-- --------------------------------------------------------------------------
-- Quem vê o quê: só o escritório dono. Login de cliente nunca toca (e o
-- portal não tem rota nenhuma pra este módulo).
-- --------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['personalizadas', 'personalizada_lancamentos', 'personalizada_memorias']
  loop
    execute format('alter table public.%1$I enable row level security', t);
    execute format('revoke all on table public.%1$I from anon', t);
    execute format('drop policy if exists %1$I_select on public.%1$I', t);
    execute format('drop policy if exists %1$I_insert on public.%1$I', t);
    execute format('drop policy if exists %1$I_update on public.%1$I', t);
    execute format('drop policy if exists %1$I_delete on public.%1$I', t);
    execute format('drop policy if exists %1$I_sem_login_de_cliente on public.%1$I', t);
    execute format($f$
      create policy %1$I_sem_login_de_cliente on public.%1$I
        as restrictive for all to authenticated
        using ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'papel', '')) <> 'cliente')
        with check ((select coalesce(auth.jwt() -> 'app_metadata' ->> 'papel', '')) <> 'cliente')
    $f$, t);
    execute format($f$
      create policy %1$I_select on public.%1$I for select to authenticated
        using (owner_id = (select public.escritorio_atual()))
    $f$, t);
    execute format($f$
      create policy %1$I_insert on public.%1$I for insert to authenticated
        with check (owner_id = (select public.escritorio_atual()))
    $f$, t);
    execute format($f$
      create policy %1$I_update on public.%1$I for update to authenticated
        using (owner_id = (select public.escritorio_atual()))
        with check (owner_id = (select public.escritorio_atual()))
    $f$, t);
    execute format($f$
      create policy %1$I_delete on public.%1$I for delete to authenticated
        using (owner_id = (select public.escritorio_atual()))
    $f$, t);
  end loop;
end $$;

-- --------------------------------------------------------------------------
-- Salvar a Revisão: as duas contas, o código de histórico e o inativar de
-- cada lançamento, de uma vez. Só os da importação e do escritório de quem pede.
-- --------------------------------------------------------------------------
create or replace function public.personalizada_salvar(p_importacao uuid, p_updates jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  affected integer;
begin
  update public.personalizada_lancamentos l
  set
    conta_debito   = nullif(btrim(u.conta_debito), ''),
    conta_credito  = nullif(btrim(u.conta_credito), ''),
    hist_code      = nullif(btrim(u.hist_code), ''),
    ignorado       = coalesce(u.ignorado, false),
    origem_debito  = coalesce(nullif(btrim(u.origem_debito), ''), l.origem_debito),
    origem_credito = coalesce(nullif(btrim(u.origem_credito), ''), l.origem_credito)
  from jsonb_to_recordset(p_updates) as u(
    id             uuid,
    conta_debito   text,
    conta_credito  text,
    hist_code      text,
    ignorado       boolean,
    origem_debito  text,
    origem_credito text
  )
  where l.id = u.id
    and l.importacao_id = p_importacao
    and l.owner_id = (select public.escritorio_atual());

  get diagnostics affected = row_count;
  return affected;
end;
$$;

-- --------------------------------------------------------------------------
-- Aprender: cada descrição fica com a conta usada agora. p_rows = uma linha
-- por lançamento e por lado: [{lado, descricao, rotulo, conta}]. Descrição
-- com contas diferentes nesta leva: fica a mais usada, marcada pra conferir.
-- --------------------------------------------------------------------------
create or replace function public.personalizada_aprender(p_client uuid, p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  n integer;
begin
  -- cliente de outro escritório (ou que não existe): a RLS esconde, não aprende nada
  if not exists (select 1 from public.clients c where c.id = p_client) then
    return 0;
  end if;

  insert into public.personalizada_memorias (owner_id, client_id, lado, descricao, rotulo, conta, conferir, hits, last_used_at)
  select public.escritorio_atual(), p_client, g.lado, g.descricao, g.rotulo, g.conta, g.contas > 1, 1, now()
  from (
    select r.lado, r.descricao, r.conta,
           max(r.rotulo) as rotulo,
           count(*) over (partition by r.lado, r.descricao) as contas,
           row_number() over (partition by r.lado, r.descricao order by count(*) desc, r.conta) as pos
    from (
      select e.val->>'lado' as lado,
             btrim(e.val->>'descricao') as descricao,
             coalesce(btrim(e.val->>'rotulo'), '') as rotulo,
             btrim(e.val->>'conta') as conta
      from jsonb_array_elements(p_rows) as e(val)
    ) r
    where r.lado in ('debito', 'credito')
      and coalesce(r.descricao, '') <> ''
      and r.conta ~ '^[0-9]{1,7}$'
    group by r.lado, r.descricao, r.conta
  ) g
  where g.pos = 1
  on conflict (client_id, lado, descricao) do update set
    conta = excluded.conta,
    conferir = excluded.conferir,
    rotulo = excluded.rotulo,
    hits = public.personalizada_memorias.hits + 1,
    last_used_at = now();

  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.personalizada_salvar(uuid, jsonb) from public, anon;
revoke all on function public.personalizada_aprender(uuid, jsonb) from public, anon;
grant execute on function public.personalizada_salvar(uuid, jsonb) to authenticated, service_role;
grant execute on function public.personalizada_aprender(uuid, jsonb) to authenticated, service_role;
