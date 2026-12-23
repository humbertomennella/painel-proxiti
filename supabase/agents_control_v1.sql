-- ============================================================================
-- PROXITI — Agentes lote 3: fila de decisões, histórico e controle real
-- Pacote para o GPT executar no Supabase (projeto qbqfbrbbsvpftmtfhfab, ATIVO).
-- O Humberto NÃO executa SQL manual. Ler agentes-lote3.md antes de rodar.
--
-- ADITIVO: cria só agent_settings, agent_decisions, agent_activity e RPCs
-- proxiti_agent_*. Não altera tabela, dado nem função existente. Enquanto
-- este SQL não rodar, a dashboard mostra a fila derivada dos dados reais,
-- declara o histórico por começar e mantém os interruptores desabilitados.
--
-- REGRAS QUE ESTE SQL GARANTE NO BANCO (não só na tela):
--  * cliente, anon e técnico não leem nem escrevem nada de agente;
--  * decidir e ligar/desligar só por RPC que exige administrador ativo
--    com MFA pronto (public.proxiti_is_admin(), definição real revisada
--    em 23/12/2026: role='administrator' + status='active' +
--    public.proxiti_mfa_ready(p.id); nenhuma das duas é redefinida aqui);
--  * criar decisão e gravar atividade só por RPC de service-role
--    (Edge Function / fila Muse) — o navegador não insere direto;
--  * agent_activity é append-only: update/delete são barrados por trigger,
--    inclusive para service-role;
--  * nada aqui guarda senha, CPF, cartão, chave Pix ou texto integral de
--    cliente: payload é o rascunho a aprovar, summary é curto e o detalhe
--    mora no chamado/proposta de origem.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- PASSO 0 — DESCOBERTA (rodar primeiro, guardar a saída no relatório)
-- ----------------------------------------------------------------------------

-- 0a. As tabelas de agente ainda não devem existir. Se existirem, PARAR e
--     reportar estrutura/linhas antes de alterar qualquer coisa:
select table_name
from information_schema.tables
where table_schema = 'public' and table_name like 'agent\_%'
order by table_name;

-- 0b. A função de administrador do padrão vigente precisa existir com a
--     definição real: profiles role='administrator' + status='active' +
--     public.proxiti_mfa_ready(p.id). A exigência de MFA é o esperado, não
--     divergência. PARAR e reportar só se divergir dessa definição (função
--     ausente, sem MFA ou outro critério); nunca remover o MFA nem
--     redefinir proxiti_is_admin() ou proxiti_mfa_ready():
select pg_get_functiondef(oid) as definicao
from pg_proc
where pronamespace = 'public'::regnamespace and proname = 'proxiti_is_admin';

-- 0c. profiles precisa ter id/role/status (referência de updated_by etc.):
select column_name, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'profiles'
  and column_name in ('id', 'role', 'status')
order by column_name;

-- ----------------------------------------------------------------------------
-- PASSO 1 — TABELAS (aditivas)
-- ----------------------------------------------------------------------------

create table if not exists public.agent_settings (
  agent_key text primary key
    check (agent_key = '__all__' or agent_key ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  department text not null check (length(btrim(department)) between 2 and 60),
  display_name text not null check (length(btrim(display_name)) between 2 and 80),
  enabled boolean not null default true,
  paused_reason text check (paused_reason is null or length(paused_reason) <= 300),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.agent_settings is
  'Controle liga/desliga por agente + linha __all__ (pausa geral). Admin-only.';

create table if not exists public.agent_decisions (
  id uuid primary key default gen_random_uuid(),
  agent_key text not null references public.agent_settings(agent_key) on delete restrict,
  kind text not null check (kind in (
    'reply_draft', 'report_draft', 'proposal_draft', 'outreach_draft',
    'content_draft', 'charge_draft', 'payment_declared', 'other')),
  title text not null check (length(btrim(title)) between 4 and 160),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 32768),
  edited_payload jsonb
    check (edited_payload is null or (jsonb_typeof(edited_payload) = 'object'
      and pg_column_size(edited_payload) <= 32768)),
  source_type text not null default 'none'
    check (source_type in ('ticket', 'quote', 'customer', 'none')),
  source_id uuid,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'edited', 'discarded', 'executed', 'failed')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  check ((source_type = 'none') = (source_id is null)),
  check ((status = 'pending') = (decided_at is null))
);
comment on table public.agent_decisions is
  'Fila única de decisões do Humberto. Aprovar registra aprovação; nenhum envio externo acontece aqui.';
