-- Prevent concurrent Peach return/poll requests from sending duplicate
-- application-confirmation emails. This migration is committed for review only;
-- it has NOT been applied to Staging or Production.

alter table public.businesses
  add column if not exists registration_confirmation_email_status text not null default 'pending',
  add column if not exists registration_confirmation_email_claimed_at timestamptz,
  add column if not exists registration_confirmation_email_claim_token uuid,
  add column if not exists registration_confirmation_email_error text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'business_registration_confirmation_email_status_check'
      and conrelid = 'public.businesses'::regclass
  ) then
    alter table public.businesses
      add constraint business_registration_confirmation_email_status_check
      check (registration_confirmation_email_status in ('pending', 'sending', 'sent', 'failed'));
  end if;
end;
$$;

create or replace function public.claim_business_registration_confirmation_email(
  p_business_id uuid,
  p_claim_token uuid,
  p_claimed_at timestamptz
) returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_claimed boolean := false;
begin
  if p_business_id is null or p_claim_token is null or p_claimed_at is null then
    raise exception 'INVALID_REGISTRATION_EMAIL_CLAIM';
  end if;

  update public.businesses
  set registration_confirmation_email_status = 'sending',
      registration_confirmation_email_claimed_at = p_claimed_at,
      registration_confirmation_email_claim_token = p_claim_token,
      registration_confirmation_email_error = null,
      updated_at = p_claimed_at
  where id = p_business_id
    and status = 'pending'
    and registration_payment_status = 'verified'
    and registration_confirmation_sent_at is null
    and registration_confirmation_email_status in ('pending', 'failed')
  returning true into v_claimed;

  return coalesce(v_claimed, false);
end;
$$;

revoke all on function public.claim_business_registration_confirmation_email(uuid, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_business_registration_confirmation_email(uuid, uuid, timestamptz)
  to service_role;
