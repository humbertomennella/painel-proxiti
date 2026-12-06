-- PROXITI · Auto-resposta Muse para chamados simples (autorizado por
-- Humberto em 2026-12-06 20:32 -03: "assume e responde sozinho os simples").
-- NÃO APLICAR sem revisão e sem o projeto Supabase ativo.
-- Aditivo: não altera colunas existentes nem remove dados.
--
-- Por que esta migração existe: a Edge Function não pode usar
-- proxiti_staff_reply para responder sozinha — a RPC exige técnico
-- autenticado (auth.uid() com permissão chat e assigned_to = o técnico).
-- A auto-resposta é gravada direto como sender_kind 'muse', com
-- sender_id nulo, e o painel a exibe como "Muse · PROXITI — automática".
-- Sem esta migração, o insert da resposta automática falha por
-- constraint e NADA é enviado ao cliente (o chamado segue normal).
alter table public.support_tickets
  add column if not exists muse_auto_replied_at timestamptz,
  add column if not exists muse_auto_reply text
    check (muse_auto_reply is null or length(muse_auto_reply) <= 2000);
comment on column public.support_tickets.muse_auto_replied_at is 'Quando a Muse respondeu sozinha (chamado simples). Nulo = sem auto-resposta.';
comment on column public.support_tickets.muse_auto_reply is 'Texto da resposta automática enviada pela Muse (chamado simples).';

-- support_messages passa a aceitar sender_kind 'muse' (remetente
-- automático, sem sender_id — por isso a regra de consistência muda
-- junto: staff exige sender_id; customer e muse exigem sender_id nulo).
alter table public.support_messages
  drop constraint if exists support_messages_sender_kind_check,
  drop constraint if exists sender_consistency;
alter table public.support_messages
  add constraint support_messages_sender_kind_check
    check (sender_kind in ('customer', 'staff', 'muse')),
  add constraint sender_consistency
    check ((sender_kind = 'staff' and sender_id is not null)
      or (sender_kind in ('customer', 'muse') and sender_id is null));

-- Auditoria: a resposta automática vira 'muse_replied' (antes caía em
-- 'customer_replied' pelo else do trigger).
alter table public.ticket_audit
  drop constraint if exists ticket_audit_action_check;
alter table public.ticket_audit
  add constraint ticket_audit_action_check
    check (action in ('created', 'claimed', 'assigned', 'unassigned',
      'status_changed', 'staff_replied', 'customer_replied', 'muse_replied'));
create or replace function public.proxiti_audit_message()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.ticket_audit(ticket_id,actor_id,action)
 values(new.ticket_id,new.sender_id,
   case when new.sender_kind='staff' then 'staff_replied'
        when new.sender_kind='muse' then 'muse_replied'
        else 'customer_replied' end);
 return new;
end; $$;