-- Um pendente por origem e tipo: rotina repetida não duplica item na fila.
create unique index if not exists agent_decisions_one_pending_idx
  on public.agent_decisions (kind, source_type, source_id)
  where status = 'pending' and source_id is not null;
create index if not exists agent_decisions_pending_idx
  on public.agent_decisions (status, created_at);

create table if not exists public.agent_activity (
  id bigint generated always as identity primary key,
  agent_key text not null
    check (agent_key = '__all__' or agent_key ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  action text not null check (length(action) between 3 and 60),
  source_type text not null default 'none'
    check (source_type in ('ticket', 'quote', 'customer', 'none')),
  source_id uuid,
  summary text not null check (length(btrim(summary)) between 4 and 500),
  decision_id uuid references public.agent_decisions(id) on delete restrict,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((source_type = 'none') = (source_id is null))
);
comment on table public.agent_activity is
  'Histórico append-only dos agentes. Resumo curto; detalhe mora na origem.';
create index if not exists agent_activity_recent_idx
  on public.agent_activity (id desc);
create index if not exists agent_activity_agent_idx
  on public.agent_activity (agent_key, id desc);

-- Append-only de verdade: nem service-role altera ou apaga histórico.
-- Decisão e controle também não são apagáveis (descartar é status, não delete).
create or replace function public.proxiti_agent_block_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'registro de agente é append-only: % em % não é permitido',
    tg_op, tg_table_name using errcode = '42501';
end $$;
revoke all on function public.proxiti_agent_block_mutation() from public, anon, authenticated;

drop trigger if exists agent_activity_append_only on public.agent_activity;
create trigger agent_activity_append_only
  before update or delete on public.agent_activity
  for each row execute function public.proxiti_agent_block_mutation();
drop trigger if exists agent_decisions_no_delete on public.agent_decisions;
create trigger agent_decisions_no_delete
  before delete on public.agent_decisions
  for each row execute function public.proxiti_agent_block_mutation();
drop trigger if exists agent_settings_no_delete on public.agent_settings;
create trigger agent_settings_no_delete
  before delete on public.agent_settings
  for each row execute function public.proxiti_agent_block_mutation();

-- ----------------------------------------------------------------------------
-- PASSO 2 — RLS ADMIN-ONLY (cliente/anon/técnico sem acesso)
-- ----------------------------------------------------------------------------
-- Leitura: só administrador ativo com MFA pronto, via policy
-- proxiti_is_admin(). Escrita direta: nenhuma
-- (sem grant de insert/update/delete para authenticated); toda escrita
-- passa pelas RPCs do passo 4. service-role ignora RLS por desenho do
-- Supabase e é o único caminho de insert de decisão/atividade.

do $$
declare tab text;
begin
  foreach tab in array array['agent_settings', 'agent_decisions', 'agent_activity'] loop
    execute format('alter table public.%I enable row level security', tab);
    execute format('revoke all on public.%I from public, anon, authenticated', tab);
    execute format('grant select on public.%I to authenticated', tab);
    execute format('drop policy if exists %I on public.%I', tab || '_admin_select', tab);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.proxiti_is_admin())',
      tab || '_admin_select', tab);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- PASSO 3 — SEED: pausa geral + 22 agentes dos 8 departamentos
