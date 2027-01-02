-- Prevent approval when the business owner has cancelled recurring billing.
-- This is a follow-up to the registration-consent migration because Staging
-- already applied that migration under a different recorded version.

create or replace function public.approve_business_if_review_clear(
  p_business_id uuid,
  p_approved_at timestamptz,
  p_trial_start timestamptz,
  p_trial_end timestamptz
) returns setof public.businesses
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_business public.businesses%rowtype;
begin
  if p_approved_at is null or p_trial_start is null or p_trial_end is null
     or p_trial_end <= p_trial_start then
    raise exception 'INVALID_APPROVAL_DATES';
  end if;

  select * into v_business
  from public.businesses
  where id = p_business_id
  for update;

  if not found then raise exception 'BUSINESS_NOT_FOUND'; end if;
  if v_business.status is distinct from 'pending' then
    raise exception 'APPLICATION_NOT_PENDING';
  end if;
  if v_business.registration_payment_status is distinct from 'verified'
     or v_business.payment_mandate_id is null then
    raise exception 'CARD_VALIDATION_REQUIRED';
  end if;
  if v_business.auto_renew_enabled is distinct from true
     or v_business.subscription_cancelled_at is not null then
    raise exception 'RECURRING_CONSENT_CANCELLED';
  end if;
  if exists (
    select 1
    from public.business_application_review_requests
    where business_id = p_business_id
      and status = 'awaiting_applicant'
  ) then
    raise exception 'OUTSTANDING_REVIEW_REQUESTS';
  end if;

  return query
  update public.businesses
  set status = 'approved',
      approved_at = p_approved_at,
      subscription_status = 'trial',
      trial_scheduled_start = p_trial_start,
      trial_start = p_trial_start,
      trial_end = p_trial_end,
      updated_at = p_approved_at
  where id = p_business_id
  returning *;
end;
$$;

revoke all on function public.approve_business_if_review_clear(uuid, timestamptz, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.approve_business_if_review_clear(uuid, timestamptz, timestamptz, timestamptz) to service_role;
