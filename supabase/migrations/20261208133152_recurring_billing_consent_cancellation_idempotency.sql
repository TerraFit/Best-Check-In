-- Recurring billing controls for Peach Orchestration.
-- Schema-only migration: committed to the PR branch; not applied to Staging or Production.
-- The application must collect explicit consent before setting auto_renew_enabled.

alter table public.businesses
  add column if not exists auto_renew_enabled boolean not null default false,
  add column if not exists recurring_consent_at timestamptz,
  add column if not exists recurring_consent_ip inet,
  add column if not exists recurring_consent_user_agent text,
  add column if not exists recurring_consent_version text,
  add column if not exists recurring_consent_amount_minor_units integer,
  add column if not exists recurring_consent_currency text,
  add column if not exists subscription_cancelled_at timestamptz,
  add column if not exists subscription_cancellation_reason text,
  add column if not exists payment_restricted_at timestamptz;

-- An attempt is persisted before contacting Peach. A stable key prevents a
-- scheduled invocation from creating a second attempt for the same billing
-- period and retry number.
alter table public.subscription_payment_attempts
  add column if not exists idempotency_key text,
  add column if not exists request_started_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists next_retry_at timestamptz,
  add column if not exists provider_status text,
  add column if not exists provider_response jsonb;

create unique index if not exists subscription_payment_attempts_idempotency_key_uidx
  on public.subscription_payment_attempts (idempotency_key);

create index if not exists subscription_payment_attempts_retry_due_idx
  on public.subscription_payment_attempts (status, next_retry_at)
  where next_retry_at is not null;

-- Keep the webhook inbox idempotent and auditable while allowing transient
-- processing failures to be retried without accepting duplicate provider IDs.
alter table public.peach_webhook_events
  add column if not exists processing_attempts integer not null default 0,
  add column if not exists next_retry_at timestamptz,
  add column if not exists provider_payment_id text,
  add column if not exists processing_started_at timestamptz;

create index if not exists peach_webhook_events_retry_due_idx
  on public.peach_webhook_events (processing_status, next_retry_at)
  where next_retry_at is not null;

comment on column public.businesses.auto_renew_enabled is
  'True only after explicit, recorded customer consent to recurring Peach charges.';
comment on column public.businesses.payment_grace_ends_at is
  'End of the 60-day restricted-access recovery period after cancellation or payment failure.';
comment on column public.businesses.payment_restricted_at is
  'Timestamp when restricted-access mode began; data is retained after the grace period.';

-- Existing accounts already in the former 30-day recovery state receive the
-- agreed 60-day period, measured from the original restriction start.
update public.businesses
set payment_restricted_at = coalesce(payment_restricted_at, payment_grace_ends_at - interval '30 days'),
    payment_grace_ends_at = payment_grace_ends_at + interval '30 days'
where subscription_status in ('checkin_only', 'past_due')
  and payment_grace_ends_at is not null
  and payment_restricted_at is null;
