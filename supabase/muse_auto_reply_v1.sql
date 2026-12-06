-- PROXITI · Auto-resposta Muse para chamados simples (autorizado por
-- Humberto em 2026-12-06 20:32 -03: "assume e responde sozinho os simples").
-- NÃO APLICAR sem revisão e sem o projeto Supabase ativo.
-- Aditivo: não altera colunas existentes nem remove dados.
--
-- CORREÇÃO 2026-12-06 (erro 23514): a v1 desta migration substituía a
-- constraint ticket_audit_action_check por uma lista curta (8 ações) e o
-- Supabase recusou: registros existentes usam ações que a lista não
-- contemplava (appointment_created, appointment_updated,
-- checklist_created, checklist_updated, device_updated, note_added).
-- A lista abaixo é a lista COMPLETA da constraint vigente
-- (agenda_integrity_v10.sql, 16 ações) + 'muse_replied' (17 no total).
-- Nada foi apagado e nenhum registro precisa ser removido: a primeira
-- tentativa falhou antes de aplicar qualquer alteração, e todos os
-- comandos aqui são idempotentes (add column if not exists /
-- drop constraint if exists / create or replace), então rodar de novo
-- após a falha é seguro.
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
-- ATENÇÃO: a lista precisa conter TODAS as ações já usadas no banco
-- (lista completa de agenda_integrity_v10.sql) + 'muse_replied'.
-- Omitir qualquer uma delas faz o ADD CONSTRAINT falhar com 23514
-- porque os registros existentes violariam a nova constraint.
alter table public.ticket_audit
  drop constraint if exists ticket_audit_action_check;
alter table public.ticket_audit
  add constraint ticket_audit_action_check
    check (action in ('created', 'claimed', 'assigned', 'unassigned',
      'status_changed', 'staff_replied', 'customer_replied', 'note_added',
      'checklist_created', 'checklist_updated', 'attachment_added',
      'appointment_created', 'appointment_updated',
      'appointment_rescheduled', 'device_updated', 'report_saved',
      'muse_replied'));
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