-- ----------------------------------------------------------------------------
-- Idempotente e sem sobrescrever: rodar de novo não desfaz liga/desliga
-- que o Humberto já tenha feito. enabled=true é só PERMISSÃO para a rotina
-- daquele agente agir quando ela existir e consultar o controle; não liga
-- rotina inexistente nem inventa atividade. Nascem desligados, com motivo:
-- respondedor (auto-resposta sem migração/deploy verificados), notificador
-- (sem provedor de e-mail) e piloto-whatsapp (offline, sem venda).

insert into public.agent_settings (agent_key, department, display_name, enabled, paused_reason)
values
  ('__all__', 'geral', 'Pausa geral', true, null),
  ('triador', 'atendimento', 'Triador', true, null),
  ('respondedor', 'atendimento', 'Respondedor de simples', false,
   'Nasce desligado: auto-resposta depende de migração aplicada e Edge Function republicada (lote 5).'),
  ('rascunhista', 'atendimento', 'Rascunhista', true, null),
  ('analista-evidencias', 'entrega', 'Analista de evidências', true, null),
  ('montador', 'entrega', 'Montador de mini-mapa/relatório', true, null),
  ('conferente-sprint', 'entrega', 'Conferente do sprint', true, null),
  ('preparador-abordagem', 'comercial', 'Preparador de abordagem', true, null),
  ('vigia-followup', 'comercial', 'Vigia de follow-up', true, null),
  ('preparador-proposta', 'comercial', 'Preparador de proposta', true, null),
  ('guardiao-site', 'marketing', 'Guardião do Site', true, null),
  ('produtor-instagram', 'marketing', 'Produtor de Instagram', true, null),
  ('olheiro-mercado', 'marketing', 'Olheiro de Mercado', true, null),
  ('controlador-recebiveis', 'financeiro', 'Controlador de Recebíveis', true, null),
  ('preparador-cobranca', 'financeiro', 'Preparador de Cobrança', true, null),
  ('relator-financeiro', 'financeiro', 'Relator Financeiro', true, null),
  ('notificador', 'operacoes', 'Notificador', false,
   'Nasce desligado: sem provedor de e-mail configurado (etapa 4 / lote 6).'),
  ('vigia-parado', 'operacoes', 'Vigia de parado', true, null),
  ('lembretes', 'operacoes', 'Lembretes/vencimentos', true, null),
  ('faxina', 'operacoes', 'Faxina/saúde/LGPD', true, null),
  ('guardiao-honestidade', 'qualidade', 'Guardião de honestidade', true, null),
  ('resumidor', 'qualidade', 'Resumidor do dia', true, null),
  ('piloto-whatsapp', 'whatsapp', 'Piloto WhatsApp', false,
   'Offline/piloto: sem número, servidor ou cliente piloto; sem preço, prazo ou venda.')
on conflict (agent_key) do nothing;

-- ----------------------------------------------------------------------------
-- PASSO 4 — RPCs
-- ----------------------------------------------------------------------------

-- 4a. A rotina pode agir? Fail-closed: pausa geral ligada, agente desligado
--     ou linha ausente = não pode. Só service-role chama (Edge Function /
--     fila Muse, lote 5). Exemplo de uso na Edge Function, ANTES de agir:
--       const { data: pode } = await admin.rpc("proxiti_agent_may_act",
--         { p_agent_key: "respondedor" });
--       if (pode !== true) { /* não age; opcional: logar via 4e */ }
create or replace function public.proxiti_agent_may_act(p_agent_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.agent_settings where agent_key = '__all__'), false)
     and coalesce((select enabled from public.agent_settings where agent_key = p_agent_key), false)
$$;
revoke all on function public.proxiti_agent_may_act(text) from public, anon, authenticated;
grant execute on function public.proxiti_agent_may_act(text) to service_role;

