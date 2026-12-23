-- IA conversacional PROXITI: teto mensal de gasto com parada automática.
-- Aprovado por Humberto em 23/12/2026: R$ 30,00/mês (3000 centavos).
-- Reserva atômica ANTES da chamada ao modelo: se a reserva estourar o
-- teto, retorna false e a Edge Function cai para a máquina de estados.
-- Não altera proxiti_is_admin(), proxiti_mfa_ready(), MFA, bucket ou
-- policies. Aplicar uma vez; idempotente.

create table if not exists public.proxiti_ai_spend_monthly (
  month text primary key,               -- 'YYYY-MM' America/Sao_Paulo
  reserved_cents bigint not null default 0,
  calls bigint not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.proxiti_ai_spend_monthly enable row level security;
-- Sem policies: anon/authenticated não leem nem escrevem; só service_role via RPC.

create or replace function public.proxiti_ai_try_reserve(
  p_month text, p_cents bigint, p_cap_cents bigint
) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_total bigint;
begin
  if p_month !~ '^\d{4}-\d{2}$' or p_cents <= 0 or p_cap_cents <= 0 then
    raise exception 'Parâmetros inválidos';
  end if;
  insert into public.proxiti_ai_spend_monthly(month, reserved_cents, calls)
    values (p_month, 0, 0) on conflict (month) do nothing;
  update public.proxiti_ai_spend_monthly
     set reserved_cents = reserved_cents + p_cents,
         calls = calls + 1, updated_at = now()
   where month = p_month and reserved_cents + p_cents <= p_cap_cents
   returning reserved_cents into v_total;
  return v_total is not null;
end $$;

revoke all on function public.proxiti_ai_try_reserve(text, bigint, bigint) from public, anon, authenticated;
grant execute on function public.proxiti_ai_try_reserve(text, bigint, bigint) to service_role;
