-- Immutable registration consent evidence and atomic account setup token rotation.
-- Apply after 20261208133152_recurring_billing_consent_cancellation_idempotency.sql.
-- Committed for review only; this migration has NOT been applied to any database.

create table if not exists public.registration_consent_records (
  id uuid primary key default gen_random_uuid(),
  -- Retain the audit record even if the corresponding business row is later removed.
  business_id uuid not null,
  consent_version text not null,
  accepted_at timestamptz not null,
  accepted_ip inet not null,
  user_agent text not null,
  plan_id text not null check (plan_id in ('starter', 'growth', 'pro', 'business', 'enterprise')),
  billing_cycle text not null check (billing_cycle in ('monthly', 'yearly')),
  amount_minor_units integer,
  currency text not null,
  pricing_status text not null check (pricing_status in ('fixed', 'quotation_required')),
  agreement_accepted boolean not null check (agreement_accepted = true),
  recurring_billing_accepted boolean not null check (recurring_billing_accepted = true),
  checkbox_label text not null,
  checkbox_text text not null,
  terms_snapshot jsonb not null,
  terms_sha256 text not null,
  created_at timestamptz not null default now(),
  constraint registration_consent_amount_valid check (amount_minor_units is null or amount_minor_units > 0)
);

create index if not exists registration_consent_records_business_idx
  on public.registration_consent_records (business_id, accepted_at desc);

alter table public.registration_consent_records enable row level security;
-- New public-schema objects may receive broad default grants. Revoke all
-- privileges first, then expose only server-side SELECT/INSERT to service_role.
revoke all on public.registration_consent_records from anon, authenticated, service_role;
grant select, insert on public.registration_consent_records to service_role;

-- Serialize token issuance per business, invalidate previous unused tokens,
-- and insert the new token in one transaction.
create or replace function public.issue_business_account_setup_token(
  p_business_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
) returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
     or p_expires_at is null or p_expires_at <= now() then
    raise exception 'INVALID_SETUP_TOKEN_ARGUMENTS';
  end if;
  perform 1 from public.businesses where id = p_business_id for update;
  if not found then raise exception 'BUSINESS_NOT_FOUND'; end if;

  update public.business_account_setup_tokens
  set used_at = now()
  where business_id = p_business_id and used_at is null;

  insert into public.business_account_setup_tokens (token_hash, business_id, expires_at)
  values (p_token_hash, p_business_id, p_expires_at);
end;
$$;

revoke all on function public.issue_business_account_setup_token(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.issue_business_account_setup_token(uuid, text, timestamptz) to service_role;
