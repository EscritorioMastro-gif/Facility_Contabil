-- ==========================================================================
-- 0040_classificacao_pelo_sistema.sql
-- O sistema classifica sozinho o que não depende do cliente (pedido do user
-- em 2026-12-10). É a exceção à 0031 ("só o cliente classifica"):
--
-- 1. Aplicação, resgate e rendimento líquido de aplicação: a descrição é fixa
--    de cada banco ("APL APLIC AUT MAIS", "RES APLIC AUT MAIS", "BB Rende
--    Fácil", "RESGATE INVEST FACIL", ...). Cliente classificava resgate como
--    Serviços Prestados (receita). Vem classificado e o cliente não troca.
--
-- 2. Transferência entre contas da própria empresa: quando chega o extrato de
--    outra conta da mesma empresa e um lançamento casa com o outro lado
--    (mesmo valor, sentido oposto, no mesmo dia ou até 2 dias úteis depois,
--    com o CNPJ ou o nome da empresa na descrição de um dos dois), os DOIS
--    viram "TRANSFERÊNCIA ENTRE CONTAS", travados — mesmo que o cliente já
--    tenha aprovado o do extrato mais antigo (fica marcado "alterado pelo
--    sistema" e a classificação de antes fica guardada). Se o extrato antigo
--    já saiu da classificação (puxado ou gerado pro Domínio), o escritório vê
--    um aviso (statements.sistema_alterou_em).
--
-- 3. O cliente só escolhe "TRANSFERÊNCIA ENTRE CONTAS" se existir a
--    contrapartida (mesmo valor, sentido oposto, 0–2 dias úteis) em outra
--    conta da empresa; senão recebe uma mensagem dizendo onde procurou.
--
-- No arquivo do Domínio a transferência vira UM lançamento: no extrato que
-- recebeu (débito no banco dele, crédito no banco que pagou); a saída do outro
-- extrato não gera lançamento (backend, rota de exportação).
--
-- A marca fica em transactions.regra_sistema (e não em classificacao_origem,
-- que a aprovação e o portal limpam). A memória não aprende com lançamento
-- marcado pelo sistema (senão sugeriria transferência para quem não tem par).
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. colunas
-- --------------------------------------------------------------------------
alter table public.transactions
  add column if not exists regra_sistema text
    check (regra_sistema is null or regra_sistema in ('aplicacao', 'resgate', 'rendimento', 'transferencia')),
  add column if not exists transferencia_par_id uuid references public.transactions (id) on delete set null,
  -- classificação que o lançamento tinha antes de o sistema trocar (sem FK: a
  -- 0032 só permite uma ligação entre transactions e classificacoes)
  add column if not exists sistema_antes_id uuid,
  -- o sistema trocou uma classificação que o cliente já tinha aprovado
  add column if not exists sistema_alterou_em timestamptz;

create index if not exists transactions_transferencia_par_idx
  on public.transactions (transferencia_par_id) where transferencia_par_id is not null;

comment on column public.transactions.regra_sistema is
  'Classificado pelo sistema (o cliente não troca): aplicacao | resgate | rendimento (termo fixo do banco) | transferencia (par em outra conta da empresa).';
comment on column public.transactions.transferencia_par_id is
  'Transferência entre contas: o lançamento do outro lado, no extrato de outra conta da mesma empresa.';
comment on column public.transactions.sistema_antes_id is
  'Classificação que o lançamento tinha (aprovada ou escolhida pelo cliente) antes de o sistema marcar como transferência/aplicação.';
comment on column public.transactions.sistema_alterou_em is
  'Quando o sistema trocou a classificação que o cliente já tinha aprovado.';

alter table public.statements
  add column if not exists sistema_alterou_em timestamptz;
comment on column public.statements.sistema_alterou_em is
  'O sistema marcou transferência entre contas neste extrato depois que ele saiu da classificação (puxado/gerado): o escritório confere e, se já gerou, refaz o lote. Limpa ao gerar de novo.';

alter table public.classificacoes_gerais
  add column if not exists regra_sistema text
    check (regra_sistema is null or regra_sistema in ('aplicacao', 'resgate', 'rendimento', 'transferencia'));
create unique index if not exists classificacoes_gerais_regra_uq
  on public.classificacoes_gerais (owner_id, direction, regra_sistema) where regra_sistema is not null;
comment on column public.classificacoes_gerais.regra_sistema is
  'Item da lista geral que o sistema usa sozinho (aplicação, resgate, rendimento, transferência entre contas).';

-- --------------------------------------------------------------------------
-- 2. regras puras (sem tabela)
-- --------------------------------------------------------------------------

-- Aplicação / resgate / rendimento pela descrição do banco (só o "molde": sem
-- números nem pontuação). Termos vistos nos extratos dos clientes até
-- 2026-12-10 — termo novo de banco entra aqui. Acento nas duas caixas: o
-- banco de teste roda com locale C (upper/~* não tratam acento).
create or replace function public.regra_aplicacao(p_descricao text, p_direction text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when x ~* '^BB RENDE F[AÁaá]CIL( RENDE F[AÁaá]CIL)?$'
      then case p_direction when 'saida' then 'aplicacao' when 'entrada' then 'resgate' end
    when p_direction = 'saida'
         and x ~* '^(APL APLIC AUT MAIS|APLIC INVEST FACIL|APLICA[CÇcç][AÃaã]O RDB( TRANSFER[EÊeê]NCIA DE SA[IÍií]DA)?)$'
      then 'aplicacao'
    when p_direction = 'entrada'
         and x ~* '^(RES APLIC AUT MAIS|RESGATE INVEST FACIL|RESGATE RDB( TRANSFER[EÊeê]NCIA DE ENTRADA)?|RESGATE RDC)$'
      then 'resgate'
    when p_direction = 'entrada'
         and x ~* '^((RENDIMENTOS )?REND PAGO APLIC AUT MAIS|RENTAB INVEST FACILCRED|RENDIMENTO L[IÍií]QUIDO DE CONTAMAX|RENDIMENTOS DE APLICA[CÇcç][OÕoõ]ES AUTOM[AÁaá]TICAS)( |$)'
      then 'rendimento'
  end
  from (
    select btrim(regexp_replace(regexp_replace(coalesce(p_descricao, ''), '[^A-Za-zÀ-ÿ ]+', ' ', 'g'), '\s+', ' ', 'g')) as x
  ) d
$$;

-- p_data + p_dias dias úteis (negativo = para trás). Dia útil = segunda a
-- sexta fora dos feriados nacionais de data fixa (os móveis — carnaval,
-- sexta-feira santa, corpus christi — contam como úteis: no máximo o prazo
-- fica um dia mais curto naquela semana).
create or replace function public.dia_util_mais(p_data date, p_dias integer)
returns date
language plpgsql
immutable
set search_path = ''
as $$
declare
  d date := p_data;
  falta integer := abs(coalesce(p_dias, 0));
  passo integer := case when coalesce(p_dias, 0) < 0 then -1 else 1 end;
begin
  while falta > 0 loop
    d := d + passo;
    if extract(isodow from d) < 6
       and to_char(d, 'MM-DD') not in ('01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25') then
      falta := falta - 1;
    end if;
  end loop;
  return d;
end;
$$;

-- A descrição traz documento (CPF/CNPJ) de OUTRA pessoa? CPF formatado ou 11
-- dígitos soltos, ou CNPJ/raiz de CNPJ diferente do da empresa.
create or replace function public.descricao_com_outro_documento(p_descricao text, p_doc text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  m text[];
  dig text;
  raiz text := case when length(coalesce(p_doc, '')) = 14 then left(p_doc, 8) else coalesce(p_doc, '') end;
begin
  for m in
    select regexp_matches(coalesce(p_descricao, ''),
      '(?:^|[^0-9])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}[. ]?\d{3}[. ]?\d{3}(?:/?\d{4}-?\d{2})?|\d{11})(?=[^0-9]|$)', 'g')
  loop
    dig := regexp_replace(m[1], '[^0-9]', '', 'g');
    if length(dig) = 11 then
      if dig <> coalesce(p_doc, '') then
        return true;
      end if;
    elsif left(dig, 8) <> raiz then
      return true;
    end if;
  end loop;
  return false;
end;
$$;

-- A descrição é da própria empresa? O CNPJ (raiz, em qualquer formato: "57.513.047",
-- "57 513 047", "57513047000176") ou o CPF de quem é a empresa; ou o nome da
-- empresa (sem LTDA/ME/...; 2+ palavras) sem documento de outra pessoa junto —
-- empresa com o nome do dono: Pix para o CPF do dono é retirada, não transferência.
create or replace function public.descricao_da_propria_empresa(p_descricao text, p_doc text, p_razao text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  digitos text := regexp_replace(coalesce(p_descricao, ''), '[^0-9]', '', 'g');
  raiz text := case when length(coalesce(p_doc, '')) = 14 then left(p_doc, 8) else coalesce(p_doc, '') end;
  nome text;
  texto text := ' ' || upper(regexp_replace(coalesce(p_descricao, ''), '\s+', ' ', 'g')) || ' ';
begin
  if length(raiz) >= 8 and position(raiz in digitos) > 0 then
    return true;
  end if;
  nome := upper(' ' || regexp_replace(coalesce(p_razao, ''), '[.,]', ' ', 'g') || ' ');
  nome := regexp_replace(nome, '\s+(LTDA|LIMITADA|ME|EPP|EIRELI|SLU|MEI|S A|SA|S/A)(?=\s)', ' ', 'g');
  nome := btrim(regexp_replace(nome, '\s+', ' ', 'g'));
  if length(nome) < 8 or position(' ' in nome) = 0 then
    return false;
  end if;
  return position(' ' || nome || ' ' in texto) > 0
     and not public.descricao_com_outro_documento(p_descricao, p_doc);
end;
$$;

-- --------------------------------------------------------------------------
-- 3. itens que o sistema usa: lista geral do escritório + lista da empresa
-- --------------------------------------------------------------------------
create or replace function public.geral_do_sistema(p_owner uuid, p_direction text, p_regra text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome text := case p_regra
    when 'aplicacao' then 'APLICAÇÃO FINANCEIRA'
    when 'resgate' then 'RESGATE FINANCEIRO'
    when 'rendimento' then 'RENDIMENTO LÍQUIDO'
    when 'transferencia' then 'TRANSFERÊNCIA ENTRE CONTAS'
  end;
  v_id uuid;
begin
  if v_nome is null then
    raise exception 'Regra do sistema desconhecida: %', p_regra using errcode = '22023';
  end if;
  select g.id into v_id
    from public.classificacoes_gerais g
   where g.owner_id = p_owner and g.direction = p_direction and g.regra_sistema = p_regra;
  if v_id is not null then
    return v_id;
  end if;
  select g.id into v_id
    from public.classificacoes_gerais g
   where g.owner_id = p_owner and g.direction = p_direction and lower(btrim(g.nome)) = lower(v_nome);
  if v_id is not null then
    update public.classificacoes_gerais set regra_sistema = p_regra where id = v_id;
    return v_id;
  end if;
  insert into public.classificacoes_gerais (owner_id, direction, nome, regra_sistema, criado_por)
  values (p_owner, p_direction, v_nome, p_regra, null)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.classificacao_do_sistema(p_client uuid, p_direction text, p_regra text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
  g record;
  v_id uuid;
begin
  select c.owner_id into v_owner from public.clients c where c.id = p_client;
  -- antes, numa variável: dentro do WHERE a função rodaria por linha e o item
  -- recém-criado não apareceria nessa mesma consulta
  v_id := public.geral_do_sistema(v_owner, p_direction, p_regra);
  select id, nome into g from public.classificacoes_gerais where id = v_id;
  v_id := null;
  select c.id into v_id
    from public.classificacoes c
   where c.client_id = p_client
     and c.direction = p_direction
     and (c.geral_id = g.id or lower(btrim(c.nome)) = lower(btrim(g.nome)))
   order by (c.geral_id is not distinct from g.id) desc, c.ativo desc
   limit 1;
  if v_id is null then
    insert into public.classificacoes (owner_id, client_id, direction, nome, geral_id)
    values (v_owner, p_client, p_direction, g.nome, g.id)
    returning id into v_id;
  else
    update public.classificacoes
       set ativo = true, geral_id = coalesce(geral_id, g.id)
     where id = v_id and (not ativo or geral_id is null);
  end if;
  return v_id;
end;
$$;

-- a classificação é a "TRANSFERÊNCIA ENTRE CONTAS" do sistema?
create or replace function public.eh_classificacao_de_transferencia(p_classificacao uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.classificacoes c
      join public.classificacoes_gerais g on g.id = c.geral_id
     where c.id = p_classificacao and g.regra_sistema = 'transferencia'
  )
$$;

-- --------------------------------------------------------------------------
-- 4. marcar (só pelas funções abaixo, como dono da tabela)
-- --------------------------------------------------------------------------
create or replace function public.marcar_pelo_sistema(p_tx uuid, p_regra text, p_par uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_class uuid;
  v_antes uuid;
begin
  select t.id, t.direction, t.classificacao_id, t.classificacao_origem, t.aprovado_classificacao_id,
         s.id as statement_id, s.client_id, s.status
    into r
    from public.transactions t
    join public.statements s on s.id = t.statement_id
   where t.id = p_tx
     for update of t;
  if not found then
    return;
  end if;
  v_class := public.classificacao_do_sistema(r.client_id, r.direction, p_regra);
  -- o que o cliente tinha (aprovado, ou escolhido por ele); sugestão da memória não conta
  v_antes := coalesce(r.aprovado_classificacao_id,
                      case when r.classificacao_origem is null then r.classificacao_id end);
  update public.transactions
     set classificacao_id = v_class,
         classificacao_origem = null,
         regra_sistema = p_regra,
         transferencia_par_id = p_par,
         sistema_antes_id = case when v_antes is distinct from v_class then v_antes end,
         sistema_alterou_em = case
           when r.aprovado_classificacao_id is not null and r.aprovado_classificacao_id is distinct from v_class then now()
         end,
         updated_at = now()
   where id = p_tx;
  if r.status in ('revisao', 'gerado') and r.classificacao_id is distinct from v_class then
    update public.statements set sistema_alterou_em = now() where id = r.statement_id;
  end if;
end;
$$;

-- a contrapartida de um lançamento: mesmo valor, sentido oposto, em outro
-- extrato do módulo Classificação da mesma empresa com OUTRA conta, ainda sem
-- par e não marcado pelo sistema; a saída no mesmo dia da entrada ou até 2
-- dias úteis antes. Um para um, pela data mais perto.
-- Nenhuma das duas descrições pode trazer documento de outra pessoa; com
-- p_exigir_empresa (o sistema sozinho), o CNPJ/nome da empresa tem de estar
-- numa delas; sem (o cliente escolheu transferência), não precisa.
create or replace function public.contrapartida_da_transferencia(p_tx uuid, p_exigir_empresa boolean)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  l record;
  v_par uuid;
begin
  select t.id, t.data, t.valor, t.direction, t.descricao_raw, s.id as statement_id, s.client_id,
         s.conta_chave, c.cnpj, c.razao_social
    into l
    from public.transactions t
    join public.statements s on s.id = t.statement_id
    join public.clients c on c.id = s.client_id
   where t.id = p_tx
     and not t.ignorado
     and s.origem_modulo = 'classificacao';
  if not found or l.conta_chave is null then
    return null;
  end if;
  select t2.id into v_par
    from public.transactions t2
    join public.statements s2 on s2.id = t2.statement_id
   where s2.client_id = l.client_id
     and s2.id <> l.statement_id
     and s2.origem_modulo = 'classificacao'
     and s2.conta_chave is not null
     and s2.conta_chave <> l.conta_chave
     and not t2.ignorado
     and t2.transferencia_par_id is null
     and t2.regra_sistema is null
     and t2.valor = l.valor
     and t2.direction <> l.direction
     and case when l.direction = 'saida'
              then t2.data between l.data and public.dia_util_mais(l.data, 2)
              else l.data between t2.data and public.dia_util_mais(t2.data, 2) end
     -- documento de outra pessoa em qualquer dos dois lados: não é da empresa
     and not public.descricao_com_outro_documento(l.descricao_raw, l.cnpj)
     and not public.descricao_com_outro_documento(t2.descricao_raw, l.cnpj)
     and (not p_exigir_empresa
          or public.descricao_da_propria_empresa(l.descricao_raw, l.cnpj, l.razao_social)
          or public.descricao_da_propria_empresa(t2.descricao_raw, l.cnpj, l.razao_social))
   order by abs(t2.data - l.data), t2.data, s2.created_at, t2.ordem
   limit 1;
  return v_par;
end;
$$;

-- --------------------------------------------------------------------------
-- 5. o que o backend chama
-- --------------------------------------------------------------------------

-- Depois de gravar um extrato no módulo Classificação: aplicação/resgate/
-- rendimento pelos termos do banco + transferências com as outras contas da
-- empresa. Login do escritório: só extrato do escritório dele; portal (secret
-- key): o backend já conferiu o acesso.
create or replace function public.classificar_pelo_sistema(p_statement uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  l record;
  v_par uuid;
  n_aplic integer := 0;
  n_transf integer := 0;
begin
  select st.id, st.owner_id, st.client_id, st.origem_modulo, st.conta_chave
    into s
    from public.statements st
   where st.id = p_statement;
  if not found or (auth.uid() is not null and s.owner_id is distinct from public.escritorio_atual()) then
    raise exception 'Extrato não encontrado.' using errcode = 'P0002';
  end if;
  if s.origem_modulo is distinct from 'classificacao' then
    return jsonb_build_object('aplicacoes', 0, 'transferencias', 0);
  end if;

  for l in
    select t.id, public.regra_aplicacao(t.descricao_raw, t.direction) as regra
      from public.transactions t
     where t.statement_id = p_statement
       and not t.ignorado
       and t.regra_sistema is null
       and public.regra_aplicacao(t.descricao_raw, t.direction) is not null
     order by t.ordem
  loop
    perform public.marcar_pelo_sistema(l.id, l.regra, null);
    n_aplic := n_aplic + 1;
  end loop;

  if s.conta_chave is not null then
    for l in
      select t.id
        from public.transactions t
       where t.statement_id = p_statement
         and not t.ignorado
         and t.regra_sistema is null
         and t.transferencia_par_id is null
         -- só quem tem candidato de mesmo valor e sentido oposto em outra conta
         and exists (
           select 1
             from public.transactions t2
             join public.statements s2 on s2.id = t2.statement_id
            where s2.client_id = s.client_id
              and s2.id <> s.id
              and s2.origem_modulo = 'classificacao'
              and s2.conta_chave is not null
              and s2.conta_chave <> s.conta_chave
              and t2.valor = t.valor
              and t2.direction <> t.direction
              and t2.data between t.data - 7 and t.data + 7
         )
       order by t.data, t.ordem
    loop
      v_par := public.contrapartida_da_transferencia(l.id, true);
      if v_par is not null then
        perform public.marcar_pelo_sistema(l.id, 'transferencia', v_par);
        perform public.marcar_pelo_sistema(v_par, 'transferencia', l.id);
        n_transf := n_transf + 1;
      end if;
    end loop;
  end if;

  return jsonb_build_object('aplicacoes', n_aplic, 'transferencias', n_transf);
end;
$$;

-- O cliente escolheu "TRANSFERÊNCIA ENTRE CONTAS" num lançamento (portal):
-- com contrapartida, marca os dois (p_gravar); sem, devolve a mensagem.
create or replace function public.escolher_transferencia(p_tx uuid, p_gravar boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  l record;
  v_par uuid;
  v_contas text;
  v_de date;
  v_ate date;
  v_valor text;
begin
  select t.id, t.data, t.valor, t.direction, t.regra_sistema, t.transferencia_par_id,
         s.id as statement_id, s.client_id, s.conta_chave
    into l
    from public.transactions t
    join public.statements s on s.id = t.statement_id
   where t.id = p_tx;
  if not found then
    raise exception 'Lançamento não encontrado.' using errcode = 'P0002';
  end if;
  if l.regra_sistema = 'transferencia' and l.transferencia_par_id is not null then
    return jsonb_build_object('ok', true, 'par', l.transferencia_par_id);
  end if;
  if l.regra_sistema is not null then
    return jsonb_build_object('ok', false, 'mensagem',
      'Este lançamento foi classificado pelo sistema e não pode ser trocado.');
  end if;

  v_par := public.contrapartida_da_transferencia(p_tx, false);
  if v_par is not null then
    if p_gravar then
      perform public.marcar_pelo_sistema(p_tx, 'transferencia', v_par);
      perform public.marcar_pelo_sistema(v_par, 'transferencia', p_tx);
    end if;
    return jsonb_build_object('ok', true, 'par', v_par);
  end if;

  select string_agg(distinct 'conta ' || s2.conta_chave, ', ')
    into v_contas
    from public.statements s2
   where s2.client_id = l.client_id
     and s2.id <> l.statement_id
     and s2.origem_modulo = 'classificacao'
     and s2.conta_chave is not null
     and s2.conta_chave is distinct from l.conta_chave;
  if l.direction = 'entrada' then
    v_de := public.dia_util_mais(l.data, -2);
    v_ate := l.data;
  else
    v_de := l.data;
    v_ate := public.dia_util_mais(l.data, 2);
  end if;
  -- vírgula/ponto fixos no molde (G/D dependeriam do locale do banco)
  v_valor := 'R$ ' || replace(replace(replace(to_char(l.valor, 'FM999,999,990.00'), ',', '#'), '.', ','), '#', '.');
  return jsonb_build_object('ok', false, 'mensagem',
    case
      when l.conta_chave is null then
        'Não dá para conferir a transferência: o número da conta deste extrato não foi reconhecido. Escolha outra classificação ou fale com o escritório.'
      when v_contas is null then
        format('Não é transferência entre contas: ainda não há extrato de outra conta da empresa no sistema. '
               || 'Se o dinheiro %s outra conta da empresa, envie o extrato dela e deixe este lançamento sem classificação por enquanto; se não, escolha outra classificação.',
               case when l.direction = 'entrada' then 'veio de' else 'foi para' end)
      else
        format('Não é transferência entre contas: não há %s de %s entre %s e %s nas outras contas da empresa já enviadas (%s). '
               || 'Se o dinheiro %s outra conta da empresa, envie o extrato dela e deixe este lançamento sem classificação por enquanto; se não, escolha outra classificação.',
               case when l.direction = 'entrada' then 'uma saída' else 'uma entrada' end,
               v_valor, to_char(v_de, 'DD/MM'), to_char(v_ate, 'DD/MM'), v_contas,
               case when l.direction = 'entrada' then 'veio de' else 'foi para' end)
    end);
end;
$$;

-- --------------------------------------------------------------------------
-- 6. travas
-- --------------------------------------------------------------------------

-- Escritório, anônimo e portal (secret key) não marcam nem desmarcam o que é
-- do sistema, não trocam a classificação de lançamento marcado e não escolhem
-- "TRANSFERÊNCIA ENTRE CONTAS" direto (o portal passa por escolher_transferencia).
create or replace function public.transactions_protege_sistema()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon', 'service_role') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.regra_sistema is not null or new.transferencia_par_id is not null
       or new.sistema_antes_id is not null or new.sistema_alterou_em is not null then
      raise exception 'Só o sistema marca aplicação, resgate, rendimento e transferência entre contas.'
        using errcode = '42501';
    end if;
    -- sugestão de transferência vinda de fora do sistema (memória antiga): o
    -- lançamento entra sem classificação e o sistema procura o par depois
    if new.classificacao_id is not null and public.eh_classificacao_de_transferencia(new.classificacao_id) then
      new.classificacao_id := null;
      new.classificacao_origem := null;
    end if;
    return new;
  end if;
  if new.regra_sistema is distinct from old.regra_sistema
     or new.transferencia_par_id is distinct from old.transferencia_par_id
     or new.sistema_antes_id is distinct from old.sistema_antes_id
     or new.sistema_alterou_em is distinct from old.sistema_alterou_em then
    raise exception 'Só o sistema marca aplicação, resgate, rendimento e transferência entre contas.'
      using errcode = '42501';
  end if;
  if old.regra_sistema is not null and new.classificacao_id is distinct from old.classificacao_id then
    raise exception 'Este lançamento foi classificado pelo sistema (aplicação, resgate, rendimento ou transferência entre contas) e não pode ser trocado.'
      using errcode = '42501';
  end if;
  if new.classificacao_id is distinct from old.classificacao_id
     and new.classificacao_id is not null
     and public.eh_classificacao_de_transferencia(new.classificacao_id) then
    raise exception 'Transferência entre contas só vale com a contrapartida no extrato de outra conta da empresa.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.transactions_protege_sistema() from public, anon, authenticated;

drop trigger if exists transactions_protege_sistema on public.transactions;
create trigger transactions_protege_sistema
  before insert or update of classificacao_id, regra_sistema, transferencia_par_id, sistema_antes_id, sistema_alterou_em
  on public.transactions
  for each row execute function public.transactions_protege_sistema();

-- O outro lado sumiu (extrato apagado/reimportado: a FK põe null): o
-- lançamento volta para a classificação de antes (ou sem classificação) e
-- deixa de ser do sistema. Roda como dono da tabela (ação da FK).
create or replace function public.transactions_par_desfeito()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if old.transferencia_par_id is not null and new.transferencia_par_id is null
     and new.regra_sistema = 'transferencia' then
    new.classificacao_id := (select c.id from public.classificacoes c where c.id = new.sistema_antes_id);
    new.classificacao_origem := null;
    new.regra_sistema := null;
    new.sistema_antes_id := null;
    new.sistema_alterou_em := null;
  end if;
  return new;
end;
$$;

revoke all on function public.transactions_par_desfeito() from public, anon, authenticated;

drop trigger if exists transactions_par_desfeito on public.transactions;
create trigger transactions_par_desfeito
  before update of transferencia_par_id on public.transactions
  for each row execute function public.transactions_par_desfeito();

-- --------------------------------------------------------------------------
-- 7. memória: não aprende com o que o sistema marcou
-- --------------------------------------------------------------------------
create or replace function public.memoria_classificacao(
  p_client uuid,
  p_descricoes text[],
  p_excluir uuid default null
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with novas as (
    select distinct d as descricao, public.chave_memoria(d) as chave
      from unnest(p_descricoes) as d
     where public.chave_memoria(d) <> ''
  ),
  usos as (
    select n.descricao, t.direction, t.classificacao_id, count(*) as usos, max(t.data) as ultima
      from novas n
      join public.transactions t on public.chave_memoria(t.descricao_raw) = n.chave
      join public.statements s on s.id = t.statement_id
      join public.classificacoes c on c.id = t.classificacao_id
      left join public.classificacoes_gerais g on g.id = c.geral_id
     where s.client_id = p_client
       and c.client_id = p_client
       and c.ativo
       and not t.ignorado
       and t.classificacao_origem is distinct from 'conferir'
       -- o que o sistema marcou e a transferência (só vale com o par) não viram sugestão
       and t.regra_sistema is null
       and g.regra_sistema is distinct from 'transferencia'
       and (p_excluir is null or t.statement_id <> p_excluir)
     group by n.descricao, t.direction, t.classificacao_id
  )
  select coalesce(
    jsonb_agg(jsonb_build_object(
      'descricao', descricao, 'direction', direction, 'classificacao_id', classificacao_id,
      'usos', usos, 'ultima', ultima
    )),
    '[]'::jsonb
  )
  from usos
$$;
revoke all on function public.memoria_classificacao(uuid, text[], uuid) from public, anon;
grant execute on function public.memoria_classificacao(uuid, text[], uuid) to authenticated, service_role;

-- --------------------------------------------------------------------------
-- 8. permissões
-- --------------------------------------------------------------------------
revoke all on function public.regra_aplicacao(text, text) from public, anon;
grant execute on function public.regra_aplicacao(text, text) to authenticated, service_role;
revoke all on function public.dia_util_mais(date, integer) from public, anon;
grant execute on function public.dia_util_mais(date, integer) to authenticated, service_role;
revoke all on function public.descricao_com_outro_documento(text, text) from public, anon;
grant execute on function public.descricao_com_outro_documento(text, text) to authenticated, service_role;
revoke all on function public.descricao_da_propria_empresa(text, text, text) from public, anon;
grant execute on function public.descricao_da_propria_empresa(text, text, text) to authenticated, service_role;

-- só por dentro (dono da tabela)
revoke all on function public.geral_do_sistema(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.classificacao_do_sistema(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function public.marcar_pelo_sistema(uuid, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.contrapartida_da_transferencia(uuid, boolean) from public, anon, authenticated, service_role;

-- a trava chama (security definer: lê a lista geral sem expor)
revoke all on function public.eh_classificacao_de_transferencia(uuid) from public, anon;
grant execute on function public.eh_classificacao_de_transferencia(uuid) to authenticated, service_role;

revoke all on function public.classificar_pelo_sistema(uuid) from public, anon;
grant execute on function public.classificar_pelo_sistema(uuid) to authenticated, service_role;

revoke all on function public.escolher_transferencia(uuid, boolean) from public, anon, authenticated;
grant execute on function public.escolher_transferencia(uuid, boolean) to service_role;

-- --------------------------------------------------------------------------
-- 9. lista geral de cada escritório já com os itens do sistema
-- --------------------------------------------------------------------------
do $$
declare
  e uuid;
begin
  for e in select distinct m.escritorio_id from public.escritorio_membros m loop
    perform public.geral_do_sistema(e, 'saida', 'aplicacao');
    perform public.geral_do_sistema(e, 'entrada', 'resgate');
    perform public.geral_do_sistema(e, 'entrada', 'rendimento');
    perform public.geral_do_sistema(e, 'entrada', 'transferencia');
    perform public.geral_do_sistema(e, 'saida', 'transferencia');
  end loop;
end $$;

comment on function public.classificar_pelo_sistema is
  'Depois de gravar um extrato do módulo Classificação: classifica aplicação/resgate/rendimento pelos termos do banco e marca as transferências entre contas da empresa (os dois lados, mesmo já aprovados). O cliente não troca o que o sistema marcou.';
comment on function public.escolher_transferencia is
  'Portal: o cliente escolheu TRANSFERÊNCIA ENTRE CONTAS. Com contrapartida em outra conta da empresa (mesmo valor, sentido oposto, 0–2 dias úteis), marca os dois; sem, devolve a mensagem para o cliente.';
