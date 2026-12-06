-- PROXITI · Triagem Muse V1 — campos de triagem em support_tickets.
-- FASE 2 · NÃO APLICAR sem revisão do Humberto e sem o projeto Supabase ativo.
-- Aditivo: não altera colunas existentes nem remove dados.
-- A Edge Function (fase 2) preenche estes campos no insert de `create`;
-- o painel exibe os valores gravados e mantém o cálculo local como fallback.
alter table public.support_tickets
  add column if not exists muse_urgency text
    check (muse_urgency is null or muse_urgency in ('critica','alta','media','baixa')),
  add column if not exists muse_type text
    check (muse_type is null or muse_type in ('backup','seguranca','rede','hardware','software','acesso','comercial','geral')),
  add column if not exists muse_escalate boolean not null default false,
  add column if not exists muse_triaged_at timestamptz,
  add column if not exists muse_summary text
    check (muse_summary is null or length(muse_summary) <= 1000),
  add column if not exists muse_draft text
    check (muse_draft is null or length(muse_draft) <= 2000);
comment on column public.support_tickets.muse_urgency is 'Urgência sugerida pela Triagem Muse (rascunho, não confirmado).';
comment on column public.support_tickets.muse_type is 'Tipo sugerido pela Triagem Muse (rascunho, não confirmado).';
comment on column public.support_tickets.muse_escalate is 'Triagem Muse sinalizou escalonamento ao responsável.';
comment on column public.support_tickets.muse_draft is 'Rascunho de primeira resposta escrito pelo agente Muse via muse-queue; só entra no campo de resposta quando o técnico pede. Nunca é enviado sozinho.';
create index if not exists proxiti_ticket_muse_queue_idx
  on public.support_tickets (muse_escalate, status, created_at desc)
  where muse_escalate is true;