-- 4b. Decidir (dashboard, administrador): aprova/edita/descarta e grava o
--     histórico na mesma transação. Aprovar NÃO envia nada externo: registra
--     a aprovação; o envio continua manual do Humberto na tela de origem.
create or replace function public.proxiti_agent_decide(
  p_decision_id uuid, p_action text, p_edited_text text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  item public.agent_decisions%rowtype;
  new_status text;
begin
  if not public.proxiti_is_admin() then
    raise exception 'somente administrador decide item de agente' using errcode = '42501';
  end if;
  if p_action not in ('approve', 'edit', 'discard') then
    raise exception 'ação inválida: %', p_action using errcode = '22023';
  end if;
  if p_action = 'edit' and (p_edited_text is null
      or length(btrim(p_edited_text)) not between 1 and 8000) then
    raise exception 'edição precisa de texto entre 1 e 8000 caracteres' using errcode = '22023';
  end if;
  select * into item from public.agent_decisions where id = p_decision_id for update;
  if not found then
    raise exception 'decisão não encontrada' using errcode = 'P0002';
  end if;
  if item.status <> 'pending' then
    raise exception 'decisão já resolvida (%): nada foi alterado', item.status
      using errcode = '55000';
  end if;
  new_status := case p_action when 'approve' then 'approved'
                              when 'edit' then 'edited' else 'discarded' end;
  update public.agent_decisions
     set status = new_status,
         edited_payload = case when p_action = 'edit'
           then coalesce(payload, '{}'::jsonb) || jsonb_build_object('text', btrim(p_edited_text))
           else edited_payload end,
         decided_by = (select auth.uid()),
         decided_at = now()
   where id = item.id;
  insert into public.agent_activity
    (agent_key, action, source_type, source_id, summary, decision_id, actor_id)
  values (item.agent_key, 'decision_' || p_action, item.source_type, item.source_id,
          left('Decisão ' || new_status || ': ' || item.title, 500),
          item.id, (select auth.uid()));
  return jsonb_build_object('id', item.id, 'status', new_status);
end $$;
revoke all on function public.proxiti_agent_decide(uuid, text, text) from public, anon;
grant execute on function public.proxiti_agent_decide(uuid, text, text) to authenticated;

-- 4c. Ligar/desligar agente ou pausa geral (dashboard, administrador),
--     com histórico na mesma transação.
create or replace function public.proxiti_agent_set_enabled(
  p_agent_key text, p_enabled boolean, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  setting public.agent_settings%rowtype;
begin
  if not public.proxiti_is_admin() then
    raise exception 'somente administrador controla agente' using errcode = '42501';
  end if;
  update public.agent_settings
     set enabled = p_enabled,
         paused_reason = case when p_enabled then null
                              else left(coalesce(nullif(btrim(p_reason), ''),
                                'Desligado pelo Humberto na sala de controle'), 300) end,
         updated_by = (select auth.uid()),
         updated_at = now()
   where agent_key = p_agent_key
  returning * into setting;
  if not found then
    raise exception 'agente sem linha de controle: %', p_agent_key using errcode = 'P0002';
  end if;
  insert into public.agent_activity (agent_key, action, summary, actor_id)
  values (p_agent_key,
          case when p_agent_key = '__all__' and p_enabled then 'global_resume'
               when p_agent_key = '__all__' then 'global_pause'
               when p_enabled then 'agent_enabled' else 'agent_disabled' end,
          left(case when p_agent_key = '__all__' and p_enabled
                      then 'Pausa geral retirada pelo Humberto.'
                    when p_agent_key = '__all__'
                      then 'Pausa geral ligada pelo Humberto: nenhuma rotina pode agir.'
                    when p_enabled then setting.display_name || ' permitido trabalhar.'
                    else setting.display_name || ' desligado pelo Humberto.' end, 500),
          (select auth.uid()));
  return jsonb_build_object('agent_key', setting.agent_key, 'enabled', setting.enabled);
end $$;
revoke all on function public.proxiti_agent_set_enabled(text, boolean, text) from public, anon;
grant execute on function public.proxiti_agent_set_enabled(text, boolean, text) to authenticated;

-- 4d. Enfileirar decisão (só service-role: Edge Function / fila Muse).
--     Se o agente estiver desligado ou a pausa geral ligada, NÃO enfileira
--     e registra a tentativa bloqueada no histórico. Se já houver pendente
--     igual (kind+origem), devolve o existente sem duplicar.
create or replace function public.proxiti_agent_enqueue_decision(
  p_agent_key text, p_kind text, p_title text,
  p_payload jsonb default '{}'::jsonb,
  p_source_type text default 'none', p_source_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  if not public.proxiti_agent_may_act(p_agent_key) then
    insert into public.agent_activity (agent_key, action, source_type, source_id, summary)
    values (p_agent_key, 'decision_blocked', coalesce(p_source_type, 'none'), p_source_id,
            left('Item não enfileirado (agente desligado ou pausa geral): ' || p_title, 500));
    return jsonb_build_object('queued', false, 'reason', 'paused_or_disabled');
  end if;
  insert into public.agent_decisions
    (agent_key, kind, title, payload, source_type, source_id)
  values (p_agent_key, p_kind, p_title, coalesce(p_payload, '{}'::jsonb),
          coalesce(p_source_type, 'none'), p_source_id)
  on conflict (kind, source_type, source_id)
    where status = 'pending' and source_id is not null do nothing
  returning id into new_id;
  if new_id is null then
    select id into new_id from public.agent_decisions
     where kind = p_kind and source_type = p_source_type and source_id = p_source_id
       and status = 'pending';
    return jsonb_build_object('queued', false, 'reason', 'already_pending', 'id', new_id);
  end if;
  insert into public.agent_activity
    (agent_key, action, source_type, source_id, summary, decision_id)
  values (p_agent_key, 'decision_queued', coalesce(p_source_type, 'none'), p_source_id,
          left('Item aguardando decisão do Humberto: ' || p_title, 500), new_id);
  return jsonb_build_object('queued', true, 'id', new_id);
end $$;
revoke all on function public.proxiti_agent_enqueue_decision(text, text, text, jsonb, text, uuid)
  from public, anon, authenticated;
grant execute on function public.proxiti_agent_enqueue_decision(text, text, text, jsonb, text, uuid)
  to service_role;

-- 4e. Gravar atividade (só service-role). Resumo curto, sem dado sensível.
create or replace function public.proxiti_agent_log_activity(
  p_agent_key text, p_action text, p_summary text,
  p_source_type text default 'none', p_source_id uuid default null,
  p_decision_id uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  new_id bigint;
begin
  insert into public.agent_activity
    (agent_key, action, source_type, source_id, summary, decision_id)
  values (p_agent_key, p_action, coalesce(p_source_type, 'none'), p_source_id,
          left(p_summary, 500), p_decision_id)
  returning id into new_id;
  return new_id;
end $$;
revoke all on function public.proxiti_agent_log_activity(text, text, text, text, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.proxiti_agent_log_activity(text, text, text, text, uuid, uuid)
  to service_role;

-- ----------------------------------------------------------------------------
-- PASSO 5 — CONFERÊNCIA (rodar e guardar a saída no relatório)
-- ----------------------------------------------------------------------------

-- 5a. Seed completo: 23 linhas (pausa geral + 22 agentes), 3 desligados.
select count(*) as linhas, count(*) filter (where not enabled) as desligados
from public.agent_settings;
select agent_key, department, enabled from public.agent_settings order by department, agent_key;

-- 5b. RLS ligada e só policy de leitura admin nas três tabelas:
select relname, relrowsecurity from pg_class
where relnamespace = 'public'::regnamespace
  and relname in ('agent_settings', 'agent_decisions', 'agent_activity');
select tablename, policyname, cmd, roles, qual from pg_policies
where schemaname = 'public' and tablename like 'agent\_%' order by tablename;

-- 5c. Grants: authenticated só SELECT; anon, nada.
select table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name like 'agent\_%'
  and grantee in ('anon', 'authenticated', 'public')
order by table_name, grantee, privilege_type;

-- 5d. Teste negativo de leitura, sem abortar o arquivo: como anon deve dar
--     permission denied; como authenticated sem perfil admin (auth.uid nulo
--     aqui) deve enxergar 0 linhas nas três tabelas. As mensagens saem como
--     NOTICE — guardar no relatório.
do $$
declare n bigint;
begin
  perform set_config('role', 'anon', true);
  begin
    execute 'select count(*) from public.agent_settings' into n;
    raise notice 'FALHA: anon leu agent_settings (% linhas)', n;
  exception when insufficient_privilege then
    raise notice 'OK: anon sem acesso a agent_settings (permission denied)';
  end;
  perform set_config('role', 'authenticated', true);
  execute 'select (select count(*) from public.agent_settings)
                 + (select count(*) from public.agent_decisions)
                 + (select count(*) from public.agent_activity)' into n;
  if n = 0 then
    raise notice 'OK: authenticated sem perfil admin enxerga 0 linhas de agente';
  else
    raise notice 'FALHA: authenticated sem perfil admin enxerga % linhas de agente', n;
  end if;
  perform set_config('role', 'none', true);
end $$;

-- 5e. Append-only (rodar DEPOIS do passo 6, isolado, e guardar o erro —
--     ele é o resultado esperado, não falha do pacote):
-- begin;
-- update public.agent_activity set summary = summary
--  where summary like 'TESTE — IGNORAR%';
-- rollback;

-- ----------------------------------------------------------------------------
-- PASSO 6 — ITEM DE TESTE (marcado, para o Humberto decidir na dashboard)
-- ----------------------------------------------------------------------------
-- Cria UM item TESTE pendente. Ele aparece na fila da sala de controle;
-- o Humberto aprova ou descarta na tela (isso grava decisão + histórico e
-- prova o caminho inteiro). Nada é enviado a cliente nenhum. O registro
-- de histórico do teste permanece, marcado TESTE — append-only é assim
-- mesmo; não tentar apagar.

insert into public.agent_decisions (agent_key, kind, title, payload)
select 'rascunhista', 'reply_draft',
       'TESTE — IGNORAR: item de teste da fila de decisões (lote 3)',
       jsonb_build_object(
         'text', 'Texto de teste do lote 3. Aprovar ou descartar na sala de controle; nada é enviado.',
         'detail', 'Item criado pelo pacote SQL para provar fila, decisão e histórico.')
where not exists (
  select 1 from public.agent_decisions
  where title like 'TESTE — IGNORAR: item de teste da fila de decisões%');

insert into public.agent_activity (agent_key, action, summary)
select 'rascunhista', 'decision_queued',
       'TESTE — IGNORAR: item de teste enfileirado pelo pacote SQL do lote 3.'
where not exists (
  select 1 from public.agent_activity
  where summary like 'TESTE — IGNORAR: item de teste enfileirado%');

select id, agent_key, kind, title, status, created_at
from public.agent_decisions where status = 'pending' order by created_at;

-- ----------------------------------------------------------------------------
-- ROLLBACK (só se o Humberto pedir; apaga fila, histórico e controle)
-- ----------------------------------------------------------------------------
-- Antes de derrubar, exportar o que existir:
--   select * from public.agent_decisions order by created_at;
--   select * from public.agent_activity order by id;
--   select * from public.agent_settings order by agent_key;
-- Depois, nesta ordem (a dashboard volta sozinha ao estado derivado,
-- com controles desabilitados e histórico "por começar"):
--   drop function if exists public.proxiti_agent_log_activity(text, text, text, text, uuid, uuid);
--   drop function if exists public.proxiti_agent_enqueue_decision(text, text, text, jsonb, text, uuid);
--   drop function if exists public.proxiti_agent_set_enabled(text, boolean, text);
--   drop function if exists public.proxiti_agent_decide(uuid, text, text);
--   drop function if exists public.proxiti_agent_may_act(text);
--   drop table if exists public.agent_activity;
--   drop table if exists public.agent_decisions;
--   drop table if exists public.agent_settings;
--   drop function if exists public.proxiti_agent_block_mutation();
